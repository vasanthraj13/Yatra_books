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

import {
  normalizeSupplier,
  portalBookingToExtractedInvoice,
  sanitizePortalBookingRow,
} from './ingestion/geminiParser';
import { resolveStateCode } from './calculations/gstCalculator';
import { parseTabularRowsDeterministically } from './ingestion/fileRouter';

test('Finbook source identification, Indian state name resolution, and extraEntries preservation work together', () => {
  assert.equal(normalizeSupplier('TBO Air B2B'), 'TBO');
  assert.equal(normalizeSupplier('Finbook Export Ledger'), 'Finbook');
  assert.equal(resolveStateCode('Karnataka', '', '27'), '29');
  assert.equal(resolveStateCode('', '07AAACT1234A1Z9', '27'), '07');

  const portal = sanitizePortalBookingRow({
    invoiceId: 'FB/26-27/9001',
    pnr: '6E8K2M',
    baseFare: '4,200.00',
    managementFee: '500',
    commission: 120,
    gst: 90,
    bookingAmount: 4790,
    state: 'Karnataka',
    extraEntries: [{ key: 'Cost Center', value: 'Mumbai Corporate' }],
  });

  const extracted = portalBookingToExtractedInvoice({
    portal,
    agencyStateCode: '27',
    hintFallbackFileName: 'finbook_export_dec.csv',
    hintCurrency: 'INR',
    hintCommission: 120,
  });

  assert.equal(extracted.supplierName, 'Finbook');
  assert.equal(extracted.placeOfSupplyStateCode, '29');
  assert.equal(extracted.currency, 'INR');
  assert.equal(extracted.commission, 120);
  assert.equal(extracted.extraFields?.['Cost Center'], 'Mumbai Corporate');

  const det = parseTabularRowsDeterministically(
    [{ 'Document No': 'TBO/101', PNR: 'AI1122', 'Base Fare': 3000, CustomTag: 'VIP-Corp' }],
    '27',
    500,
    'tbo_air_export.csv'
  );
  assert.equal(det.matched, true);
  assert.equal(det.records[0].supplierName, 'TBO');
  assert.equal(det.records[0].extraFields?.CustomTag, 'VIP-Corp');
});

test('parseEmailConfirmationText captures Credit Note documentType, GSTIN, state code, and extraFields', () => {
  const eml = [
    'Subject: Riya Travel Credit Note for Cancelled Flight',
    'Invoice No: RT/CN/7781',
    'PNR: UK9P3L',
    'Ticket Number: 228-9012345678',
    'Passenger Name: Meera Nair',
    'Place of Supply: Tamil Nadu',
    'Base Fare: 4500',
    'Service Fee: 400',
    'Commission: 110',
    'GST: 72',
    'Corporate Desk Code: BLR-CORP-09',
  ].join('\n');

  const parsed = parseEmailConfirmationText({
    fileName: 'riya_cn.eml',
    text: eml,
    agencyStateCode: '27',
  });

  assert.equal(parsed.supplierName, 'Riya');
  assert.equal(parsed.documentType, 'CREDIT_NOTE');
  assert.equal(parsed.refundStatus, 'PENDING');
  assert.equal(parsed.placeOfSupplyStateCode, '33');
  assert.equal(parsed.commission, 110);
  assert.equal(parsed.extraFields?.['Corporate Desk Code'], 'BLR-CORP-09');
});

import {
  detectSourcePlatform,
  detectTargetPlatform,
  TARGET_PLATFORMS,
} from './ingestion/geminiParser';
import {
  detectSourcePlatformFromHeaders,
  parseXmlAccountingDocument,
  routeAndExtractFile,
} from './ingestion/fileRouter';
import {
  buildTallyPrimeXml,
  exportBookingsForPlatform,
} from './accounting/platformExporters';
import type { BookingRecord } from '../types/domain';

