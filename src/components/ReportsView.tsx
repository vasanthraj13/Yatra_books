import React from 'react';
import type { User } from '@supabase/supabase-js';
import { Download } from 'lucide-react';
import type {
  AuditLogEntry,
  BookingRecord,
  ReconciliationEvent,
  SupplierPortal,
  TargetPlatform,
  TenantProfile,
} from '../types/domain';
import { formatInr } from '../lib/gstCalculator';
import type { ExportFormat } from '../lib/accounting/platformExporters';
import { PlatformExportControl } from './PlatformExportControl';
import { ReconciliationView } from './ReconciliationView';
import { AuditTrailView } from './AuditTrailView';
import { TenantSettingsView } from './TenantSettingsView';

export type ReportsSubTab = 'summary' | 'review' | 'history' | 'settings';

interface ReportsViewProps {
  subTab: ReportsSubTab;
  onSelectSubTab: (tab: ReportsSubTab) => void;
  bookings: BookingRecord[];
  reconciliationEvents: ReconciliationEvent[];
  auditLogs: AuditLogEntry[];
  tenant: TenantProfile;
  user: User | null;
  onResolveEvent: (
    event: ReconciliationEvent,
    status: 'RESOLVED' | 'IGNORED',
    note: string
  ) => Promise<void>;
  onInspectBooking: (booking: BookingRecord) => void;
  onSaveTenant: (updates: Omit<TenantProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onSignIn: () => void;
  onExportCsv: () => void;
  onExportPlatform?: (platform: TargetPlatform, format: ExportFormat) => void;
  onExportJournalCsv?: () => void;
}

export function ReportsView({
  subTab,
  onSelectSubTab,
  bookings,
  reconciliationEvents,
  auditLogs,
  tenant,
  user,
  onResolveEvent,
  onInspectBooking,
  onSaveTenant,
  onSignIn,
  onExportCsv,
  onExportPlatform,
  onExportJournalCsv,
}: ReportsViewProps) {
  const active = React.useMemo(() => bookings.filter((b) => !b.isDuplicate), [bookings]);
  const openReviewCount = reconciliationEvents.filter((e) => e.status === 'OPEN').length;

  const gstTotals = React.useMemo(() => {
    const basic = active.reduce((s, b) => s + b.basicFare, 0);
    const taxes = active.reduce((s, b) => s + b.taxesTotal, 0);
    const serviceFee = active.reduce((s, b) => s + b.taxableServiceFee, 0);
    const cgst = active.reduce((s, b) => s + b.cgst, 0);
    const sgst = active.reduce((s, b) => s + b.sgst, 0);
    const igst = active.reduce((s, b) => s + b.igst, 0);
    const totalGst = active.reduce((s, b) => s + b.gstAmount, 0);
    const finalBill = active.reduce((s, b) => s + b.finalBillAmount, 0);
    return { basic, taxes, serviceFee, cgst, sgst, igst, totalGst, finalBill };
  }, [active]);

  const supplierRows = React.useMemo(() => {
    const portals: SupplierPortal[] = ['Tripjack', 'TBO', 'Akbar', 'MakeMyTrip', 'Riya', 'Finbook', 'Other'];
    return portals
      .map((portal) => {
        const rows = active.filter((b) => b.supplierName === portal);
        if (rows.length === 0) return null;
        return {
          portal,
          count: rows.length,
          basicFare: rows.reduce((s, b) => s + b.basicFare, 0),
          gstAmount: rows.reduce((s, b) => s + b.gstAmount, 0),
          finalBill: rows.reduce((s, b) => s + b.finalBillAmount, 0),
        };
      })
      .filter(Boolean) as {
      portal: SupplierPortal;
      count: number;
      basicFare: number;
      gstAmount: number;
      finalBill: number;
    }[];
  }, [active]);

  const subTabs: { key: ReportsSubTab; label: string; badge?: number }[] = [
    { key: 'summary', label: 'GST & Supplier Summary' },
    { key: 'review', label: 'Review Queue', badge: openReviewCount || undefined },
    { key: 'history', label: 'Activity History', badge: auditLogs.length || undefined },
    { key: 'settings', label: 'Agency Settings' },
  ];

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          role="tablist"
          aria-label="Reports sections"
        >
          {subTabs.map((t) => {
            const selected = subTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelectSubTab(t.key)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  selected
                    ? 'bg-[#0F172A] text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                {t.label}
                {t.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded-full leading-none ${
                      selected
                        ? 'bg-white/15 text-white'
                        : t.key === 'review'
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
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

        {subTab === 'summary' && bookings.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {onExportJournalCsv && (
              <button
                type="button"
                onClick={onExportJournalCsv}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                Journal CSV (Dr/Cr)
              </button>
            )}
            <PlatformExportControl
              disabled={bookings.length === 0}
              onExportPlatform={onExportPlatform ?? (() => onExportCsv())}
            />
          </div>
        )}
      </div>

      {/* GST & Supplier Summary */}
      {subTab === 'summary' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5">
              <p className="text-xs font-medium text-slate-500">Taxable Service Fee</p>
              <p className="mt-2 text-xl font-semibold text-slate-900 tabular-nums">
                {formatInr(gstTotals.serviceFee)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Base for 18% GST calculation</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5">
              <p className="text-xs font-medium text-slate-500">CGST (9%) + SGST (9%)</p>
              <p className="mt-2 text-xl font-semibold text-emerald-700 tabular-nums">
                {formatInr(gstTotals.cgst + gstTotals.sgst)}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                C {formatInr(gstTotals.cgst)} · S {formatInr(gstTotals.sgst)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5">
              <p className="text-xs font-medium text-slate-500">IGST (18% Inter-State)</p>
              <p className="mt-2 text-xl font-semibold text-[#1E3A8A] tabular-nums">
                {formatInr(gstTotals.igst)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Out-of-state supplier tickets</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5">
              <p className="text-xs font-medium text-slate-500">Total GST Output</p>
              <p className="mt-2 text-xl font-semibold text-slate-900 tabular-nums">
                {formatInr(gstTotals.totalGst)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Excluding blocked duplicates</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
            <div className="p-5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Supplier Portal Breakdown</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Active ticket volume, GST output, and final billing grouped by supplier portal
              </p>
            </div>
            {supplierRows.length === 0 ? (
              <p className="px-6 py-12 text-center text-xs text-slate-500">
                Upload invoices or load the sample batch to generate your supplier GST report.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                      <th className="py-3 pl-5 pr-3">Supplier Portal</th>
                      <th className="py-3 px-3 text-right">Active Tickets</th>
                      <th className="py-3 px-3 text-right">Basic Airfare (0% GST)</th>
                      <th className="py-3 px-3 text-right">GST (18% Fee)</th>
                      <th className="py-3 pl-3 pr-5 text-right">Final Bill Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {supplierRows.map((r) => (
                      <tr key={r.portal} className="hover:bg-slate-50">
                        <td className="py-3 pl-5 pr-3 font-medium text-slate-900">{r.portal}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                          {r.count}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatInr(r.basicFare)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 font-medium">
                          {formatInr(r.gstAmount)}
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatInr(r.finalBill)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'review' && (
        <ReconciliationView
          events={reconciliationEvents}
          bookings={bookings}
          onResolveEvent={onResolveEvent}
          onInspectBooking={onInspectBooking}
        />
      )}

      {subTab === 'history' && <AuditTrailView logs={auditLogs} />}

      {subTab === 'settings' && (
        <TenantSettingsView
          tenant={tenant}
          user={user}
          onSaveTenant={onSaveTenant}
          onSignIn={onSignIn}
        />
      )}
    </div>
  );
}
