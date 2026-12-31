-- YatraBooks Multi-Tenant B2B Travel Accounting, GST/VAT Auditing & Finbook Reconciliation Schema
-- Compatible with PostgreSQL / Supabase (defaults currency to 'INR', supports multi-currency)

create extension if not exists "pgcrypto";

-- 1. Multi-tenant foundation
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) >= 2),
  slug text not null unique,
  status text not null default 'active' check (status in ('active', 'suspended', 'trial')),
  settings jsonb not null default '{"currency":"INR","homeStateCode":"27","sacCode":"998551","defaultTaxRate":18,"defaultServiceFee":500,"roundingTolerance":1.0}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Travel bookings & financials (UNIQUE constraint blocks duplicate tickets automatically)
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  external_booking_reference text not null,
  client_name text,
  client_email text,
  total_amount numeric(14, 2) not null default 0,
  currency text not null default 'INR' check (char_length(currency) = 3),
  booking_status text not null default 'READY_FOR_FINBOOK' check (
    booking_status in (
      'READY_FOR_FINBOOK',
      'VERIFIED',
      'DUPLICATE_TICKET',
      'REFUND_PENDING',
      'CHECK_REISSUE',
      'GST_MISMATCH',
      'CANCELLED',
      'REFUNDED'
    )
  ),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_bookings_tenant_ext_ref unique (tenant_id, external_booking_reference)
);

-- 3. Audit & variance tracking
create table if not exists public.reconciliation_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  status text not null default 'pending' check (
    status in ('pending', 'matched', 'discrepancy', 'resolved', 'failed')
  ),
  expected_amount numeric(14, 2) not null default 0,
  actual_amount numeric(14, 2) not null default 0,
  discrepancy_amount numeric(14, 2) generated always as (actual_amount - expected_amount) stored,
  discretionary_notes text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Full immutable activity trail (append-only)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_id text,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  changes jsonb not null default '{}'::jsonb,
  ip_address text,
  created_at timestamptz not null default now()
);

-- Required indexes
create index if not exists idx_tenants_id on public.tenants(id);
create index if not exists idx_bookings_tenant_id on public.bookings(tenant_id);
create index if not exists idx_reconciliation_events_tenant_id on public.reconciliation_events(tenant_id);
create index if not exists idx_reconciliation_events_booking_id on public.reconciliation_events(booking_id);
create index if not exists idx_audit_logs_tenant_id on public.audit_logs(tenant_id);
create index if not exists idx_audit_logs_created_at on public.audit_logs(created_at desc);

-- Atomic double-entry ingestion function (rolls back cleanly if any write fails)
create or replace function public.ingest_booking_atomic(
  p_tenant_id uuid,
  p_external_booking_reference text,
  p_client_name text,
  p_client_email text,
  p_total_amount numeric,
  p_currency text,
  p_booking_status text,
  p_metadata jsonb,
  p_expected_amount numeric,
  p_actual_amount numeric,
  p_recon_status text,
  p_recon_notes text,
  p_recon_payload jsonb,
  p_actor_id text,
  p_audit_changes jsonb,
  p_ip_address text default null
)
returns table (booking_id uuid, event_id uuid, audit_id uuid)
language plpgsql
security definer
as $$
declare
  v_booking_id uuid;
  v_event_id uuid;
  v_audit_id uuid;
begin
  insert into public.bookings (
    tenant_id,
    external_booking_reference,
    client_name,
    client_email,
    total_amount,
    currency,
    booking_status,
    metadata
  )
  values (
    p_tenant_id,
    p_external_booking_reference,
    p_client_name,
    p_client_email,
    p_total_amount,
    coalesce(nullif(upper(trim(p_currency)), ''), 'INR'),
    p_booking_status,
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_booking_id;

  insert into public.reconciliation_events (
    tenant_id,
    booking_id,
    status,
    expected_amount,
    actual_amount,
    discretionary_notes,
    payload
  )
  values (
    p_tenant_id,
    v_booking_id,
    p_recon_status,
    p_expected_amount,
    p_actual_amount,
    p_recon_notes,
    coalesce(p_recon_payload, '{}'::jsonb)
  )
  returning id into v_event_id;

  insert into public.audit_logs (
    tenant_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    changes,
    ip_address
  )
  values (
    p_tenant_id,
    p_actor_id,
    'LEDGER_INSERT',
    'booking',
    v_booking_id::text,
    coalesce(p_audit_changes, '{}'::jsonb),
    p_ip_address
  )
  returning id into v_audit_id;

  return query select v_booking_id, v_event_id, v_audit_id;
end;
$$;

-- Prevent accidental edits or deletes on immutable audit logs
create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_logs entries are immutable and cannot be modified or deleted';
end;
$$;

drop trigger if exists trg_audit_logs_immutable on public.audit_logs;
create trigger trg_audit_logs_immutable
before update or delete on public.audit_logs
for each row execute function public.prevent_audit_log_mutation();