test('auto-detects all supported travel and accounting platforms and normalizes state codes', () => {
  assert.ok(TARGET_PLATFORMS.includes('Trams'));
  assert.ok(TARGET_PLATFORMS.includes('Bizom'));
  assert.equal(detectTargetPlatform('Trams Back Office / TBO'), 'Trams');
  assert.equal(detectTargetPlatform('Bizom'), 'Bizom');
  assert.equal(detectTargetPlatform('QuickBooks Online'), 'QuickBooks');
  assert.equal(
    detectSourcePlatformFromHeaders(['Distributor ID', 'Outlet Name', 'Order No', 'Net Bill Value']),
    'Bizom'
  );
  assert.equal(
    detectSourcePlatformFromHeaders(['Invoice No', 'Client Name', 'Client GSTIN', 'Base Fare']),
    'Refrens'
  );
  assert.equal(
    detectSourcePlatformFromHeaders(['Doc Type', 'Doc No', 'Airport Charges', 'Service Fee']),
    'TRAACS'
  );
  assert.equal(
    detectSourcePlatformFromHeaders(['Branch Code', 'Invoice No', 'Ticket No', 'Base Fare']),
    'Trams'
  );
  assert.equal(detectSourcePlatform('Trams Back Office Export'), 'Trams');
  assert.equal(detectSourcePlatform('Bizom Sales Register'), 'Bizom');
  assert.equal(detectSourcePlatform('TRAACS Nucore Invoice'), 'TRAACS');
  assert.equal(detectSourcePlatform('Zoho Books GST Report'), 'ZohoBooks');
  assert.equal(detectSourcePlatform('Zoho Expense Report'), 'ZohoExpense');
  assert.equal(detectSourcePlatform('QuickBooks Online Export'), 'QuickBooks');
  assert.equal(detectSourcePlatform('Vyapar Billing Export'), 'Vyapar');
  assert.equal(detectSourcePlatform('Marg ERP Sales Register'), 'MargERP');
  assert.equal(detectSourcePlatform('Busy Accounting Voucher'), 'Busy');
  assert.equal(detectSourcePlatform('myBillBook Invoice List'), 'myBillBook');
  assert.equal(detectSourcePlatform('Refrens Tax Invoice'), 'Refrens');

  assert.equal(resolveStateCode('Tamil Nadu', '', '27'), '33');
  assert.equal(resolveStateCode('Maharashtra', '', '33'), '27');

  const traacsCsv = parseTabularRowsDeterministically(
    [
      {
        'Doc Type': 'INVOICE',
        'Doc No': 'TRAACS/26-27/501',
        'Issue Date': '15/04/2026',
        'Due Date': '30/04/2026',
        PNR: '6E4TR9',
        'Ticket No': '312-7788990011',
        'Passenger Name': 'Karthik Subramanian',
        'Customer Name': 'Madras Tech Corp',
        'Customer GSTIN': '33AABCM1234F1Z2',
        'Place Of Supply': 'Tamil Nadu',
        'Airport Charges': '650',
        'Base Fare': '4800',
        'Service Fee': '500',
        IGST: '90',
        'Payment Mode': 'NEFT',
        'Bank Reference': 'UTR99881122',
        Commission: '140',
        'Branch Remarks': 'Chennai Desk',
      },
    ],
    '27',
    undefined,
    'traacs_nucore_apr.csv'
  );

  assert.equal(traacsCsv.matched, true);
  const rec = traacsCsv.records[0];
  assert.equal(rec.sourcePlatform, 'TRAACS');
  assert.equal(rec.documentType, 'INVOICE');
  assert.equal(rec.issueDate, '2026-04-15');
  assert.equal(rec.dueDate, '2026-04-30');
  assert.equal(rec.customerName, 'Madras Tech Corp');
  assert.equal(rec.customerGstin, '33AABCM1234F1Z2');
  assert.equal(rec.placeOfSupplyStateCode, '33');
  assert.equal(rec.airportCharges, 650);
  assert.equal(rec.taxesTotal, 650);
  assert.equal(rec.paymentMode, 'NEFT');
  assert.equal(rec.bankReference, 'UTR99881122');
  assert.equal(rec.commission, 140);
  assert.equal(rec.extraFields?.['Branch Remarks'], 'Chennai Desk');
});

