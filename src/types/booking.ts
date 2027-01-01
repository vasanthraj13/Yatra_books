/**
 * Full B2B Travel Portal Report Row Schema (Tripjack / TBO / Akbar / Riya).
 * - Optional/absent string fields safely default to `null`.
 * - Optional/absent numeric fields safely default to `0` (never `NaN` or `undefined`).
 * - Any unrecognized extra columns are preserved in `extraFields`.
 */
export interface PortalBookingRow {
  // Booking & Reseller Details
  bookingId: string | null;
  bookingType: string | null;
  bookingTypes: string | null;
  bookingDate: string | null;
  bookingTime: string | null;
  cardGenerationDate: string | null;
  cardGenerationTime: string | null;
  dateSystem: string | null;
  status: string | null;
  productName: string | null;
  description: string | null;
  channelType: string | null;
  loginUsername: string | null;
  resellerId: string | null;
  resellerName: string | null;
  resellerEmail: string | null;
  resellerCity: string | null;
  state: string | null;
  resellerCountry: string | null;

  // Document & Identifiers
  invoiceId: string | null;
  documentId: string | null;
  pnr: string | null;
  gds: string | null;
  pnrTicketNumber: string | null;
  emtNumber: string | null;
  amendmentId: string | null;
  amendmentType: string | null;
  amendmentDate: string | null;

  // Flight & Route Info
  origin: string | null;
  destination: string | null;
  destinationCountry: string | null;
  tripType: string | null;
  airlineCode: string | null;
  flightNumber: string | null;
  departureDate: string | null;
  departureTime: string | null;
  arrivalDate: string | null;
  arrivalTime: string | null;
  daysToTravel: number;
  cabinClass: string | null;
  bookingClass: string | null;
  fareType: string | null;
  od: string | null;

  // Passenger & Contact
  passengerName: string | null;
  customerEmailId: string | null;
  customerContactNumber: string | null;
  customerGst: string | null;

  // Payment & Refund
  paymentMedium: string | null;
  paymentStatus: string | null;
  paymentFee: number;
  credit: number;
  creditShell: number;
  amountRefundable: number;
  bookingAmount: number;
  totalRefundable: number;
  bookingCharges: number;

  // Fare & Add-ons
  baseFare: number;
  totalFare: number;
  grossFare: number;
  netFare: number;
  netFareWithMarkup: number;
  mealPrice: number;
  seatPrice: number;
  baggagePrice: number;
  managementFee: number;
  supplierAmendmentFee: number;
  resellerAmendmentFee: number;

  // Taxes Breakdown
  payTax: number;
  yqyr: number;
  taxable: number;
  taf: number;
  taxes: number;
  others: number;
  rcf: number;
  rc: number;
  paf: number;
  psf: number;
  udf: number;
  jn: number;
  oboc: number;
  sbc: number;
  kkc: number;

  // GST Breakdown
  gst: number;
  cgst: number;
  sgst: number;
  igst: number;
  ugst: number;
  airlineGst: number;
  taxToGst: number;
  fromGst: number;

  // Discounts & TDS
  grossDiscount: number;
  tds: number;
  netDiscount: number;
  pointsDiscount: number;

  // Accounting & Universal Connector Fields
  sourcePlatform: string | null;
  targetPlatform: string | null;
  dueDate: string | null;
  customerName: string | null;
  bankReference: string | null;
  voucherType: string | null;
  voucherSeries: string | null;
  ledgerName: string | null;
  costCenter: string | null;
  hsnSacCode: string | null;
  airportCharges: number;

  // Extra unrecognized columns preserved verbatim
  extraFields?: Record<string, string | number | null>;
}

export const PORTAL_STRING_FIELDS: readonly (keyof Omit<PortalBookingRow, 'extraFields'>)[] = [
  'bookingId',
  'bookingType',
  'bookingTypes',
  'bookingDate',
  'bookingTime',
  'cardGenerationDate',
  'cardGenerationTime',
  'dateSystem',
  'status',
  'productName',
  'description',
  'channelType',
  'loginUsername',
  'resellerId',
  'resellerName',
  'resellerEmail',
  'resellerCity',
  'state',
  'resellerCountry',
  'invoiceId',
  'documentId',
  'pnr',
  'gds',
  'pnrTicketNumber',
  'emtNumber',
  'amendmentId',
  'amendmentType',
  'amendmentDate',
  'origin',
  'destination',
  'destinationCountry',
  'tripType',
  'airlineCode',
  'flightNumber',
  'departureDate',
  'departureTime',
  'arrivalDate',
  'arrivalTime',
  'cabinClass',
  'bookingClass',
  'fareType',
  'od',
  'passengerName',
  'customerEmailId',
  'customerContactNumber',
  'customerGst',
  'paymentMedium',
  'paymentStatus',
  'sourcePlatform',
  'targetPlatform',
  'dueDate',
  'customerName',
  'bankReference',
  'voucherType',
  'voucherSeries',
  'ledgerName',
  'costCenter',
  'hsnSacCode',
];

