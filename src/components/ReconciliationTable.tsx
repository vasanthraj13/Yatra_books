import React from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileSearch,
  Search,
} from 'lucide-react';
import type {
  AuditLogEntry,
  BookingRecord,
  BookingStatus,
  SupplierPortal,
  TargetPlatform,
  TenantProfile,
} from '../types/domain';
import { formatCurrency } from '../lib/accountingEngine';
import type { ExportFormat } from '../lib/accounting/platformExporters';
import { BookingExpandedPanel } from './BookingExpandedPanel';
import { PlatformExportControl } from './PlatformExportControl';
import { StatusBadge } from './StatusBadge';
import { WhatsappCopyButton } from './WhatsappCopyButton';

interface ReconciliationTableProps {
  bookings: BookingRecord[];
  tenant: TenantProfile;
  auditLogs: AuditLogEntry[];
  onSelectBooking: (booking: BookingRecord) => void;
  onCopyMessage: (booking: BookingRecord) => void;
  onExportCsv: () => void;
  onExportPlatform?: (platform: TargetPlatform, format: ExportFormat) => void;
  onExportJournalCsv?: () => void;
  onFilteredBookingsChange?: (filtered: BookingRecord[]) => void;
  onLoadSamples?: () => Promise<void>;
  isProcessing?: boolean;
}

type StatusFilter = 'ALL' | BookingStatus;

const STATUS_CHIPS: { key: StatusFilter; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'VERIFIED', label: 'Verified' },
  { key: 'DUPLICATE_FLAGGED', label: 'Duplicate Ticket' },
  { key: 'UNMATCHED_REFUND', label: 'Refund Pending' },
  { key: 'DUPLICATE_PNR', label: 'Check Reissue' },
  { key: 'GST_MISMATCH', label: 'Check GST' },
];

const SUPPLIERS: ('ALL' | SupplierPortal)[] = [
  'ALL',
  'Tripjack',
  'TBO',
  'Akbar',
  'MakeMyTrip',
  'Riya',
  'Finbook',
  'Other',
];

