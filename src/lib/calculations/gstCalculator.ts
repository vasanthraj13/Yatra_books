import type { TotalValidationResult } from '../../types/booking';
import type {
  BookingRecord,
  DeterministicGstSplit,
  DocumentType,
  SupplyType,
  TenantProfile,
} from '../../types/domain';

export interface IndianState {
  code: string;
  name: string;
}

export const INDIAN_STATES: IndianState[] = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
];

export function getStateName(code: string): string {
  const normalized = code.trim().padStart(2, '0');
  return INDIAN_STATES.find((s) => s.code === normalized)?.name ?? `State ${normalized}`;
}

export function extractStateCodeFromGstin(gstin: string): string {
  const clean = gstin.trim().toUpperCase();
  return /^[0-9]{2}/.test(clean) ? clean.slice(0, 2) : '27';
}

const STATE_NAME_ALIASES: Record<string, string> = {
  'jammu & kashmir': '01',
  'jammu and kashmir': '01',
  jk: '01',
  'himachal pradesh': '02',
  hp: '02',
  punjab: '03',
  pb: '03',
  chandigarh: '04',
  ch: '04',
  uttarakhand: '05',
  uk: '05',
  ua: '05',
  haryana: '06',
  hr: '06',
  delhi: '07',
  'new delhi': '07',
  dl: '07',
  rajasthan: '08',
  rj: '08',
  'uttar pradesh': '09',
  up: '09',
  bihar: '10',
  br: '10',
  sikkim: '11',
  sk: '11',
  'arunachal pradesh': '12',
  ar: '12',
  nagaland: '13',
  nl: '13',
  manipur: '14',
  mn: '14',
  mizoram: '15',
  mz: '15',
  tripura: '16',
  tr: '16',
  meghalaya: '17',
  ml: '17',
  assam: '18',
  as: '18',
  'west bengal': '19',
  wb: '19',
  jharkhand: '20',
  jh: '20',
  odisha: '21',
  orissa: '21',
  od: '21',
  chhattisgarh: '22',
  cg: '22',
  'madhya pradesh': '23',
  mp: '23',
  gujarat: '24',
  gj: '24',
  'dadra & nagar haveli': '26',
  'dadra and nagar haveli': '26',
  'daman and diu': '26',
  maharashtra: '27',
  mh: '27',
  karnataka: '29',
  ka: '29',
  goa: '30',
  ga: '30',
  lakshadweep: '31',
  ld: '31',
  kerala: '32',
  kl: '32',
  'tamil nadu': '33',
  tamilnadu: '33',
  tn: '33',
  puducherry: '34',
  pondicherry: '34',
  py: '34',
  'andaman and nicobar': '35',
  an: '35',
  telangana: '36',
  tg: '36',
  ts: '36',
  'andhra pradesh': '37',
  ap: '37',
  ladakh: '38',
  la: '38',
};

export function resolveStateCode(
  rawState: string | null | undefined,
  supplierGstin?: string | null,
  fallbackStateCode = '27'
): string {
  const clean = String(rawState ?? '').trim();
  const codeMatch = clean.match(/\b([0-3][0-9])\b/);
  if (codeMatch) {
    return codeMatch[1];
  }
  if (clean) {
    const lower = clean.toLowerCase().replace(/\s+/g, ' ');
    if (STATE_NAME_ALIASES[lower]) {
      return STATE_NAME_ALIASES[lower];
    }
    const partial = Object.entries(STATE_NAME_ALIASES).find(
      ([name]) => name.length >= 4 && lower.includes(name)
    );
    if (partial) {
      return partial[1];
    }
  }
  const cleanGstin = String(supplierGstin ?? '').trim().toUpperCase();
  if (/^[0-9]{2}/.test(cleanGstin)) {
    return cleanGstin.slice(0, 2);
  }
  const fallback = String(fallbackStateCode ?? '27').trim().padStart(2, '0');
  return /^[0-9]{2}$/.test(fallback) ? fallback : '27';
}

export function isValidGstin(gstin: string): boolean {
  const clean = gstin.trim().toUpperCase();
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(clean);
}

