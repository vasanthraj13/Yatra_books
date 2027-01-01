import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  createEmptyPortalBookingRow,
  PORTAL_NUMERIC_FIELDS,
  type PortalBookingRow,
} from '../../types/booking';
import type { ExtractedInvoiceData, SourcePlatform } from '../../types/domain';
import {
  detectSourcePlatform,
  normalizeDateString,
  parseDocumentWithGemini,
  parseEmailConfirmationText,
  parseEmailTextWithGemini,
  parseMessyRowsWithGemini,
  parseSafeNumber,
  portalBookingToExtractedInvoice,
  sanitizeExtractedInvoice,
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
  bookingId: ['bookingid', 'bkid', 'tripid', 'orderid', 'refid', 'bookingrefid', 'reference'],
  bookingType: ['bookingtype', 'vouchertype', 'txntype', 'documenttype', 'doctype', 'type', 'salepurchase', 'vchtype'],
  bookingTypes: ['bookingtypes', 'txntypes'],
  bookingDate: ['bookingdate', 'invoicedate', 'invdate', 'billdate', 'issuedate', 'docdate', 'txndate', 'expensedate', 'vchdate', 'orderdate', 'date'],
  bookingTime: ['bookingtime', 'issuetime', 'time'],
  cardGenerationDate: ['cardgenerationdate', 'cardgendate', 'cartgenerationdate', 'generationdate'],
  cardGenerationTime: ['cardgenerationtime', 'cardgentime', 'cartgenerationtime', 'generationtime'],
  dateSystem: ['datesystem', 'systemdate', 'sysdate'],
  status: ['status', 'bookingstatus', 'ticketstatus', 'refundstatus', 'invoicestatus'],
  productName: ['productname', 'product', 'service', 'itemname', 'itemproductservice', 'categoryname', 'category'],
  description: ['description', 'remarks', 'narration', 'details', 'note', 'portal', 'supplier', 'suppliername', 'vendor', 'merchant', 'merchantname', 'source', 'itemdescription', 'memo'],
  channelType: ['channeltype', 'channel', 'bookingchannel', 'sourcechannel'],
  loginUsername: ['loginusername', 'username', 'userid', 'bookedby', 'loginid'],
  resellerId: ['resellerid', 'agentid', 'agencyid', 'subagentid', 'clientno', 'partycode', 'distributorid', 'distributorcode', 'outletcode', 'erpcode'],
  resellerName: ['resellername', 'agentname', 'agencyname', 'subagentname'],
  resellerEmail: ['reselleremail', 'agentemail', 'agencyemail'],
  resellerCity: ['resellercity', 'agentcity', 'city'],
  state: ['state', 'placeofsupply', 'pos', 'statecode', 'posstate', 'resellerstate'],
  resellerCountry: ['resellercountry', 'agentcountry', 'country'],

  // Document & Identifiers
  invoiceId: ['invoiceid', 'invoiceno', 'invoicenumber', 'invno', 'billno', 'billnumber', 'voucherno', 'vouchernumber', 'vchbillno', 'documentnumber', 'documentno', 'docno', 'docnumber', 'creditnoteno', 'cnno', 'receiptno', 'orderno', 'refno'],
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

  // Passenger, Party & Contact
  passengerName: ['passengername', 'passenger', 'paxname', 'pax', 'guest', 'traveller'],
  customerName: ['customername', 'partyname', 'partyledgername', 'clientname', 'customer', 'customerref', 'ledgername', 'billedto', 'outletname'],
  customerEmailId: ['customeremailid', 'customeremail', 'paxemail', 'clientemail', 'email', 'emailid'],
  customerContactNumber: ['customercontactnumber', 'customercontact', 'contactnumber', 'phone', 'phoneno', 'mobile', 'paxmobile', 'paxphone'],
  customerGst: ['customergst', 'customergstin', 'partygstin', 'clientgstin', 'gstidentificationnumbergstin', 'paxgst', 'gstin', 'suppliergstin', 'vendorgstin', 'outletgstin', 'gstno'],

  // Payment & Refund
  paymentMedium: ['paymentmedium', 'paymentmode', 'paymode', 'paymentmethod', 'paymenttype'],
  paymentStatus: ['paymentstatus', 'paystatus', 'settlementstatus'],
  bankReference: ['bankreference', 'bankref', 'utr', 'utrno', 'instrumentnumber', 'chequeno', 'transactionref', 'txnref'],
  paymentFee: ['paymentfee', 'pgfee', 'gatewayfee', 'conveniencecharge'],
  credit: ['credit', 'creditamount'],
  creditShell: ['creditshell', 'shellamount'],
  amountRefundable: ['amountrefundable', 'refundableamount', 'refundamount'],
  bookingAmount: ['bookingamount', 'finalbillamount', 'finalbill', 'totalamount', 'grandtotal', 'netamount', 'netamt', 'netbillvalue', 'billamount', 'billamt', 'invoicetotal', 'totalinvoicevalue', 'totalamt', 'subtotal', 'payable', 'paidamount', 'amount', 'total'],
  totalRefundable: ['totalrefundable', 'totalrefund'],
  bookingCharges: ['bookingcharges', 'servicecharge', 'handlingcharge'],

  // Fare & Add-ons
  baseFare: ['basefare', 'basicfare', 'basicamt', 'basic', 'airfare', 'fare', 'taxablevalue', 'taxableamt', 'itemprice', 'itemrate', 'priceunit'],
  totalFare: ['totalfare', 'faretotal'],
  grossFare: ['grossfare', 'grossamount'],
  netFare: ['netfare', 'suppliernetfare', 'costfare'],
  netFareWithMarkup: ['netfarewithmarkup', 'netwithmarkup', 'farewithmarkup'],
  mealPrice: ['mealprice', 'meal', 'mealcharge', 'ssrmeal'],
  seatPrice: ['seatprice', 'seat', 'seatcharge', 'ssrseat'],
  baggagePrice: ['baggageprice', 'baggage', 'baggagecharge', 'ssrbaggage'],
  managementFee: ['managementfee', 'mgmtfee', 'servicefee', 'conveniencefee', 'handlingfee', 'agencyfee', 'fee'],
  supplierAmendmentFee: ['supplieramendmentfee', 'supplieramdfee', 'airlinepenalty'],
  resellerAmendmentFee: ['reselleramendmentfee', 'reselleramdfee', 'agencyamendmentfee'],
  airportCharges: ['airportcharges', 'airportcharge', 'terminalcharges', 'airportfee'],

  // Taxes Breakdown
  payTax: ['paytax', 'payabletax'],
  yqyr: ['yqyr', 'yq', 'yr', 'fuelsurcharge'],
  taxable: ['taxable', 'taxableamount'],
  taf: ['taf'],
  taxes: ['taxes', 'taxtotal', 'totaltax', 'airlinetax', 'airlinetaxes', 'othertaxes', 'tax'],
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
  gst: ['gst', 'gstamount', 'totalgst', 'taxgst', 'itemtaxamount', 'itemtax', 'taxamount', 'vatamount'],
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

  // Accounting Software Metadata
  sourcePlatform: ['sourceplatform', 'platform', 'connector'],
  targetPlatform: ['targetplatform', 'exportplatform', 'targetsystem'],
  dueDate: ['duedate', 'paymentduedate'],
  voucherType: ['vouchertypename'],
  voucherSeries: ['voucherseries', 'vchseries', 'series'],
  ledgerName: ['ledgername', 'accountname'],
  costCenter: ['costcenter', 'matcenter', 'branchcode'],
  hsnSacCode: ['hsnsac', 'hsnsaccode', 'sac', 'saccode', 'hsn'],
};

