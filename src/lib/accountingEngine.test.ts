import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDoubleEntryJournal,
  buildFinbookJournalCsv,
  buildPassengerNotifications,
  calculateFlexibleTaxBreakdown,
  evaluateAuditStatus,
  formatCurrency,
  runAccountingEngine,
  validateBookingTotal,
} from './accountingEngine';
import { parseEmailConfirmationText } from './ingestion/geminiParser';

test('double-entry journal balances exactly for intra-state GST invoice with discount', () => {
  const tb = calculateFlexibleTaxBreakdown({
    basicFare: 5200,
    taxesTotal: 960,
    discount: 100,
    commission: 150,
    serviceFee: 500,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '27',
    extractedTaxAmount: 90,
    documentType: 'INVOICE',
    currency: 'INR',
    taxRate: 18,
  });

  assert.equal(tb.cgst, 45);
  assert.equal(tb.sgst, 45);
  assert.equal(tb.igst, 0);
  assert.equal(tb.finalBillAmount, 6650);
  assert.equal(tb.isWithinTolerance, true);

  const journal = buildDoubleEntryJournal({
    reference: 'TJ/26-27/1041',
    postingDate: '2026-12-26',
    supplierName: 'Tripjack',
    passengerName: 'Ananya Deshpande',
    documentType: 'INVOICE',
    taxBreakdown: tb,
  });

  assert.equal(journal.isBalanced, true);
  assert.equal(journal.voucherType, 'SALES');
  assert.equal(journal.totalDebit, journal.totalCredit);
  // Leg 1: 6650 Receivable + 100 Discount = 6750; Leg 2: 5200 + 960 Direct Cost = 6160 -> 12910
  assert.equal(journal.totalDebit, 12910);

  const byCode = new Map(journal.lines.map((l) => [l.accountCode, l]));
  assert.equal(byCode.get('1200')?.debit, 6650); // Customer Receivable
  assert.equal(byCode.get('5200')?.debit, 100); // Direct Cost / Discount
  assert.equal(byCode.get('4010')?.credit, 5200); // Airfare Sales
  assert.equal(byCode.get('4020')?.credit, 960); // Airport Taxes
  assert.equal(byCode.get('4100')?.credit, 500); // Service Fee Income
  assert.equal(byCode.get('2210')?.credit, 45); // Output CGST
  assert.equal(byCode.get('2220')?.credit, 45); // Output SGST
  assert.equal(byCode.get('2100')?.credit, 6010); // Supplier Payable (5200+960-150)
  assert.equal(byCode.get('4200')?.credit, 150); // Commission & Markup Income
});

test('inter-state refund generates reversing credit note with Cancellation Fee Revenue', () => {
  const tb = calculateFlexibleTaxBreakdown({
    basicFare: 4000,
    taxesTotal: 600,
    discount: 0,
    commission: 0,
    serviceFee: 300,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '07',
    extractedTaxAmount: 54,
    documentType: 'REFUND',
    currency: 'INR',
  });

  assert.equal(tb.supplyType, 'INTER_STATE');
  assert.equal(tb.igst, -54);
  assert.equal(tb.finalBillAmount, -4954);

  const journal = buildDoubleEntryJournal({
    reference: 'MMT/RF/101',
    postingDate: '2026-12-30',
    supplierName: 'MakeMyTrip',
    passengerName: 'Rohan Joshi',
    documentType: 'REFUND',
    taxBreakdown: tb,
    supplierAmendmentFee: 500,
    resellerAmendmentFee: 200,
  });

  assert.equal(journal.isBalanced, true);
  assert.equal(journal.voucherType, 'CREDIT_NOTE');
  assert.equal(journal.retentionFee, 700);
  assert.equal(journal.totalDebit, journal.totalCredit);
  const arLine = journal.lines.find((l) => l.accountCode === '1200');
  const spLine = journal.lines.find((l) => l.accountCode === '2100');
  const retLine = journal.lines.find((l) => l.accountCode === '4300');
  assert.equal(arLine?.credit, 4254); // 4954 - 700 retention
  assert.equal(arLine?.debit, 0);
  assert.equal(spLine?.debit, 4600); // Supplier Payable debited
  assert.equal(retLine?.credit, 700); // Cancellation Fee Revenue credited
});

test('validateBookingTotal checks Net Fare + Taxes + Fees + GST - Discounts = Final Bill', () => {
  const ok = validateBookingTotal({
    basicFare: 5200,
    taxesTotal: 960,
    serviceFee: 500,
    gstAmount: 90,
    discount: 100,
    portalBillAmount: 6650,
  });
  assert.equal(ok.isValid, true);
  assert.equal(ok.variance, 0);

  const off = validateBookingTotal({
    basicFare: 5200,
    taxesTotal: 960,
    serviceFee: 500,
    gstAmount: 90,
    discount: 100,
    portalBillAmount: 6700,
  });
  assert.equal(off.isValid, false);
  assert.equal(off.variance, 50);
});