export function roundPaise(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Deterministic GST Engine (SAC 998551):
 * - 0% GST on pass-through base airfare and statutory airline taxes
 * - 18% GST on taxable service fees (CGST 9% + SGST 9% intra-state, IGST 18% inter-state)
 * - ₹1.00 rounding tolerance when comparing against supplier portal GST figures
 */
export function calculateGstBreakdown(params: {
  basicFare: number;
  taxesTotal: number;
  discount: number;
  commission: number;
  serviceFee: number;
  agencyStateCode: string;
  placeOfSupplyStateCode: string;
  extractedGstAmount?: number;
  documentType?: DocumentType;
}): DeterministicGstSplit {
  const sign = params.documentType === 'CREDIT_NOTE' || params.documentType === 'REFUND' ? -1 : 1;
  const agencyState = params.agencyStateCode.trim().padStart(2, '0');
  const posState = params.placeOfSupplyStateCode.trim().padStart(2, '0');
  const supplyType: SupplyType = agencyState === posState ? 'INTRA_STATE' : 'INTER_STATE';

  const basicFare = roundPaise(Math.abs(params.basicFare) * sign);
  const taxesTotal = roundPaise(Math.abs(params.taxesTotal) * sign);
  const discount = roundPaise(Math.abs(params.discount));
  const commission = roundPaise(Math.abs(params.commission));
  const taxableServiceFee = roundPaise(Math.abs(params.serviceFee) * sign);

  const gstRate = 18;
  const rawGst = roundPaise(Math.abs(taxableServiceFee) * (gstRate / 100));

  let cgst = 0;
  let sgst = 0;
  let igst = 0;

  if (supplyType === 'INTRA_STATE') {
    const half = roundPaise(rawGst / 2);
    const otherHalf = roundPaise(rawGst - half);
    cgst = roundPaise(half * sign);
    sgst = roundPaise(otherHalf * sign);
  } else {
    igst = roundPaise(rawGst * sign);
  }

  const gstAmount = roundPaise(cgst + sgst + igst);
  const finalBillAmount = roundPaise(
    basicFare + taxesTotal + taxableServiceFee + gstAmount - sign * discount
  );

  const extractedSigned = roundPaise(Math.abs(params.extractedGstAmount ?? 0) * sign);
  const gstVariance = roundPaise(extractedSigned - gstAmount);

  return {
    supplyType,
    agencyStateCode: agencyState,
    placeOfSupplyStateCode: posState,
    basicFare,
    taxesTotal,
    discount,
    commission,
    taxableServiceFee,
    gstRate,
    cgst,
    sgst,
    igst,
    gstAmount,
    finalBillAmount,
    gstVariance,
  };
}

/**
 * Total Validation:
 * Verifies Net Fare + Taxes + Markup/Fees + GST - Discounts = Final Bill Amount,
 * flagging any variance beyond the rounding tolerance (default ₹1.00).
 */
export function validateBookingTotal(params: {
  basicFare: number;
  taxesTotal: number;
  serviceFee: number;
  gstAmount: number;
  discount: number;
  portalBillAmount: number;
  tolerance?: number;
}): TotalValidationResult {
  const tolerance =
    typeof params.tolerance === 'number' && Number.isFinite(params.tolerance) && params.tolerance >= 0
      ? params.tolerance
      : 1;

  const netFare = roundPaise(Math.abs(params.basicFare));
  const taxes = roundPaise(Math.abs(params.taxesTotal));
  const markupAndFees = roundPaise(Math.abs(params.serviceFee));
  const gstAmount = roundPaise(Math.abs(params.gstAmount));
  const discounts = roundPaise(Math.abs(params.discount));
  const portalBillAmount = roundPaise(Math.abs(params.portalBillAmount));

  const computedTotal = roundPaise(netFare + taxes + markupAndFees + gstAmount - discounts);
  // If supplier report didn't include a separate total column (0), treat computed as baseline
  const effectivePortal = portalBillAmount > 0 ? portalBillAmount : computedTotal;
  const variance = roundPaise(effectivePortal - computedTotal);

  return {
    netFare,
    taxes,
    markupAndFees,
    gstAmount,
    discounts,
    computedTotal,
    portalBillAmount: effectivePortal,
    variance,
    tolerance,
    isValid: Math.abs(variance) <= tolerance,
    formulaLabel: 'Net Fare + Taxes + Fees + GST − Discounts = Final Bill Amount',
  };
}

export function formatInr(amount: number): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `-₹${formatted}` : `₹${formatted}`;
}

