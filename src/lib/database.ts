import {
  appendAuditLog,
  fetchTenantProfile,
  fetchWorkspaceData,
  persistIngestBatch,
  resolveReconciliationEvent,
  saveTenantProfile,
} from './firestoreStore';

/**
 * Unified database access layer for agency records, bookings, alerts, and activity history.
 * Original booking records and activity entries are strictly append-only.
 */
export const database = {
  getAgencyProfile: fetchTenantProfile,
  saveAgencyProfile: saveTenantProfile,
  loadAgencyWorkspace: fetchWorkspaceData,
  saveBookingEntry: persistIngestBatch,
  closeReviewItem: resolveReconciliationEvent,
  recordActivity: appendAuditLog,
};
