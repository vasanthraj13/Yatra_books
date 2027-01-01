import React from 'react';
import { supabase, type Session, type User } from './lib/supabase';
import { supabaseStore, type OnlineStorageStatus } from './lib/supabaseStore';
import {
  buildDoubleEntryJournal,
  buildFinbookJournalCsv,
  calculateFlexibleTaxBreakdown,
  exportBookingsForPlatform,
} from './lib/accountingEngine';
import {
  TARGET_PLATFORM_LABELS,
  type ExportFormat,
} from './lib/accounting/platformExporters';
import { checkTicketForIssues } from './lib/calculations/duplicateGuard';
import {
  buildFinbookCsv,
  buildPassengerMessage,
  formatInr,
  getPlainStatusLabel,
} from './lib/calculations/gstCalculator';
import { SAMPLE_BATCH_10_TICKETS } from './lib/sampleBatch';
import type {
  AuditActionType,
  AuditLogEntry,
  BookingRecord,
  IngestPipelineResult,
  ReconciliationEvent,
  TargetPlatform,
  TenantProfile,
} from './types/domain';
import { AuditTrailView } from './components/AuditTrailView';
import { BookingDetailDrawer } from './components/BookingDetailDrawer';
import {
  BulkUploader,
  type BatchUploadProgress,
  type FileProgressItem,
  type FileRouteKind,
} from './components/BulkUploader';
import { KpiStrip } from './components/KpiStrip';
import { ReconciliationTable } from './components/ReconciliationTable';
import { ReportsView, type ReportsSubTab } from './components/ReportsView';
import { TopNav, type WorkspaceTab } from './components/TopNav';

const UPLOAD_CHUNK_SIZE = 10;

function getFileRoute(fileName: string): FileRouteKind {
  const dot = fileName.lastIndexOf('.');
  const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
  return ext === 'csv' || ext === 'xlsx' || ext === 'xls' ? 'spreadsheet' : 'document';
}

function getBatchActiveRoute(files: { route: FileRouteKind }[]): FileRouteKind | 'mixed' {
  const hasSheet = files.some((f) => f.route === 'spreadsheet');
  const hasDoc = files.some((f) => f.route === 'document');
  if (hasSheet && hasDoc) return 'mixed';
  return hasSheet ? 'spreadsheet' : 'document';
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 16);
  return `${prefix}_${Date.now()}_${rand}`;
}