test('balanced double-entry journals support RECEIPT, EXPENSE, and VOUCHER document types', () => {
  const receiptTb = calculateFlexibleTaxBreakdown({
    basicFare: 5000,
    taxesTotal: 500,
    discount: 0,
    commission: 0,
    serviceFee: 500,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '27',
    extractedTaxAmount: 90,
    documentType: 'RECEIPT',
  });
  const receiptJournal = buildDoubleEntryJournal({
    reference: 'RCT-101',
    postingDate: '2026-04-18',
    supplierName: 'Tripjack',
    passengerName: 'Aarav Mehta',
    documentType: 'RECEIPT',
    taxBreakdown: receiptTb,
  });
  assert.equal(receiptJournal.voucherType, 'RECEIPT');
  assert.equal(receiptJournal.isBalanced, true);
  assert.equal(receiptJournal.totalDebit, 6090);
  assert.equal(receiptJournal.totalCredit, 6090);

  const expenseTb = calculateFlexibleTaxBreakdown({
    basicFare: 4000,
    taxesTotal: 400,
    discount: 100,
    commission: 0,
    serviceFee: 200,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '33',
    extractedTaxAmount: 36,
    documentType: 'EXPENSE',
  });
  const expenseJournal = buildDoubleEntryJournal({
    reference: 'EXP-202',
    postingDate: '2026-04-18',
    supplierName: 'Other',
    passengerName: 'Travel Desk',
    documentType: 'EXPENSE',
    taxBreakdown: expenseTb,
  });
  assert.equal(expenseJournal.voucherType, 'EXPENSE');
  assert.equal(expenseJournal.isBalanced, true);
  assert.equal(expenseJournal.totalDebit, expenseJournal.totalCredit);
  assert.ok(expenseJournal.lines.some((l) => l.accountCode === '1430' && l.debit === 36));
});