test('buildFinbookJournalCsv escapes spreadsheet formulas and skips duplicates', () => {
  const tb = calculateFlexibleTaxBreakdown({
    basicFare: 1000,
    taxesTotal: 200,
    discount: 0,
    commission: 50,
    serviceFee: 100,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '27',
    extractedTaxAmount: 18,
  });
  const journal = buildDoubleEntryJournal({
    reference: 'INV-1',
    postingDate: '2026-12-30',
    supplierName: '=SUM(A1)',
    passengerName: 'Test Pax',
    documentType: 'INVOICE',
    taxBreakdown: tb,
  });
  const csv = buildFinbookJournalCsv(
    [
      {
        id: '1',
        tenantId: 't',
        ownerId: 'u',
        date: '2026-12-30',
        documentNumber: 'INV-1',
        documentType: 'INVOICE',
        ticketNumber: 'TKT-1',
        pnr: 'PNR1',
        passengerName: '=SUM(A1)',
        sector: 'BOM-DEL',
        airline: 'AI',
        supplierName: 'Tripjack',
        supplierGstin: '',
        placeOfSupplyStateCode: '27',
        basicFare: 1000,
        taxes: [],
        taxesNameSummary: 'YQ',
        taxesTotal: 200,
        discount: 0,
        commission: 50,
        taxableServiceFee: 100,
        gstRate: 18,
        gstAmount: 18,
        cgst: 9,
        sgst: 9,
        igst: 0,
        extractedGstAmount: 18,
        finalBillAmount: 1318,
        supplyType: 'INTRA_STATE',
        refundStatus: 'NONE',
        duplicateHash: 'h1',
        isDuplicate: false,
        status: 'VERIFIED',
        flags: [],
        sourceFileName: 'test.csv',
        extractionMode: 'TABULAR_DIRECT',
        createdAt: '2026-12-30T00:00:00Z',
        accounting_entries: journal,
      },
      {
        id: '2',
        tenantId: 't',
        ownerId: 'u',
        date: '2026-12-30',
        documentNumber: 'DUP-SKIP',
        documentType: 'INVOICE',
        ticketNumber: 'TKT-DUP',
        pnr: 'PNRDUP',
        passengerName: 'Duplicate Row',
        sector: 'BOM-DEL',
        airline: 'AI',
        supplierName: 'Tripjack',
        supplierGstin: '',
        placeOfSupplyStateCode: '27',
        basicFare: 1000,
        taxes: [],
        taxesNameSummary: 'YQ',
        taxesTotal: 200,
        discount: 0,
        commission: 50,
        taxableServiceFee: 100,
        gstRate: 18,
        gstAmount: 18,
        cgst: 9,
        sgst: 9,
        igst: 0,
        extractedGstAmount: 18,
        finalBillAmount: 1318,
        supplyType: 'INTRA_STATE',
        refundStatus: 'NONE',
        duplicateHash: 'h2',
        isDuplicate: true,
        status: 'DUPLICATE_FLAGGED',
        flags: ['DUPLICATE_HASH'],
        sourceFileName: 'dup.csv',
        extractionMode: 'TABULAR_DIRECT',
        createdAt: '2026-12-30T00:00:00Z',
        accounting_entries: journal,
      },
    ],
    (b) => b.accounting_entries!
  );
  assert.ok(csv.includes("'=SUM(A1)"));
  assert.ok(!csv.includes('DUP-SKIP'));
  assert.ok(csv.includes('Airfare Sales'));
  assert.ok(csv.includes('Supplier Payable'));
});

