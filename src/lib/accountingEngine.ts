import type { TotalValidationResult } from '../types/booking';
import type {
  AccountingEntriesBundle,
  AuditStatusEvaluation,
  BookingRecord,
  BookingStatus,
  CurrencyCode,
  DocumentType,
  ExtractedInvoiceData,
  PassengerNotifications,
  SupplyType,
  TaxBreakdownResult,
  TenantProfile,
  ValidationPipelineReport,
} from '../types/domain';
import { buildFinbookJournal, buildFinbookJournalCsv } from './accounting/finbookMapper';
import {
  buildTallyPrimeXml,
  escapeXml,
  exportBookingsForPlatform,
} from './accounting/platformExporters';
import { roundPaise, validateBookingTotal } from './calculations/gstCalculator';
import {
  assertBalancedJournal,
  CANONICAL_TRAVEL_SAC_CODE,
  runThreeLayerValidationPipeline,
  UnbalancedLedgerError,
  validateDoubleEntryLedger,
} from './validation/validationPipeline';

export {
  assertBalancedJournal,
  buildFinbookJournal,
  buildFinbookJournalCsv,
  buildTallyPrimeXml,
  CANONICAL_TRAVEL_SAC_CODE,
  escapeXml,
  exportBookingsForPlatform,
  runThreeLayerValidationPipeline,
  UnbalancedLedgerError,
  validateBookingTotal,
  validateDoubleEntryLedger,
};

export const SUPPORTED_CURRENCIES: { code: CurrencyCode; label: string; symbol: string; locale: string }[] = [
  { code: 'INR', label: 'INR (₹) — Indian Rupee', symbol: '₹', locale: 'en-IN' },
  { code: 'USD', label: 'USD ($) — US Dollar', symbol: '$', locale: 'en-US' },
  { code: 'AED', label: 'AED — UAE Dirham', symbol: 'AED ', locale: 'en-AE' },
  { code: 'EUR', label: 'EUR (€) — Euro', symbol: '€', locale: 'en-IE' },
  { code: 'GBP', label: 'GBP (£) — British Pound', symbol: '£', locale: 'en-GB' },
  { code: 'SGD', label: 'SGD (S$) — Singapore Dollar', symbol: 'S$', locale: 'en-SG' },
];

export function normalizeCurrency(raw: unknown): CurrencyCode {
  const code = String(raw ?? 'INR').trim().toUpperCase();
  if (SUPPORTED_CURRENCIES.some((c) => c.code === code)) {
    return code as CurrencyCode;
  }
  return 'INR';
}

