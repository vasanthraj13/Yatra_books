import { GoogleGenAI } from '@google/genai';
import {
  createEmptyPortalBookingRow,
  PORTAL_NUMERIC_FIELDS,
  PORTAL_STRING_FIELDS,
  type PortalBookingRow,
} from '../../types/booking';
import type {
  DocumentType,
  ExtractedInvoiceData,
  RefundStatus,
  SupplierPortal,
  TaxItem,
} from '../../types/domain';
import { extractStateCodeFromGstin, roundPaise } from '../calculations/gstCalculator';

const NULLABLE_STR = { type: ['string', 'null'] };
const NUM_FIELD = { type: 'number' };

/**
 * Full structured JSON schema matching PortalBookingRow for server-side PDF/Image and unstructured spreadsheet reading.
 * Absent/unreadable string fields default to null and absent numeric fields default to 0.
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
    invoiceId: NULLABLE_STR,
    documentId: NULLABLE_STR,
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

    // Passenger & Contact
    passengerName: NULLABLE_STR,
    customerEmailId: NULLABLE_STR,
    customerContactNumber: NULLABLE_STR,
    customerGst: NULLABLE_STR,

    // Payment & Refund
    paymentMedium: NULLABLE_STR,
    paymentStatus: NULLABLE_STR,
    paymentFee: NUM_FIELD,
    credit: NUM_FIELD,
    creditShell: NUM_FIELD,
    amountRefundable: NUM_FIELD,
    bookingAmount: NUM_FIELD,
    totalRefundable: NUM_FIELD,
    bookingCharges: NUM_FIELD,

    // Fare & Add-ons
    baseFare: NUM_FIELD,
    totalFare: NUM_FIELD,
    grossFare: NUM_FIELD,
    netFare: NUM_FIELD,
    netFareWithMarkup: NUM_FIELD,
    mealPrice: NUM_FIELD,
    seatPrice: NUM_FIELD,
    baggagePrice: NUM_FIELD,
    managementFee: NUM_FIELD,
    supplierAmendmentFee: NUM_FIELD,
    resellerAmendmentFee: NUM_FIELD,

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

    // Optional hints for existing portal/supplier detection
    supplierName: NULLABLE_STR,
    airline: NULLABLE_STR,
    supplierGstin: NULLABLE_STR,
    placeOfSupplyStateCode: NULLABLE_STR,
  },
};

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
  // Remove ₹, Rs, INR, commas, spaces, and stray symbols while keeping digits, dot, and minus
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

export function normalizeSupplier(raw: unknown): SupplierPortal {
  const text = String(raw ?? '').trim().toLowerCase();
  if (text.includes('tbo')) return 'TBO';
  if (text.includes('akbar')) return 'Akbar';
  if (text.includes('riya')) return 'Riya';
  if (text.includes('makemytrip') || text.includes('mmt')) return 'MakeMyTrip';
  if (text.includes('tripjack') || text.includes('tj')) return 'Tripjack';
  return 'Other';
}

export function normalizeDocumentType(raw: unknown): DocumentType {
  const text = String(raw ?? '').trim().toUpperCase();
  if (text === 'CREDIT_NOTE' || text.includes('CREDIT') || text === 'CN' || text.includes('CANCELLATION')) {
    return 'CREDIT_NOTE';
  }
  if (text === 'REFUND' || text.includes('REFUND')) return 'REFUND';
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

export function normalizeDateString(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text) return new Date().toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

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

  return new Date().toISOString().slice(0, 10);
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

  if (row.extraFields && raw.extraFields && typeof raw.extraFields === 'object') {
    const extras: Record<string, string | number | null> = {};
    for (const [k, v] of Object.entries(raw.extraFields as Record<string, unknown>)) {
      if (typeof v === 'number') {
        extras[k] = Number.isFinite(v) ? v : 0;
      } else {
        extras[k] = toNullableString(v, 300);
      }
    }
    row.extraFields = extras;
  }

  return row;
}

/**
 * Builds tax line items from the granular PortalBookingRow tax fields.
 */
function buildTaxItemsFromPortalRow(p: PortalBookingRow): { items: TaxItem[]; total: number } {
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

  const summed = roundPaise(items.reduce((acc, i) => acc + i.amount, 0));
  const explicit = roundPaise(Math.abs(p.taxes));
  const total = explicit > 0 ? explicit : summed;

  if (items.length === 0 && total > 0) {
    items.push({ name: 'Taxes', amount: total });
  }
  return { items, total };
}

