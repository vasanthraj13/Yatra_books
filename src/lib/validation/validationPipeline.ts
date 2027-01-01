import type { TotalValidationResult } from '../../types/booking';
import type {
  AccountingEntriesBundle,
  CurrencyCode,
  DocumentType,
  ExtractedInvoiceData,
  LedgerBalanceCheck,
  SacComplianceResult,
  TaxBreakdownResult,
  ValidationOverride,
  ValidationPipelineReport,
} from '../../types/domain';
import { roundPaise } from '../calculations/gstCalculator';

export const CANONICAL_TRAVEL_SAC_CODE = '998551';

/**
 * Thrown before any database write if double-entry ledger lines do not balance exactly.
 */
export class UnbalancedLedgerError extends Error {
  public readonly reference: string;
  public readonly totalDebit: number;
  public readonly totalCredit: number;
  public readonly imbalance: number;
  public readonly details: string[];

  constructor(params: {
    reference: string;
    totalDebit: number;
    totalCredit: number;
    details: string[];
  }) {
    const imbalance = roundPaise(params.totalDebit - params.totalCredit);
    super(
      `Ledger balance check failed for ${params.reference}: debit (${params.totalDebit.toFixed(2)}) != credit (${params.totalCredit.toFixed(2)}), delta=${imbalance.toFixed(2)}.`
    );
    this.name = 'UnbalancedLedgerError';
    this.reference = params.reference;
    this.totalDebit = params.totalDebit;
    this.totalCredit = params.totalCredit;
    this.imbalance = imbalance;
    this.details = params.details;
  }
}

/**
 * Reads any SAC code supplied by an LLM, email, XML, or spreadsheet row.
 */
export function extractProvidedSacCode(
  extracted: ExtractedInvoiceData,
  explicitSacCode?: string | null
): string | null {
  if (explicitSacCode && String(explicitSacCode).trim()) {
    return String(explicitSacCode).trim();
  }
  const extra = extracted.extraFields;
  if (!extra) return null;

  for (const [key, value] of Object.entries(extra)) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (
      normalizedKey === 'sac' ||
      normalizedKey === 'saccode' ||
      normalizedKey === 'hsnsac' ||
      normalizedKey === 'hsnsaccode' ||
      normalizedKey === 'hsn'
    ) {
      const clean = String(value ?? '').trim();
      if (clean) return clean;
    }
  }
  return null;
}

/**
 * Layer 1a: Enforces SAC 998551 compliance for air travel reservation/ticketing service fees.
 */
export function validateSacCode(
  providedSacCode: string | null | undefined,
  currency: CurrencyCode = 'INR'
): SacComplianceResult {
  const cleanProvided = providedSacCode ? String(providedSacCode).trim().toUpperCase() : null;
  const numericOnly = cleanProvided ? cleanProvided.replace(/[^0-9]/g, '') : '';

  if (currency !== 'INR') {
    const matches = !cleanProvided || numericOnly === CANONICAL_TRAVEL_SAC_CODE;
    return {
      expectedSacCode: CANONICAL_TRAVEL_SAC_CODE,
      providedSacCode: cleanProvided,
      enforcedSacCode: CANONICAL_TRAVEL_SAC_CODE,
      isCompliant: matches,
      wasOverridden: !matches,
      reason: matches
        ? 'International currency invoice normalized with canonical travel service classification.'
        : `Non-standard service code "${cleanProvided}" overridden with ${CANONICAL_TRAVEL_SAC_CODE}.`,
    };
  }

  if (numericOnly === CANONICAL_TRAVEL_SAC_CODE) {
    return {
      expectedSacCode: CANONICAL_TRAVEL_SAC_CODE,
      providedSacCode: cleanProvided,
      enforcedSacCode: CANONICAL_TRAVEL_SAC_CODE,
      isCompliant: true,
      wasOverridden: false,
      reason: `SAC ${CANONICAL_TRAVEL_SAC_CODE} verified for travel reservation service fee.`,
    };
  }

  return {
    expectedSacCode: CANONICAL_TRAVEL_SAC_CODE,
    providedSacCode: cleanProvided,
    enforcedSacCode: CANONICAL_TRAVEL_SAC_CODE,
    isCompliant: false,
    wasOverridden: true,
    reason: cleanProvided
      ? `Non-compliant SAC code "${cleanProvided}" overridden with ${CANONICAL_TRAVEL_SAC_CODE}.`
      : `Missing SAC code; enforced canonical ${CANONICAL_TRAVEL_SAC_CODE} for taxable service fee.`,
  };
}

