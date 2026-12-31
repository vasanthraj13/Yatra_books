import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FileUp,
  Layers,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import { getStateName } from '../lib/gstCalculator';

export type FileRouteKind = 'spreadsheet' | 'document';
export type FileQueueStatus = 'queued' | 'parsing' | 'checked' | 'blocked';

export interface FileProgressItem {
  id: string;
  fileName: string;
  route: FileRouteKind;
  status: FileQueueStatus;
  note?: string;
}

export interface BatchUploadProgress {
  completed: number;
  total: number;
  activeRoute: FileRouteKind | 'mixed';
  label: string;
  files: FileProgressItem[];
}

interface BulkUploaderProps {
  agencyStateCode: string;
  defaultServiceFee: number;
  isProcessing: boolean;
  progress: BatchUploadProgress | null;
  lastBatchFiles: FileProgressItem[];
  errorMessage: string | null;
  lastResultMessage: string | null;
  onDismissMessage: () => void;
  onUploadFiles: (files: File[], overrideServiceFee?: number) => Promise<void>;
  onLoadSamples: () => Promise<void>;
}

const ACCEPTED_EXTENSIONS = ['pdf', 'csv', 'xlsx', 'xls', 'png', 'jpg', 'jpeg', 'webp', 'eml', 'txt'];

function getExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function getFileStatusPill(status: FileQueueStatus): { label: string; className: string } {
  switch (status) {
    case 'queued':
      return {
        label: 'Queued',
        className: 'bg-slate-100 text-slate-600 border-slate-200',
      };
    case 'parsing':
      return {
        label: 'Parsing',
        className: 'bg-blue-50 text-blue-700 border-blue-200',
      };
    case 'checked':
      return {
        label: 'Checked',
        className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'blocked':
      return {
        label: 'Blocked',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
      };
  }
}

export function BulkUploader({
  agencyStateCode,
  defaultServiceFee,
  isProcessing,
  progress,
  lastBatchFiles,
  errorMessage,
  lastResultMessage,
  onDismissMessage,
  onUploadFiles,
  onLoadSamples,
}: BulkUploaderProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [serviceFeeOverride, setServiceFeeOverride] = React.useState<string>('');
  const [showFileQueue, setShowFileQueue] = React.useState(true);

  const handleSelectedFiles = async (fileList: FileList | File[]) => {
    setLocalError(null);
    setShowFileQueue(true);
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const unsupported = files.filter((f) => !ACCEPTED_EXTENSIONS.includes(getExt(f.name)));
    if (unsupported.length === files.length) {
      setLocalError('Please select PDF, CSV, Excel (.xlsx, .xls), PNG, JPG, or Email (.eml, .txt) files.');
      return;
    }

    const validFiles = files.filter(
      (f) => ACCEPTED_EXTENSIONS.includes(getExt(f.name)) && f.size <= 10 * 1024 * 1024
    );

    if (validFiles.length === 0) {
      setLocalError('Each selected file must be 10 MB or smaller.');
      return;
    }

    if (unsupported.length > 0) {
      setLocalError(
        `Skipped ${unsupported.length} unsupported file${unsupported.length > 1 ? 's' : ''}. Processing ${validFiles.length} valid invoice${validFiles.length > 1 ? 's' : ''}.`
      );
    }

    const parsedFee =
      serviceFeeOverride.trim() !== '' ? Number(serviceFeeOverride) : undefined;
    if (parsedFee !== undefined && (!Number.isFinite(parsedFee) || parsedFee < 0)) {
      setLocalError('Please enter a valid service fee in rupees.');
      return;
    }

    await onUploadFiles(validFiles, parsedFee);
  };

  const activeError = localError || errorMessage;
  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  const displayedQueue = progress?.files?.length
    ? progress.files
    : showFileQueue
      ? lastBatchFiles
      : [];

  return (
    <section
      aria-label="Bulk invoice upload"
      className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 sm:p-6"
    >
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-100">
        <div className="space-y-1">
          <h2 className="text-base font-semibold tracking-tight text-slate-900">
            Bulk Invoice Upload &amp; Audit
          </h2>
          <p className="text-sm text-slate-500">
            Upload Tripjack, TBO, Akbar, MakeMyTrip, or Riya invoices (PDF, CSV, Excel, PNG, JPG, Email). Home state:{' '}
            <span className="font-mono text-xs font-medium text-slate-700">
              {agencyStateCode} ({getStateName(agencyStateCode)})
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <span className="whitespace-nowrap font-medium">Service Fee (₹)</span>
            <input
              type="number"
              min="0"
              step="1"
              placeholder={String(defaultServiceFee)}
              value={serviceFeeOverride}
              onChange={(e) => {
                setServiceFeeOverride(e.target.value);
                setLocalError(null);
              }}
              disabled={isProcessing}
              className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </label>
        </div>
      </div>

      {/* Full-Width Dashed Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isProcessing) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (!isProcessing && e.dataTransfer.files?.length) {
            void handleSelectedFiles(e.dataTransfer.files);
          }
        }}
        className={`mt-5 rounded-xl border border-dashed transition-colors p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5 ${
          isDragging
            ? 'bg-blue-50/50 border-[#1E3A8A]'
            : 'bg-slate-50/70 hover:bg-slate-50 border-slate-300 hover:border-slate-400'
        }`}
      >
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex items-center justify-center shrink-0">
            {isProcessing ? (
              <Loader2 className="w-5 h-5 text-[#1E3A8A] animate-spin" />
            ) : (
              <FileUp className="w-5 h-5 text-slate-700" />
            )}
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900">
              {isProcessing && progress
                ? progress.label
                : 'Drag and drop supplier invoices here, or browse files'}
            </p>
            <p className="text-xs text-slate-500">
              Supports 100+ files per batch · PDF, CSV, Excel (.xlsx, .xls), PNG &amp; JPG (up to 10 MB each)
            </p>
            <div className="pt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white border border-slate-200">
                <FileSpreadsheet className="w-3 h-3 text-emerald-600" />
                Clean spreadsheet parsed locally
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white border border-slate-200">
                <FileText className="w-3 h-3 text-[#1E3A8A]" />
                Server-side document reading (PDF/Image)
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.csv,.xlsx,.xls,.eml,.txt,image/png,image/jpeg,image/webp,message/rfc822,text/plain"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleSelectedFiles(e.target.files);
              }
              e.target.value = '';
            }}
            className="sr-only"
            aria-label="Choose invoice files"
            id="invoice-bulk-input"
          />
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
          >
            <FileUp className="w-3.5 h-3.5" />
            Select Invoices
          </button>
          <button
            type="button"
            onClick={() => {
              setShowFileQueue(true);
              void onLoadSamples();
            }}
            disabled={isProcessing}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
          >
            {isProcessing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
            ) : (
              <Layers className="w-3.5 h-3.5 text-slate-500" />
            )}
            Load Sample Batch (10 Tickets)
          </button>
        </div>
      </div>

      {/* Live Progress Bar & Smart Routing Pill */}
      {isProcessing && progress && progress.total > 0 && (
        <div
          className="mt-4 rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-900 tabular-nums">
                {progress.completed} / {progress.total} processed
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                {progress.activeRoute === 'spreadsheet'
                  ? 'Clean spreadsheet parsed locally'
                  : progress.activeRoute === 'document'
                    ? 'Server-side document reading (PDF/Image)'
                    : 'Smart routing active'}
              </span>
            </div>
            <span className="font-mono font-medium tabular-nums text-slate-600">{pct}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full bg-[#1E3A8A] transition-all duration-200 ease-out rounded-full"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}

      {/* Alerts / Audit Summary Banner */}
      {activeError && (
        <div
          role="alert"
          className="mt-4 flex items-start justify-between gap-3 px-4 py-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{activeError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setLocalError(null);
              onDismissMessage();
            }}
            className="text-rose-700 hover:text-rose-900 font-medium whitespace-nowrap cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {!activeError && lastResultMessage && (
        <div
          role="status"
          className="mt-4 flex items-start justify-between gap-3 px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs"
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span className="font-medium">{lastResultMessage}</span>
          </div>
          <button
            type="button"
            onClick={onDismissMessage}
            className="text-emerald-700 hover:text-emerald-900 font-medium whitespace-nowrap cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Compact Per-File Status Queue */}
      {displayedQueue.length > 0 && (
        <div className="mt-4 border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-700">
              Latest Batch Queue ({displayedQueue.length} file{displayedQueue.length > 1 ? 's' : ''})
            </span>
            {!isProcessing && (
              <button
                type="button"
                onClick={() => setShowFileQueue(false)}
                className="text-slate-500 hover:text-slate-800 font-medium cursor-pointer"
              >
                Hide queue
              </button>
            )}
          </div>
          <ul className="divide-y divide-slate-100 max-h-48 overflow-y-auto bg-white">
            {displayedQueue.map((item) => {
              const pill = getFileStatusPill(item.status);
              return (
                <li
                  key={item.id}
                  className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.status === 'blocked' ? (
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    ) : item.route === 'spreadsheet' ? (
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-[#1E3A8A] shrink-0" />
                    )}
                    <span className="font-mono text-[11px] text-slate-800 truncate">
                      {item.fileName}
                    </span>
                    <span className="hidden sm:inline text-[11px] text-slate-400 truncate">
                      {item.note ||
                        (item.route === 'spreadsheet'
                          ? 'Clean spreadsheet parsed locally'
                          : 'Server-side document reading')}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 text-[10.5px] font-medium rounded-full border shrink-0 ${pill.className}`}
                  >
                    {pill.label}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
