import { GoogleGenAI } from '@google/genai';
import {
  createEmptyPortalBookingRow,
  PORTAL_NUMERIC_FIELDS,
  PORTAL_STRING_FIELDS,
  type PortalBookingRow,
} from '../../types/booking';
import type {
  CurrencyCode,
  DocumentType,
  ExtractedInvoiceData,
  RefundStatus,
  SourcePlatform,
  SupplierPortal,
  TargetPlatform,
  TaxItem,
} from '../../types/domain';
import { resolveStateCode, roundPaise } from '../calculations/gstCalculator';

const NULLABLE_STR = { type: ['string', 'null'] };
const NUM_FIELD = { type: 'number' };

const VALID_CURRENCIES = new Set<CurrencyCode>(['INR', 'USD', 'AED', 'EUR', 'GBP', 'SGD']);

function normalizeExtractedCurrency(raw: unknown): CurrencyCode {
  const code = String(raw ?? 'INR').trim().toUpperCase();
  return VALID_CURRENCIES.has(code as CurrencyCode) ? (code as CurrencyCode) : 'INR';
}

export const SOURCE_PLATFORMS: readonly SourcePlatform[] = [
  'Tripjack',
  'TBO',
  'Trams',
  'Akbar',
  'Riya',
  'MakeMyTrip',
  'Finbook',
  'TRAACS',
  'TallyPrime',
  'ZohoBooks',
  'ZohoExpense',
  'QuickBooks',
  'Vyapar',
  'MargERP',
  'Busy',
  'Bizom',
  'myBillBook',
  'Refrens',
  'Other',
];

export const TARGET_PLATFORMS: readonly TargetPlatform[] = [
  'Finbook',
  'TRAACS',
  'Trams',
  'TallyPrime',
  'ZohoBooks',
  'ZohoExpense',
  'QuickBooks',
  'Vyapar',
  'MargERP',
  'Busy',
  'Bizom',
  'myBillBook',
  'Refrens',
];

/**
 * Full structured JSON schema matching PortalBookingRow + universal multi-platform metadata
 * for server-side PDF/Image, email, and unstructured spreadsheet extraction.
 */
export const PORTAL_BOOKING_SCHEMA = {
  type: 'object',
  properties: {
    // Booking & Reseller Details
    bookingId: NULLABLE_STR,
    bookingType: NULLABLE_STR,
    bookingTypes: NULLABLE_STR,
    bookingDate: NULLABLE_STR,
    bookingTime: NULLABLE_STR,
    cardGenerationDate: NULLABLE_STR,
    cardGenerationTime: NULLABLE_STR,
    dateSystem: NULLABLE_STR,
    status: NULLABLE_STR,
    productName: NULLABLE_STR,
    description: NULLABLE_STR,
    channelType: NULLABLE_STR,
    loginUsername: NULLABLE_STR,
    resellerId: NULLABLE_STR,
    resellerName: NULLABLE_STR,
    resellerEmail: NULLABLE_STR,
    resellerCity: NULLABLE_STR,
    state: NULLABLE_STR,
    resellerCountry: NULLABLE_STR,

    // Document & Identifiers
    sourcePlatform: NULLABLE_STR,
    targetPlatform: NULLABLE_STR,
    invoiceId: NULLABLE_STR,
    documentId: NULLABLE_STR,
    documentType: NULLABLE_STR,
    issueDate: NULLABLE_STR,
    dueDate: NULLABLE_STR,
    pnr: NULLABLE_STR,
    gds: NULLABLE_STR,
    pnrTicketNumber: NULLABLE_STR,
    emtNumber: NULLABLE_STR,
    amendmentId: NULLABLE_STR,
    amendmentType: NULLABLE_STR,
    amendmentDate: NULLABLE_STR,

    // Flight & Route Info
    origin: NULLABLE_STR,
    destination: NULLABLE_STR,
    destinationCountry: NULLABLE_STR,
    tripType: NULLABLE_STR,
    airlineCode: NULLABLE_STR,
    flightNumber: NULLABLE_STR,
    departureDate: NULLABLE_STR,
    departureTime: NULLABLE_STR,
    arrivalDate: NULLABLE_STR,
    arrivalTime: NULLABLE_STR,
    daysToTravel: NUM_FIELD,
    cabinClass: NULLABLE_STR,
    bookingClass: NULLABLE_STR,
    fareType: NULLABLE_STR,
    od: NULLABLE_STR,

    // Passenger, Party & Contact
    passengerName: NULLABLE_STR,
    customerName: NULLABLE_STR,
    customerEmailId: NULLABLE_STR,
    customerContactNumber: NULLABLE_STR,
    customerGst: NULLABLE_STR,
    customerGstin: NULLABLE_STR,

    // Payment & Refund
    paymentMedium: NULLABLE_STR,
    paymentMode: NULLABLE_STR,
    paymentStatus: NULLABLE_STR,
    bankReference: NULLABLE_STR,
    refundStatus: NULLABLE_STR,
    paymentFee: NUM_FIELD,
    credit: NUM_FIELD,
    creditShell: NUM_FIELD,
    amountRefundable: NUM_FIELD,
    bookingAmount: NUM_FIELD,
    totalRefundable: NUM_FIELD,
    bookingCharges: NUM_FIELD,

    // Fare & Add-ons
    currency: NULLABLE_STR,
    baseFare: NUM_FIELD,
    totalFare: NUM_FIELD,
    grossFare: NUM_FIELD,
    netFare: NUM_FIELD,
    netFareWithMarkup: NUM_FIELD,
    commission: NUM_FIELD,
    mealPrice: NUM_FIELD,
    seatPrice: NUM_FIELD,
    baggagePrice: NUM_FIELD,
    managementFee: NUM_FIELD,
    supplierAmendmentFee: NUM_FIELD,
    resellerAmendmentFee: NUM_FIELD,
    airportCharges: NUM_FIELD,

    // Taxes Breakdown
    payTax: NUM_FIELD,
    yqyr: NUM_FIELD,
    taxable: NUM_FIELD,
    taf: NUM_FIELD,
    taxes: NUM_FIELD,
    others: NUM_FIELD,
    rcf: NUM_FIELD,
    rc: NUM_FIELD,
    paf: NUM_FIELD,
    psf: NUM_FIELD,
    udf: NUM_FIELD,
    jn: NUM_FIELD,
    oboc: NUM_FIELD,
    sbc: NUM_FIELD,
    kkc: NUM_FIELD,

    // GST Breakdown
    gst: NUM_FIELD,
    cgst: NUM_FIELD,
    sgst: NUM_FIELD,
    igst: NUM_FIELD,
    ugst: NUM_FIELD,
    airlineGst: NUM_FIELD,
    taxToGst: NUM_FIELD,
    fromGst: NUM_FIELD,

    // Discounts & TDS
    grossDiscount: NUM_FIELD,
    tds: NUM_FIELD,
    netDiscount: NUM_FIELD,
    pointsDiscount: NUM_FIELD,

    // Accounting Software Metadata
    voucherType: NULLABLE_STR,
    voucherSeries: NULLABLE_STR,
    ledgerName: NULLABLE_STR,
    costCenter: NULLABLE_STR,
    hsnSacCode: NULLABLE_STR,

    // Optional hints for portal/supplier detection and extra columns
    supplierName: NULLABLE_STR,
    airline: NULLABLE_STR,
    supplierGstin: NULLABLE_STR,
    placeOfSupplyStateCode: NULLABLE_STR,
    extraEntries: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['key', 'value'],
      },
    },
  },
};

