import { WebSocketServer, WebSocket } from 'ws';
import { db } from './db.js';
import { channelAccess, teamMembership } from './access.js';
import { userFromToken } from './session.js';
import { SESSION_COOKIE, parseCookies } from './session.js';

/** @type {Set<{ws: WebSocket, userId: string}>} */
const clients = new Set();
let wss = null;
let heartbeat = null;

export function attachRealtime(server) {
  wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    // Same-origin check: a cross-site page must not open a socket with the user's cookie.
    const origin = req.headers.origin;
    if (origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = '';
      }
      if (!originHost || originHost !== String(req.headers.host || '')) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    const cookies = parseCookies(req.headers.cookie);
    const user = userFromToken(cookies[SESSION_COOKIE]);
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, user);
    });
  });

  wss.on('connection', (ws, req, user) => {
    const client = { ws, userId: user.id };
    clients.add(client);
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('close', () => clients.delete(client));
    ws.on('error', () => clients.delete(client));
    send(ws, { type: 'hello', userId: user.id, at: Date.now() });
  });

  heartbeat = setInterval(() => {
    for (const client of clients) {
      if (client.ws.isAlive === false) {
        clients.delete(client);
        try { client.ws.terminate(); } catch { /* ignore */ }
        continue;
      }
      client.ws.isAlive = false;
      try { client.ws.ping(); } catch { /* ignore */ }
    }
  }, 25000);
  heartbeat.unref?.();
}

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // The close handler removes broken clients.
    }
  }
}

export function broadcastChannel(channelId, event) {
  for (const client of clients) {
    if (channelAccess(client.userId, channelId)) send(client.ws, event);
  }
}

export function broadcastTeam(teamId, event) {
  for (const client of clients) {
    if (teamMembership(teamId, client.userId)) send(client.ws, event);
  }
}

export function broadcastTeams(teamIds, event) {
  const unique = [...new Set(teamIds.filter(Boolean))];
  for (const client of clients) {
    if (unique.some((teamId) => teamMembership(teamId, client.userId))) send(client.ws, event);
  }
}

export function connectionCount() {
  return clients.size;
}

export function closeRealtime() {
  if (heartbeat) clearInterval(heartbeat);
  for (const client of clients) {
    try { client.ws.close(); } catch { /* ignore */ }
  }
  clients.clear();
  if (wss) {
    try { wss.close(); } catch { /* ignore */ }
  }
}
