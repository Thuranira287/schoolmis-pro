-- Bounded pull pagination and deterministic per-record sync ordering.
-- The server assigns a monotonic revision to each accepted sync write.
-- Device ID breaks equal client-timestamp ties deterministically.
CREATE SEQUENCE IF NOT EXISTS public.sync_version_seq
  AS BIGINT INCREMENT BY 1 MINVALUE 1 NO MAXVALUE CACHE 1;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'students',
    'teachers',
    'marks',
    'attendance',
    'teacher_attendance',
    'payments',
    'guardians',
    'staff_notices',
    'archived_students',
    'revision_materials',
    'quizzes',
    'quiz_attempts'
  ]
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS sync_version BIGINT NOT NULL DEFAULT nextval(''public.sync_version_seq'')',
      table_name
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS sync_device_id TEXT NOT NULL DEFAULT ''''',
      table_name
    );
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmis_dev_app') THEN
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.sync_version_seq TO schoolmis_dev_app';
  END IF;
END $$;
