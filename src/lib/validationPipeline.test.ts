import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertBalancedJournal,
  buildDoubleEntryJournal,
  calculateFlexibleTaxBreakdown,
  CANONICAL_TRAVEL_SAC_CODE,
  exportBookingsForPlatform,
  runAccountingEngine,
  UnbalancedLedgerError,
  validateDoubleEntryLedger,
} from './accountingEngine';
import {
  buildTicketDuplicateKey,
  checkTicketForIssues,
} from './calculations/duplicateGuard';
import { roundPaise } from './calculations/gstCalculator';
import {
  buildSupabaseBookingInsertPayload,
  commitAuditedBookingToSupabase,
  type ExistingBookingSummary,
} from './supabaseServer';
import { sanitizePortalBookingRow } from './ingestion/geminiParser';
import type {
  AccountingEntriesBundle,
  BookingRecord,
  CurrencyCode,
  DocumentType,
  ExtractedInvoiceData,
  IngestPipelineResult,
  SupplierPortal,
  TenantProfile,
} from '../types/domain';
import { validateSacCode } from './validation/validationPipeline';

const AGENCY_STATE = '27'; // Maharashtra

function makeSample(overrides: Partial<ExtractedInvoiceData> & { idLabel: string }): ExtractedInvoiceData {
  const { idLabel, ...rest } = overrides;
  const docType: DocumentType = rest.documentType ?? 'INVOICE';
  const sign = docType === 'CREDIT_NOTE' || docType === 'REFUND' ? -1 : 1;
  const basicFare = rest.basicFare ?? 4500;
  const taxesTotal = rest.taxesTotal ?? 750;
  const serviceFee = rest.serviceFee ?? 500;
  const discount = rest.discount ?? 0;
  const commission = rest.commission ?? 120;
  const pos = rest.placeOfSupplyStateCode ?? AGENCY_STATE;
  const currency: CurrencyCode = rest.currency ?? 'INR';
  const rate = currency === 'INR' ? 18 : 5;
  const rawTax = roundPaise(Math.abs(serviceFee) * (rate / 100));
  const isIntra = currency === 'INR' && pos === AGENCY_STATE;
  const half = isIntra ? roundPaise(rawTax / 2) : 0;
  const otherHalf = isIntra ? roundPaise(rawTax - half) : 0;
  const expectedFinal = roundPaise(
    Math.abs(basicFare) * sign +
      Math.abs(taxesTotal) * sign +
      Math.abs(serviceFee) * sign +
      rawTax * sign -
      sign * Math.abs(discount)
  );

  return {
    date: '2026-12-28',
    documentNumber: `INV/${idLabel}`,
    documentType: docType,
    ticketNumber: `312-9000${idLabel}`,
    pnr: `PN${idLabel.replace(/[^A-Z0-9]/gi, '').slice(-4).toUpperCase().padStart(4, '0')}`,
    passengerName: `Traveler ${idLabel}`,
    sector: 'BOM-DEL',
    airline: 'IndiGo',
    supplierName: 'Tripjack',
    supplierGstin: '27AAACT1234A1Z9',
    placeOfSupplyStateCode: pos,
    currency,
    basicFare,
    taxes: [{ name: 'YQ', amount: taxesTotal }],
    taxesTotal,
    discount,
    commission,
    serviceFee,
    extractedGstAmount: rest.extractedGstAmount ?? rawTax * sign,
    extractedCgst: rest.extractedCgst ?? half * sign,
    extractedSgst: rest.extractedSgst ?? otherHalf * sign,
    extractedIgst: rest.extractedIgst ?? (isIntra ? 0 : rawTax * sign),
    extractedFinalBillAmount: rest.extractedFinalBillAmount ?? expectedFinal,
    refundStatus: docType === 'CREDIT_NOTE' || docType === 'REFUND' ? 'PENDING' : 'NONE',
    extraFields: rest.extraFields ?? { sacCode: '998551' },
    ...rest,
  };
}

