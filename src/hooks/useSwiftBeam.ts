import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveTransfer,
  DeviceType,
  IncomingInvite,
  PeerInfo,
  ReceivedVideo,
  TransportMode,
  VideoQueueItem,
} from '../types/transfer';
import {
  detectDeviceType,
  getDefaultDeviceName,
  sanitizeFileName,
  saveDeviceName,
} from '../utils/device';

const CHUNK_SIZE = 64 * 1024; // 64 KB chunks
const MAX_BUFFERED_AMOUNT = 512 * 1024; // 512 KB socket buffer ceiling
const MAX_RELAY_IN_FLIGHT = 1536 * 1024; // 1.5 MB window ahead of far-peer ACKs
const ACK_INTERVAL_BYTES = 384 * 1024; // Send ACK every 384 KB
const ACK_INTERVAL_MS = 250; // Or at least every 250ms
const ROOM_STORAGE_KEY = 'swiftbeam_active_room';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

interface IncomingStream {
  transferId: string;
  peerId: string;
  peerName: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  chunks: ArrayBuffer[];
  bytesReceived: number;
  lastAckedBytes: number;
  lastAckAt: number;
  startedAt: number;
  lastUiUpdate: number;
  transport: TransportMode;
}

interface OutgoingAckState {
  ackedBytes: number;
  done: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function readStoredRoomCode(): string | null {
  try {
    const val = window.sessionStorage.getItem(ROOM_STORAGE_KEY);
    if (val && /^[A-Z0-9]{4,8}$/.test(val)) return val;
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeStoredRoomCode(code: string | null): void {
  try {
    if (code) {
      window.sessionStorage.setItem(ROOM_STORAGE_KEY, code);
    } else {
      window.sessionStorage.removeItem(ROOM_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function useSwiftBeam() {
  const deviceTypeRef = useRef<DeviceType>(detectDeviceType());
  const [deviceName, setDeviceName] = useState<string>(() =>
    getDefaultDeviceName(deviceTypeRef.current)
  );
  const deviceNameRef = useRef(deviceName);
  deviceNameRef.current = deviceName;

  const [clientId, setClientId] = useState<string | null>(null);
  const clientIdRef = useRef<string | null>(null);
  clientIdRef.current = clientId;

  const [wsConnected, setWsConnected] = useState(false);
  const [nearbyPeers, setNearbyPeers] = useState<PeerInfo[]>([]);
  const [roomCode, setRoomCode] = useState<string | null>(() => readStoredRoomCode());
  const roomCodeRef = useRef<string | null>(roomCode);
  roomCodeRef.current = roomCode;

  const [roomPeers, setRoomPeers] = useState<PeerInfo[]>([]);
  const roomPeersRef = useRef<PeerInfo[]>([]);
  roomPeersRef.current = roomPeers;

  const [p2pPeers, setP2pPeers] = useState<Record<string, boolean>>({});
  const [incomingInvite, setIncomingInvite] = useState<IncomingInvite | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [transfers, setTransfers] = useState<ActiveTransfer[]>([]);
  const [receivedVideos, setReceivedVideos] = useState<ReceivedVideo[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const dcsRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const incomingStreamsRef = useRef<Map<string, IncomingStream>>(new Map());
  const outgoingAckRef = useRef<Map<string, OutgoingAckState>>(new Map());
  const activeRelayPeerRef = useRef<string | null>(null);
  const cancelledTransfersRef = useRef<Set<string>>(new Set());
  const pendingJoinCodeRef = useRef<string | null>(null);
  const receivedVideosRef = useRef<ReceivedVideo[]>([]);
  receivedVideosRef.current = receivedVideos;

  // Read ?join=CODE on initial load; otherwise preserve any stored room across direct refreshes
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const joinCode = params.get('join');
      if (joinCode && joinCode.trim().length >= 4) {
        const cleanCode = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        pendingJoinCodeRef.current = cleanCode;
        writeStoredRoomCode(cleanCode);
        params.delete('join');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {
      // Ignore URL parsing errors
    }
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const upsertTransfer = useCallback((item: ActiveTransfer) => {
    setTransfers((prev) => {
      const idx = prev.findIndex((t) => t.id === item.id);
      if (idx === -1) return [item, ...prev];
      const next = [...prev];
      next[idx] = item;
      return next;
    });
  }, []);

  const updateTransfer = useCallback((id: string, patch: Partial<ActiveTransfer>) => {
    setTransfers((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
    );
  }, []);

  const getPeerName = useCallback((peerId: string): string => {
    const found = roomPeersRef.current.find((p) => p.id === peerId);
    return found?.name || 'Connected Device';
  }, []);

  const sendAckToSender = useCallback(
    (stream: IncomingStream, isDone: boolean) => {
      const payload = {
        transferId: stream.transferId,
        bytesReceived: stream.bytesReceived,
        done: isDone,
      };
      if (stream.transport === 'p2p') {
        const dc = dcsRef.current.get(stream.peerId);
        if (dc && dc.readyState === 'open') {
          dc.send(JSON.stringify({ kind: isDone ? 'transfer:done' : 'transfer:ack', ...payload }));
          return;
        }
      }
      sendWs({
        type: 'transfer:control',
        action: isDone ? 'relay:done' : 'relay:ack',
        targetId: stream.peerId,
        ...payload,
      });
    },
    [sendWs]
  );

  const handleIncomingControl = useCallback(
    (peerId: string, msg: Record<string, unknown>, transport: TransportMode) => {
      const kind = typeof msg.kind === 'string' ? msg.kind : typeof msg.action === 'string' ? msg.action : '';

      if (kind === 'transfer:start' || kind === 'relay:start') {
        const transferId = typeof msg.transferId === 'string' ? msg.transferId : crypto.randomUUID();
        const fileName = sanitizeFileName(typeof msg.fileName === 'string' ? msg.fileName : 'video.mp4');
        const fileSize = typeof msg.fileSize === 'number' && msg.fileSize >= 0 ? msg.fileSize : 0;
        const mimeType = typeof msg.mimeType === 'string' && msg.mimeType ? msg.mimeType : 'video/mp4';
        const peerName = getPeerName(peerId);

        const stream: IncomingStream = {
          transferId,
          peerId,
          peerName,
          fileName,
          fileSize,
          mimeType,
          chunks: [],
          bytesReceived: 0,
          lastAckedBytes: 0,
          lastAckAt: performance.now(),
          startedAt: performance.now(),
          lastUiUpdate: 0,
          transport,
        };
        incomingStreamsRef.current.set(peerId, stream);
        if (transport === 'relay') {
          activeRelayPeerRef.current = peerId;
        }

        upsertTransfer({
          id: transferId,
          direction: 'receive',
          peerId,
          peerName,
          fileName,
          fileSize,
          mimeType,
          bytesTransferred: 0,
          peerBytesConfirmed: 0,
          speedBps: 0,
          etaSeconds: null,
          status: 'transferring',
          transport,
        });
      } else if (kind === 'transfer:end' || kind === 'relay:end') {
        const stream = incomingStreamsRef.current.get(peerId);
        if (!stream) return;
        incomingStreamsRef.current.delete(peerId);
        if (activeRelayPeerRef.current === peerId) {
          activeRelayPeerRef.current = null;
        }

        sendAckToSender(stream, true);

        const blob = new Blob(stream.chunks, { type: stream.mimeType || 'video/mp4' });
        stream.chunks = [];
        const blobUrl = URL.createObjectURL(blob);

        const elapsed = Math.max(0.05, (performance.now() - stream.startedAt) / 1000);
        const speedBps = stream.bytesReceived / elapsed;

        updateTransfer(stream.transferId, {
          bytesTransferred: stream.bytesReceived,
          peerBytesConfirmed: stream.bytesReceived,
          speedBps,
          etaSeconds: 0,
          status: 'completed',
        });

        setReceivedVideos((prev) => [
          {
            id: stream.transferId,
            fileName: stream.fileName,
            fileSize: blob.size || stream.fileSize,
            mimeType: stream.mimeType,
            blobUrl,
            blob,
            fromName: stream.peerName,
            receivedAt: Date.now(),
            transport: stream.transport,
          },
          ...prev,
        ]);
      } else if (kind === 'transfer:cancel' || kind === 'relay:cancel') {
        const transferId = typeof msg.transferId === 'string' ? msg.transferId : '';
        if (transferId) {
          cancelledTransfersRef.current.add(transferId);
          updateTransfer(transferId, { status: 'cancelled' });
        }
        const stream = incomingStreamsRef.current.get(peerId);
        if (stream && (!transferId || stream.transferId === transferId)) {
          stream.chunks = [];
          incomingStreamsRef.current.delete(peerId);
          if (activeRelayPeerRef.current === peerId) {
            activeRelayPeerRef.current = null;
          }
        }
      } else if (
        kind === 'transfer:ack' ||
        kind === 'relay:ack' ||
        kind === 'transfer:done' ||
        kind === 'relay:done'
      ) {
        const transferId = typeof msg.transferId === 'string' ? msg.transferId : '';
        const bytesReceived = typeof msg.bytesReceived === 'number' ? msg.bytesReceived : 0;
        const isDone = kind === 'transfer:done' || kind === 'relay:done' || msg.done === true;
        if (!transferId) return;

        const state = outgoingAckRef.current.get(transferId) || { ackedBytes: 0, done: false };
        state.ackedBytes = Math.max(state.ackedBytes, bytesReceived);
        if (isDone) state.done = true;
        outgoingAckRef.current.set(transferId, state);

        updateTransfer(transferId, {
          peerBytesConfirmed: state.ackedBytes,
          ...(isDone ? { status: 'completed', etaSeconds: 0 } : {}),
        });
      }
    },
    [getPeerName, sendAckToSender, updateTransfer, upsertTransfer]
  );

  const handleIncomingBinary = useCallback(
    (peerId: string, chunk: ArrayBuffer) => {
      const stream = incomingStreamsRef.current.get(peerId);
      if (!stream) return;

      stream.chunks.push(chunk);
      stream.bytesReceived += chunk.byteLength;

      const now = performance.now();

      // Periodically acknowledge received bytes so far-apart sender stays paced and synced
      if (
        stream.bytesReceived - stream.lastAckedBytes >= ACK_INTERVAL_BYTES ||
        now - stream.lastAckAt >= ACK_INTERVAL_MS
      ) {
        stream.lastAckedBytes = stream.bytesReceived;
        stream.lastAckAt = now;
        sendAckToSender(stream, false);
      }

      if (now - stream.lastUiUpdate >= 80 || stream.bytesReceived >= stream.fileSize) {
        stream.lastUiUpdate = now;
        const elapsed = Math.max(0.05, (now - stream.startedAt) / 1000);
        const speedBps = stream.bytesReceived / elapsed;
        const remaining = Math.max(0, stream.fileSize - stream.bytesReceived);
        const etaSeconds = speedBps > 0 ? remaining / speedBps : null;

        updateTransfer(stream.transferId, {
          bytesTransferred: stream.bytesReceived,
          peerBytesConfirmed: stream.bytesReceived,
          speedBps,
          etaSeconds,
        });
      }
    },
    [sendAckToSender, updateTransfer]
  );

  const cleanupPeerConnection = useCallback((peerId: string) => {
    const dc = dcsRef.current.get(peerId);
    if (dc) {
      try {
        dc.close();
      } catch {
        // Ignore close error
      }
      dcsRef.current.delete(peerId);
    }
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore close error
      }
      pcsRef.current.delete(peerId);
    }
    setP2pPeers((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  const cleanupAllPeers = useCallback(() => {
    for (const peerId of Array.from(pcsRef.current.keys())) {
      cleanupPeerConnection(peerId);
    }
    incomingStreamsRef.current.clear();
    activeRelayPeerRef.current = null;
  }, [cleanupPeerConnection]);

  const setupDataChannel = useCallback(
    (peerId: string, dc: RTCDataChannel) => {
      dc.binaryType = 'arraybuffer';
      dcsRef.current.set(peerId, dc);

      dc.onopen = () => {
        setP2pPeers((prev) => ({ ...prev, [peerId]: true }));
      };

      dc.onclose = () => {
        setP2pPeers((prev) => ({ ...prev, [peerId]: false }));
      };

      dc.onerror = () => {
        setP2pPeers((prev) => ({ ...prev, [peerId]: false }));
      };

      dc.onmessage = async (event) => {
        if (typeof event.data === 'string') {
          try {
            const parsed = JSON.parse(event.data);
            if (parsed && typeof parsed === 'object') {
              handleIncomingControl(peerId, parsed as Record<string, unknown>, 'p2p');
            }
          } catch {
            // Ignore malformed control payload
          }
          return;
        }

        if (event.data instanceof ArrayBuffer) {
          handleIncomingBinary(peerId, event.data);
        } else if (event.data instanceof Blob) {
          const buf = await event.data.arrayBuffer();
          handleIncomingBinary(peerId, buf);
        }
      };
    },
    [handleIncomingBinary, handleIncomingControl]
  );

  const ensurePeerConnection = useCallback(
    async (peerId: string, initiateIfLeader: boolean): Promise<RTCPeerConnection> => {
      const existing = pcsRef.current.get(peerId);
      if (existing && existing.connectionState !== 'failed' && existing.connectionState !== 'closed') {
        return existing;
      }
      if (existing) {
        cleanupPeerConnection(peerId);
      }

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcsRef.current.set(peerId, pc);

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({
            type: 'webrtc:signal',
            targetId: peerId,
            signalType: 'ice',
            candidate: event.candidate,
          });
        }
      };

      pc.ondatachannel = (event) => {
        setupDataChannel(peerId, event.channel);
      };

      pc.onconnectionstatechange = () => {
        if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'disconnected' ||
          pc.connectionState === 'closed'
        ) {
          setP2pPeers((prev) => ({ ...prev, [peerId]: false }));
        }
      };

      const myId = clientIdRef.current;
      if (initiateIfLeader && myId && myId < peerId) {
        const dc = pc.createDataChannel('swiftbeam', { ordered: true });
        setupDataChannel(peerId, dc);
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendWs({
            type: 'webrtc:signal',
            targetId: peerId,
            signalType: 'offer',
            sdp: pc.localDescription,
          });
        } catch {
          // Relay fallback handles transfer automatically
        }
      }

      return pc;
    },
    [cleanupPeerConnection, sendWs, setupDataChannel]
  );

  // Connect WebSocket signaling channel with keepalive & session restoration
  useEffect(() => {
    let active = true;
    let reconnectTimer: number | null = null;
    let keepaliveTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (!active) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        attempt = 0;
        setWsConnected(true);
        setRoomError(null);
        ws.send(
          JSON.stringify({
            type: 'register',
            name: deviceNameRef.current,
            deviceType: deviceTypeRef.current,
          })
        );

        if (pendingJoinCodeRef.current) {
          const code = pendingJoinCodeRef.current;
          pendingJoinCodeRef.current = null;
          ws.send(JSON.stringify({ type: 'room:join', code }));
        } else {
          const savedRoom = roomCodeRef.current || readStoredRoomCode();
          if (savedRoom) {
            ws.send(JSON.stringify({ type: 'room:rejoin', code: savedRoom }));
          }
        }

        if (keepaliveTimer !== null) window.clearInterval(keepaliveTimer);
        keepaliveTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20000);
      };

      ws.onmessage = async (event) => {
        if (!active) return;

        if (event.data instanceof ArrayBuffer) {
          const peerId = activeRelayPeerRef.current;
          if (peerId) {
            handleIncomingBinary(peerId, event.data);
          }
          return;
        }

        if (event.data instanceof Blob) {
          const peerId = activeRelayPeerRef.current;
          if (peerId) {
            const buf = await event.data.arrayBuffer();
            handleIncomingBinary(peerId, buf);
          }
          return;
        }

        if (typeof event.data !== 'string') return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = msg.type;
        if (typeof type !== 'string') return;

        switch (type) {
          case 'pong':
            break;

          case 'welcome': {
            if (typeof msg.clientId === 'string') {
              setClientId(msg.clientId);
              clientIdRef.current = msg.clientId;
            }
            break;
          }

          case 'radar:update': {
            if (Array.isArray(msg.peers)) {
              setNearbyPeers(msg.peers as PeerInfo[]);
            }
            break;
          }

          case 'radar:invited': {
            setIncomingInvite({
              fromId: String(msg.fromId || ''),
              fromName: String(msg.fromName || 'Nearby Device'),
              fromDeviceType: (msg.fromDeviceType as DeviceType) || 'desktop',
              code: String(msg.code || ''),
            });
            break;
          }

          case 'radar:declined': {
            setRoomError(`${String(msg.fromName || 'Device')} declined the connection.`);
            break;
          }

          case 'room:created': {
            cleanupAllPeers();
            setRoomError(null);
            const code = typeof msg.code === 'string' ? msg.code : null;
            setRoomCode(code);
            roomCodeRef.current = code;
            writeStoredRoomCode(code);
            setRoomPeers(Array.isArray(msg.peers) ? (msg.peers as PeerInfo[]) : []);
            break;
          }

          case 'room:joined': {
            cleanupAllPeers();
            setRoomError(null);
            setIncomingInvite(null);
            const code = typeof msg.code === 'string' ? msg.code : null;
            const peers = Array.isArray(msg.peers) ? (msg.peers as PeerInfo[]) : [];
            setRoomCode(code);
            roomCodeRef.current = code;
            writeStoredRoomCode(code);
            setRoomPeers(peers);

            for (const p of peers) {
              if (p.id !== clientIdRef.current) {
                void ensurePeerConnection(p.id, true);
              }
            }
            break;
          }

          case 'room:peer-joined': {
            const peers = Array.isArray(msg.peers) ? (msg.peers as PeerInfo[]) : [];
            setRoomPeers(peers);
            const joined = msg.peer as PeerInfo | undefined;
            if (joined && joined.id !== clientIdRef.current) {
              void ensurePeerConnection(joined.id, true);
            }
            break;
          }

          case 'room:peer-left': {
            const peers = Array.isArray(msg.peers) ? (msg.peers as PeerInfo[]) : [];
            setRoomPeers(peers);
            if (typeof msg.peerId === 'string') {
              cleanupPeerConnection(msg.peerId);
            }
            break;
          }

          case 'room:left': {
            cleanupAllPeers();
            setRoomCode(null);
            roomCodeRef.current = null;
            writeStoredRoomCode(null);
            setRoomPeers([]);
            break;
          }

          case 'room:error': {
            setRoomError(typeof msg.message === 'string' ? msg.message : 'Unable to connect.');
            break;
          }

          case 'webrtc:signal': {
            const fromId = typeof msg.fromId === 'string' ? msg.fromId : '';
            if (!fromId) break;
            const pc = await ensurePeerConnection(fromId, false);
            const signalType = msg.signalType;

            try {
              if (signalType === 'offer' && msg.sdp) {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                sendWs({
                  type: 'webrtc:signal',
                  targetId: fromId,
                  signalType: 'answer',
                  sdp: pc.localDescription,
                });
              } else if (signalType === 'answer' && msg.sdp) {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
              } else if (signalType === 'ice' && msg.candidate) {
                await pc.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit));
              }
            } catch {
              // Relay fallback handles delivery cleanly
            }
            break;
          }

          case 'transfer:control': {
            const fromId = typeof msg.fromId === 'string' ? msg.fromId : '';
            if (fromId) {
              handleIncomingControl(fromId, msg, 'relay');
            }
            break;
          }

          default:
            break;
        }
      };

      ws.onclose = () => {
        if (!active) return;
        if (keepaliveTimer !== null) {
          window.clearInterval(keepaliveTimer);
          keepaliveTimer = null;
        }
        setWsConnected(false);
        cleanupAllPeers();
        setRoomPeers([]);
        // Keep roomCodeRef + sessionStorage intact so reconnect / refresh automatically rejoins!
        const delay = Math.min(4000, 800 * Math.pow(1.4, attempt));
        attempt++;
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (keepaliveTimer !== null) window.clearInterval(keepaliveTimer);
      cleanupAllPeers();
      if (wsRef.current) {
        wsRef.current.close();
      }
      for (const vid of receivedVideosRef.current) {
        URL.revokeObjectURL(vid.blobUrl);
      }
    };
  }, [
    cleanupAllPeers,
    cleanupPeerConnection,
    ensurePeerConnection,
    handleIncomingBinary,
    handleIncomingControl,
    sendWs,
  ]);

  const renameDevice = useCallback(
    (nextName: string) => {
      const cleaned = saveDeviceName(nextName);
      setDeviceName(cleaned);
      deviceNameRef.current = cleaned;
      sendWs({
        type: 'register',
        name: cleaned,
        deviceType: deviceTypeRef.current,
      });
    },
    [sendWs]
  );

  const createRoom = useCallback(() => {
    setRoomError(null);
    sendWs({ type: 'room:create' });
  }, [sendWs]);

  const joinRoom = useCallback(
    (code: string) => {
      const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleaned.length < 4) {
        setRoomError('Please enter a valid 4-character room code.');
        return;
      }
      setRoomError(null);
      sendWs({ type: 'room:join', code: cleaned });
    },
    [sendWs]
  );

  const leaveRoom = useCallback(() => {
    setRoomError(null);
    writeStoredRoomCode(null);
    roomCodeRef.current = null;
    setRoomCode(null);
    sendWs({ type: 'room:leave' });
  }, [sendWs]);

  const inviteNearbyPeer = useCallback(
    (targetId: string) => {
      setRoomError(null);
      sendWs({ type: 'radar:invite', targetId });
    },
    [sendWs]
  );

  const acceptInvite = useCallback(() => {
    if (!incomingInvite) return;
    const code = incomingInvite.code;
    setIncomingInvite(null);
    sendWs({ type: 'room:join', code });
  }, [incomingInvite, sendWs]);

  const declineInvite = useCallback(() => {
    if (!incomingInvite) return;
    sendWs({ type: 'radar:decline', targetId: incomingInvite.fromId });
    setIncomingInvite(null);
  }, [incomingInvite, sendWs]);

  const cancelTransfer = useCallback(
    (transferId: string, peerId: string, transport: TransportMode) => {
      cancelledTransfersRef.current.add(transferId);
      updateTransfer(transferId, { status: 'cancelled' });

      if (transport === 'p2p') {
        const dc = dcsRef.current.get(peerId);
        if (dc && dc.readyState === 'open') {
          dc.send(JSON.stringify({ kind: 'transfer:cancel', transferId }));
        }
      } else {
        sendWs({
          type: 'transfer:control',
          action: 'relay:cancel',
          targetId: peerId,
          transferId,
        });
      }
    },
    [sendWs, updateTransfer]
  );

  const waitForDataChannelOpen = async (peerId: string, timeoutMs: number): Promise<RTCDataChannel | null> => {
    const start = performance.now();
    while (performance.now() - start < timeoutMs) {
      const dc = dcsRef.current.get(peerId);
      if (dc && dc.readyState === 'open') return dc;
      const pc = pcsRef.current.get(peerId);
      if (pc && (pc.connectionState === 'failed' || pc.connectionState === 'closed')) {
        return null;
      }
      await sleep(80);
    }
    const dc = dcsRef.current.get(peerId);
    return dc && dc.readyState === 'open' ? dc : null;
  };

  const sendVideosToPeer = useCallback(
    async (peerId: string, items: VideoQueueItem[]) => {
      if (items.length === 0) return;
      const peerName = getPeerName(peerId);

      const transferJobs = items.map((item) => ({
        item,
        transferId: crypto.randomUUID(),
      }));

      for (const job of transferJobs) {
        outgoingAckRef.current.set(job.transferId, { ackedBytes: 0, done: false });
        upsertTransfer({
          id: job.transferId,
          direction: 'send',
          peerId,
          peerName,
          fileName: job.item.name,
          fileSize: job.item.size,
          mimeType: job.item.mimeType,
          bytesTransferred: 0,
          peerBytesConfirmed: 0,
          speedBps: 0,
          etaSeconds: null,
          status: 'queued',
          transport: dcsRef.current.get(peerId)?.readyState === 'open' ? 'p2p' : 'relay',
        });
      }

      for (const job of transferJobs) {
        const { item, transferId } = job;
        if (cancelledTransfersRef.current.has(transferId)) {
          continue;
        }

        updateTransfer(transferId, { status: 'connecting' });
        let dc = dcsRef.current.get(peerId);
        if (!dc || dc.readyState !== 'open') {
          dc = (await waitForDataChannelOpen(peerId, 2000)) ?? undefined;
        }

        const useP2p = Boolean(dc && dc.readyState === 'open');
        const transport: TransportMode = useP2p ? 'p2p' : 'relay';

        updateTransfer(transferId, {
          status: 'transferring',
          transport,
        });

        try {
          if (useP2p && dc) {
            dc.send(
              JSON.stringify({
                kind: 'transfer:start',
                transferId,
                fileName: item.name,
                fileSize: item.size,
                mimeType: item.mimeType,
              })
            );
          } else {
            sendWs({
              type: 'transfer:control',
              action: 'relay:start',
              targetId: peerId,
              transferId,
              fileName: item.name,
              fileSize: item.size,
              mimeType: item.mimeType,
            });
          }

          let offset = 0;
          const startedAt = performance.now();
          let lastUiUpdate = 0;

          while (offset < item.file.size) {
            if (cancelledTransfersRef.current.has(transferId)) {
              break;
            }

            if (useP2p && dc) {
              if (dc.readyState !== 'open') {
                throw new Error('Peer connection closed during transfer.');
              }
              while (dc.bufferedAmount > MAX_BUFFERED_AMOUNT) {
                if (cancelledTransfersRef.current.has(transferId)) break;
                await sleep(15);
              }
            } else {
              const ws = wsRef.current;
              if (!ws || ws.readyState !== WebSocket.OPEN) {
                throw new Error('Connection lost during transfer.');
              }
              while (ws.bufferedAmount > MAX_BUFFERED_AMOUNT) {
                if (cancelledTransfersRef.current.has(transferId)) break;
                await sleep(15);
              }

              // Flow-control pacing for far-apart devices over relay: wait if >1.5MB ahead of receiver ACK
              let stallWaitStart = performance.now();
              while (
                offset - (outgoingAckRef.current.get(transferId)?.ackedBytes ?? 0) >
                MAX_RELAY_IN_FLIGHT
              ) {
                if (cancelledTransfersRef.current.has(transferId)) break;
                if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
                  throw new Error('Connection lost during transfer.');
                }
                if (performance.now() - stallWaitStart > 8000) {
                  break; // Safety valve if receiver ACK delayed
                }
                await sleep(25);
              }
            }

            if (cancelledTransfersRef.current.has(transferId)) {
              break;
            }

            const end = Math.min(offset + CHUNK_SIZE, item.file.size);
            const buffer = await item.file.slice(offset, end).arrayBuffer();

            if (useP2p && dc) {
              dc.send(buffer);
            } else if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(buffer);
            }

            offset = end;
            const now = performance.now();
            if (now - lastUiUpdate >= 80 || offset >= item.file.size) {
              lastUiUpdate = now;
              const elapsed = Math.max(0.05, (now - startedAt) / 1000);
              const acked = outgoingAckRef.current.get(transferId)?.ackedBytes ?? 0;
              const effectiveBytes = useP2p ? offset : Math.max(acked, offset - MAX_RELAY_IN_FLIGHT);
              const speedBps = (acked > 0 ? acked : offset) / elapsed;
              const remaining = Math.max(0, item.file.size - effectiveBytes);
              const etaSeconds = speedBps > 0 ? remaining / speedBps : null;

              updateTransfer(transferId, {
                bytesTransferred: offset,
                speedBps,
                etaSeconds,
              });
            }
          }

          if (cancelledTransfersRef.current.has(transferId)) {
            continue;
          }

          if (useP2p && dc && dc.readyState === 'open') {
            dc.send(JSON.stringify({ kind: 'transfer:end', transferId }));
          } else {
            sendWs({
              type: 'transfer:control',
              action: 'relay:end',
              targetId: peerId,
              transferId,
            });
          }

          // Wait briefly for receiver's final confirmation so both screens hit 100% together
          const confirmWaitStart = performance.now();
          while (
            !outgoingAckRef.current.get(transferId)?.done &&
            performance.now() - confirmWaitStart < 4000
          ) {
            if (cancelledTransfersRef.current.has(transferId)) break;
            await sleep(50);
          }

          const elapsed = Math.max(0.05, (performance.now() - startedAt) / 1000);
          updateTransfer(transferId, {
            bytesTransferred: item.file.size,
            peerBytesConfirmed: item.file.size,
            speedBps: item.file.size / elapsed,
            etaSeconds: 0,
            status: 'completed',
          });
        } catch (err) {
          updateTransfer(transferId, {
            status: 'error',
            errorMessage: err instanceof Error ? err.message : 'Transfer failed.',
          });
        }
      }
    },
    [getPeerName, sendWs, updateTransfer, upsertTransfer]
  );

  const removeReceivedVideo = useCallback((id: string) => {
    setReceivedVideos((prev) => {
      const target = prev.find((v) => v.id === id);
      if (target) {
        URL.revokeObjectURL(target.blobUrl);
      }
      return prev.filter((v) => v.id !== id);
    });
  }, []);

  const clearCompletedTransfers = useCallback(() => {
    setTransfers((prev) =>
      prev.filter((t) => t.status === 'queued' || t.status === 'connecting' || t.status === 'transferring')
    );
  }, []);

  const remoteRoomPeers = roomPeers.filter((p) => p.id !== clientId);

  return {
    clientId,
    deviceName,
    deviceType: deviceTypeRef.current,
    renameDevice,
    wsConnected,
    nearbyPeers,
    roomCode,
    remoteRoomPeers,
    p2pPeers,
    incomingInvite,
    roomError,
    transfers,
    receivedVideos,
    createRoom,
    joinRoom,
    leaveRoom,
    inviteNearbyPeer,
    acceptInvite,
    declineInvite,
    sendVideosToPeer,
    cancelTransfer,
    removeReceivedVideo,
    clearCompletedTransfers,
  };
}