/**
 * Layer 1b: Compares raw LLM / portal figures against deterministic calculations and
 * returns explicit override records wherever the model or portal miscalculated.
 */
export function detectDeterministicOverrides(params: {
  extracted: ExtractedInvoiceData;
  taxBreakdown: TaxBreakdownResult;
  sacCompliance: SacComplianceResult;
}): ValidationOverride[] {
  const { extracted, taxBreakdown: tb, sacCompliance } = params;
  const overrides: ValidationOverride[] = [];
  const sign = extracted.documentType === 'CREDIT_NOTE' || extracted.documentType === 'REFUND' ? -1 : 1;

  if (sacCompliance.wasOverridden) {
    overrides.push({
      field: 'sacCode',
      extractedValue: sacCompliance.providedSacCode ?? '',
      authoritativeValue: sacCompliance.enforcedSacCode,
      reason: sacCompliance.reason,
    });
  }

  // Enforce deterministic sign normalization on pass-through and service fee amounts
  const rawBasic = roundPaise(extracted.basicFare);
  if (rawBasic !== 0 && Math.abs(rawBasic - tb.basicFare) > 0.009) {
    overrides.push({
      field: 'basicFare',
      extractedValue: rawBasic,
      authoritativeValue: tb.basicFare,
      delta: roundPaise(rawBasic - tb.basicFare),
      reason: `Normalized base airfare sign and precision for ${extracted.documentType}.`,
    });
  }

  const rawTaxes = roundPaise(extracted.taxesTotal);
  if (rawTaxes !== 0 && Math.abs(rawTaxes - tb.taxesTotal) > 0.009) {
    overrides.push({
      field: 'taxesTotal',
      extractedValue: rawTaxes,
      authoritativeValue: tb.taxesTotal,
      delta: roundPaise(rawTaxes - tb.taxesTotal),
      reason: `Normalized airline taxes sign and precision for ${extracted.documentType}.`,
    });
  }

  const rawFee = roundPaise(extracted.serviceFee);
  if (rawFee !== 0 && Math.abs(rawFee - tb.taxableServiceFee) > 0.009) {
    overrides.push({
      field: 'serviceFee',
      extractedValue: rawFee,
      authoritativeValue: tb.taxableServiceFee,
      delta: roundPaise(rawFee - tb.taxableServiceFee),
      reason: `Normalized service fee sign and precision for ${extracted.documentType}.`,
    });
  }

  // Override tax split legs (CGST / SGST / IGST) if LLM misclassified intra vs inter state or miscalculated amounts
  const hasExplicitSplit =
    extracted.extractedCgst !== 0 ||
    extracted.extractedSgst !== 0 ||
    extracted.extractedIgst !== 0;

  if (hasExplicitSplit) {
    const extCgst = roundPaise(Math.abs(extracted.extractedCgst) * sign);
    const extSgst = roundPaise(Math.abs(extracted.extractedSgst) * sign);
    const extIgst = roundPaise(Math.abs(extracted.extractedIgst) * sign);

    if (Math.abs(extCgst - tb.cgst) > 0.01) {
      overrides.push({
        field: 'cgst',
        extractedValue: extCgst,
        authoritativeValue: tb.cgst,
        delta: roundPaise(extCgst - tb.cgst),
        reason:
          tb.supplyType === 'INTER_STATE'
            ? 'Inter-state supply must have 0 CGST; overridden deterministically.'
            : `CGST recomputed strictly at ${roundPaise(tb.taxRate / 2)}% of service fee.`,
      });
    }
    if (Math.abs(extSgst - tb.sgst) > 0.01) {
      overrides.push({
        field: 'sgst',
        extractedValue: extSgst,
        authoritativeValue: tb.sgst,
        delta: roundPaise(extSgst - tb.sgst),
        reason:
          tb.supplyType === 'INTER_STATE'
            ? 'Inter-state supply must have 0 SGST; overridden deterministically.'
            : `SGST recomputed strictly at ${roundPaise(tb.taxRate / 2)}% of service fee.`,
      });
    }
    if (Math.abs(extIgst - tb.igst) > 0.01) {
      overrides.push({
        field: 'igst',
        extractedValue: extIgst,
        authoritativeValue: tb.igst,
        delta: roundPaise(extIgst - tb.igst),
        reason:
          tb.supplyType === 'INTRA_STATE'
            ? 'Intra-state supply must have 0 IGST; overridden deterministically.'
            : `IGST recomputed strictly at ${tb.taxRate}% of service fee.`,
      });
    }
  }

  // Override total tax when extracted tax deviates from deterministic service-fee tax
  const extTaxTotal = roundPaise(Math.abs(extracted.extractedGstAmount) * sign);
  if (extracted.extractedGstAmount !== 0 && Math.abs(extTaxTotal - tb.taxAmount) > 0.01) {
    overrides.push({
      field: 'taxAmount',
      extractedValue: extTaxTotal,
      authoritativeValue: tb.taxAmount,
      delta: roundPaise(extTaxTotal - tb.taxAmount),
      reason: `Overrode extracted ${tb.taxLabel} (${extTaxTotal.toFixed(2)}) with deterministic ${tb.taxRate}% service-fee ${tb.taxLabel} (${tb.taxAmount.toFixed(2)}).`,
    });
  }

  // Override final bill amount when portal/LLM total does not match Net Fare + Taxes + Fee + Tax - Discount
  if (extracted.extractedFinalBillAmount !== 0) {
    const extFinal = roundPaise(Math.abs(extracted.extractedFinalBillAmount) * sign);
    if (Math.abs(extFinal - tb.finalBillAmount) > 0.01) {
      overrides.push({
        field: 'finalBillAmount',
        extractedValue: extFinal,
        authoritativeValue: tb.finalBillAmount,
        delta: roundPaise(extFinal - tb.finalBillAmount),
        reason: `Overrode extracted net total (${extFinal.toFixed(2)}) with deterministic bill total (${tb.finalBillAmount.toFixed(2)}).`,
      });
    }
  }

  return overrides;
}

