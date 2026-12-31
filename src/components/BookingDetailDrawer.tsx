import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AuditActionType, AuditLogEntry, BookingRecord, TenantProfile } from '../types/domain';
import {
  buildPassengerMessage,
  formatInr,
  getPlainStatusLabel,
  getStateName,
} from '../lib/gstCalculator';
import { StatusBadge } from './StatusBadge';
import { WhatsappCopyButton } from './WhatsappCopyButton';

interface BookingDetailDrawerProps {
  booking: BookingRecord | null;
  tenant: TenantProfile;
  auditLogs: AuditLogEntry[];
  onClose: () => void;
  onCopyWhatsApp: (booking: BookingRecord) => void;
}

const ACTION_LABEL: Record<AuditActionType, string> = {
  AI_EXTRACTION: 'Invoice Read',
  GST_SPLIT: 'GST Checked',
  SHA256_CHECK: 'Ticket Checked',
  DUPLICATE_FLAGGED: 'Duplicate Blocked',
  LEDGER_INSERT: 'Entry Added',
  RECON_CREATED: 'Review Flagged',
  RECON_RESOLVED: 'Review Cleared',
  CSV_EXPORT: 'Finbook Export',
  WHATSAPP_COPY: 'Message Copied',
  TENANT_UPDATED: 'Agency Updated',
};

function getAuditReason(booking: BookingRecord): {
  title: string;
  body: string;
  tone: string;
  iconTone: string;
  isOk: boolean;
} {
  if (booking.status === 'DUPLICATE_FLAGGED') {
    return {
      title: 'Duplicate Ticket Blocked',
      body: 'This document number and ticket number match an existing ledger entry. Excluded automatically from billing totals to prevent double-booking.',
      tone: 'bg-amber-50 border-amber-200 text-amber-900',
      iconTone: 'text-amber-600',
      isOk: false,
    };
  }
  if (booking.status === 'UNMATCHED_REFUND' || booking.refundStatus === 'PENDING') {
    return {
      title: 'Refund Pending Reconciliation',
      body: `No original sale invoice found for PNR ${booking.pnr} yet. Match this credit/refund before closing monthly Finbook accounts.`,
      tone: 'bg-rose-50 border-rose-200 text-rose-900',
      iconTone: 'text-rose-600',
      isOk: false,
    };
  }
  if (booking.status === 'DUPLICATE_PNR') {
    return {
      title: 'Check Reissue / Date Change',
      body: `Another invoice already references PNR ${booking.pnr}. Verify whether this ticket is a reissue before exporting.`,
      tone: 'bg-orange-50 border-orange-200 text-orange-900',
      iconTone: 'text-orange-600',
      isOk: false,
    };
  }
  if (booking.status === 'GST_MISMATCH') {
    return {
      title: 'Check GST Variance',
      body: 'Supplier portal GST differs from the standard 18% service fee calculation. Confirm with the supplier tax invoice before filing.',
      tone: 'bg-amber-50 border-amber-200 text-amber-900',
      iconTone: 'text-amber-600',
      isOk: false,
    };
  }
  return {
    title: 'Audit Passed — Ready for Finbook',
    body: 'Basic airfare is treated as GST-exempt (0%), 18% GST applies strictly to the agency service fee, and the ticket reference is unique.',
    tone: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    iconTone: 'text-emerald-600',
    isOk: true,
  };
}

