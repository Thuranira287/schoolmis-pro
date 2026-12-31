-- Least-privilege ACLs for application tables introduced after the
-- 20261219 default-privilege hardening migration.
--
-- RLS policies remain the row-level boundary. These grants additionally
-- prevent the API role from mutating immutable ledgers, deleting notifications,
-- or rewriting/deleting encrypted archives and audit history.

DO $migration$
DECLARE
  app_role TEXT := 'schoolmis_app';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
    RAISE EXCEPTION 'Required application role % does not exist.', app_role;
  END IF;

  EXECUTE format(
    'GRANT SELECT, INSERT, UPDATE ON public.student_activation_codes TO %I',
    app_role
  );
  EXECUTE format(
    'GRANT SELECT, INSERT, UPDATE ON public.school_deletion_requests TO %I',
    app_role
  );
  EXECUTE format(
    'GRANT SELECT, INSERT, UPDATE ON public.platform_notifications TO %I',
    app_role
  );
  EXECUTE format(
    'GRANT INSERT ON public.school_deletion_audit TO %I',
    app_role
  );
  EXECUTE format(
    'GRANT SELECT, INSERT, UPDATE ON public.school_deletion_archives TO %I',
    app_role
  );
  EXECUTE format(
    'GRANT SELECT, INSERT ON public.payment_reversals TO %I',
    app_role
  );
  EXECUTE format(
    'GRANT SELECT, INSERT ON public.payment_reversal_actor_identity TO %I',
    app_role
  );
END
$migration$;
