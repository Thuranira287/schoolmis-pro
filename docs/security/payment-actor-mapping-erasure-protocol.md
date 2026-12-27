# Payment reversal actor-mapping erasure protocol

**Status:** Design and operational specification only. No erasure endpoint, worker, scheduler, migration, or production operation is implemented or authorised by this document.

**Applies to:** New payment reversals that use `actor_ref` and the encrypted `payment_reversal_actor_identity` mapping introduced by `20261230_payment_reversal_actor_identity.sql`.

**Does not apply to:** Historical reversal rows with a populated `actor_user_id` and no `actor_ref`. Those rows are immutable legacy exceptions. This protocol must never rewrite, delete, or reconstruct those ledger rows.

## 1. Core invariant

The reversal ledger is the permanent accounting record; the actor mapping is a separately erasable identity association.

Erasure may remove the encrypted staff UUID mapping only after:
- the one-year school recovery period has expired;
- the school archive and any recoverable copy of the mapping have been disposed of or replaced by a verified sanitised archive under a separately approved archive-retention procedure;
- no legal hold, investigation, dispute, or other documented retention requirement applies;
- the target school and mapping rows have been proven to belong to that school;
- an independent Super Admin approval has authorised the exact dry-run manifest.

**Critical archive rule:** The encrypted school archive includes `payment_reversal_actor_identity`. Deleting the live mapping while retaining an intact, decryptable archive does not erase the identity association. The archive must therefore be handled first through its own approved disposal or sanitisation procedure. Do not infer that recovery expiry alone authorises archive disposal. If archive disposal is not separately approved and verified, actor-mapping erasure must remain blocked.

## 2. Explicitly preserved records

The operation must not:
- update or delete any `payment_reversals` row;
- change `actor_ref`, reversal amount ciphertext, reversal type, reason, payment link, idempotency key, or timestamp;
- rewrite historical `actor_user_id` values;
- alter `payments`, payment correction links, or replacement receipts;
- alter `subscription_audit_events`, its rows, triggers, or policies;
- change existing RLS policies, tenant middleware/context, or `server/src/db.js`;
- remove audit events or use cascading deletion to erase identity mappings.

After a mapping is erased, the corresponding reversal remains visible as an immutable accounting event with a non-identifying `actor_ref`. Idempotent replay that requires the erased actor mapping must continue to fail closed (409); it must not recreate the mapping or infer an actor from a current user session.

## 3. Dry-run phase — read-only

The first implementation must be a read-only dry-run command/service. It must not set `app.allow_payment_actor_mapping_erase`, issue DELETE statements, or modify any row.

For one explicitly selected school, it must verify and report:

1. **Request state:** The school deletion request is in the required terminal blocked state.
2. **Recovery expiry:** The persisted recovery deadline is non-null and strictly earlier than the database transaction timestamp. Use PostgreSQL timestamps directly; do not round through JavaScript `Date`.
3. **Archive evidence:** The archive exists, is associated with the exact school and deletion request, authenticates successfully with the configured archive key version, and its recorded counts match the decoded archive contents.
4. **Archive disposition:** A separately approved archive disposal or sanitisation record exists. If the original archive still contains the actor mapping, or its disposition cannot be proven, report BLOCKED.
5. **Mapping inventory:** Count mapping rows for the school, count referenced reversal rows, and detect missing/orphaned mappings. Do not return decrypted actor UUIDs or ciphertext in the report.
6. **Tenant ownership:** Every mapping has the requested `school_id`, every `actor_ref` resolves to a reversal in the same school, and no cross-school or ambiguous reference exists.
7. **Legacy exception:** Count legacy reversal rows with direct `actor_user_id` separately. Report them as preserved and excluded; do not attempt to erase them.
8. **Legal/operational hold:** Require an explicit, independently maintained hold check. If the system has no authoritative hold source configured, report BLOCKED rather than assuming no hold exists.
9. **Database guardrails:** Verify the expected table constraints, trigger, RLS ENABLE/FORCE state, and the guarded DELETE policy using PostgreSQL catalogs. Abort on unexpected schema drift. This is an additional check, not permission to modify policies or disable triggers.
10. **Expected outcome:** Report the exact number of eligible mapping rows, excluded legacy rows, unresolved rows, and any blocker codes.

The dry-run manifest should contain only non-identifying metadata:
- school identifier and deletion-request identifier;
- generated-at database timestamp;
- recovery-expiry timestamp;
- archive identifier, key version, authentication result, and separately approved disposition reference;
- row counts and blocker codes;
- a deterministic digest of the canonical manifest;
- tool/version identifier and requesting Super Admin identifier in the protected operational audit record.

