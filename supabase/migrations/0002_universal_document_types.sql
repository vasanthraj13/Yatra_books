-- Migration 0002: Expand document_type constraint for universal accounting ingestion
-- Supports INVOICE, CREDIT_NOTE, REFUND, RECEIPT, VOUCHER, and EXPENSE while keeping all RLS policies unchanged.

alter table public.bookings
  drop constraint if exists bookings_document_type_check;

alter table public.bookings
  add constraint bookings_document_type_check
  check (document_type in ('INVOICE', 'CREDIT_NOTE', 'REFUND', 'RECEIPT', 'VOUCHER', 'EXPENSE'));

create index if not exists idx_bookings_pnr on public.bookings(tenant_id, pnr);
create index if not exists idx_bookings_ticket_number on public.bookings(tenant_id, ticket_number);