const EXTRACTION_SYSTEM_INSTRUCTION = [
  'Analyze the input travel booking, accounting voucher, invoice, receipt, expense, or credit note document.',
  '1. Source & Target Platform Identification: Detect sourcePlatform across Tripjack, TBO, Trams, Akbar, Riya, MakeMyTrip, Finbook, TRAACS, TallyPrime, ZohoBooks, ZohoExpense, QuickBooks, Vyapar, MargERP, Busy, Bizom, myBillBook, Refrens, or Other; also set targetPlatform if explicitly referenced.',
  '2. Structured Extraction & Normalization: Extract invoiceId/documentId, documentType (INVOICE | CREDIT_NOTE | REFUND | RECEIPT | VOUCHER | EXPENSE), issueDate/bookingDate, dueDate, pnrTicketNumber, pnr, supplierName, supplierGstin, passengerName, customerName, customerGstin, customerEmailId, airline, origin/destination/od, placeOfSupplyStateCode (normalize Indian state names or codes to 2-digit GST codes, e.g., Tamil Nadu -> 33, Maharashtra -> 27), currency (INR/USD/AED/EUR/GBP/SGD), baseFare, airportCharges, granular airline taxes (yqyr, udf, psf, jn, oboc, taf, rcf, rc, paf, sbc, kkc, payTax, others, taxes), grossDiscount/netDiscount, commission, managementFee (service fee/markup), gst/cgst/sgst/igst, bookingAmount (final bill amount), refundStatus, paymentMode/paymentMedium, and bankReference.',
  '3. Deterministic Completeness: Never fail or reject if fields are absent — set missing strings to null and missing numbers to 0. Strip currency symbols (₹, INR, Rs.) and commas from numbers.',
  '4. Unrecognized Columns: Capture any extra or portal-specific columns/metadata into extraEntries ({ key, value }) so no data is lost.',
].join(' ');

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Document reading service is not configured yet. Please check your workspace secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

/**
 * Safely parses any spreadsheet/invoice string into a nullable trimmed string.
 */
export function toNullableString(raw: unknown, maxLen = 200): string | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text || text.toLowerCase() === 'null' || text.toLowerCase() === 'undefined') {
    return null;
  }
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

/**
 * Safely parses numbers from strings containing currency symbols (₹, INR, Rs.),
 * commas ("12,450.00"), whitespace, or parentheses ("(500)"). Never returns NaN or undefined.
 */
export function parseSafeNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? roundPaise(raw) : 0;
  }
  if (raw === null || raw === undefined) return 0;
  let text = String(raw).trim();
  if (!text) return 0;

  let isNegative = false;
  if (/^\(.*\)$/.test(text)) {
    isNegative = true;
    text = text.slice(1, -1);
  }
  text = text.replace(/₹|rs\.?|inr|,|\s+/gi, '');
  text = text.replace(/[^0-9.\-]/g, '');
  if (!text || text === '-' || text === '.') return 0;

  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return 0;
  const signed = isNegative && parsed > 0 ? -parsed : parsed;
  return roundPaise(signed);
}

export function normalizePositiveAmount(raw: unknown): number {
  return roundPaise(Math.abs(parseSafeNumber(raw)));
}

/**
 * Detects canonical SourcePlatform across travel B2B portals, back-office tools, and core accounting suites.
 */
