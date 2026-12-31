import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  createEmptyPortalBookingRow,
  PORTAL_NUMERIC_FIELDS,
  type PortalBookingRow,
} from '../../types/booking';
import type { ExtractedInvoiceData } from '../../types/domain';
import {
  parseDocumentWithGemini,
  parseEmailConfirmationText,
  parseMessyRowsWithGemini,
  parseSafeNumber,
  portalBookingToExtractedInvoice,
  toNullableString,
} from './geminiParser';

type PortalFieldKey = keyof Omit<PortalBookingRow, 'extraFields'>;

/**
 * Aggressive header normalizer: lowercases and strips whitespace, underscores, hyphens, and punctuation.
 * Example: "Booking ID", "booking_id", "BOOKING-ID" -> "bookingid"
 */
export function normalizeHeaderKey(header: string): string {
  return String(header ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

const PORTAL_FIELD_ALIASES: Record<PortalFieldKey, string[]> = {
  // Booking & Reseller Details
  bookingId: ['bookingid', 'bkid', 'tripid', 'orderid', 'refid', 'bookingrefid'],
  bookingType: ['bookingtype', 'vouchertype', 'txntype', 'documenttype', 'doctype', 'type'],
  bookingTypes: ['bookingtypes', 'txntypes'],
  bookingDate: ['bookingdate', 'invoicedate', 'invdate', 'billdate', 'issuedate', 'docdate', 'date'],
  bookingTime: ['bookingtime', 'issuetime', 'time'],
  cardGenerationDate: ['cardgenerationdate', 'cardgendate', 'cartgenerationdate', 'generationdate'],
  cardGenerationTime: ['cardgenerationtime', 'cardgentime', 'cartgenerationtime', 'generationtime'],
  dateSystem: ['datesystem', 'systemdate', 'sysdate'],
  status: ['status', 'bookingstatus', 'ticketstatus', 'refundstatus'],
  productName: ['productname', 'product', 'service'],
  description: ['description', 'remarks', 'narration', 'details', 'note', 'portal', 'supplier', 'suppliername', 'vendor', 'source'],
  channelType: ['channeltype', 'channel', 'bookingchannel', 'sourcechannel'],
  loginUsername: ['loginusername', 'username', 'userid', 'bookedby', 'loginid'],
  resellerId: ['resellerid', 'agentid', 'agencyid', 'subagentid'],
  resellerName: ['resellername', 'agentname', 'agencyname', 'subagentname'],
  resellerEmail: ['reselleremail', 'agentemail', 'agencyemail'],
  resellerCity: ['resellercity', 'agentcity', 'city'],
  state: ['state', 'placeofsupply', 'pos', 'statecode', 'posstate', 'resellerstate'],
  resellerCountry: ['resellercountry', 'agentcountry', 'country'],

  // Document & Identifiers
  invoiceId: ['invoiceid', 'invoiceno', 'invoicenumber', 'invno', 'billno', 'billnumber', 'voucherno', 'documentnumber', 'documentno', 'docno', 'docnumber', 'creditnoteno', 'cnno'],
  documentId: ['documentid', 'docid', 'creditnoteid', 'voucherid'],
  pnr: ['pnr', 'airlinepnr', 'bookingref', 'recordlocator', 'pnrno'],
  gds: ['gds', 'gdspnr', 'suppliergds', 'crs'],
  pnrTicketNumber: ['pnrticketnumber', 'ticketnumber', 'ticketno', 'eticket', 'tktno', 'ticket', 'eticketno', 'pnrticketno'],
  emtNumber: ['emtnumber', 'emtno', 'emdnumber', 'emdno', 'mconumber'],
  amendmentId: ['amendmentid', 'amdid', 'reissueid', 'refundid'],
  amendmentType: ['amendmenttype', 'amdtype'],
  amendmentDate: ['amendmentdate', 'amddate'],

  // Flight & Route Info
  origin: ['origin', 'from', 'fromairport', 'departureairport', 'src'],
  destination: ['destination', 'to', 'toairport', 'arrivalairport', 'dest'],
  destinationCountry: ['destinationcountry', 'destcountry'],
  tripType: ['triptype', 'journeytype', 'onewayroundtrip'],
  airlineCode: ['airlinecode', 'carrier', 'airlinename', 'airline', 'flightcarrier'],
  flightNumber: ['flightnumber', 'flightno', 'fltno', 'flight'],
  departureDate: ['departuredate', 'depdate', 'traveldate', 'journeydate', 'onwarddate'],
  departureTime: ['departuretime', 'deptime'],
  arrivalDate: ['arrivaldate', 'arrdate'],
  arrivalTime: ['arrivaltime', 'arrtime'],
  daysToTravel: ['daystotravel', 'leadtime', 'dtt'],
  cabinClass: ['cabinclass', 'cabin', 'travelclass'],
  bookingClass: ['bookingclass', 'rbd', 'fareclass', 'class'],
  fareType: ['faretype', 'farefamily', 'farebasis', 'refundable'],
  od: ['od', 'sector', 'route', 'itinerary', 'origindest', 'fromto'],

  // Passenger & Contact
  passengerName: ['passengername', 'passenger', 'paxname', 'pax', 'guest', 'traveller', 'customer', 'customername'],
  customerEmailId: ['customeremailid', 'customeremail', 'paxemail', 'email', 'emailid'],
  customerContactNumber: ['customercontactnumber', 'customercontact', 'contactnumber', 'phone', 'mobile', 'paxmobile', 'paxphone'],
  customerGst: ['customergst', 'customergstin', 'paxgst', 'gstin', 'suppliergstin', 'vendorgstin', 'gstno'],

  // Payment & Refund
  paymentMedium: ['paymentmedium', 'paymentmode', 'paymode', 'paymentmethod'],
  paymentStatus: ['paymentstatus', 'paystatus', 'settlementstatus'],
  paymentFee: ['paymentfee', 'pgfee', 'gatewayfee', 'conveniencecharge'],
  credit: ['credit', 'creditamount'],
  creditShell: ['creditshell', 'shellamount'],
  amountRefundable: ['amountrefundable', 'refundableamount', 'refundamount'],
  bookingAmount: ['bookingamount', 'finalbillamount', 'finalbill', 'totalamount', 'grandtotal', 'netamount', 'billamount', 'invoicetotal', 'payable', 'total'],
  totalRefundable: ['totalrefundable', 'totalrefund'],
  bookingCharges: ['bookingcharges', 'servicecharge', 'handlingcharge'],

  // Fare & Add-ons
  baseFare: ['basefare', 'basicfare', 'basic', 'airfare', 'fare'],
  totalFare: ['totalfare', 'faretotal'],
  grossFare: ['grossfare', 'grossamount'],
  netFare: ['netfare', 'suppliernetfare', 'costfare'],
  netFareWithMarkup: ['netfarewithmarkup', 'netwithmarkup', 'farewithmarkup'],
  mealPrice: ['mealprice', 'meal', 'mealcharge', 'ssr_meal'],
  seatPrice: ['seatprice', 'seat', 'seatcharge', 'ssr_seat'],
  baggagePrice: ['baggageprice', 'baggage', 'baggagecharge', 'ssr_baggage'],
  managementFee: ['managementfee', 'mgmtfee', 'servicefee', 'conveniencefee', 'handlingfee', 'agencyfee', 'fee'],
  supplierAmendmentFee: ['supplieramendmentfee', 'supplieramdfee', 'airlinepenalty'],
  resellerAmendmentFee: ['reselleramendmentfee', 'reselleramdfee', 'agencyamendmentfee'],

  // Taxes Breakdown
  payTax: ['paytax', 'payabletax'],
  yqyr: ['yqyr', 'yq', 'yr', 'fuelsurcharge'],
  taxable: ['taxable', 'taxableamount', 'taxablevalue'],
  taf: ['taf'],
  taxes: ['taxes', 'taxtotal', 'totaltax', 'airlinetax', 'othertaxes', 'tax'],
  others: ['others', 'othertax', 'misc'],
  rcf: ['rcf'],
  rc: ['rc'],
  paf: ['paf'],
  psf: ['psf'],
  udf: ['udf'],
  jn: ['jn', 'k3'],
  oboc: ['oboc', 'ob', 'oc'],
  sbc: ['sbc'],
  kkc: ['kkc'],

  // GST Breakdown
  gst: ['gst', 'gstamount', 'totalgst', 'taxgst'],
  cgst: ['cgst', 'cgstamount', 'cgst9'],
  sgst: ['sgst', 'sgstamount', 'sgst9'],
  igst: ['igst', 'igstamount', 'igst18'],
  ugst: ['ugst', 'utgst', 'ugstamount'],
  airlineGst: ['airlinegst', 'carriergst', 'k3gst'],
  taxToGst: ['taxtogst'],
  fromGst: ['fromgst'],

  // Discounts & TDS
  grossDiscount: ['grossdiscount', 'discount', 'plb', 'disc', 'rebate'],
  tds: ['tds', 'tdsamount'],
  netDiscount: ['netdiscount'],
  pointsDiscount: ['pointsdiscount', 'rewarddiscount', 'loyaltydiscount'],
};

const ALIAS_LOOKUP = new Map<string, PortalFieldKey>();
for (const [field, aliases] of Object.entries(PORTAL_FIELD_ALIASES) as [PortalFieldKey, string[]][]) {
  ALIAS_LOOKUP.set(normalizeHeaderKey(field), field);
  for (const alias of aliases) {
    const key = normalizeHeaderKey(alias);
    if (!ALIAS_LOOKUP.has(key)) {
      ALIAS_LOOKUP.set(key, field);
    }
  }
}

const NUMERIC_FIELD_SET = new Set<PortalFieldKey>(PORTAL_NUMERIC_FIELDS);

function resolvePortalField(rawHeader: string): PortalFieldKey | null {
  const key = normalizeHeaderKey(rawHeader);
  if (!key) return null;
  const exact = ALIAS_LOOKUP.get(key);
  if (exact) return exact;
  return null;
}

function toExtraValue(raw: unknown): string | number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const text = String(raw).trim();
  if (!text) return null;
  return text.length > 300 ? text.slice(0, 300) : text;
}

function isRowEmpty(row: Record<string, unknown>): boolean {
  return Object.values(row).every(
    (v) => v === null || v === undefined || String(v).trim() === ''
  );
}

export interface DeterministicParseResult {
  matched: boolean;
  matchedColumnCount: number;
  records: ExtractedInvoiceData[];
  portalRows: PortalBookingRow[];
  headers: string[];
}

/**
 * Maps a single raw CSV/Excel object into the full PortalBookingRow schema.
 * - Matches headers case-insensitively without spaces/underscores/hyphens/punctuation.
 * - Defaults absent strings to null and absent numbers to 0 (never NaN/undefined).
 * - Preserves every unrecognized non-empty column in extraFields.
 */
export function mapRowToPortalBooking(
  row: Record<string, unknown>,
  headerMap: Map<string, PortalFieldKey | null>
): PortalBookingRow {
  const portal = createEmptyPortalBookingRow();
  const extraFields: Record<string, string | number | null> = {};

  for (const [origHeader, rawVal] of Object.entries(row)) {
    const field = headerMap.get(origHeader) ?? null;
    if (field) {
      if (NUMERIC_FIELD_SET.has(field)) {
        (portal as unknown as Record<string, number>)[field] = parseSafeNumber(rawVal);
      } else {
        const strVal = toNullableString(rawVal);
        // Keep first non-null value if multiple aliased columns exist
        const currentVal = (portal as unknown as Record<string, string | null>)[field];
        if (strVal !== null && currentVal === null) {
          (portal as unknown as Record<string, string | null>)[field] = strVal;
        }
      }
    } else if (origHeader.trim().length > 0) {
      const cleaned = toExtraValue(rawVal);
      if (cleaned !== null) {
        extraFields[origHeader.trim()] = cleaned;
      }
    }
  }

  portal.extraFields = extraFields;
  return portal;
}

/**
 * Flexible deterministic parser for Tripjack / TBO / Akbar / Riya CSV & Excel reports.
 * NEVER throws "missing column" or rejects partial spreadsheets — maps whatever columns exist,
 * fills safe null / 0 defaults, and preserves all extra columns in `extraFields`.
 */
export function parseTabularRowsDeterministically(
  rows: Record<string, unknown>[],
  agencyStateCode: string,
  overrideServiceFee?: number
): DeterministicParseResult {
  const nonEmptyRows = rows.filter((r) => r && typeof r === 'object' && !isRowEmpty(r));
  if (nonEmptyRows.length === 0) {
    return { matched: false, matchedColumnCount: 0, records: [], portalRows: [], headers: [] };
  }

  // Collect union of all headers across rows so sparse/jagged sheets never lose columns
  const headerSet = new Set<string>();
  for (const row of nonEmptyRows) {
    for (const k of Object.keys(row)) {
      if (k.trim().length > 0) headerSet.add(k);
    }
  }
  const headers = Array.from(headerSet);

  const headerMap = new Map<string, PortalFieldKey | null>();
  let matchedColumnCount = 0;
  for (const h of headers) {
    const resolved = resolvePortalField(h);
    headerMap.set(h, resolved);
    if (resolved) matchedColumnCount++;
  }

  // Only treat as completely unstructured (requiring server-side reading) if ZERO known columns matched
  if (matchedColumnCount === 0) {
    return { matched: false, matchedColumnCount: 0, records: [], portalRows: [], headers };
  }

  const portalRows: PortalBookingRow[] = [];
  const records: ExtractedInvoiceData[] = [];

  for (let idx = 0; idx < nonEmptyRows.length; idx++) {
    const portal = mapRowToPortalBooking(nonEmptyRows[idx], headerMap);
    portalRows.push(portal);

    records.push(
      portalBookingToExtractedInvoice({
        portal,
        agencyStateCode,
        overrideServiceFee,
        rowIndex: idx,
      })
    );
  }

  return {
    matched: records.length > 0,
    matchedColumnCount,
    records,
    portalRows,
    headers,
  };
}

function getFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

export interface RoutedFileOutput {
  records: ExtractedInvoiceData[];
  extractionMode: 'GEMINI_AI' | 'TABULAR_DIRECT';
}

/**
 * Smart File Router:
 * - CSV / XLSX / XLS: Parsed locally using normalized alias matching, preserving extraFields and never rejecting partial sheets.
 * - Falls back to server-side document reading only for PDFs, images, or completely unrecognized layouts.
 */
export async function routeAndExtractFile(params: {
  fileName: string;
  mimeType: string;
  fileBase64: string;
  agencyStateCode: string;
  overrideServiceFee?: number;
}): Promise<RoutedFileOutput> {
  const ext = getFileExtension(params.fileName);
  const mime = params.mimeType.toLowerCase();

  // Route 1: PDFs & Images -> server-side document reading
  if (
    ext === 'pdf' ||
    ext === 'png' ||
    ext === 'jpg' ||
    ext === 'jpeg' ||
    ext === 'webp' ||
    mime === 'application/pdf' ||
    mime.startsWith('image/')
  ) {
    const resolvedMime =
      ext === 'pdf'
        ? 'application/pdf'
        : ext === 'png'
          ? 'image/png'
          : ext === 'webp'
            ? 'image/webp'
            : mime.startsWith('image/')
              ? mime
              : 'image/jpeg';

    const record = await parseDocumentWithGemini({
      fileName: params.fileName,
      mimeType: resolvedMime,
      fileBase64: params.fileBase64,
      agencyStateCode: params.agencyStateCode,
      overrideServiceFee: params.overrideServiceFee,
    });
    return { records: [record], extractionMode: 'GEMINI_AI' };
  }

  // Route 2: CSV -> flexible local mapping (only falls back if zero headers matched)
  if (ext === 'csv' || mime === 'text/csv') {
    const csvText = Buffer.from(params.fileBase64, 'base64').toString('utf8');
    const parsed = Papa.parse<Record<string, unknown>>(csvText, {
      header: true,
      skipEmptyLines: 'greedy',
    });
    const rows = (parsed.data ?? []).filter((r) => r && typeof r === 'object' && !isRowEmpty(r));
    if (rows.length === 0) {
      return { records: [], extractionMode: 'TABULAR_DIRECT' };
    }
    const det = parseTabularRowsDeterministically(
      rows,
      params.agencyStateCode,
      params.overrideServiceFee
    );
    if (det.matched) {
      return { records: det.records, extractionMode: 'TABULAR_DIRECT' };
    }
    const headers = det.headers.length ? det.headers : parsed.meta.fields ?? [];
    const fallbackRecords = await parseMessyRowsWithGemini({
      fileName: params.fileName,
      headers,
      rows,
      agencyStateCode: params.agencyStateCode,
      overrideServiceFee: params.overrideServiceFee,
    });
    return { records: fallbackRecords, extractionMode: 'GEMINI_AI' };
  }

  // Route 3: Excel (.xlsx / .xls) -> flexible local mapping (only falls back if zero headers matched)
  if (
    ext === 'xlsx' ||
    ext === 'xls' ||
    mime.includes('spreadsheetml') ||
    mime === 'application/vnd.ms-excel'
  ) {
    const buffer = Buffer.from(params.fileBase64, 'base64');
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return { records: [], extractionMode: 'TABULAR_DIRECT' };
    }
    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils
      .sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
      .filter((r) => r && typeof r === 'object' && !isRowEmpty(r));
    if (rows.length === 0) {
      return { records: [], extractionMode: 'TABULAR_DIRECT' };
    }

    const det = parseTabularRowsDeterministically(
      rows,
      params.agencyStateCode,
      params.overrideServiceFee
    );
    if (det.matched) {
      return { records: det.records, extractionMode: 'TABULAR_DIRECT' };
    }
    const fallbackRecords = await parseMessyRowsWithGemini({
      fileName: params.fileName,
      headers: det.headers,
      rows,
      agencyStateCode: params.agencyStateCode,
      overrideServiceFee: params.overrideServiceFee,
    });
    return { records: fallbackRecords, extractionMode: 'GEMINI_AI' };
  }

  // Route 4: Email confirmations (.eml / .txt) -> clean local text extraction
  if (ext === 'eml' || ext === 'txt' || mime === 'message/rfc822' || mime === 'text/plain') {
    const emailText = Buffer.from(params.fileBase64, 'base64').toString('utf8');
    if (!emailText.trim()) {
      return { records: [], extractionMode: 'TABULAR_DIRECT' };
    }
    const record = parseEmailConfirmationText({
      fileName: params.fileName,
      text: emailText,
      agencyStateCode: params.agencyStateCode,
      overrideServiceFee: params.overrideServiceFee,
    });
    return { records: [record], extractionMode: 'TABULAR_DIRECT' };
  }

  throw new Error(
    `Unsupported file format for "${params.fileName}". Please upload PDF, CSV, Excel (.xlsx/.xls), PNG, JPG, or Email (.eml/.txt).`
  );
}