export function BookingDetailDrawer({
  booking,
  tenant,
  auditLogs,
  onClose,
  onCopyWhatsApp,
}: BookingDetailDrawerProps) {
  const [extraOpen, setExtraOpen] = React.useState(false);

  React.useEffect(() => {
    setExtraOpen(false);
  }, [booking?.id]);

  React.useEffect(() => {
    if (!booking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [booking, onClose]);

  if (!booking) return null;

  const extraEntries = Object.entries(booking.extraFields ?? {}).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== ''
  );
  const relatedLogs = auditLogs.filter((l) => l.bookingId === booking.id);
  const whatsappText = buildPassengerMessage(booking, tenant);
  const auditReason = getAuditReason(booking);
  const docTypeLabel =
    booking.documentType === 'CREDIT_NOTE'
      ? 'Credit Note'
      : booking.documentType === 'REFUND'
        ? 'Refund'
        : 'Tax Invoice';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="booking-drawer-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/25 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-xl bg-white h-full border-l border-slate-200 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-white">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="booking-drawer-title"
                className="text-base font-semibold tracking-tight text-slate-900 font-mono truncate"
              >
                {booking.documentNumber}
              </h2>
              <StatusBadge status={booking.status} compact />
            </div>
            <p className="text-xs text-slate-500">
              {booking.supplierName} · PNR{' '}
              <span className="font-mono text-slate-700">{booking.pnr}</span> · {booking.airline}
              {booking.sector ? ` (${booking.sector})` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ticket details"
            className="p-2 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 bg-[#F8FAFC]/60">
          {/* Audit Reason Banner */}
          <div className={`px-4 py-3 rounded-xl border text-xs flex items-start gap-2.5 ${auditReason.tone}`}>
            {auditReason.isOk ? (
              <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${auditReason.iconTone}`} />
            ) : (
              <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${auditReason.iconTone}`} />
            )}
            <div className="space-y-0.5">
              <p className="font-semibold">{auditReason.title}</p>
              <p className="leading-relaxed opacity-90">{auditReason.body}</p>
            </div>
          </div>

          {/* Ticket Reference Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <h3 className="text-xs font-semibold text-slate-900 mb-3">Invoice &amp; Ticket Details</h3>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs border-t border-slate-100 pt-3">
              <div>
                <dt className="text-slate-500">Invoice Date</dt>
                <dd className="font-mono text-slate-900 mt-0.5 tabular-nums">{booking.date}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Document Type</dt>
                <dd className="text-slate-900 font-medium mt-0.5">{docTypeLabel}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Ticket Number</dt>
                <dd className="font-mono text-slate-900 mt-0.5 tabular-nums">{booking.ticketNumber}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Passenger</dt>
                <dd className="text-slate-900 font-medium mt-0.5">{booking.passengerName}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Supplier GSTIN</dt>
                <dd className="font-mono text-slate-900 mt-0.5">{booking.supplierGstin || 'Not listed'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Place of Supply</dt>
                <dd className="text-slate-900 mt-0.5">
                  {booking.placeOfSupplyStateCode} · {getStateName(booking.placeOfSupplyStateCode)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Refund Status</dt>
                <dd className="text-slate-900 mt-0.5">
                  {booking.refundStatus === 'PENDING'
                    ? 'Pending'
                    : booking.refundStatus === 'PROCESSED'
                      ? 'Processed'
                      : 'Not applicable'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Source File</dt>
                <dd className="text-slate-600 font-mono text-[11px] mt-0.5 truncate">{booking.sourceFileName}</dd>
              </div>
            </dl>
          </div>

          {/* GST & Bill Calculation */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#1E3A8A]" />
                GST &amp; Finbook Breakdown
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                {booking.supplyType === 'INTRA_STATE' ? 'Intra-State (CGST + SGST)' : 'Inter-State (IGST)'}
              </span>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-slate-600">Basic Airfare (Exempt — 0% GST)</span>
                <span className="font-mono tabular-nums text-slate-900">{formatInr(booking.basicFare)}</span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-slate-600">
                  YQ &amp; Airline Taxes ({booking.taxesNameSummary || 'Taxes'})
                </span>
                <span className="font-mono tabular-nums text-slate-900">{formatInr(booking.taxesTotal)}</span>
              </div>
              <div className="flex justify-between px-4 py-2.5 bg-slate-50">
                <span className="text-slate-900 font-medium">Service Fee (Taxable 18% · SAC 998551)</span>
                <span className="font-mono tabular-nums text-slate-900 font-medium">
                  {formatInr(booking.taxableServiceFee)}
                </span>
              </div>
              {booking.supplyType === 'INTRA_STATE' ? (
                <>
                  <div className="flex justify-between px-4 py-2">
                    <span className="text-slate-600 pl-3">CGST (9%)</span>
                    <span className="font-mono tabular-nums text-emerald-700 font-medium">
                      {formatInr(booking.cgst)}
                    </span>
                  </div>
                  <div className="flex justify-between px-4 py-2">
                    <span className="text-slate-600 pl-3">SGST (9%)</span>
                    <span className="font-mono tabular-nums text-emerald-700 font-medium">
                      {formatInr(booking.sgst)}
                    </span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between px-4 py-2">
                  <span className="text-slate-600 pl-3">IGST (18%)</span>
                  <span className="font-mono tabular-nums text-emerald-700 font-medium">
                    {formatInr(booking.igst)}
                  </span>
                </div>
              )}
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-slate-600">Discount</span>
                <span className="font-mono tabular-nums text-slate-700">
                  {booking.discount > 0 ? `-${formatInr(booking.discount)}` : formatInr(0)}
                </span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-slate-600">Agency Commission (informational)</span>
                <span className="font-mono tabular-nums text-slate-700">{formatInr(booking.commission)}</span>
              </div>
              <div className="flex justify-between px-4 py-3.5 bg-slate-50 font-semibold text-sm">
                <span className="text-slate-900">Final Bill Amount</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {formatInr(booking.finalBillAmount)}
                </span>
              </div>
            </div>
            {Math.abs(booking.extractedGstAmount - Math.abs(booking.gstAmount)) > 1 && (
              <p className="px-4 py-2.5 text-xs text-amber-800 bg-amber-50 border-t border-amber-200">
                Note: Portal invoice listed GST as {formatInr(booking.extractedGstAmount)} vs standard 18% fee GST of {formatInr(Math.abs(booking.gstAmount))}. Status: {getPlainStatusLabel(booking.status)}.
              </p>
            )}
          </div>

          {/* Additional Report Details (only rendered when extra columns exist) */}
          {extraEntries.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setExtraOpen((prev) => !prev)}
                aria-expanded={extraOpen}
                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-900"
              >
                <div className="flex items-center gap-2">
                  {extraOpen ? (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <span className="text-xs font-semibold text-slate-900">
                    Additional Report Details
                  </span>
                </div>
                <span className="px-2 py-0.5 text-[10.5px] font-medium rounded-full bg-slate-100 text-slate-600 border border-slate-200 tabular-nums">
                  {extraEntries.length} {extraEntries.length === 1 ? 'column' : 'columns'}
                </span>
              </button>
              {extraOpen && (
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 px-4 py-3.5 text-xs border-t border-slate-100 bg-slate-50/50">
                  {extraEntries.map(([label, value]) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-slate-500 truncate">{label}</dt>
                      <dd className="text-slate-900 font-medium mt-0.5 break-words tabular-nums">
                        {String(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          )}

          {/* WhatsApp Passenger Message */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900">Passenger WhatsApp Billing Message</h3>
              <WhatsappCopyButton
                variant="button"
                label="Copy WhatsApp Message"
                onCopy={() => onCopyWhatsApp(booking)}
              />
            </div>
            <pre className="text-[11.5px] leading-relaxed font-mono whitespace-pre-wrap text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
              {whatsappText}
            </pre>
          </div>

          {/* Activity History */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100">
              <h3 className="text-xs font-semibold text-slate-900">
                Audit Trail ({relatedLogs.length})
              </h3>
            </div>
            <div className="divide-y divide-slate-100">
              {relatedLogs.length === 0 ? (
                <p className="px-4 py-3 text-xs text-slate-500">No activity recorded yet.</p>
              ) : (
                relatedLogs.map((log) => (
                  <div key={log.id} className="px-4 py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {ACTION_LABEL[log.action] ?? 'Updated'}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {new Date(log.createdAt).toLocaleTimeString('en-IN', { hour12: false })}
                      </span>
                    </div>
                    <p className="text-slate-600 mt-0.5">{log.summary}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