export function detectSourcePlatform(
  rawHint: unknown,
  fileNameHint?: string | null
): SourcePlatform {
  const combined = `${String(rawHint ?? '')} ${String(fileNameHint ?? '')}`.trim().toLowerCase();
  if (!combined) return 'Other';

  if (combined.includes('zoho expense') || combined.includes('zohoexpense')) return 'ZohoExpense';
  if (combined.includes('zoho books') || combined.includes('zohobooks') || combined.includes('zoho')) {
    return 'ZohoBooks';
  }
  if (combined.includes('tallyprime') || combined.includes('tally prime') || combined.includes('tallymessage') || combined.includes('<envelope>') || /\btally\b/.test(combined)) {
    return 'TallyPrime';
  }
  if (combined.includes('quickbooks') || /\bqbo\b/.test(combined)) return 'QuickBooks';
  if (combined.includes('mybillbook') || combined.includes('my billbook')) return 'myBillBook';
  if (combined.includes('vyapar')) return 'Vyapar';
  if (combined.includes('marg erp') || combined.includes('margerp') || /\bmarg\b/.test(combined)) {
    return 'MargERP';
  }
  if (/\bbusy\b/.test(combined) || combined.includes('busy accounting')) return 'Busy';
  if (combined.includes('bizom')) return 'Bizom';
  if (combined.includes('refrens')) return 'Refrens';
  if (combined.includes('traacs') || combined.includes('nucore')) return 'TRAACS';
  if (combined.includes('trams')) return 'Trams';
  if (combined.includes('tbo')) return 'TBO';
  if (combined.includes('akbar')) return 'Akbar';
  if (combined.includes('riya') || /\brt\//.test(combined)) return 'Riya';
  if (combined.includes('makemytrip') || /\bmmt\b/.test(combined) || combined.includes('mmt/')) {
    return 'MakeMyTrip';
  }
  if (combined.includes('tripjack') || combined.includes('tj/') || /\btj\b/.test(combined)) {
    return 'Tripjack';
  }
  if (combined.includes('finbook')) return 'Finbook';

  return 'Other';
}

export function detectTargetPlatform(rawHint: unknown): TargetPlatform | undefined {
  const text = String(rawHint ?? '').trim().toLowerCase();
  if (!text) return undefined;
  if (text.includes('finbook')) return 'Finbook';
  if (text.includes('traacs') || text.includes('nucore')) return 'TRAACS';
  if (text.includes('trams')) return 'Trams';
  if (text.includes('tally')) return 'TallyPrime';
  if (text.includes('zoho expense') || text.includes('zohoexpense')) return 'ZohoExpense';
  if (text.includes('zoho')) return 'ZohoBooks';
  if (text.includes('quickbooks') || /\bqbo\b/.test(text)) return 'QuickBooks';
  if (text.includes('vyapar')) return 'Vyapar';
  if (text.includes('marg')) return 'MargERP';
  if (/\bbusy\b/.test(text)) return 'Busy';
  if (text.includes('bizom')) return 'Bizom';
  if (text.includes('mybillbook')) return 'myBillBook';
  if (text.includes('refrens')) return 'Refrens';
  return undefined;
}

export function mapPlatformToSupplierPortal(platform: SourcePlatform): SupplierPortal {
  switch (platform) {
    case 'Tripjack':
    case 'TBO':
    case 'Akbar':
    case 'Riya':
    case 'MakeMyTrip':
    case 'Finbook':
      return platform;
    case 'Trams':
      return 'TBO';
    default:
      return 'Other';
  }
}

export function normalizeSupplier(raw: unknown): SupplierPortal {
  const detected = detectSourcePlatform(raw);
  return mapPlatformToSupplierPortal(detected);
}

export function normalizeDocumentType(raw: unknown): DocumentType {
  const text = String(raw ?? '').trim().toUpperCase();
  if (
    text === 'CREDIT_NOTE' ||
    text.includes('CREDIT NOTE') ||
    text.includes('CREDIT_NOTE') ||
    text === 'CN' ||
    text.includes('CANCELLATION')
  ) {
    return 'CREDIT_NOTE';
  }
  if (text === 'REFUND' || text.includes('REFUND')) return 'REFUND';
  if (text === 'RECEIPT' || text.includes('RECEIPT') || text === 'RCT') return 'RECEIPT';
  if (
    text === 'EXPENSE' ||
    text.includes('EXPENSE') ||
    text.includes('PURCHASE') ||
    text.includes('VENDOR BILL')
  ) {
    return 'EXPENSE';
  }
  if (
    text === 'VOUCHER' ||
    text.includes('VOUCHER') ||
    text.includes('JOURNAL') ||
    text.includes('PAYMENT') ||
    text.includes('CONTRA')
  ) {
    return 'VOUCHER';
  }
  return 'INVOICE';
}

export function normalizeRefundStatus(
  raw: unknown,
  docType: DocumentType
): RefundStatus {
  const text = String(raw ?? '').trim().toUpperCase();
  if (text.includes('PROCESSED') || text.includes('SETTLED') || text.includes('COMPLETED') || text.includes('REFUNDED')) {
    return 'PROCESSED';
  }
  if (text.includes('PENDING') || text.includes('OPEN') || text.includes('AWAITING')) {
    return 'PENDING';
  }
  if (docType === 'CREDIT_NOTE' || docType === 'REFUND') {
    return 'PENDING';
  }
  return 'NONE';
}

export function normalizeOptionalDateString(raw: unknown): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

  // TallyPrime YYYYMMDD format
  if (/^\d{8}$/.test(text)) {
    return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  }

  // Handle DD/MM/YYYY or DD-MM-YYYY common in Indian travel reports
  const dmy = text.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${year}-${month}-${day}`;
  }

  // Handle Excel serial date numbers
  const asNumber = Number(text);
  if (Number.isFinite(asNumber) && asNumber > 25000 && asNumber < 70000) {
    const epoch = new Date(Date.UTC(1899, 11, 30));
    const ms = epoch.getTime() + asNumber * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }

  const parsed = Date.parse(text);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }

  return null;
}

export function normalizeDateString(raw: unknown): string {
  return normalizeOptionalDateString(raw) ?? new Date().toISOString().slice(0, 10);
}

function parseExtraEntriesArray(raw: unknown): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const key = toNullableString(rec.key, 80);
    if (!key) continue;
    const val = toNullableString(rec.value, 300);
    if (val !== null) {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Sanitizes any partial raw object into a guaranteed-valid PortalBookingRow.
 */
export function sanitizePortalBookingRow(raw: Record<string, unknown>): PortalBookingRow {
  const row = createEmptyPortalBookingRow();
  for (const field of PORTAL_STRING_FIELDS) {
    (row as unknown as Record<string, string | null>)[field] = toNullableString(raw[field]);
  }
  for (const field of PORTAL_NUMERIC_FIELDS) {
    (row as unknown as Record<string, number>)[field] = parseSafeNumber(raw[field]);
  }

  // Also hydrate aliases if passed via universal names
  if (!row.bookingDate && raw.issueDate) {
    row.bookingDate = toNullableString(raw.issueDate);
  }
  if (!row.paymentMedium && raw.paymentMode) {
    row.paymentMedium = toNullableString(raw.paymentMode);
  }
  if (!row.customerGst && raw.customerGstin) {
    row.customerGst = toNullableString(raw.customerGstin);
  }

  const mergedExtras: Record<string, string | number | null> = {};
  if (raw.extraFields && typeof raw.extraFields === 'object') {
    for (const [k, v] of Object.entries(raw.extraFields as Record<string, unknown>)) {
      if (typeof v === 'number') {
        mergedExtras[k] = Number.isFinite(v) ? v : 0;
      } else {
        const clean = toNullableString(v, 300);
        if (clean !== null) mergedExtras[k] = clean;
      }
    }
  }
  Object.assign(mergedExtras, parseExtraEntriesArray(raw.extraEntries));
  row.extraFields = mergedExtras;

  return row;
}

/**
 * Builds tax line items from the granular PortalBookingRow tax fields.
 */
function buildTaxItemsFromPortalRow(p: PortalBookingRow): {
  items: TaxItem[];
  total: number;
  airportCharges: number;
} {
  const entries: [string, number][] = [
    ['YQ/YR', p.yqyr],
    ['UDF', p.udf],
    ['PSF', p.psf],
    ['JN', p.jn],
    ['OB/OC', p.oboc],
    ['TAF', p.taf],
    ['RCF', p.rcf],
    ['RC', p.rc],
    ['PAF', p.paf],
    ['SBC', p.sbc],
    ['KKC', p.kkc],
    ['PayTax', p.payTax],
    ['Others', p.others],
  ];

  const items: TaxItem[] = entries
    .filter(([, amt]) => Math.abs(amt) > 0)
    .map(([name, amount]) => ({ name, amount: roundPaise(Math.abs(amount)) }));

  const derivedAirportSubTaxes = roundPaise(
    Math.abs(p.udf) + Math.abs(p.psf) + Math.abs(p.rcf) + Math.abs(p.rc) + Math.abs(p.paf)
  );
  const explicitAirportCharges = roundPaise(Math.abs(p.airportCharges));
  const airportCharges =
    explicitAirportCharges > 0 ? explicitAirportCharges : derivedAirportSubTaxes;

  if (explicitAirportCharges > 0 && derivedAirportSubTaxes === 0) {
    items.push({ name: 'Airport Charges', amount: explicitAirportCharges });
  }

  const summed = roundPaise(items.reduce((acc, i) => acc + i.amount, 0));
  const explicit = roundPaise(Math.abs(p.taxes));
  const total = explicit > 0 ? explicit : summed;

  if (items.length === 0 && total > 0) {
    items.push({ name: 'Taxes', amount: total });
  }
  return { items, total, airportCharges };
}

/**
 * Maps a full PortalBookingRow into the normalized ExtractedInvoiceData shape used by
 * the GST audit engine, duplicate guard, Supabase persistence, and multi-platform exporters.
 * Never rejects partial records — safely synthesizes readable fallback identifiers when absent.
 */
export function portalBookingToExtractedInvoice(params: {
  portal: PortalBookingRow;
  agencyStateCode: string;
  overrideServiceFee?: number;
  hintSupplier?: string | null;
  hintSourcePlatform?: string | null;
  hintTargetPlatform?: string | null;
  hintFallbackFileName?: string | null;
  hintAirline?: string | null;
  hintGstin?: string | null;
  hintCustomerGstin?: string | null;
  hintCustomerName?: string | null;
  hintPosState?: string | null;
  hintDocumentType?: string | null;
  hintCurrency?: string | null;
  hintCommission?: number;
  hintRefundStatus?: string | null;
  hintDueDate?: string | null;
  hintPaymentMode?: string | null;
  hintBankReference?: string | null;
  rowIndex?: number;
}): ExtractedInvoiceData {
  const { portal, agencyStateCode, overrideServiceFee } = params;
  const fallbackSuffix = `${Date.now().toString(36).toUpperCase()}-${(params.rowIndex ?? 0) + 1}`;

  const docNumber =
    portal.invoiceId ||
    portal.documentId ||
    portal.bookingId ||
    portal.amendmentId ||
    portal.pnr ||
    `DOC-${fallbackSuffix}`;

  const ticketNumber =
    portal.pnrTicketNumber ||
    portal.emtNumber ||
    portal.bookingId ||
    portal.pnr ||
    `TKT-${fallbackSuffix}`;

  const docTypeRaw = [
    params.hintDocumentType,
    portal.voucherType,
    portal.amendmentType,
    portal.bookingType,
    portal.bookingTypes,
    portal.status,
  ]
    .filter(Boolean)
    .join(' ');
  const docType: DocumentType =
    params.hintDocumentType && normalizeDocumentType(params.hintDocumentType) !== 'INVOICE'
      ? normalizeDocumentType(params.hintDocumentType)
      : portal.totalRefundable > 0 || portal.amountRefundable > 0
        ? 'REFUND'
        : normalizeDocumentType(docTypeRaw);

  const sector =
    portal.od ||
    (portal.origin && portal.destination ? `${portal.origin}-${portal.destination}` : '') ||
    '';

  const airline =
    params.hintAirline ||
    portal.airlineCode ||
    portal.flightNumber ||
    portal.productName ||
    'Airline';

  const rowPlatformHint = [
    params.hintSourcePlatform,
    portal.sourcePlatform,
    params.hintSupplier,
    portal.channelType,
    portal.resellerName,
    portal.description,
    portal.invoiceId,
    portal.documentId,
  ]
    .filter(Boolean)
    .join(' ');
  const detectedFromRow = detectSourcePlatform(rowPlatformHint);
  const sourcePlatform =
    detectedFromRow !== 'Other'
      ? detectedFromRow
      : detectSourcePlatform(params.hintFallbackFileName ?? '');
  const supplierName = mapPlatformToSupplierPortal(sourcePlatform);

  const targetPlatform = detectTargetPlatform(
    params.hintTargetPlatform ?? portal.targetPlatform ?? undefined
  );

  const supplierGstin = (params.hintGstin || '')
    .trim()
    .toUpperCase()
    .slice(0, 15);
  const customerGstinRaw = (params.hintCustomerGstin || portal.customerGst || '')
    .trim()
    .toUpperCase()
    .slice(0, 15);
  const effectiveSupplierGstin = supplierGstin || customerGstinRaw;
  const customerGstin = customerGstinRaw || null;

  const placeOfSupplyStateCode = resolveStateCode(
    params.hintPosState || portal.state,
    effectiveSupplierGstin,
    agencyStateCode
  );

  const taxBundle = buildTaxItemsFromPortalRow(portal);

  const rawFee = Math.abs(portal.managementFee || portal.bookingCharges);
  const serviceFee =
    typeof overrideServiceFee === 'number' && Number.isFinite(overrideServiceFee) && overrideServiceFee >= 0
      ? roundPaise(overrideServiceFee)
      : roundPaise(rawFee);

  const cgst = Math.abs(portal.cgst);
  const sgst = Math.abs(portal.sgst);
  const igst = Math.abs(portal.igst);
  const extractedGstAmount =
    Math.abs(portal.gst) || roundPaise(cgst + sgst + igst + Math.abs(portal.ugst));

  const discount = Math.abs(
    portal.netDiscount || portal.grossDiscount || portal.pointsDiscount
  );

  const finalAmount = Math.abs(
    portal.bookingAmount ||
      portal.totalFare ||
      portal.grossFare ||
      portal.netFareWithMarkup ||
      portal.netFare ||
      portal.totalRefundable ||
      portal.amountRefundable
  );

  const explicitCommission =
    typeof params.hintCommission === 'number' && Number.isFinite(params.hintCommission) && params.hintCommission > 0
      ? Math.abs(params.hintCommission)
      : 0;
  const commission =
    explicitCommission > 0
      ? explicitCommission
      : Math.abs(portal.netFareWithMarkup - portal.netFare);

  const issueDate = normalizeDateString(
    portal.bookingDate || portal.cardGenerationDate || portal.amendmentDate
  );
  const dueDate = normalizeOptionalDateString(params.hintDueDate ?? portal.dueDate);
  const passengerName = (portal.passengerName || params.hintCustomerName || portal.customerName || 'Passenger')
    .trim()
    .slice(0, 120);
  const customerName = toNullableString(
    params.hintCustomerName || portal.customerName || portal.passengerName,
    120
  );
  const paymentMode = toNullableString(params.hintPaymentMode || portal.paymentMedium, 60);
  const bankReference = toNullableString(params.hintBankReference || portal.bankReference, 100);

  const extraFields: Record<string, string | number | null> = {
    ...(portal.extraFields ?? {}),
  };
  if (portal.voucherSeries) extraFields.voucherSeries = portal.voucherSeries;
  if (portal.ledgerName) extraFields.ledgerName = portal.ledgerName;
  if (portal.costCenter) extraFields.costCenter = portal.costCenter;
  if (portal.hsnSacCode) extraFields.hsnSacCode = portal.hsnSacCode;

  const hasExtras = Object.keys(extraFields).length > 0;
  const currency = normalizeExtractedCurrency(params.hintCurrency ?? 'INR');

  return {
    date: issueDate,
    issueDate,
    dueDate,
    sourcePlatform,
    targetPlatform,
    documentNumber: docNumber.slice(0, 100),
    documentType: docType,
    ticketNumber: ticketNumber.slice(0, 80),
    pnr: (portal.pnr || 'NA').trim().toUpperCase().slice(0, 20),
    passengerName,
    passengerEmail: portal.customerEmailId ?? null,
    customerName,
    customerGstin,
    sector: sector.trim().toUpperCase().slice(0, 32),
    airline: airline.trim().slice(0, 80),
    supplierName,
    supplierGstin: effectiveSupplierGstin,
    placeOfSupplyStateCode,
    currency,
    basicFare: roundPaise(Math.abs(portal.baseFare)),
    taxes: taxBundle.items,
    taxesTotal: taxBundle.total,
    airportCharges: taxBundle.airportCharges,
    discount: roundPaise(discount),
    commission: roundPaise(commission),
    serviceFee,
    extractedGstAmount: roundPaise(extractedGstAmount),
    extractedCgst: roundPaise(cgst),
    extractedSgst: roundPaise(sgst),
    extractedIgst: roundPaise(igst),
    extractedFinalBillAmount: roundPaise(finalAmount),
    refundStatus: normalizeRefundStatus(params.hintRefundStatus || portal.paymentStatus || portal.status, docType),
    paymentMode,
    bankReference,
    portalDetails: portal,
    extraFields: hasExtras ? extraFields : undefined,
  };
}

/**
 * Cleans and validates raw extracted fields (kept for structured sample batch and direct callers).
 */
export function sanitizeExtractedInvoice(
  raw: Record<string, unknown>,
  agencyStateCode: string,
  overrideServiceFee?: number
): ExtractedInvoiceData {
  if (!('basicFare' in raw) && ('baseFare' in raw || 'bookingId' in raw || 'invoiceId' in raw)) {
    const portal = sanitizePortalBookingRow(raw);
    return portalBookingToExtractedInvoice({
      portal,
      agencyStateCode,
      overrideServiceFee,
      hintSupplier: toNullableString(raw.supplierName),
      hintSourcePlatform: toNullableString(raw.sourcePlatform),
      hintTargetPlatform: toNullableString(raw.targetPlatform),
      hintAirline: toNullableString(raw.airline),
      hintGstin: toNullableString(raw.supplierGstin),
      hintCustomerGstin: toNullableString(raw.customerGstin),
      hintCustomerName: toNullableString(raw.customerName),
      hintPosState: toNullableString(raw.placeOfSupplyStateCode),
      hintDocumentType: toNullableString(raw.documentType),
      hintCurrency: toNullableString(raw.currency),
      hintCommission: parseSafeNumber(raw.commission),
      hintRefundStatus: toNullableString(raw.refundStatus),
      hintDueDate: toNullableString(raw.dueDate),
      hintPaymentMode: toNullableString(raw.paymentMode),
      hintBankReference: toNullableString(raw.bankReference),
    });
  }

  const taxesRaw = Array.isArray(raw.taxes) ? raw.taxes : [];
  const taxes: TaxItem[] = taxesRaw
    .map((item) => {
      const obj = item as Record<string, unknown>;
      return {
        name: String(obj?.name ?? 'Tax').trim().slice(0, 32),
        amount: normalizePositiveAmount(obj?.amount),
      };
    })
    .filter((item) => item.name.length > 0);

  const airportCharges = normalizePositiveAmount(raw.airportCharges);
  const summedTaxes = taxes.reduce((acc, item) => acc + item.amount, 0);
  const taxesTotal = normalizePositiveAmount(raw.taxesTotal) || roundPaise(summedTaxes) || airportCharges;

  const supplierGstin = String(raw.supplierGstin ?? '').trim().toUpperCase().slice(0, 15);
  const customerGstin = toNullableString(raw.customerGstin, 15)?.toUpperCase() ?? null;
  const placeOfSupplyStateCode = resolveStateCode(
    toNullableString(raw.placeOfSupplyStateCode),
    supplierGstin || customerGstin,
    agencyStateCode
  );

  const docType = normalizeDocumentType(raw.documentType);
  const extractedFee = normalizePositiveAmount(raw.serviceFee);
  const serviceFee =
    typeof overrideServiceFee === 'number' && Number.isFinite(overrideServiceFee) && overrideServiceFee >= 0
      ? roundPaise(overrideServiceFee)
      : extractedFee;

  const extraFields =
    raw.extraFields && typeof raw.extraFields === 'object'
      ? (raw.extraFields as Record<string, string | number | null>)
      : undefined;

  const issueDate = normalizeDateString(raw.issueDate ?? raw.date);
  const sourcePlatform = detectSourcePlatform(
    `${String(raw.sourcePlatform ?? '')} ${String(raw.supplierName ?? '')}`
  );
  const targetPlatform = detectTargetPlatform(raw.targetPlatform);
  const supplierName =
    raw.supplierName && normalizeSupplier(raw.supplierName) !== 'Other'
      ? normalizeSupplier(raw.supplierName)
      : mapPlatformToSupplierPortal(sourcePlatform);

  const passengerName = String(raw.passengerName ?? raw.customerName ?? 'Passenger')
    .trim()
    .slice(0, 120);

  return {
    date: issueDate,
    issueDate,
    dueDate: normalizeOptionalDateString(raw.dueDate),
    sourcePlatform,
    targetPlatform,
    documentNumber: String(raw.documentNumber ?? '').trim().slice(0, 100),
    documentType: docType,
    ticketNumber: String(raw.ticketNumber ?? '').trim().slice(0, 80),
    pnr: String(raw.pnr ?? '').trim().toUpperCase().slice(0, 20),
    passengerName,
    passengerEmail: toNullableString(raw.passengerEmail),
    customerName: toNullableString(raw.customerName, 120) ?? passengerName,
    customerGstin,
    sector: String(raw.sector ?? '').trim().toUpperCase().slice(0, 32),
    airline: String(raw.airline ?? 'Airline').trim().slice(0, 80),
    supplierName,
    supplierGstin,
    placeOfSupplyStateCode,
    currency: normalizeExtractedCurrency(raw.currency),
    basicFare: normalizePositiveAmount(raw.basicFare),
    taxes,
    taxesTotal,
    airportCharges,
    discount: normalizePositiveAmount(raw.discount),
    commission: normalizePositiveAmount(raw.commission),
    serviceFee,
    extractedGstAmount: normalizePositiveAmount(raw.extractedGstAmount),
    extractedCgst: normalizePositiveAmount(raw.extractedCgst),
    extractedSgst: normalizePositiveAmount(raw.extractedSgst),
    extractedIgst: normalizePositiveAmount(raw.extractedIgst),
    extractedFinalBillAmount: normalizePositiveAmount(raw.extractedFinalBillAmount),
    refundStatus: normalizeRefundStatus(raw.refundStatus, docType),
    paymentMode: toNullableString(raw.paymentMode, 60),
    bankReference: toNullableString(raw.bankReference, 100),
    extraFields: extraFields && Object.keys(extraFields).length > 0 ? extraFields : undefined,
  };
}

function mapRawGeminiObjectToExtracted(params: {
  parsed: Record<string, unknown>;
  agencyStateCode: string;
  overrideServiceFee?: number;
  fileName: string;
  rowIndex?: number;
}): ExtractedInvoiceData {
  const { parsed } = params;
  const portal = sanitizePortalBookingRow(parsed);
  return portalBookingToExtractedInvoice({
    portal,
    agencyStateCode: params.agencyStateCode,
    overrideServiceFee: params.overrideServiceFee,
    hintSupplier: toNullableString(parsed.supplierName),
    hintSourcePlatform: toNullableString(parsed.sourcePlatform),
    hintTargetPlatform: toNullableString(parsed.targetPlatform),
    hintFallbackFileName: params.fileName,
    hintAirline: toNullableString(parsed.airline),
    hintGstin: toNullableString(parsed.supplierGstin),
    hintCustomerGstin: toNullableString(parsed.customerGstin),
    hintCustomerName: toNullableString(parsed.customerName),
    hintPosState: toNullableString(parsed.placeOfSupplyStateCode),
    hintDocumentType: toNullableString(parsed.documentType),
    hintCurrency: toNullableString(parsed.currency),
    hintCommission: parseSafeNumber(parsed.commission),
    hintRefundStatus: toNullableString(parsed.refundStatus),
    hintDueDate: toNullableString(parsed.dueDate),
    hintPaymentMode: toNullableString(parsed.paymentMode),
    hintBankReference: toNullableString(parsed.bankReference),
    rowIndex: params.rowIndex,
  });
}

/**
 * Extracts the full B2B travel portal & accounting schema from a PDF or image using Gemini on the server.
 * Never rejects partial documents — unreadable or missing strings return null and numbers return 0.
 */
export async function parseDocumentWithGemini(params: {
  fileName: string;
  mimeType: string;
  fileBase64: string;
  agencyStateCode: string;
  overrideServiceFee?: number;
}): Promise<ExtractedInvoiceData> {
  const ai = getGeminiClient();
  const blockType = params.mimeType === 'application/pdf' ? 'document' : 'image';

  const response = await ai.interactions.create({
    model: 'gemini-helium',
    store: false,
    system_instruction: EXTRACTION_SYSTEM_INSTRUCTION,
    input: [
      {
        type: blockType,
        mime_type: params.mimeType,
        data: params.fileBase64,
      } as { type: 'document' | 'image'; mime_type: string; data: string },
      {
        type: 'text',
        text: `Extract and normalize all sourcePlatform, documentType, booking, party, fare, airportCharges, tax, GST, commission, discount, currency, paymentMode, bankReference, refundStatus, and unrecognized fields from ${params.fileName}. Use null for missing strings and 0 for missing numbers.`,
      },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: PORTAL_BOOKING_SCHEMA,
    },
  });

  const text = response.output_text?.trim();
  if (!text) {
    throw new Error(`Could not read details from ${params.fileName}. Please upload a clearer copy.`);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Could not interpret ${params.fileName}. Please try a clearer scan.`);
  }

  return mapRawGeminiObjectToExtracted({
    parsed,
    agencyStateCode: params.agencyStateCode,
    overrideServiceFee: params.overrideServiceFee,
    fileName: params.fileName,
  });
}

