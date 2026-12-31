import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  Maximize2,
  MessageSquare,
  ReceiptIndianRupee,
} from 'lucide-react';
import type {
  AuditActionType,
  AuditLogEntry,
  BookingRecord,
  CurrencyCode,
  TenantProfile,
} from '../types/domain';
import {
  buildDoubleEntryJournal,
  buildFinbookJournalCsv,
  buildPassengerNotifications,
  calculateFlexibleTaxBreakdown,
  evaluateAuditStatus,
  formatCurrency,
  validateBookingTotal,
} from '../lib/accountingEngine';
import { getStateName } from '../lib/calculations/gstCalculator';

type ExpandedTab = 'fare' | 'journal' | 'message' | 'extra' | 'history';
type MessageChannel = 'whatsapp' | 'sms' | 'email';

interface BookingExpandedPanelProps {
  booking: BookingRecord;
  tenant: TenantProfile;
  auditLogs: AuditLogEntry[];
  onCopyWhatsApp: (booking: BookingRecord) => void;
  onOpenDrawer: (booking: BookingRecord) => void;
}

const ACTION_LABEL: Record<AuditActionType, string> = {
  AI_EXTRACTION: 'Invoice Read',
  GST_SPLIT: 'Tax Checked',
  SHA256_CHECK: 'Ticket Checked',
  DUPLICATE_FLAGGED: 'Duplicate Blocked',
  LEDGER_INSERT: 'Entry Added',
  RECON_CREATED: 'Review Flagged',
  RECON_RESOLVED: 'Review Cleared',
  CSV_EXPORT: 'Finbook Export',
  WHATSAPP_COPY: 'Message Copied',
  TENANT_UPDATED: 'Agency Updated',
};

