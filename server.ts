import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeAndExtractFile } from './src/lib/ingestion/fileRouter.ts';
import {
  detectTargetPlatform,
  sanitizeExtractedInvoice,
  TARGET_PLATFORMS,
} from './src/lib/ingestion/geminiParser.ts';
import { buildTicketDuplicateKey } from './src/lib/calculations/duplicateGuard.ts';
import { calculateGstBreakdown } from './src/lib/calculations/gstCalculator.ts';
import {
  exportBookingsForPlatform,
  normalizeCurrency,
  runAccountingEngine,
  UnbalancedLedgerError,
} from './src/lib/accountingEngine.ts';
import { verifySupabaseBearerToken } from './src/lib/supabaseTokenVerify.ts';
import {
  appendAuditLogToSupabase,
  buildIdempotencyKeys,
  buildSupabaseReadyJson,
  commitAuditedBookingToSupabase,
  ensureUserTenantWorkspace,
  fetchExistingBookingsForUser,
  getSupabaseServerStatus,
  getSupabaseUserClient,
  loadWorkspaceFromSupabase,
  resolveReconciliationInSupabase,
  saveTenantToSupabase,
} from './src/lib/supabaseServer.ts';
import type {
  AuditLogEntry,
  BookingRecord,
  CurrencyCode,
  ExtractedInvoiceData,
  IngestPipelineResult,
  ReconciliationEvent,
  TargetPlatform,
  TenantProfile,
} from './src/types/domain.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_EXTENSIONS = new Set([
  'pdf',
  'csv',
  'xlsx',
  'xls',
  'xml',
  'json',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'eml',
  'txt',
]);
const MAX_BASE64_BYTES = 14_000_000; // ~10 MB raw file
const BATCH_CONCURRENCY = 4;

interface IncomingFileInput {
  fileName: string;
  mimeType: string;
  fileBase64: string;
}

function getExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function toPipelineResult(
  extracted: ExtractedInvoiceData,
  agencyStateCode: string,
  sourceFileName: string,
  extractionMode: IngestPipelineResult['extractionMode'],
  options?: {
    currency?: CurrencyCode;
    taxRate?: number;
    agencyName?: string;
    agencyPhone?: string;
    agencyEmail?: string;
    targetPlatform?: TargetPlatform;
  }
): IngestPipelineResult {
  const resolvedCurrency = normalizeCurrency(extracted.currency ?? options?.currency ?? 'INR');
  const resolvedTarget = extracted.targetPlatform ?? options?.targetPlatform;
  const enrichedExtracted: ExtractedInvoiceData = {
    ...extracted,
    currency: resolvedCurrency,
    ...(resolvedTarget ? { targetPlatform: resolvedTarget } : {}),
  };

  const engine = runAccountingEngine({
    extracted: enrichedExtracted,
    agencyStateCode,
    agencyName: options?.agencyName,
    agencyPhone: options?.agencyPhone,
    agencyEmail: options?.agencyEmail,
    currency: resolvedCurrency,
    taxRate: options?.taxRate,
  });

  const legacySplit = calculateGstBreakdown({
    basicFare: extracted.basicFare,
    taxesTotal: extracted.taxesTotal,
    discount: extracted.discount,
    commission: extracted.commission,
    serviceFee: extracted.serviceFee,
    agencyStateCode,
    placeOfSupplyStateCode: extracted.placeOfSupplyStateCode,
    extractedGstAmount: extracted.extractedGstAmount,
    documentType: extracted.documentType,
  });

  const gstSplit = {
    ...legacySplit,
    supplyType: engine.tax_breakdown.supplyType,
    basicFare: engine.tax_breakdown.basicFare,
    taxesTotal: engine.tax_breakdown.taxesTotal,
    discount: engine.tax_breakdown.discount,
    commission: engine.tax_breakdown.commission,
    taxableServiceFee: engine.tax_breakdown.taxableServiceFee,
    gstRate: engine.tax_breakdown.taxRate,
    cgst: engine.tax_breakdown.cgst,
    sgst: engine.tax_breakdown.sgst,
    igst: engine.tax_breakdown.igst,
    gstAmount: engine.tax_breakdown.taxAmount,
    finalBillAmount: engine.tax_breakdown.finalBillAmount,
    gstVariance: engine.tax_breakdown.taxVariance,
  };

  const duplicateHash = buildTicketDuplicateKey(
    extracted.documentNumber,
    extracted.ticketNumber || extracted.pnr
  );
  const idempotency_keys = buildIdempotencyKeys(
    extracted.documentNumber,
    extracted.ticketNumber,
    extracted.pnr,
    duplicateHash
  );

  const baseResult: IngestPipelineResult = {
    extracted: enrichedExtracted,
    gstSplit,
    duplicateHash,
    idempotency_keys,
    supported_export_platforms: [...TARGET_PLATFORMS],
    sourceFileName,
    extractionMode,
    accounting_entries: engine.accounting_entries,
    tax_breakdown: engine.tax_breakdown,
    total_validation: engine.total_validation,
    validation_report: engine.validation_report,
    notifications: engine.notifications,
    audit_status: engine.audit_status,
  };

  return {
    ...baseResult,
    supabase_ready: buildSupabaseReadyJson(baseResult, {
      tenantSummary: {
        agencyName: options?.agencyName,
        stateCode: agencyStateCode,
        currency: resolvedCurrency,
      },
    }),
  };
}