function buildFiftyPlusSampleSuite(): {
  idLabel: string;
  category:
    | 'INTRA_STATE'
    | 'INTER_STATE'
    | 'LLM_OVERRIDE'
    | 'CREDIT_REFUND'
    | 'DUPLICATE'
    | 'MULTI_CURRENCY_OTHER';
  extracted: ExtractedInvoiceData;
  expectOverrideField?: string;
  expectDuplicate?: boolean;
  expectReissue?: boolean;
}[] {
  const portals: SupplierPortal[] = ['Tripjack', 'TBO', 'Akbar', 'MakeMyTrip', 'Riya', 'Finbook'];
  const interStates = ['07', '29', '33', '24', '19', '36', '08', '09', '32', '06', '03', '23'];
  const records: ReturnType<typeof buildFiftyPlusSampleSuite> = [];

  // 15 Intra-state GST invoices (varying fees, odd paise splits, discounts, commissions, zero fees)
  const intraFees = [500, 350, 100.01, 333.33, 0, 1250, 75.5, 420, 615.75, 999.99, 275, 450, 825, 199.95, 1500];
  intraFees.forEach((fee, idx) => {
    const num = String(101 + idx);
    records.push({
      idLabel: num,
      category: 'INTRA_STATE',
      extracted: makeSample({
        idLabel: num,
        supplierName: portals[idx % portals.length],
        placeOfSupplyStateCode: '27',
        basicFare: 3200 + idx * 415,
        taxesTotal: 520 + idx * 70,
        serviceFee: fee,
        discount: idx % 3 === 0 ? 100 : 0,
        commission: idx % 2 === 0 ? 150 : 85.25,
        sector: idx % 2 === 0 ? 'BOM-PNQ' : 'BOM-NAG',
      }),
    });
  });

  // 12 Inter-state GST invoices across 12 Indian states
  interStates.forEach((state, idx) => {
    const num = String(201 + idx);
    records.push({
      idLabel: num,
      category: 'INTER_STATE',
      extracted: makeSample({
        idLabel: num,
        supplierName: portals[(idx + 1) % portals.length],
        placeOfSupplyStateCode: state,
        basicFare: 4800 + idx * 320,
        taxesTotal: 810 + idx * 55,
        serviceFee: 400 + idx * 50,
        discount: idx % 4 === 0 ? 150 : 0,
        commission: 110 + idx * 10,
        sector: `BOM-ST${state}`,
      }),
    });
  });

  // 10 LLM / Portal miscalculation override cases
  records.push(
    {
      idLabel: '301',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'taxAmount',
      extracted: makeSample({
        idLabel: '301',
        basicFare: 10000,
        taxesTotal: 1500,
        serviceFee: 500,
        extractedGstAmount: 2160, // LLM mistakenly applied 18% on fare+taxes+fee!
        extractedCgst: 1080,
        extractedSgst: 1080,
        extractedIgst: 0,
      }),
    },
    {
      idLabel: '302',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'igst',
      extracted: makeSample({
        idLabel: '302',
        placeOfSupplyStateCode: '27', // intra-state
        serviceFee: 600,
        extractedGstAmount: 108,
        extractedCgst: 0,
        extractedSgst: 0,
        extractedIgst: 108, // LLM swapped intra-state to IGST!
      }),
    },
    {
      idLabel: '303',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'cgst',
      extracted: makeSample({
        idLabel: '303',
        placeOfSupplyStateCode: '07', // inter-state
        serviceFee: 500,
        extractedGstAmount: 90,
        extractedCgst: 45, // LLM erroneously split inter-state into CGST/SGST
        extractedSgst: 45,
        extractedIgst: 0,
      }),
    },
    {
      idLabel: '304',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'sacCode',
      extracted: makeSample({
        idLabel: '304',
        extraFields: { sacCode: '998311' }, // Non-compliant IT SAC code
      }),
    },
    {
      idLabel: '305',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'sacCode',
      extracted: makeSample({
        idLabel: '305',
        extraFields: {}, // Missing SAC code
      }),
    },
    {
      idLabel: '306',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'sacCode',
      extracted: makeSample({
        idLabel: '306',
        extraFields: { 'HSN/SAC': '999799-MISC' },
      }),
    },
    {
      idLabel: '307',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'finalBillAmount',
      extracted: makeSample({
        idLabel: '307',
        basicFare: 5200,
        taxesTotal: 960,
        serviceFee: 500,
        discount: 200,
        extractedFinalBillAmount: 6750, // LLM forgot to subtract ₹200 discount
      }),
    },
    {
      idLabel: '308',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'taxAmount',
      extracted: makeSample({
        idLabel: '308',
        placeOfSupplyStateCode: '33',
        basicFare: 7200,
        taxesTotal: 1100,
        serviceFee: 400,
        extractedGstAmount: 1494, // LLM taxed base fare + fee
        extractedIgst: 1494,
      }),
    },
    {
      idLabel: '309',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'finalBillAmount',
      extracted: makeSample({
        idLabel: '309',
        basicFare: 3900,
        taxesTotal: 640,
        serviceFee: 350,
        extractedFinalBillAmount: 5100, // Arbitrary LLM hallucinated total
      }),
    },
    {
      idLabel: '310',
      category: 'LLM_OVERRIDE',
      expectOverrideField: 'serviceFee',
      extracted: makeSample({
        idLabel: '310',
        documentType: 'CREDIT_NOTE',
        basicFare: 4000, // Positive raw input on a credit note -> normalized negative
        taxesTotal: 600,
        serviceFee: 400,
        extractedGstAmount: 72,
      }),
    }
  );

  // 10 Credit notes & refund reversals (full, partial, intra/inter-state, retention fees)
  for (let i = 0; i < 10; i++) {
    const num = String(401 + i);
    const isCn = i % 2 === 0;
    const pos = i % 3 === 0 ? '27' : interStates[i];
    const hasRetention = i >= 5;
    records.push({
      idLabel: num,
      category: 'CREDIT_REFUND',
      extracted: makeSample({
        idLabel: num,
        documentNumber: `${isCn ? 'CN' : 'RF'}/${num}`,
        documentType: isCn ? 'CREDIT_NOTE' : 'REFUND',
        supplierName: portals[i % portals.length],
        placeOfSupplyStateCode: pos,
        basicFare: -(3000 + i * 350),
        taxesTotal: -(450 + i * 40),
        serviceFee: -(250 + i * 30),
        discount: i % 4 === 0 ? 75 : 0,
        commission: i % 2 === 0 ? 90 : 0,
        portalDetails: hasRetention
          ? sanitizePortalBookingRow({
              invoiceId: `${isCn ? 'CN' : 'RF'}/${num}`,
              bookingId: `BK-${num}`,
              pnr: `PN${num.slice(-4)}`,
              baseFare: 3000 + i * 350,
              taxes: 450 + i * 40,
              managementFee: 250 + i * 30,
              supplierAmendmentFee: 450,
              resellerAmendmentFee: 150,
            })
          : undefined,
      }),
    });
  }

  // 8 Duplicate file & composite key detection records (exact dup, whitespace/case dup, reissue PNR)
  const dupBase = makeSample({
    idLabel: '101',
    documentNumber: 'INV/101',
    ticketNumber: '312-9000101',
    pnr: 'PN0101',
  });
  const dupBase2 = makeSample({
    idLabel: '201',
    documentNumber: 'INV/201',
    ticketNumber: '312-9000201',
    pnr: 'PN0201',
    placeOfSupplyStateCode: '07',
  });
  records.push(
    { idLabel: '501', category: 'DUPLICATE', expectDuplicate: true, extracted: { ...dupBase } },
    {
      idLabel: '502',
      category: 'DUPLICATE',
      expectDuplicate: true,
      extracted: { ...dupBase, documentNumber: ' inv/101 ', ticketNumber: '312-9000101 ' },
    },
    { idLabel: '503', category: 'DUPLICATE', expectDuplicate: true, extracted: { ...dupBase2 } },
    {
      idLabel: '504',
      category: 'DUPLICATE',
      expectDuplicate: true,
      extracted: { ...dupBase2, documentNumber: 'INV/201', ticketNumber: '312-9000201', pnr: 'pn0201' },
    },
    {
      idLabel: '505',
      category: 'DUPLICATE',
      expectReissue: true,
      extracted: makeSample({
        idLabel: '505',
        documentNumber: 'INV/REISSUE-505',
        ticketNumber: '312-9000505',
        pnr: 'PN0101', // Same PNR as 101, different ticket/doc -> reissue check!
      }),
    },
    {
      idLabel: '506',
      category: 'DUPLICATE',
      expectReissue: true,
      extracted: makeSample({
        idLabel: '506',
        documentNumber: 'INV/REISSUE-506',
        ticketNumber: '312-9000506',
        pnr: 'PN0201',
        placeOfSupplyStateCode: '07',
      }),
    },
    {
      idLabel: '507',
      category: 'DUPLICATE',
      expectDuplicate: false,
      extracted: makeSample({
        idLabel: '507',
        documentNumber: 'INV/507',
        ticketNumber: '312-9000507',
        pnr: 'UNQ507',
      }),
    },
    {
      idLabel: '508',
      category: 'DUPLICATE',
      expectDuplicate: true,
      extracted: makeSample({
        idLabel: '508',
        documentNumber: 'INV/507',
        ticketNumber: '312-9000507',
        pnr: 'UNQ507',
      }),
    }
  );

  // 5 Multi-currency & Receipt / Expense / Voucher records
  records.push(
    {
      idLabel: '601',
      category: 'MULTI_CURRENCY_OTHER',
      extracted: makeSample({ idLabel: '601', currency: 'USD', basicFare: 450, taxesTotal: 90, serviceFee: 30 }),
    },
    {
      idLabel: '602',
      category: 'MULTI_CURRENCY_OTHER',
      extracted: makeSample({ idLabel: '602', currency: 'AED', basicFare: 1200, taxesTotal: 250, serviceFee: 80 }),
    },
    {
      idLabel: '603',
      category: 'MULTI_CURRENCY_OTHER',
      extracted: makeSample({ idLabel: '603', currency: 'EUR', documentType: 'RECEIPT', basicFare: 380, taxesTotal: 75, serviceFee: 25 }),
    },
    {
      idLabel: '604',
      category: 'MULTI_CURRENCY_OTHER',
      extracted: makeSample({ idLabel: '604', currency: 'INR', documentType: 'EXPENSE', placeOfSupplyStateCode: '29', basicFare: 5400, taxesTotal: 890, serviceFee: 300 }),
    },
    {
      idLabel: '605',
      category: 'MULTI_CURRENCY_OTHER',
      extracted: makeSample({ idLabel: '605', currency: 'GBP', documentType: 'VOUCHER', basicFare: 320, taxesTotal: 65, serviceFee: 20 }),
    }
  );

  return records;
}