export function BookingExpandedPanel({
  booking,
  tenant,
  auditLogs,
  onCopyWhatsApp,
  onOpenDrawer,
}: BookingExpandedPanelProps) {
  const [tab, setTab] = React.useState<ExpandedTab>('fare');
  const [channel, setChannel] = React.useState<MessageChannel>('whatsapp');
  const [copiedChannel, setCopiedChannel] = React.useState<MessageChannel | null>(null);

  const currency: CurrencyCode = booking.currency ?? tenant.currency ?? 'INR';
  const fmt = (amt: number) => formatCurrency(amt, currency);

  const taxBreakdown = React.useMemo(
    () =>
      booking.tax_breakdown ??
      calculateFlexibleTaxBreakdown({
        basicFare: booking.basicFare,
        taxesTotal: booking.taxesTotal,
        discount: booking.discount,
        commission: booking.commission,
        serviceFee: booking.taxableServiceFee,
        agencyStateCode: tenant.stateCode,
        placeOfSupplyStateCode: booking.placeOfSupplyStateCode,
        extractedTaxAmount: booking.extractedGstAmount,
        documentType: booking.documentType,
        currency,
        taxRate: booking.gstRate || tenant.defaultTaxRate || 18,
      }),
    [booking, tenant.stateCode, tenant.defaultTaxRate, currency]
  );

  const journal = React.useMemo(
    () =>
      booking.accounting_entries ??
      buildDoubleEntryJournal({
        reference: booking.documentNumber,
        postingDate: booking.date,
        supplierName: booking.supplierName,
        passengerName: booking.passengerName,
        documentType: booking.documentType,
        taxBreakdown,
        supplierAmendmentFee: booking.portalDetails?.supplierAmendmentFee,
        resellerAmendmentFee: booking.portalDetails?.resellerAmendmentFee,
      }),
    [booking, taxBreakdown]
  );

  const totalValidation = React.useMemo(
    () =>
      booking.total_validation ??
      validateBookingTotal({
        basicFare: taxBreakdown.basicFare,
        taxesTotal: taxBreakdown.taxesTotal,
        serviceFee: taxBreakdown.taxableServiceFee,
        gstAmount: taxBreakdown.taxAmount,
        discount: taxBreakdown.discount,
        portalBillAmount:
          booking.portalDetails?.bookingAmount ||
          booking.portalDetails?.totalFare ||
          taxBreakdown.finalBillAmount,
        tolerance: taxBreakdown.roundingTolerance,
      }),
    [booking, taxBreakdown]
  );

  const notifications = React.useMemo(
    () =>
      booking.notifications ??
      buildPassengerNotifications({
        booking: { ...booking, currency },
        agency: tenant,
      }),
    [booking, tenant, currency]
  );

  const auditEval = React.useMemo(
    () =>
      booking.audit_status ??
      evaluateAuditStatus({
        bookingStatus: booking.status,
        taxBreakdown,
        documentType: booking.documentType,
        pnr: booking.pnr,
        isDuplicate: booking.isDuplicate,
      }),
    [booking, taxBreakdown]
  );

  const relatedLogs = React.useMemo(
    () => auditLogs.filter((l) => l.bookingId === booking.id),
    [auditLogs, booking.id]
  );

  const extraEntries = Object.entries(booking.extraFields ?? {}).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== ''
  );

  const handleCopyChannel = async (target: MessageChannel) => {
    const text =
      target === 'whatsapp'
        ? notifications.whatsapp
        : target === 'sms'
          ? notifications.sms
          : `Subject: ${notifications.emailSubject}\n\n${notifications.emailBody}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard may be blocked in sandboxed preview
    }
    if (target === 'whatsapp') {
      onCopyWhatsApp(booking);
    }
    setCopiedChannel(target);
    window.setTimeout(() => {
      setCopiedChannel((prev) => (prev === target ? null : prev));
    }, 2000);
  };

  const handleDownloadTicketJournal = () => {
    const csv = buildFinbookJournalCsv([booking], () => journal);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `finbook_journal_${booking.documentNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const tabs: { key: ExpandedTab; label: string; icon: React.ReactNode; badge?: string }[] = [
    {
      key: 'fare',
      label: `Fare & ${taxBreakdown.taxLabel} Breakdown`,
      icon: <ReceiptIndianRupee className="w-3.5 h-3.5" />,
    },
    {
      key: 'journal',
      label: 'Finbook Journal Entries (Dr/Cr)',
      icon: <BookOpen className="w-3.5 h-3.5" />,
      badge: journal.isBalanced ? 'Balanced' : 'Check',
    },
    {
      key: 'message',
      label: 'Copy WhatsApp Message',
      icon: <MessageSquare className="w-3.5 h-3.5" />,
    },
    ...(extraEntries.length > 0
      ? [
          {
            key: 'extra' as const,
            label: 'Additional Report Details',
            icon: <FileSpreadsheet className="w-3.5 h-3.5" />,
            badge: String(extraEntries.length),
          },
        ]
      : []),
    {
      key: 'history',
      label: 'Activity History',
      icon: <Clock className="w-3.5 h-3.5" />,
      badge: String(relatedLogs.length),
    },
  ];

  const isStatusOk = auditEval.code === 'READY_FOR_FINBOOK';
  const bannerTone = isStatusOk
    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
    : auditEval.code === 'REFUND_PENDING'
      ? 'bg-rose-50 border-rose-200 text-rose-900'
      : 'bg-amber-50 border-amber-200 text-amber-900';

  return (
    <div className="bg-[#F8FAFC] border-t border-slate-200 px-4 sm:px-6 py-4 space-y-4">
      {/* Header & Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div
          role="tablist"
          aria-label={`Details for ${booking.documentNumber}`}
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
        >
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#0F172A] text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                {t.icon}
                {t.label}
                {t.badge && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded-full leading-none ${
                      active
                        ? 'bg-white/15 text-white'
                        : t.badge === 'Balanced'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => onOpenDrawer(booking)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap self-start lg:self-auto cursor-pointer"
        >
          <Maximize2 className="w-3 h-3 text-slate-500" />
          Open Side Drawer
        </button>
      </div>

      {/* Tab 1: Fare & GST Breakdown */}
      {tab === 'fare' && (
        <div className="space-y-3">
          <div className={`px-4 py-3 rounded-lg border text-xs flex items-start gap-2.5 ${bannerTone}`}>
            {isStatusOk ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            )}
            <div className="space-y-0.5">
              <p className="font-semibold">{auditEval.label}</p>
              <ul className="space-y-0.5 opacity-90">
                {auditEval.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <h4 className="text-xs font-semibold text-slate-900 mb-3">Booking &amp; Place of Supply</h4>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs border-t border-slate-100 pt-3">
                <div>
                  <dt className="text-slate-500">Supplier Portal</dt>
                  <dd className="text-slate-900 font-medium mt-0.5">{booking.supplierName}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Currency</dt>
                  <dd className="font-mono text-slate-900 mt-0.5">{currency}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Airline / Route</dt>
                  <dd className="text-slate-900 mt-0.5">
                    {booking.airline}
                    {booking.sector ? ` (${booking.sector})` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Place of Supply</dt>
                  <dd className="text-slate-900 mt-0.5">
                    {booking.placeOfSupplyStateCode} · {getStateName(booking.placeOfSupplyStateCode)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Supplier GSTIN</dt>
                  <dd className="font-mono text-slate-900 mt-0.5">{booking.supplierGstin || 'Not listed'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Source File</dt>
                  <dd className="font-mono text-[11px] text-slate-600 mt-0.5 truncate">{booking.sourceFileName}</dd>
                </div>
              </dl>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-900">
                  {taxBreakdown.taxLabel} Summary (SAC {taxBreakdown.sacCode})
                </h4>
                <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                  {taxBreakdown.taxLabel === 'GST'
                    ? taxBreakdown.supplyType === 'INTRA_STATE'
                      ? 'Intra-State (CGST + SGST)'
                      : 'Inter-State (IGST)'
                    : `${taxBreakdown.taxRate}% VAT`}
                </span>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                <div className="flex justify-between px-4 py-2">
                  <span className="text-slate-600">Basic Airfare (0% Exempt)</span>
                  <span className="font-mono tabular-nums text-slate-900">{fmt(taxBreakdown.basicFare)}</span>
                </div>
                <div className="flex justify-between px-4 py-2">
                  <span className="text-slate-600">Airline Taxes ({booking.taxesNameSummary || 'Taxes'})</span>
                  <span className="font-mono tabular-nums text-slate-900">{fmt(taxBreakdown.taxesTotal)}</span>
                </div>
                <div className="flex justify-between px-4 py-2 bg-slate-50/70">
                  <span className="text-slate-900 font-medium">
                    Service Fee ({taxBreakdown.taxRate}% {taxBreakdown.taxLabel})
                  </span>
                  <span className="font-mono tabular-nums text-slate-900 font-medium">
                    {fmt(taxBreakdown.taxableServiceFee)}
                  </span>
                </div>
                {taxBreakdown.taxLabel === 'GST' && taxBreakdown.supplyType === 'INTRA_STATE' ? (
                  <>
                    <div className="flex justify-between px-4 py-1.5">
                      <span className="text-slate-600 pl-3">CGST ({taxBreakdown.taxRate / 2}%)</span>
                      <span className="font-mono tabular-nums text-emerald-700 font-medium">{fmt(taxBreakdown.cgst)}</span>
                    </div>
                    <div className="flex justify-between px-4 py-1.5">
                      <span className="text-slate-600 pl-3">SGST ({taxBreakdown.taxRate / 2}%)</span>
                      <span className="font-mono tabular-nums text-emerald-700 font-medium">{fmt(taxBreakdown.sgst)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between px-4 py-1.5">
                    <span className="text-slate-600 pl-3">
                      {taxBreakdown.taxLabel === 'GST' ? 'IGST' : 'VAT'} ({taxBreakdown.taxRate}%)
                    </span>
                    <span className="font-mono tabular-nums text-emerald-700 font-medium">{fmt(taxBreakdown.igst)}</span>
                  </div>
                )}
                {taxBreakdown.discount > 0 && (
                  <div className="flex justify-between px-4 py-2">
                    <span className="text-slate-600">Discount</span>
                    <span className="font-mono tabular-nums text-slate-700">-{fmt(taxBreakdown.discount)}</span>
                  </div>
                )}
                <div className="flex justify-between px-4 py-2.5 bg-slate-50 font-semibold">
                  <span className="text-slate-900">Final Bill Amount</span>
                  <span className="font-mono tabular-nums text-slate-900">{fmt(taxBreakdown.finalBillAmount)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Total Validation Check */}
          <div
            className={`px-4 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
              totalValidation.isValid
                ? 'bg-white border-slate-200 text-slate-700'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {totalValidation.isValid ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              )}
              <span>
                <strong className="font-semibold">Total Check:</strong>{' '}
                {totalValidation.isValid
                  ? 'Net Fare + Taxes + Fees + GST − Discounts matches Final Bill Amount.'
                  : `Portal bill (${fmt(totalValidation.portalBillAmount)}) differs from calculated total (${fmt(totalValidation.computedTotal)}) by ${fmt(Math.abs(totalValidation.variance))}.`}
              </span>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-slate-500">
              {fmt(totalValidation.netFare)} + {fmt(totalValidation.taxes)} + {fmt(totalValidation.markupAndFees)} + {fmt(totalValidation.gstAmount)} − {fmt(totalValidation.discounts)} = {fmt(totalValidation.computedTotal)}
            </span>
          </div>
        </div>
      )}

      {/* Tab 2: Finbook Journal Entries (Dr/Cr) */}
      {tab === 'journal' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-900">
                {journal.voucherType === 'CREDIT_NOTE' || booking.documentType !== 'INVOICE'
                  ? `Reversing Credit Note Journal (${journal.reference})`
                  : `Balanced Finbook Double-Entry Journal (${journal.reference})`}
              </h4>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Posting Date: <span className="font-mono">{journal.postingDate}</span> · Currency:{' '}
                <span className="font-mono">{journal.currency}</span>
                {(journal.retentionFee ?? 0) > 0 && (
                  <>
                    {' '}
                    · Retention Fee:{' '}
                    <span className="font-mono text-slate-700">
                      {formatCurrency(journal.retentionFee ?? 0, journal.currency)}
                    </span>
                  </>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                  journal.isBalanced
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                <CheckCircle2 className="w-3 h-3" />
                {journal.isBalanced ? 'Debit & Credit Balanced' : 'Needs Review'}
              </span>
              <button
                type="button"
                onClick={handleDownloadTicketJournal}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Journal CSV
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                  <th className="py-2.5 pl-4 pr-2">Code</th>
                  <th className="py-2.5 px-2">Account</th>
                  <th className="py-2.5 px-2">Notes</th>
                  <th className="py-2.5 px-2 text-right">Debit (Dr)</th>
                  <th className="py-2.5 pl-2 pr-4 text-right">Credit (Cr)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {journal.lines.map((line, i) => (
                  <tr key={`${line.accountCode}-${i}`} className="hover:bg-slate-50/60">
                    <td className="py-2.5 pl-4 pr-2 font-mono text-[11px] text-slate-500 tabular-nums">
                      {line.accountCode}
                    </td>
                    <td className="py-2.5 px-2 font-medium text-slate-900">{line.accountName}</td>
                    <td className="py-2.5 px-2 text-slate-500 text-[11px]">{line.memo}</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-900">
                      {line.debit > 0 ? formatCurrency(line.debit, journal.currency) : '—'}
                    </td>
                    <td className="py-2.5 pl-2 pr-4 text-right font-mono tabular-nums text-slate-900">
                      {line.credit > 0 ? formatCurrency(line.credit, journal.currency) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                  <td colSpan={3} className="py-2.5 pl-4 pr-2 text-right">
                    Journal Totals
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                    {formatCurrency(journal.totalDebit, journal.currency)}
                  </td>
                  <td className="py-2.5 pl-2 pr-4 text-right font-mono tabular-nums">
                    {formatCurrency(journal.totalCredit, journal.currency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Passenger Message (WhatsApp / SMS / Email) */}
      {tab === 'message' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 border border-slate-200 rounded-lg">
              {(['whatsapp', 'sms', 'email'] as MessageChannel[]).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    channel === ch
                      ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {ch === 'whatsapp' ? 'WhatsApp' : ch === 'sms' ? 'SMS' : 'Email'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void handleCopyChannel(channel)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              {copiedChannel === channel ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy {channel === 'whatsapp' ? 'WhatsApp Message' : channel === 'sms' ? 'SMS Text' : 'Email Draft'}
                </>
              )}
            </button>
          </div>

          {channel === 'email' && (
            <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2">
              <span className="font-semibold text-slate-900">Subject:</span> {notifications.emailSubject}
            </p>
          )}
          <pre className="text-[11.5px] leading-relaxed font-mono whitespace-pre-wrap text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3.5 max-h-96 overflow-y-auto">
            {channel === 'whatsapp'
              ? notifications.whatsapp
              : channel === 'sms'
                ? notifications.sms
                : notifications.emailBody}
          </pre>
        </div>
      )}

      {/* Tab 4: Additional Report Details (only rendered when extraFields exist) */}
      {tab === 'extra' && extraEntries.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-slate-900">
              Additional Report Details
            </h4>
            <span className="px-2 py-0.5 text-[10.5px] font-medium rounded-full bg-slate-100 text-slate-600 border border-slate-200 tabular-nums">
              {extraEntries.length} {extraEntries.length === 1 ? 'column' : 'columns'}
            </span>
          </div>
          <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 p-4 text-xs">
            {extraEntries.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-slate-500 truncate">{label}</dt>
                <dd className="text-slate-900 font-medium mt-0.5 break-words tabular-nums">
                  {String(value)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* Tab 5: Activity History */}
      {tab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100">
            <h4 className="text-xs font-semibold text-slate-900">
              Immutable Activity History ({relatedLogs.length})
            </h4>
          </div>
          {relatedLogs.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-slate-500">
              No activity entries recorded for this ticket yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {relatedLogs.map((log) => (
                <li key={log.id} className="px-4 py-2.5 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <span className="font-medium text-slate-900">
                      {ACTION_LABEL[log.action] ?? 'Updated'}
                    </span>
                    <p className="text-slate-600 mt-0.5">{log.summary}</p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                    {new Date(log.createdAt).toLocaleTimeString('en-IN', { hour12: false })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
