# School archive disposition design for actor-mapping retention

**Status:** Proposal only. This document does not implement, schedule, approve, or execute archive disposal or actor-mapping erasure.

**Purpose:** Define the prerequisite archive-retention operation required before the separately specified payment-reversal actor-mapping erasure protocol can ever be eligible.

## 1. Current implementation facts

The current school archive is a single AES-256-GCM ciphertext row in `school_deletion_archives`. Its metadata includes `key_version`, IV, authentication tag, ciphertext, record counts, and timestamps. The archive snapshot explicitly includes `payment_reversal_actor_identity`.

The current `schoolArchive.js` derives the archive encryption key from the one global `SCHOOL_ARCHIVE_ENCRYPTION_KEY_V1` using HKDF. The same derived key is used for every school archive under `archive-v1`. There is no per-archive data-encryption key, wrapped-key field, per-archive KMS key, or archive-disposition record.

**Consequence:** deleting one archive row is not proof that all copies of its ciphertext have disappeared. A database backup, replica, export, or restored snapshot may still contain the ciphertext; while the global v1 key remains available, that copy remains decryptable. Destroying the global v1 key would affect every v1 archive and is not an acceptable per-school disposal mechanism.

The current restore path authenticates the ciphertext and validates the archive identity and format. The archive table has Super Admin-only RLS. No archive disposal or sanitisation operation exists.

## 2. Non-negotiable safety rules

- Never dispose of an archive before its exact persisted recovery deadline has expired, using PostgreSQL time.
- Never infer archive disposal authority from recovery expiry alone.
- A legal hold, dispute, investigation, regulatory requirement, unresolved restore request, or unavailable authoritative hold source blocks disposition.
- Never modify or delete `subscription_audit_events`, payment reversals, payment facts, correction links, or immutable audit triggers.
- Never change existing RLS policies, tenant middleware/context, `server/src/db.js`, or existing-table RLS ENABLE/FORCE statements.
- Do not use a school tenant role for disposition.
- Do not log archive plaintext, actor UUIDs, ciphertext, keys, or payment references.
- Keep the archive and all required key material available throughout the one-year recovery period.
- Do not claim complete disposal until database copies, backups, replicas, exports, and disaster-recovery copies have a verified disposition.

## 3. Required archive inventory and dry-run

A future read-only dry-run for one explicitly selected school/deletion request must:

1. Resolve exactly one deletion request and its unique archive row.
2. Verify request status, school identity, and that `recovery_expires_at` is non-null and strictly earlier than PostgreSQL `transaction_timestamp()`.
3. Authenticate the archive with the exact supported key version and AAD; validate snapshot format, school ID, request ID, and archive record counts against decoded table contents.
4. Identify all known archive copies and their storage locations: primary database, replicas, automated backups, point-in-time recovery windows, exports, and disaster-recovery copies. Unknown or unqueryable copy locations are blockers.
5. Resolve an authoritative legal-hold check. If no authoritative source exists or its result is unavailable, report BLOCKED.
6. Confirm there is no pending restore, appeal, or active recovery operation.
7. Report archive ID, request ID, key version, creation and expiry timestamps, authentication result, per-table counts, copy inventory status, hold result, and blocker codes. Do not include decrypted personal data.
8. Produce a canonical non-identifying manifest and digest. The digest is evidence for approval, not a substitute for the checks above.

The dry-run must be read-only: no DELETE, UPDATE, key destruction, archive rewrite, transaction-local erase guard, or mutation of operational state.

## 4. Disposition strategies

### Strategy A — verified retention expiry and physical disposal

Delete the archive ciphertext row only after the backup/replica/export retention process has independently confirmed that every recoverable copy has expired or been securely disposed of. Keep the global v1 key because it may still be required by other schools' archives.

This strategy is not eligible until the actual database provider's backup, point-in-time recovery, replica, and export retention controls are documented and evidence can be obtained for the exact archive creation period. A successful DELETE from the primary database alone is insufficient.

### Strategy B — future per-archive envelope encryption

For newly created archives, consider a versioned encryption design using a unique random data-encryption key (DEK) per archive, with that DEK protected by a separately managed key-encryption key (KEK) or per-archive KMS key.

