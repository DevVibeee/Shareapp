import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DIST_DIR = path.resolve(__dirname, 'dist');
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  (process.env.NODE_ENV !== 'development' && fs.existsSync(path.join(DIST_DIR, 'index.html')));

const ROOM_GRACE_MS = 90_000; // Keep room alive for 90s across browser refreshes

type DeviceType = 'mobile' | 'tablet' | 'desktop';

interface ClientSession {
  id: string;
  ws: WebSocket;
  name: string;
  deviceType: DeviceType;
  networkKey: string;
  roomCode: string | null;
  relayTargetId: string | null;
  isAlive: boolean;
}

interface Room {
  code: string;
  hostId: string;
  peers: Set<string>;
  createdAt: number;
  graceTimer: ReturnType<typeof setTimeout> | null;
}

const clients = new Map<string, ClientSession>();
const rooms = new Map<string, Room>();

function sanitizeText(input: unknown, maxLen: number, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeRoomCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length < 4 || cleaned.length > 8) return null;
  return cleaned;
}

function sanitizeDeviceType(input: unknown): DeviceType {
  if (input === 'mobile' || input === 'tablet' || input === 'desktop') {
    return input;
  }
  return 'desktop';
}

function getNetworkKey(req: http.IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  let ip = '';
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    ip = forwarded.split(',')[0].trim();
  } else if (Array.isArray(forwarded) && forwarded.length > 0) {
    ip = forwarded[0].trim();
  } else {
    ip = req.socket.remoteAddress || 'unknown';
  }
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

