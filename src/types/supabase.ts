/**
 * TypeScript schema definition aligned with YatraBooks' 4 PostgreSQL tables:
 * - public.tenants
 * - public.bookings
 * - public.reconciliation_events
 * - public.audit_logs
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type DbTenantStatus = 'active' | 'suspended' | 'trial';

export type DbDocumentType =
  | 'INVOICE'
  | 'CREDIT_NOTE'
  | 'REFUND'
  | 'RECEIPT'
  | 'VOUCHER'
  | 'EXPENSE';

export type DbBookingStatus =
  | 'READY_FOR_FINBOOK'
  | 'VERIFIED'
  | 'DUPLICATE_TICKET'
  | 'REFUND_PENDING'
  | 'CHECK_REISSUE'
  | 'GST_MISMATCH'
  | 'CANCELLED'
  | 'REFUNDED';

export type DbReconciliationEventType =
  | 'DUPLICATE_HASH'
  | 'DUPLICATE_PNR'
  | 'UNMATCHED_REFUND'
  | 'GST_MISMATCH';

export type DbReconciliationSeverity = 'HIGH' | 'AMBER' | 'INFO';

export type DbReconciliationStatus = 'OPEN' | 'RESOLVED' | 'IGNORED';

export interface Database {
  public: {
    Tables: {
      tenants: {
        Row: {
          id: string;
          owner_id: string;
          name: string;
          slug: string;
          gstin: string;
          home_state_code: string;
          default_service_fee: number;
          status: DbTenantStatus;
          settings: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          name: string;
          slug: string;
          gstin?: string;
          home_state_code?: string;
          default_service_fee?: number;
          status?: DbTenantStatus;
          settings?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          name?: string;
          slug?: string;
          gstin?: string;
          home_state_code?: string;
          default_service_fee?: number;
          status?: DbTenantStatus;
          settings?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      bookings: {
        Row: {
          id: string;
          owner_id: string;
          tenant_id: string;
          external_booking_reference: string;
          document_number: string;
          document_type: DbDocumentType;
          ticket_number: string;
          pnr: string;
          booking_date: string;
          client_name: string | null;
          client_email: string | null;
          sector: string;
          airline: string;
          supplier_name: string;
          supplier_gstin: string;
          place_of_supply_state_code: string;
          basic_fare: number;
          taxes_total: number;
          taxes_summary: string;
          discount: number;
          commission: number;
          service_fee: number;
          gst_rate: number;
          cgst: number;
          sgst: number;
          igst: number;
          gst_amount: number;
          extracted_gst_amount: number;
          supply_type: 'INTRA_STATE' | 'INTER_STATE';
          total_amount: number;
          currency: string;
          booking_status: DbBookingStatus;
          duplicate_hash: string;
          is_duplicate: boolean;
          source_file_name: string;
          extraction_mode: 'GEMINI_AI' | 'TABULAR_DIRECT' | 'SAMPLE_DEMO';
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          tenant_id: string;
          external_booking_reference: string;
          document_number?: string;
          document_type?: DbDocumentType;
          ticket_number?: string;
          pnr?: string;
          booking_date?: string;
          client_name?: string | null;
          client_email?: string | null;
          sector?: string;
          airline?: string;
          supplier_name?: string;
          supplier_gstin?: string;
          place_of_supply_state_code?: string;
          basic_fare?: number;
          taxes_total?: number;
          taxes_summary?: string;
          discount?: number;
          commission?: number;
          service_fee?: number;
          gst_rate?: number;
          cgst?: number;
          sgst?: number;
          igst?: number;
          gst_amount?: number;
          extracted_gst_amount?: number;
          supply_type?: 'INTRA_STATE' | 'INTER_STATE';
          total_amount?: number;
          currency?: string;
          booking_status?: DbBookingStatus;
          duplicate_hash?: string;
          is_duplicate?: boolean;
          source_file_name?: string;
          extraction_mode?: 'GEMINI_AI' | 'TABULAR_DIRECT' | 'SAMPLE_DEMO';
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          tenant_id?: string;
          external_booking_reference?: string;
          document_number?: string;
          document_type?: DbDocumentType;
          ticket_number?: string;
          pnr?: string;
          booking_date?: string;
          client_name?: string | null;
          client_email?: string | null;
          sector?: string;
          airline?: string;
          supplier_name?: string;
          supplier_gstin?: string;
          place_of_supply_state_code?: string;
          basic_fare?: number;
          taxes_total?: number;
          taxes_summary?: string;
          discount?: number;
          commission?: number;
          service_fee?: number;
          gst_rate?: number;
          cgst?: number;
          sgst?: number;
          igst?: number;
          gst_amount?: number;
          extracted_gst_amount?: number;
          supply_type?: 'INTRA_STATE' | 'INTER_STATE';
          total_amount?: number;
          currency?: string;
          booking_status?: DbBookingStatus;
          duplicate_hash?: string;
          is_duplicate?: boolean;
          source_file_name?: string;
          extraction_mode?: 'GEMINI_AI' | 'TABULAR_DIRECT' | 'SAMPLE_DEMO';
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bookings_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      reconciliation_events: {
        Row: {
          id: string;
          owner_id: string;
          tenant_id: string;
          booking_id: string;
          event_type: DbReconciliationEventType;
          severity: DbReconciliationSeverity;
          status: DbReconciliationStatus;
          expected_amount: number;
          actual_amount: number;
          discrepancy_amount: number;
          discretionary_notes: string | null;
          payload: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          tenant_id: string;
          booking_id: string;
          event_type?: DbReconciliationEventType;
          severity?: DbReconciliationSeverity;
          status?: DbReconciliationStatus;
          expected_amount?: number;
          actual_amount?: number;
          discretionary_notes?: string | null;
          payload?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          tenant_id?: string;
          booking_id?: string;
          event_type?: DbReconciliationEventType;
          severity?: DbReconciliationSeverity;
          status?: DbReconciliationStatus;
          expected_amount?: number;
          actual_amount?: number;
          discretionary_notes?: string | null;
          payload?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'reconciliation_events_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reconciliation_events_booking_id_fkey';
            columns: ['booking_id'];
            isOneToOne: false;
            referencedRelation: 'bookings';
            referencedColumns: ['id'];
          },
        ];
      };
      audit_logs: {
        Row: {
          id: string;
          owner_id: string;
          tenant_id: string;
          actor_id: string | null;
          action: string;
          entity_type: string;
          entity_id: string;
          changes: Json;
          ip_address: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          tenant_id: string;
          actor_id?: string | null;
          action: string;
          entity_type: string;
          entity_id: string;
          changes?: Json;
          ip_address?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          tenant_id?: string;
          actor_id?: string | null;
          action?: string;
          entity_type?: string;
          entity_id?: string;
          changes?: Json;
          ip_address?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'audit_logs_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

export type TenantRow = Database['public']['Tables']['tenants']['Row'];
export type BookingDbRow = Database['public']['Tables']['bookings']['Row'];
export type ReconciliationDbRow = Database['public']['Tables']['reconciliation_events']['Row'];
export type AuditLogDbRow = Database['public']['Tables']['audit_logs']['Row'];