export const PORTAL_NUMERIC_FIELDS: readonly (keyof Omit<PortalBookingRow, 'extraFields'>)[] = [
  'daysToTravel',
  'paymentFee',
  'credit',
  'creditShell',
  'amountRefundable',
  'bookingAmount',
  'totalRefundable',
  'bookingCharges',
  'airportCharges',
  'baseFare',
  'totalFare',
  'grossFare',
  'netFare',
  'netFareWithMarkup',
  'mealPrice',
  'seatPrice',
  'baggagePrice',
  'managementFee',
  'supplierAmendmentFee',
  'resellerAmendmentFee',
  'payTax',
  'yqyr',
  'taxable',
  'taf',
  'taxes',
  'others',
  'rcf',
  'rc',
  'paf',
  'psf',
  'udf',
  'jn',
  'oboc',
  'sbc',
  'kkc',
  'gst',
  'cgst',
  'sgst',
  'igst',
  'ugst',
  'airlineGst',
  'taxToGst',
  'fromGst',
  'grossDiscount',
  'tds',
  'netDiscount',
  'pointsDiscount',
];

export function createEmptyPortalBookingRow(): PortalBookingRow {
  return {
    bookingId: null,
    bookingType: null,
    bookingTypes: null,
    bookingDate: null,
    bookingTime: null,
    cardGenerationDate: null,
    cardGenerationTime: null,
    dateSystem: null,
    status: null,
    productName: null,
    description: null,
    channelType: null,
    loginUsername: null,
    resellerId: null,
    resellerName: null,
    resellerEmail: null,
    resellerCity: null,
    state: null,
    resellerCountry: null,
    invoiceId: null,
    documentId: null,
    pnr: null,
    gds: null,
    pnrTicketNumber: null,
    emtNumber: null,
    amendmentId: null,
    amendmentType: null,
    amendmentDate: null,
    origin: null,
    destination: null,
    destinationCountry: null,
    tripType: null,
    airlineCode: null,
    flightNumber: null,
    departureDate: null,
    departureTime: null,
    arrivalDate: null,
    arrivalTime: null,
    daysToTravel: 0,
    cabinClass: null,
    bookingClass: null,
    fareType: null,
    od: null,
    passengerName: null,
    customerEmailId: null,
    customerContactNumber: null,
    customerGst: null,
    paymentMedium: null,
    paymentStatus: null,
    paymentFee: 0,
    credit: 0,
    creditShell: 0,
    amountRefundable: 0,
    bookingAmount: 0,
    totalRefundable: 0,
    bookingCharges: 0,
    baseFare: 0,
    totalFare: 0,
    grossFare: 0,
    netFare: 0,
    netFareWithMarkup: 0,
    mealPrice: 0,
    seatPrice: 0,
    baggagePrice: 0,
    managementFee: 0,
    supplierAmendmentFee: 0,
    resellerAmendmentFee: 0,
    payTax: 0,
    yqyr: 0,
    taxable: 0,
    taf: 0,
    taxes: 0,
    others: 0,
    rcf: 0,
    rc: 0,
    paf: 0,
    psf: 0,
    udf: 0,
    jn: 0,
    oboc: 0,
    sbc: 0,
    kkc: 0,
    gst: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    ugst: 0,
    airlineGst: 0,
    taxToGst: 0,
    fromGst: 0,
    grossDiscount: 0,
    tds: 0,
    netDiscount: 0,
    pointsDiscount: 0,
    sourcePlatform: null,
    targetPlatform: null,
    dueDate: null,
    customerName: null,
    bankReference: null,
    voucherType: null,
    voucherSeries: null,
    ledgerName: null,
    costCenter: null,
    hsnSacCode: null,
    airportCharges: 0,
    extraFields: {},
  };
}

/**
 * Finbook Double-Entry Journal & Reconciliation Validation Types
 */
export type FinbookAccountType = 'ASSET' | 'REVENUE' | 'LIABILITY' | 'EXPENSE';

export interface FinbookJournalLine {
  voucherType: 'SALES' | 'CREDIT_NOTE' | 'REVERSAL';
  accountCode: string;
  accountName: string;
  accountType: FinbookAccountType;
  debit: number;
  credit: number;
  memo: string;
}

export interface FinbookJournalEntry {
  currency: string;
  reference: string;
  postingDate: string;
  voucherType: 'SALES' | 'CREDIT_NOTE';
  isBalanced: boolean;
  totalDebit: number;
  totalCredit: number;
  retentionFee: number;
  lines: FinbookJournalLine[];
}

export interface TotalValidationResult {
  netFare: number;
  taxes: number;
  markupAndFees: number;
  gstAmount: number;
  discounts: number;
  computedTotal: number;
  portalBillAmount: number;
  variance: number;
  tolerance: number;
  isValid: boolean;
  formulaLabel: string;
}

