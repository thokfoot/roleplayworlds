import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { autoLiftExpiredStatus } from './db.js';
import { config } from './config.js';
import { getRoomContentAccess } from './roomAccess.js';

export function attachWsHub(server, db) {
  const maxPayload = 4 * 1024;
  const maxConnectionsPerIp = 20;
  const maxConnectionsPerUser = 3;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload,
    perMessageDeflate: false,
    handleProtocols(protocols) {
      return protocols.has('rw-ticket') ? 'rw-ticket' : false;
    }
  });
  const roomClients = new Map(); // roomId -> Set<ws>
  const userClients = new Map();
  const ipConnections = new Map();

  function addClientToRoom(roomId, ws) {
    const key = String(roomId);
    if (!roomClients.has(key)) roomClients.set(key, new Set());
    roomClients.get(key).add(ws);
    ws.roomId = key;
  }

  function removeClient(ws) {
    if (ws.roomId) {
      const set = roomClients.get(ws.roomId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) roomClients.delete(ws.roomId);
      }
      ws.roomId = null;
    }
    if (ws.userId) {
      const set = userClients.get(ws.userId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) userClients.delete(ws.userId);
      }
      ws.userId = null;
    }
    if (ws.clientIp) {
      const count = (ipConnections.get(ws.clientIp) || 1) - 1;
      if (count > 0) ipConnections.set(ws.clientIp, count);
      else ipConnections.delete(ws.clientIp);
      ws.clientIp = null;
    }
  }

  function broadcastToRoom(roomId, eventType, payload) {
    const set = roomClients.get(String(roomId));
    if (!set) return;
    const packet = JSON.stringify({ type: eventType, payload, timestamp: new Date().toISOString() });
    for (const client of set) {
      if (client.readyState === 1) {
        if (eventType === 'room_ended') {
          client.send(packet);
          client.close(1000, 'Room ended');
          continue;
        }
        const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(Number(roomId));
        if (!getRoomContentAccess(db, room, client.userId).allowed) {
          client.close(1008, 'Room access expired');
          continue;
        }
        if (eventType === 'new_message' && payload?.sender_user_id) {
          const blocked = db.prepare('SELECT 1 FROM user_blocks WHERE blocker_user_id = ? AND blocked_user_id = ?')
            .get(client.userId, payload.sender_user_id);
          if (blocked) continue;
        }
        client.send(packet);
      }
    }
  }

  function getTicketProtocol(req) {
    return String(req.headers['sec-websocket-protocol'] || '')
      .split(',')
      .map((part) => part.trim())
      .find((protocol) => protocol.startsWith('rw-ticket.') && protocol.length > 10);
  }

  function isAllowedOrigin(origin, host, encrypted) {
    if (!origin) return false;
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      return false;
    }
    if (parsed.origin !== origin || !['http:', 'https:'].includes(parsed.protocol)) return false;
    if (config.clientOrigin && config.clientOrigin !== '*') {
      const allowed = String(config.clientOrigin).split(',').map((item) => {
        try {
          return new URL(item.trim()).origin;
        } catch {
          return '';
        }
      });
      return allowed.includes(parsed.origin);
    }

    const hostname = parsed.hostname.toLowerCase();
    const loopback = ['localhost', '127.0.0.1', '::1'].includes(hostname);
    if (loopback && !encrypted && parsed.protocol === 'http:') return true;
    return parsed.host.toLowerCase() === String(host || '').toLowerCase();
  }

  function consumeTicket(ticket, roomId) {
    const tokenHash = crypto.createHash('sha256').update(ticket).digest('hex');
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('SELECT user_id, expires_at FROM websocket_tickets WHERE token_hash = ? AND room_id = ?')
        .get(tokenHash, roomId);
      if (!row || new Date(row.expires_at).getTime() <= Date.now()) {
        db.prepare('DELETE FROM websocket_tickets WHERE token_hash = ?').run(tokenHash);
        db.exec('COMMIT');
        return null;
      }
      db.prepare('DELETE FROM websocket_tickets WHERE token_hash = ?').run(tokenHash);
      db.exec('COMMIT');
      return row.user_id;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function rejectUpgrade(socket, status) {
    const text = status === 403 ? 'Forbidden' : 'Unauthorized';
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      rejectUpgrade(socket, 401);
      return;
    }
    const roomId = Number(url.searchParams.get('roomId'));
    const ticketProtocol = getTicketProtocol(req);
    if (url.pathname !== '/ws' || !Number.isSafeInteger(roomId) || roomId < 1
      || !isAllowedOrigin(req.headers.origin, req.headers.host, Boolean(req.socket.encrypted))
      || !ticketProtocol) {
      rejectUpgrade(socket, 403);
      return;
    }

    const clientIp = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if ((ipConnections.get(clientIp) || 0) >= maxConnectionsPerIp) {
      rejectUpgrade(socket, 403);
      return;
    }

    let userId;
    try {
      userId = consumeTicket(ticketProtocol.slice('rw-ticket.'.length), roomId);
    } catch {
      rejectUpgrade(socket, 401);
      return;
    }
    const found = userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(userId) : null;
    const user = found ? autoLiftExpiredStatus(db, found) : null;
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!user || user.account_status === 'banned' || user.account_status === 'suspended'
      || !getRoomContentAccess(db, room, user.id).allowed) {
      rejectUpgrade(socket, 403);
      return;
    }
    if ((userClients.get(user.id)?.size || 0) >= maxConnectionsPerUser) {
      rejectUpgrade(socket, 403);
      return;
    }

    ipConnections.set(clientIp, (ipConnections.get(clientIp) || 0) + 1);
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.userId = user.id;
      ws.roomId = String(roomId);
      ws.clientIp = clientIp;
      addClientToRoom(roomId, ws);
      if (!userClients.has(user.id)) userClients.set(user.id, new Set());
      userClients.get(user.id).add(ws);
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(String(raw));
        if (data.type === 'subscribe_room' && String(data.roomId) === ws.roomId) {
          const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(Number(ws.roomId));
          if (getRoomContentAccess(db, room, ws.userId).allowed) return;
        }
      } catch {
        // Malformed or unauthorized socket messages are rejected without logging their contents.
      }
      ws.close(1008, 'Invalid room subscription');
    });

    ws.on('close', () => removeClient(ws));
    ws.on('error', () => removeClient(ws));
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(ws.userId);
      const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(Number(ws.roomId));
      if (!user || !getRoomContentAccess(db, room, ws.userId).allowed) {
        ws.close(1008, 'Room access expired');
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();
  wss.once('close', () => clearInterval(heartbeat));

  function disconnectUser(userId) {
    const clients = userClients.get(Number(userId));
    if (!clients) return;
    for (const client of clients) client.close(1008, 'Account access revoked');
  }

  return { broadcastToRoom, disconnectUser, wss };
}
