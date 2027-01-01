import type { PortalBookingRow, TotalValidationResult } from './booking';

export type SupplierPortal = 'TBO' | 'Akbar' | 'Riya' | 'Tripjack' | 'MakeMyTrip' | 'Finbook' | 'Other';

export type SourcePlatform =
  | 'Tripjack'
  | 'TBO'
  | 'Trams'
  | 'Akbar'
  | 'Riya'
  | 'MakeMyTrip'
  | 'Finbook'
  | 'TRAACS'
  | 'TallyPrime'
  | 'ZohoBooks'
  | 'ZohoExpense'
  | 'QuickBooks'
  | 'Vyapar'
  | 'MargERP'
  | 'Busy'
  | 'Bizom'
  | 'myBillBook'
  | 'Refrens'
  | 'Other';

export type TargetPlatform =
  | 'Finbook'
  | 'TRAACS'
  | 'Trams'
  | 'TallyPrime'
  | 'ZohoBooks'
  | 'ZohoExpense'
  | 'QuickBooks'
  | 'Vyapar'
  | 'MargERP'
  | 'Busy'
  | 'Bizom'
  | 'myBillBook'
  | 'Refrens';

export type DocumentType = 'INVOICE' | 'CREDIT_NOTE' | 'REFUND' | 'RECEIPT' | 'VOUCHER' | 'EXPENSE';
export type SupplyType = 'INTRA_STATE' | 'INTER_STATE';
export type RefundStatus = 'NONE' | 'PENDING' | 'PROCESSED';
export type CurrencyCode = 'INR' | 'USD' | 'AED' | 'EUR' | 'GBP' | 'SGD';

export type BookingStatus =
  | 'VERIFIED'
  | 'DUPLICATE_FLAGGED'
  | 'UNMATCHED_REFUND'
  | 'GST_MISMATCH'
  | 'DUPLICATE_PNR';

export type AuditStatusCode =
  | 'READY_FOR_FINBOOK'
  | 'DUPLICATE_TICKET'
  | 'REFUND_PENDING'
  | 'CHECK_REISSUE'
  | 'GST_MISMATCH';

export type ReconciliationEventType =
  | 'DUPLICATE_HASH'
  | 'DUPLICATE_PNR'
  | 'UNMATCHED_REFUND'
  | 'GST_MISMATCH';

export type ReconciliationSeverity = 'HIGH' | 'AMBER' | 'INFO';
export type ReconciliationStatus = 'OPEN' | 'RESOLVED' | 'IGNORED';

export type AuditActionType =
  | 'AI_EXTRACTION'
  | 'GST_SPLIT'
  | 'SHA256_CHECK'
  | 'DUPLICATE_FLAGGED'
  | 'LEDGER_INSERT'
  | 'RECON_CREATED'
  | 'RECON_RESOLVED'
  | 'CSV_EXPORT'
  | 'WHATSAPP_COPY'
  | 'TENANT_UPDATED';

export interface TaxItem {
  name: string;
  amount: number;
}

export interface AccountingEntryLine {
  accountCode: string;
  accountName: string;
  accountType: 'ASSET' | 'REVENUE' | 'LIABILITY' | 'EXPENSE';
  debit: number;
  credit: number;
  memo: string;
}

export interface AccountingEntriesBundle {
  currency: CurrencyCode;
  reference: string;
  postingDate: string;
  voucherType?: 'SALES' | 'CREDIT_NOTE' | 'RECEIPT' | 'VOUCHER' | 'EXPENSE';
  isBalanced: boolean;
  totalDebit: number;
  totalCredit: number;
  retentionFee?: number;
  lines: AccountingEntryLine[];
}

export interface TaxBreakdownResult {
  currency: CurrencyCode;
  sacCode: string;
  taxLabel: 'GST' | 'VAT';
  taxRate: number;
  supplyType: SupplyType;
  agencyStateCode: string;
  placeOfSupplyStateCode: string;
  basicFare: number;
  taxesTotal: number;
  discount: number;
  commission: number;
  taxableServiceFee: number;
  cgst: number;
  sgst: number;
  igst: number;
  taxAmount: number;
  roundingTolerance: number;
  extractedTaxAmount: number;
  taxVariance: number;
  isWithinTolerance: boolean;
  finalBillAmount: number;
}

export interface PassengerNotifications {
  whatsapp: string;
  sms: string;
  emailSubject: string;
  emailBody: string;
}

export interface AuditStatusEvaluation {
  code: AuditStatusCode;
  label: string;
  reasons: string[];
}

export interface ValidationOverride {
  field:
    | 'sacCode'
    | 'cgst'
    | 'sgst'
    | 'igst'
    | 'taxAmount'
    | 'finalBillAmount'
    | 'basicFare'
    | 'taxesTotal'
    | 'serviceFee';
  extractedValue: string | number;
  authoritativeValue: string | number;
  delta?: number;
  reason: string;
}

export interface SacComplianceResult {
  expectedSacCode: string;
  providedSacCode: string | null;
  enforcedSacCode: string;
  isCompliant: boolean;
  wasOverridden: boolean;
  reason: string;
}

export interface LedgerBalanceCheck {
  isBalanced: boolean;
  totalDebit: number;
  totalCredit: number;
  imbalance: number;
  lineCount: number;
  reversalVerified: boolean;
  errors: string[];
}

export interface ValidationPipelineReport {
  layer1DeterministicPassed: boolean;
  layer3LedgerBalanced: boolean;
  sacCompliance: SacComplianceResult;
  overridesApplied: ValidationOverride[];
  overrideCount: number;
  taxSplitValid: boolean;
  netAmountValid: boolean;
  ledgerCheck: LedgerBalanceCheck;
}