test('three-layer pipeline processes 60 diverse sample records with 100% balanced ledgers and exact overrides', () => {
  const suite = buildFiftyPlusSampleSuite();
  assert.ok(suite.length >= 50, `Expected at least 50 sample records, got ${suite.length}`);
  assert.equal(suite.length, 60);

  const seenBookings: ExistingBookingSummary[] = [];
  const exportedCandidates: BookingRecord[] = [];
  let duplicateCount = 0;
  let reissueCount = 0;
  let creditRefundCount = 0;
  let overrideCaseCount = 0;

  for (const sample of suite) {
    const out = runAccountingEngine({
      extracted: sample.extracted,
      agencyStateCode: AGENCY_STATE,
      agencyName: 'Travel Agency',
      currency: sample.extracted.currency ?? 'INR',
      taxRate: sample.extracted.currency && sample.extracted.currency !== 'INR' ? 5 : 18,
    });

    // Layer 1: Deterministic tax, SAC 998551, split, and net amount checks always pass
    assert.equal(
      out.validation_report.layer1DeterministicPassed,
      true,
      `Layer 1 failed for record ${sample.idLabel} (${sample.category})`
    );
    assert.equal(
      out.validation_report.taxSplitValid,
      true,
      `Tax split invalid for ${sample.idLabel}`
    );
    assert.equal(
      out.validation_report.netAmountValid,
      true,
      `Net amount invalid for ${sample.idLabel}`
    );
    assert.equal(out.tax_breakdown.sacCode, CANONICAL_TRAVEL_SAC_CODE);
    assert.equal(out.validation_report.sacCompliance.enforcedSacCode, CANONICAL_TRAVEL_SAC_CODE);

    // Layer 3: Every single record produces strictly balanced double-entry journal lines
    assert.equal(
      out.accounting_entries.isBalanced,
      true,
      `Journal unbalanced for record ${sample.idLabel}`
    );
    assert.equal(
      out.accounting_entries.totalDebit,
      out.accounting_entries.totalCredit,
      `Dr != Cr for record ${sample.idLabel}`
    );
    assert.equal(out.validation_report.layer3LedgerBalanced, true);
    const gateCheck = assertBalancedJournal(out.accounting_entries, sample.extracted.documentType);
    assert.equal(gateCheck.isBalanced, true);

    if (sample.category === 'LLM_OVERRIDE' && sample.expectOverrideField) {
      overrideCaseCount += 1;
      assert.ok(
        out.validation_report.overridesApplied.some((o) => o.field === sample.expectOverrideField),
        `Expected override on "${sample.expectOverrideField}" for record ${sample.idLabel}, got: ${JSON.stringify(out.validation_report.overridesApplied)}`
      );
    }

    if (sample.category === 'CREDIT_REFUND') {
      creditRefundCount += 1;
      assert.equal(out.accounting_entries.voucherType, 'CREDIT_NOTE');
      assert.equal(out.validation_report.ledgerCheck.reversalVerified, true);
      assert.ok(out.tax_breakdown.finalBillAmount < 0, `Refund ${sample.idLabel} must have negative bill`);
      const airfareLine = out.accounting_entries.lines.find((l) => l.accountCode === '4010');
      const arLine = out.accounting_entries.lines.find((l) => l.accountCode === '1200');
      assert.ok(airfareLine && airfareLine.debit > 0, `Credit/refund ${sample.idLabel} must debit Airfare Sales`);
      assert.ok(arLine && arLine.credit > 0, `Credit/refund ${sample.idLabel} must credit Customer Receivable`);
    }

    const dupHash = buildTicketDuplicateKey(
      sample.extracted.documentNumber,
      sample.extracted.ticketNumber
    );
    const check = checkTicketForIssues(
      {
        documentNumber: sample.extracted.documentNumber,
        ticketNumber: sample.extracted.ticketNumber,
        pnr: sample.extracted.pnr,
        documentType: sample.extracted.documentType,
        duplicateHash: dupHash,
        gstVariance: out.tax_breakdown.taxVariance,
      },
      seenBookings
    );

    if (sample.expectDuplicate === true) {
      duplicateCount += 1;
      assert.equal(check.isDuplicate, true, `Expected duplicate block on ${sample.idLabel}`);
      assert.equal(check.status, 'DUPLICATE_FLAGGED');
    } else if (sample.expectReissue === true) {
      reissueCount += 1;
      assert.equal(check.isDuplicate, false);
      assert.equal(check.status, 'DUPLICATE_PNR');
    }

    // Track non-duplicate bookings as inserted into ledger
    if (!check.isDuplicate) {
      seenBookings.push({
        documentNumber: sample.extracted.documentNumber,
        ticketNumber: sample.extracted.ticketNumber,
        pnr: sample.extracted.pnr,
        documentType: sample.extracted.documentType,
        duplicateHash: dupHash,
      });
    }

    exportedCandidates.push({
      id: `bk-${sample.idLabel}`,
      tenantId: 'tenant-test',
      ownerId: 'user-test',
      date: sample.extracted.date,
      documentNumber: sample.extracted.documentNumber,
      documentType: sample.extracted.documentType,
      ticketNumber: sample.extracted.ticketNumber,
      pnr: sample.extracted.pnr,
      passengerName: sample.extracted.passengerName,
      sector: sample.extracted.sector,
      airline: sample.extracted.airline,
      supplierName: sample.extracted.supplierName,
      supplierGstin: sample.extracted.supplierGstin,
      placeOfSupplyStateCode: sample.extracted.placeOfSupplyStateCode,
      currency: sample.extracted.currency ?? 'INR',
      basicFare: out.tax_breakdown.basicFare,
      taxes: sample.extracted.taxes,
      taxesNameSummary: 'YQ',
      taxesTotal: out.tax_breakdown.taxesTotal,
      discount: out.tax_breakdown.discount,
      commission: out.tax_breakdown.commission,
      taxableServiceFee: out.tax_breakdown.taxableServiceFee,
      gstRate: out.tax_breakdown.taxRate,
      gstAmount: out.tax_breakdown.taxAmount,
      cgst: out.tax_breakdown.cgst,
      sgst: out.tax_breakdown.sgst,
      igst: out.tax_breakdown.igst,
      extractedGstAmount: sample.extracted.extractedGstAmount,
      finalBillAmount: out.tax_breakdown.finalBillAmount,
      supplyType: out.tax_breakdown.supplyType,
      refundStatus: sample.extracted.refundStatus,
      duplicateHash: dupHash,
      isDuplicate: check.isDuplicate,
      status: check.status,
      flags: check.findings.map((f) => f.type),
      sourceFileName: `sample_${sample.idLabel}.pdf`,
      extractionMode: 'SAMPLE_DEMO',
      createdAt: '2026-12-28T00:00:00Z',
      accounting_entries: out.accounting_entries,
      tax_breakdown: out.tax_breakdown,
      total_validation: out.total_validation,
      validation_report: out.validation_report,
    });
  }

  assert.equal(overrideCaseCount, 10);
  assert.equal(creditRefundCount, 10);
  assert.equal(duplicateCount, 5);
  assert.equal(reissueCount, 2);

  // Confirm duplicates are excluded from platform exports automatically
  const uniqueCount = exportedCandidates.filter((b) => !b.isDuplicate).length;
  const zohoExport = exportBookingsForPlatform(exportedCandidates, { platform: 'ZohoBooks' });
  assert.equal(zohoExport.recordCount, uniqueCount);
  const tallyExport = exportBookingsForPlatform(exportedCandidates, { platform: 'TallyPrime' });
  assert.equal(tallyExport.recordCount, uniqueCount);
});