/**
 * Fallback parser for completely unstructured spreadsheets where no standard column headers matched locally.
 * Maps available data into the full PortalBookingRow schema with null/0 defaults and preserves extraEntries.
 */
export async function parseMessyRowsWithGemini(params: {
  fileName: string;
  headers: string[];
  rows: Record<string, unknown>[];
  agencyStateCode: string;
  overrideServiceFee?: number;
}): Promise<ExtractedInvoiceData[]> {
  const ai = getGeminiClient();

  const compactRows = params.rows.slice(0, 50).map((row) => {
    const out: Record<string, string> = {};
    for (const key of params.headers.slice(0, 45)) {
      const value = row[key];
      if (value !== undefined && value !== null && String(value).trim() !== '') {
        out[key] = String(value).trim().slice(0, 140);
      }
    }
    return out;
  });

  const response = await ai.interactions.create({
    model: 'gemini-helium',
    store: false,
    system_instruction: `${EXTRACTION_SYSTEM_INSTRUCTION} Normalize every non-empty row in the spreadsheet into a JSON array.`,
    input: [
      {
        type: 'text',
        text: `File: ${params.fileName}\nHeaders: ${params.headers.join(', ')}\nRows:\n${JSON.stringify(compactRows)}`,
      },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'array',
        items: PORTAL_BOOKING_SCHEMA,
      },
    },
  });

  const text = response.output_text?.trim();
  if (!text) {
    throw new Error(`Could not read rows from ${params.fileName}.`);
  }

  let parsedList: unknown;
  try {
    parsedList = JSON.parse(text);
  } catch {
    throw new Error(`Could not read normalized rows from ${params.fileName}.`);
  }

  const list = Array.isArray(parsedList) ? parsedList : [parsedList];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item, idx) =>
      mapRawGeminiObjectToExtracted({
        parsed: item,
        agencyStateCode: params.agencyStateCode,
        overrideServiceFee: params.overrideServiceFee,
        fileName: params.fileName,
        rowIndex: idx,
      })
    );
}