function getClientIp(req: Request): string | null {
  const forwarded = req.headers['x-forwarded-for'];
  return typeof forwarded === 'string'
    ? forwarded.split(',')[0].trim().slice(0, 64)
    : req.socket.remoteAddress ?? null;
}

async function persistPipelineItemsIfSignedIn(
  req: Request,
  items: IngestPipelineResult[],
  body: Record<string, unknown>
): Promise<IngestPipelineResult[]> {
  if (items.length === 0 || !getSupabaseServerStatus().configured) {
    return items;
  }

  const verified = await verifySupabaseBearerToken(req.headers.authorization);
  if (!verified) {
    return items;
  }

  const userClient = getSupabaseUserClient(verified.accessToken);
  if (!userClient) {
    return items;
  }

  const tenant = await ensureUserTenantWorkspace(userClient, {
    uid: verified.uid,
    email: verified.email,
    defaults: {
      agencyName: body.agencyName ? String(body.agencyName) : undefined,
      gstin: body.agencyGstin ? String(body.agencyGstin) : undefined,
      stateCode: body.agencyStateCode ? String(body.agencyStateCode) : '27',
      defaultServiceFee:
        body.overrideServiceFee !== undefined &&
        body.overrideServiceFee !== null &&
        body.overrideServiceFee !== ''
          ? Number(body.overrideServiceFee)
          : 500,
      defaultTaxRate:
        body.taxRate !== undefined && body.taxRate !== null && body.taxRate !== ''
          ? Number(body.taxRate)
          : 18,
      currency: normalizeCurrency(body.currency ?? 'INR'),
      phone: body.agencyPhone ? String(body.agencyPhone) : undefined,
      email: body.agencyEmail ? String(body.agencyEmail) : (verified.email ?? undefined),
    },
  });

  const existingBookings = await fetchExistingBookingsForUser(userClient, tenant.id);
  const workingExisting = [...existingBookings];
  const ipAddress = getClientIp(req);

  const persistedItems: IngestPipelineResult[] = [];
  for (const item of items) {
    const committed = await commitAuditedBookingToSupabase({
      client: userClient,
      uid: verified.uid,
      tenant,
      actorEmail: verified.email,
      pipeline: item,
      existingBookings: workingExisting,
      ipAddress,
    });

    workingExisting.push({
      documentNumber: committed.booking.documentNumber,
      ticketNumber: committed.booking.ticketNumber,
      pnr: committed.booking.pnr,
      documentType: committed.booking.documentType,
      duplicateHash: committed.booking.duplicateHash,
    });

    persistedItems.push({
      ...item,
      supabase_ready: buildSupabaseReadyJson(item, {
        ownerId: verified.uid,
        tenantId: tenant.id,
        tenantSummary: {
          agencyName: tenant.agencyName,
          gstin: tenant.gstin,
          stateCode: tenant.stateCode,
          defaultServiceFee: tenant.defaultServiceFee,
          currency: tenant.currency,
        },
      }),
      persistedOnline: true,
      committedRecord: committed,
    });
  }

  return persistedItems;
}