const COMMISSION_HEADER_KEYS = new Set([
  'commission',
  'agencycommission',
  'comm',
  'commissionearned',
  'commissionamount',
]);

const CURRENCY_HEADER_KEYS = new Set(['currency', 'currencycode', 'curr']);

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

/**
 * Infers source platform deterministically from tabular column signatures and filename hints.
 */
export function detectSourcePlatformFromHeaders(
  headers: string[],
  fileNameHint?: string | null
): SourcePlatform {
  const normalized = new Set(headers.map(normalizeHeaderKey));

  // Signature header sets for accounting / travel platforms
  if (normalized.has('vchseries') || normalized.has('matcenter')) return 'Busy';
  if (normalized.has('vchbillno') && normalized.has('matcenter')) return 'Busy';
  if (
    (normalized.has('distributorid') || normalized.has('distributorcode') || normalized.has('outletcode')) &&
    (normalized.has('outletname') || normalized.has('beatname') || normalized.has('orderno') || normalized.has('netbillvalue'))
  ) {
    return 'Bizom';
  }
  if (normalized.has('partycode') && (normalized.has('vchno') || normalized.has('batch'))) return 'MargERP';
  if (normalized.has('totalinvoicevalue') && normalized.has('partygstin')) return 'myBillBook';
  if (normalized.has('paidamount') && normalized.has('balancedue') && normalized.has('partyname')) return 'Vyapar';
  if (normalized.has('invoiceno') && normalized.has('txndate') && normalized.has('customerref')) return 'QuickBooks';
  if (normalized.has('docnumber') && normalized.has('customerref') && normalized.has('totalamt')) return 'QuickBooks';
  if (normalized.has('expensereport') || (normalized.has('merchantname') && normalized.has('reimbursable'))) {
    return 'ZohoExpense';
  }
  if (normalized.has('invoicestatus') && normalized.has('gstidentificationnumbergstin')) return 'ZohoBooks';
  if (normalized.has('vouchertypename') || normalized.has('partyledgername') || normalized.has('vouchernumber')) {
    return 'TallyPrime';
  }
  if (normalized.has('cartgenerationdate') || normalized.has('bookingtypes') || normalized.has('netfarewithmarkup')) {
    return 'Tripjack';
  }
  if (normalized.has('entrystatus') && normalized.has('finalbillamount') && normalized.has('taxname')) {
    return 'Finbook';
  }
  if (
    normalized.has('doctype') &&
    normalized.has('docno') &&
    (normalized.has('airportcharges') || normalized.has('bankreference') || normalized.has('servicefee'))
  ) {
    return 'TRAACS';
  }
  if (
    normalized.has('clientgstin') &&
    (normalized.has('clientname') || normalized.has('invoiceno') || normalized.has('invoicenumber'))
  ) {
    return 'Refrens';
  }
  if (
    normalized.has('clientemail') &&
    normalized.has('documenttype') &&
    (normalized.has('item') || normalized.has('itemname'))
  ) {
    return 'Refrens';
  }
  if (
    normalized.has('branchcode') &&
    (normalized.has('clientno') ||
      normalized.has('farecode') ||
      (normalized.has('invoiceno') && normalized.has('ticketno')))
  ) {
    return 'Trams';
  }

  return detectSourcePlatform(headers.join(' '), fileNameHint);
}

