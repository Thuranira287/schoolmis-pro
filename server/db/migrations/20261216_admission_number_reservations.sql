-- Permanently reserve each school's admission numbers across active and archived learners.
-- This prevents reuse after archiving and closes concurrent-registration races.
BEGIN;
SELECT set_config('app.is_super_admin', 'true', true);

CREATE TABLE IF NOT EXISTS admission_number_reservations (
  school_id TEXT NOT NULL REFERENCES schools(admin_key) ON DELETE RESTRICT,
  normalized_adm_no TEXT NOT NULL,
  student_id UUID NOT NULL,
  first_reserved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, normalized_adm_no)
);

ALTER TABLE admission_number_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE admission_number_reservations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS admission_number_reservations_tenant_isolation
  ON admission_number_reservations;
CREATE POLICY admission_number_reservations_tenant_isolation
  ON admission_number_reservations
  USING (
    school_id = current_setting('app.current_school_id', true)
    OR COALESCE(current_setting('app.is_super_admin', true), 'false')::boolean = true
  )
  WITH CHECK (
    school_id = current_setting('app.current_school_id', true)
    OR COALESCE(current_setting('app.is_super_admin', true), 'false')::boolean = true
  );

-- Refuse to install if historical records already assign one normalized
-- admission number to different learners in the same school.
DO $$
DECLARE duplicate_record RECORD;
BEGIN
  SELECT school_id, normalized_adm_no
    INTO duplicate_record
    FROM (
      SELECT school_id,
             upper(regexp_replace(btrim(adm_no), '\s+', '', 'g')) AS normalized_adm_no,
             id AS student_id
        FROM students
      UNION ALL
      SELECT school_id,
             upper(regexp_replace(btrim(adm_no), '\s+', '', 'g')) AS normalized_adm_no,
             id AS student_id
        FROM archived_students
    ) all_admissions
   WHERE normalized_adm_no <> ''
   GROUP BY school_id, normalized_adm_no
  HAVING COUNT(DISTINCT student_id) > 1
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION
      'Cannot reserve admission numbers: school % has duplicate admission number % across active/archived learners. Resolve duplicates before retrying.',
      duplicate_record.school_id, duplicate_record.normalized_adm_no;
  END IF;
END $$;

-- Backfill both tables. Duplicate rows for the same learner are harmless
-- (for example, a stale local copy during archive synchronization).
INSERT INTO admission_number_reservations
  (school_id, normalized_adm_no, student_id)
SELECT school_id, normalized_adm_no, min(student_id::text)::uuid
  FROM (
    SELECT school_id,
           upper(regexp_replace(btrim(adm_no), '\s+', '', 'g')) AS normalized_adm_no,
           id AS student_id
      FROM students
    UNION ALL
    SELECT school_id,
           upper(regexp_replace(btrim(adm_no), '\s+', '', 'g')) AS normalized_adm_no,
           id AS student_id
      FROM archived_students
  ) existing_admissions
 WHERE normalized_adm_no <> ''
 GROUP BY school_id, normalized_adm_no
ON CONFLICT (school_id, normalized_adm_no) DO NOTHING;

CREATE OR REPLACE FUNCTION public.reserve_school_admission_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE normalized_value TEXT;
BEGIN
  normalized_value := upper(regexp_replace(btrim(NEW.adm_no), '\s+', '', 'g'));

  IF normalized_value = '' THEN
    RAISE EXCEPTION 'Admission number is required.'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.admission_number_reservations AS reservation
    (school_id, normalized_adm_no, student_id)
  VALUES (NEW.school_id, normalized_value, NEW.id)
  ON CONFLICT (school_id, normalized_adm_no) DO UPDATE
    SET student_id = reservation.student_id
    WHERE reservation.student_id = EXCLUDED.student_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Admission number % is already reserved in this school, including archived learners.',
      NEW.adm_no
      USING ERRCODE = '23505', CONSTRAINT = 'admission_number_reservations_school_adm_key';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS students_reserve_admission_number ON students;
CREATE TRIGGER students_reserve_admission_number
BEFORE INSERT OR UPDATE OF school_id, adm_no ON students
FOR EACH ROW EXECUTE FUNCTION public.reserve_school_admission_number();

DROP TRIGGER IF EXISTS archived_students_reserve_admission_number ON archived_students;
CREATE TRIGGER archived_students_reserve_admission_number
BEFORE INSERT OR UPDATE OF school_id, adm_no ON archived_students
FOR EACH ROW EXECUTE FUNCTION public.reserve_school_admission_number();

REVOKE ALL ON FUNCTION public.reserve_school_admission_number() FROM PUBLIC;

CREATE INDEX IF NOT EXISTS admission_number_reservations_student_idx
  ON admission_number_reservations (school_id, student_id);

COMMIT;
