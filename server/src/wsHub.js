import { WebSocketServer } from 'ws';
import { verifyToken } from './auth.js';
import { autoLiftExpiredStatus } from './db.js';

export function attachWsHub(server, db) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const roomClients = new Map(); // roomId -> Set<ws>

  function addClientToRoom(roomId, ws) {
    const key = String(roomId);
    if (!roomClients.has(key)) roomClients.set(key, new Set());
    roomClients.get(key).add(ws);
    ws.roomId = key;
  }

  function removeClient(ws) {
    if (!ws.roomId) return;
    const set = roomClients.get(ws.roomId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) roomClients.delete(ws.roomId);
    }
  }

  function broadcastToRoom(roomId, eventType, payload) {
    const set = roomClients.get(String(roomId));
    if (!set) return;
    const packet = JSON.stringify({ type: eventType, payload, timestamp: new Date().toISOString() });
    for (const client of set) {
      if (client.readyState === 1) {
        client.send(packet);
      }
    }
  }

  wss.on('connection', (ws, req) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const token = url.searchParams.get('token');
      const roomId = url.searchParams.get('roomId');
      if (token) {
        const decoded = verifyToken(token);
        const found = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.userId);
        const user = found ? autoLiftExpiredStatus(db, found) : null;
        if (user && user.account_status !== 'banned' && user.account_status !== 'suspended') {
          ws.userId = user.id;
        }
      }
      if (roomId) {
        addClientToRoom(roomId, ws);
      }
    } catch {
      // Allow anonymous spectator preview connection if needed; actions verify JWT via REST
    }

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(String(raw));
        if (data.type === 'subscribe_room' && data.roomId) {
          removeClient(ws);
          addClientToRoom(data.roomId, ws);
        }
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('close', () => removeClient(ws));
  });

  return { broadcastToRoom, wss };
}
