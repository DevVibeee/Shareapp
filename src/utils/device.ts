import type { DeviceType } from '../types/transfer';

const STORAGE_NAME_KEY = 'swiftbeam_device_name';

export function detectDeviceType(): DeviceType {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent.toLowerCase();
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/.test(ua)) {
    return 'tablet';
  }
  if (/mobi|iphone|ipod|android|blackberry|opera mini|iemobile/.test(ua)) {
    return 'mobile';
  }
  return 'desktop';
}

export function getDefaultDeviceName(type: DeviceType): string {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(STORAGE_NAME_KEY);
      if (saved && saved.trim().length > 0) {
        return saved.trim().slice(0, 32);
      }
    } catch {
      // Ignore storage restrictions
    }
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return type === 'tablet' ? 'Android Tablet' : 'Android Phone';
  if (/Mac/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows PC';
  if (/Linux/i.test(ua)) return 'Linux PC';
  return type === 'mobile' ? 'Mobile Phone' : 'Computer';
}

export function saveDeviceName(name: string): string {
  const cleaned = name.replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 32) || 'My Device';
  try {
    window.localStorage.setItem(STORAGE_NAME_KEY, cleaned);
  } catch {
    // Ignore storage restrictions
  }
  return cleaned;
}

export function sanitizeFileName(name: string): string {
  const base = name.split(/[/\\]/).pop() || 'video.mp4';
  const cleaned = base.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 180) : 'video.mp4';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 MB/s';
  if (bps < 1024 * 1024) {
    return `${(bps / 1024).toFixed(0)} KB/s`;
  }
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 1) return '<1s left';
  if (seconds < 60) return `${Math.ceil(seconds)}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.ceil(seconds % 60);
  return `${mins}m ${secs}s left`;
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function extractVideoMetadata(
  file: File
): Promise<{ durationSec: number | null; thumbnailUrl: string | null }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const finish = (durationSec: number | null, thumbnailUrl: string | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      video.load();
      resolve({ durationSec, thumbnailUrl });
    };

    const timer = window.setTimeout(() => finish(null, null), 3500);

    video.onloadeddata = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : null;
      const seekTo = dur && dur > 1 ? Math.min(1.5, dur * 0.15) : 0;
      if (seekTo > 0) {
        video.currentTime = seekTo;
      } else {
        drawFrame(dur);
      }
    };

    const drawFrame = (dur: number | null) => {
      try {
        const w = video.videoWidth || 320;
        const h = video.videoHeight || 180;
        const scale = Math.min(1, 320 / w);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          window.clearTimeout(timer);
          finish(dur, dataUrl);
          return;
        }
      } catch {
        // Ignore canvas capture errors
      }
      window.clearTimeout(timer);
      finish(dur, null);
    };

    video.onseeked = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : null;
      drawFrame(dur);
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      finish(null, null);
    };

    video.src = url;
  });
}