/**
 * Layer 3: Strictly validates double-entry ledger balance, line hygiene, and reversal polarity
 * before allowing any record to be persisted or exported.
 */
export function validateDoubleEntryLedger(
  journal: AccountingEntriesBundle,
  documentType?: DocumentType
): LedgerBalanceCheck {
  const errors: string[] = [];

  if (!journal || !Array.isArray(journal.lines)) {
    return {
      isBalanced: false,
      totalDebit: 0,
      totalCredit: 0,
      imbalance: 0,
      lineCount: 0,
      reversalVerified: false,
      errors: ['Journal entries bundle or lines array is missing.'],
    };
  }

  let debitSum = 0;
  let creditSum = 0;

  for (let i = 0; i < journal.lines.length; i++) {
    const line = journal.lines[i];
    if (!Number.isFinite(line.debit) || !Number.isFinite(line.credit)) {
      errors.push(`Line ${i + 1} (${line.accountCode}) contains a non-finite debit or credit amount.`);
      continue;
    }
    if (line.debit < 0 || line.credit < 0) {
      errors.push(`Line ${i + 1} (${line.accountCode}) contains a negative debit or credit amount.`);
    }
    if (line.debit > 0 && line.credit > 0) {
      errors.push(`Line ${i + 1} (${line.accountCode}) cannot have both debit and credit > 0.`);
    }
    debitSum += line.debit;
    creditSum += line.credit;
  }

  const totalDebit = roundPaise(debitSum);
  const totalCredit = roundPaise(creditSum);
  const imbalance = roundPaise(totalDebit - totalCredit);

  if (Math.abs(imbalance) !== 0) {
    errors.push(
      `Journal imbalance detected: total debit (${totalDebit.toFixed(2)}) !== total credit (${totalCredit.toFixed(2)}).`
    );
  }

  if (Math.abs(roundPaise(journal.totalDebit - totalDebit)) > 0) {
    errors.push(
      `Reported totalDebit (${journal.totalDebit.toFixed(2)}) does not match sum of lines (${totalDebit.toFixed(2)}).`
    );
  }
  if (Math.abs(roundPaise(journal.totalCredit - totalCredit)) > 0) {
    errors.push(
      `Reported totalCredit (${journal.totalCredit.toFixed(2)}) does not match sum of lines (${totalCredit.toFixed(2)}).`
    );
  }
  if (!journal.isBalanced && errors.length === 0) {
    errors.push('Journal is explicitly marked isBalanced=false.');
  }

  let reversalVerified = true;
  const isRefundDoc =
    documentType === 'CREDIT_NOTE' ||
    documentType === 'REFUND' ||
    journal.voucherType === 'CREDIT_NOTE';

  if (isRefundDoc && journal.lines.length > 0) {
    const arLine = journal.lines.find((l) => l.accountCode === '1200');
    const airfareLine = journal.lines.find((l) => l.accountCode === '4010');
    if (arLine && arLine.debit > 0) {
      reversalVerified = false;
      errors.push('Credit note / refund must credit Customer Receivable (1200), not debit it.');
    }
    if (airfareLine && airfareLine.credit > 0) {
      reversalVerified = false;
      errors.push('Credit note / refund must debit Airfare Sales (4010) to reverse revenue, not credit it.');
    }
  }

  return {
    isBalanced: errors.length === 0 && Math.abs(imbalance) === 0,
    totalDebit,
    totalCredit,
    imbalance,
    lineCount: journal.lines.length,
    reversalVerified,
    errors,
  };
}

