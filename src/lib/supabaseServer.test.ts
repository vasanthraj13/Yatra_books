import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExternalBookingReference,
  buildSupabaseBookingInsertPayload,
  getSupabaseServerStatus,
  mapBookingStatusToDb,
  mapDbReconStatusToApp,
  mapDbStatusToBooking,
  mapReconStatusToDb,
} from './supabaseServer.ts';
import {
  clearSupabaseVerifyCache,
  extractBearerToken,
  verifySupabaseBearerToken,
} from './supabaseTokenVerify.ts';
import {
  buildDoubleEntryJournal,
  calculateFlexibleTaxBreakdown,
  validateBookingTotal,
} from './accountingEngine.ts';
import type { IngestPipelineResult, TenantProfile } from '../types/domain.ts';

function makeMockJwt(expOffsetSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: '00000000-0000-0000-0000-000000000001',
      email: 'agency@deccanwings.in',
      exp: Math.floor(Date.now() / 1000) + expOffsetSeconds,
    })
  ).toString('base64url');
  return `${header}.${payload}.signature`;
}

function makeSamplePipeline(overrides?: Partial<IngestPipelineResult>): IngestPipelineResult {
  const extracted: IngestPipelineResult['extracted'] = {
    date: '2026-04-12',
    documentType: 'INVOICE',
    documentNumber: 'TJ/26-27/1041',
    ticketNumber: '098-4412001041',
    pnr: 'AI4K2M',
    passengerName: 'Aarav Mehta',
    sector: 'BOM-DEL',
    airline: 'Air India',
    supplierName: 'Tripjack',
    supplierGstin: '27AAACT1234A1Z9',
    placeOfSupplyStateCode: '27',
    basicFare: 5200,
    taxes: [{ name: 'YQ', amount: 800 }],
    taxesTotal: 800,
    discount: 0,
    commission: 150,
    serviceFee: 500,
    extractedGstAmount: 90,
    extractedCgst: 45,
    extractedSgst: 45,
    extractedIgst: 0,
    extractedFinalBillAmount: 6590,
    refundStatus: 'NONE',
    currency: 'INR',
    extraFields: { seatPreference: '14A' },
  };
  const taxBreakdown = calculateFlexibleTaxBreakdown({
    basicFare: 5200,
    taxesTotal: 800,
    discount: 0,
    commission: 150,
    serviceFee: 500,
    agencyStateCode: '27',
    placeOfSupplyStateCode: '27',
    extractedTaxAmount: 90,
    documentType: 'INVOICE',
    currency: 'INR',
    taxRate: 18,
  });
  const accountingEntries = buildDoubleEntryJournal({
    reference: extracted.documentNumber,
    postingDate: extracted.date,
    supplierName: extracted.supplierName,
    passengerName: extracted.passengerName,
    documentType: extracted.documentType,
    taxBreakdown,
  });
  const totalValidation = validateBookingTotal({
    basicFare: taxBreakdown.basicFare,
    taxesTotal: taxBreakdown.taxesTotal,
    serviceFee: taxBreakdown.taxableServiceFee,
    gstAmount: taxBreakdown.taxAmount,
    discount: taxBreakdown.discount,
    portalBillAmount: extracted.extractedFinalBillAmount,
    tolerance: taxBreakdown.roundingTolerance,
  });

  return {
    extracted,
    gstSplit: {
      supplyType: 'INTRA_STATE',
      agencyStateCode: '27',
      placeOfSupplyStateCode: '27',
      basicFare: 5200,
      taxesTotal: 800,
      discount: 0,
      commission: 150,
      taxableServiceFee: 500,
      gstRate: 18,
      cgst: 45,
      sgst: 45,
      igst: 0,
      gstAmount: 90,
      finalBillAmount: 6590,
      gstVariance: 0,
    },
    duplicateHash: 'sha256_sample_hash_1041',
    sourceFileName: 'tripjack_1041.pdf',
    extractionMode: 'GEMINI_AI',
    accounting_entries: accountingEntries,
    tax_breakdown: taxBreakdown,
    total_validation: totalValidation,
    notifications: {
      whatsapp: 'WhatsApp summary',
      sms: 'SMS summary',
      emailSubject: 'Email subject',
      emailBody: 'Email body',
    },
    audit_status: {
      code: 'READY_FOR_FINBOOK',
      label: 'Ready for Finbook',
      reasons: [],
    },
    ...overrides,
  };
}

test('buildExternalBookingReference creates stable normalized unique keys', () => {
  assert.equal(
    buildExternalBookingReference('TJ/26-27/1041', '098 4412001041', 'ai4k2m'),
    'TJ/26-27/1041::098-4412001041'
  );
  assert.equal(
    buildExternalBookingReference('tj/26-27/1041', '', 'ai4k2m'),
    'TJ/26-27/1041::AI4K2M'
  );
});

test('status mappers stay aligned with Supabase schema enums', () => {
  assert.equal(mapBookingStatusToDb('VERIFIED', false), 'READY_FOR_FINBOOK');
  assert.equal(mapBookingStatusToDb('VERIFIED', true), 'DUPLICATE_TICKET');
  assert.equal(mapBookingStatusToDb('UNMATCHED_REFUND', false), 'REFUND_PENDING');
  assert.equal(mapBookingStatusToDb('GST_MISMATCH', false), 'GST_MISMATCH');
  assert.equal(mapBookingStatusToDb('DUPLICATE_PNR', false), 'CHECK_REISSUE');

  assert.equal(mapDbStatusToBooking('READY_FOR_FINBOOK'), 'VERIFIED');
  assert.equal(mapDbStatusToBooking('DUPLICATE_TICKET'), 'DUPLICATE_FLAGGED');
  assert.equal(mapDbStatusToBooking('REFUND_PENDING'), 'UNMATCHED_REFUND');
  assert.equal(mapDbStatusToBooking('GST_MISMATCH'), 'GST_MISMATCH');
  assert.equal(mapDbStatusToBooking('CHECK_REISSUE'), 'DUPLICATE_PNR');
});

