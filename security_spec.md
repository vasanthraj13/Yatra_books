# YatraBooks Security Specification

## 1. Data Invariants
1. Every document in `tenants`, `bookings`, `reconciliation_events`, and `audit_logs` is isolated to an authenticated, email-verified owner (`ownerId == request.auth.uid`).
2. `bookings` are strictly append-only (`update` and `delete` are denied) so financial splits and SHA-256 duplicate hashes cannot be altered after ingestion.
3. `audit_logs` are strictly immutable (`update` and `delete` are denied) so the full extraction, GST calculation, and ledger trail is tamper-evident.
4. `reconciliation_events` can only transition from `OPEN` to `RESOLVED` or `IGNORED` once (terminal state locking), touching only `status`, `resolutionNote`, and `resolvedAt`.
5. `duplicateHash` must be an exact 64-character lowercase SHA-256 hex digest.
6. All creation timestamps (`createdAt`) and mutation timestamps (`updatedAt`, `resolvedAt`) must equal `request.time`.
7. `bookings`, `reconciliation_events`, and `audit_logs` creation require the parent `/tenants/{tenantId}` document to exist and belong to `request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. Unauthenticated read/write to `/bookings/b1` -> DENIED.
2. Unverified email user creating `/tenants/t1` -> DENIED.
3. Identity spoofing: setting `ownerId` to another user's UID on `tenants`, `bookings`, `reconciliation_events`, or `audit_logs` -> DENIED.
4. Shadow field injection: adding `isAdmin: true` or `verified: true` on `tenants` or `bookings` create -> DENIED by `hasOnly(...)`.
5. ID poisoning: creating `/bookings/<1500-char string>` or ID with spaces/slashes -> DENIED by `isValidId()`.
6. Malformed SHA-256 digest: setting `duplicateHash: "abc"` on `bookings` -> DENIED by regex `^[a-f0-9]{64}$`.
7. Orphaned booking write: creating `/bookings/b2` referencing a non-existent `tenantId` -> DENIED by `get()` parent existence/ownership check.
8. Tampering with immutable booking record: `update` or `delete` on `/bookings/b1` -> DENIED.
9. Tampering with immutable audit trail: `update` or `delete` on `/audit_logs/l1` -> DENIED.
10. Re-opening a resolved reconciliation event: updating `status` from `RESOLVED` back to `OPEN` -> DENIED by terminal state lock.
11. Timestamp spoofing: creating `/audit_logs/l2` with a client-supplied past timestamp instead of `request.time` -> DENIED.
12. Cross-tenant list scraping: `list` query on `/bookings` without filtering `ownerId == request.auth.uid` -> DENIED by `resource.data.ownerId == request.auth.uid`.
