import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  AuditLogEntry,
  BookingRecord,
  ReconciliationEvent,
  TenantProfile,
} from '../types/domain';
import { db, handleFirestoreError, OperationType } from './firebase';

function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function clip(value: string, max: number): string {
  const safe = String(value ?? '');
  return safe.length > max ? safe.slice(0, max) : safe;
}

export function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'rec';
}

export async function fetchTenantProfile(uid: string): Promise<TenantProfile | null> {
  const path = `tenants/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'tenants', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      id: String(d.id),
      ownerId: String(d.ownerId),
      agencyName: String(d.agencyName),
      gstin: String(d.gstin ?? ''),
      stateCode: String(d.stateCode ?? '27'),
      defaultServiceFee: Number(d.defaultServiceFee ?? 500),
      phone: String(d.phone ?? ''),
      email: String(d.email ?? ''),
      createdAt: tsToIso(d.createdAt),
      updatedAt: tsToIso(d.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveTenantProfile(
  uid: string,
  profile: Omit<TenantProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  isExisting: boolean
): Promise<void> {
  const ref = doc(db, 'tenants', uid);
  const path = `tenants/${uid}`;
  try {
    if (isExisting) {
      await updateDoc(ref, {
        agencyName: clip(profile.agencyName.trim(), 120),
        gstin: clip(profile.gstin.trim().toUpperCase(), 15),
        stateCode: clip(profile.stateCode.trim().padStart(2, '0'), 2),
        defaultServiceFee: Math.max(0, Math.min(100000, Number(profile.defaultServiceFee) || 0)),
        phone: clip(profile.phone.trim(), 32),
        email: clip(profile.email.trim(), 160),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: uid,
        ownerId: uid,
        agencyName: clip(profile.agencyName.trim() || 'Travel Agency', 120),
        gstin: clip(profile.gstin.trim().toUpperCase(), 15),
        stateCode: clip(profile.stateCode.trim().padStart(2, '0'), 2),
        defaultServiceFee: Math.max(0, Math.min(100000, Number(profile.defaultServiceFee) || 0)),
        phone: clip(profile.phone.trim(), 32),
        email: clip(profile.email.trim(), 160),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isExisting ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function fetchWorkspaceData(uid: string): Promise<{
  bookings: BookingRecord[];
  reconciliationEvents: ReconciliationEvent[];
  auditLogs: AuditLogEntry[];
}> {
  const bookingsQ = query(
    collection(db, 'bookings'),
    where('ownerId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(100)
  );
  const reconQ = query(
    collection(db, 'reconciliation_events'),
    where('ownerId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(100)
  );
  const auditQ = query(
    collection(db, 'audit_logs'),
    where('ownerId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(150)
  );

  let bookingsSnap;
  try {
    bookingsSnap = await getDocs(bookingsQ);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'bookings');
  }

  let reconSnap;
  try {
    reconSnap = await getDocs(reconQ);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'reconciliation_events');
  }

  let auditSnap;
  try {
    auditSnap = await getDocs(auditQ);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'audit_logs');
  }

  const reconciliationEvents: ReconciliationEvent[] = reconSnap.docs.map((s) => {
    const d = s.data();
    return {
      id: String(d.id),
      tenantId: String(d.tenantId),
      ownerId: String(d.ownerId),
      bookingId: String(d.bookingId),
      eventType: d.eventType,
      severity: d.severity,
      status: d.status,
      documentNumber: String(d.documentNumber ?? ''),
      ticketNumber: String(d.ticketNumber ?? ''),
      pnr: String(d.pnr ?? ''),
      summary: String(d.summary ?? ''),
      duplicateHash: String(d.duplicateHash ?? ''),
      resolutionNote: String(d.resolutionNote ?? ''),
      createdAt: tsToIso(d.createdAt),
      resolvedAt: d.resolvedAt ? tsToIso(d.resolvedAt) : undefined,
    };
  });

  const bookings: BookingRecord[] = bookingsSnap.docs.map((s) => {
    const d = s.data();
    const bookingId = String(d.id);
    const matchingFlags = reconciliationEvents
      .filter((e) => e.bookingId === bookingId)
      .map((e) => e.eventType);
    return {
      id: bookingId,
      tenantId: String(d.tenantId),
      ownerId: String(d.ownerId),
      date: String(d.date ?? ''),
      documentNumber: String(d.documentNumber ?? ''),
      documentType: d.documentType,
      ticketNumber: String(d.ticketNumber ?? ''),
      pnr: String(d.pnr ?? ''),
      passengerName: String(d.passengerName ?? ''),
      sector: String(d.sector ?? ''),
      airline: String(d.airline ?? ''),
      supplierName: d.supplierName,
      supplierGstin: String(d.supplierGstin ?? ''),
      placeOfSupplyStateCode: String(d.placeOfSupplyStateCode ?? '27'),
      basicFare: Number(d.basicFare ?? 0),
      taxes: d.taxesNameSummary
        ? String(d.taxesNameSummary)
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean)
            .map((name) => ({ name, amount: 0 }))
        : [],
      taxesNameSummary: String(d.taxesNameSummary ?? ''),
      taxesTotal: Number(d.taxesTotal ?? 0),
      discount: Number(d.discount ?? 0),
      commission: Number(d.commission ?? 0),
      taxableServiceFee: Number(d.taxableServiceFee ?? 0),
      gstRate: Number(d.gstRate ?? 18),
      gstAmount: Number(d.gstAmount ?? 0),
      cgst: Number(d.cgst ?? 0),
      sgst: Number(d.sgst ?? 0),
      igst: Number(d.igst ?? 0),
      extractedGstAmount: Number(d.extractedGstAmount ?? 0),
      finalBillAmount: Number(d.finalBillAmount ?? 0),
      supplyType: d.supplyType,
      refundStatus: d.documentType === 'CREDIT_NOTE' || d.documentType === 'REFUND' ? 'PENDING' : 'NONE',
      duplicateHash: String(d.duplicateHash ?? ''),
      isDuplicate: Boolean(d.isDuplicate),
      status: d.status,
      flags: matchingFlags,
      sourceFileName: String(d.sourceFileName ?? ''),
      extractionMode: d.extractionMode,
      createdAt: tsToIso(d.createdAt),
    };
  });

  const auditLogs: AuditLogEntry[] = auditSnap.docs.map((s) => {
    const d = s.data();
    return {
      id: String(d.id),
      tenantId: String(d.tenantId),
      ownerId: String(d.ownerId),
      bookingId: d.bookingId ? String(d.bookingId) : undefined,
      action: d.action,
      actor: String(d.actor ?? ''),
      reference: String(d.reference ?? ''),
      summary: String(d.summary ?? ''),
      payloadJson: String(d.payloadJson ?? '{}'),
      createdAt: tsToIso(d.createdAt),
    };
  });

  return { bookings, reconciliationEvents, auditLogs };
}

export async function persistIngestBatch(params: {
  uid: string;
  booking: BookingRecord;
  events: ReconciliationEvent[];
  logs: AuditLogEntry[];
}): Promise<void> {
  const { uid, booking, events, logs } = params;
  try {
    const batch = writeBatch(db);
    const bkRef = doc(db, 'bookings', sanitizeId(booking.id));
    batch.set(bkRef, {
      id: sanitizeId(booking.id),
      tenantId: uid,
      ownerId: uid,
      date: clip(booking.date, 20),
      documentNumber: clip(booking.documentNumber, 100),
      documentType: booking.documentType,
      ticketNumber: clip(booking.ticketNumber, 80),
      pnr: clip(booking.pnr, 20),
      passengerName: clip(booking.passengerName, 120),
      sector: clip(booking.sector, 32),
      airline: clip(booking.airline, 80),
      supplierName:
        booking.supplierName === 'MakeMyTrip' ? 'Other' : booking.supplierName,
      supplierGstin: clip(booking.supplierGstin, 20),
      placeOfSupplyStateCode: clip(booking.placeOfSupplyStateCode.padStart(2, '0'), 2),
      basicFare: booking.basicFare,
      taxesNameSummary: clip(booking.taxesNameSummary, 200),
      taxesTotal: booking.taxesTotal,
      discount: booking.discount,
      commission: booking.commission,
      taxableServiceFee: booking.taxableServiceFee,
      gstRate: booking.gstRate,
      gstAmount: booking.gstAmount,
      cgst: booking.cgst,
      sgst: booking.sgst,
      igst: booking.igst,
      extractedGstAmount: booking.extractedGstAmount,
      finalBillAmount: booking.finalBillAmount,
      supplyType: booking.supplyType,
      duplicateHash: booking.duplicateHash,
      isDuplicate: booking.isDuplicate,
      status: booking.status,
      sourceFileName: clip(booking.sourceFileName, 180),
      extractionMode: booking.extractionMode === 'SAMPLE_DEMO' ? 'SAMPLE_DEMO' : 'GEMINI_AI',
      createdAt: serverTimestamp(),
    });

    for (const ev of events) {
      const evRef = doc(db, 'reconciliation_events', sanitizeId(ev.id));
      batch.set(evRef, {
        id: sanitizeId(ev.id),
        tenantId: uid,
        ownerId: uid,
        bookingId: sanitizeId(ev.bookingId),
        eventType: ev.eventType,
        severity: ev.severity,
        status: 'OPEN',
        documentNumber: clip(ev.documentNumber, 100),
        ticketNumber: clip(ev.ticketNumber, 80),
        pnr: clip(ev.pnr, 20),
        summary: clip(ev.summary, 400),
        duplicateHash: ev.duplicateHash,
        resolutionNote: clip(ev.resolutionNote, 300),
        createdAt: serverTimestamp(),
      });
    }

    for (const lg of logs) {
      const lgRef = doc(db, 'audit_logs', sanitizeId(lg.id));
      batch.set(lgRef, {
        id: sanitizeId(lg.id),
        tenantId: uid,
        ownerId: uid,
        bookingId: clip(lg.bookingId ?? '', 128),
        action: lg.action,
        actor: clip(lg.actor, 160),
        reference: clip(lg.reference, 140),
        summary: clip(lg.summary, 400),
        payloadJson: clip(lg.payloadJson, 4000),
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `bookings/${booking.id}`);
  }
}

export async function resolveReconciliationEvent(params: {
  uid: string;
  eventId: string;
  status: 'RESOLVED' | 'IGNORED';
  resolutionNote: string;
  auditLog: AuditLogEntry;
}): Promise<void> {
  const { uid, eventId, status, resolutionNote, auditLog } = params;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'reconciliation_events', sanitizeId(eventId)), {
      status,
      resolutionNote: clip(resolutionNote, 300),
      resolvedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'audit_logs', sanitizeId(auditLog.id)), {
      id: sanitizeId(auditLog.id),
      tenantId: uid,
      ownerId: uid,
      bookingId: clip(auditLog.bookingId ?? '', 128),
      action: auditLog.action,
      actor: clip(auditLog.actor, 160),
      reference: clip(auditLog.reference, 140),
      summary: clip(auditLog.summary, 400),
      payloadJson: clip(auditLog.payloadJson, 4000),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `reconciliation_events/${eventId}`);
  }
}

export async function appendAuditLog(uid: string, entry: AuditLogEntry): Promise<void> {
  try {
    await setDoc(doc(db, 'audit_logs', sanitizeId(entry.id)), {
      id: sanitizeId(entry.id),
      tenantId: uid,
      ownerId: uid,
      bookingId: clip(entry.bookingId ?? '', 128),
      action: entry.action,
      actor: clip(entry.actor, 160),
      reference: clip(entry.reference, 140),
      summary: clip(entry.summary, 400),
      payloadJson: clip(entry.payloadJson, 4000),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${entry.id}`);
  }
}
