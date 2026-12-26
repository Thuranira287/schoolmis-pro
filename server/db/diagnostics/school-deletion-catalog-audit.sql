-- Read-only metadata inventory for the future school-deletion dry run.
-- Run against a non-production database first, or against production only
-- with an explicitly approved read-only account. This script performs no DDL/DML.
-- Target PostgreSQL schema: public.

-- 1. Every FK touching a school-owned table or core school/billing/audit table.
WITH school_owned AS (
  SELECT DISTINCT c.table_schema, c.table_name
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.column_name = 'school_id'
),
core AS (
  SELECT 'public'::text AS table_schema, x.table_name
  FROM (VALUES
    ('schools'),
    ('users'),
    ('subscription_payments'),
    ('subscription_audit_events'),
    ('school_deletion_requests'),
    ('school_deletion_archives'),
    ('platform_notifications')
  ) AS x(table_name)
),
relevant AS (
  SELECT table_schema, table_name FROM school_owned
  UNION
  SELECT table_schema, table_name FROM core
)
SELECT
  con.conname AS constraint_name,
  src_ns.nspname AS referencing_schema,
  src.relname AS referencing_table,
  dst_ns.nspname AS referenced_schema,
  dst.relname AS referenced_table,
  pg_get_constraintdef(con.oid, true) AS definition,
  con.confdeltype AS on_delete_code,
  con.condeferrable AS is_deferrable,
  con.condeferred AS initially_deferred
FROM pg_constraint con
JOIN pg_class src ON src.oid = con.conrelid
JOIN pg_namespace src_ns ON src_ns.oid = src.relnamespace
JOIN pg_class dst ON dst.oid = con.confrelid
JOIN pg_namespace dst_ns ON dst_ns.oid = dst.relnamespace
WHERE con.contype = 'f'
  AND src_ns.nspname = 'public'
  AND dst_ns.nspname = 'public'
  AND (
    EXISTS (SELECT 1 FROM relevant r WHERE r.table_schema = src_ns.nspname AND r.table_name = src.relname)
    OR EXISTS (SELECT 1 FROM relevant r WHERE r.table_schema = dst_ns.nspname AND r.table_name = dst.relname)
  )
ORDER BY referencing_table, constraint_name;

-- 2. Every public table with a school_id column (candidate tenant-owned inventory).
SELECT
  c.table_schema,
  c.table_name,
  c.column_name,
  c.data_type,
  c.is_nullable,
  c.column_default
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.column_name = 'school_id'
ORDER BY c.table_name;

-- 3. RLS state and policies for tenant-owned/core tables. This is observation only.
SELECT
  n.nspname AS schema_name,
  cls.relname AS table_name,
  cls.relrowsecurity AS rls_enabled,
  cls.relforcerowsecurity AS rls_forced,
  pol.polname AS policy_name,
  pol.polcmd AS policy_command,
  ARRAY(
    SELECT rolname
    FROM pg_roles
    WHERE oid = ANY(pol.polroles)
    ORDER BY rolname
  ) AS policy_roles,
  pg_get_expr(pol.polqual, pol.polrelid) AS using_expression,
  pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expression
FROM pg_class cls
JOIN pg_namespace n ON n.oid = cls.relnamespace
LEFT JOIN pg_policy pol ON pol.polrelid = cls.oid
WHERE n.nspname = 'public'
  AND cls.relkind IN ('r', 'p')
  AND (
    EXISTS (
      SELECT 1 FROM information_schema.columns col
      WHERE col.table_schema = n.nspname
        AND col.table_name = cls.relname
        AND col.column_name = 'school_id'
    )
    OR cls.relname IN (
      'schools', 'users', 'subscription_payments',
      'subscription_audit_events', 'school_deletion_requests',
      'school_deletion_archives', 'platform_notifications'
    )
  )
ORDER BY cls.relname, pol.polname;

-- 4. Triggers and trigger functions on the immutable subscription audit table.
SELECT
  t.tgname AS trigger_name,
  t.tgenabled AS enabled_state,
  pg_get_triggerdef(t.oid, true) AS trigger_definition,
  p.proname AS function_name,
  pg_get_functiondef(p.oid) AS function_definition
FROM pg_trigger t
JOIN pg_class cls ON cls.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = cls.relnamespace
JOIN pg_proc p ON p.oid = t.tgfoid
WHERE n.nspname = 'public'
  AND cls.relname = 'subscription_audit_events'
  AND NOT t.tgisinternal
ORDER BY t.tgname;
