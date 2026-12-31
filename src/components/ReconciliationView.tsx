import React from 'react';
import { AlertTriangle, CheckCircle2, Eye, XCircle } from 'lucide-react';
import type {
  BookingRecord,
  ReconciliationEvent,
  ReconciliationEventType,
} from '../types/domain';

interface ReconciliationViewProps {
  events: ReconciliationEvent[];
  bookings: BookingRecord[];
  onResolveEvent: (
    event: ReconciliationEvent,
    status: 'RESOLVED' | 'IGNORED',
    note: string
  ) => Promise<void>;
  onInspectBooking: (booking: BookingRecord) => void;
}

const EVENT_TYPE_STYLE: Record<ReconciliationEventType, { label: string; className: string }> = {
  DUPLICATE_HASH: {
    label: 'Duplicate Ticket',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  DUPLICATE_PNR: {
    label: 'Check Reissue',
    className: 'bg-orange-50 text-orange-800 border-orange-200',
  },
  UNMATCHED_REFUND: {
    label: 'Refund Pending',
    className: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  GST_MISMATCH: {
    label: 'Check GST',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

export function ReconciliationView({
  events,
  bookings,
  onResolveEvent,
  onInspectBooking,
}: ReconciliationViewProps) {
  const [statusFilter, setStatusFilter] = React.useState<'OPEN' | 'RESOLVED' | 'ALL'>('OPEN');
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const filtered = React.useMemo(() => {
    if (statusFilter === 'ALL') return events;
    if (statusFilter === 'RESOLVED') {
      return events.filter((e) => e.status === 'RESOLVED' || e.status === 'IGNORED');
    }
    return events.filter((e) => e.status === 'OPEN');
  }, [events, statusFilter]);

  const handleAction = async (ev: ReconciliationEvent, next: 'RESOLVED' | 'IGNORED') => {
    setBusyId(ev.id);
    try {
      const note =
        (notes[ev.id] ?? '').trim() ||
        (next === 'RESOLVED' ? 'Checked and cleared' : 'Marked as ignored');
      await onResolveEvent(ev, next, note);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
      <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-slate-900">Review Queue</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Duplicate tickets, pending refunds, possible reissues, and GST differences needing sign-off
          </p>
        </div>
        <div
          className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg"
          role="tablist"
          aria-label="Filter review items"
        >
          {(['OPEN', 'RESOLVED', 'ALL'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab}
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === tab
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab === 'OPEN' ? 'Open' : tab === 'RESOLVED' ? 'Closed' : 'All'}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-2">
          <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-900">All clear — no items waiting</p>
          <p className="text-xs text-slate-500">
            {statusFilter === 'OPEN'
              ? 'All flagged invoices and refunds have been reviewed.'
              : 'Upload invoices or load the sample batch to generate exception reviews.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {filtered.map((ev) => {
            const linked = bookings.find((b) => b.id === ev.bookingId);
            const isOpen = ev.status === 'OPEN';
            const style = EVENT_TYPE_STYLE[ev.eventType];
            return (
              <article
                key={ev.id}
                className={`p-5 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 ${
                  isOpen && ev.severity === 'HIGH'
                    ? 'bg-rose-50/35'
                    : isOpen
                      ? 'bg-amber-50/25'
                      : 'bg-white'
                }`}
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium ${style.className}`}
                    >
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      {style.label}
                    </span>
                    <span className="font-mono font-medium text-slate-900">{ev.documentNumber}</span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="font-mono text-slate-600">Ticket {ev.ticketNumber}</span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="font-mono text-slate-600">PNR {ev.pnr}</span>
                  </div>
                  <p className="text-sm text-slate-700">{ev.summary}</p>
                  {!isOpen && (
                    <p className="text-xs font-medium text-emerald-700">
                      {ev.status === 'RESOLVED' ? 'Cleared' : 'Ignored'}: {ev.resolutionNote}
                    </p>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0 lg:w-[400px]">
                  {isOpen ? (
                    <>
                      <input
                        type="text"
                        value={notes[ev.id] ?? ''}
                        onChange={(e) =>
                          setNotes((prev) => ({ ...prev, [ev.id]: e.target.value }))
                        }
                        placeholder="Add review note…"
                        aria-label={`Review note for ${ev.documentNumber}`}
                        className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                      />
                      <button
                        type="button"
                        disabled={busyId === ev.id}
                        onClick={() => void handleAction(ev, 'RESOLVED')}
                        className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Clear
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ev.id}
                        onClick={() => void handleAction(ev, 'IGNORED')}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Ignore
                      </button>
                    </>
                  ) : (
                    <div className="flex-1 flex justify-end">
                      <span className="text-xs font-medium text-slate-500">
                        {ev.resolvedAt
                          ? `Closed ${new Date(ev.resolvedAt).toLocaleDateString('en-IN')}`
                          : ev.status}
                      </span>
                    </div>
                  )}
                  {linked && (
                    <button
                      type="button"
                      onClick={() => onInspectBooking(linked)}
                      aria-label={`View ticket ${linked.documentNumber}`}
                      className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
