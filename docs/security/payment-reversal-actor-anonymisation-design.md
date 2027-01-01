# Payment reversal actor attribution and post-recovery anonymisation

Status: design proposal only. No migration, runtime code, scheduler, data mutation, archive disposal, or production action is authorised by this document.

## Context and invariants

The current `payment_reversals` table is an append-only financial ledger. Its UPDATE/DELETE trigger is intentional. Reversal amounts remain encrypted with the existing school payment encryption helper. The archive allowlist includes `payment_reversals`, and restore inserts reversal rows after their referenced `payments` rows.

The current schema stores `payment_reversals.actor_user_id` directly in each immutable reversal row. That UUID is a durable staff-identity link. It cannot be erased by updating the row without breaking the append-only guarantee. It also has no FK, so deleting a user does not remove the identifier.

The design must preserve:
- immutable reversal facts: reversal ID, school ID, payment ID, encrypted amount, type, reason code, idempotency key, replacement-payment link, and creation timestamp;
- same-school restrictive payment references and the current reversal/correction invariants;
- tenant isolation and existing RLS policies, tenant middleware, and tenant context unchanged;
- actor attribution during the one-year archive recovery window;
- idempotent retry behaviour and atomic correction transactions;
- no plaintext amounts, payment references, or staff identifiers in logs or general audit metadata.

## Proposed model for new reversals

Introduce a random, non-semantic `actor_ref UUID` on each new reversal. The immutable reversal row stores this reference, not a staff UUID.

Add a separate `payment_reversal_actor_identity` mapping table:
- `school_id` (tenant key);
- `actor_ref` (random UUID; unique with school ID);
- `actor_user_id_enc` (staff UUID encrypted using the existing school-scoped encryption helper);
- `created_at`;
- optional schema/version metadata for key rotation.

Use a composite primary/unique key on `(school_id, actor_ref)`. Do not store names, emails, phone numbers, passwords, or free-text notes. The mapping must be tenant-scoped and protected by its own RLS ENABLE/FORCE policy and explicit least-privilege access. Do not modify any existing RLS policy or tenant context.

For each new reversal, the server generates `actor_ref`, inserts the encrypted identity mapping, and inserts the reversal row in the same tenant-scoped transaction. The mapping insert and immutable ledger insert either both commit or both roll back. The actor UUID must come from the authenticated server session, never from request-body input.

The existing `idempotency_key` remains the request deduplication key. A retry must return the already-created reversal and must not create a second actor mapping. The mapping must be associated with the reversal's `actor_ref`, not inferred from a client-supplied user ID.

For a correction, replacement receipt, reversal, actor mapping, and audit event remain one transaction. The existing source/replacement links and database validation trigger remain authoritative.

## Compatibility and legacy rows

Do not update or delete existing reversal rows to replace `actor_user_id`. That would violate the current immutable-ledger contract.

A forward-compatible migration can add nullable `actor_ref`, add the mapping table, and make new writes use `actor_ref` while leaving `actor_user_id` populated only for legacy rows. Add a constraint only after checking existing data and defining the exact legacy/new-row invariant. Reads should resolve:
1. the encrypted mapping for rows with `actor_ref`;
2. the legacy `actor_user_id` for pre-migration rows, with an explicit legacy marker;
3. no actor identity for rows whose mapping has been erased after the approved retention point.

**Important limitation:** this forward-only design anonymises actor links for new reversals after their mapping is erased. It does not erase UUIDs already embedded in historical immutable rows. Full anonymisation of historical actor attribution is not compatible with byte-for-byte immutable rows as currently modelled. Resolving that historical exception requires a separate explicit accounting/legal decision to retain the legacy UUIDs or approve a formally versioned ledger migration/reconstruction with preserved hashes, provenance, and independent review. Do not silently rewrite the ledger.

## Post-recovery mapping erasure

Mapping erasure is a future, separately authorised operation, not part of this design implementation.

Before erasure, require all of the following:
1. the school deletion request is in the terminal blocked/deletion state;
2. `recovery_expires_at` is past, and the archive was created and authenticated successfully;
3. the archive and decryption key were retained throughout the recovery window;
4. all approved recovery and restore checks are complete;
5. a dry-run manifest lists mapping counts and confirms every mapping belongs to the target school;
6. no active/legal hold or other approved retention requirement requires actor attribution;
7. a second explicit Super Admin confirmation authorises the erasure.

Erase only mapping rows for the target school under a transaction and per-school advisory lock. Record a non-identifying completion event (school reference, counts, timestamp, algorithm/version), never the erased actor UUIDs or decrypted values. Retain immutable reversal rows and all financial facts. Re-running the operation must be safe and idempotent. If a mapping is missing before the authorised expiry, treat it as an integrity failure and block purge; do not silently infer that it was intentionally erased.

Do not dispose of the encrypted school archive as part of mapping erasure. Archive disposal remains a separate decision and operation.

## Key management and recovery

The mapping uses the existing school-scoped encryption helper, so the applicable encryption key version and stable school identifier must remain available through the recovery window. If the encryption helper cannot support key-versioned decryption, add a separately reviewed versioned envelope format before deployment. Never rotate away a key required to restore the archive or resolve actor mappings.

The archive allowlist must include the mapping table after the reversal ledger, and restore ordering must insert mappings only after their reversal references exist (or use a design where the mapping references `actor_ref` without requiring a reversal FK). The preferred mapping table uses a composite FK to `payment_reversals(school_id, actor_ref)` only if that unique key exists and does not make restore ordering cyclic. Otherwise, validate the relationship in the same transaction and test it explicitly. The archive must retain mappings for the complete recovery period.

## Required implementation and tests before adoption

- Migration tests for empty, legacy-only, and mixed legacy/new ledger rows.
- Restricted-role tests proving one school cannot read or erase another school's mappings.
- Tests proving actor identity is encrypted at rest and never returned in payment-register responses.
- Transaction tests proving mapping + reversal atomicity, including correction replacement receipts.
- Idempotency tests proving retries do not duplicate mappings or reversals.
- Archive/restore tests proving mappings survive the full recovery window and restore with their ledger.
- Tests proving early erasure is denied and post-expiry erasure removes only the target school's mapping rows.
- Tests proving immutable reversal facts and existing append-only triggers remain untouched.
- Tests proving no changes to existing RLS policies, tenant middleware/context, `server/src/db.js`, or existing RLS ENABLE/FORCE statements.
- A historical-row audit and an explicit decision on the legacy UUID exception before any claim of complete staff-identity anonymisation.

## Sequence and rollout flow

1. Reconcile PR #12 with its parent branch and obtain fresh CI on the reconciled head.
2. Review and approve this actor-attribution design, including the historical legacy limitation.
3. Implement the additive mapping migration and new-write path on a dedicated draft branch.
4. Run PostgreSQL integration, restricted-role, offline payment, archive/restore, and reporting tests.
5. Review migration diffs for RLS/tenant-boundary invariants; keep all PRs draft.
6. Only after explicit approval, plan the one-year post-recovery anonymisation worker and dry-run/confirmation flow.
7. Production migrations, execution, deployment, and archive disposal remain separately authorised steps.

## Explicit non-goals

This proposal does not merge PRs, change PR bases, apply migrations, inspect production data, anonymise historical rows, implement a worker, purge school data, or dispose of archives.