function generateRoomCode(): string {
  for (let i = 0; i < 40; i++) {
    const code = String(crypto.randomInt(1000, 10000));
    if (!rooms.has(code)) return code;
  }
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return code;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function clearRoomGraceTimer(room: Room): void {
  if (room.graceTimer !== null) {
    clearTimeout(room.graceTimer);
    room.graceTimer = null;
  }
}

function broadcastRadar(networkKey: string): void {
  const networkClients: ClientSession[] = [];
  for (const client of clients.values()) {
    if (client.networkKey === networkKey && client.ws.readyState === WebSocket.OPEN) {
      networkClients.push(client);
    }
  }

  for (const recipient of networkClients) {
    const nearby = networkClients
      .filter((other) => other.id !== recipient.id)
      .map((other) => ({
        id: other.id,
        name: other.name,
        deviceType: other.deviceType,
        inRoom: other.roomCode !== null,
      }));
    sendJson(recipient.ws, { type: 'radar:update', peers: nearby });
  }
}

function getRoomPeersPayload(room: Room) {
  const list: Array<{ id: string; name: string; deviceType: DeviceType }> = [];
  for (const peerId of room.peers) {
    const peer = clients.get(peerId);
    if (peer && peer.ws.readyState === WebSocket.OPEN) {
      list.push({
        id: peer.id,
        name: peer.name,
        deviceType: peer.deviceType,
      });
    }
  }
  return list;
}

function leaveCurrentRoom(client: ClientSession, immediateDeleteIfEmpty: boolean): void {
  const code = client.roomCode;
  if (!code) return;

  client.roomCode = null;
  client.relayTargetId = null;

  const room = rooms.get(code);
  if (!room) return;

  room.peers.delete(client.id);

  if (room.peers.size === 0) {
    if (immediateDeleteIfEmpty) {
      clearRoomGraceTimer(room);
      rooms.delete(code);
    } else {
      clearRoomGraceTimer(room);
      room.graceTimer = setTimeout(() => {
        const current = rooms.get(code);
        if (current && current.peers.size === 0) {
          rooms.delete(code);
        }
      }, ROOM_GRACE_MS);
    }
  } else {
    for (const peerId of room.peers) {
      const peer = clients.get(peerId);
      if (peer) {
        if (peer.relayTargetId === client.id) {
          peer.relayTargetId = null;
        }
        sendJson(peer.ws, {
          type: 'room:peer-left',
          peerId: client.id,
          peers: getRoomPeersPayload(room),
        });
      }
    }
  }

  broadcastRadar(client.networkKey);
}

function joinRoom(client: ClientSession, code: string, createIfMissing = false): Room | null {
  let room = rooms.get(code);
  if (!room) {
    if (!createIfMissing) return null;
    room = {
      code,
      hostId: client.id,
      peers: new Set(),
      createdAt: Date.now(),
      graceTimer: null,
    };
    rooms.set(code, room);
  }

  clearRoomGraceTimer(room);

  if (client.roomCode === code) {
    room.peers.add(client.id);
    sendJson(client.ws, {
      type: 'room:joined',
      code,
      peers: getRoomPeersPayload(room),
    });
    return room;
  }

  leaveCurrentRoom(client, false);

  room.peers.add(client.id);
  client.roomCode = code;

  const peersPayload = getRoomPeersPayload(room);

  sendJson(client.ws, {
    type: 'room:joined',
    code,
    peers: peersPayload,
  });

  for (const peerId of room.peers) {
    if (peerId === client.id) continue;
    const peer = clients.get(peerId);
    if (peer) {
      sendJson(peer.ws, {
        type: 'room:peer-joined',
        peer: {
          id: client.id,
          name: client.name,
          deviceType: client.deviceType,
        },
        peers: peersPayload,
      });
    }
  }

  broadcastRadar(client.networkKey);
  return room;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeRooms: rooms.size, connectedDevices: clients.size });
  });

  const server = http.createServer(app);

  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 4 * 1024 * 1024,
  });

  wss.on('connection', (ws, req) => {
    const clientId = crypto.randomUUID();
    const networkKey = getNetworkKey(req);

    const session: ClientSession = {
      id: clientId,
      ws,
      name: 'Device',
      deviceType: 'desktop',
      networkKey,
      roomCode: null,
      relayTargetId: null,
      isAlive: true,
    };

    clients.set(clientId, session);

    sendJson(ws, {
      type: 'welcome',
      clientId,
    });

    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('message', (data, isBinary) => {
      session.isAlive = true;

      // Pure RAM pass-through for fallback video chunks between peers in the same room
      if (isBinary) {
        if (!session.roomCode) return;
        const room = rooms.get(session.roomCode);
        if (!room) return;

        if (session.relayTargetId && room.peers.has(session.relayTargetId)) {
          const target = clients.get(session.relayTargetId);
          if (target && target.ws.readyState === WebSocket.OPEN) {
            target.ws.send(data, { binary: true });
          }
          return;
        }

        for (const peerId of room.peers) {
          if (peerId === session.id) continue;
          const peer = clients.get(peerId);
          if (peer && peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(data, { binary: true });
          }
        }
        return;
      }

      const rawText = typeof data === 'string' ? data : data.toString('utf8');
      if (rawText.length > 65536) return;

      let msg: Record<string, unknown>;
      try {
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;
      if (typeof type !== 'string') return;

      switch (type) {
        case 'ping': {
          sendJson(ws, { type: 'pong' });
          break;
        }

        case 'register': {
          session.name = sanitizeText(msg.name, 32, 'My Device');
          session.deviceType = sanitizeDeviceType(msg.deviceType);
          broadcastRadar(session.networkKey);
          break;
        }

        case 'room:create': {
          leaveCurrentRoom(session, true);
          const code = generateRoomCode();
          const room: Room = {
            code,
            hostId: session.id,
            peers: new Set([session.id]),
            createdAt: Date.now(),
            graceTimer: null,
          };
          rooms.set(code, room);
          session.roomCode = code;
          sendJson(ws, {
            type: 'room:created',
            code,
            peers: getRoomPeersPayload(room),
          });
          broadcastRadar(session.networkKey);
          break;
        }

        case 'room:join': {
          const code = sanitizeRoomCode(msg.code);
          if (!code) {
            sendJson(ws, { type: 'room:error', message: 'Enter a valid 4 to 8 character room code.' });
            return;
          }
          const room = joinRoom(session, code, false);
          if (!room) {
            sendJson(ws, { type: 'room:error', message: `No active transfer room found for code ${code}.` });
            return;
          }
          break;
        }

        case 'room:rejoin': {
          const code = sanitizeRoomCode(msg.code);
          if (!code) return;
          joinRoom(session, code, true);
          break;
        }

        case 'room:leave': {
          leaveCurrentRoom(session, true);
          sendJson(ws, { type: 'room:left' });
          break;
        }

        case 'radar:invite': {
          const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
          const target = clients.get(targetId);
          if (!target || target.networkKey !== session.networkKey || target.ws.readyState !== WebSocket.OPEN) {
            sendJson(ws, { type: 'room:error', message: 'That nearby device is no longer available.' });
            return;
          }

          let code = session.roomCode;
          if (!code || !rooms.has(code)) {
            leaveCurrentRoom(session, false);
            code = generateRoomCode();
            const room: Room = {
              code,
              hostId: session.id,
              peers: new Set([session.id]),
              createdAt: Date.now(),
              graceTimer: null,
            };
            rooms.set(code, room);
            session.roomCode = code;
            sendJson(ws, {
              type: 'room:created',
              code,
              peers: getRoomPeersPayload(room),
            });
          }

          sendJson(target.ws, {
            type: 'radar:invited',
            fromId: session.id,
            fromName: session.name,
            fromDeviceType: session.deviceType,
            code,
          });
          break;
        }

        case 'radar:decline': {
          const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
          const target = clients.get(targetId);
          if (target && target.networkKey === session.networkKey) {
            sendJson(target.ws, {
              type: 'radar:declined',
              fromName: session.name,
            });
          }
          break;
        }

        case 'webrtc:signal':
        case 'transfer:control': {
          if (!session.roomCode) return;
          const room = rooms.get(session.roomCode);
          if (!room) return;

          const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
          if (!targetId || !room.peers.has(targetId) || targetId === session.id) return;

          const target = clients.get(targetId);
          if (!target || target.ws.readyState !== WebSocket.OPEN) return;

          if (type === 'transfer:control' && msg.action === 'relay:start') {
            session.relayTargetId = targetId;
          }

          sendJson(target.ws, {
            ...msg,
            fromId: session.id,
          });
          break;
        }

        default:
          break;
      }
    });

    ws.on('close', () => {
      // Keep the room alive during grace window so direct page refreshes restore seamlessly
      leaveCurrentRoom(session, false);
      clients.delete(clientId);
      broadcastRadar(session.networkKey);
    });
  });

  const heartbeat = setInterval(() => {
    for (const [id, client] of clients.entries()) {
      if (!client.isAlive) {
        client.ws.terminate();
        leaveCurrentRoom(client, false);
        clients.delete(id);
        broadcastRadar(client.networkKey);
        continue;
      }
      client.isAlive = false;
      client.ws.ping();
    }
  }, 25000);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SwiftBeam server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