Before adoption, the design must specify:
- where DEKs and wrapped DEKs live and which copies enter backups;
- whether the KMS supports independently disabling and permanently destroying one archive's key;
- the KMS destruction waiting period and evidence of final destruction;
- how key IDs and versions are retained for recovery;
- how restore authenticates the archive and refuses missing, disabled, or destroyed keys;
- how old `archive-v1` rows remain recoverable during their promised recovery window;
- how migration and rollback work without weakening authentication or silently re-encrypting archives.

A shared KEK plus a wrapped DEK stored in the same database backup does **not** by itself provide selective cryptographic erasure: an old backup may retain both the wrapped DEK and the still-available KEK. The key hierarchy and backup boundary must be proven, not assumed.

This is a future format and infrastructure change, not a modification authorised by this proposal.

### Strategy C — archive sanitisation

If policy requires retaining an archive after recovery expiry but removing actor mappings, a future sanitisation process may decrypt and validate the snapshot, remove only the mapping records, recompute counts, and encrypt a new archive under an approved version. It must preserve the immutable reversal ledger and all unrelated snapshot records.

Sanitisation is a new archive artifact, not a silent in-place edit. It requires:
- a separately approved manifest identifying the exact archive and mapping count;
- independent approval by a second Super Admin;
- full authentication and schema validation before and after transformation;
- proof that all prior archive copies containing the old mapping have been disposed of or rendered undecryptable;
- an append-only disposition record linking old and replacement archive identifiers and both manifest digests;
- restore tests proving the sanitised archive restores the reversal ledger without recreating actor mappings.

If the prior archive or any copy remains decryptable, sanitisation has not completed identity erasure. Strategy C must remain blocked until copy disposition is proven.

## 5. Approval and audit

Archive disposition must be a separate workflow from actor-mapping erasure. A successful dry-run is not approval.

Require two distinct Super Admin identities:
- requester creates a manifest;
- a second Super Admin approves the exact manifest digest, archive/request/school IDs, copy inventory, disposition strategy, and expected outcome;
- execution rechecks every condition immediately before acting;
- any changed count, key version, copy inventory, hold state, or archive metadata invalidates approval.

The future append-only disposition audit record should contain only non-identifying operational evidence: school/request/archive IDs, strategy, manifest digest, timestamps, copy inventory result, counts, requester and approver IDs, and outcome. It must not contain archive plaintext, actor UUIDs, keys, ciphertext, or payment references. Its schema, RLS, retention, and immutability requirements require a separate review.

## 6. Required tests

Use disposable PostgreSQL and test KMS/key-management infrastructure. At minimum prove:

- recovery deadline null, future, or equal to current DB time blocks disposition;
- missing archive, unsupported key version, failed authentication, wrong AAD, wrong school/request, or count mismatch blocks disposition;
- unknown backup/replica/export copies block disposition;
- unavailable legal-hold source and active hold both block disposition;
- a pending restore blocks disposition;
- tenant roles cannot inspect or execute disposition;
- one Super Admin cannot self-approve;
- changed manifest, archive, copy inventory, counts, or hold state invalidates approval;
- partial failure rolls back database changes and leaves the archive recoverable;
- backup restoration cannot resurrect a supposedly disposed, decryptable copy;
- per-archive key destruction (if adopted) makes every retained copy undecryptable without affecting another school's archive;
- sanitised archive restore preserves reversal facts and does not restore actor mappings;
- legacy archive-v1 recovery continues to work for the full promised recovery period;
- no test changes existing RLS policies, tenant middleware/context, or immutable audit triggers.

## 7. Relationship to actor-mapping erasure

The actor-mapping erasure protocol remains independently gated. It may proceed only after this archive-disposition process has produced verifiable evidence that no recoverable archive copy contains the mapping, and after its own dry-run, legal-hold check, two-person approval, and schema checks pass.

Archive disposition must not itself delete live actor mappings. Actor-mapping erasure must not itself dispose of archives. Each operation has a separate manifest, approval, audit record, test suite, and explicit authorisation.

## 8. Current boundary

No archive disposal, sanitisation, key destruction, mapping erasure, scheduler, endpoint, or production operation is implemented or authorised. This document is a design proposal only.