/**
 * Hard pre-write gate: throws UnbalancedLedgerError before any database insert/update
 * if total debits do not exactly equal total credits.
 */
export function assertBalancedJournal(
  journal: AccountingEntriesBundle,
  documentType?: DocumentType
): LedgerBalanceCheck {
  const check = validateDoubleEntryLedger(journal, documentType);
  if (!check.isBalanced) {
    throw new UnbalancedLedgerError({
      reference: journal?.reference || 'UNKNOWN',
      totalDebit: check.totalDebit,
      totalCredit: check.totalCredit,
      details: check.errors,
    });
  }
  return check;
}

/**
 * Orchestrates Layer 1 (deterministic SAC, tax split, GST/VAT, net amount checks & LLM overrides)
 * and Layer 3 (double-entry ledger balance & reversal verification).
 */
export function runThreeLayerValidationPipeline(params: {
  extracted: ExtractedInvoiceData;
  taxBreakdown: TaxBreakdownResult;
  totalValidation: TotalValidationResult;
  journal: AccountingEntriesBundle;
  explicitSacCode?: string | null;
}): ValidationPipelineReport {
  const { extracted, taxBreakdown: tb, totalValidation, journal } = params;

  const providedSac = extractProvidedSacCode(extracted, params.explicitSacCode);
  const sacCompliance = validateSacCode(providedSac, tb.currency);
  const overridesApplied = detectDeterministicOverrides({
    extracted,
    taxBreakdown: tb,
    sacCompliance,
  });

  // Verify tax split strictly matches intra/inter-state rule and sums cleanly
  const splitSum = roundPaise(tb.cgst + tb.sgst + tb.igst);
  const taxSplitValid =
    Math.abs(roundPaise(splitSum - tb.taxAmount)) === 0 &&
    (tb.taxLabel === 'VAT'
      ? tb.cgst === 0 && tb.sgst === 0
      : tb.supplyType === 'INTRA_STATE'
        ? tb.igst === 0
        : tb.cgst === 0 && tb.sgst === 0);

  // Verify net amount strictly satisfies Net Fare + Taxes + Fee + Tax - Discount
  const sign = extracted.documentType === 'CREDIT_NOTE' || extracted.documentType === 'REFUND' ? -1 : 1;
  const recomputedNet = roundPaise(
    tb.basicFare + tb.taxesTotal + tb.taxableServiceFee + tb.taxAmount - sign * tb.discount
  );
  const netAmountValid =
    Math.abs(roundPaise(recomputedNet - tb.finalBillAmount)) === 0 &&
    (totalValidation.portalBillAmount === 0 || totalValidation.isValid || overridesApplied.some((o) => o.field === 'finalBillAmount'));

  const ledgerCheck = validateDoubleEntryLedger(journal, extracted.documentType);

  return {
    layer1DeterministicPassed:
      taxSplitValid &&
      netAmountValid &&
      tb.sacCode === CANONICAL_TRAVEL_SAC_CODE,
    layer3LedgerBalanced: ledgerCheck.isBalanced,
    sacCompliance,
    overridesApplied,
    overrideCount: overridesApplied.length,
    taxSplitValid,
    netAmountValid,
    ledgerCheck,
  };
}