/**
 * Simple concurrency pool so 100+ uploaded invoices process cleanly without overwhelming the server.
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current], current);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  async function requireVerifiedSupabaseRequest(req: Request, res: Response) {
    if (!getSupabaseServerStatus().configured) {
      res.status(503).json({ error: 'Online workspace storage is not connected yet.' });
      return null;
    }
    const verified = await verifySupabaseBearerToken(req.headers.authorization);
    if (!verified) {
      res.status(401).json({ error: 'Please sign in with Google to access saved records.' });
      return null;
    }
    const client = getSupabaseUserClient(verified.accessToken);
    if (!client) {
      res.status(503).json({ error: 'Online workspace storage is not connected yet.' });
      return null;
    }
    return {
      uid: verified.uid,
      email: verified.email,
      actorId: verified.email ?? verified.uid,
      ipAddress: getClientIp(req),
      client,
    };
  }

  app.get('/api/supabase/status', (_req: Request, res: Response) => {
    res.json(getSupabaseServerStatus());
  });

  app.get('/api/supabase/workspace', async (req: Request, res: Response) => {
    const ctx = await requireVerifiedSupabaseRequest(req, res);
    if (!ctx) return;
    try {
      const data = await loadWorkspaceFromSupabase(ctx.client, {
        uid: ctx.uid,
        email: ctx.email,
      });
      res.status(200).json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load saved records.';
      res.status(500).json({ error: message });
    }
  });

  app.put('/api/supabase/tenant', async (req: Request, res: Response) => {
    const ctx = await requireVerifiedSupabaseRequest(req, res);
    if (!ctx) return;
    try {
      const body = (req.body ?? {}) as {
        updates?: Omit<TenantProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
      };
      if (!body.updates || typeof body.updates !== 'object') {
        res.status(400).json({ error: 'Agency details are missing.' });
        return;
      }
      const tenant = await saveTenantToSupabase(ctx.client, {
        uid: ctx.uid,
        email: ctx.email,
        updates: body.updates,
      });
      res.status(200).json({ tenant });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save agency details.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/supabase/reconciliation/:id/resolve', async (req: Request, res: Response) => {
    const ctx = await requireVerifiedSupabaseRequest(req, res);
    if (!ctx) return;
    try {
      const eventId = String(req.params.id ?? '').trim();
      const body = (req.body ?? {}) as {
        status?: 'RESOLVED' | 'IGNORED';
        resolutionNote?: string;
        auditLog?: AuditLogEntry;
      };
      if (!eventId || !body.auditLog) {
        res.status(400).json({ error: 'Review item details are missing.' });
        return;
      }
      await resolveReconciliationInSupabase(ctx.client, {
        uid: ctx.uid,
        eventId,
        status: body.status === 'IGNORED' ? 'IGNORED' : 'RESOLVED',
        resolutionNote: String(body.resolutionNote ?? '').slice(0, 400),
        actorId: ctx.actorId,
        auditLog: body.auditLog,
        ipAddress: ctx.ipAddress,
      });
      res.status(200).json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to update review item.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/supabase/audit', async (req: Request, res: Response) => {
    const ctx = await requireVerifiedSupabaseRequest(req, res);
    if (!ctx) return;
    try {
      const body = (req.body ?? {}) as { log?: AuditLogEntry };
      if (!body.log || typeof body.log !== 'object') {
        res.status(400).json({ error: 'Activity entry is missing.' });
        return;
      }
      await appendAuditLogToSupabase(ctx.client, {
        uid: ctx.uid,
        actorId: ctx.actorId,
        log: body.log,
        ipAddress: ctx.ipAddress,
      });
      res.status(200).json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to record activity right now.' });
    }
  });

  app.post('/api/ingest', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const agencyStateRaw = String(body.agencyStateCode ?? '27').trim();
      const agencyStateCode = /^[0-9]{1,2}$/.test(agencyStateRaw)
        ? agencyStateRaw.padStart(2, '0')
        : '27';
      const overrideServiceFee =
        body.overrideServiceFee !== undefined &&
        body.overrideServiceFee !== null &&
        body.overrideServiceFee !== ''
          ? Number(body.overrideServiceFee)
          : undefined;
      const currency = normalizeCurrency(body.currency ?? 'INR');
      const taxRate =
        body.taxRate !== undefined && body.taxRate !== null && body.taxRate !== ''
          ? Number(body.taxRate)
          : undefined;
      const agencyOptions = {
        currency,
        taxRate: Number.isFinite(taxRate) && (taxRate as number) >= 0 ? taxRate : undefined,
        agencyName: body.agencyName ? String(body.agencyName).slice(0, 120) : undefined,
        agencyPhone: body.agencyPhone ? String(body.agencyPhone).slice(0, 32) : undefined,
        agencyEmail: body.agencyEmail ? String(body.agencyEmail).slice(0, 160) : undefined,
        targetPlatform: detectTargetPlatform(body.targetPlatform),
      };

      // Mode 1: Batch of uploaded files (PDF, CSV, Excel, PNG, JPG, EML, TXT)
      if (body.mode === 'batch' && Array.isArray(body.files)) {
        const files = body.files.slice(0, 150) as IncomingFileInput[];
        const batchResults = await mapWithConcurrency(files, BATCH_CONCURRENCY, async (file) => {
          const safeName = String(file?.fileName ?? 'invoice').trim().slice(0, 180);
          const ext = getExtension(safeName);
          const fileBase64 = String(file?.fileBase64 ?? '').trim();

          if (!ALLOWED_EXTENSIONS.has(ext)) {
            return {
              fileName: safeName,
              ok: false as const,
              error: `Unsupported file type for "${safeName}". Upload PDF, CSV, Excel, PNG, JPG, or email (.eml/.txt).`,
            };
          }
          if (!fileBase64 || fileBase64.length > MAX_BASE64_BYTES) {
            return {
              fileName: safeName,
              ok: false as const,
              error: `"${safeName}" is empty or exceeds the 10 MB limit.`,
            };
          }

          try {
            const routed = await routeAndExtractFile({
              fileName: safeName,
              mimeType: String(file?.mimeType ?? ''),
              fileBase64,
              agencyStateCode,
              overrideServiceFee,
            });

            const valid = routed.records;
            if (valid.length === 0) {
              return {
                fileName: safeName,
                ok: false as const,
                error: `No booking rows found in "${safeName}".`,
              };
            }

            return {
              fileName: safeName,
              ok: true as const,
              items: valid.map((rec) =>
                toPipelineResult(rec, agencyStateCode, safeName, routed.extractionMode, agencyOptions)
              ),
            };
          } catch (err) {
            return {
              fileName: safeName,
              ok: false as const,
              error: err instanceof Error ? err.message : `Could not read "${safeName}".`,
            };
          }
        });

        const items = batchResults.flatMap((r) => (r.ok ? r.items : []));
        const errors = batchResults
          .filter((r) => !r.ok)
          .map((r) => ({ fileName: r.fileName, error: r.error }));

        const persistedItems = await persistPipelineItemsIfSignedIn(req, items, body);
        res.status(200).json({ items: persistedItems, errors });
        return;
      }

      // Mode 2: Structured sample demo ticket
      if (body.mode === 'structured') {
        const rawExtracted = body.extracted;
        if (!rawExtracted || typeof rawExtracted !== 'object') {
          res.status(400).json({ error: 'Ticket details are missing.' });
          return;
        }
        const sourceFileName = String(body.fileName ?? 'sample_ticket').trim().slice(0, 180);
        const extracted = sanitizeExtractedInvoice(
          rawExtracted as Record<string, unknown>,
          agencyStateCode,
          overrideServiceFee
        );
        if (!extracted.documentNumber || !extracted.ticketNumber) {
          res.status(422).json({ error: 'Document Number and Ticket Number are required.' });
          return;
        }
        const pipelineItem = toPipelineResult(
          extracted,
          agencyStateCode,
          sourceFileName,
          'SAMPLE_DEMO',
          agencyOptions
        );
        const [savedItem] = await persistPipelineItemsIfSignedIn(req, [pipelineItem], body);
        res.status(200).json(savedItem);
        return;
      }

      // Mode 3: Single uploaded file routed through smart fileRouter
      const sourceFileName = String(body.fileName ?? 'invoice').trim().slice(0, 180);
      const ext = getExtension(sourceFileName);
      const fileBase64 = String(body.fileBase64 ?? '').trim();

      if (!ALLOWED_EXTENSIONS.has(ext)) {
        res.status(400).json({
          error: 'Unsupported file format. Please upload PDF, CSV, Excel (.xlsx/.xls), PNG, JPG, or email (.eml/.txt).',
        });
        return;
      }
      if (!fileBase64 || fileBase64.length > MAX_BASE64_BYTES) {
        res.status(400).json({ error: 'Please upload a valid file under 10 MB.' });
        return;
      }

      const routed = await routeAndExtractFile({
        fileName: sourceFileName,
        mimeType: String(body.mimeType ?? ''),
        fileBase64,
        agencyStateCode,
        overrideServiceFee,
      });

      const valid = routed.records;
      if (valid.length === 0) {
        res.status(422).json({
          error: `No booking rows found in "${sourceFileName}".`,
        });
        return;
      }

      const pipelineItems = valid.map((rec) =>
        toPipelineResult(rec, agencyStateCode, sourceFileName, routed.extractionMode, agencyOptions)
      );
      const persistedItems = await persistPipelineItemsIfSignedIn(req, pipelineItems, body);
      res.status(200).json({
        items: persistedItems,
        errors: [],
      });
    } catch (error) {
      if (error instanceof UnbalancedLedgerError) {
        res.status(422).json({
          error: error.message,
          reference: error.reference,
          totalDebit: error.totalDebit,
          totalCredit: error.totalCredit,
          details: error.details,
        });
        return;
      }
      const message = error instanceof Error ? error.message : 'Unable to process invoices right now.';
      console.error('Ingest error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/export', (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        platform?: string;
        format?: 'csv' | 'json' | 'xml';
        includeDuplicates?: boolean;
        bookings?: BookingRecord[];
      };

      const platform =
        detectTargetPlatform(body.platform) ??
        (TARGET_PLATFORMS.includes(body.platform as TargetPlatform)
          ? (body.platform as TargetPlatform)
          : 'Finbook');
      const format =
        body.format === 'json' || body.format === 'xml' || body.format === 'csv'
          ? body.format
          : undefined;
      const bookings = Array.isArray(body.bookings) ? body.bookings.slice(0, 2000) : [];

      const exported = exportBookingsForPlatform(bookings, {
        platform,
        format,
        includeDuplicates: Boolean(body.includeDuplicates),
      });

      res.status(200).json(exported);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to export entries.';
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`YatraBooks server running on http://localhost:${port}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
