import React from 'react';
import { History, Search } from 'lucide-react';
import type { AuditActionType, AuditLogEntry } from '../types/domain';

interface AuditTrailViewProps {
  logs: AuditLogEntry[];
}

const ACTION_LABEL: Record<AuditActionType, string> = {
  AI_EXTRACTION: 'Invoice Read',
  GST_SPLIT: 'GST Checked',
  SHA256_CHECK: 'Ticket Verified',
  DUPLICATE_FLAGGED: 'Duplicate Blocked',
  LEDGER_INSERT: 'Entry Added',
  RECON_CREATED: 'Review Flagged',
  RECON_RESOLVED: 'Review Cleared',
  CSV_EXPORT: 'Accounting Export',
  WHATSAPP_COPY: 'Message Copied',
  TENANT_UPDATED: 'Agency Updated',
};

const ACTION_OPTIONS: ('ALL' | AuditActionType)[] = [
  'ALL',
  'AI_EXTRACTION',
  'GST_SPLIT',
  'SHA256_CHECK',
  'DUPLICATE_FLAGGED',
  'LEDGER_INSERT',
  'RECON_CREATED',
  'RECON_RESOLVED',
  'CSV_EXPORT',
  'WHATSAPP_COPY',
  'TENANT_UPDATED',
];

export function AuditTrailView({ logs }: AuditTrailViewProps) {
  const [actionFilter, setActionFilter] = React.useState<'ALL' | AuditActionType>('ALL');
  const [search, setSearch] = React.useState('');

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (actionFilter !== 'ALL' && l.action !== actionFilter) return false;
      if (!q) return true;
      const label = ACTION_LABEL[l.action] ?? l.action;
      return (
        l.summary.toLowerCase().includes(q) ||
        l.reference.toLowerCase().includes(q) ||
        l.actor.toLowerCase().includes(q) ||
        label.toLowerCase().includes(q)
      );
    });
  }, [logs, actionFilter, search]);

  return (
    <section
      aria-label="Activity history"
      className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden"
    >
      <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-slate-900 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            Activity History
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Append-only log of uploaded invoices, GST validations, duplicate checks, exports, and passenger billing copies
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search reference, staff, note…"
              aria-label="Search activity history"
              className="w-full sm:w-56 pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </div>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value as 'ALL' | AuditActionType)}
            aria-label="Filter activity by type"
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
          >
            {ACTION_OPTIONS.map((a) => (
              <option key={a} value={a}>
                {a === 'ALL' ? 'All Activities' : ACTION_LABEL[a]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-1.5">
          <p className="text-sm font-semibold text-slate-900">No activity recorded yet</p>
          <p className="text-xs text-slate-500">
            Upload invoices or load the sample batch to populate the audit trail.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                <th className="py-3 pl-5 pr-3 whitespace-nowrap">Timestamp</th>
                <th className="py-3 px-3 whitespace-nowrap">Activity</th>
                <th className="py-3 px-3 whitespace-nowrap">Reference</th>
                <th className="py-3 px-3 whitespace-nowrap">Details</th>
                <th className="py-3 pl-3 pr-5 whitespace-nowrap">Staff</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.map((entry) => {
                const badgeClass =
                  entry.action === 'DUPLICATE_FLAGGED'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : entry.action === 'RECON_CREATED'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : entry.action === 'GST_SPLIT' ||
                          entry.action === 'LEDGER_INSERT' ||
                          entry.action === 'SHA256_CHECK'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200';

                return (
                  <tr key={entry.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 pl-5 pr-3 align-top font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                      {new Date(entry.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: false,
                      })}
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-medium ${badgeClass}`}
                      >
                        {ACTION_LABEL[entry.action] ?? 'Updated'}
                      </span>
                    </td>
                    <td className="py-3 px-3 align-top font-mono text-slate-900 whitespace-nowrap">
                      {entry.reference || '—'}
                    </td>
                    <td className="py-3 px-3 align-top text-slate-700 max-w-lg">
                      {entry.summary}
                    </td>
                    <td className="py-3 pl-3 pr-5 align-top text-slate-500 whitespace-nowrap">
                      {entry.actor}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
