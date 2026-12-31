-- The archive worker reads these tenant-scoped evidence tables under Super Admin RLS context.
-- Do not grant INSERT/UPDATE/DELETE: admission reservations remain trigger-managed and
-- one-time activation-code hashes must never be replayed by archive restoration.
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmis_app') THEN
    GRANT SELECT ON TABLE public.admission_number_reservations,
      public.student_activation_codes TO schoolmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmis_dev_app') THEN
    GRANT SELECT ON TABLE public.admission_number_reservations,
      public.student_activation_codes TO schoolmis_dev_app;
  END IF;
END
$migration$;
