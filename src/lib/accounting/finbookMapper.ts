import type {
  AccountingEntriesBundle,
  AccountingEntryLine,
  BookingRecord,
  CurrencyCode,
  DocumentType,
  TaxBreakdownResult,
} from '../../types/domain';
import { escapeCsvCell, getPlainStatusLabel, roundPaise } from '../calculations/gstCalculator';

export interface FinbookJournalBuildParams {
  reference: string;
  postingDate: string;
  supplierName: string;
  passengerName: string;
  documentType: DocumentType;
  taxBreakdown: TaxBreakdownResult;
  supplierAmendmentFee?: number;
  resellerAmendmentFee?: number;
}

/**
 * Finbook Double-Entry Accounting Mapper:
 * Generates strictly balanced Debit / Credit journal entries (Total Debit === Total Credit).
 *
 * For standard SALES invoices:
 * - Dr Customer Receivable (Final Bill Amount)
 * - Dr Direct Cost / Discount (if discount > 0)
 * - Cr Airfare Sales (Base Fare)
 * - Cr Airport Taxes (Statutory Airline Taxes)
 * - Cr Service Fee Income (SAC 998551)
 * - Cr Output CGST / Output SGST / Output IGST (tracked individually)
 * - Dr Direct Cost — Airfare & Taxes (Pass-through cost)
 * - Cr Supplier Payable (Base Fare + Taxes - Commission)
 * - Cr Commission & Markup Income (Commission, if > 0)
 *
 * For CANCELLATIONS & AMENDMENTS (CREDIT_NOTE / REFUND):
 * - Automatically reverses Airfare Sales, Airport Taxes, Service Fee Income, and GST
 * - Debits Supplier Payable and credits Customer Receivable net of retention fees
 * - Posts retention fees (supplier + reseller amendment fees) to Cancellation Fee Revenue
 */