/**
 * Fallback parser for unstructured forwarded booking/credit-note emails when key:value patterns do not match.
 */
export async function parseEmailTextWithGemini(params: {
  fileName: string;
  text: string;
  agencyStateCode: string;
  overrideServiceFee?: number;
}): Promise<ExtractedInvoiceData> {
  const ai = getGeminiClient();

  const response = await ai.interactions.create({
    model: 'gemini-helium',
    store: false,
    system_instruction: EXTRACTION_SYSTEM_INSTRUCTION,
    input: [
      {
        type: 'text',
        text: `File: ${params.fileName}\nEmail Content:\n${params.text.slice(0, 12000)}`,
      },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: PORTAL_BOOKING_SCHEMA,
    },
  });

  const outText = response.output_text?.trim();
  if (!outText) {
    throw new Error(`Could not read details from ${params.fileName}.`);
  }

  const parsed = JSON.parse(outText) as Record<string, unknown>;
  return mapRawGeminiObjectToExtracted({
    parsed,
    agencyStateCode: params.agencyStateCode,
    overrideServiceFee: params.overrideServiceFee,
    fileName: params.fileName,
  });
}

const KNOWN_EMAIL_KV_PREFIXES = new Set([
  'subject',
  'from',
  'date',
  'issue date',
  'due date',
  'invoice date',
  'booking date',
  'invoice',
  'invoice no',
  'invoice number',
  'document',
  'document no',
  'document number',
  'document type',
  'voucher',
  'voucher no',
  'bill',
  'booking id',
  'booking ref',
  'booking reference',
  'pnr',
  'record locator',
  'ticket',
  'ticket no',
  'ticket number',
  'e-ticket',
  'eticket',
  'passenger',
  'passenger name',
  'customer',
  'customer name',
  'party name',
  'traveller',
  'pax',
  'passenger email',
  'customer email',
  'to',
  'airline',
  'sector',
  'route',
  'base fare',
  'basic fare',
  'airport charges',
  'airline taxes',
  'taxes',
  'tax total',
  'yq/yr',
  'service fee',
  'management fee',
  'convenience fee',
  'commission',
  'gst',
  'total gst',
  'vat',
  'cgst',
  'sgst',
  'igst',
  'discount',
  'final bill',
  'total amount',
  'grand total',
  'amount paid',
  'supplier gstin',
  'customer gstin',
  'party gstin',
  'gstin',
  'place of supply',
  'state',
  'state code',
  'refund status',
  'status',
  'payment mode',
  'payment method',
  'bank reference',
  'utr',
  'source platform',
  'target platform',
]);