export interface DeterministicParseResult {
  matched: boolean;
  matchedColumnCount: number;
  records: ExtractedInvoiceData[];
  portalRows: PortalBookingRow[];
  headers: string[];
  detectedPlatform: SourcePlatform;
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
): { portal: PortalBookingRow; commissionHint: number; currencyHint: string | null } {
  const portal = createEmptyPortalBookingRow();
  const extraFields: Record<string, string | number | null> = {};
  let commissionHint = 0;
  let currencyHint: string | null = null;

  for (const [origHeader, rawVal] of Object.entries(row)) {
    const norm = normalizeHeaderKey(origHeader);
    if (COMMISSION_HEADER_KEYS.has(norm)) {
      commissionHint = parseSafeNumber(rawVal);
      continue;
    }
    if (CURRENCY_HEADER_KEYS.has(norm)) {
      currencyHint = toNullableString(rawVal, 10);
      continue;
    }

    const field = headerMap.get(origHeader) ?? null;
    if (field) {
      if (NUMERIC_FIELD_SET.has(field)) {
        (portal as unknown as Record<string, number>)[field] = parseSafeNumber(rawVal);
      } else {
        const strVal = toNullableString(rawVal);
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
  return { portal, commissionHint, currencyHint };
}

/**
 * Flexible deterministic parser for Travel Portal & Accounting CSV/Excel reports:
 * Tripjack, TBO/Trams, Akbar, Riya, MakeMyTrip, Finbook, TRAACS, TallyPrime,
 * Zoho Books, Zoho Expense, QuickBooks, Vyapar, Marg ERP, Busy, myBillBook, Refrens.
 * NEVER throws "missing column" or rejects partial spreadsheets — maps whatever columns exist,
 * fills safe null / 0 defaults, and preserves all extra columns in `extraFields`.
 */
export function parseTabularRowsDeterministically(
  rows: Record<string, unknown>[],
  agencyStateCode: string,
  overrideServiceFee?: number,
  fileNameHint?: string
): DeterministicParseResult {
  const nonEmptyRows = rows.filter((r) => r && typeof r === 'object' && !isRowEmpty(r));
  if (nonEmptyRows.length === 0) {
    return {
      matched: false,
      matchedColumnCount: 0,
      records: [],
      portalRows: [],
      headers: [],
      detectedPlatform: 'Other',
    };
  }

  const headerSet = new Set<string>();
  for (const row of nonEmptyRows) {
    for (const k of Object.keys(row)) {
      if (k.trim().length > 0) headerSet.add(k);
    }
  }
  const headers = Array.from(headerSet);
  const detectedPlatform = detectSourcePlatformFromHeaders(headers, fileNameHint);

  const headerMap = new Map<string, PortalFieldKey | null>();
  let matchedColumnCount = 0;
  for (const h of headers) {
    const resolved = resolvePortalField(h);
    headerMap.set(h, resolved);
    if (resolved || COMMISSION_HEADER_KEYS.has(normalizeHeaderKey(h))) {
      matchedColumnCount++;
    }
  }

  if (matchedColumnCount === 0) {
    return {
      matched: false,
      matchedColumnCount: 0,
      records: [],
      portalRows: [],
      headers,
      detectedPlatform,
    };
  }

  const portalRows: PortalBookingRow[] = [];
  const records: ExtractedInvoiceData[] = [];

  for (let idx = 0; idx < nonEmptyRows.length; idx++) {
    const { portal, commissionHint, currencyHint } = mapRowToPortalBooking(
      nonEmptyRows[idx],
      headerMap
    );
    portalRows.push(portal);

    const rowPlatformHint =
      portal.sourcePlatform ||
      (detectedPlatform !== 'Other' ? detectedPlatform : undefined);

    records.push(
      portalBookingToExtractedInvoice({
        portal,
        agencyStateCode,
        overrideServiceFee,
        hintSourcePlatform: rowPlatformHint,
        hintTargetPlatform: portal.targetPlatform,
        hintFallbackFileName: fileNameHint,
        hintCurrency: currencyHint,
        hintCommission: commissionHint,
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
    detectedPlatform,
  };
}

function unescapeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractXmlTag(block: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  if (!m) return null;
  const cleaned = unescapeXmlEntities(m[1]).trim();
  return cleaned.length > 0 ? cleaned : null;
}

const KNOWN_TALLY_XML_TAGS = new Set([
  'VOUCHERNUMBER',
  'VOUCHERTYPENAME',
  'DATE',
  'DUEDATE',
  'PARTYLEDGERNAME',
  'PARTYNAME',
  'PARTYGSTIN',
  'PLACEOFSUPPLY',
  'NARRATION',
  'REFERENCE',
  'GUID',
  'PERSISTEDVIEW',
  'EFFECTIVEDATE',
  'ISINVOICE',
  'PAYMENTMODE',
  'INSTRUMENTNUMBER',
  'LEDGERNAME',
  'AMOUNT',
  'ISDEEMEDPOSITIVE',
  'BASICUSERDESCRIPTION',
]);

/**
 * Deterministic TallyPrime / Accounting XML voucher parser (XXE-safe: no external entity resolution).
 */
export function parseXmlAccountingDocument(params: {
  fileName: string;
  xmlText: string;
  agencyStateCode: string;
  overrideServiceFee?: number;
}): ExtractedInvoiceData[] {
  const { xmlText, agencyStateCode, overrideServiceFee, fileName } = params;
  const voucherBlocks = Array.from(
    xmlText.matchAll(/<VOUCHER\b([^>]*)>([\s\S]*?)<\/VOUCHER>/gi)
  );

  if (voucherBlocks.length === 0) {
    return [];
  }

  const results: ExtractedInvoiceData[] = [];
  voucherBlocks.forEach((match, idx) => {
    const attrs = match[1] ?? '';
    const block = match[2] ?? '';
    const vchTypeAttr = attrs.match(/VCHTYPE\s*=\s*["']([^"']+)["']/i)?.[1] ?? null;

    const portal = createEmptyPortalBookingRow();
    portal.sourcePlatform = 'TallyPrime';
    portal.invoiceId = extractXmlTag(block, 'VOUCHERNUMBER') ?? extractXmlTag(block, 'REFERENCE');
    portal.voucherType = extractXmlTag(block, 'VOUCHERTYPENAME') ?? vchTypeAttr;
    portal.bookingDate = normalizeDateString(extractXmlTag(block, 'DATE'));
    portal.dueDate = extractXmlTag(block, 'DUEDATE');
    portal.customerName =
      extractXmlTag(block, 'PARTYLEDGERNAME') ?? extractXmlTag(block, 'PARTYNAME');
    portal.passengerName = portal.customerName;
    portal.customerGst = extractXmlTag(block, 'PARTYGSTIN');
    portal.state = extractXmlTag(block, 'PLACEOFSUPPLY');
    portal.paymentMedium = extractXmlTag(block, 'PAYMENTMODE');
    portal.bankReference = extractXmlTag(block, 'INSTRUMENTNUMBER');

    const narration = extractXmlTag(block, 'NARRATION') ?? '';
    const pnrMatch = narration.match(/\bPNR\s*[:\-]?\s*([A-Z0-9]{5,8})\b/i);
    const ticketMatch = narration.match(/\b(?:TKT|TICKET)\s*[:\-#]?\s*([0-9\-]{8,20})\b/i);
    const sectorMatch = narration.match(/\b([A-Z]{3}-[A-Z]{3})\b/);
    if (pnrMatch) portal.pnr = pnrMatch[1].toUpperCase();
    if (ticketMatch) portal.pnrTicketNumber = ticketMatch[1];
    if (sectorMatch) portal.od = sectorMatch[1].toUpperCase();

    const ledgerBlocks = Array.from(
      block.matchAll(/<(?:ALLLEDGERENTRIES\.LIST|LEDGERENTRIES\.LIST)[^>]*>([\s\S]*?)<\/(?:ALLLEDGERENTRIES\.LIST|LEDGERENTRIES\.LIST)>/gi)
    );

    const extraFields: Record<string, string | number | null> = {};
    if (narration) extraFields.Narration = narration.slice(0, 300);

    for (const lb of ledgerBlocks) {
      const inner = lb[1] ?? '';
      const ledgerName = extractXmlTag(inner, 'LEDGERNAME') ?? '';
      const amount = Math.abs(parseSafeNumber(extractXmlTag(inner, 'AMOUNT')));
      const lower = ledgerName.toLowerCase();

      if (lower.includes('cgst')) {
        portal.cgst = amount;
      } else if (lower.includes('sgst')) {
        portal.sgst = amount;
      } else if (lower.includes('igst')) {
        portal.igst = amount;
      } else if (lower.includes('gst') || lower.includes('vat')) {
        portal.gst = amount;
      } else if (lower.includes('service fee') || lower.includes('management fee') || lower.includes('markup')) {
        portal.managementFee = amount;
      } else if (lower.includes('airport tax') || lower.includes('airport charge') || lower.includes('taxes')) {
        portal.taxes = amount;
      } else if (lower.includes('airfare') || lower.includes('ticket') || lower.includes('sales')) {
        portal.baseFare = amount;
      } else if (lower.includes('discount')) {
        portal.grossDiscount = amount;
      } else if (
        ledgerName &&
        portal.customerName &&
        ledgerName.toLowerCase() === portal.customerName.toLowerCase()
      ) {
        portal.bookingAmount = amount;
      } else if (ledgerName) {
        extraFields[`Ledger:${ledgerName}`] = amount;
      }
    }

    // Preserve any unrecognized scalar tags inside VOUCHER
    const scalarMatches = Array.from(
      block.matchAll(/<([A-Z0-9_.]+)>([^<\r\n]+)<\/\1>/gi)
    );
    for (const sm of scalarMatches) {
      const tag = sm[1].toUpperCase();
      if (!KNOWN_TALLY_XML_TAGS.has(tag)) {
        extraFields[tag] = unescapeXmlEntities(sm[2]).trim().slice(0, 300);
      }
    }

    portal.extraFields = extraFields;
    results.push(
      portalBookingToExtractedInvoice({
        portal,
        agencyStateCode,
        overrideServiceFee,
        hintSourcePlatform: 'TallyPrime',
        hintFallbackFileName: fileName,
        hintCustomerName: portal.customerName,
        hintCustomerGstin: portal.customerGst,
        hintGstin: portal.customerGst,
        hintPosState: portal.state,
        hintDocumentType: portal.voucherType,
        hintDueDate: portal.dueDate,
        hintPaymentMode: portal.paymentMedium,
        hintBankReference: portal.bankReference,
        rowIndex: idx,
      })
    );
  });

  return results;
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
 * - CSV / XLSX / XLS: Parsed locally using normalized alias matching across 17 travel & accounting platforms, preserving extraFields and never rejecting partial sheets.
 * - XML: Parsed deterministically for TallyPrime / Accounting XML vouchers.
 * - JSON: Parsed deterministically for Zoho / QuickBooks / TRAACS / Finbook JSON arrays/records.
 * - PDF / Image / Unstructured Text/Email: Handled via server-side Gemini extraction when needed.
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
      params.overrideServiceFee,
      params.fileName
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
      params.overrideServiceFee,
      params.fileName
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

  // Route 4: TallyPrime / Accounting XML
  if (ext === 'xml' || mime === 'text/xml' || mime === 'application/xml') {
    const xmlText = Buffer.from(params.fileBase64, 'base64').toString('utf8');
    const xmlRecords = parseXmlAccountingDocument({
      fileName: params.fileName,
      xmlText,
      agencyStateCode: params.agencyStateCode,
      overrideServiceFee: params.overrideServiceFee,
    });
    if (xmlRecords.length > 0) {
      return { records: xmlRecords, extractionMode: 'TABULAR_DIRECT' };
    }
    if (process.env.GEMINI_API_KEY) {
      const aiRecord = await parseEmailTextWithGemini({
        fileName: params.fileName,
        text: xmlText,
        agencyStateCode: params.agencyStateCode,
        overrideServiceFee: params.overrideServiceFee,
      });
      return { records: [aiRecord], extractionMode: 'GEMINI_AI' };
    }
    return { records: [], extractionMode: 'TABULAR_DIRECT' };
  }

  // Route 5: JSON exports (Zoho / QuickBooks / TRAACS / Finbook)
  if (ext === 'json' || mime === 'application/json') {
    const rawText = Buffer.from(params.fileBase64, 'base64').toString('utf8');
    const parsedJson = JSON.parse(rawText) as unknown;
    const rawList = Array.isArray(parsedJson)
      ? parsedJson
      : parsedJson && typeof parsedJson === 'object' && Array.isArray((parsedJson as Record<string, unknown>).records)
        ? ((parsedJson as Record<string, unknown>).records as unknown[])
        : [parsedJson];
    const records = rawList
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) =>
        sanitizeExtractedInvoice(item, params.agencyStateCode, params.overrideServiceFee)
      );
    return { records, extractionMode: 'TABULAR_DIRECT' };
  }

  // Route 6: Email confirmations / credit notes (.eml / .txt)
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
    const isUnstructured =
      record.pnr === 'NA' &&
      record.documentNumber.startsWith('DOC-') &&
      record.basicFare === 0 &&
      record.extractedFinalBillAmount === 0;
    if (isUnstructured && process.env.GEMINI_API_KEY) {
      const aiRecord = await parseEmailTextWithGemini({
        fileName: params.fileName,
        text: emailText,
        agencyStateCode: params.agencyStateCode,
        overrideServiceFee: params.overrideServiceFee,
      });
      return { records: [aiRecord], extractionMode: 'GEMINI_AI' };
    }
    return { records: [record], extractionMode: 'TABULAR_DIRECT' };
  }

  throw new Error(
    `Unsupported file format for "${params.fileName}". Please upload PDF, CSV, Excel (.xlsx/.xls), XML, JSON, PNG, JPG, or Email (.eml/.txt).`
  );
}
