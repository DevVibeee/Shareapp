import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Link2Off, QrCode, RefreshCw, ArrowRight, Wifi } from 'lucide-react';
import type { PeerInfo } from '../types/transfer';
import { DeviceIcon } from './DeviceIcon';

interface PairingPanelProps {
  wsConnected: boolean;
  roomCode: string | null;
  remotePeers: PeerInfo[];
  p2pPeers: Record<string, boolean>;
  roomError: string | null;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
}

export function PairingPanel({
  wsConnected,
  roomCode,
  remotePeers,
  p2pPeers,
  roomError,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
}: PairingPanelProps) {
  const [joinInput, setJoinInput] = useState('');
  const [copied, setCopied] = useState(false);

  const shareUrl =
    typeof window !== 'undefined' && roomCode
      ? `${window.location.origin}/?join=${roomCode}`
      : '';

  const handleCopyLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinInput.trim()) return;
    onJoinRoom(joinInput);
  };

  return (
    <section
      id="receive"
      className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 flex flex-col gap-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-semibold text-[#0F172A]">
            Pair Phone or Screen
          </h2>
          <p className="text-xs sm:text-sm text-[#64748B] mt-0.5">
            {remotePeers.length > 0
              ? 'Connected and ready to stream video'
              : 'Scan with your mobile camera or enter a pair code'}
          </p>
        </div>

        {roomCode && (
          <button
            type="button"
            onClick={onLeaveRoom}
            className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-medium text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Link2Off className="w-3.5 h-3.5" />
            <span>Disconnect</span>
          </button>
        )}
      </div>

      {roomError && (
        <div
          role="alert"
          className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs sm:text-sm text-[#B91C1C]"
        >
          {roomError}
        </div>
      )}

      {/* Connected peers view */}
      {roomCode && remotePeers.length > 0 && (
        <div className="flex flex-col divide-y divide-[#E4E7EC] border-t border-b border-[#E4E7EC]">
          {remotePeers.map((peer) => {
            const isP2p = Boolean(p2pPeers[peer.id]);
            return (
              <div
                key={peer.id}
                className="py-3.5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] text-[#0066FF] flex items-center justify-center shrink-0">
                    <DeviceIcon type={peer.deviceType} className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0F172A] truncate">
                      {peer.name}
                    </p>
                    <p className="text-xs text-[#64748B] flex items-center gap-1.5 mt-0.5">
                      <Wifi className="w-3.5 h-3.5 text-[#059669]" />
                      <span>
                        {isP2p ? 'Direct Peer-to-Peer' : 'Live Memory Relay'}
                      </span>
                    </p>
                  </div>
                </div>

                <span className="text-xs font-mono font-medium text-[#059669] whitespace-nowrap shrink-0">
                  Paired
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* QR Code + 4-digit Room Code view */}
      {roomCode && (
        <div className="flex flex-col items-center text-center gap-4 pt-1">
          <div className="p-3.5 bg-white border border-[#E4E7EC] rounded-2xl">
            <QRCodeSVG
              value={shareUrl}
              size={176}
              bgColor="#FFFFFF"
              fgColor="#0F172A"
              level="M"
            />
          </div>

          <div className="w-full flex flex-col items-center gap-1.5">
            <span className="text-xs text-[#64748B]">
              {remotePeers.length > 0 ? 'Room code (add another device)' : 'Or enter this code on your phone'}
            </span>
            <div className="font-mono text-2xl sm:text-3xl font-bold tracking-[0.22em] text-[#0F172A] tabular-nums pl-[0.22em]">
              {roomCode}
            </div>
          </div>

          <div className="w-full grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCopyLink}
              className="min-h-[44px] px-3 py-2.5 rounded-xl border border-[#E4E7EC] bg-white hover:bg-[#F8FAFC] text-[#0F172A] text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-[#059669]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-[#64748B]" />
                  <span>Copy Link</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onCreateRoom}
              disabled={!wsConnected}
              className="min-h-[44px] px-3 py-2.5 rounded-xl border border-[#E4E7EC] bg-white hover:bg-[#F8FAFC] disabled:opacity-50 text-[#0F172A] text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4 text-[#64748B]" />
              <span>New Code</span>
            </button>
          </div>
        </div>
      )}

      {/* Initial / Unpaired state */}
      {!roomCode && (
        <div className="flex flex-col gap-4">
          <button
            type="button"
            onClick={onCreateRoom}
            disabled={!wsConnected}
            className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#0066FF] hover:bg-[#0052CC] disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <QrCode className="w-4 h-4" />
            <span>Show QR &amp; Pair Code</span>
          </button>

          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-[#E4E7EC]" />
            <span className="text-xs text-[#64748B]">or join a device</span>
            <div className="h-px flex-1 bg-[#E4E7EC]" />
          </div>

          <form onSubmit={handleJoinSubmit} className="flex items-center gap-2">
            <label htmlFor="pair-code-input" className="sr-only">
              Enter pair code
            </label>
            <input
              id="pair-code-input"
              type="text"
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              maxLength={8}
              value={joinInput}
              onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
              placeholder="Enter 4-digit code"
              className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] text-[#0F172A] font-mono text-sm tracking-widest placeholder:font-sans placeholder:tracking-normal placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0066FF] focus:bg-white transition-colors"
            />
            <button
              type="submit"
              disabled={!wsConnected || joinInput.trim().length < 4}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Join</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
