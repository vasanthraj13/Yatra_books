-- YatraBooks Multi-Tenant B2B Travel Accounting, GST/VAT Auditing & Finbook Reconciliation Schema
-- Supabase PostgreSQL + Strict Row Level Security (defaults currency to 'INR')

create extension if not exists "pgcrypto";

-- 1. Multi-tenant agency profile foundation
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  slug text not null unique,
  gstin text not null default '',
  home_state_code text not null default '27',
  default_service_fee numeric(12, 2) not null default 500,
  status text not null default 'active' check (status in ('active', 'suspended', 'trial')),
  settings jsonb not null default '{"currency":"INR","homeStateCode":"27","sacCode":"998551","defaultTaxRate":18,"defaultServiceFee":500,"roundingTolerance":1.0}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Normalized bookings & financials (UNIQUE constraint blocks duplicate tickets automatically)
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  external_booking_reference text not null,
  document_number text not null default '',
  document_type text not null default 'INVOICE' check (document_type in ('INVOICE', 'CREDIT_NOTE', 'REFUND', 'RECEIPT', 'VOUCHER', 'EXPENSE')),
  ticket_number text not null default '',
  pnr text not null default '',
  booking_date text not null default '',
  client_name text,
  client_email text,
  sector text not null default '',
  airline text not null default '',
  supplier_name text not null default 'Other',
  supplier_gstin text not null default '',
  place_of_supply_state_code text not null default '27',
  basic_fare numeric(14, 2) not null default 0,
  taxes_total numeric(14, 2) not null default 0,
  taxes_summary text not null default '',
  discount numeric(14, 2) not null default 0,
  commission numeric(14, 2) not null default 0,
  service_fee numeric(14, 2) not null default 0,
  gst_rate numeric(5, 2) not null default 18,
  cgst numeric(14, 2) not null default 0,
  sgst numeric(14, 2) not null default 0,
  igst numeric(14, 2) not null default 0,
  gst_amount numeric(14, 2) not null default 0,
  extracted_gst_amount numeric(14, 2) not null default 0,
  supply_type text not null default 'INTRA_STATE' check (supply_type in ('INTRA_STATE', 'INTER_STATE')),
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
  duplicate_hash text not null default '',
  is_duplicate boolean not null default false,
  source_file_name text not null default '',
  extraction_mode text not null default 'GEMINI_AI' check (extraction_mode in ('GEMINI_AI', 'TABULAR_DIRECT', 'SAMPLE_DEMO')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_bookings_tenant_ext_ref unique (tenant_id, external_booking_reference)
);

-- 3. Reconciliation audit alerts
create table if not exists public.reconciliation_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  event_type text not null default 'GST_MISMATCH' check (
    event_type in ('DUPLICATE_HASH', 'DUPLICATE_PNR', 'UNMATCHED_REFUND', 'GST_MISMATCH')
  ),
  severity text not null default 'AMBER' check (severity in ('HIGH', 'AMBER', 'INFO')),
  status text not null default 'OPEN' check (status in ('OPEN', 'RESOLVED', 'IGNORED')),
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
  owner_id uuid not null references auth.users(id) on delete cascade,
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
create index if not exists idx_tenants_owner_id on public.tenants(owner_id);
create index if not exists idx_bookings_owner_id on public.bookings(owner_id);
create index if not exists idx_bookings_tenant_id on public.bookings(tenant_id);
create index if not exists idx_bookings_created_at on public.bookings(created_at desc);
create index if not exists idx_reconciliation_events_owner_id on public.reconciliation_events(owner_id);
create index if not exists idx_reconciliation_events_tenant_id on public.reconciliation_events(tenant_id);
create index if not exists idx_reconciliation_events_booking_id on public.reconciliation_events(booking_id);
create index if not exists idx_audit_logs_owner_id on public.audit_logs(owner_id);
create index if not exists idx_audit_logs_tenant_id on public.audit_logs(tenant_id);
create index if not exists idx_audit_logs_created_at on public.audit_logs(created_at desc);

-- ============================================================================
-- Row Level Security (Strict owner_id = auth.uid() across SELECT/INSERT/UPDATE/DELETE)
-- ============================================================================

alter table public.tenants enable row level security;
alter table public.bookings enable row level security;
alter table public.reconciliation_events enable row level security;
alter table public.audit_logs enable row level security;

-- public.tenants RLS policies
drop policy if exists tenants_select_own on public.tenants;
create policy tenants_select_own on public.tenants
  for select using (owner_id = auth.uid());

drop policy if exists tenants_insert_own on public.tenants;
create policy tenants_insert_own on public.tenants
  for insert with check (owner_id = auth.uid());

drop policy if exists tenants_update_own on public.tenants;
create policy tenants_update_own on public.tenants
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists tenants_delete_own on public.tenants;
create policy tenants_delete_own on public.tenants
  for delete using (owner_id = auth.uid());

-- public.bookings RLS policies
drop policy if exists bookings_select_own on public.bookings;
create policy bookings_select_own on public.bookings
  for select using (owner_id = auth.uid());

drop policy if exists bookings_insert_own on public.bookings;
create policy bookings_insert_own on public.bookings
  for insert with check (
    owner_id = auth.uid()
    and exists (
      select 1 from public.tenants t
      where t.id = tenant_id and t.owner_id = auth.uid()
    )
  );

drop policy if exists bookings_update_own on public.bookings;
create policy bookings_update_own on public.bookings
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists bookings_delete_own on public.bookings;
create policy bookings_delete_own on public.bookings
  for delete using (owner_id = auth.uid());

-- public.reconciliation_events RLS policies
drop policy if exists recon_select_own on public.reconciliation_events;
create policy recon_select_own on public.reconciliation_events
  for select using (owner_id = auth.uid());

drop policy if exists recon_insert_own on public.reconciliation_events;
create policy recon_insert_own on public.reconciliation_events
  for insert with check (
    owner_id = auth.uid()
    and exists (
      select 1 from public.tenants t
      where t.id = tenant_id and t.owner_id = auth.uid()
    )
  );

drop policy if exists recon_update_own on public.reconciliation_events;
create policy recon_update_own on public.reconciliation_events
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists recon_delete_own on public.reconciliation_events;
create policy recon_delete_own on public.reconciliation_events
  for delete using (owner_id = auth.uid());

-- public.audit_logs RLS policies
drop policy if exists audit_select_own on public.audit_logs;
create policy audit_select_own on public.audit_logs
  for select using (owner_id = auth.uid());

drop policy if exists audit_insert_own on public.audit_logs;
create policy audit_insert_own on public.audit_logs
  for insert with check (
    owner_id = auth.uid()
    and exists (
      select 1 from public.tenants t
      where t.id = tenant_id and t.owner_id = auth.uid()
    )
  );

drop policy if exists audit_update_own on public.audit_logs;
create policy audit_update_own on public.audit_logs
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists audit_delete_own on public.audit_logs;
create policy audit_delete_own on public.audit_logs
  for delete using (owner_id = auth.uid());

-- Prevent accidental edits or deletes on immutable audit logs at database level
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