function defaultTenant(ownerId = 'local_preview'): TenantProfile {
  const now = new Date().toISOString();
  return {
    id: ownerId,
    ownerId,
    agencyName: 'Travel Agency',
    gstin: '27AABCD1234E1Z5',
    stateCode: '27',
    defaultServiceFee: 500,
    defaultTaxRate: 18,
    currency: 'INR',
    phone: '+91 98200 44110',
    email: 'accounts@travelagency.local',
    createdAt: now,
    updatedAt: now,
  };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const [activeTab, setActiveTab] = React.useState<WorkspaceTab>('dashboard');
  const [reportsSubTab, setReportsSubTab] = React.useState<ReportsSubTab>('summary');
  const [authReady, setAuthReady] = React.useState(false);
  const [session, setSession] = React.useState<Session | null>(null);
  const [user, setUser] = React.useState<User | null>(null);
  const [tenant, setTenant] = React.useState<TenantProfile>(() => defaultTenant());

  const [bookings, setBookings] = React.useState<BookingRecord[]>([]);
  const [reconciliationEvents, setReconciliationEvents] = React.useState<ReconciliationEvent[]>([]);
  const [auditLogs, setAuditLogs] = React.useState<AuditLogEntry[]>([]);

  const [selectedBooking, setSelectedBooking] = React.useState<BookingRecord | null>(null);
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [progress, setProgress] = React.useState<BatchUploadProgress | null>(null);
  const [lastBatchFiles, setLastBatchFiles] = React.useState<FileProgressItem[]>([]);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [lastResultMessage, setLastResultMessage] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const [storageStatus, setStorageStatus] = React.useState<OnlineStorageStatus>({
    configured: false,
    mode: 'pending',
    hasServerAccess: false,
  });
  const [storageChecked, setStorageChecked] = React.useState(false);
  const [dismissStorageBanner, setDismissStorageBanner] = React.useState(false);

  const hydratedUidRef = React.useRef<string | null>(null);

  const showToast = React.useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2400);
  }, []);

  const getFreshAccessToken = React.useCallback(async (): Promise<string | null> => {
    if (!supabase) return session?.access_token ?? null;
    try {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? session?.access_token ?? null;
    } catch {
      return session?.access_token ?? null;
    }
  }, [session?.access_token]);

  const hydrateWorkspaceForSession = React.useCallback(
    async (nextSession: Session | null) => {
      if (!nextSession?.user || !nextSession.access_token) {
        hydratedUidRef.current = null;
        return;
      }
      if (hydratedUidRef.current === nextSession.user.id) {
        return;
      }
      hydratedUidRef.current = nextSession.user.id;
      try {
        const remote = await supabaseStore.loadWorkspace(nextSession.access_token);
        if (!remote) {
          hydratedUidRef.current = null;
          return;
        }
        setTenant(remote.tenant);
        setBookings(remote.bookings);
        setReconciliationEvents(remote.reconciliationEvents);
        setAuditLogs(remote.auditLogs);
      } catch (err) {
        hydratedUidRef.current = null;
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load saved agency records right now.'
        );
      }
    },
    []
  );

  React.useEffect(() => {
    let active = true;
    void (async () => {
      const status = await supabaseStore.getStatus();
      if (!active) return;
      setStorageStatus(status);
      setStorageChecked(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    const client = supabase;
    if (!client) {
      setSession(null);
      setUser(null);
      setAuthReady(true);
      return;
    }

    let active = true;
    void (async () => {
      try {
        const { data } = await client.auth.getSession();
        if (!active) return;
        const initialSession = data.session ?? null;
        setSession(initialSession);
        setUser(initialSession?.user ?? null);
        setAuthReady(true);
        if (initialSession) {
          await hydrateWorkspaceForSession(initialSession);
        }
      } catch {
        if (active) setAuthReady(true);
      }
    })();

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setSession(nextSession ?? null);
      setUser(nextSession?.user ?? null);
      setAuthReady(true);
      if (nextSession) {
        void hydrateWorkspaceForSession(nextSession);
      } else if (event === 'SIGNED_OUT') {
        hydratedUidRef.current = null;
        setTenant(defaultTenant());
        setBookings([]);
        setReconciliationEvents([]);
        setAuditLogs([]);
        setSelectedBooking(null);
        setLastBatchFiles([]);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [hydrateWorkspaceForSession]);

  const handleSignIn = async () => {
    setErrorMessage(null);
    if (!supabase) {
      setErrorMessage(
        'Online Google sign-in is not connected for this preview yet. You can continue auditing invoices and exporting accounting data right here.'
      );
      return;
    }
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      });
      if (error) {
        setErrorMessage(error.message || 'Unable to start Google sign-in.');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Google sign-in was cancelled.');
    }
  };

  const handleSignOut = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    hydratedUidRef.current = null;
    setSession(null);
    setUser(null);
    setTenant(defaultTenant());
    setBookings([]);
    setReconciliationEvents([]);
    setAuditLogs([]);
    setSelectedBooking(null);
    setLastBatchFiles([]);
    showToast('Signed out');
  };

  const buildActivityEntry = React.useCallback(
    (params: {
      action: AuditActionType;
      bookingId?: string;
      reference: string;
      summary: string;
      details: unknown;
    }): AuditLogEntry => {
      const uid = user?.id ?? tenant.ownerId;
      let serialized = '{}';
      try {
        serialized = JSON.stringify(params.details);
      } catch {
        serialized = '{}';
      }
      return {
        id: makeId('aud'),
        tenantId: tenant.id || uid,
        ownerId: uid,
        bookingId: params.bookingId,
        action: params.action,
        actor: user?.email || 'Desk Staff',
        reference: params.reference,
        summary: params.summary,
        payloadJson: serialized.slice(0, 3900),
        createdAt: new Date().toISOString(),
      };
    },
    [user, tenant.id, tenant.ownerId]
  );

  const commitPipelineResult = React.useCallback(
    async (
      result: IngestPipelineResult,
      existingBookingsSnapshot: BookingRecord[]
    ): Promise<{ booking: BookingRecord; events: ReconciliationEvent[]; logs: AuditLogEntry[] }> => {
      if (result.persistedOnline && result.committedRecord) {
        const mergedBooking: BookingRecord = {
          ...result.committedRecord.booking,
          portalDetails:
            result.committedRecord.booking.portalDetails ?? result.extracted.portalDetails,
          extraFields: result.committedRecord.booking.extraFields ?? result.extracted.extraFields,
          accounting_entries:
            result.committedRecord.booking.accounting_entries ?? result.accounting_entries,
          tax_breakdown: result.committedRecord.booking.tax_breakdown ?? result.tax_breakdown,
          total_validation:
            result.committedRecord.booking.total_validation ?? result.total_validation,
          notifications: result.committedRecord.booking.notifications ?? result.notifications,
          audit_status: result.committedRecord.booking.audit_status ?? result.audit_status,
        };
        return {
          booking: mergedBooking,
          events: result.committedRecord.events,
          logs: result.committedRecord.logs,
        };
      }

      const uid = user?.id ?? tenant.ownerId;
      const now = new Date().toISOString();
      const { extracted, gstSplit, duplicateHash, sourceFileName, extractionMode } = result;

      const check = checkTicketForIssues(
        {
          documentNumber: extracted.documentNumber,
          ticketNumber: extracted.ticketNumber,
          pnr: extracted.pnr,
          documentType: extracted.documentType,
          duplicateHash,
          gstVariance: gstSplit.gstVariance,
        },
        existingBookingsSnapshot
      );

      const bookingId = makeId('bk');
      const taxesNameSummary = extracted.taxes.map((t) => t.name).join(', ') || 'Taxes';
      const refundStatus =
        extracted.refundStatus ??
        (extracted.documentType === 'CREDIT_NOTE' || extracted.documentType === 'REFUND'
          ? 'PENDING'
          : 'NONE');

      const booking: BookingRecord = {
        id: bookingId,
        tenantId: tenant.id || uid,
        ownerId: uid,
        date: extracted.date,
        documentNumber: extracted.documentNumber,
        documentType: extracted.documentType,
        ticketNumber: extracted.ticketNumber,
        pnr: extracted.pnr,
        passengerName: extracted.passengerName,
        sector: extracted.sector,
        airline: extracted.airline,
        supplierName: extracted.supplierName,
        supplierGstin: extracted.supplierGstin,
        placeOfSupplyStateCode: extracted.placeOfSupplyStateCode,
        basicFare: gstSplit.basicFare,
        taxes: extracted.taxes,
        taxesNameSummary,
        taxesTotal: gstSplit.taxesTotal,
        discount: gstSplit.discount,
        commission: gstSplit.commission,
        taxableServiceFee: gstSplit.taxableServiceFee,
        gstRate: gstSplit.gstRate,
        gstAmount: gstSplit.gstAmount,
        cgst: gstSplit.cgst,
        sgst: gstSplit.sgst,
        igst: gstSplit.igst,
        extractedGstAmount: extracted.extractedGstAmount,
        finalBillAmount: gstSplit.finalBillAmount,
        supplyType: gstSplit.supplyType,
        refundStatus,
        duplicateHash,
        isDuplicate: check.isDuplicate,
        status: check.status,
        flags: check.findings.map((f) => f.type),
        sourceFileName,
        extractionMode,
        createdAt: now,
        portalDetails: extracted.portalDetails,
        extraFields: extracted.extraFields,
        currency: extracted.currency ?? tenant.currency ?? 'INR',
        passengerEmail: extracted.passengerEmail ?? null,
        accounting_entries: result.accounting_entries,
        tax_breakdown: result.tax_breakdown,
        total_validation: result.total_validation,
        notifications: result.notifications,
        audit_status: result.audit_status,
      };

      const events: ReconciliationEvent[] = check.findings.map((f) => ({
        id: makeId('rec'),
        tenantId: tenant.id || uid,
        ownerId: uid,
        bookingId,
        eventType: f.type,
        severity: f.severity,
        status: 'OPEN',
        documentNumber: booking.documentNumber,
        ticketNumber: booking.ticketNumber,
        pnr: booking.pnr,
        summary: f.summary,
        duplicateHash,
        resolutionNote: '',
        createdAt: now,
      }));

      const statusLabel =
        booking.status === 'VERIFIED' ? 'Verified' : getPlainStatusLabel(booking.status);
      const docTypeWord =
        booking.documentType === 'CREDIT_NOTE'
          ? 'credit note'
          : booking.documentType === 'REFUND'
            ? 'refund'
            : 'invoice';

      const logs: AuditLogEntry[] = [
        buildActivityEntry({
          action: 'AI_EXTRACTION',
          bookingId,
          reference: booking.documentNumber,
          summary: `Read ${booking.supplierName} ${docTypeWord} for PNR ${booking.pnr} (${sourceFileName}).`,
          details: extracted,
        }),
        buildActivityEntry({
          action: 'GST_SPLIT',
          bookingId,
          reference: booking.documentNumber,
          summary:
            gstSplit.supplyType === 'INTRA_STATE'
              ? `18% GST on service fee ${formatInr(gstSplit.taxableServiceFee)}: CGST ${formatInr(gstSplit.cgst)} + SGST ${formatInr(gstSplit.sgst)}.`
              : `18% GST on service fee ${formatInr(gstSplit.taxableServiceFee)}: IGST ${formatInr(gstSplit.igst)}.`,
          details: gstSplit,
        }),
        buildActivityEntry({
          action: check.isDuplicate ? 'DUPLICATE_FLAGGED' : 'SHA256_CHECK',
          bookingId,
          reference: booking.ticketNumber,
          summary: check.isDuplicate
            ? `Duplicate ticket blocked for ${booking.documentNumber} (Ticket ${booking.ticketNumber}). Kept out of totals.`
            : `Unique ticket reference verified for ${booking.documentNumber} (Ticket ${booking.ticketNumber}).`,
          details: { isDuplicate: check.isDuplicate, status: check.status },
        }),
        buildActivityEntry({
          action: 'LEDGER_INSERT',
          bookingId,
          reference: booking.documentNumber,
          summary: `Added entry as "${statusLabel}" with final bill ${formatInr(booking.finalBillAmount)}.`,
          details: { bookingId, finalBillAmount: booking.finalBillAmount, status: booking.status },
        }),
        ...events.map((ev) =>
          buildActivityEntry({
            action: 'RECON_CREATED',
            bookingId,
            reference: ev.documentNumber,
            summary: ev.summary,
            details: { eventType: ev.eventType, severity: ev.severity, pnr: ev.pnr },
          })
        ),
      ];

      return { booking, events, logs };
    },
    [user, tenant.id, tenant.ownerId, tenant.currency, buildActivityEntry]
  );

  const handleUploadFiles = async (files: File[], overrideServiceFee?: number) => {
    if (files.length === 0) return;
    setErrorMessage(null);
    setLastResultMessage(null);
    setIsProcessing(true);

    const queueItems: FileProgressItem[] = files.map((f, idx) => ({
      id: `f_${Date.now()}_${idx}`,
      fileName: f.name,
      route: getFileRoute(f.name),
      status: 'queued',
    }));
    const activeRoute = getBatchActiveRoute(queueItems);

    setProgress({
      completed: 0,
      total: files.length,
      activeRoute,
      label: `Processing 0 of ${files.length} invoice${files.length > 1 ? 's' : ''}…`,
      files: [...queueItems],
    });

    try {
      const workingBookings: BookingRecord[] = [...bookings];
      const addedBookings: BookingRecord[] = [];
      const addedEvents: ReconciliationEvent[] = [];
      const addedLogs: AuditLogEntry[] = [];
      const fileErrors: { fileName: string; error: string }[] = [];

      let processedFiles = 0;

      for (let start = 0; start < files.length; start += UPLOAD_CHUNK_SIZE) {
        const chunk = files.slice(start, start + UPLOAD_CHUNK_SIZE);
        for (let c = 0; c < chunk.length; c++) {
          queueItems[start + c].status = 'parsing';
        }
        setProgress({
          completed: processedFiles,
          total: files.length,
          activeRoute: getBatchActiveRoute(queueItems.slice(start, start + chunk.length)),
          label: `Auditing ${processedFiles + 1}–${Math.min(start + chunk.length, files.length)} of ${files.length} invoices…`,
          files: [...queueItems],
        });

        const encodedFiles = await Promise.all(
          chunk.map(async (f) => ({
            fileName: f.name,
            mimeType: f.type,
            fileBase64: await fileToBase64(f),
          }))
        );

        const accessToken = await getFreshAccessToken();
        const res = await fetch('/api/ingest', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify({
            mode: 'batch',
            files: encodedFiles,
            agencyStateCode: tenant.stateCode,
            overrideServiceFee,
            currency: tenant.currency ?? 'INR',
            taxRate: tenant.defaultTaxRate,
            agencyName: tenant.agencyName,
            agencyGstin: tenant.gstin,
            agencyPhone: tenant.phone,
            agencyEmail: tenant.email,
          }),
        });

        const data = (await res.json()) as {
          items?: IngestPipelineResult[];
          errors?: { fileName: string; error: string }[];
          error?: string;
        };

        if (!res.ok) {
          throw new Error(data.error || 'Could not process this batch of invoices.');
        }

        const errMap = new Map<string, string>();
        if (Array.isArray(data.errors) && data.errors.length > 0) {
          fileErrors.push(...data.errors);
          for (const e of data.errors) errMap.set(e.fileName, e.error);
        }

        const items = Array.isArray(data.items) ? data.items : [];
        const dupFileSet = new Set<string>();
        const okFileSet = new Set<string>();

        for (const item of items) {
          const committed = await commitPipelineResult(item, workingBookings);
          workingBookings.unshift(committed.booking);
          addedBookings.push(committed.booking);
          addedEvents.push(...committed.events);
          addedLogs.push(...committed.logs);
          if (committed.booking.isDuplicate) {
            dupFileSet.add(item.sourceFileName);
          } else {
            okFileSet.add(item.sourceFileName);
          }
        }

        for (let c = 0; c < chunk.length; c++) {
          const item = queueItems[start + c];
          if (errMap.has(item.fileName)) {
            item.status = 'blocked';
            item.note = errMap.get(item.fileName);
          } else if (dupFileSet.has(item.fileName) && !okFileSet.has(item.fileName)) {
            item.status = 'blocked';
            item.note = 'Duplicate ticket blocked';
          } else {
            item.status = 'checked';
            item.note =
              item.route === 'spreadsheet'
                ? 'Clean spreadsheet parsed locally'
                : 'Audited & ready for export';
          }
        }

        processedFiles += chunk.length;
        setProgress({
          completed: processedFiles,
          total: files.length,
          activeRoute,
          label: `Processed ${processedFiles} of ${files.length} invoice${files.length > 1 ? 's' : ''}`,
          files: [...queueItems],
        });
      }

      setLastBatchFiles([...queueItems]);

      if (addedBookings.length > 0) {
        setBookings((prev) => [...addedBookings.reverse(), ...prev]);
        if (addedEvents.length > 0) {
          setReconciliationEvents((prev) => [...addedEvents.reverse(), ...prev]);
        }
        setAuditLogs((prev) => [...addedLogs.reverse(), ...prev]);
      }

      if (fileErrors.length > 0) {
        const sampleErr = fileErrors[0];
        setErrorMessage(
          `Skipped ${fileErrors.length} file${fileErrors.length > 1 ? 's' : ''}: ${sampleErr.error}`
        );
      }

      if (addedBookings.length > 0) {
        const dupCount = addedBookings.filter((b) => b.isDuplicate).length;
        const refundCount = addedBookings.filter(
          (b) => b.status === 'UNMATCHED_REFUND' || b.refundStatus === 'PENDING'
        ).length;
        setLastResultMessage(
          `Batch audit complete: ${addedBookings.length} ticket${addedBookings.length > 1 ? 's' : ''} checked · ${dupCount} duplicate blocked · ${refundCount} refund pending · 18% GST verified.`
        );
        showToast(`${addedBookings.length} ticket${addedBookings.length > 1 ? 's' : ''} audited`);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to upload invoices right now.');
    } finally {
      setIsProcessing(false);
      setProgress(null);
    }
  };

  const handleLoadSamples = async () => {
    setErrorMessage(null);
    setLastResultMessage(null);
    setIsProcessing(true);

    const total = SAMPLE_BATCH_10_TICKETS.length;
    const queueItems: FileProgressItem[] = SAMPLE_BATCH_10_TICKETS.map((s, idx) => ({
      id: `smp_${Date.now()}_${idx}`,
      fileName: s.fileName,
      route: getFileRoute(s.fileName),
      status: 'queued',
    }));

    setProgress({
      completed: 0,
      total,
      activeRoute: 'mixed',
      label: `Auditing 0 of ${total} sample tickets…`,
      files: [...queueItems],
    });

    try {
      const workingBookings: BookingRecord[] = [...bookings];
      const addedBookings: BookingRecord[] = [];
      const addedEvents: ReconciliationEvent[] = [];
      const addedLogs: AuditLogEntry[] = [];

      const accessToken = await getFreshAccessToken();

      for (let i = 0; i < total; i++) {
        const sample = SAMPLE_BATCH_10_TICKETS[i];
        queueItems[i].status = 'parsing';
        setProgress({
          completed: i,
          total,
          activeRoute: queueItems[i].route,
          label: `Auditing ${sample.fileName} (${i + 1} / ${total})…`,
          files: [...queueItems],
        });

        const res = await fetch('/api/ingest', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify({
            mode: 'structured',
            fileName: sample.fileName,
            extracted: sample.extracted,
            agencyStateCode: tenant.stateCode,
            currency: tenant.currency ?? 'INR',
            taxRate: tenant.defaultTaxRate,
            agencyName: tenant.agencyName,
            agencyGstin: tenant.gstin,
            agencyPhone: tenant.phone,
            agencyEmail: tenant.email,
          }),
        });
        const data = (await res.json()) as IngestPipelineResult & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `Could not load sample ticket ${sample.fileName}.`);
        }

        const committed = await commitPipelineResult(data, workingBookings);
        workingBookings.unshift(committed.booking);
        addedBookings.push(committed.booking);
        addedEvents.push(...committed.events);
        addedLogs.push(...committed.logs);

        if (committed.booking.isDuplicate) {
          queueItems[i].status = 'blocked';
          queueItems[i].note = 'Duplicate ticket blocked';
        } else {
          queueItems[i].status = 'checked';
          queueItems[i].note =
            committed.booking.status === 'UNMATCHED_REFUND'
              ? 'Refund pending match'
              : committed.booking.status === 'GST_MISMATCH'
                ? 'GST variance flagged'
                : queueItems[i].route === 'spreadsheet'
                  ? 'Clean spreadsheet parsed locally'
                  : 'Checked & ready for export';
        }
      }

      setProgress({
        completed: total,
        total,
        activeRoute: 'mixed',
        label: `Completed ${total} / ${total} sample tickets`,
        files: [...queueItems],
      });
      setLastBatchFiles([...queueItems]);

      setBookings((prev) => [...addedBookings.reverse(), ...prev]);
      setReconciliationEvents((prev) => [...addedEvents.reverse(), ...prev]);
      setAuditLogs((prev) => [...addedLogs.reverse(), ...prev]);

      const dupCount = addedBookings.filter((b) => b.isDuplicate).length;
      const refundCount = addedBookings.filter(
        (b) => b.status === 'UNMATCHED_REFUND' || b.refundStatus === 'PENDING'
      ).length;
      const gstFlagCount = addedBookings.filter((b) => b.status === 'GST_MISMATCH').length;
      setLastResultMessage(
        `Sample batch audited: ${addedBookings.length} tickets processed · ${dupCount} Duplicate Ticket blocked · ${refundCount} Refund Pending · ${gstFlagCount} Check GST · Ready for Accounting Export.`
      );
      showToast(`${addedBookings.length} sample tickets audited`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not load sample batch.');
    } finally {
      setIsProcessing(false);
      setProgress(null);
    }
  };

  const handleResolveEvent = async (
    event: ReconciliationEvent,
    status: 'RESOLVED' | 'IGNORED',
    note: string
  ) => {
    const resolvedAt = new Date().toISOString();
    const statusWord = status === 'RESOLVED' ? 'cleared' : 'ignored';
    const auditLog = buildActivityEntry({
      action: 'RECON_RESOLVED',
      bookingId: event.bookingId,
      reference: event.documentNumber,
      summary: `Marked review item on ${event.documentNumber} as ${statusWord}. Note: ${note}`,
      details: { eventId: event.id, previousStatus: event.status, nextStatus: status, note },
    });

    const accessToken = await getFreshAccessToken();
    if (accessToken && storageStatus.configured) {
      await supabaseStore.resolveEvent(
        { eventId: event.id, status, resolutionNote: note, auditLog },
        accessToken
      );
    }

    setReconciliationEvents((prev) =>
      prev.map((ev) =>
        ev.id === event.id ? { ...ev, status, resolutionNote: note, resolvedAt } : ev
      )
    );
    setAuditLogs((prev) => [auditLog, ...prev]);
    showToast(`Item ${statusWord}`);
  };

  const handleCopyMessage = async (booking: BookingRecord) => {
    const message = buildPassengerMessage(booking, tenant);
    try {
      await navigator.clipboard.writeText(message);
    } catch {
      // Clipboard may be unavailable in restricted frames
    }
    const auditLog = buildActivityEntry({
      action: 'WHATSAPP_COPY',
      bookingId: booking.id,
      reference: booking.documentNumber,
      summary: `Copied passenger WhatsApp message for ${booking.documentNumber} (${formatInr(booking.finalBillAmount)}).`,
      details: { documentNumber: booking.documentNumber, pnr: booking.pnr },
    });

    const accessToken = await getFreshAccessToken();
    if (accessToken && storageStatus.configured) {
      void supabaseStore.appendAuditLog(auditLog, accessToken);
    }
    setAuditLogs((prev) => [auditLog, ...prev]);
    showToast('Copied for passenger!');
  };

  const handleExportCsv = () => {
    if (bookings.length === 0) return;
    const csv = buildFinbookCsv(bookings);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const fileName = `yatrabooks_finbook_${new Date().toISOString().slice(0, 10)}.csv`;
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    const auditLog = buildActivityEntry({
      action: 'CSV_EXPORT',
      reference: fileName,
      summary: `Downloaded accounting CSV export with ${bookings.length} audited ticket rows.`,
      details: { count: bookings.length, fileName },
    });

    if (session?.access_token && storageStatus.configured) {
      void supabaseStore.appendAuditLog(auditLog, session.access_token);
    }
    setAuditLogs((prev) => [auditLog, ...prev]);
    showToast(`Downloaded ${fileName}`);
  };

  const handleExportJournalCsv = () => {
    if (bookings.length === 0) return;
    const csv = buildFinbookJournalCsv(bookings, (b) => {
      if (b.accounting_entries) return b.accounting_entries;
      const tb =
        b.tax_breakdown ??
        calculateFlexibleTaxBreakdown({
          basicFare: b.basicFare,
          taxesTotal: b.taxesTotal,
          discount: b.discount,
          commission: b.commission,
          serviceFee: b.taxableServiceFee,
          agencyStateCode: tenant.stateCode,
          placeOfSupplyStateCode: b.placeOfSupplyStateCode,
          extractedTaxAmount: b.extractedGstAmount,
          documentType: b.documentType,
          currency: b.currency ?? tenant.currency ?? 'INR',
          taxRate: b.gstRate || tenant.defaultTaxRate || 18,
        });
      return buildDoubleEntryJournal({
        reference: b.documentNumber,
        postingDate: b.date,
        supplierName: b.supplierName,
        passengerName: b.passengerName,
        documentType: b.documentType,
        taxBreakdown: tb,
        supplierAmendmentFee: b.portalDetails?.supplierAmendmentFee,
        resellerAmendmentFee: b.portalDetails?.resellerAmendmentFee,
      });
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const fileName = `yatrabooks_finbook_journal_drcr_${new Date().toISOString().slice(0, 10)}.csv`;
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    const auditLog = buildActivityEntry({
      action: 'CSV_EXPORT',
      reference: fileName,
      summary: `Downloaded balanced double-entry Journal CSV (Dr/Cr) for ${bookings.length} tickets.`,
      details: { count: bookings.length, fileName, format: 'JOURNAL_DR_CR' },
    });

    if (session?.access_token && storageStatus.configured) {
      void supabaseStore.appendAuditLog(auditLog, session.access_token);
    }
    setAuditLogs((prev) => [auditLog, ...prev]);
    showToast(`Downloaded ${fileName}`);
  };

  const [filteredBookings, setFilteredBookings] = React.useState<BookingRecord[] | null>(null);
  const [isExporting, setIsExporting] = React.useState(false);

  React.useEffect(() => {
    if (activeTab === 'reports') {
      setFilteredBookings(null);
    }
  }, [activeTab]);

  const exportSourceBookings = React.useMemo(() => {
    const base = filteredBookings ?? bookings;
    return base.filter((b) => !b.isDuplicate);
  }, [filteredBookings, bookings]);

  const handleExportPlatform = (
    platform: TargetPlatform,
    format: ExportFormat,
    sourceOverride?: BookingRecord[]
  ) => {
    const targetList = (sourceOverride ?? exportSourceBookings).filter((b) => !b.isDuplicate);
    if (targetList.length === 0) {
      showToast('No verified tickets available to export for the current filter.');
      return;
    }

    setIsExporting(true);
    window.setTimeout(() => {
      try {
        const exported = exportBookingsForPlatform(targetList, {
          platform,
          format,
          includeDuplicates: false,
          resolveJournal: (b) => {
            if (b.accounting_entries) return b.accounting_entries;
            const tb =
              b.tax_breakdown ??
              calculateFlexibleTaxBreakdown({
                basicFare: b.basicFare,
                taxesTotal: b.taxesTotal,
                discount: b.discount,
                commission: b.commission,
                serviceFee: b.taxableServiceFee,
                agencyStateCode: tenant.stateCode,
                placeOfSupplyStateCode: b.placeOfSupplyStateCode,
                extractedTaxAmount: b.extractedGstAmount,
                documentType: b.documentType,
                currency: b.currency ?? tenant.currency ?? 'INR',
                taxRate: b.gstRate || tenant.defaultTaxRate || 18,
              });
            return buildDoubleEntryJournal({
              reference: b.documentNumber,
              postingDate: b.issueDate || b.date,
              supplierName: b.supplierName,
              passengerName: b.customerName || b.passengerName,
              documentType: b.documentType,
              taxBreakdown: tb,
              supplierAmendmentFee: b.portalDetails?.supplierAmendmentFee,
              resellerAmendmentFee: b.portalDetails?.resellerAmendmentFee,
            });
          },
        });

        const blob = new Blob([exported.content], { type: exported.mimeType });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = exported.fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);

        const platformLabel = TARGET_PLATFORM_LABELS[platform];
        const ticketWord = exported.recordCount === 1 ? 'ticket' : 'tickets';
        const auditLog = buildActivityEntry({
          action: 'CSV_EXPORT',
          reference: exported.fileName,
          summary: `Exported ${exported.recordCount} verified ${ticketWord} for ${platformLabel} (${format.toUpperCase()}).`,
          details: {
            count: exported.recordCount,
            platform,
            format,
            fileName: exported.fileName,
          },
        });

        if (session?.access_token && storageStatus.configured) {
          void supabaseStore.appendAuditLog(auditLog, session.access_token);
        }
        setAuditLogs((prev) => [auditLog, ...prev]);
        showToast(
          `Downloaded ${exported.recordCount} verified ${ticketWord} for ${platformLabel} (${format.toUpperCase()}).`
        );
      } catch {
        showToast('Could not create the export file. Please try again.');
      } finally {
        setIsExporting(false);
      }
    }, 180);
  };

  const handleSaveTenant = async (
    updates: Omit<TenantProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => {
    const now = new Date().toISOString();
    const auditLog = buildActivityEntry({
      action: 'TENANT_UPDATED',
      reference: updates.gstin || updates.stateCode,
      summary: `Updated agency details for ${updates.agencyName} (state ${updates.stateCode}).`,
      details: updates,
    });

    const accessToken = await getFreshAccessToken();
    if (accessToken && storageStatus.configured) {
      const savedTenant = await supabaseStore.saveTenant(updates, accessToken);
      if (savedTenant) {
        setTenant(savedTenant);
      } else {
        setTenant((prev) => ({ ...prev, ...updates, updatedAt: now }));
      }
      await supabaseStore.appendAuditLog(auditLog, accessToken);
    } else {
      setTenant((prev) => ({ ...prev, ...updates, updatedAt: now }));
    }

    setAuditLogs((prev) => [auditLog, ...prev]);
    showToast('Agency details saved');
  };

  const openReviewCount = reconciliationEvents.filter((e) => e.status === 'OPEN').length;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        bookingCount={bookings.length}
        exportableCount={exportSourceBookings.length}
        openReviewCount={openReviewCount}
        hasBookings={exportSourceBookings.length > 0}
        isExporting={isExporting}
        agencyName={tenant.agencyName}
        agencyStateCode={tenant.stateCode}
        user={user}
        authReady={authReady}
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
        onOpenSettings={() => {
          setActiveTab('reports');
          setReportsSubTab('settings');
        }}
        onExportPlatform={handleExportPlatform}
      />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {authReady && storageChecked && !user && !dismissStorageBanner && (
          <div
            role="status"
            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 px-4 py-3 rounded-xl bg-white border border-slate-200 text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-[13px]">
              <span
                className={`w-2 h-2 rounded-full mt-1.5 sm:mt-0 shrink-0 ${
                  storageStatus.configured ? 'bg-emerald-500' : 'bg-amber-400'
                }`}
                aria-hidden="true"
              />
              {storageStatus.configured ? (
                <p className="leading-snug">
                  <strong className="font-semibold text-slate-900">Sign in to save your ledger.</strong>{' '}
                  Sign in with Google to automatically keep uploaded invoices, review alerts, and reconciliation history saved across sessions.
                </p>
              ) : (
                <p className="leading-snug">
                  <strong className="font-semibold text-slate-900">Working in browser session.</strong>{' '}
                  You can audit invoices, test sample tickets, and export to any accounting platform right away. Connect online sign-in to keep records saved across refreshes.
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
              {storageStatus.configured && (
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  className="text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  Sign in with Google
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissStorageBanner(true)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
              <div>
                <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                  Invoice Auditing &amp; Reconciliation
                </h1>
                <p className="text-sm text-slate-500 mt-0.5">
                  Automated GST verification, duplicate ticket protection, and multi-platform accounting export
                </p>
              </div>
            </div>

            <KpiStrip bookings={bookings} />

            <BulkUploader
              agencyStateCode={tenant.stateCode}
              defaultServiceFee={tenant.defaultServiceFee}
              isProcessing={isProcessing}
              progress={progress}
              lastBatchFiles={lastBatchFiles}
              errorMessage={errorMessage}
              lastResultMessage={lastResultMessage}
              onDismissMessage={() => {
                setErrorMessage(null);
                setLastResultMessage(null);
              }}
              onUploadFiles={handleUploadFiles}
              onLoadSamples={handleLoadSamples}
            />

            <ReconciliationTable
              bookings={bookings}
              tenant={tenant}
              auditLogs={auditLogs}
              onSelectBooking={setSelectedBooking}
              onCopyMessage={(b) => void handleCopyMessage(b)}
              onExportCsv={handleExportCsv}
              onExportPlatform={handleExportPlatform}
              onExportJournalCsv={handleExportJournalCsv}
              onFilteredBookingsChange={setFilteredBookings}
              onLoadSamples={handleLoadSamples}
              isProcessing={isProcessing}
            />
          </>
        )}

        {activeTab === 'ledger' && (
          <>
            <div>
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Reconciliation Ledger
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Full-width audited booking register, platform-agnostic processing logs, passenger billing, and multi-platform export
              </p>
            </div>

            <KpiStrip bookings={bookings} />

            <ReconciliationTable
              bookings={bookings}
              tenant={tenant}
              auditLogs={auditLogs}
              onSelectBooking={setSelectedBooking}
              onCopyMessage={(b) => void handleCopyMessage(b)}
              onExportCsv={handleExportCsv}
              onExportPlatform={handleExportPlatform}
              onExportJournalCsv={handleExportJournalCsv}
              onFilteredBookingsChange={setFilteredBookings}
              onLoadSamples={handleLoadSamples}
              isProcessing={isProcessing}
            />

            <AuditTrailView logs={auditLogs} />
          </>
        )}

        {activeTab === 'reports' && (
          <>
            <div>
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Reports &amp; Compliance
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                GST output summary, supplier breakdowns, flagged review items, audit history, and agency rules
              </p>
            </div>

            <ReportsView
              subTab={reportsSubTab}
              onSelectSubTab={setReportsSubTab}
              bookings={bookings}
              reconciliationEvents={reconciliationEvents}
              auditLogs={auditLogs}
              tenant={tenant}
              user={user}
              onResolveEvent={handleResolveEvent}
              onInspectBooking={setSelectedBooking}
              onSaveTenant={handleSaveTenant}
              onSignIn={() => void handleSignIn()}
              onExportCsv={handleExportCsv}
              onExportPlatform={handleExportPlatform}
              onExportJournalCsv={handleExportJournalCsv}
            />
          </>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500">
          <span>
            YatraBooks · Unified Travel Accounting &amp; Reconciliation
          </span>
          <span className="font-mono">Basic Airfare 0% Exempt · Service Fee Tax Verified · Balanced Double-Entry</span>
        </div>
      </footer>

      <BookingDetailDrawer
        booking={selectedBooking}
        tenant={tenant}
        auditLogs={auditLogs}
        onClose={() => setSelectedBooking(null)}
        onCopyWhatsApp={(b) => void handleCopyMessage(b)}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg bg-[#0F172A] text-white text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
