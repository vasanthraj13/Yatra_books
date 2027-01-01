import {
  AlertTriangle,
  CheckCircle2,
  CopyCheck,
  ReceiptIndianRupee,
  RefreshCcw,
} from 'lucide-react';
import type { BookingStatus } from '../types/domain';
import { getPlainStatusLabel } from '../lib/gstCalculator';

interface StatusBadgeProps {
  status: BookingStatus;
  compact?: boolean;
}

const STYLE_MAP: Record<BookingStatus, string> = {
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  DUPLICATE_FLAGGED: 'bg-amber-50 text-amber-800 border-amber-200',
  UNMATCHED_REFUND: 'bg-rose-50 text-rose-700 border-rose-200',
  DUPLICATE_PNR: 'bg-orange-50 text-orange-800 border-orange-200',
  GST_MISMATCH: 'bg-amber-50 text-amber-800 border-amber-200',
};

function renderIcon(status: BookingStatus, sizeClass: string) {
  switch (status) {
    case 'VERIFIED':
      return <CheckCircle2 className={`${sizeClass} shrink-0 text-emerald-600`} />;
    case 'DUPLICATE_FLAGGED':
      return <CopyCheck className={`${sizeClass} shrink-0 text-amber-600`} />;
    case 'UNMATCHED_REFUND':
      return <RefreshCcw className={`${sizeClass} shrink-0 text-rose-600`} />;
    case 'DUPLICATE_PNR':
      return <AlertTriangle className={`${sizeClass} shrink-0 text-orange-600`} />;
    case 'GST_MISMATCH':
      return <ReceiptIndianRupee className={`${sizeClass} shrink-0 text-amber-600`} />;
  }
}

function bookingStatusLabel(status: BookingStatus): string {
  return status === 'VERIFIED' ? 'Verified' : getPlainStatusLabel(status);
}

export function StatusBadge({ status, compact = false }: StatusBadgeProps) {
  const label = bookingStatusLabel(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap ${
        STYLE_MAP[status]
      } ${compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'}`}
    >
      {renderIcon(status, compact ? 'w-3 h-3' : 'w-3.5 h-3.5')}
      {label}
    </span>
  );
}