export function buildFinbookJournal(params: FinbookJournalBuildParams): AccountingEntriesBundle {
  const {
    taxBreakdown: tb,
    supplierName,
    passengerName,
    reference,
    postingDate,
    documentType,
  } = params;

  const isRefund = documentType === 'CREDIT_NOTE' || documentType === 'REFUND';
  const isReceipt = documentType === 'RECEIPT';
  const isExpense = documentType === 'EXPENSE';
  const isVoucher = documentType === 'VOUCHER';

  const baseAbs = roundPaise(Math.abs(tb.basicFare));
  const taxesAbs = roundPaise(Math.abs(tb.taxesTotal));
  const passThroughAbs = roundPaise(baseAbs + taxesAbs);
  const serviceFeeAbs = roundPaise(Math.abs(tb.taxableServiceFee));
  const discountAbs = roundPaise(Math.abs(tb.discount));
  const rawCommission = roundPaise(Math.abs(tb.commission));
  const commissionAbs = Math.min(rawCommission, passThroughAbs);
  const supplierPayableAbs = roundPaise(Math.max(0, passThroughAbs - commissionAbs));

  const cgstAbs = roundPaise(Math.abs(tb.cgst));
  const sgstAbs = roundPaise(Math.abs(tb.sgst));
  const igstAbs = roundPaise(Math.abs(tb.igst));
  const taxTotalAbs = roundPaise(cgstAbs + sgstAbs + igstAbs);

  const grossCreditBeforeDiscount = roundPaise(baseAbs + taxesAbs + serviceFeeAbs + taxTotalAbs);
  const finalBillAbs = roundPaise(Math.max(0, grossCreditBeforeDiscount - discountAbs));

  const rawRetention = roundPaise(
    Math.abs(params.supplierAmendmentFee ?? 0) + Math.abs(params.resellerAmendmentFee ?? 0)
  );
  const retentionFee = isRefund ? Math.min(rawRetention, finalBillAbs) : 0;

  const lines: AccountingEntryLine[] = [];
  const push = (
    accountCode: string,
    accountName: string,
    accountType: AccountingEntryLine['accountType'],
    debit: number,
    credit: number,
    memo: string
  ) => {
    const dr = roundPaise(Math.max(0, debit));
    const cr = roundPaise(Math.max(0, credit));
    if (dr === 0 && cr === 0) return;
    lines.push({ accountCode, accountName, accountType, debit: dr, credit: cr, memo });
  };

  const taxSideLabel = tb.taxLabel === 'GST' ? 'GST' : 'VAT';
  const halfRate = roundPaise(tb.taxRate / 2);

  if (isRefund) {
    // --- Reversing Credit Note / Refund ---
    const customerRefundCredit = roundPaise(Math.max(0, finalBillAbs - retentionFee));

    push('4010', 'Airfare Sales', 'REVENUE', baseAbs, 0, `Reversal of base airfare (${reference})`);
    push('4020', 'Airport Taxes', 'REVENUE', taxesAbs, 0, `Reversal of airport taxes (${reference})`);
    push(
      '4100',
      `Service Fee Income (SAC ${tb.sacCode})`,
      'REVENUE',
      serviceFeeAbs,
      0,
      `Reversal of service fee (${reference})`
    );
    if (tb.taxLabel === 'GST' && tb.supplyType === 'INTRA_STATE') {
      push('2210', `Output CGST (${halfRate}%)`, 'LIABILITY', cgstAbs, 0, 'CGST reversal on credit note');
      push('2220', `Output SGST (${halfRate}%)`, 'LIABILITY', sgstAbs, 0, 'SGST reversal on credit note');
    } else if (tb.taxLabel === 'GST') {
      push('2230', `Output IGST (${tb.taxRate}%)`, 'LIABILITY', igstAbs, 0, 'IGST reversal on credit note');
    } else {
      push('2240', `Output VAT (${tb.taxRate}%)`, 'LIABILITY', igstAbs, 0, 'VAT reversal on credit note');
    }

    if (discountAbs > 0) {
      push(
        '5200',
        'Direct Cost / Discount',
        'EXPENSE',
        0,
        discountAbs,
        `Discount reversal on credit note (${reference})`
      );
    }
    if (retentionFee > 0) {
      push(
        '4300',
        'Cancellation Fee Revenue',
        'REVENUE',
        0,
        retentionFee,
        `Retained cancellation / amendment fee on ${reference}`
      );
    }
    push(
      '1200',
      `Customer Receivable — ${passengerName || 'Passenger'}`,
      'ASSET',
      0,
      customerRefundCredit,
      retentionFee > 0
        ? `Net refund credit to customer after retention fee`
        : `Credit note receivable reversal for ${reference}`
    );

    if (passThroughAbs > 0) {
      push(
        '2100',
        `Supplier Payable — ${supplierName || 'Portal'}`,
        'LIABILITY',
        supplierPayableAbs,
        0,
        `Debit supplier payable for ticket cancellation`
      );
      if (commissionAbs > 0) {
        push(
          '4200',
          'Commission & Markup Income',
          'REVENUE',
          commissionAbs,
          0,
          `Commission clawback on cancelled ticket`
        );
      }
      push(
        '5100',
        'Direct Cost — Airfare & Taxes',
        'EXPENSE',
        0,
        passThroughAbs,
        `Reversal of pass-through cost (${reference})`
      );
    }
  } else if (isReceipt) {
    // --- Customer Payment Receipt (balanced settlement) ---
    const settledAmount = finalBillAbs > 0 ? finalBillAbs : roundPaise(grossCreditBeforeDiscount);
    push(
      '1100',
      'Bank / Payment Clearing',
      'ASSET',
      settledAmount,
      0,
      `Customer receipt recorded against ${reference}`
    );
    push(
      '1200',
      `Customer Receivable — ${passengerName || 'Passenger'}`,
      'ASSET',
      0,
      settledAmount,
      `Settlement of customer receivable for ${reference}`
    );
  } else if (isExpense) {
    // --- Travel / Agency Expense Voucher (with Input Tax Credit tracking) ---
    push(
      '5100',
      'Direct Cost — Airfare & Taxes',
      'EXPENSE',
      passThroughAbs,
      0,
      `Travel expense incurred via ${supplierName || 'Vendor'} (${reference})`
    );
    push(
      '5300',
      `Portal / Service Fee Expense (SAC ${tb.sacCode})`,
      'EXPENSE',
      serviceFeeAbs,
      0,
      `Service & convenience charges on ${reference}`
    );
    if (tb.taxLabel === 'GST' && tb.supplyType === 'INTRA_STATE') {
      push('1410', `Input CGST (${halfRate}%)`, 'ASSET', cgstAbs, 0, 'Input CGST credit on expense');
      push('1420', `Input SGST (${halfRate}%)`, 'ASSET', sgstAbs, 0, 'Input SGST credit on expense');
    } else if (tb.taxLabel === 'GST') {
      push('1430', `Input IGST (${tb.taxRate}%)`, 'ASSET', igstAbs, 0, 'Input IGST credit on expense');
    } else {
      push('1440', `Input VAT (${tb.taxRate}%)`, 'ASSET', igstAbs, 0, 'Input VAT credit on expense');
    }
    if (discountAbs > 0) {
      push(
        '4200',
        'Commission & Rebate Received',
        'REVENUE',
        0,
        discountAbs,
        `Rebate / discount received on expense ${reference}`
      );
    }
    push(
      '2100',
      `Supplier Payable — ${supplierName || 'Vendor'}`,
      'LIABILITY',
      0,
      finalBillAbs,
      `Net payable for expense voucher ${reference}`
    );
  } else {
    // --- Standard SALES Invoice or VOUCHER ---
    // --- Leg 1: Customer Billing (Sales & Separate Tax Accounts) ---
    push(
      '1200',
      `Customer Receivable — ${passengerName || 'Passenger'}`,
      'ASSET',
      finalBillAbs,
      0,
      `Final bill receivable for ${reference}`
    );
    if (discountAbs > 0) {
      push(
        '5200',
        'Direct Cost / Discount',
        'EXPENSE',
        discountAbs,
        0,
        `Agency discount allowed on ${reference}`
      );
    }
    push(
      '4010',
      'Airfare Sales',
      'REVENUE',
      0,
      baseAbs,
      `Pass-through base airfare (0% ${taxSideLabel})`
    );
    push(
      '4020',
      'Airport Taxes',
      'REVENUE',
      0,
      taxesAbs,
      `Airline & airport statutory taxes`
    );
    push(
      '4100',
      `Service Fee Income (SAC ${tb.sacCode})`,
      'REVENUE',
      0,
      serviceFeeAbs,
      `Taxable agency service fee & markup`
    );
    if (tb.taxLabel === 'GST' && tb.supplyType === 'INTRA_STATE') {
      push('2210', `Output CGST (${halfRate}%)`, 'LIABILITY', 0, cgstAbs, 'Intra-state central GST');
      push('2220', `Output SGST (${halfRate}%)`, 'LIABILITY', 0, sgstAbs, 'Intra-state state GST');
    } else if (tb.taxLabel === 'GST') {
      push('2230', `Output IGST (${tb.taxRate}%)`, 'LIABILITY', 0, igstAbs, 'Inter-state integrated GST');
    } else {
      push('2240', `Output VAT (${tb.taxRate}%)`, 'LIABILITY', 0, igstAbs, 'Service fee VAT payable');
    }

    // --- Leg 2: Supplier Settlement & Commission ---
    if (passThroughAbs > 0) {
      push(
        '5100',
        'Direct Cost — Airfare & Taxes',
        'EXPENSE',
        passThroughAbs,
        0,
        `Pass-through ticket cost payable to ${supplierName || 'Supplier'}`
      );
      push(
        '2100',
        `Supplier Payable — ${supplierName || 'Portal'}`,
        'LIABILITY',
        0,
        supplierPayableAbs,
        `Net supplier payable (Base + Taxes less Commission)`
      );
      if (commissionAbs > 0) {
        push(
          '4200',
          'Commission & Markup Income',
          'REVENUE',
          0,
          commissionAbs,
          `Agency commission earned from ${supplierName || 'Portal'}`
        );
      }
    }
  }

  // Absorb sub-5-paise rounding drift cleanly into Service Fee Income so Dr === Cr always
  const totalDebit = roundPaise(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = roundPaise(lines.reduce((s, l) => s + l.credit, 0));
  const diff = roundPaise(totalDebit - totalCredit);

  if (Math.abs(diff) > 0 && Math.abs(diff) <= 0.05) {
    const target = lines.find((l) => l.accountCode === '4100') ?? lines[0];
    if (target) {
      if (target.credit > 0) target.credit = roundPaise(target.credit + diff);
      else target.debit = roundPaise(target.debit - diff);
    }
  }

  const finalDebit = roundPaise(lines.reduce((s, l) => s + l.debit, 0));
  const finalCredit = roundPaise(lines.reduce((s, l) => s + l.credit, 0));

  const voucherType: AccountingEntriesBundle['voucherType'] = isRefund
    ? 'CREDIT_NOTE'
    : isReceipt
      ? 'RECEIPT'
      : isExpense
        ? 'EXPENSE'
        : isVoucher
          ? 'VOUCHER'
          : 'SALES';

  return {
    currency: tb.currency,
    reference,
    postingDate,
    voucherType,
    isBalanced: Math.abs(roundPaise(finalDebit - finalCredit)) === 0,
    totalDebit: finalDebit,
    totalCredit: finalCredit,
    retentionFee,
    lines,
  };
}

/**
 * Exports balanced Finbook double-entry Journal Voucher CSV (formula-safe escaping).
 */
export function buildFinbookJournalCsv(
  bookings: BookingRecord[],
  resolveJournal: (b: BookingRecord) => AccountingEntriesBundle
): string {
  const headers = [
    'Posting Date',
    'Voucher Type',
    'Document Number',
    'Ticket Number',
    'PNR',
    'Supplier',
    'Passenger',
    'Account Code',
    'Account Name',
    'Account Type',
    'Debit (Dr)',
    'Credit (Cr)',
    'Currency',
    'Entry Status',
    'Narration',
  ];

  const rows: string[] = [];
  for (const booking of bookings) {
    if (booking.isDuplicate) continue;
    const journal = resolveJournal(booking);
    const voucher =
      journal.voucherType === 'CREDIT_NOTE' ||
      booking.documentType === 'CREDIT_NOTE' ||
      booking.documentType === 'REFUND'
        ? 'Credit Note'
        : journal.voucherType === 'RECEIPT' || booking.documentType === 'RECEIPT'
          ? 'Receipt'
          : journal.voucherType === 'EXPENSE' || booking.documentType === 'EXPENSE'
            ? 'Expense Voucher'
            : journal.voucherType === 'VOUCHER' || booking.documentType === 'VOUCHER'
              ? 'Journal Voucher'
              : 'Sales Voucher';
    const statusLabel = getPlainStatusLabel(booking.status);

    for (const line of journal.lines) {
      rows.push(
        [
          journal.postingDate || booking.date,
          voucher,
          booking.documentNumber,
          booking.ticketNumber,
          booking.pnr,
          booking.supplierName,
          booking.passengerName,
          line.accountCode,
          line.accountName,
          line.accountType,
          line.debit.toFixed(2),
          line.credit.toFixed(2),
          journal.currency,
          statusLabel,
          line.memo,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}