test('reconciliation status mappers enforce OPEN / RESOLVED / IGNORED', () => {
  assert.equal(mapReconStatusToDb(), 'OPEN');
  assert.equal(mapReconStatusToDb('OPEN'), 'OPEN');
  assert.equal(mapReconStatusToDb('RESOLVED'), 'RESOLVED');
  assert.equal(mapReconStatusToDb('IGNORED'), 'IGNORED');

  assert.equal(mapDbReconStatusToApp('OPEN'), 'OPEN');
  assert.equal(mapDbReconStatusToApp('RESOLVED'), 'RESOLVED');
  assert.equal(mapDbReconStatusToApp('IGNORED'), 'IGNORED');
});

test('getSupabaseServerStatus never leaks secrets and defaults to pending when unset', () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  try {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const status = getSupabaseServerStatus();
    assert.deepEqual(status, {
      configured: false,
      mode: 'pending',
      hasServerAccess: false,
    });
  } finally {
    if (prevUrl !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevAnon !== undefined) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
  }
});

test('verifySupabaseBearerToken extracts, validates, and rejects expired or invalid Bearer tokens', async () => {
  clearSupabaseVerifyCache();
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken('Bearer invalid'), null);

  const validJwt = makeMockJwt(300);
  const expiredJwt = makeMockJwt(-60);

  // Expired JWT is rejected before hitting network
  let called = false;
  const expiredRes = await verifySupabaseBearerToken(`Bearer ${expiredJwt}`, {
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: 'anon-key',
    fetchImpl: async () => {
      called = true;
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(expiredRes, null);
  assert.equal(called, false);

  // Valid JWT verifies against /auth/v1/user and sets uid + email
  const validRes = await verifySupabaseBearerToken(`Bearer ${validJwt}`, {
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: 'anon-key',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://demo.supabase.co/auth/v1/user');
      assert.equal((init?.headers as Record<string, string>)?.apikey, 'anon-key');
      return new Response(
        JSON.stringify({ id: 'user-uuid-123', email: 'accounts@deccanwings.in' }),
        { status: 200 }
      );
    },
  });
  assert.deepEqual(validRes, {
    uid: 'user-uuid-123',
    email: 'accounts@deccanwings.in',
    accessToken: validJwt,
  });

  // 401 from Supabase Auth rejects cleanly
  clearSupabaseVerifyCache();
  const rejectedRes = await verifySupabaseBearerToken(`Bearer ${validJwt}`, {
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: 'anon-key',
    fetchImpl: async () => new Response('Unauthorized', { status: 401 }),
  });
  assert.equal(rejectedRes, null);
});

test('buildSupabaseBookingInsertPayload scopes owner_id, tenant_id, metadata.extraFields, and blocks duplicates', () => {
  const tenant: TenantProfile = {
    id: 'tenant-uuid-1',
    ownerId: 'owner-uuid-1',
    agencyName: 'Deccan Wings Travel Pvt Ltd',
    gstin: '27AABCD1234E1Z5',
    stateCode: '27',
    defaultServiceFee: 500,
    defaultTaxRate: 18,
    currency: 'INR',
    phone: '+91 98200 44110',
    email: 'accounts@deccanwings.in',
    createdAt: '2026-04-01T00:00:00Z',
    updatedAt: '2026-04-01T00:00:00Z',
  };

  const pipeline = makeSamplePipeline();
  const cleanBuild = buildSupabaseBookingInsertPayload({
    uid: 'owner-uuid-1',
    tenant,
    actorEmail: 'accounts@deccanwings.in',
    pipeline,
    existingBookings: [],
  });

  assert.equal(cleanBuild.bookingRow.owner_id, 'owner-uuid-1');
  assert.equal(cleanBuild.bookingRow.tenant_id, 'tenant-uuid-1');
  assert.equal(cleanBuild.bookingRow.currency, 'INR');
  assert.equal(cleanBuild.bookingRow.external_booking_reference, 'TJ/26-27/1041::098-4412001041');
  assert.equal(cleanBuild.bookingRow.is_duplicate, false);
  assert.deepEqual(
    (cleanBuild.bookingRow.metadata as { extraFields?: Record<string, unknown> }).extraFields,
    { seatPreference: '14A' }
  );

  // Submitting same duplicateHash/ticket flags duplicate and creates OPEN reconciliation alert
  const dupBuild = buildSupabaseBookingInsertPayload({
    uid: 'owner-uuid-1',
    tenant,
    actorEmail: 'accounts@deccanwings.in',
    pipeline,
    existingBookings: [
      {
        documentNumber: 'TJ/26-27/1041',
        ticketNumber: '098-4412001041',
        pnr: 'AI4K2M',
        documentType: 'INVOICE',
        duplicateHash: 'sha256_sample_hash_1041',
      },
    ],
  });

  assert.equal(dupBuild.booking.isDuplicate, true);
  assert.equal(dupBuild.bookingRow.is_duplicate, true);
  assert.equal(dupBuild.bookingRow.booking_status, 'DUPLICATE_TICKET');
  assert.equal(dupBuild.eventRows.length, 1);
  assert.equal(dupBuild.eventRows[0].owner_id, 'owner-uuid-1');
  assert.equal(dupBuild.eventRows[0].status, 'OPEN');
});