test('validateSacCode flags missing and non-compliant SAC codes and enforces 998551', () => {
  const valid = validateSacCode('998551', 'INR');
  assert.equal(valid.isCompliant, true);
  assert.equal(valid.wasOverridden, false);

  const missing = validateSacCode(null, 'INR');
  assert.equal(missing.isCompliant, false);
  assert.equal(missing.wasOverridden, true);
  assert.equal(missing.enforcedSacCode, '998551');

  const wrong = validateSacCode('998314', 'INR');
  assert.equal(wrong.isCompliant, false);
  assert.equal(wrong.wasOverridden, true);
  assert.equal(wrong.enforcedSacCode, '998551');
});

test('Layer 3 ledger gate blocks unbalanced journal entries and reversed-polarity refunds before DB write', async () => {
  const tb = calculateFlexibleTaxBreakdown({
    basicFare: 5000,
    taxesTotal: 800,
    discount: 0,
    commission: 100,
    serviceFee: 500,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '27',
    extractedTaxAmount: 90,
  });

  const balanced = buildDoubleEntryJournal({
    reference: 'INV-GATE-1',
    postingDate: '2026-12-28',
    supplierName: 'Tripjack',
    passengerName: 'Test Pax',
    documentType: 'INVOICE',
    taxBreakdown: tb,
  });

  // Tamper one line to create a ₹50 imbalance
  const tampered: AccountingEntriesBundle = {
    ...balanced,
    totalDebit: roundPaise(balanced.totalDebit + 50),
    lines: balanced.lines.map((l, i) => (i === 0 ? { ...l, debit: roundPaise(l.debit + 50) } : l)),
  };

  const check = validateDoubleEntryLedger(tampered, 'INVOICE');
  assert.equal(check.isBalanced, false);
  assert.equal(check.imbalance, 50);
  assert.throws(() => assertBalancedJournal(tampered, 'INVOICE'), UnbalancedLedgerError);

  // Tamper a refund so Customer Receivable (1200) is erroneously debited instead of credited
  const refundTb = calculateFlexibleTaxBreakdown({
    basicFare: 3000,
    taxesTotal: 400,
    discount: 0,
    commission: 0,
    serviceFee: 300,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '27',
    documentType: 'REFUND',
  });
  const badRefund: AccountingEntriesBundle = {
    ...buildDoubleEntryJournal({
      reference: 'RF-BAD-1',
      postingDate: '2026-12-28',
      supplierName: 'TBO',
      passengerName: 'Bad Pax',
      documentType: 'REFUND',
      taxBreakdown: refundTb,
    }),
    lines: [
      { accountCode: '1200', accountName: 'Customer Receivable', accountType: 'ASSET', debit: 1000, credit: 0, memo: 'bad' },
      { accountCode: '4010', accountName: 'Airfare Sales', accountType: 'REVENUE', debit: 0, credit: 1000, memo: 'bad' },
    ],
    totalDebit: 1000,
    totalCredit: 1000,
    isBalanced: true,
  };
  const refundPolarity = validateDoubleEntryLedger(badRefund, 'REFUND');
  assert.equal(refundPolarity.reversalVerified, false);
  assert.equal(refundPolarity.isBalanced, false);

  // Prove commitAuditedBookingToSupabase refuses to call .insert() when unbalanced
  let insertCalled = false;
  const fakeClient = {
    from: () => ({
      insert: () => {
        insertCalled = true;
        throw new Error('Should never reach database insert!');
      },
    }),
  } as unknown as Parameters<typeof commitAuditedBookingToSupabase>[0]['client'];

  const sampleExtracted = makeSample({ idLabel: '999' });
  const engine = runAccountingEngine({ extracted: sampleExtracted, agencyStateCode: '27' });
  const tenant: TenantProfile = {
    id: 't-1',
    ownerId: 'u-1',
    agencyName: 'Travel Agency',
    gstin: '27AABCD1234E1Z5',
    stateCode: '27',
    defaultServiceFee: 500,
    currency: 'INR',
    phone: '',
    email: '',
    createdAt: '2026-12-28T00:00:00Z',
    updatedAt: '2026-12-28T00:00:00Z',
  };
  const badPipeline: IngestPipelineResult = {
    extracted: sampleExtracted,
    gstSplit: {
      supplyType: engine.tax_breakdown.supplyType,
      agencyStateCode: '27',
      placeOfSupplyStateCode: '27',
      basicFare: engine.tax_breakdown.basicFare,
      taxesTotal: engine.tax_breakdown.taxesTotal,
      discount: engine.tax_breakdown.discount,
      commission: engine.tax_breakdown.commission,
      taxableServiceFee: engine.tax_breakdown.taxableServiceFee,
      gstRate: 18,
      cgst: engine.tax_breakdown.cgst,
      sgst: engine.tax_breakdown.sgst,
      igst: engine.tax_breakdown.igst,
      gstAmount: engine.tax_breakdown.taxAmount,
      finalBillAmount: engine.tax_breakdown.finalBillAmount,
      gstVariance: 0,
    },
    duplicateHash: 'h-999',
    sourceFileName: 'bad.pdf',
    extractionMode: 'GEMINI_AI',
    accounting_entries: tampered,
    tax_breakdown: engine.tax_breakdown,
    total_validation: engine.total_validation,
    validation_report: engine.validation_report,
    notifications: engine.notifications,
    audit_status: engine.audit_status,
  };

  assert.throws(
    () =>
      buildSupabaseBookingInsertPayload({
        uid: 'u-1',
        tenant,
        actorEmail: 'ops@example.com',
        pipeline: badPipeline,
        existingBookings: [],
      }),
    UnbalancedLedgerError
  );

  await assert.rejects(
    () =>
      commitAuditedBookingToSupabase({
        client: fakeClient,
        uid: 'u-1',
        tenant,
        actorEmail: 'ops@example.com',
        pipeline: badPipeline,
        existingBookings: [],
      }),
    UnbalancedLedgerError
  );
  assert.equal(insertCalled, false, 'Database insert MUST NOT be called for an unbalanced journal');
});