export function formatCurrency(amount: number, currency: CurrencyCode = 'INR'): string {
  const meta = SUPPORTED_CURRENCIES.find((c) => c.code === currency) ?? SUPPORTED_CURRENCIES[0];
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString(meta.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return safe < 0 ? `-${meta.symbol}${formatted}` : `${meta.symbol}${formatted}`;
}

export function calculateFlexibleTaxBreakdown(params: {
  basicFare: number;
  taxesTotal: number;
  discount: number;
  commission: number;
  serviceFee: number;
  agencyStateCode: string;
  placeOfSupplyStateCode: string;
  extractedTaxAmount?: number;
  documentType?: DocumentType;
  currency?: CurrencyCode;
  taxRate?: number;
  roundingTolerance?: number;
  sacCode?: string;
}): TaxBreakdownResult {
  const currency = normalizeCurrency(params.currency ?? 'INR');
  const taxLabel: 'GST' | 'VAT' = currency === 'INR' ? 'GST' : 'VAT';
  const sign = params.documentType === 'CREDIT_NOTE' || params.documentType === 'REFUND' ? -1 : 1;
  const agencyState = params.agencyStateCode.trim().padStart(2, '0');
  const posState = params.placeOfSupplyStateCode.trim().padStart(2, '0');
  const supplyType: SupplyType = agencyState === posState ? 'INTRA_STATE' : 'INTER_STATE';

  const taxRate =
    typeof params.taxRate === 'number' && Number.isFinite(params.taxRate) && params.taxRate >= 0
      ? Math.min(100, params.taxRate)
      : currency === 'INR'
        ? 18
        : 5;

  const roundingTolerance =
    typeof params.roundingTolerance === 'number' && Number.isFinite(params.roundingTolerance) && params.roundingTolerance >= 0
      ? params.roundingTolerance
      : 1;

  const basicFare = roundPaise(Math.abs(params.basicFare) * sign);
  const taxesTotal = roundPaise(Math.abs(params.taxesTotal) * sign);
  const discount = roundPaise(Math.abs(params.discount));
  const commission = roundPaise(Math.abs(params.commission));
  const taxableServiceFee = roundPaise(Math.abs(params.serviceFee) * sign);

  const rawTax = roundPaise(Math.abs(taxableServiceFee) * (taxRate / 100));

  let cgst = 0;
  let sgst = 0;
  let igst = 0;

  if (taxLabel === 'GST' && supplyType === 'INTRA_STATE') {
    const half = roundPaise(rawTax / 2);
    const otherHalf = roundPaise(rawTax - half);
    cgst = roundPaise(half * sign);
    sgst = roundPaise(otherHalf * sign);
  } else {
    igst = roundPaise(rawTax * sign);
  }

  const taxAmount = roundPaise(cgst + sgst + igst);
  const finalBillAmount = roundPaise(
    basicFare + taxesTotal + taxableServiceFee + taxAmount - sign * discount
  );

  const extractedSigned = roundPaise(Math.abs(params.extractedTaxAmount ?? 0) * sign);
  const taxVariance = roundPaise(extractedSigned - taxAmount);

  return {
    currency,
    sacCode: params.sacCode ?? '998551',
    taxLabel,
    taxRate,
    supplyType,
    agencyStateCode: agencyState,
    placeOfSupplyStateCode: posState,
    basicFare,
    taxesTotal,
    discount,
    commission,
    taxableServiceFee,
    cgst,
    sgst,
    igst,
    taxAmount,
    roundingTolerance,
    extractedTaxAmount: extractedSigned,
    taxVariance,
    isWithinTolerance: Math.abs(taxVariance) <= roundingTolerance,
    finalBillAmount,
  };
}

/**
 * Generates strictly balanced double-entry Finbook journal lines (Total Debit === Total Credit).
 * Delegates to the modular Finbook mapper under src/lib/accounting/finbookMapper.ts.
 */
export function buildDoubleEntryJournal(params: {
  reference: string;
  postingDate: string;
  supplierName: string;
  passengerName: string;
  documentType: DocumentType;
  taxBreakdown: TaxBreakdownResult;
  supplierAmendmentFee?: number;
  resellerAmendmentFee?: number;
}): AccountingEntriesBundle {
  return buildFinbookJournal(params);
}

export function buildPassengerNotifications(params: {
  booking: Pick<
    BookingRecord,
    | 'date'
    | 'documentType'
    | 'documentNumber'
    | 'ticketNumber'
    | 'pnr'
    | 'passengerName'
    | 'airline'
    | 'sector'
    | 'basicFare'
    | 'taxesTotal'
    | 'taxesNameSummary'
    | 'taxableServiceFee'
    | 'discount'
    | 'cgst'
    | 'sgst'
    | 'igst'
    | 'gstAmount'
    | 'gstRate'
    | 'supplyType'
    | 'finalBillAmount'
    | 'refundStatus'
    | 'currency'
  >;
  agency: Pick<TenantProfile, 'agencyName' | 'phone' | 'email'>;
}): PassengerNotifications {
  const { booking, agency } = params;
  const cur: CurrencyCode = booking.currency ?? 'INR';
  const fmt = (amt: number) => formatCurrency(amt, cur);
  const isRefund = booking.documentType === 'CREDIT_NOTE' || booking.documentType === 'REFUND';
  const isReceipt = booking.documentType === 'RECEIPT';
  const isExpense = booking.documentType === 'EXPENSE';
  const taxWord = cur === 'INR' ? 'GST' : 'VAT';
  const halfRate = roundPaise((booking.gstRate || 18) / 2);

  const taxLines =
    cur === 'INR' && booking.supplyType === 'INTRA_STATE'
      ? `CGST (${halfRate}%): ${fmt(booking.cgst)}\nSGST (${halfRate}%): ${fmt(booking.sgst)}`
      : `${cur === 'INR' ? 'IGST' : 'VAT'} (${booking.gstRate || 18}%): ${fmt(booking.igst || booking.gstAmount)}`;

  const whatsapp = [
    isRefund
      ? `*Refund Summary — ${agency.agencyName}*`
      : isReceipt
        ? `*Payment Receipt — ${agency.agencyName}*`
        : isExpense
          ? `*Travel Expense Voucher — ${agency.agencyName}*`
          : `*Flight Booking Bill — ${agency.agencyName}*`,
    `Date: ${booking.date}`,
    `Passenger: ${booking.passengerName}`,
    `Flight: ${booking.airline}${booking.sector ? ` (${booking.sector})` : ''}`,
    `PNR: *${booking.pnr}*`,
    `Ticket Number: ${booking.ticketNumber}`,
    `--------------------`,
    `Basic Fare: ${fmt(booking.basicFare)}`,
    `Taxes (${booking.taxesNameSummary || 'Taxes'}): ${fmt(booking.taxesTotal)}`,
    `Service Fee: ${fmt(booking.taxableServiceFee)}`,
    taxLines,
    booking.discount > 0 ? `Discount: -${fmt(booking.discount)}` : null,
    `--------------------`,
    `*Final Bill Amount: ${fmt(booking.finalBillAmount)}*`,
    booking.refundStatus === 'PENDING' ? `Status: Refund Pending` : null,
    agency.phone ? `For help, call ${agency.phone}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const sms = isRefund
    ? `${agency.agencyName}: Refund note ${booking.documentNumber} for PNR ${booking.pnr} (${booking.airline}${booking.sector ? ` ${booking.sector}` : ''}). Amount: ${fmt(booking.finalBillAmount)}.${agency.phone ? ` Support: ${agency.phone}` : ''}`
    : `${agency.agencyName}: Confirmed PNR ${booking.pnr} (${booking.airline}${booking.sector ? ` ${booking.sector}` : ''}) Ticket ${booking.ticketNumber}. Total: ${fmt(booking.finalBillAmount)} (incl. ${taxWord}).${agency.phone ? ` Help: ${agency.phone}` : ''}`;

  const emailSubject = isRefund
    ? `Refund Summary for PNR ${booking.pnr} — ${agency.agencyName}`
    : isReceipt
      ? `Payment Receipt ${booking.documentNumber} (PNR: ${booking.pnr}) — ${agency.agencyName}`
      : `Your Flight Itinerary & Invoice (PNR: ${booking.pnr}) — ${agency.agencyName}`;

  const emailBody = [
    `Dear ${booking.passengerName},`,
    '',
    isRefund
      ? `Please find below the refund summary for your booking with ${agency.agencyName}.`
      : isReceipt
        ? `Thank you for your payment. Please find your receipt summary from ${agency.agencyName}.`
        : `Thank you for booking with ${agency.agencyName}. Please find your flight confirmation and fare summary below.`,
    '',
    `Invoice / Ref: ${booking.documentNumber}`,
    `Date: ${booking.date}`,
    `Flight: ${booking.airline}${booking.sector ? ` (${booking.sector})` : ''}`,
    `PNR: ${booking.pnr}`,
    `E-Ticket Number: ${booking.ticketNumber}`,
    '',
    `Fare Breakdown (${cur}):`,
    `  Basic Airfare (0% ${taxWord}): ${fmt(booking.basicFare)}`,
    `  Airline Taxes (${booking.taxesNameSummary || 'Taxes'}): ${fmt(booking.taxesTotal)}`,
    `  Agency Service Fee: ${fmt(booking.taxableServiceFee)}`,
    ...(cur === 'INR' && booking.supplyType === 'INTRA_STATE'
      ? [`  CGST (${halfRate}%): ${fmt(booking.cgst)}`, `  SGST (${halfRate}%): ${fmt(booking.sgst)}`]
      : [`  ${cur === 'INR' ? 'IGST' : 'VAT'} (${booking.gstRate || 18}%): ${fmt(booking.igst || booking.gstAmount)}`]),
    ...(booking.discount > 0 ? [`  Discount: -${fmt(booking.discount)}`] : []),
    `  Final Bill Amount: ${fmt(booking.finalBillAmount)}`,
    '',
    agency.phone || agency.email
      ? `For assistance, reply to ${agency.email || 'our desk'} or call ${agency.phone || 'our support team'}.`
      : 'Thank you for travelling with us.',
    '',
    `Warm regards,`,
    agency.agencyName,
  ].join('\n');

  return { whatsapp, sms, emailSubject, emailBody };
}

export function evaluateAuditStatus(params: {
  bookingStatus?: BookingStatus;
  taxBreakdown: TaxBreakdownResult;
  documentType: DocumentType;
  pnr: string;
  isDuplicate?: boolean;
  reasons?: string[];
}): AuditStatusEvaluation {
  const { taxBreakdown, documentType, pnr, isDuplicate, bookingStatus } = params;
  const reasons: string[] = [...(params.reasons ?? [])];

  if (isDuplicate || bookingStatus === 'DUPLICATE_FLAGGED') {
    if (reasons.length === 0) {
      reasons.push('Same invoice and ticket number already exists in your agency ledger.');
      reasons.push('Excluded from sales totals automatically to prevent double counting.');
    }
    return {
      code: 'DUPLICATE_TICKET',
      label: 'Duplicate Ticket',
      reasons,
    };
  }

  if (bookingStatus === 'UNMATCHED_REFUND' || documentType === 'CREDIT_NOTE' || documentType === 'REFUND') {
    if (reasons.length === 0) {
      reasons.push(`Pending refund or credit note for PNR ${pnr} awaiting match to the original ticket sale.`);
    }
    return {
      code: 'REFUND_PENDING',
      label: 'Refund Pending',
      reasons,
    };
  }

  if (bookingStatus === 'DUPLICATE_PNR') {
    if (reasons.length === 0) {
      reasons.push(`PNR ${pnr} appears on another invoice — please verify if this is a reissue or date change.`);
    }
    return {
      code: 'CHECK_REISSUE',
      label: 'Check Reissue',
      reasons,
    };
  }

  if (bookingStatus === 'GST_MISMATCH' || !taxBreakdown.isWithinTolerance) {
    if (reasons.length === 0) {
      reasons.push(
        `Portal ${taxBreakdown.taxLabel} (${formatCurrency(Math.abs(taxBreakdown.extractedTaxAmount), taxBreakdown.currency)}) differs from expected ${taxBreakdown.taxRate}% service fee tax (${formatCurrency(Math.abs(taxBreakdown.taxAmount), taxBreakdown.currency)}) beyond the ${formatCurrency(taxBreakdown.roundingTolerance, taxBreakdown.currency)} rounding allowance.`
      );
    }
    return {
      code: 'GST_MISMATCH',
      label: 'Check GST',
      reasons,
    };
  }

  if (reasons.length === 0) {
    reasons.push(`Basic airfare treated as 0% ${taxBreakdown.taxLabel} exempt pass-through.`);
    reasons.push(
      taxBreakdown.taxLabel === 'GST' && taxBreakdown.supplyType === 'INTRA_STATE'
        ? `${taxBreakdown.taxRate}% GST split evenly into CGST and SGST on the service fee.`
        : `${taxBreakdown.taxRate}% ${taxBreakdown.taxLabel === 'GST' ? 'IGST' : 'VAT'} applied cleanly to the service fee.`
    );
    reasons.push('Double-entry Finbook Debit and Credit totals balance exactly.');
  }

  return {
    code: 'READY_FOR_FINBOOK',
    label: 'Ready for Finbook',
    reasons,
  };
}

/**
 * Convenience helper to compute all four outputs for an extracted ticket in one deterministic pass.
 */
export function runAccountingEngine(params: {
  extracted: ExtractedInvoiceData;
  agencyStateCode: string;
  agencyName?: string;
  agencyPhone?: string;
  agencyEmail?: string;
  currency?: CurrencyCode;
  taxRate?: number;
  roundingTolerance?: number;
}): {
  tax_breakdown: TaxBreakdownResult;
  total_validation: TotalValidationResult;
  validation_report: ValidationPipelineReport;
  accounting_entries: AccountingEntriesBundle;
  notifications: PassengerNotifications;
  audit_status: AuditStatusEvaluation;
} {
  const { extracted } = params;
  const currency = normalizeCurrency(extracted.currency ?? params.currency ?? 'INR');
  const tax_breakdown = calculateFlexibleTaxBreakdown({
    basicFare: extracted.basicFare,
    taxesTotal: extracted.taxesTotal,
    discount: extracted.discount,
    commission: extracted.commission,
    serviceFee: extracted.serviceFee,
    agencyStateCode: params.agencyStateCode,
    placeOfSupplyStateCode: extracted.placeOfSupplyStateCode,
    extractedTaxAmount: extracted.extractedGstAmount,
    documentType: extracted.documentType,
    currency,
    taxRate: params.taxRate,
    roundingTolerance: params.roundingTolerance,
  });

  const accounting_entries = buildDoubleEntryJournal({
    reference: extracted.documentNumber,
    postingDate: extracted.date,
    supplierName: extracted.supplierName,
    passengerName: extracted.passengerName,
    documentType: extracted.documentType,
    taxBreakdown: tax_breakdown,
    supplierAmendmentFee: extracted.portalDetails?.supplierAmendmentFee,
    resellerAmendmentFee: extracted.portalDetails?.resellerAmendmentFee,
  });

  const notifications = buildPassengerNotifications({
    booking: {
      date: extracted.date,
      documentType: extracted.documentType,
      documentNumber: extracted.documentNumber,
      ticketNumber: extracted.ticketNumber,
      pnr: extracted.pnr,
      passengerName: extracted.passengerName,
      airline: extracted.airline,
      sector: extracted.sector,
      basicFare: tax_breakdown.basicFare,
      taxesTotal: tax_breakdown.taxesTotal,
      taxesNameSummary: extracted.taxes.map((t) => t.name).join(', ') || 'Taxes',
      taxableServiceFee: tax_breakdown.taxableServiceFee,
      discount: tax_breakdown.discount,
      cgst: tax_breakdown.cgst,
      sgst: tax_breakdown.sgst,
      igst: tax_breakdown.igst,
      gstAmount: tax_breakdown.taxAmount,
      gstRate: tax_breakdown.taxRate,
      supplyType: tax_breakdown.supplyType,
      finalBillAmount: tax_breakdown.finalBillAmount,
      refundStatus: extracted.refundStatus,
      currency,
    },
    agency: {
      agencyName: params.agencyName || 'Travel Agency',
      phone: params.agencyPhone || '',
      email: params.agencyEmail || '',
    },
  });

  const audit_status = evaluateAuditStatus({
    taxBreakdown: tax_breakdown,
    documentType: extracted.documentType,
    pnr: extracted.pnr,
  });

  const total_validation = validateBookingTotal({
    basicFare: tax_breakdown.basicFare,
    taxesTotal: tax_breakdown.taxesTotal,
    serviceFee: tax_breakdown.taxableServiceFee,
    gstAmount: tax_breakdown.taxAmount,
    discount: tax_breakdown.discount,
    portalBillAmount: extracted.extractedFinalBillAmount,
    tolerance: tax_breakdown.roundingTolerance,
  });

  const validation_report = runThreeLayerValidationPipeline({
    extracted,
    taxBreakdown: tax_breakdown,
    totalValidation: total_validation,
    journal: accounting_entries,
  });

  return {
    tax_breakdown,
    total_validation,
    validation_report,
    accounting_entries,
    notifications,
    audit_status,
  };
}