export function ReconciliationTable({
  bookings,
  tenant,
  auditLogs,
  onSelectBooking,
  onCopyMessage,
  onExportCsv,
  onExportPlatform,
  onExportJournalCsv,
  onFilteredBookingsChange,
  onLoadSamples,
  isProcessing = false,
}: ReconciliationTableProps) {
  const [search, setSearch] = React.useState('');
  const [supplierFilter, setSupplierFilter] = React.useState<'ALL' | SupplierPortal>('ALL');
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('ALL');
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  const statusCounts = React.useMemo(() => {
    const counts: Record<StatusFilter, number> = {
      ALL: bookings.length,
      VERIFIED: 0,
      DUPLICATE_FLAGGED: 0,
      UNMATCHED_REFUND: 0,
      DUPLICATE_PNR: 0,
      GST_MISMATCH: 0,
    };
    for (const b of bookings) {
      counts[b.status] = (counts[b.status] ?? 0) + 1;
    }
    return counts;
  }, [bookings]);

  const filteredBookings = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return bookings.filter((b) => {
      if (supplierFilter !== 'ALL' && b.supplierName !== supplierFilter) return false;
      if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.documentNumber.toLowerCase().includes(q) ||
        b.ticketNumber.toLowerCase().includes(q) ||
        b.pnr.toLowerCase().includes(q) ||
        b.airline.toLowerCase().includes(q) ||
        b.supplierName.toLowerCase().includes(q) ||
        b.passengerName.toLowerCase().includes(q) ||
        b.taxesNameSummary.toLowerCase().includes(q)
      );
    });
  }, [bookings, search, supplierFilter, statusFilter]);

  React.useEffect(() => {
    onFilteredBookingsChange?.(filteredBookings);
  }, [filteredBookings, onFilteredBookingsChange]);

  const toggleExpand = (bookingId: string) => {
    setExpandedId((prev) => (prev === bookingId ? null : bookingId));
  };

  return (
    <section
      aria-label="Reconciliation ledger"
      className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden"
    >
      {/* Toolbar */}
      <div className="p-5 border-b border-slate-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-slate-900">
              Reconciliation Ledger
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Showing {filteredBookings.length} of {bookings.length} audited tickets · Click any row for Tax, Journal Dr/Cr, WhatsApp &amp; History
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value as 'ALL' | SupplierPortal)}
              aria-label="Filter by supplier portal"
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            >
              {SUPPLIERS.map((s) => (
                <option key={s} value={s}>
                  {s === 'ALL' ? 'All Suppliers' : s}
                </option>
              ))}
            </select>
            {onExportJournalCsv && (
              <button
                type="button"
                onClick={onExportJournalCsv}
                disabled={bookings.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                Journal CSV (Dr/Cr)
              </button>
            )}
            <PlatformExportControl
              compact
              disabled={bookings.length === 0}
              onExportPlatform={onExportPlatform ?? (() => onExportCsv())}
            />
          </div>
        </div>

        {/* Search + Status Filter Chips */}
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="tablist"
            aria-label="Filter tickets by status"
          >
            {STATUS_CHIPS.map((chip) => {
              const active = statusFilter === chip.key;
              const count = statusCounts[chip.key];
              return (
                <button
                  key={chip.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusFilter(chip.key)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full border transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1 ${
                    active
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {chip.label}
                  <span
                    className={`font-mono text-[10.5px] tabular-nums ${
                      active ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PNR, passenger, supplier…"
              aria-label="Search PNR, passenger, or supplier"
              className="w-full xl:w-64 pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </div>
        </div>
      </div>

      {/* Table Body */}
      {bookings.length === 0 ? (
        <div className="px-6 py-16 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto">
            <FileSearch className="w-5 h-5 text-slate-500" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900">No invoices audited yet</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Upload travel invoices, credit notes, or accounting exports above, or load the 10-ticket sample batch to review tax splits, journal entries, duplicate checks, and multi-platform exports.
            </p>
          </div>
          {onLoadSamples && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => void onLoadSamples()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              Load Sample Batch (10 Tickets)
            </button>
          )}
        </div>
      ) : filteredBookings.length === 0 ? (
        <div className="px-6 py-12 text-center space-y-1.5">
          <p className="text-sm font-semibold text-slate-900">No tickets match these filters</p>
          <p className="text-xs text-slate-500">
            Clear your search query or choose another status chip to view all audited rows.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 tracking-wide uppercase">
                <th className="py-3 pl-4 pr-2 whitespace-nowrap">Date</th>
                <th className="py-3 px-2 whitespace-nowrap">Document / Ticket</th>
                <th className="py-3 px-2 whitespace-nowrap">PNR</th>
                <th className="py-3 px-2 whitespace-nowrap">Passenger / Supplier</th>
                <th className="py-3 px-2 text-right whitespace-nowrap">Basic Fare</th>
                <th className="py-3 px-2 text-right whitespace-nowrap">Taxes</th>
                <th className="py-3 px-2 text-right whitespace-nowrap">Disc / Comm</th>
                <th className="py-3 px-2 text-right whitespace-nowrap">GST / VAT</th>
                <th className="py-3 px-2 text-right whitespace-nowrap">Final Bill</th>
                <th className="py-3 px-2 whitespace-nowrap">Status</th>
                <th className="py-3 pl-2 pr-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[12px]">
              {filteredBookings.map((booking) => {
                const isExpanded = expandedId === booking.id;
                const isDup = booking.status === 'DUPLICATE_FLAGGED';
                const isRefund =
                  booking.status === 'UNMATCHED_REFUND' || booking.refundStatus === 'PENDING';
                const cur = booking.currency ?? tenant.currency ?? 'INR';
                const fmt = (amt: number) => formatCurrency(amt, cur);

                const rowTint = isExpanded
                  ? 'bg-slate-50'
                  : isDup
                    ? 'bg-amber-50/35 hover:bg-amber-50/70'
                    : isRefund
                      ? 'bg-rose-50/30 hover:bg-rose-50/60'
                      : 'bg-white hover:bg-slate-50';

                return (
                  <React.Fragment key={booking.id}>
                    <tr
                      onClick={() => toggleExpand(booking.id)}
                      className={`transition-colors cursor-pointer ${rowTint}`}
                    >
                      <td className="py-3 pl-4 pr-2 align-top font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                        {booking.date}
                      </td>

                      <td className="py-3 px-2 align-top whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(booking.id);
                          }}
                          aria-expanded={isExpanded}
                          className="font-mono text-[11.5px] font-medium text-[#1E3A8A] hover:underline text-left cursor-pointer block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 rounded"
                        >
                          {booking.documentNumber}
                        </button>
                        <span className="font-mono text-[10.5px] text-slate-500 tabular-nums">
                          {booking.ticketNumber}
                        </span>
                      </td>

                      <td className="py-3 px-2 align-top font-mono text-[11.5px] font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {booking.pnr}
                      </td>

                      <td className="py-3 px-2 align-top whitespace-nowrap">
                        <div className="text-slate-900 font-medium text-[12px] leading-snug max-w-[160px] truncate">
                          {booking.passengerName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {booking.sourcePlatform &&
                          booking.sourcePlatform !== 'Other' &&
                          booking.sourcePlatform !== booking.supplierName
                            ? `${booking.sourcePlatform} (${booking.supplierName})`
                            : booking.supplierName}{' '}
                          · {booking.airline}
                        </div>
                      </td>

                      <td className="py-3 px-2 align-top text-right font-mono text-[11.5px] text-slate-700 tabular-nums whitespace-nowrap">
                        {fmt(booking.basicFare)}
                      </td>

                      <td className="py-3 px-2 align-top text-right whitespace-nowrap">
                        <div className="font-mono text-[11.5px] text-slate-700 tabular-nums">
                          {fmt(booking.taxesTotal)}
                        </div>
                        <div className="text-[10.5px] text-slate-500 max-w-[90px] truncate ml-auto">
                          {booking.taxesNameSummary || 'Taxes'}
                        </div>
                      </td>

                      <td className="py-3 px-2 align-top text-right font-mono text-[10.5px] tabular-nums whitespace-nowrap">
                        <div className="text-slate-600">
                          D: {booking.discount > 0 ? `-${fmt(booking.discount)}` : fmt(0)}
                        </div>
                        <div className="text-slate-500">Cm: {fmt(booking.commission)}</div>
                      </td>

                      <td className="py-3 px-2 align-top text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-[11.5px] font-medium text-emerald-700">
                          {fmt(booking.gstAmount)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {cur === 'INR'
                            ? booking.supplyType === 'INTRA_STATE'
                              ? `C ${fmt(booking.cgst)} · S ${fmt(booking.sgst)}`
                              : `I ${fmt(booking.igst)}`
                            : `VAT ${booking.gstRate}%`}
                        </div>
                      </td>

                      <td className="py-3 px-2 align-top text-right font-mono text-[12px] font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {fmt(booking.finalBillAmount)}
                      </td>

                      <td className="py-3 px-2 align-top whitespace-nowrap">
                        <StatusBadge status={booking.status} compact />
                        {booking.refundStatus !== 'NONE' && (
                          <div className="text-[10.5px] text-rose-700 font-medium mt-1 pl-1">
                            Refund: {booking.refundStatus === 'PENDING' ? 'Pending' : 'Processed'}
                          </div>
                        )}
                      </td>

                      <td className="py-3 pl-2 pr-4 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <WhatsappCopyButton onCopy={() => onCopyMessage(booking)} />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(booking.id);
                            }}
                            aria-expanded={isExpanded}
                            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} details for ${booking.documentNumber}`}
                            className="p-1 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4 text-slate-700" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr>
                        <td colSpan={11} className="p-0">
                          <BookingExpandedPanel
                            booking={booking}
                            tenant={tenant}
                            auditLogs={auditLogs}
                            onCopyWhatsApp={onCopyMessage}
                            onOpenDrawer={onSelectBooking}
                          />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
