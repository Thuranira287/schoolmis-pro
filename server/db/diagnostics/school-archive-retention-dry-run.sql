-- Read-only archive-retention dry-run diagnostics.
-- Execute with psql only:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v request_id='<deletion-request-uuid>' -f server/db/diagnostics/school-archive-retention-dry-run.sql
--
-- Run only under an independently provisioned PostgreSQL SELECT-only role.
-- The role must not own objects, administer roles, mutate data, or have BYPASSRLS.
-- Existing RLS and tenant context must remain in force; never weaken them to run this.
-- If the authorised role cannot see the exact school scope, stop and record BLOCKED.
-- Neon infrastructure evidence must be captured separately in the Console by a
-- designated Viewer. Do not use a Neon project-scoped Editor API key, even for GETs.
-- This script is intentionally evidence-incomplete and therefore fail-closed.
-- It inventories database metadata/counts only. It does NOT authenticate/decrypt
-- the archive, inspect backup/replica/export inventories, or query a legal-hold
-- authority. Those evidence sources are not currently integrated. The final
-- result must remain BLOCKED until independent evidence is supplied.
-- No DDL/DML, key access, plaintext, actor UUID, ciphertext, or payment reference.

BEGIN READ ONLY;

-- 1. Request/archive eligibility metadata. Authentication is NOT inferred from
-- the presence of ciphertext, IV, or authentication tag.
WITH target AS (
  SELECT
    r.id AS request_id,
    r.school_id,
    r.status AS request_status,
    r.recovery_expires_at,
    transaction_timestamp() AS audited_at,
    a.id AS archive_id,
    a.key_version,
    a.created_at AS archive_created_at,
    a.restored_at,
    a.record_counts,
    (a.id IS NOT NULL) AS archive_present,
    (r.recovery_expires_at IS NOT NULL
      AND r.recovery_expires_at < transaction_timestamp()) AS recovery_expired
  FROM school_deletion_requests r
  LEFT JOIN school_deletion_archives a
    ON a.request_id = r.id AND a.school_id = r.school_id
  WHERE r.id = :'request_id'::uuid
)
SELECT
  request_id,
  school_id,
  request_status,
  audited_at,
  recovery_expires_at,
  archive_id,
  key_version,
  archive_created_at,
  restored_at,
  record_counts,
  archive_present,
  recovery_expired,
  CASE
    WHEN request_id IS NULL THEN 'BLOCKED'
    WHEN request_status <> 'blocked' THEN 'BLOCKED'
    WHEN NOT archive_present THEN 'BLOCKED'
    WHEN recovery_expires_at IS NULL OR NOT recovery_expired THEN 'BLOCKED'
    WHEN restored_at IS NOT NULL THEN 'BLOCKED'
    ELSE 'REVIEW_REQUIRED'
  END AS database_eligibility,
  'NOT_CHECKED' AS archive_authentication,
  'NOT_AVAILABLE' AS backup_replica_export_inventory,
  'NOT_AVAILABLE' AS authoritative_legal_hold
FROM target;

-- 2. Non-identifying mapping/reversal counts for the selected school.
-- No actor_user_id, actor_ref, encrypted mapping, or payment details are emitted.
WITH target AS (
  SELECT school_id
  FROM school_deletion_requests
  WHERE id = :'request_id'::uuid
),
mapping_counts AS (
  SELECT
    COUNT(*)::bigint AS mapping_rows,
    COUNT(*) FILTER (WHERE r.actor_ref IS NULL)::bigint AS unresolved_mapping_refs
  FROM payment_reversal_actor_identity m
  JOIN target t ON t.school_id = m.school_id
  LEFT JOIN payment_reversals r
    ON r.school_id = m.school_id AND r.actor_ref = m.actor_ref
  WHERE r.actor_ref IS NULL
),
school_mappings AS (
  SELECT COUNT(*)::bigint AS mapping_rows
  FROM payment_reversal_actor_identity m
  JOIN target t ON t.school_id = m.school_id
),
reversal_counts AS (
  SELECT
    COUNT(*) FILTER (WHERE actor_ref IS NOT NULL)::bigint AS mapped_model_reversals,
    COUNT(*) FILTER (WHERE actor_user_id IS NOT NULL AND actor_ref IS NULL)::bigint AS legacy_direct_actor_reversals
  FROM payment_reversals r
  JOIN target t ON t.school_id = r.school_id
)
SELECT
  COALESCE(sm.mapping_rows, 0) AS mapping_rows,
  COALESCE(mc.unresolved_mapping_refs, 0) AS orphaned_mapping_rows,
  COALESCE(rc.mapped_model_reversals, 0) AS actor_ref_reversal_rows,
  COALESCE(rc.legacy_direct_actor_reversals, 0) AS preserved_legacy_direct_actor_rows,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM target) THEN 'BLOCKED'
    WHEN COALESCE(mc.unresolved_mapping_refs, 0) > 0 THEN 'BLOCKED'
    ELSE 'COUNTED_NOT_APPROVED'
  END AS mapping_inventory_status
FROM school_mappings sm
CROSS JOIN mapping_counts mc
CROSS JOIN reversal_counts rc;

-- 3. Required schema guardrails: table existence, forced RLS, and DELETE policy
-- predicate presence. This observes catalog state; it never changes it.
SELECT
  to_regclass('public.school_deletion_requests') IS NOT NULL AS deletion_requests_table_present,
  to_regclass('public.school_deletion_archives') IS NOT NULL AS deletion_archives_table_present,
  to_regclass('public.payment_reversals') IS NOT NULL AS payment_reversals_table_present,
  to_regclass('public.payment_reversal_actor_identity') IS NOT NULL AS actor_mapping_table_present,
  COALESCE((
    SELECT c.relrowsecurity AND c.relforcerowsecurity
    FROM pg_class c WHERE c.oid = to_regclass('public.payment_reversal_actor_identity')
  ), false) AS actor_mapping_rls_enabled_and_forced,
  EXISTS (
    SELECT 1
    FROM pg_policy p
    WHERE p.polrelid = to_regclass('public.payment_reversal_actor_identity')
      AND p.polcmd = 'd'
      AND pg_get_expr(p.polqual, p.polrelid) ILIKE '%app.is_super_admin%'
      AND pg_get_expr(p.polqual, p.polrelid) ILIKE '%app.allow_payment_actor_mapping_erase%'
  ) AS guarded_delete_policy_present,
  EXISTS (
    SELECT 1
    FROM pg_trigger t
    WHERE t.tgrelid = to_regclass('public.payment_reversals')
      AND NOT t.tgisinternal
      AND t.tgenabled <> 'D'
  ) AS payment_reversal_user_trigger_present;

-- 4. Final fail-closed verdict. No archive disposition or actor erasure is
-- eligible from this SQL alone, even when database expiry/count checks look good.
SELECT
  'BLOCKED'::text AS overall_status,
  ARRAY[
    'ARCHIVE_AUTHENTICATION_NOT_PERFORMED',
    'BACKUP_REPLICA_EXPORT_INVENTORY_UNAVAILABLE',
    'AUTHORITATIVE_LEGAL_HOLD_SOURCE_UNAVAILABLE',
    'NO_APPROVED_ARCHIVE_DISPOSITION_RECORD',
    'NO_TWO_PERSON_APPROVAL_OR_EXECUTION_AUTHORITY'
  ]::text[] AS blocker_codes,
  'Read-only database metadata/count inventory only; no disposition or erasure authority.'::text AS conclusion;

ROLLBACK;
