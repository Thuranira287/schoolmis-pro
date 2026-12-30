-- The application role needs to read, create and update conflict review
-- records. DELETE is intentionally not granted; resolved records are retained
-- for auditability and lifecycle tracking.
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmis_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.sync_conflicts TO schoolmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmis_dev_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.sync_conflicts TO schoolmis_dev_app';
  END IF;
END
$migration$;