Do not include staff UUIDs, decrypted values, encrypted mapping values, payment references, names, emails, phone numbers, credentials, or free-text notes. The manifest digest must be computed over a canonical, stable representation; timestamps and ordering must be normalised before hashing.

## 4. Approval phase

A successful dry-run is not authorisation to execute.

Execution requires:
- a second, separate Super Admin identity from the requester;
- explicit confirmation of the exact school, request, eligible row count, archive disposition reference, and manifest digest;
- a short-lived, single-use approval bound to that digest;
- revalidation of recovery expiry, archive disposition, legal hold, schema guardrails, and row counts immediately before execution.

The requester must not approve their own operation. An approval for one manifest must not be reusable after any count, school, request, archive, or schema change.

If the application cannot reliably establish two distinct Super Admin identities, execution remains disabled. No school tenant role may initiate or approve this operation.

## 5. Execution transaction — future implementation only

The future executor must use a single database transaction for one school and:
1. acquire a school-scoped PostgreSQL advisory transaction lock;
2. revalidate the approved manifest and all eligibility predicates using database time;
3. establish the verified Super Admin context through the existing trusted mechanism;
4. set `app.allow_payment_actor_mapping_erase=true` with transaction-local scope only;
5. delete only rows in `payment_reversal_actor_identity` matching the exact approved school and eligible actor refs;
6. verify the deleted row count equals the approved count;
7. verify all targeted reversal ledger rows still exist and their immutable facts are unchanged;
8. write a non-identifying, durable completion audit record containing the manifest digest, counts, actor IDs for both approvers, and transaction outcome;
9. commit.

Any mismatch, unexpected FK, trigger/RLS denial, lock failure, count drift, or audit-write failure must roll back the entire transaction. The transaction-local guard must never be set outside this narrowly scoped executor. Do not disable triggers, use a privileged bypass, or issue an unscoped delete.

The completion audit record must not contain the erased actor UUIDs or mapping ciphertext. It must identify the school/request, manifest digest, count, approvers, timestamps, and result. The exact audit-table design and retention policy must be reviewed before implementation.

## 6. Retry and recovery behaviour

- A completed manifest must be idempotent: retry reports already completed and deletes zero additional rows.
- An interrupted transaction must leave all mapping rows intact because the delete and completion record are atomic.
- A changed row count or changed archive/hold status invalidates the approval and requires a fresh dry-run and second approval.
- Missing mappings are not silently recreated.
- The operation must never attempt to recover or alter identity mappings for historical legacy rows.
- No automatic retry may bypass renewed eligibility checks.

## 7. Required test matrix before implementation

Use disposable PostgreSQL databases and the restricted application role. Tests must prove:

- dry-run performs no writes and never sets the erase guard;
- recovery deadline in the future, null deadline, or missing archive blocks execution;
- archive authentication failure or archive containing an undisposed mapping blocks execution;
- absent archive-disposition evidence blocks execution;
- legal hold and unavailable hold source both block execution;
- a school tenant cannot read or delete another school's mapping;
- a school tenant cannot delete its own mapping;
- one Super Admin cannot self-approve;
- approval bound to a different manifest, school, request, or row count is rejected;
- expired or reused approval is rejected;
- the executor deletes only mappings for the exact approved school;
- RLS and the transaction-local guard remain mandatory;
- immutable reversal rows and payment correction links remain unchanged;
- legacy `actor_user_id` rows remain unchanged and are reported separately;
- mapping deletion does not cause an idempotent replay to recreate identity;
- any injected failure rolls back both deletion and completion audit;
- a concurrent attempt is serialized by the advisory lock;
- a retry after a committed operation is a no-op;
- no test changes existing RLS policies, tenant middleware/context, or immutable audit triggers.

## 8. Rollout gates

Implementation is a separate future change and must not begin until:
- the archive-disposal/sanitisation workflow is independently designed, tested, and explicitly approved;
- an authoritative legal-hold source and policy are defined;
- the two-person Super Admin approval mechanism is designed;
- the non-identifying audit record and manifest retention are approved;
- all disposable-PostgreSQL tests pass;
- security review confirms the executor cannot be invoked by tenant roles.

Even after implementation, keep the worker disabled by default. Enabling it, running it against production, disposing of archives, or erasing production mappings requires separate explicit approval.

## 9. Current implementation boundary

As of this document:
- actor mappings are encrypted, tenant-scoped, and included in encrypted school archives;
- the mapping table's DELETE policy requires Super Admin context and transaction-local `app.allow_payment_actor_mapping_erase=true`;
- no erasure endpoint, worker, scheduler, dry-run command, approval workflow, or archive-disposal workflow exists;
- no production migration, data mutation, purge, archive disposal, or deployment is authorised.

This document specifies the safety contract for future work; it does not claim that any erasure capability exists.
