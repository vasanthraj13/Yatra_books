import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  buildDoubleEntryJournal,
  buildPassengerNotifications,
  calculateFlexibleTaxBreakdown,
  evaluateAuditStatus,
  validateBookingTotal,
} from './accountingEngine.ts';
import { checkTicketForIssues } from './calculations/duplicateGuard.ts';
import { formatInr, getPlainStatusLabel } from './calculations/gstCalculator.ts';
import type {
  Database,
  DbBookingStatus,
  DbReconciliationStatus,
  Json,
  ReconciliationDbRow,
} from '../types/supabase.ts';
import type {
  AuditActionType,
  AuditLogEntry,
  BookingRecord,
  BookingStatus,
  CurrencyCode,
  IngestPipelineResult,
  ReconciliationEvent,
  ReconciliationEventType,
  ReconciliationSeverity,
  ReconciliationStatus,
  TenantProfile,
} from '../types/domain.ts';

export const DEFAULT_TENANT_SLUG = 'default-agency-workspace';

export interface SupabaseServerStatus {
  configured: boolean;
  mode: 'connected' | 'pending';
  hasServerAccess: boolean;
}

function getSupabaseEnv(): { url: string; anonKey: string } {
  const url = (
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    process.env.SUPABASE_URL ??
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.SUPABASE_ANON_KEY ??
    ''
  ).trim();
  return { url, anonKey };
}

/**
 * Returns connection readiness without exposing any keys or URLs.
 */
export function getSupabaseServerStatus(): SupabaseServerStatus {
  const { url, anonKey } = getSupabaseEnv();
  const validUrl = /^https?:\/\/.+/i.test(url);
  const configured = Boolean(validUrl && anonKey);

  return {
    configured,
    mode: configured ? 'connected' : 'pending',
    hasServerAccess: configured,
  };
}

/**
 * Creates a per-request Supabase PostgREST client authenticated as the verified user.
 * PostgreSQL Row Level Security (owner_id = auth.uid()) is enforced on every query and mutation.
 */