test('parses TallyPrime XML vouchers and exports formula/XML-safe outputs across all 11 platforms', async () => {
  const tallyXml = [
    '<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>',
    '<VOUCHER VCHTYPE="Sales" ACTION="Create">',
    '<DATE>20260418</DATE>',
    '<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>',
    '<VOUCHERNUMBER>TALLY-INV-99</VOUCHERNUMBER>',
    '<PARTYLEDGERNAME>Acme Travels &amp; Co</PARTYLEDGERNAME>',
    '<PARTYGSTIN>27AAACA1234B1Z5</PARTYGSTIN>',
    '<PLACEOFSUPPLY>Maharashtra</PLACEOFSUPPLY>',
    '<PAYMENTMODE>UPI</PAYMENTMODE>',
    '<INSTRUMENTNUMBER>UPI445566</INSTRUMENTNUMBER>',
    '<NARRATION>PNR 6E88KK Ticket 312-1122334455 BOM-BLR</NARRATION>',
    '<COSTCENTRE>CORP-MUM</COSTCENTRE>',
    '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Airfare Sales</LEDGERNAME><AMOUNT>5000.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Airport Taxes</LEDGERNAME><AMOUNT>750.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Service Fee Income</LEDGERNAME><AMOUNT>500.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output CGST</LEDGERNAME><AMOUNT>45.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output SGST</LEDGERNAME><AMOUNT>45.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Acme Travels &amp; Co</LEDGERNAME><AMOUNT>-6340.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>',
  ].join('');

  const xmlParsed = parseXmlAccountingDocument({
    fileName: 'tally_export.xml',
    xmlText: tallyXml,
    agencyStateCode: '27',
  });
  assert.equal(xmlParsed.length, 1);
  assert.equal(xmlParsed[0].sourcePlatform, 'TallyPrime');
  assert.equal(xmlParsed[0].documentNumber, 'TALLY-INV-99');
  assert.equal(xmlParsed[0].customerName, 'Acme Travels & Co');
  assert.equal(xmlParsed[0].pnr, '6E88KK');
  assert.equal(xmlParsed[0].ticketNumber, '312-1122334455');
  assert.equal(xmlParsed[0].sector, 'BOM-BLR');
  assert.equal(xmlParsed[0].basicFare, 5000);
  assert.equal(xmlParsed[0].serviceFee, 500);
  assert.equal(xmlParsed[0].extractedGstAmount, 90);
  assert.equal(xmlParsed[0].paymentMode, 'UPI');
  assert.equal(xmlParsed[0].bankReference, 'UPI445566');
  assert.equal(xmlParsed[0].extraFields?.COSTCENTRE, 'CORP-MUM');

  const routedXml = await routeAndExtractFile({
    fileName: 'tally_export.xml',
    mimeType: 'application/xml',
    fileBase64: Buffer.from(tallyXml, 'utf8').toString('base64'),
    agencyStateCode: '27',
  });
  assert.equal(routedXml.extractionMode, 'TABULAR_DIRECT');
  assert.equal(routedXml.records.length, 1);

  const sampleBooking: BookingRecord = {
    id: 'bk-exp-1',
    tenantId: 't1',
    ownerId: 'u1',
    date: '2026-04-18',
    issueDate: '2026-04-18',
    dueDate: '2026-04-30',
    sourcePlatform: 'TRAACS',
    documentNumber: 'INV-100',
    documentType: 'INVOICE',
    ticketNumber: '098-55667788',
    pnr: 'AI9K8L',
    passengerName: '=cmd|calc',
    customerName: 'Acme & Sons <Corp>',
    customerGstin: '27AAACA1234B1Z5',
    sector: 'BOM-DEL',
    airline: 'Air India',
    supplierName: 'Tripjack',
    supplierGstin: '27AAACT1234A1Z9',
    placeOfSupplyStateCode: '27',
    currency: 'INR',
    basicFare: 5000,
    taxes: [{ name: 'Airport Charges', amount: 750 }],
    taxesNameSummary: 'Airport Charges',
    taxesTotal: 750,
    airportCharges: 750,
    discount: 0,
    commission: 100,
    taxableServiceFee: 500,
    gstRate: 18,
    gstAmount: 90,
    cgst: 45,
    sgst: 45,
    igst: 0,
    extractedGstAmount: 90,
    finalBillAmount: 6340,
    supplyType: 'INTRA_STATE',
    refundStatus: 'NONE',
    paymentMode: 'NEFT',
    bankReference: 'UTR12345',
    duplicateHash: 'h100',
    isDuplicate: false,
    status: 'VERIFIED',
    flags: [],
    sourceFileName: 'traacs.csv',
    extractionMode: 'TABULAR_DIRECT',
    createdAt: '2026-04-18T00:00:00Z',
  };

  for (const platform of TARGET_PLATFORMS) {
    const csvOut = exportBookingsForPlatform([sampleBooking], { platform, format: 'csv' });
    assert.equal(csvOut.recordCount, 1);
    assert.ok(csvOut.content.length > 40, `Expected non-empty CSV for ${platform}`);
    assert.ok(!csvOut.content.includes(',=cmd|calc,'), `Formula not escaped in ${platform}`);

    const jsonOut = exportBookingsForPlatform([sampleBooking], { platform, format: 'json' });
    const parsedJson = JSON.parse(jsonOut.content) as { platform: string; recordCount: number };
    assert.equal(parsedJson.platform, platform);
    assert.equal(parsedJson.recordCount, 1);
  }

  const xmlOut = buildTallyPrimeXml([sampleBooking]);
  assert.ok(xmlOut.includes('<VOUCHERNUMBER>INV-100</VOUCHERNUMBER>'));
  assert.ok(xmlOut.includes('Acme &amp; Sons &lt;Corp&gt;'));
  assert.ok(!xmlOut.includes('<Corp>'));

  const defaultTally = exportBookingsForPlatform([sampleBooking], { platform: 'TallyPrime' });
  assert.equal(defaultTally.format, 'xml');
  assert.ok(defaultTally.content.includes('<ENVELOPE>'));

  const defaultZoho = exportBookingsForPlatform([sampleBooking], { platform: 'ZohoBooks' });
  assert.equal(defaultZoho.format, 'json');
  const zohoPayload = JSON.parse(defaultZoho.content) as {
    platform: string;
    invoices: Array<{
      place_of_supply: string;
      line_items: Array<{ name: string; rate: number }>;
      accounting_entries: { isBalanced: boolean };
    }>;
  };
  assert.equal(zohoPayload.platform, 'ZohoBooks');
  assert.equal(zohoPayload.invoices.length, 1);
  assert.equal(zohoPayload.invoices[0].place_of_supply, '27');
  assert.ok(zohoPayload.invoices[0].line_items.length >= 2);
  assert.equal(zohoPayload.invoices[0].accounting_entries.isBalanced, true);
});
