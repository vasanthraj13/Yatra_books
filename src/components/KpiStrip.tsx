import type { BookingRecord } from '../types/domain';
import { formatInr } from '../lib/gstCalculator';

interface KpiStripProps {
  bookings: BookingRecord[];
  isLoading?: boolean;
}

export function KpiStrip({ bookings, isLoading = false }: KpiStripProps) {
  const totalCount = bookings.length;
  const activeBookings = bookings.filter((b) => !b.isDuplicate);
  const grossValue = activeBookings.reduce((sum, b) => sum + b.finalBillAmount, 0);

  const readyCount = bookings.filter(
    (b) => b.status === 'VERIFIED' && b.refundStatus !== 'PENDING'
  ).length;
  const readyPct = totalCount > 0 ? Math.round((readyCount / totalCount) * 100) : 0;

  const needsAttentionCount = bookings.filter(
    (b) =>
      b.status === 'DUPLICATE_FLAGGED' ||
      b.status === 'GST_MISMATCH' ||
      b.status === 'DUPLICATE_PNR'
  ).length;

  const refundPendingRows = bookings.filter(
    (b) => b.status === 'UNMATCHED_REFUND' || b.refundStatus === 'PENDING'
  );
  const refundPendingValue = refundPendingRows.reduce(
    (sum, b) => sum + Math.abs(b.finalBillAmount),
    0
  );

  if (isLoading) {
    return (
      <section aria-label="Audit summary loading" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 space-y-3"
          >
            <div className="h-3.5 w-28 bg-slate-100 rounded animate-pulse" />
            <div className="h-7 w-24 bg-slate-100 rounded animate-pulse" />
            <div className="h-3 w-36 bg-slate-100 rounded animate-pulse" />
          </div>
        ))}
      </section>
    );
  }

  return (
    <section
      aria-label="Executive audit summary"
      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
    >
      {/* Total Tickets Audited */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 flex flex-col justify-between">
        <p className="text-xs font-medium text-slate-500">Total Tickets Audited</p>
        <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
          {totalCount}
        </p>
        <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
          Gross value:{' '}
          <span className="font-medium text-slate-700">{formatInr(grossValue)}</span>
        </p>
      </div>

      {/* Ready for Finbook */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-500">Ready for Finbook</p>
          <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums">
            {readyPct}%
          </span>
        </div>
        <p className="mt-2 text-2xl font-semibold tracking-tight text-emerald-700 tabular-nums">
          {readyCount}
        </p>
        <p className="mt-1.5 text-xs text-slate-500">
          Verified GST &amp; unique ticket entries
        </p>
      </div>

      {/* Needs Attention */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 flex flex-col justify-between">
        <p className="text-xs font-medium text-slate-500">Needs Attention</p>
        <p
          className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${
            needsAttentionCount > 0 ? 'text-amber-700' : 'text-slate-900'
          }`}
        >
          {needsAttentionCount}
        </p>
        <p className="mt-1.5 text-xs text-slate-500">
          Duplicate, GST, or reissue checks
        </p>
      </div>

      {/* Refunds Pending */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 flex flex-col justify-between">
        <p className="text-xs font-medium text-slate-500">Refunds Pending</p>
        <p
          className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${
            refundPendingRows.length > 0 ? 'text-rose-700' : 'text-slate-900'
          }`}
        >
          {refundPendingRows.length}
        </p>
        <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
          Pending value:{' '}
          <span className="font-medium text-slate-700">{formatInr(refundPendingValue)}</span>
        </p>
      </div>
    </section>
  );
}
