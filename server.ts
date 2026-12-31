import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeAndExtractFile } from './src/lib/ingestion/fileRouter.ts';
import { sanitizeExtractedInvoice } from './src/lib/ingestion/geminiParser.ts';
import { buildTicketDuplicateKey } from './src/lib/calculations/duplicateGuard.ts';
import { calculateGstBreakdown } from './src/lib/calculations/gstCalculator.ts';
import { normalizeCurrency, runAccountingEngine } from './src/lib/accountingEngine.ts';
import type { CurrencyCode, ExtractedInvoiceData, IngestPipelineResult } from './src/types/domain.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_EXTENSIONS = new Set(['pdf', 'csv', 'xlsx', 'xls', 'png', 'jpg', 'jpeg', 'webp', 'eml', 'txt']);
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
  }
): IngestPipelineResult {
  const resolvedCurrency = normalizeCurrency(extracted.currency ?? options?.currency ?? 'INR');
  const engine = runAccountingEngine({
    extracted: { ...extracted, currency: resolvedCurrency },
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
    extracted.ticketNumber
  );

  return {
    extracted: { ...extracted, currency: resolvedCurrency },
    gstSplit,
    duplicateHash,
    sourceFileName,
    extractionMode,
    accounting_entries: engine.accounting_entries,
    tax_breakdown: engine.tax_breakdown,
    total_validation: engine.total_validation,
    notifications: engine.notifications,
    audit_status: engine.audit_status,
  };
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

        res.status(200).json({ items, errors });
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
        res.status(200).json(
          toPipelineResult(extracted, agencyStateCode, sourceFileName, 'SAMPLE_DEMO', agencyOptions)
        );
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

      res.status(200).json({
        items: valid.map((rec) =>
          toPipelineResult(rec, agencyStateCode, sourceFileName, routed.extractionMode, agencyOptions)
        ),
        errors: [],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to process invoices right now.';
      console.error('Ingest error:', message);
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