/**
 * Maps a full PortalBookingRow into the core ExtractedInvoiceData shape used by
 * the GST calculator, duplicate guard, ledger table, Finbook CSV, and WhatsApp billing.
 * Never rejects partial records — safely synthesizes readable fallback identifiers when absent.
 */
export function portalBookingToExtractedInvoice(params: {
  portal: PortalBookingRow;
  agencyStateCode: string;
  overrideServiceFee?: number;
  hintSupplier?: string | null;
  hintAirline?: string | null;
  hintGstin?: string | null;
  hintPosState?: string | null;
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

  const docTypeRaw = [portal.amendmentType, portal.bookingType, portal.bookingTypes, portal.status]
    .filter(Boolean)
    .join(' ');
  const docType: DocumentType =
    portal.totalRefundable > 0 || portal.amountRefundable > 0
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

  const supplierHint = [
    params.hintSupplier,
    portal.channelType,
    portal.resellerName,
    portal.description,
    portal.invoiceId,
    portal.documentId,
  ]
    .filter(Boolean)
    .join(' ');

  const supplierGstin = (params.hintGstin || portal.customerGst || '')
    .trim()
    .toUpperCase()
    .slice(0, 15);

  const rawPos = (params.hintPosState || portal.state || '').trim();
  const placeOfSupplyStateCode = /^[0-9]{1,2}$/.test(rawPos)
    ? rawPos.padStart(2, '0')
    : supplierGstin
      ? extractStateCodeFromGstin(supplierGstin)
      : agencyStateCode.padStart(2, '0');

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

  const commission = Math.abs(portal.netFareWithMarkup - portal.netFare);

  const hasExtras = portal.extraFields && Object.keys(portal.extraFields).length > 0;

  return {
    date: normalizeDateString(portal.bookingDate || portal.cardGenerationDate || portal.amendmentDate),
    documentNumber: docNumber.slice(0, 100),
    documentType: docType,
    ticketNumber: ticketNumber.slice(0, 80),
    pnr: (portal.pnr || 'NA').trim().toUpperCase().slice(0, 20),
    passengerName: (portal.passengerName || 'Passenger').trim().slice(0, 120),
    passengerEmail: portal.customerEmailId ?? null,
    sector: sector.trim().toUpperCase().slice(0, 32),
    airline: airline.trim().slice(0, 80),
    supplierName: normalizeSupplier(supplierHint),
    supplierGstin,
    placeOfSupplyStateCode,
    basicFare: roundPaise(Math.abs(portal.baseFare)),
    taxes: taxBundle.items,
    taxesTotal: taxBundle.total,
    discount: roundPaise(discount),
    commission: roundPaise(commission),
    serviceFee,
    extractedGstAmount: roundPaise(extractedGstAmount),
    extractedCgst: roundPaise(cgst),
    extractedSgst: roundPaise(sgst),
    extractedIgst: roundPaise(igst),
    extractedFinalBillAmount: roundPaise(finalAmount),
    refundStatus: normalizeRefundStatus(portal.paymentStatus || portal.status, docType),
    portalDetails: portal,
    extraFields: hasExtras ? portal.extraFields : undefined,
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
  // If already in full PortalBookingRow shape (no legacy basicFare field)
  if (!('basicFare' in raw) && ('baseFare' in raw || 'bookingId' in raw || 'invoiceId' in raw)) {
    const portal = sanitizePortalBookingRow(raw);
    return portalBookingToExtractedInvoice({
      portal,
      agencyStateCode,
      overrideServiceFee,
      hintSupplier: toNullableString(raw.supplierName),
      hintAirline: toNullableString(raw.airline),
      hintGstin: toNullableString(raw.supplierGstin),
      hintPosState: toNullableString(raw.placeOfSupplyStateCode),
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

  const summedTaxes = taxes.reduce((acc, item) => acc + item.amount, 0);
  const taxesTotal = normalizePositiveAmount(raw.taxesTotal) || roundPaise(summedTaxes);

  const supplierGstin = String(raw.supplierGstin ?? '').trim().toUpperCase().slice(0, 15);
  const rawPos = String(raw.placeOfSupplyStateCode ?? '').trim();
  const placeOfSupplyStateCode = /^[0-9]{1,2}$/.test(rawPos)
    ? rawPos.padStart(2, '0')
    : supplierGstin
      ? extractStateCodeFromGstin(supplierGstin)
      : agencyStateCode.padStart(2, '0');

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

  return {
    date: normalizeDateString(raw.date),
    documentNumber: String(raw.documentNumber ?? '').trim().slice(0, 100),
    documentType: docType,
    ticketNumber: String(raw.ticketNumber ?? '').trim().slice(0, 80),
    pnr: String(raw.pnr ?? '').trim().toUpperCase().slice(0, 20),
    passengerName: String(raw.passengerName ?? 'Passenger').trim().slice(0, 120),
    sector: String(raw.sector ?? '').trim().toUpperCase().slice(0, 32),
    airline: String(raw.airline ?? 'Airline').trim().slice(0, 80),
    supplierName: normalizeSupplier(raw.supplierName),
    supplierGstin,
    placeOfSupplyStateCode,
    basicFare: normalizePositiveAmount(raw.basicFare),
    taxes,
    taxesTotal,
    discount: normalizePositiveAmount(raw.discount),
    commission: normalizePositiveAmount(raw.commission),
    serviceFee,
    extractedGstAmount: normalizePositiveAmount(raw.extractedGstAmount),
    extractedCgst: normalizePositiveAmount(raw.extractedCgst),
    extractedSgst: normalizePositiveAmount(raw.extractedSgst),
    extractedIgst: normalizePositiveAmount(raw.extractedIgst),
    extractedFinalBillAmount: normalizePositiveAmount(raw.extractedFinalBillAmount),
    refundStatus: normalizeRefundStatus(raw.refundStatus, docType),
    extraFields: extraFields && Object.keys(extraFields).length > 0 ? extraFields : undefined,
  };
}

/**
 * Extracts the full B2B travel portal booking schema from a PDF or image using Gemini on the server.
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

  const systemInstruction = [
    'You read Indian B2B travel agency invoices and booking reports (Tripjack, TBO, Akbar Travels, Riya Travel).',
    'Extract every available field into the exact JSON structure provided.',
    'Do NOT fail or omit a booking if fields are missing — set missing/unreadable string fields to null and missing/unreadable numeric fields to 0.',
    'Strip currency symbols (₹, INR, Rs.) and commas from all numeric amounts.',
    'Separate baseFare from tax breakdown fields (yqyr, udf, psf, jn, oboc, taf, rcf, rc, paf, sbc, kkc, payTax, others) and managementFee.',
    'Capture GST breakdown fields (gst, cgst, sgst, igst, ugst, airlineGst, taxToGst, fromGst) and discounts/TDS (grossDiscount, tds, netDiscount, pointsDiscount).',
    'Also detect supplierName (Tripjack/TBO/Akbar/Riya/Other), airline, supplierGstin, and 2-digit Indian placeOfSupplyStateCode when visible.',
  ].join(' ');

  const response = await ai.interactions.create({
    model: 'gemini-helium',
    store: false,
    system_instruction: systemInstruction,
    input: [
      {
        type: blockType,
        mime_type: params.mimeType,
        data: params.fileBase64,
      } as { type: 'document' | 'image'; mime_type: string; data: string },
      {
        type: 'text',
        text: `Extract all available booking, fare, tax, GST, discount, and refund details from ${params.fileName}. Use null for missing strings and 0 for missing numbers.`,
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

  const portal = sanitizePortalBookingRow(parsed);
  return portalBookingToExtractedInvoice({
    portal,
    agencyStateCode: params.agencyStateCode,
    overrideServiceFee: params.overrideServiceFee,
    hintSupplier: toNullableString(parsed.supplierName),
    hintAirline: toNullableString(parsed.airline),
    hintGstin: toNullableString(parsed.supplierGstin),
    hintPosState: toNullableString(parsed.placeOfSupplyStateCode),
  });
}

/**
 * Fallback parser for completely unstructured spreadsheets where no standard column headers matched locally.
 * Maps available data into the full PortalBookingRow schema with null/0 defaults.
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

  const systemInstruction = [
    'You normalize unstructured Indian travel agency spreadsheets (Tripjack, TBO, Akbar, Riya) into the exact JSON booking array schema.',
    'Never fail for missing columns — default missing strings to null and missing numeric amounts to 0.',
    'Strip currency symbols (₹) and commas from numeric values.',
    'Map every non-empty booking row.',
  ].join(' ');

  const response = await ai.interactions.create({
    model: 'gemini-helium',
    store: false,
    system_instruction: systemInstruction,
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
    .map((item, idx) => {
      const portal = sanitizePortalBookingRow(item);
      return portalBookingToExtractedInvoice({
        portal,
        agencyStateCode: params.agencyStateCode,
        overrideServiceFee: params.overrideServiceFee,
        hintSupplier: toNullableString(item.supplierName),
        hintAirline: toNullableString(item.airline),
        hintGstin: toNullableString(item.supplierGstin),
        hintPosState: toNullableString(item.placeOfSupplyStateCode),
        rowIndex: idx,
      });
    });
}

/**
 * Deterministic fallback for email booking confirmations (.eml / .txt) when AI key is unavailable
 * or for clean structured text emails with recognizable key: value lines.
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
  portal.invoiceId = grab(/(?:invoice|document|voucher|bill)\s*(?:no|number|id|#)?\s*[:\-]\s*([A-Z0-9\/\-_]+)/i);
  portal.bookingId = grab(/booking\s*(?:id|ref|reference)\s*[:\-]\s*([A-Z0-9\/\-_]+)/i);
  portal.pnr = grab(/(?:pnr|record\s*locator)\s*[:\-]\s*([A-Z0-9]{5,8})/i);
  portal.pnrTicketNumber = grab(/(?:ticket|e[\-\s]?ticket)\s*(?:no|number|#)?\s*[:\-]\s*([0-9\-]{8,20})/i);
  portal.passengerName = grab(/(?:passenger|traveller|guest|pax)\s*(?:name)?\s*[:\-]\s*([A-Za-z .'\-]{2,80})/i);
  portal.customerEmailId = grab(/(?:passenger\s*email|customer\s*email|to)\s*[:\-]\s*([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/i);
  portal.airlineCode = grab(/airline\s*[:\-]\s*([A-Za-z0-9 ]{2,40})/i);
  portal.od = grab(/(?:sector|route)\s*[:\-]\s*([A-Z]{3}\s*[\-\/]\s*[A-Z]{3})/i)?.replace(/\s+/g, '').replace('/', '-') ?? null;
  portal.bookingDate = grab(/(?:date|invoice\s*date|booking\s*date)\s*[:\-]\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i);
  portal.baseFare = grabNum(/(?:base\s*fare|basic\s*fare)\s*[:\-]\s*([₹RsINR,.\s0-9()\-]+)/i);
  portal.taxes = grabNum(/(?:airline\s*taxes|taxes|yq\s*\/\s*yr|tax\s*total)\s*[:\-]\s*([₹RsINR,.\s0-9()\-]+)/i);
  portal.managementFee = grabNum(/(?:service\s*fee|management\s*fee|convenience\s*fee)\s*[:\-]\s*([₹RsINR,.\s0-9()\-]+)/i);
  portal.gst = grabNum(/(?:total\s*gst|gst|vat)\s*[:\-]\s*([₹RsINR,.\s0-9()\-]+)/i);
  portal.cgst = grabNum(/cgst\s*[:\-]\s*([₹RsINR,.\s0-9()\-]+)/i);
  portal.sgst = grabNum(/sgst\s*[:\-]\s*([₹RsINR,.\s0-9()\-]+)/i);
  portal.igst = grabNum(/igst\s*[:\-]\s*([₹RsINR,.\s0-9()\-]+)/i);
  portal.grossDiscount = grabNum(/discount\s*[:\-]\s*([₹RsINR,.\s0-9()\-]+)/i);
  portal.bookingAmount = grabNum(/(?:final\s*bill|total\s*amount|grand\s*total|amount\s*paid)\s*[:\-]\s*([₹RsINR,.\s0-9()\-]+)/i);
  portal.description = params.fileName;

  const supplierHint = `${params.fileName} ${text.slice(0, 600)}`;
  const currencyMatch = text.match(/\b(USD|AED|EUR|GBP|SGD|INR)\b/i);
  const detectedCurrency = currencyMatch ? (currencyMatch[1].toUpperCase() as ExtractedInvoiceData['currency']) : 'INR';

  const result = portalBookingToExtractedInvoice({
    portal,
    agencyStateCode,
    overrideServiceFee,
    hintSupplier: supplierHint,
    hintAirline: portal.airlineCode,
  });
  result.currency = detectedCurrency;
  return result;
}