test('multi-currency USD invoice uses VAT label, formats $, and respects rounding tolerance', () => {
  const out = runAccountingEngine({
    extracted: {
      date: '2026-12-30',
      documentNumber: 'MMT-INT-901',
      documentType: 'INVOICE',
      ticketNumber: '176-9988776655',
      pnr: 'EK8T4P',
      passengerName: 'Priya Nair',
      sector: 'BOM-DXB',
      airline: 'Emirates',
      supplierName: 'MakeMyTrip',
      supplierGstin: '',
      placeOfSupplyStateCode: '27',
      currency: 'USD',
      basicFare: 420,
      taxes: [{ name: 'YQ', amount: 85 }],
      taxesTotal: 85,
      discount: 0,
      commission: 0,
      serviceFee: 25,
      extractedGstAmount: 1.5, // within $1.00 tolerance of 5% ($1.25)
      extractedCgst: 0,
      extractedSgst: 0,
      extractedIgst: 1.5,
      extractedFinalBillAmount: 531.25,
      refundStatus: 'NONE',
    },
    agencyStateCode: '27',
    agencyName: 'Deccan Wings',
    agencyPhone: '+91 98200 44110',
    currency: 'USD',
    taxRate: 5,
  });

  assert.equal(out.tax_breakdown.taxLabel, 'VAT');
  assert.equal(out.tax_breakdown.taxAmount, 1.25);
  assert.equal(out.tax_breakdown.isWithinTolerance, true);
  assert.equal(out.accounting_entries.isBalanced, true);
  assert.equal(formatCurrency(531.25, 'USD'), '$531.25');
  assert.ok(out.notifications.whatsapp.includes('$531.25'));
  assert.ok(out.notifications.sms.includes('EK8T4P'));
  assert.ok(out.notifications.emailSubject.includes('EK8T4P'));
  assert.equal(out.audit_status.code, 'READY_FOR_FINBOOK');
});

test('evaluateAuditStatus flags GST variance beyond tolerance cleanly', () => {
  const tb = calculateFlexibleTaxBreakdown({
    basicFare: 3000,
    taxesTotal: 500,
    discount: 0,
    commission: 0,
    serviceFee: 500,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '27',
    extractedTaxAmount: 120, // expected 90, variance 30 > 1.00
  });
  const status = evaluateAuditStatus({
    taxBreakdown: tb,
    documentType: 'INVOICE',
    pnr: 'AI1234',
  });
  assert.equal(status.code, 'GST_MISMATCH');
  assert.ok(status.reasons[0].includes('rounding allowance'));
});

test('parseEmailConfirmationText extracts MakeMyTrip email booking confirmation cleanly', () => {
  const eml = [
    'Subject: MakeMyTrip Booking Confirmation',
    'Invoice No: MMT/26-27/4401',
    'PNR: 6E9M4K',
    'Ticket Number: 312-9084440100',
    'Passenger Name: Arjun Mehta',
    'Passenger Email: arjun@example.com',
    'Airline: IndiGo',
    'Sector: BOM-DEL',
    'Date: 29/12/2026',
    'Base Fare: ₹6,200.00',
    'Airline Taxes: ₹1,150.00',
    'Service Fee: ₹500.00',
    'GST: ₹90.00',
    'Total Amount: ₹7,940.00',
  ].join('\n');

  const parsed = parseEmailConfirmationText({
    fileName: 'makemytrip_confirmation.eml',
    text: eml,
    agencyStateCode: '27',
  });

  assert.equal(parsed.supplierName, 'MakeMyTrip');
  assert.equal(parsed.documentNumber, 'MMT/26-27/4401');
  assert.equal(parsed.pnr, '6E9M4K');
  assert.equal(parsed.passengerName, 'Arjun Mehta');
  assert.equal(parsed.passengerEmail, 'arjun@example.com');
  assert.equal(parsed.basicFare, 6200);
  assert.equal(parsed.taxesTotal, 1150);
  assert.equal(parsed.serviceFee, 500);
  assert.equal(parsed.extractedGstAmount, 90);
});

test('buildPassengerNotifications generates plain-language WhatsApp, SMS, and Email outputs', () => {
  const notes = buildPassengerNotifications({
    booking: {
      date: '2026-12-26',
      documentType: 'INVOICE',
      documentNumber: 'TJ/1',
      ticketNumber: '098-11223344',
      pnr: 'AI4K2M',
      passengerName: 'Ananya',
      airline: 'Air India',
      sector: 'BOM-DEL',
      basicFare: 5200,
      taxesTotal: 960,
      taxesNameSummary: 'YQ, UDF',
      taxableServiceFee: 500,
      discount: 100,
      cgst: 45,
      sgst: 45,
      igst: 0,
      gstAmount: 90,
      gstRate: 18,
      supplyType: 'INTRA_STATE',
      finalBillAmount: 6650,
      refundStatus: 'NONE',
      currency: 'INR',
    },
    agency: { agencyName: 'Deccan Wings', phone: '+91 98200 44110', email: 'desk@deccan.in' },
  });

  assert.ok(notes.whatsapp.includes('Final Bill Amount: ₹6,650.00'));
  assert.ok(notes.sms.includes('AI4K2M'));
  assert.ok(notes.emailBody.includes('Basic Airfare'));
  assert.ok(!/jsonb|acid|rollback|sha-256|gemini|regex/i.test(notes.whatsapp + notes.sms + notes.emailBody));
});