/**
 * Deterministic extractor for structured email booking confirmations / receipts / vouchers / credit notes (.eml / .txt).
 * Captures standard fields plus any unrecognized Key: Value metadata lines into extraFields.
 */
export function parseEmailConfirmationText(params: {
  fileName: string;
  text: string;
  agencyStateCode: string;
  overrideServiceFee?: number;
}): ExtractedInvoiceData {
  const { text, agencyStateCode, overrideServiceFee } = params;
  const grab = (pattern: RegExp): string | null => {
    const m = text.match(pattern);
    return m && m[1] ? m[1].trim() : null;
  };
  const grabNum = (pattern: RegExp): number => {
    const raw = grab(pattern);
    return raw ? parseSafeNumber(raw) : 0;
  };

  const portal = createEmptyPortalBookingRow();
  portal.invoiceId = grab(/(?:invoice|document|voucher|bill|credit\s*note|receipt)\s*(?:no|number|id|#)?\s*[:\-]\s*([A-Z0-9\/\-_]+)/i);
  portal.bookingId = grab(/booking\s*(?:id|ref|reference)\s*[:\-]\s*([A-Z0-9\/\-_]+)/i);
  portal.pnr = grab(/(?:pnr|record\s*locator)\s*[:\-]\s*([A-Z0-9]{5,8})/i);
  portal.pnrTicketNumber = grab(/(?:ticket|e[\-\s]?ticket)\s*(?:no|number|#)?\s*[:\-]\s*([0-9\-]{8,20})/i);
  portal.passengerName = grab(/(?:passenger|traveller|guest|pax)\s*(?:name)?\s*[:\-]\s*([A-Za-z .'\-]{2,80})/i);
  portal.customerName = grab(/(?:customer\s*name|party\s*name|client\s*name)\s*[:\-]\s*([A-Za-z0-9 .,&'\-]{2,100})/i);
  portal.customerEmailId = grab(/(?:passenger\s*email|customer\s*email|to)\s*[:\-]\s*([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/i);
  portal.airlineCode = grab(/airline\s*[:\-]\s*([A-Za-z0-9 ]{2,40})/i);
  portal.od = grab(/(?:sector|route)\s*[:\-]\s*([A-Z]{3}\s*[\-\/]\s*[A-Z]{3})/i)?.replace(/\s+/g, '').replace('/', '-') ?? null;
  portal.bookingDate = grab(/(?:issue\s*date|invoice\s*date|booking\s*date|date)\s*[:\-]\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i);
  portal.dueDate = grab(/due\s*date\s*[:\-]\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i);
  portal.baseFare = grabNum(/(?:base\s*fare|basic\s*fare)\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);
  portal.airportCharges = grabNum(/(?:airport\s*charges|terminal\s*charges)\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);
  portal.taxes = grabNum(/(?:airline\s*taxes|taxes|yq\s*\/\s*yr|tax\s*total)\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);
  portal.managementFee = grabNum(/(?:service\s*fee|management\s*fee|convenience\s*fee)\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);
  portal.gst = grabNum(/(?:total\s*gst|gst|vat)\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);
  portal.cgst = grabNum(/cgst\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);
  portal.sgst = grabNum(/sgst\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);
  portal.igst = grabNum(/igst\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);
  portal.grossDiscount = grabNum(/discount\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);
  portal.bookingAmount = grabNum(/(?:final\s*bill|total\s*amount|grand\s*total|amount\s*paid)\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);

  const supplierGstin = grab(/(?:supplier\s*gstin)\s*[:\-]\s*([0-9A-Z]{15})/i);
  const customerGstin = grab(/(?:customer\s*gstin|party\s*gstin|client\s*gstin)\s*[:\-]\s*([0-9A-Z]{15})/i);
  const fallbackGstin = grab(/\bgstin\s*[:\-]\s*([0-9A-Z]{15})/i);

  portal.customerGst = customerGstin || fallbackGstin;
  portal.state = grab(/(?:place\s*of\s*supply|pos\s*state|state\s*code|state)\s*[:\-]\s*([A-Za-z0-9 \-]{2,40})/i);
  portal.paymentStatus = grab(/(?:refund\s*status|status)\s*[:\-]\s*([A-Za-z _\-]{2,30})/i);
  portal.paymentMedium = grab(/(?:payment\s*mode|payment\s*method)\s*[:\-]\s*([A-Za-z0-9 _\-\/]{2,40})/i);
  portal.bankReference = grab(/(?:bank\s*reference|utr|transaction\s*ref|cheque\s*no)\s*[:\-]\s*([A-Za-z0-9\-_\/]{3,60})/i);
  portal.sourcePlatform = grab(/source\s*platform\s*[:\-]\s*([A-Za-z0-9 _\-]{2,40})/i);
  portal.targetPlatform = grab(/target\s*platform\s*[:\-]\s*([A-Za-z0-9 _\-]{2,40})/i);
  portal.description = params.fileName;

  const explicitDocType = grab(/document\s*type\s*[:\-]\s*([A-Za-z _\-]{2,30})/i);
  const subjectText = grab(/subject\s*[:\-]\s*([^\n]+)/i) ?? '';
  const inferredDocType = explicitDocType
    ? normalizeDocumentType(explicitDocType)
    : /credit\s*note|cancellation\s*note/i.test(text)
      ? 'CREDIT_NOTE'
      : /\brefund\b/i.test(subjectText)
        ? 'REFUND'
        : /\breceipt\b/i.test(subjectText)
          ? 'RECEIPT'
          : /\bexpense\b/i.test(subjectText)
            ? 'EXPENSE'
            : /\bvoucher\b/i.test(subjectText)
              ? 'VOUCHER'
              : 'INVOICE';

  const commission = grabNum(/commission\s*[:\-]\s*([₹RsINRUSDADEURGBP,.\s0-9()\-]+)/i);

  const extraFields: Record<string, string | number | null> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const m = rawLine.match(/^([A-Za-z][A-Za-z0-9 _\/\-]{1,40})\s*[:\-]\s*(.+)$/);
    if (!m) continue;
    const key = m[1].trim();
    const val = m[2].trim();
    if (!val || KNOWN_EMAIL_KV_PREFIXES.has(key.toLowerCase())) continue;
    extraFields[key] = val.slice(0, 300);
  }
  portal.extraFields = extraFields;

  const supplierHint = `${text.slice(0, 800)}`;
  const currencyMatch = text.match(/\b(USD|AED|EUR|GBP|SGD|INR)\b/i);
  const detectedCurrency = currencyMatch ? currencyMatch[1].toUpperCase() : 'INR';

  return portalBookingToExtractedInvoice({
    portal,
    agencyStateCode,
    overrideServiceFee,
    hintSupplier: supplierHint,
    hintSourcePlatform: portal.sourcePlatform || supplierHint,
    hintTargetPlatform: portal.targetPlatform,
    hintFallbackFileName: params.fileName,
    hintAirline: portal.airlineCode,
    hintGstin: supplierGstin || fallbackGstin,
    hintCustomerGstin: customerGstin,
    hintCustomerName: portal.customerName,
    hintPosState: portal.state,
    hintDocumentType: inferredDocType,
    hintCurrency: detectedCurrency,
    hintCommission: commission,
    hintRefundStatus: portal.paymentStatus,
    hintDueDate: portal.dueDate,
    hintPaymentMode: portal.paymentMedium,
    hintBankReference: portal.bankReference,
  });
}