export function getPlainStatusLabel(status: BookingRecord['status']): string {
  switch (status) {
    case 'DUPLICATE_FLAGGED':
      return 'Duplicate Ticket';
    case 'UNMATCHED_REFUND':
      return 'Refund Pending';
    case 'DUPLICATE_PNR':
      return 'Check Reissue';
    case 'GST_MISMATCH':
      return 'Check GST';
    default:
      return 'Ready for Finbook';
  }
}

export function escapeCsvCell(value: string | number | boolean): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str) && typeof value !== 'number') {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports rows in exact Finbook summary column order with formula-safe escaping.
 */
export function buildFinbookCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Date',
    'Document Number',
    'Ticket Number',
    'PNR',
    'Airline',
    'Supplier',
    'Passenger',
    'Sector',
    'Basic Fare',
    'Taxes',
    'Tax Name',
    'Discount',
    'Commission',
    'Service Fee',
    'GST',
    'CGST',
    'SGST',
    'IGST',
    'Final Bill Amount',
    'Refund Status',
    'Entry Status',
  ];

  const rows = bookings.map((b) =>
    [
      b.date,
      b.documentNumber,
      b.ticketNumber,
      b.pnr,
      b.airline,
      b.supplierName,
      b.passengerName,
      b.sector,
      b.basicFare.toFixed(2),
      b.taxesTotal.toFixed(2),
      b.taxesNameSummary,
      b.discount.toFixed(2),
      b.commission.toFixed(2),
      b.taxableServiceFee.toFixed(2),
      b.gstAmount.toFixed(2),
      b.cgst.toFixed(2),
      b.sgst.toFixed(2),
      b.igst.toFixed(2),
      b.finalBillAmount.toFixed(2),
      b.refundStatus === 'NONE' ? 'N/A' : b.refundStatus,
      getPlainStatusLabel(b.status),
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}

/**
 * Formats a clean WhatsApp-ready passenger billing message (zero technical jargon).
 */
export function buildPassengerMessage(
  booking: BookingRecord,
  tenant: Pick<TenantProfile, 'agencyName' | 'phone'>
): string {
  const title =
    booking.documentType === 'INVOICE'
      ? `*Flight Booking Bill — ${tenant.agencyName}*`
      : `*Refund Summary — ${tenant.agencyName}*`;

  const taxLines =
    booking.supplyType === 'INTRA_STATE'
      ? `CGST (9%): ${formatInr(booking.cgst)}\nSGST (9%): ${formatInr(booking.sgst)}`
      : `IGST (18%): ${formatInr(booking.igst)}`;

  return [
    title,
    `Date: ${booking.date}`,
    `Passenger: ${booking.passengerName}`,
    `Flight: ${booking.airline}${booking.sector ? ` (${booking.sector})` : ''}`,
    `PNR: *${booking.pnr}*`,
    `Ticket Number: ${booking.ticketNumber}`,
    `--------------------`,
    `Basic Fare: ${formatInr(booking.basicFare)}`,
    `Taxes (${booking.taxesNameSummary || 'Taxes'}): ${formatInr(booking.taxesTotal)}`,
    `Service Fee: ${formatInr(booking.taxableServiceFee)}`,
    taxLines,
    booking.discount > 0 ? `Discount: -${formatInr(booking.discount)}` : null,
    `--------------------`,
    `*Final Bill Amount: ${formatInr(booking.finalBillAmount)}*`,
    booking.refundStatus === 'PENDING' ? `Status: Refund Pending` : null,
    tenant.phone ? `For help, call ${tenant.phone}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}
