import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeHeaderKey,
  parseTabularRowsDeterministically,
} from './fileRouter';
import { parseSafeNumber } from './geminiParser';
import { buildTicketDuplicateKey, checkTicketForIssues } from './duplicateCheck';
import {
  buildFinbookCsv,
  buildPassengerMessage,
  calculateGstBreakdown,
} from './gstCalculator';
import type { BookingRecord } from '../types/domain';

test('normalizeHeaderKey handles spaces, underscores, hyphens, and punctuation', () => {
  assert.equal(normalizeHeaderKey('Booking ID'), 'bookingid');
  assert.equal(normalizeHeaderKey('booking_id'), 'bookingid');
  assert.equal(normalizeHeaderKey('BOOKING-ID'), 'bookingid');
  assert.equal(normalizeHeaderKey('  Customer Email ID  '), 'customeremailid');
});

test('parseSafeNumber handles commas, currency symbols, blanks, and parentheses safely', () => {
  assert.equal(parseSafeNumber('12,450.00'), 12450);
  assert.equal(parseSafeNumber('₹ 5,200.50'), 5200.5);
  assert.equal(parseSafeNumber('(500)'), -500);
  assert.equal(parseSafeNumber(''), 0);
  assert.equal(parseSafeNumber(null), 0);
  assert.equal(parseSafeNumber(undefined), 0);
  assert.equal(parseSafeNumber('not-a-number'), 0);
});

test('flexible CSV/Excel parser maps full B2B portal fields and preserves extraFields', () => {
  const rows = [
    {
      'BOOKING-ID': 'TJ123456789',
      'booking_date': '28/12/2026',
      'Invoice ID': 'TJ/26-27/1041',
      'PNR Ticket Number': '098-4412001041',
      'PNR': 'ai4k2m',
      'Reseller Name': 'Tripjack Partner Desk',
      'Origin': 'BOM',
      'Destination': 'DEL',
      'Airline Code': 'AI',
      'Flight Number': 'AI-864',
      'Cabin Class': 'Economy',
      'Passenger Name': 'Ananya Deshpande',
      'Customer Email ID': 'ananya@example.com',
      'Customer Contact Number': '9820011223',
      'Base Fare': '₹ 12,450.00',
      'YQYR': '1,200',
      'UDF': '480',
      'PSF': '220',
      'JN': '260',
      'Meal Price': '350',
      'Seat Price': '500',
      'Baggage Price': '0',
      'Management Fee': '500',
      'CGST': '45',
      'SGST': '45',
      'IGST': '0',
      'Gross Discount': '100',
      'TDS': '15',
      'Booking Amount': '₹15,900.00',
      'Custom Branch Code': 'MUM-FORT-01',
      'Client Cost Center': 'CC-998',
    },
    // Empty row should be skipped safely without crashing
    { 'BOOKING-ID': '', 'Invoice ID': '', 'Base Fare': '' },
  ];

  const result = parseTabularRowsDeterministically(rows, '27');
  assert.equal(result.matched, true);
  assert.equal(result.records.length, 1);

  const portal = result.portalRows[0];
  assert.equal(portal.bookingId, 'TJ123456789');
  assert.equal(portal.origin, 'BOM');
  assert.equal(portal.destination, 'DEL');
  assert.equal(portal.airlineCode, 'AI');
  assert.equal(portal.flightNumber, 'AI-864');
  assert.equal(portal.baseFare, 12450);
  assert.equal(portal.yqyr, 1200);
  assert.equal(portal.udf, 480);
  assert.equal(portal.mealPrice, 350);
  assert.equal(portal.seatPrice, 500);
  assert.equal(portal.baggagePrice, 0);
  assert.equal(portal.tds, 15);
  assert.equal(portal.bookingAmount, 15900);
  // Missing optional string fields default to null, missing numbers to 0
  assert.equal(portal.amendmentId, null);
  assert.equal(portal.ugst, 0);
  // Extra unrecognized columns preserved
  assert.deepEqual(portal.extraFields, {
    'Custom Branch Code': 'MUM-FORT-01',
    'Client Cost Center': 'CC-998',
  });

  const rec = result.records[0];
  assert.equal(rec.documentNumber, 'TJ/26-27/1041');
  assert.equal(rec.ticketNumber, '098-4412001041');
  assert.equal(rec.pnr, 'AI4K2M');
  assert.equal(rec.sector, 'BOM-DEL');
  assert.equal(rec.basicFare, 12450);
  assert.equal(rec.taxesTotal, 2160);
  assert.equal(rec.serviceFee, 500);
  assert.deepEqual(rec.extraFields, {
    'Custom Branch Code': 'MUM-FORT-01',
    'Client Cost Center': 'CC-998',
  });
});

