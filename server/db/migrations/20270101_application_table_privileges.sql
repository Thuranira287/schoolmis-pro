-- Least-privilege ACLs for application tables introduced after the
-- 20261219 default-privilege hardening migration.
--
-- The migration is safe in schema-only test bootstraps where the API role is
-- created after migrations. Production migration preflight independently
-- requires the configured application role to exist before applying changes.
-- Revoke first so this migration also repairs any earlier broad direct grants.

DO $migration$
DECLARE
  app_role TEXT := 'schoolmis_app';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.student_activation_codes FROM %I', app_role);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.school_deletion_requests FROM %I', app_role);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.platform_notifications FROM %I', app_role);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.school_deletion_audit FROM %I', app_role);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.school_deletion_archives FROM %I', app_role);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.payment_reversals FROM %I', app_role);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.payment_reversal_actor_identity FROM %I', app_role);

    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.student_activation_codes TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.school_deletion_requests TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.platform_notifications TO %I', app_role);
    EXECUTE format('GRANT INSERT ON public.school_deletion_audit TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.school_deletion_archives TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT ON public.payment_reversals TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.payment_reversal_actor_identity TO %I', app_role);
  END IF;
END
$migration$;
