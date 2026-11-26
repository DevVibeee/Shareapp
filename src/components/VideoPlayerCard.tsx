import { useState } from 'react';
import { Download, Share2, Trash2 } from 'lucide-react';
import type { ReceivedVideo } from '../types/transfer';
import { formatBytes } from '../utils/device';

interface VideoPlayerCardProps {
  video: ReceivedVideo;
  onRemove: (id: string) => void;
}

export function VideoPlayerCard({ video, onRemove }: VideoPlayerCardProps) {
  const [shareError, setShareError] = useState<string | null>(null);
  const canNativeShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function';

  const handleNativeShare = async () => {
    setShareError(null);
    try {
      const file = new File([video.blob], video.fileName, {
        type: video.mimeType || 'video/mp4',
      });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: video.fileName,
        });
      } else {
        setShareError('Use Download to save this video on your device.');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setShareError('Use Download to save this video on your device.');
    }
  };

  return (
    <article className="bg-white border border-[#E4E7EC] rounded-2xl overflow-hidden">
      <div className="bg-[#0B0F17] aspect-video w-full relative">
        <video
          src={video.blobUrl}
          controls
          playsInline
          preload="metadata"
          className="w-full h-full object-contain"
        />
      </div>

      <div className="p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-semibold text-[#0F172A] truncate">
              {video.fileName}
            </h3>
            <p className="mt-1 text-xs text-[#64748B] flex flex-wrap items-center gap-1.5 tabular-nums">
              <span>{formatBytes(video.fileSize)}</span>
              <span aria-hidden="true">·</span>
              <span>From {video.fromName}</span>
              <span aria-hidden="true">·</span>
              <span>{video.transport === 'p2p' ? 'Direct P2P' : 'Live Relay'}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => onRemove(video.id)}
            aria-label={`Remove ${video.fileName}`}
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 flex items-center justify-center rounded-xl text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors shrink-0"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        {shareError && (
          <p className="text-xs text-[#64748B]">{shareError}</p>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <a
            href={video.blobUrl}
            download={video.fileName}
            className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0052CC] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Save Video</span>
          </a>

          {canNativeShare && (
            <button
              type="button"
              onClick={handleNativeShare}
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-[#E4E7EC] bg-white hover:bg-[#F8FAFC] text-[#0F172A] text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Share2 className="w-4 h-4" />
              <span>Share</span>
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