export interface ExtractedInvoiceData {
  date: string; // YYYY-MM-DD
  issueDate?: string; // YYYY-MM-DD
  dueDate?: string | null; // YYYY-MM-DD
  sourcePlatform?: SourcePlatform;
  targetPlatform?: TargetPlatform;
  documentNumber: string;
  documentType: DocumentType;
  ticketNumber: string;
  pnr: string;
  passengerName: string;
  passengerEmail?: string | null;
  customerName?: string | null;
  customerGstin?: string | null;
  sector: string; // e.g. BOM-DEL
  airline: string;
  supplierName: SupplierPortal;
  supplierGstin: string;
  placeOfSupplyStateCode: string; // 2-digit Indian state code, e.g. "27"
  currency?: CurrencyCode;
  basicFare: number;
  taxes: TaxItem[];
  taxesTotal: number;
  airportCharges?: number;
  discount: number;
  commission: number;
  serviceFee: number;
  extractedGstAmount: number;
  extractedCgst: number;
  extractedSgst: number;
  extractedIgst: number;
  extractedFinalBillAmount: number;
  refundStatus: RefundStatus;
  paymentMode?: string | null;
  bankReference?: string | null;
  portalDetails?: PortalBookingRow;
  extraFields?: Record<string, string | number | null>;
}

export interface DeterministicGstSplit {
  supplyType: SupplyType;
  agencyStateCode: string;
  placeOfSupplyStateCode: string;
  basicFare: number;
  taxesTotal: number;
  discount: number;
  commission: number;
  taxableServiceFee: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  gstAmount: number;
  finalBillAmount: number;
  gstVariance: number;
}

export interface TenantProfile {
  id: string;
  ownerId: string;
  agencyName: string;
  gstin: string;
  stateCode: string;
  defaultServiceFee: number;
  defaultTaxRate?: number;
  currency?: CurrencyCode;
  phone: string;
  email: string;
  createdAt: string;
  updatedAt: string;
}

export interface BookingRecord {
  id: string;
  tenantId: string;
  ownerId: string;
  date: string;
  issueDate?: string;
  dueDate?: string | null;
  sourcePlatform?: SourcePlatform;
  targetPlatform?: TargetPlatform;
  documentNumber: string;
  documentType: DocumentType;
  ticketNumber: string;
  pnr: string;
  passengerName: string;
  passengerEmail?: string | null;
  customerName?: string | null;
  customerGstin?: string | null;
  sector: string;
  airline: string;
  supplierName: SupplierPortal;
  supplierGstin: string;
  placeOfSupplyStateCode: string;
  currency?: CurrencyCode;
  basicFare: number;
  taxes: TaxItem[];
  taxesNameSummary: string;
  taxesTotal: number;
  airportCharges?: number;
  discount: number;
  commission: number;
  taxableServiceFee: number;
  gstRate: number;
  gstAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  extractedGstAmount: number;
  finalBillAmount: number;
  supplyType: SupplyType;
  refundStatus: RefundStatus;
  paymentMode?: string | null;
  bankReference?: string | null;
  duplicateHash: string;
  isDuplicate: boolean;
  status: BookingStatus;
  flags: ReconciliationEventType[];
  sourceFileName: string;
  extractionMode: 'GEMINI_AI' | 'TABULAR_DIRECT' | 'SAMPLE_DEMO';
  createdAt: string;
  portalDetails?: PortalBookingRow;
  extraFields?: Record<string, string | number | null>;
  accounting_entries?: AccountingEntriesBundle;
  tax_breakdown?: TaxBreakdownResult;
  total_validation?: TotalValidationResult;
  validation_report?: ValidationPipelineReport;
  notifications?: PassengerNotifications;
  audit_status?: AuditStatusEvaluation;
}

export interface ReconciliationEvent {
  id: string;
  tenantId: string;
  ownerId: string;
  bookingId: string;
  eventType: ReconciliationEventType;
  severity: ReconciliationSeverity;
  status: ReconciliationStatus;
  documentNumber: string;
  ticketNumber: string;
  pnr: string;
  summary: string;
  duplicateHash: string;
  resolutionNote: string;
  createdAt: string;
  resolvedAt?: string;
}

export interface AuditLogEntry {
  id: string;
  tenantId: string;
  ownerId: string;
  bookingId?: string;
  action: AuditActionType;
  actor: string;
  reference: string;
  summary: string;
  payloadJson: string;
  createdAt: string;
}

export interface IdempotencyKeys {
  documentTicketKey: string;
  documentPnrKey: string;
  externalBookingReference: string;
  duplicateHash: string;
}

export interface SupabaseReadyPayload {
  tenants: Record<string, unknown> | null;
  bookings: Record<string, unknown>;
  reconciliation_events: Record<string, unknown>[];
  audit_logs: Record<string, unknown>[];
  ownershipEnforcedBy: 'supabase_auth_bearer_token';
}

export interface IngestPipelineResult {
  extracted: ExtractedInvoiceData;
  gstSplit: DeterministicGstSplit;
  duplicateHash: string;
  idempotency_keys?: IdempotencyKeys;
  supabase_ready?: SupabaseReadyPayload;
  supported_export_platforms?: TargetPlatform[];
  sourceFileName: string;
  extractionMode: 'GEMINI_AI' | 'TABULAR_DIRECT' | 'SAMPLE_DEMO';
  accounting_entries: AccountingEntriesBundle;
  tax_breakdown: TaxBreakdownResult;
  total_validation?: TotalValidationResult;
  validation_report?: ValidationPipelineReport;
  notifications: PassengerNotifications;
  audit_status: AuditStatusEvaluation;
  persistedOnline?: boolean;
  committedRecord?: {
    booking: BookingRecord;
    events: ReconciliationEvent[];
    logs: AuditLogEntry[];
  };
}
