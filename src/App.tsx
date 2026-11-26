import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Film,
  Pencil,
  Plus,
  QrCode,
  Radio,
  Send,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { DeviceIcon } from './components/DeviceIcon';
import { PairingPanel } from './components/PairingPanel';
import { VideoPlayerCard } from './components/VideoPlayerCard';
import { useSwiftBeam } from './hooks/useSwiftBeam';
import type { VideoQueueItem } from './types/transfer';
import {
  extractVideoMetadata,
  formatBytes,
  formatDuration,
  formatEta,
  formatSpeed,
  sanitizeFileName,
} from './utils/device';

export default function App() {
  const {
    deviceName,
    deviceType,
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
  } = useSwiftBeam();

  const [queue, setQueue] = useState<VideoQueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(deviceName);
  const [mobileTab, setMobileTab] = useState<'send' | 'receive'>('send');
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [modalCode, setModalCode] = useState('');
  const [targetPeerId, setTargetPeerId] = useState<string>('');
  const [pickerWarning, setPickerWarning] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Keep selected target peer synced with connected room peers
  useEffect(() => {
    if (remoteRoomPeers.length === 0) {
      setTargetPeerId('');
    } else if (!remoteRoomPeers.some((p) => p.id === targetPeerId)) {
      setTargetPeerId(remoteRoomPeers[0].id);
    }
  }, [remoteRoomPeers, targetPeerId]);

  const prevReceivedCountRef = useRef(0);

  // On mobile, switch to inbox automatically whenever a new video finishes arriving
  useEffect(() => {
    if (receivedVideos.length > prevReceivedCountRef.current) {
      setMobileTab('send');
    }
    prevReceivedCountRef.current = receivedVideos.length;
  }, [receivedVideos.length]);

  const addVideoFiles = async (fileList: FileList | File[]) => {
    setPickerWarning(null);
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const validVideos: File[] = [];
    let skipped = 0;

    for (const file of incoming) {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const isVideoExt = ['mp4', 'mov', 'webm', 'mkv', 'm4v', 'avi', '3gp', 'ogv'].includes(ext);
      if (file.type.startsWith('video/') || isVideoExt) {
        validVideos.push(file);
      } else {
        skipped++;
      }
    }

    if (skipped > 0) {
      setPickerWarning(
        skipped === 1
          ? 'Skipped 1 non-video file. Select video files such as MP4, MOV, or WebM.'
          : `Skipped ${skipped} non-video files. Select video files such as MP4, MOV, or WebM.`
      );
    }

    if (validVideos.length === 0) return;

    const newItems: VideoQueueItem[] = validVideos.map((file) => ({
      id: crypto.randomUUID(),
      file,
      name: sanitizeFileName(file.name),
      size: file.size,
      mimeType: file.type || 'video/mp4',
      durationSec: null,
      thumbnailUrl: null,
    }));

    setQueue((prev) => [...prev, ...newItems]);

    // Extract thumbnails & durations asynchronously without blocking UI
    for (const item of newItems) {
      void extractVideoMetadata(item.file).then(({ durationSec, thumbnailUrl }) => {
        if (durationSec === null && thumbnailUrl === null) return;
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, durationSec, thumbnailUrl } : q
          )
        );
      });
    }
  };

  const handleRemoveFromQueue = (id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSendNow = async () => {
    if (queue.length === 0) return;

    if (remoteRoomPeers.length === 0) {
      if (!roomCode) {
        createRoom();
      }
      setMobileTab('receive');
      return;
    }

    const peerId = targetPeerId || remoteRoomPeers[0].id;
    const itemsToSend = [...queue];
    setQueue([]);
    await sendVideosToPeer(peerId, itemsToSend);
  };

  const handleSaveDeviceName = (e: React.FormEvent) => {
    e.preventDefault();
    renameDevice(draftName);
    setEditingName(false);
  };

  const handleModalJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (modalCode.trim().length < 4) return;
    joinRoom(modalCode);
    setModalCode('');
    setJoinModalOpen(false);
    setMobileTab('receive');
  };

  const activeTargetPeer = remoteRoomPeers.find((p) => p.id === targetPeerId) || remoteRoomPeers[0];
  const hasCompletedTransfers = transfers.some(
    (t) => t.status === 'completed' || t.status === 'cancelled' || t.status === 'error'
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#0F172A]">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E4E7EC]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg sm:text-xl font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
          >
            SwiftBeam
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569]">
            <a
              href="#send"
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
            >
              Send Video
            </a>
            <a
              href="#receive"
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
            >
              Pair Device
            </a>
            <a
              href="#nearby"
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
            >
              Nearby Radar
            </a>
            <a
              href="#how-it-works"
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                setModalCode('');
                setJoinModalOpen(true);
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              Join with Code
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 flex flex-col gap-6 sm:gap-8">
        {/* Hero & Device Identity Row */}
        <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-2 border-b border-[#E4E7EC]">
          <div className="max-w-2xl">
            <h1 className="text-[clamp(1.75rem,3.4vw,2.65rem)] font-bold tracking-tight leading-[1.15] text-[#0F172A] [text-wrap:balance]">
              Share videos straight to your phone, with zero database.
            </h1>
            <p className="mt-2.5 text-sm sm:text-base text-[#475569] leading-relaxed">
              Select a video, scan the QR code or tap a nearby device, and stream directly to mobile. Nothing is stored on a server.
            </p>
          </div>

          {/* Device Identity & Live Connection State */}
          <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 shrink-0 pb-1">
            {editingName ? (
              <form onSubmit={handleSaveDeviceName} className="flex items-center gap-2">
                <label htmlFor="device-name-input" className="sr-only">
                  Device name
                </label>
                <input
                  id="device-name-input"
                  type="text"
                  maxLength={32}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  autoFocus
                  className="min-h-[44px] w-44 px-3 py-1.5 rounded-xl border border-[#0066FF] bg-white text-sm font-medium text-[#0F172A] focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Save device name"
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-[#0066FF] text-white flex items-center justify-center hover:bg-[#0052CC] transition-colors"
                >
                  <Check className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <div className="flex items-center gap-3 bg-white border border-[#E4E7EC] rounded-xl px-3.5 py-2">
                <span className="text-[#0066FF]">
                  <DeviceIcon type={deviceType} className="w-4 h-4" />
                </span>
                <div className="text-left">
                  <div className="text-xs text-[#64748B] flex items-center gap-1.5">
                    <span>This device</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-[#0F172A]">
                      {wsConnected ? (
                        <>
                          <Wifi className="w-3 h-3 text-[#059669]" />
                          <span>Online</span>
                        </>
                      ) : (
                        <>
                          <WifiOff className="w-3 h-3 text-[#D97706]" />
                          <span>Reconnecting</span>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-[#0F172A] truncate max-w-[180px]">
                    {deviceName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(deviceName);
                    setEditingName(true);
                  }}
                  aria-label="Rename this device"
                  className="min-h-[40px] min-w-[40px] -mr-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] flex items-center justify-center transition-colors"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Live & Recent Transfers (Always visible on both Sender and Receiver regardless of mobile tab) */}
        {transfers.length > 0 && (
          <section className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-[#0F172A]">
                Live Transfers
              </h2>
              {hasCompletedTransfers && (
                <button
                  type="button"
                  onClick={clearCompletedTransfers}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap"
                >
                  Clear finished
                </button>
              )}
            </div>

            <ul className="divide-y divide-[#E4E7EC]">
              {transfers.map((tr) => {
                const sentPct =
                  tr.fileSize > 0
                    ? Math.min(100, Math.round((tr.bytesTransferred / tr.fileSize) * 100))
                    : tr.status === 'completed'
                    ? 100
                    : 0;
                const confirmedPct =
                  tr.fileSize > 0 && tr.peerBytesConfirmed > 0
                    ? Math.min(100, Math.round((tr.peerBytesConfirmed / tr.fileSize) * 100))
                    : tr.status === 'completed'
                    ? 100
                    : tr.direction === 'send' && tr.transport === 'relay'
                    ? 0
                    : sentPct;
                const displayPct = tr.direction === 'send' ? confirmedPct : sentPct;
                const isActive =
                  tr.status === 'queued' ||
                  tr.status === 'connecting' ||
                  tr.status === 'transferring';
                const eta = formatEta(tr.etaSeconds);

                return (
                  <li key={tr.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col gap-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#0F172A] truncate">
                          {tr.direction === 'send' ? 'Sending' : 'Receiving'}: {tr.fileName}
                        </p>
                        <p className="text-xs text-[#64748B] mt-0.5 flex flex-wrap items-center gap-1.5 tabular-nums">
                          <span>
                            {formatBytes(
                              tr.direction === 'send' && tr.peerBytesConfirmed > 0
                                ? tr.peerBytesConfirmed
                                : tr.bytesTransferred
                            )}{' '}
                            / {formatBytes(tr.fileSize)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{tr.peerName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{tr.transport === 'p2p' ? 'Direct P2P' : 'Live Relay'}</span>
                          {tr.direction === 'send' && isActive && sentPct !== confirmedPct && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Sent {sentPct}% · Receiver {confirmedPct}%</span>
                            </>
                          )}
                          {tr.status === 'transferring' && tr.speedBps > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[#0066FF]">
                                {formatSpeed(tr.speedBps)}
                              </span>
                            </>
                          )}
                          {tr.status === 'transferring' && eta && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{eta}</span>
                            </>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-base sm:text-lg font-mono font-bold tabular-nums ${
                            tr.status === 'completed'
                              ? 'text-[#059669]'
                              : tr.status === 'error' || tr.status === 'cancelled'
                              ? 'text-[#DC2626]'
                              : 'text-[#0066FF]'
                          }`}
                        >
                          {tr.status === 'completed'
                            ? '100%'
                            : tr.status === 'cancelled'
                            ? 'Cancelled'
                            : tr.status === 'error'
                            ? 'Failed'
                            : `${displayPct}%`}
                        </span>

                        {isActive && (
                          <button
                            type="button"
                            onClick={() => cancelTransfer(tr.id, tr.peerId, tr.transport)}
                            aria-label={`Cancel ${tr.fileName}`}
                            className="min-h-[36px] min-w-[36px] rounded-lg text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] flex items-center justify-center transition-colors"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="w-full h-2 rounded-full bg-[#E2E8F0] overflow-hidden">
                      <div
                        className={`h-full w-full origin-left transition-transform duration-150 ${
                          tr.status === 'completed'
                            ? 'bg-[#059669]'
                            : tr.status === 'error' || tr.status === 'cancelled'
                            ? 'bg-[#DC2626]'
                            : 'bg-[#0066FF]'
                        }`}
                        style={{ transform: `scaleX(${displayPct / 100})` }}
                      />
                    </div>

                    {tr.errorMessage && (
                      <p className="text-xs text-[#DC2626]">{tr.errorMessage}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Mobile Segmented Switcher (Thumb-friendly mode toggle on phones/tablets) */}
        <div className="lg:hidden grid grid-cols-2 gap-1 p-1 bg-[#E2E8F0]/70 rounded-xl">
          <button
            type="button"
            onClick={() => setMobileTab('send')}
            className={`min-h-[44px] px-3 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
              mobileTab === 'send'
                ? 'bg-white text-[#0F172A] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Send &amp; Inbox{receivedVideos.length > 0 ? ` (${receivedVideos.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('receive')}
            className={`min-h-[44px] px-3 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
              mobileTab === 'receive'
                ? 'bg-white text-[#0F172A] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Pair &amp; Radar{remoteRoomPeers.length > 0 ? ' · Connected' : ''}
          </button>
        </div>

        {/* Main 2-Column Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Left Column: Video Picker, Active Transfers, Received Videos */}
          <div
            id="send"
            className={`lg:col-span-7 flex flex-col gap-6 ${
              mobileTab === 'send' ? 'flex' : 'hidden lg:flex'
            }`}
          >
            {activeTargetPeer && (
              <div className="rounded-2xl bg-[#EFF6FF] border border-[#BFDBFE] px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Wifi className="w-4 h-4 text-[#0066FF] shrink-0" />
                  <p className="text-xs sm:text-sm font-medium text-[#0F172A] truncate">
                    Connected to <span className="font-semibold">{activeTargetPeer.name}</span>
                  </p>
                </div>
                <span className="text-xs text-[#0052CC] font-medium whitespace-nowrap shrink-0">
                  {p2pPeers[activeTargetPeer.id] ? 'Direct P2P' : 'Live Relay'}
                </span>
              </div>
            )}

            {/* Video Dropzone & Queue Card */}
            <section className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 flex flex-col gap-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base sm:text-lg font-semibold text-[#0F172A]">
                    Select Video to Send
                  </h2>
                  <p className="text-xs sm:text-sm text-[#64748B] mt-0.5">
                    MP4, MOV, WebM, or MKV at original quality without compression
                  </p>
                </div>

                {queue.length > 0 && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-[#E4E7EC] hover:bg-[#F8FAFC] text-xs sm:text-sm font-medium text-[#0F172A] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add More</span>
                  </button>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                multiple
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files) {
                    void addVideoFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />

              {pickerWarning && (
                <div
                  role="status"
                  className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2.5 text-xs sm:text-sm text-[#92400E]"
                >
                  {pickerWarning}
                </div>
              )}

              {queue.length === 0 ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    if (e.dataTransfer.files) {
                      void addVideoFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`w-full rounded-2xl border-2 border-dashed px-6 py-10 sm:py-12 flex flex-col items-center justify-center text-center gap-3 transition-colors cursor-pointer ${
                    isDragging
                      ? 'border-[#0066FF] bg-[#EFF6FF]'
                      : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#0066FF] hover:bg-[#F1F5F9]'
                  }`}
                >
                  <div className="w-12 h-12 rounded-2xl bg-white border border-[#E4E7EC] flex items-center justify-center text-[#0066FF]">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-sm sm:text-base font-semibold text-[#0F172A]">
                      Tap to choose a video or drop it here
                    </p>
                    <p className="text-xs sm:text-sm text-[#64748B] mt-1">
                      Streams straight from your device memory to the receiver
                    </p>
                  </div>
                </button>
              ) : (
                <div className="flex flex-col gap-4">
                  <ul className="divide-y divide-[#E4E7EC] border-t border-b border-[#E4E7EC]">
                    {queue.map((item) => {
                      const dur = formatDuration(item.durationSec);
                      return (
                        <li
                          key={item.id}
                          className="py-3 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-16 h-11 rounded-lg bg-[#0F172A] overflow-hidden flex items-center justify-center shrink-0">
                              {item.thumbnailUrl ? (
                                <img
                                  src={item.thumbnailUrl}
                                  alt={item.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <Film className="w-5 h-5 text-[#94A3B8]" />
                              )}
                            </div>

                            <div className="min-w-0">
                              <p className="text-sm font-medium text-[#0F172A] truncate">
                                {item.name}
                              </p>
                              <p className="text-xs text-[#64748B] flex items-center gap-1.5 mt-0.5 tabular-nums">
                                <span>{formatBytes(item.size)}</span>
                                {dur && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{dur}</span>
                                  </>
                                )}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveFromQueue(item.id)}
                            aria-label={`Remove ${item.name}`}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>

                  {/* Recipient selector if multiple peers are in the room */}
                  {remoteRoomPeers.length > 1 && (
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor="recipient-select" className="text-xs font-medium text-[#475569]">
                        Send to device
                      </label>
                      <select
                        id="recipient-select"
                        value={targetPeerId}
                        onChange={(e) => setTargetPeerId(e.target.value)}
                        className="min-h-[44px] px-3 py-2 rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] text-sm font-medium text-[#0F172A]"
                      >
                        {remoteRoomPeers.map((peer) => (
                          <option key={peer.id} value={peer.id}>
                            {peer.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {activeTargetPeer ? (
                    <button
                      type="button"
                      onClick={handleSendNow}
                      className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#0066FF] hover:bg-[#0052CC] text-white text-sm sm:text-base font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <Send className="w-4 h-4" />
                      <span>
                        Send {queue.length > 1 ? `${queue.length} Videos` : 'Video'} to {activeTargetPeer.name}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSendNow}
                      className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-sm sm:text-base font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <QrCode className="w-4 h-4" />
                      <span>
                        {roomCode ? `Scan Code ${roomCode} on Mobile to Send` : 'Generate QR Code to Send'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* Received Videos Section */}
            <section className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base sm:text-lg font-semibold text-[#0F172A]">
                  Received Videos
                </h2>
                {receivedVideos.length > 0 && (
                  <span className="text-xs text-[#64748B] tabular-nums">
                    {receivedVideos.length} ready to save
                  </span>
                )}
              </div>

              {receivedVideos.length === 0 ? (
                <div className="bg-white border border-[#E4E7EC] rounded-2xl p-6 text-center">
                  <p className="text-sm font-medium text-[#0F172A]">
                    No videos received on this device yet
                  </p>
                  <p className="text-xs sm:text-sm text-[#64748B] mt-1">
                    When another device sends a video to you, it will appear here ready to watch and save.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  {receivedVideos.map((video) => (
                    <VideoPlayerCard
                      key={video.id}
                      video={video}
                      onRemove={removeReceivedVideo}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Right Column: QR Pairing + Nearby Radar */}
          <div
            className={`lg:col-span-5 flex flex-col gap-6 ${
              mobileTab === 'receive' ? 'flex' : 'hidden lg:flex'
            }`}
          >
            <PairingPanel
              wsConnected={wsConnected}
              roomCode={roomCode}
              remotePeers={remoteRoomPeers}
              p2pPeers={p2pPeers}
              roomError={roomError}
              onCreateRoom={createRoom}
              onJoinRoom={joinRoom}
              onLeaveRoom={leaveRoom}
            />

            {/* Nearby Devices Radar (Same Network Auto-Discovery) */}
            <section
              id="nearby"
              className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 flex flex-col gap-4"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#0F172A]">
                    Nearby Devices
                  </h2>
                  <p className="text-xs sm:text-sm text-[#64748B] mt-0.5">
                    Devices open on the same Wi-Fi network appear here
                  </p>
                </div>
                <Radio className="w-5 h-5 text-[#0066FF] shrink-0" aria-hidden="true" />
              </div>

              {nearbyPeers.length === 0 ? (
                <div className="py-5 border-t border-[#E4E7EC] text-center">
                  <p className="text-xs sm:text-sm text-[#64748B]">
                    Open SwiftBeam on your phone on the same Wi-Fi, or scan the QR code above.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[#E4E7EC] border-t border-[#E4E7EC]">
                  {nearbyPeers.map((peer) => {
                    const alreadyInRoom = remoteRoomPeers.some((rp) => rp.id === peer.id);
                    return (
                      <li
                        key={peer.id}
                        className="py-3 last:pb-0 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-[#F1F5F9] text-[#0F172A] flex items-center justify-center shrink-0">
                            <DeviceIcon type={peer.deviceType} className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#0F172A] truncate">
                              {peer.name}
                            </p>
                            <p className="text-xs text-[#64748B] capitalize">
                              {peer.deviceType}
                              {alreadyInRoom ? ' · Connected' : ''}
                            </p>
                          </div>
                        </div>

                        {alreadyInRoom ? (
                          <span className="text-xs font-medium text-[#059669] whitespace-nowrap shrink-0">
                            Paired
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => inviteNearbyPeer(peer.id)}
                            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#0066FF] text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                          >
                            Connect
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </div>

        {/* How It Works — Editorial 3-Step Strip */}
        <section
          id="how-it-works"
          className="pt-8 border-t border-[#E4E7EC] grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8"
        >
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">
              01. Pick any video
            </h3>
            <p className="mt-1.5 text-sm text-[#475569] leading-relaxed">
              Choose full-resolution clips from your computer or mobile gallery with zero re-encoding or file-size limits.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">
              02. Scan QR or tap nearby
            </h3>
            <p className="mt-1.5 text-sm text-[#475569] leading-relaxed">
              Point your phone camera at the QR code, enter the 4-digit pair code, or tap your phone on Nearby Devices.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">
              03. Direct stream, zero database
            </h3>
            <p className="mt-1.5 text-sm text-[#475569] leading-relaxed">
              Video chunks stream directly peer-to-peer over WebRTC (with live memory relay fallback) and never touch a database or disk.
            </p>
          </div>
        </section>
      </main>

      {/* Incoming Nearby Radar Connection Prompt */}
      {incomingInvite && (
        <div className="fixed inset-x-0 bottom-4 z-50 px-4 flex justify-center">
          <div
            role="dialog"
            aria-label="Incoming device connection"
            className="w-full max-w-md bg-white border border-[#E4E7EC] rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col gap-4"
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#EFF6FF] text-[#0066FF] flex items-center justify-center shrink-0">
                <DeviceIcon type={incomingInvite.fromDeviceType} className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#0F172A] truncate">
                  {incomingInvite.fromName} wants to connect
                </p>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Accept to receive videos directly in room {incomingInvite.code}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={declineInvite}
                className="min-h-[44px] px-4 py-2.5 rounded-xl border border-[#E4E7EC] bg-white hover:bg-[#F8FAFC] text-sm font-medium text-[#0F172A] transition-colors"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={acceptInvite}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0052CC] text-sm font-semibold text-white transition-colors"
              >
                Accept
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Join with Code Modal */}
      {joinModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/40 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setJoinModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="join-modal-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl border border-[#E4E7EC] p-5 sm:p-6 flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id="join-modal-title" className="text-base font-semibold text-[#0F172A]">
                Join Transfer Room
              </h2>
              <button
                type="button"
                onClick={() => setJoinModalOpen(false)}
                aria-label="Close dialog"
                className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-[#64748B]">
              Enter the 4-digit code shown on the sending computer or phone.
            </p>

            <form onSubmit={handleModalJoinSubmit} className="flex flex-col gap-3">
              <label htmlFor="modal-code-input" className="sr-only">
                Room code
              </label>
              <input
                id="modal-code-input"
                type="text"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                autoFocus
                maxLength={8}
                value={modalCode}
                onChange={(e) => setModalCode(e.target.value.toUpperCase())}
                placeholder="e.g. 4829"
                className="min-h-[48px] px-4 py-3 rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] text-center font-mono text-xl font-bold tracking-[0.22em] text-[#0F172A] placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0066FF] focus:bg-white transition-colors"
              />
              <button
                type="submit"
                disabled={!wsConnected || modalCode.trim().length < 4}
                className="min-h-[48px] px-4 py-3 rounded-xl bg-[#0066FF] hover:bg-[#0052CC] disabled:opacity-40 text-white text-sm font-semibold transition-colors"
              >
                Connect Now
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
