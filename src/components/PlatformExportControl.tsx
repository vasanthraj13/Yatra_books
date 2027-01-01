import React from 'react';
import { Download } from 'lucide-react';
import type { TargetPlatform } from '../types/domain';
import {
  TARGET_PLATFORM_LABELS,
  type ExportFormat,
} from '../lib/accounting/platformExporters';

export interface PlatformExportChoice {
  key: string;
  label: string;
  platform: TargetPlatform;
  format: ExportFormat;
}

export const PLATFORM_EXPORT_CHOICES: PlatformExportChoice[] = [
  { key: 'Finbook::csv', label: `${TARGET_PLATFORM_LABELS.Finbook} (CSV)`, platform: 'Finbook', format: 'csv' },
  { key: 'TallyPrime::xml', label: `${TARGET_PLATFORM_LABELS.TallyPrime} (XML)`, platform: 'TallyPrime', format: 'xml' },
  { key: 'TallyPrime::csv', label: `${TARGET_PLATFORM_LABELS.TallyPrime} (CSV)`, platform: 'TallyPrime', format: 'csv' },
  { key: 'ZohoBooks::json', label: `${TARGET_PLATFORM_LABELS.ZohoBooks} (JSON)`, platform: 'ZohoBooks', format: 'json' },
  { key: 'ZohoBooks::csv', label: `${TARGET_PLATFORM_LABELS.ZohoBooks} (CSV)`, platform: 'ZohoBooks', format: 'csv' },
  { key: 'ZohoExpense::csv', label: `${TARGET_PLATFORM_LABELS.ZohoExpense} (CSV)`, platform: 'ZohoExpense', format: 'csv' },
  { key: 'QuickBooks::csv', label: `${TARGET_PLATFORM_LABELS.QuickBooks} (CSV)`, platform: 'QuickBooks', format: 'csv' },
  { key: 'Vyapar::csv', label: `${TARGET_PLATFORM_LABELS.Vyapar} (CSV)`, platform: 'Vyapar', format: 'csv' },
  { key: 'MargERP::csv', label: `${TARGET_PLATFORM_LABELS.MargERP} (CSV)`, platform: 'MargERP', format: 'csv' },
  { key: 'Busy::csv', label: `${TARGET_PLATFORM_LABELS.Busy} (CSV)`, platform: 'Busy', format: 'csv' },
  { key: 'Bizom::csv', label: `${TARGET_PLATFORM_LABELS.Bizom} (CSV)`, platform: 'Bizom', format: 'csv' },
  { key: 'myBillBook::csv', label: `${TARGET_PLATFORM_LABELS.myBillBook} (CSV)`, platform: 'myBillBook', format: 'csv' },
  { key: 'Refrens::csv', label: `${TARGET_PLATFORM_LABELS.Refrens} (CSV)`, platform: 'Refrens', format: 'csv' },
  { key: 'Trams::csv', label: `${TARGET_PLATFORM_LABELS.Trams} (CSV)`, platform: 'Trams', format: 'csv' },
  { key: 'TRAACS::csv', label: `${TARGET_PLATFORM_LABELS.TRAACS} (CSV)`, platform: 'TRAACS', format: 'csv' },
  { key: 'Finbook::json', label: 'Structured JSON', platform: 'Finbook', format: 'json' },
];

interface PlatformExportControlProps {
  disabled?: boolean;
  onExportPlatform: (platform: TargetPlatform, format: ExportFormat) => void;
  compact?: boolean;
}

export function PlatformExportControl({
  disabled = false,
  onExportPlatform,
  compact = false,
}: PlatformExportControlProps) {
  const [selectedKey, setSelectedKey] = React.useState<string>('Finbook::csv');

  const selected =
    PLATFORM_EXPORT_CHOICES.find((c) => c.key === selectedKey) ??
    PLATFORM_EXPORT_CHOICES[0];

  const handleExport = () => {
    onExportPlatform(selected.platform, selected.format);
  };

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      <select
        value={selectedKey}
        onChange={(e) => setSelectedKey(e.target.value)}
        aria-label="Export destination platform"
        className={`${
          compact ? 'py-1.5 text-xs' : 'py-2 text-xs'
        } px-2.5 font-medium bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900`}
      >
        {PLATFORM_EXPORT_CHOICES.map((choice) => (
          <option key={choice.key} value={choice.key}>
            {choice.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={handleExport}
        disabled={disabled}
        className={`inline-flex items-center gap-1.5 ${
          compact ? 'px-3.5 py-1.5' : 'px-3.5 py-2'
        } text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1`}
      >
        <Download className="w-3.5 h-3.5" />
        Export
      </button>
    </div>
  );
}
