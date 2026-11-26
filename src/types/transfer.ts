export type DeviceType = 'mobile' | 'tablet' | 'desktop';

export interface PeerInfo {
  id: string;
  name: string;
  deviceType: DeviceType;
  inRoom?: boolean;
}

export interface IncomingInvite {
  fromId: string;
  fromName: string;
  fromDeviceType: DeviceType;
  code: string;
}

export type TransportMode = 'p2p' | 'relay';

export type TransferStatus =
  | 'queued'
  | 'connecting'
  | 'transferring'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface VideoQueueItem {
  id: string;
  file: File;
  name: string;
  size: number;
  mimeType: string;
  durationSec: number | null;
  thumbnailUrl: string | null;
}

export interface ActiveTransfer {
  id: string;
  direction: 'send' | 'receive';
  peerId: string;
  peerName: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  bytesTransferred: number;
  peerBytesConfirmed: number;
  speedBps: number;
  etaSeconds: number | null;
  status: TransferStatus;
  transport: TransportMode;
  errorMessage?: string;
}

export interface ReceivedVideo {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  blobUrl: string;
  blob: Blob;
  fromName: string;
  receivedAt: number;
  transport: TransportMode;
}