test('partial CSV with missing columns succeeds with safe null/0 defaults', () => {
  const partialRows = [
    { 'PNR': '6E7P9Q', 'Total Fare': '5,400.00', 'Agency Remark': 'Urgent booking' },
  ];
  const result = parseTabularRowsDeterministically(partialRows, '27');
  assert.equal(result.matched, true);
  assert.equal(result.records.length, 1);
  assert.equal(result.portalRows[0].pnr, '6E7P9Q');
  assert.equal(result.portalRows[0].totalFare, 5400);
  assert.equal(result.portalRows[0].baseFare, 0);
  assert.equal(result.portalRows[0].passengerName, null);
  assert.deepEqual(result.portalRows[0].extraFields, {
    'Agency Remark': 'Urgent booking',
  });
  assert.ok(result.records[0].documentNumber.length > 0);
  assert.ok(result.records[0].ticketNumber.length > 0);
});

test('completely unrecognized spreadsheet headers return matched=false for fallback', () => {
  const messyRows = [{ ColA: 'foo', ColB: 'bar', ColC: 123 }];
  const result = parseTabularRowsDeterministically(messyRows, '27');
  assert.equal(result.matched, false);
  assert.equal(result.records.length, 0);
});

test('duplicateCheck detects exact duplicate ticket and pending refund cleanly', () => {
  const key = buildTicketDuplicateKey('TBO/26-27/88412', '312-9084112001');
  const existing = [
    {
      documentNumber: 'TBO/26-27/88412',
      ticketNumber: '312-9084112001',
      pnr: '6E7P9Q',
      documentType: 'INVOICE' as const,
      duplicateHash: key,
    },
  ];

  const dup = checkTicketForIssues(
    {
      documentNumber: 'tbo/26-27/88412 ',
      ticketNumber: ' 312-9084112001',
      pnr: '6E7P9Q',
      documentType: 'INVOICE',
      duplicateHash: buildTicketDuplicateKey('tbo/26-27/88412 ', ' 312-9084112001'),
      gstVariance: 0,
    },
    existing
  );
  assert.equal(dup.isDuplicate, true);
  assert.equal(dup.status, 'DUPLICATE_FLAGGED');

  const refund = checkTicketForIssues(
    {
      documentNumber: 'TBO/RF/99',
      ticketNumber: '312-999',
      pnr: 'UNMATCHED',
      documentType: 'REFUND',
      duplicateHash: buildTicketDuplicateKey('TBO/RF/99', '312-999'),
      gstVariance: 0,
    },
    existing
  );
  assert.equal(refund.status, 'UNMATCHED_REFUND');
});

test('gstCalculator keeps basic fare 0% GST and generates clean Finbook CSV + WhatsApp message', () => {
  const split = calculateGstBreakdown({
    basicFare: 5200,
    taxesTotal: 960,
    discount: 100,
    commission: 150,
    serviceFee: 500,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '27',
    extractedGstAmount: 90,
  });

  assert.equal(split.cgst, 45);
  assert.equal(split.sgst, 45);
  assert.equal(split.igst, 0);
  assert.equal(split.finalBillAmount, 6650);

  const sample: BookingRecord = {
    id: 'bk_1',
    tenantId: 't_1',
    ownerId: 'u_1',
    date: '2026-12-26',
    documentNumber: 'TJ/26-27/1041',
    documentType: 'INVOICE',
    ticketNumber: '098-4412001041',
    pnr: 'AI4K2M',
    passengerName: 'Ananya Deshpande',
    sector: 'BOM-DEL',
    airline: 'Air India',
    supplierName: 'Tripjack',
    supplierGstin: '27AABCT9124K1Z8',
    placeOfSupplyStateCode: '27',
    basicFare: 5200,
    taxes: [{ name: 'YR', amount: 960 }],
    taxesNameSummary: 'YR, UDF, K3',
    taxesTotal: 960,
    discount: 100,
    commission: 150,
    taxableServiceFee: 500,
    gstRate: 18,
    gstAmount: 90,
    cgst: 45,
    sgst: 45,
    igst: 0,
    extractedGstAmount: 90,
    finalBillAmount: 6650,
    supplyType: 'INTRA_STATE',
    refundStatus: 'NONE',
    duplicateHash: buildTicketDuplicateKey('TJ/26-27/1041', '098-4412001041'),
    isDuplicate: false,
    status: 'VERIFIED',
    flags: [],
    sourceFileName: 'Tripjack_TJ-2627-1041.pdf',
    extractionMode: 'TABULAR_DIRECT',
    createdAt: '2026-12-26T00:00:00.000Z',
  };

  const csv = buildFinbookCsv([sample]);
  assert.ok(csv.startsWith('Date,Document Number,Ticket Number,PNR,Airline,Supplier'));
  assert.ok(csv.includes('Ready for Finbook'));

  const msg = buildPassengerMessage(sample, {
    agencyName: 'Deccan Wings Travel',
    phone: '+91 98200 44110',
  });
  assert.ok(msg.includes('Ticket Number: 098-4412001041'));
  assert.ok(msg.includes('Discount: -₹100.00'));
  assert.ok(msg.includes('Final Bill Amount: ₹6,650.00'));
  assert.ok(!/sha-256|hash|json|api/i.test(msg));
});
