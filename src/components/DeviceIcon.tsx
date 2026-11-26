import { Laptop, Smartphone, Tablet } from 'lucide-react';
import type { DeviceType } from '../types/transfer';

interface DeviceIconProps {
  type: DeviceType;
  className?: string;
}

export function DeviceIcon({ type, className = 'w-5 h-5' }: DeviceIconProps) {
  if (type === 'mobile') return <Smartphone className={className} aria-hidden="true" />;
  if (type === 'tablet') return <Tablet className={className} aria-hidden="true" />;
  return <Laptop className={className} aria-hidden="true" />;
}
