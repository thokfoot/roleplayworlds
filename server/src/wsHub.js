import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { autoLiftExpiredStatus } from './db.js';
import { config } from './config.js';
import { getRoomContentAccess } from './roomAccess.js';

// One hub serves two channel types:
//   room:<id>    - Story Worlds episodes (existing behaviour, unchanged)
//   session:<id> - community group sessions (text chat only)
// Both require a one-use, channel-scoped ticket and re-check access on every
// broadcast and heartbeat, so a removed member stops receiving messages fast.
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
  const channelClients = new Map(); // channelKey -> Set<ws>
  const userClients = new Map();
  const ipConnections = new Map();

  function addClientToChannel(channelKey, ws) {
    if (!channelClients.has(channelKey)) channelClients.set(channelKey, new Set());
    channelClients.get(channelKey).add(ws);
    ws.channelKey = channelKey;
  }

  function removeClient(ws) {
    if (ws.channelKey) {
      const set = channelClients.get(ws.channelKey);
      if (set) {
        set.delete(ws);
        if (set.size === 0) channelClients.delete(ws.channelKey);
      }
      ws.channelKey = null;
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

  function getSessionMembership(sessionRow, userId) {
    if (!sessionRow || sessionRow.status !== 'live') return null;
    return db.prepare("SELECT * FROM community_members WHERE community_id = ? AND user_id = ? AND status = 'active'")
      .get(sessionRow.community_id, userId) || null;
  }

  function sendPacket(ws, packet) {
    if (ws.readyState === 1) ws.send(packet);
  }

  function broadcastToRoom(roomId, eventType, payload) {
    const set = channelClients.get(`room:${roomId}`);
    if (!set) return;
    const packet = JSON.stringify({ type: eventType, payload, timestamp: new Date().toISOString() });
    for (const client of set) {
      if (client.readyState !== 1) continue;
      if (eventType === 'room_ended') {
        client.send(packet);
        client.close(1000, 'Room ended');
        continue;
      }
      const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(Number(roomId));
      if (!getRoomContentAccess(db, room, client.userId).allowed) {
        // Tell the client before closing, so someone removed by the Master sees
        // their seat disappear instead of a frozen screen until a reload.
        sendPacket(client, JSON.stringify({
          type: 'room_access_revoked',
          payload: { roomId: Number(roomId) },
          timestamp: new Date().toISOString()
        }));
        setTimeout(() => client.close(1008, 'Room access expired'), 150);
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

  // Side-chat packets only reach the accounts on that thread, so off-story
  // messages never leak into the room feed.
  function broadcastToUsers(userIds, eventType, payload) {
    const packet = JSON.stringify({ type: eventType, payload, timestamp: new Date().toISOString() });
    for (const userId of new Set((userIds || []).map((id) => Number(id)))) {
      const set = userClients.get(userId);
      if (!set) continue;
      for (const client of set) {
        if (client.readyState === 1) client.send(packet);
      }
    }
  }

  function broadcastToSession(sessionId, eventType, payload) {
    const set = channelClients.get(`session:${sessionId}`);
    if (!set) return;
    const packet = JSON.stringify({ type: eventType, payload, timestamp: new Date().toISOString() });
    for (const client of set) {
      if (client.readyState !== 1) continue;
      if (eventType === 'session_ended') {
        client.send(packet);
        client.close(1000, 'Session ended');
        continue;
      }
      const session = db.prepare('SELECT * FROM community_sessions WHERE id = ?').get(Number(sessionId));
      if (!getSessionMembership(session, client.userId)) {
        client.close(1008, 'Session access ended');
        continue;
      }
      if (eventType === 'new_session_message' && payload?.sender_user_id) {
        const blocked = db.prepare('SELECT 1 FROM user_blocks WHERE blocker_user_id = ? AND blocked_user_id = ?')
          .get(client.userId, payload.sender_user_id);
        if (blocked) continue;
      }
      client.send(packet);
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
    if (parsed.host.toLowerCase() === String(host || '').toLowerCase()) return true;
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

  function consumeTicket(channel, ticket) {
    const tokenHash = crypto.createHash('sha256').update(ticket).digest('hex');
    const table = channel.kind === 'room' ? 'websocket_tickets' : 'community_session_tickets';
    const idColumn = channel.kind === 'room' ? 'room_id' : 'session_id';
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare(`SELECT user_id, expires_at FROM ${table} WHERE token_hash = ? AND ${idColumn} = ?`)
        .get(tokenHash, channel.id);
      if (!row || new Date(row.expires_at).getTime() <= Date.now()) {
        db.prepare(`DELETE FROM ${table} WHERE token_hash = ?`).run(tokenHash);
        db.exec('COMMIT');
        return null;
      }
      db.prepare(`DELETE FROM ${table} WHERE token_hash = ?`).run(tokenHash);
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

  function resolveChannel(url) {
    const roomId = Number(url.searchParams.get('roomId'));
    const sessionId = Number(url.searchParams.get('sessionId'));
    const hasRoom = Number.isSafeInteger(roomId) && roomId > 0;
    const hasSession = Number.isSafeInteger(sessionId) && sessionId > 0;
    if (hasRoom === hasSession) return null;
    return hasRoom
      ? { kind: 'room', id: roomId, key: `room:${roomId}` }
      : { kind: 'session', id: sessionId, key: `session:${sessionId}` };
  }

  function channelStillAllows(channel, userId) {
    if (channel.kind === 'room') {
      const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(channel.id);
      return getRoomContentAccess(db, room, userId).allowed;
    }
    const session = db.prepare('SELECT * FROM community_sessions WHERE id = ?').get(channel.id);
    return Boolean(getSessionMembership(session, userId));
  }

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      rejectUpgrade(socket, 401);
      return;
    }
    const channel = resolveChannel(url);
    const ticketProtocol = getTicketProtocol(req);
    if (url.pathname !== '/ws' || !channel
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
      userId = consumeTicket(channel, ticketProtocol.slice('rw-ticket.'.length));
    } catch {
      rejectUpgrade(socket, 401);
      return;
    }
    const found = userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(userId) : null;
    const user = found ? autoLiftExpiredStatus(db, found) : null;
    if (!user || user.account_status === 'banned' || user.account_status === 'suspended'
      || !channelStillAllows(channel, user.id)) {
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
      ws.channel = channel;
      ws.channelKey = channel.key;
      ws.clientIp = clientIp;
      addClientToChannel(channel.key, ws);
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
        if (ws.channel?.kind === 'room' && data.type === 'subscribe_room' && String(data.roomId) === String(ws.channel.id)) {
          const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(Number(ws.channel.id));
          if (room && getRoomContentAccess(db, room, ws.userId).allowed) return;
        }
        if (ws.channel?.kind === 'session' && data.type === 'subscribe_session' && String(data.sessionId) === String(ws.channel.id)) {
          const session = db.prepare('SELECT * FROM community_sessions WHERE id = ?').get(Number(ws.channel.id));
          if (session && getSessionMembership(session, ws.userId)) return;
        }
      } catch {
        // Malformed or unauthorized socket messages are rejected without logging their contents.
      }
      ws.close(1008, 'Invalid channel subscription');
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
      if (!user || !ws.channel || !channelStillAllows(ws.channel, ws.userId)) {
        ws.close(1008, 'Channel access expired');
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

  return { broadcastToRoom, broadcastToUsers, broadcastToSession, disconnectUser, wss };
}