export function getSupabaseUserClient(accessToken: string): SupabaseClient<Database> | null {
  const { url, anonKey } = getSupabaseEnv();
  if (!/^https?:\/\/.+/i.test(url) || !anonKey || !accessToken) {
    return null;
  }

  return createClient<Database>(url, anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Builds the deterministic booking reference enforced per agency workspace.
 */
export function buildExternalBookingReference(
  documentNumber: string,
  ticketNumber: string,
  pnr?: string
): string {
  const doc = String(documentNumber ?? '').trim().toUpperCase().replace(/\s+/g, '-');
  const ticket = String(ticketNumber ?? '').trim().toUpperCase().replace(/\s+/g, '-');
  const cleanPnr = String(pnr ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (doc && ticket) return `${doc}::${ticket}`.slice(0, 180);
  if (doc && cleanPnr) return `${doc}::${cleanPnr}`.slice(0, 180);
  return (doc || ticket || cleanPnr || `BK-${Date.now()}`).slice(0, 180);
}

export function mapBookingStatusToDb(status: BookingStatus, isDuplicate: boolean): DbBookingStatus {
  if (isDuplicate || status === 'DUPLICATE_FLAGGED') return 'DUPLICATE_TICKET';
  switch (status) {
    case 'VERIFIED':
      return 'READY_FOR_FINBOOK';
    case 'UNMATCHED_REFUND':
      return 'REFUND_PENDING';
    case 'GST_MISMATCH':
      return 'GST_MISMATCH';
    case 'DUPLICATE_PNR':
      return 'CHECK_REISSUE';
    default:
      return 'READY_FOR_FINBOOK';
  }
}

export function mapDbStatusToBooking(dbStatus: string): BookingStatus {
  switch (dbStatus) {
    case 'DUPLICATE_TICKET':
      return 'DUPLICATE_FLAGGED';
    case 'REFUND_PENDING':
      return 'UNMATCHED_REFUND';
    case 'GST_MISMATCH':
      return 'GST_MISMATCH';
    case 'CHECK_REISSUE':
      return 'DUPLICATE_PNR';
    case 'VERIFIED':
    case 'READY_FOR_FINBOOK':
    case 'CANCELLED':
    case 'REFUNDED':
    default:
      return 'VERIFIED';
  }
}

export function mapReconStatusToDb(
  resolution?: 'OPEN' | 'RESOLVED' | 'IGNORED'
): DbReconciliationStatus {
  if (resolution === 'RESOLVED' || resolution === 'IGNORED') {
    return resolution;
  }
  return 'OPEN';
}

export function mapDbReconStatusToApp(status: string): ReconciliationStatus {
  if (status === 'RESOLVED' || status === 'IGNORED') {
    return status;
  }
  return 'OPEN';
}

function asRecord(value: Json | null | undefined): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function parseJsonSafe(raw: string): Json {
  try {
    return JSON.parse(raw) as Json;
  } catch {
    return { raw: raw.slice(0, 2000) };
  }
}

function clipText(value: unknown, max: number): string {
  const s = String(value ?? '').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function finiteNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : fallback;
}

function makeServerId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now()}_${rand}`;
}

export interface TenantDefaultsInput {
  agencyName?: string;
  gstin?: string;
  stateCode?: string;
  defaultServiceFee?: number;
  defaultTaxRate?: number;
  currency?: CurrencyCode;
  phone?: string;
  email?: string;
}

function mapTenantRow(row: Database['public']['Tables']['tenants']['Row']): TenantProfile {
  const settings = asRecord(row.settings);
  const currencyRaw = String(settings.currency ?? 'INR').toUpperCase();
  const validCurrencies = new Set<CurrencyCode>(['INR', 'USD', 'AED', 'EUR', 'GBP', 'SGD']);
  const currency: CurrencyCode = validCurrencies.has(currencyRaw as CurrencyCode)
    ? (currencyRaw as CurrencyCode)
    : 'INR';

  return {
    id: row.id,
    ownerId: row.owner_id,
    agencyName: row.name,
    gstin: row.gstin || String(settings.gstin ?? ''),
    stateCode: (row.home_state_code || String(settings.homeStateCode ?? '27')).padStart(2, '0'),
    defaultServiceFee: finiteNum(row.default_service_fee ?? settings.defaultServiceFee, 500),
    defaultTaxRate: finiteNum(settings.defaultTaxRate, 18),
    currency,
    phone: String(settings.phone ?? ''),
    email: String(settings.email ?? ''),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function ensureUserTenantWorkspace(
  client: SupabaseClient<Database>,
  params: {
    uid: string;
    email?: string | null;
    defaults?: TenantDefaultsInput;
  }
): Promise<TenantProfile> {
  const { uid, email, defaults } = params;

  const { data: existing, error: selectErr } = await client
    .from('tenants')
    .select('*')
    .eq('owner_id', uid)
    .maybeSingle();

  if (selectErr) {
    console.error('Tenant lookup failed:', selectErr.message);
    throw new Error('Unable to load agency workspace.');
  }
  if (existing) {
    return mapTenantRow(existing);
  }

  const stateCode = clipText(defaults?.stateCode ?? '27', 2).padStart(2, '0');
  const cleanState = /^[0-9]{2}$/.test(stateCode) ? stateCode : '27';
  const defaultFee = Math.max(0, finiteNum(defaults?.defaultServiceFee, 500));
  const gstin = clipText(defaults?.gstin ?? '27AABCD1234E1Z5', 15).toUpperCase();

  const settings: Json = {
    currency: defaults?.currency ?? 'INR',
    homeStateCode: cleanState,
    sacCode: '998551',
    defaultTaxRate: finiteNum(defaults?.defaultTaxRate, 18),
    defaultServiceFee: defaultFee,
    roundingTolerance: 1.0,
    gstin,
    phone: clipText(defaults?.phone ?? '+91 98200 44110', 32),
    email: clipText(defaults?.email ?? email ?? 'accounts@deccanwings.in', 160),
  };

  const { data: created, error: insertErr } = await client
    .from('tenants')
    .insert({
      owner_id: uid,
      name: clipText(defaults?.agencyName ?? 'Deccan Wings Travel Pvt Ltd', 120) || 'Travel Agency',
      slug: `user-${uid}`.slice(0, 80),
      gstin,
      home_state_code: cleanState,
      default_service_fee: defaultFee,
      status: 'active',
      settings,
    })
    .select('*')
    .single();

  if (insertErr || !created) {
    // Handle concurrent creation race safely
    if (insertErr?.code === '23505') {
      const { data: retried } = await client
        .from('tenants')
        .select('*')
        .eq('owner_id', uid)
        .maybeSingle();
      if (retried) return mapTenantRow(retried);
    }
    console.error('Tenant creation failed:', insertErr?.message);
    throw new Error('Unable to initialize agency workspace.');
  }

  return mapTenantRow(created);
}

export async function saveTenantToSupabase(
  client: SupabaseClient<Database>,
  params: {
    uid: string;
    email?: string | null;
    updates: Omit<TenantProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
  }
): Promise<TenantProfile> {
  const { uid, email, updates } = params;
  const tenant = await ensureUserTenantWorkspace(client, { uid, email, defaults: updates });
  const stateCode = clipText(updates.stateCode || '27', 2).padStart(2, '0');
  const cleanState = /^[0-9]{2}$/.test(stateCode) ? stateCode : '27';
  const defaultFee = Math.max(0, Math.min(100000, finiteNum(updates.defaultServiceFee, 500)));
  const gstin = clipText(updates.gstin, 15).toUpperCase();

  const nextSettings: Json = {
    currency: updates.currency ?? tenant.currency ?? 'INR',
    homeStateCode: cleanState,
    sacCode: '998551',
    defaultTaxRate: Math.max(
      0,
      Math.min(100, finiteNum(updates.defaultTaxRate, tenant.defaultTaxRate ?? 18))
    ),
    defaultServiceFee: defaultFee,
    roundingTolerance: 1.0,
    gstin,
    phone: clipText(updates.phone, 32),
    email: clipText(updates.email, 160),
  };

  const { data: updated, error } = await client
    .from('tenants')
    .update({
      name: clipText(updates.agencyName || 'Travel Agency', 120),
      gstin,
      home_state_code: cleanState,
      default_service_fee: defaultFee,
      settings: nextSettings,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tenant.id)
    .eq('owner_id', uid)
    .select('*')
    .single();

  if (error || !updated) {
    console.error('Tenant update failed:', error?.message);
    throw new Error('Unable to save agency settings online.');
  }

  return mapTenantRow(updated);
}

function mapDbBookingToApp(
  row: Database['public']['Tables']['bookings']['Row'],
  tenant?: Pick<TenantProfile, 'agencyName' | 'stateCode' | 'phone' | 'email' | 'currency' | 'defaultTaxRate'>
): BookingRecord {
  const meta = asRecord(row.metadata);
  const currency = (row.currency as CurrencyCode) || tenant?.currency || 'INR';
  const posState = (row.place_of_supply_state_code || '27').padStart(2, '0');
  const agencyState = tenant?.stateCode || (row.supply_type === 'INTRA_STATE' ? posState : '27');

  const storedTaxBreakdown = meta.tax_breakdown as BookingRecord['tax_breakdown'] | undefined;
  const taxBreakdown =
    storedTaxBreakdown ??
    calculateFlexibleTaxBreakdown({
      basicFare: finiteNum(row.basic_fare),
      taxesTotal: finiteNum(row.taxes_total),
      discount: finiteNum(row.discount),
      commission: finiteNum(row.commission),
      serviceFee: finiteNum(row.service_fee),
      agencyStateCode: agencyState,
      placeOfSupplyStateCode: posState,
      extractedTaxAmount: finiteNum(row.extracted_gst_amount),
      documentType: row.document_type,
      currency,
      taxRate: finiteNum(row.gst_rate, tenant?.defaultTaxRate ?? 18),
    });

  const portalDetails = meta.portalDetails as BookingRecord['portalDetails'] | undefined;
  const extraFields = meta.extraFields as Record<string, string | number | null> | undefined;

  const accountingEntries =
    (meta.accounting_entries as BookingRecord['accounting_entries'] | undefined) ??
    buildDoubleEntryJournal({
      reference: row.document_number,
      postingDate: row.booking_date || row.created_at.slice(0, 10),
      supplierName: row.supplier_name || 'Other',
      passengerName: row.client_name ?? 'Passenger',
      documentType: row.document_type,
      taxBreakdown,
      supplierAmendmentFee: portalDetails?.supplierAmendmentFee,
      resellerAmendmentFee: portalDetails?.resellerAmendmentFee,
    });

  const totalValidation =
    (meta.total_validation as BookingRecord['total_validation'] | undefined) ??
    validateBookingTotal({
      basicFare: taxBreakdown.basicFare,
      taxesTotal: taxBreakdown.taxesTotal,
      serviceFee: taxBreakdown.taxableServiceFee,
      gstAmount: taxBreakdown.taxAmount,
      discount: taxBreakdown.discount,
      portalBillAmount: finiteNum(row.total_amount, taxBreakdown.finalBillAmount),
      tolerance: taxBreakdown.roundingTolerance,
    });

  const refundStatus: BookingRecord['refundStatus'] =
    (meta.refundStatus as BookingRecord['refundStatus'] | undefined) ??
    (row.document_type === 'CREDIT_NOTE' || row.document_type === 'REFUND' ? 'PENDING' : 'NONE');

  const notifications =
    (meta.notifications as BookingRecord['notifications'] | undefined) ??
    buildPassengerNotifications({
      booking: {
        date: row.booking_date || row.created_at.slice(0, 10),
        documentType: row.document_type,
        documentNumber: row.document_number,
        ticketNumber: row.ticket_number,
        pnr: row.pnr,
        passengerName: row.client_name ?? 'Passenger',
        airline: row.airline,
        sector: row.sector,
        basicFare: finiteNum(row.basic_fare),
        taxesTotal: finiteNum(row.taxes_total),
        taxesNameSummary: row.taxes_summary || 'Taxes',
        taxableServiceFee: finiteNum(row.service_fee),
        discount: finiteNum(row.discount),
        cgst: finiteNum(row.cgst),
        sgst: finiteNum(row.sgst),
        igst: finiteNum(row.igst),
        gstAmount: finiteNum(row.gst_amount),
        gstRate: finiteNum(row.gst_rate, 18),
        supplyType: row.supply_type,
        finalBillAmount: finiteNum(row.total_amount),
        refundStatus,
        currency,
      },
      agency: {
        agencyName: tenant?.agencyName || 'Travel Agency',
        phone: tenant?.phone || '',
        email: tenant?.email || '',
      },
    });

  const status = mapDbStatusToBooking(row.booking_status);
  const isDuplicate = row.is_duplicate || row.booking_status === 'DUPLICATE_TICKET';
  const auditStatus =
    (meta.audit_status as BookingRecord['audit_status'] | undefined) ??
    evaluateAuditStatus({
      bookingStatus: status,
      isDuplicate,
      taxBreakdown,
      documentType: row.document_type,
      pnr: row.pnr,
    });

  const parsedTaxes = Array.isArray(meta.taxes)
    ? (meta.taxes as BookingRecord['taxes'])
    : row.taxes_summary
      ? row.taxes_summary
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean)
          .map((name) => ({ name, amount: 0 }))
      : [];

  return {
    id: row.id,
    tenantId: row.tenant_id,
    ownerId: row.owner_id,
    date: row.booking_date || row.created_at.slice(0, 10),
    documentNumber: row.document_number,
    documentType: row.document_type,
    ticketNumber: row.ticket_number,
    pnr: row.pnr,
    passengerName: row.client_name ?? 'Passenger',
    passengerEmail: row.client_email,
    sector: row.sector,
    airline: row.airline,
    supplierName: (row.supplier_name as BookingRecord['supplierName']) || 'Other',
    supplierGstin: row.supplier_gstin,
    placeOfSupplyStateCode: posState,
    currency,
    basicFare: finiteNum(row.basic_fare),
    taxes: parsedTaxes,
    taxesNameSummary: row.taxes_summary || 'Taxes',
    taxesTotal: finiteNum(row.taxes_total),
    discount: finiteNum(row.discount),
    commission: finiteNum(row.commission),
    taxableServiceFee: finiteNum(row.service_fee),
    gstRate: finiteNum(row.gst_rate, 18),
    gstAmount: finiteNum(row.gst_amount),
    cgst: finiteNum(row.cgst),
    sgst: finiteNum(row.sgst),
    igst: finiteNum(row.igst),
    extractedGstAmount: finiteNum(row.extracted_gst_amount),
    finalBillAmount: finiteNum(row.total_amount),
    supplyType: row.supply_type,
    refundStatus,
    duplicateHash: row.duplicate_hash || row.external_booking_reference,
    isDuplicate,
    status,
    flags: Array.isArray(meta.flags) ? (meta.flags as ReconciliationEventType[]) : [],
    sourceFileName: row.source_file_name,
    extractionMode: row.extraction_mode,
    portalDetails,
    extraFields,
    accounting_entries: accountingEntries,
    tax_breakdown: taxBreakdown,
    total_validation: totalValidation,
    notifications,
    audit_status: auditStatus,
    createdAt: row.created_at,
  };
}

function mapDbEventToApp(row: ReconciliationDbRow): ReconciliationEvent {
  const payload = asRecord(row.payload);
  return {
    id: row.id,
    tenantId: row.tenant_id,
    ownerId: row.owner_id,
    bookingId: row.booking_id,
    eventType: row.event_type,
    severity: row.severity,
    status: mapDbReconStatusToApp(row.status),
    documentNumber: String(payload.documentNumber ?? ''),
    ticketNumber: String(payload.ticketNumber ?? ''),
    pnr: String(payload.pnr ?? ''),
    summary: String(payload.summary ?? row.discretionary_notes ?? 'Review item'),
    duplicateHash: String(payload.duplicateHash ?? ''),
    resolutionNote: String(row.discretionary_notes ?? ''),
    createdAt: row.created_at,
    resolvedAt: row.status !== 'OPEN' ? row.updated_at : undefined,
  };
}

function mapDbAuditToApp(row: Database['public']['Tables']['audit_logs']['Row']): AuditLogEntry {
  const changes = asRecord(row.changes);
  return {
    id: row.id,
    tenantId: row.tenant_id,
    ownerId: row.owner_id,
    bookingId: row.entity_type === 'booking' ? row.entity_id : (changes.bookingId as string | undefined),
    action: (row.action as AuditActionType) || 'LEDGER_INSERT',
    actor: row.actor_id ?? 'Desk Staff',
    reference: String(changes.reference ?? row.entity_id),
    summary: String(changes.summary ?? row.action),
    payloadJson: JSON.stringify(changes.details ?? changes).slice(0, 3900),
    createdAt: row.created_at,
  };
}

export async function loadWorkspaceFromSupabase(
  client: SupabaseClient<Database>,
  params: {
    uid: string;
    email?: string | null;
    defaults?: TenantDefaultsInput;
  }
): Promise<{
  tenant: TenantProfile;
  bookings: BookingRecord[];
  reconciliationEvents: ReconciliationEvent[];
  auditLogs: AuditLogEntry[];
}> {
  const tenant = await ensureUserTenantWorkspace(client, params);

  const [bookingsRes, eventsRes, logsRes] = await Promise.all([
    client
      .from('bookings')
      .select('*')
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false })
      .limit(200),
    client
      .from('reconciliation_events')
      .select('*')
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false })
      .limit(200),
    client
      .from('audit_logs')
      .select('*')
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false })
      .limit(250),
  ]);

  if (bookingsRes.error) {
    console.error('Bookings query failed:', bookingsRes.error.message);
    throw new Error('Unable to load saved tickets.');
  }
  if (eventsRes.error) {
    console.error('Reconciliation query failed:', eventsRes.error.message);
    throw new Error('Unable to load review alerts.');
  }
  if (logsRes.error) {
    console.error('Audit logs query failed:', logsRes.error.message);
    throw new Error('Unable to load activity history.');
  }

  const bookings = (bookingsRes.data ?? []).map((row) => mapDbBookingToApp(row, tenant));
  const reconciliationEvents = (eventsRes.data ?? []).map(mapDbEventToApp);
  const auditLogs = (logsRes.data ?? []).map(mapDbAuditToApp);

  return { tenant, bookings, reconciliationEvents, auditLogs };
}

export type ExistingBookingSummary = Pick<
  BookingRecord,
  'documentNumber' | 'ticketNumber' | 'pnr' | 'documentType' | 'duplicateHash'
>;

export async function fetchExistingBookingsForUser(
  client: SupabaseClient<Database>,
  tenantId: string
): Promise<ExistingBookingSummary[]> {
  const { data, error } = await client
    .from('bookings')
    .select('document_number, ticket_number, pnr, document_type, duplicate_hash')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: false })
    .limit(250);

  if (error) {
    console.error('Existing bookings lookup failed:', error.message);
    throw new Error('Unable to check saved bookings for duplicates.');
  }

  return (data ?? []).map((row) => ({
    documentNumber: row.document_number,
    ticketNumber: row.ticket_number,
    pnr: row.pnr,
    documentType: row.document_type,
    duplicateHash: row.duplicate_hash,
  }));
}

export function buildSupabaseBookingInsertPayload(input: {
  uid: string;
  tenant: TenantProfile;
  actorEmail: string | null;
  pipeline: IngestPipelineResult;
  existingBookings: ExistingBookingSummary[];
  ipAddress?: string | null;
}): {
  booking: BookingRecord;
  events: ReconciliationEvent[];
  logs: AuditLogEntry[];
  bookingRow: Database['public']['Tables']['bookings']['Insert'];
  eventRows: Omit<Database['public']['Tables']['reconciliation_events']['Insert'], 'booking_id'>[];
  auditRows: Omit<Database['public']['Tables']['audit_logs']['Insert'], 'entity_id'>[];
} {
  const { uid, tenant, actorEmail, pipeline, existingBookings, ipAddress } = input;
  const now = new Date().toISOString();
  const { extracted, gstSplit, duplicateHash, sourceFileName, extractionMode } = pipeline;

  const safeDate =
    extracted.date && extracted.date.trim().length >= 8
      ? clipText(extracted.date, 20)
      : now.slice(0, 10);
  const safeDocNum = clipText(extracted.documentNumber || `INV-${Date.now()}`, 100);
  const safeTicketNum = clipText(extracted.ticketNumber || 'NA', 80);
  const safePnr = clipText(extracted.pnr || 'NA', 20);
  const rawPos = String(extracted.placeOfSupplyStateCode ?? '27').trim();
  const safePos = /^[0-9]{1,2}$/.test(rawPos) ? rawPos.padStart(2, '0') : '27';

  const check = checkTicketForIssues(
    {
      documentNumber: safeDocNum,
      ticketNumber: safeTicketNum,
      pnr: safePnr,
      documentType: extracted.documentType,
      duplicateHash,
      gstVariance: gstSplit.gstVariance,
    },
    existingBookings
  );

  const bookingId = makeServerId('bk');
  const taxesNameSummary = extracted.taxes.map((t) => t.name).join(', ') || 'Taxes';
  const refundStatus =
    extracted.refundStatus ??
    (extracted.documentType === 'CREDIT_NOTE' || extracted.documentType === 'REFUND'
      ? 'PENDING'
      : 'NONE');

  const computedAuditStatus = evaluateAuditStatus({
    bookingStatus: check.status,
    isDuplicate: check.isDuplicate,
    taxBreakdown: pipeline.tax_breakdown,
    documentType: extracted.documentType,
    pnr: safePnr,
  });

  const accountingEntries =
    pipeline.accounting_entries ??
    buildDoubleEntryJournal({
      reference: safeDocNum,
      postingDate: safeDate,
      supplierName: extracted.supplierName,
      passengerName: extracted.passengerName,
      documentType: extracted.documentType,
      taxBreakdown: pipeline.tax_breakdown,
      supplierAmendmentFee: extracted.portalDetails?.supplierAmendmentFee,
      resellerAmendmentFee: extracted.portalDetails?.resellerAmendmentFee,
    });

  const totalValidation =
    pipeline.total_validation ??
    validateBookingTotal({
      basicFare: pipeline.tax_breakdown.basicFare,
      taxesTotal: pipeline.tax_breakdown.taxesTotal,
      serviceFee: pipeline.tax_breakdown.taxableServiceFee,
      gstAmount: pipeline.tax_breakdown.taxAmount,
      discount: pipeline.tax_breakdown.discount,
      portalBillAmount:
        extracted.extractedFinalBillAmount || pipeline.tax_breakdown.finalBillAmount,
      tolerance: pipeline.tax_breakdown.roundingTolerance,
    });

  const booking: BookingRecord = {
    id: bookingId,
    tenantId: tenant.id,
    ownerId: uid,
    date: safeDate,
    documentNumber: safeDocNum,
    documentType: extracted.documentType,
    ticketNumber: safeTicketNum,
    pnr: safePnr,
    passengerName: extracted.passengerName,
    passengerEmail: extracted.passengerEmail ?? null,
    sector: extracted.sector,
    airline: extracted.airline,
    supplierName: extracted.supplierName,
    supplierGstin: extracted.supplierGstin,
    placeOfSupplyStateCode: safePos,
    currency: extracted.currency ?? tenant.currency ?? 'INR',
    basicFare: gstSplit.basicFare,
    taxes: extracted.taxes,
    taxesNameSummary,
    taxesTotal: gstSplit.taxesTotal,
    discount: gstSplit.discount,
    commission: gstSplit.commission,
    taxableServiceFee: gstSplit.taxableServiceFee,
    gstRate: gstSplit.gstRate,
    gstAmount: gstSplit.gstAmount,
    cgst: gstSplit.cgst,
    sgst: gstSplit.sgst,
    igst: gstSplit.igst,
    extractedGstAmount: extracted.extractedGstAmount,
    finalBillAmount: gstSplit.finalBillAmount,
    supplyType: gstSplit.supplyType,
    refundStatus,
    duplicateHash,
    isDuplicate: check.isDuplicate,
    status: check.status,
    flags: check.findings.map((f) => f.type),
    sourceFileName,
    extractionMode,
    createdAt: now,
    portalDetails: extracted.portalDetails,
    extraFields: extracted.extraFields,
    accounting_entries: accountingEntries,
    tax_breakdown: pipeline.tax_breakdown,
    total_validation: totalValidation,
    notifications: pipeline.notifications,
    audit_status: computedAuditStatus,
  };

  const events: ReconciliationEvent[] = check.findings.map((f) => ({
    id: makeServerId('rec'),
    tenantId: tenant.id,
    ownerId: uid,
    bookingId,
    eventType: f.type,
    severity: f.severity,
    status: 'OPEN',
    documentNumber: booking.documentNumber,
    ticketNumber: booking.ticketNumber,
    pnr: booking.pnr,
    summary: f.summary,
    duplicateHash,
    resolutionNote: '',
    createdAt: now,
  }));

  const statusLabel = getPlainStatusLabel(booking.status);
  const docTypeWord =
    booking.documentType === 'CREDIT_NOTE'
      ? 'credit note'
      : booking.documentType === 'REFUND'
        ? 'refund'
        : 'invoice';
  const actor = clipText(actorEmail || 'Desk Staff', 160);

  const makeLog = (params: {
    action: AuditActionType;
    reference: string;
    summary: string;
    details: unknown;
  }): AuditLogEntry => {
    let payloadJson = '{}';
    try {
      payloadJson = JSON.stringify(params.details);
    } catch {
      payloadJson = '{}';
    }
    return {
      id: makeServerId('aud'),
      tenantId: tenant.id,
      ownerId: uid,
      bookingId,
      action: params.action,
      actor,
      reference: clipText(params.reference, 140),
      summary: clipText(params.summary, 400),
      payloadJson: clipText(payloadJson, 3900),
      createdAt: now,
    };
  };

  const logs: AuditLogEntry[] = [
    makeLog({
      action: 'AI_EXTRACTION',
      reference: booking.documentNumber,
      summary: `Read ${booking.supplierName} ${docTypeWord} for PNR ${booking.pnr} (${sourceFileName}).`,
      details: extracted,
    }),
    makeLog({
      action: 'GST_SPLIT',
      reference: booking.documentNumber,
      summary:
        gstSplit.supplyType === 'INTRA_STATE'
          ? `18% GST on service fee ${formatInr(gstSplit.taxableServiceFee)}: CGST ${formatInr(gstSplit.cgst)} + SGST ${formatInr(gstSplit.sgst)}.`
          : `18% GST on service fee ${formatInr(gstSplit.taxableServiceFee)}: IGST ${formatInr(gstSplit.igst)}.`,
      details: gstSplit,
    }),
    makeLog({
      action: check.isDuplicate ? 'DUPLICATE_FLAGGED' : 'SHA256_CHECK',
      reference: booking.ticketNumber,
      summary: check.isDuplicate
        ? `Duplicate ticket blocked for ${booking.documentNumber} (Ticket ${booking.ticketNumber}). Kept out of totals.`
        : `Unique ticket reference verified for ${booking.documentNumber} (Ticket ${booking.ticketNumber}).`,
      details: { isDuplicate: check.isDuplicate, status: check.status },
    }),
    makeLog({
      action: 'LEDGER_INSERT',
      reference: booking.documentNumber,
      summary: `Saved entry online as "${statusLabel}" with final bill ${formatInr(booking.finalBillAmount)}.`,
      details: { bookingId, finalBillAmount: booking.finalBillAmount, status: booking.status },
    }),
    ...events.map((ev) =>
      makeLog({
        action: 'RECON_CREATED',
        reference: ev.documentNumber,
        summary: ev.summary,
        details: { eventType: ev.eventType, severity: ev.severity, pnr: ev.pnr },
      })
    ),
  ];

  const baseRef = buildExternalBookingReference(safeDocNum, safeTicketNum, safePnr);
  const externalRef = check.isDuplicate ? `${baseRef}::DUP-${Date.now()}` : baseRef;
  const dbStatus = mapBookingStatusToDb(booking.status, booking.isDuplicate);

  const metadata: Json = {
    extraFields: (booking.extraFields ?? {}) as Json,
    taxes: booking.taxes as unknown as Json,
    flags: booking.flags as unknown as Json,
    refundStatus: booking.refundStatus,
    portalDetails: (booking.portalDetails ?? null) as unknown as Json,
    accounting_entries: accountingEntries as unknown as Json,
    tax_breakdown: pipeline.tax_breakdown as unknown as Json,
    total_validation: totalValidation as unknown as Json,
    notifications: pipeline.notifications as unknown as Json,
    audit_status: computedAuditStatus as unknown as Json,
  };

  const bookingRow: Database['public']['Tables']['bookings']['Insert'] = {
    owner_id: uid,
    tenant_id: tenant.id,
    external_booking_reference: externalRef,
    document_number: safeDocNum,
    document_type: booking.documentType,
    ticket_number: safeTicketNum,
    pnr: safePnr,
    booking_date: safeDate,
    client_name: clipText(booking.passengerName, 160) || null,
    client_email: booking.passengerEmail ? clipText(booking.passengerEmail, 160) : null,
    sector: clipText(booking.sector, 32),
    airline: clipText(booking.airline, 80),
    supplier_name: clipText(booking.supplierName, 60),
    supplier_gstin: clipText(booking.supplierGstin, 20),
    place_of_supply_state_code: safePos,
    basic_fare: finiteNum(booking.basicFare),
    taxes_total: finiteNum(booking.taxesTotal),
    taxes_summary: clipText(booking.taxesNameSummary, 200),
    discount: finiteNum(booking.discount),
    commission: finiteNum(booking.commission),
    service_fee: finiteNum(booking.taxableServiceFee),
    gst_rate: finiteNum(booking.gstRate, 18),
    cgst: finiteNum(booking.cgst),
    sgst: finiteNum(booking.sgst),
    igst: finiteNum(booking.igst),
    gst_amount: finiteNum(booking.gstAmount),
    extracted_gst_amount: finiteNum(booking.extractedGstAmount),
    supply_type: booking.supplyType,
    total_amount: finiteNum(booking.finalBillAmount),
    currency: (booking.currency ?? tenant.currency ?? 'INR').toUpperCase().slice(0, 3),
    booking_status: dbStatus,
    duplicate_hash: duplicateHash,
    is_duplicate: booking.isDuplicate,
    source_file_name: clipText(booking.sourceFileName, 180),
    extraction_mode: booking.extractionMode,
    metadata,
  };

  const expectedAmount = finiteNum(totalValidation.computedTotal ?? booking.finalBillAmount);
  const actualAmount = finiteNum(booking.finalBillAmount);

  const eventRows: Omit<
    Database['public']['Tables']['reconciliation_events']['Insert'],
    'booking_id'
  >[] = events.map((ev) => ({
    owner_id: uid,
    tenant_id: tenant.id,
    event_type: ev.eventType,
    severity: ev.severity,
    status: 'OPEN',
    expected_amount: expectedAmount,
    actual_amount: actualAmount,
    discretionary_notes: clipText(ev.summary, 400),
    payload: {
      documentNumber: ev.documentNumber,
      ticketNumber: ev.ticketNumber,
      pnr: ev.pnr,
      summary: ev.summary,
      duplicateHash: ev.duplicateHash,
    },
  }));

  const auditRows: Omit<Database['public']['Tables']['audit_logs']['Insert'], 'entity_id'>[] =
    logs.map((lg) => ({
      owner_id: uid,
      tenant_id: tenant.id,
      actor_id: clipText(lg.actor || actor, 160),
      action: clipText(lg.action, 80),
      entity_type: 'booking',
      changes: {
        reference: lg.reference,
        summary: lg.summary,
        details: parseJsonSafe(lg.payloadJson),
      },
      ip_address: ipAddress ?? null,
    }));

  return {
    booking,
    events,
    logs,
    bookingRow,
    eventRows,
    auditRows,
  };
}

export async function commitAuditedBookingToSupabase(params: {
  client: SupabaseClient<Database>;
  uid: string;
  tenant: TenantProfile;
  actorEmail: string | null;
  pipeline: IngestPipelineResult;
  existingBookings: ExistingBookingSummary[];
  ipAddress?: string | null;
}): Promise<{
  booking: BookingRecord;
  events: ReconciliationEvent[];
  logs: AuditLogEntry[];
}> {
  const built = buildSupabaseBookingInsertPayload(params);

  const { data: insertedRow, error: insertErr } = await params.client
    .from('bookings')
    .insert(built.bookingRow)
    .select('*')
    .single();

  if (insertErr || !insertedRow) {
    // 23505 = UNIQUE (tenant_id, external_booking_reference) blocked duplicate at Postgres level
    if (insertErr?.code === '23505' || /duplicate key/i.test(insertErr?.message ?? '')) {
      const dupSummary = `Duplicate ticket blocked for ${built.booking.documentNumber} (Ticket ${built.booking.ticketNumber}). Kept out of Finbook totals.`;
      await params.client.from('audit_logs').insert({
        owner_id: params.uid,
        tenant_id: params.tenant.id,
        actor_id: clipText(params.actorEmail || 'Desk Staff', 160),
        action: 'DUPLICATE_FLAGGED',
        entity_type: 'booking',
        entity_id: built.bookingRow.external_booking_reference,
        changes: {
          reference: built.booking.ticketNumber,
          summary: dupSummary,
          details: {
            documentNumber: built.booking.documentNumber,
            ticketNumber: built.booking.ticketNumber,
            pnr: built.booking.pnr,
            duplicateBlocked: true,
          },
        },
        ip_address: params.ipAddress ?? null,
      });

      const dupBooking: BookingRecord = {
        ...built.booking,
        isDuplicate: true,
        status: 'DUPLICATE_FLAGGED',
        flags: Array.from(new Set<ReconciliationEventType>(['DUPLICATE_HASH', ...built.booking.flags])),
        audit_status: {
          code: 'DUPLICATE_TICKET',
          label: 'Duplicate Ticket',
          reasons: [dupSummary],
        },
      };
      return {
        booking: dupBooking,
        events: built.events,
        logs: built.logs,
      };
    }

    console.error('Supabase booking insert failed:', insertErr?.message);
    throw new Error('Unable to save audited ticket online.');
  }

  const savedBookingId = insertedRow.id;
  let savedEvents: ReconciliationEvent[] = [];
  if (built.eventRows.length > 0) {
    const { data: evData, error: evErr } = await params.client
      .from('reconciliation_events')
      .insert(built.eventRows.map((row) => ({ ...row, booking_id: savedBookingId })))
      .select('*');
    if (evErr) {
      console.error('Reconciliation event insert failed:', evErr.message);
    } else {
      savedEvents = (evData ?? []).map(mapDbEventToApp);
    }
  }

  let savedLogs: AuditLogEntry[] = built.logs;
  const { data: logData, error: logErr } = await params.client
    .from('audit_logs')
    .insert(
      built.auditRows.map((row) => ({
        ...row,
        entity_id: savedBookingId,
        changes: {
          ...(row.changes as Record<string, unknown>),
          bookingId: savedBookingId,
        },
      }))
    )
    .select('*');
  if (logErr) {
    console.error('Audit log insert failed:', logErr.message);
  } else if (logData && logData.length > 0) {
    savedLogs = logData.map(mapDbAuditToApp);
  }

  return {
    booking: mapDbBookingToApp(insertedRow, params.tenant),
    events: savedEvents,
    logs: savedLogs,
  };
}

export async function resolveReconciliationInSupabase(
  client: SupabaseClient<Database>,
  params: {
    uid: string;
    eventId: string;
    status: 'RESOLVED' | 'IGNORED';
    resolutionNote: string;
    actorId: string;
    auditLog: AuditLogEntry;
    ipAddress?: string | null;
  }
): Promise<void> {
  const tenant = await ensureUserTenantWorkspace(client, { uid: params.uid });
  const { error: updateErr } = await client
    .from('reconciliation_events')
    .update({
      status: params.status,
      discretionary_notes: clipText(params.resolutionNote, 400),
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.eventId)
    .eq('owner_id', params.uid)
    .eq('tenant_id', tenant.id);

  if (updateErr) {
    console.error('Reconciliation update failed:', updateErr.message);
    throw new Error('Unable to update review item.');
  }

  await client.from('audit_logs').insert({
    owner_id: params.uid,
    tenant_id: tenant.id,
    actor_id: clipText(params.actorId, 160),
    action: params.auditLog.action,
    entity_type: 'reconciliation_event',
    entity_id: params.eventId,
    changes: {
      bookingId: params.auditLog.bookingId ?? null,
      reference: params.auditLog.reference,
      summary: params.auditLog.summary,
      details: parseJsonSafe(params.auditLog.payloadJson),
    },
    ip_address: params.ipAddress ?? null,
  });
}

export async function appendAuditLogToSupabase(
  client: SupabaseClient<Database>,
  params: {
    uid: string;
    actorId: string;
    log: AuditLogEntry;
    ipAddress?: string | null;
  }
): Promise<void> {
  const tenant = await ensureUserTenantWorkspace(client, { uid: params.uid });
  const { error } = await client.from('audit_logs').insert({
    owner_id: params.uid,
    tenant_id: tenant.id,
    actor_id: clipText(params.log.actor || params.actorId, 160),
    action: clipText(params.log.action, 80),
    entity_type: params.log.bookingId ? 'booking' : 'workspace',
    entity_id: clipText(params.log.bookingId || params.log.reference || tenant.id, 160),
    changes: {
      bookingId: params.log.bookingId ?? null,
      reference: params.log.reference,
      summary: params.log.summary,
      details: parseJsonSafe(params.log.payloadJson),
    },
    ip_address: params.ipAddress ?? null,
  });

  if (error) {
    console.error('Audit log append failed:', error.message);
  }
}
