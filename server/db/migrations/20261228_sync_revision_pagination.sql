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

-- Every write path that changes a syncable row receives a revision while
-- holding the same per-school transaction lock. This also covers server API
-- writes that do not originate from the offline sync endpoint.
CREATE OR REPLACE FUNCTION public.assign_sync_revision()
RETURNS trigger
LANGUAGE plpgsql
AS $sync_revision$
DECLARE
  request_device TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.school_id, 88442211));
  request_device := current_setting('app.sync_device_id', true);
  IF request_device IS NULL OR request_device = '' THEN
    NEW.sync_device_id := 'server';
    NEW.synced_at := clock_timestamp();
  ELSE
    NEW.sync_device_id := request_device;
  END IF;
  NEW.sync_version := nextval('public.sync_version_seq');
  RETURN NEW;
END;
$sync_revision$;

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
    EXECUTE format('DROP TRIGGER IF EXISTS assign_sync_revision ON public.%I', table_name);
    EXECUTE format(
      'CREATE TRIGGER assign_sync_revision BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.assign_sync_revision()',
      table_name
    );
  END LOOP;
END $$;

-- Tenant-scoped indexes keep keyset page reads bounded as school data grows.
CREATE INDEX IF NOT EXISTS idx_sync_students_school_version ON public.students (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_teachers_school_version ON public.teachers (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_marks_school_version ON public.marks (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_attendance_school_version ON public.attendance (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_teacher_att_school_version ON public.teacher_attendance (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_payments_school_version ON public.payments (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_guardians_school_version ON public.guardians (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_notices_school_version ON public.staff_notices (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_archived_students_school_version ON public.archived_students (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_revision_materials_school_version ON public.revision_materials (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_quizzes_school_version ON public.quizzes (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_quiz_attempts_school_version ON public.quiz_attempts (school_id, sync_version);
