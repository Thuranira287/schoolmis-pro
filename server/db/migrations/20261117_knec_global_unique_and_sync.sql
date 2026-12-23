-- Globally unique KNEC assessment numbers (not admission numbers).
ALTER TABLE students ADD COLUMN IF NOT EXISTS knec_number TEXT;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM students WHERE knec_number IS NOT NULL AND BTRIM(knec_number) <> '' GROUP BY UPPER(BTRIM(knec_number)) HAVING COUNT(*) > 1) THEN
    RAISE EXCEPTION 'Cannot create global KNEC uniqueness: duplicate assessment numbers already exist. Resolve duplicates before rerunning this migration.';
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_students_knec_number_global
  ON students (UPPER(BTRIM(knec_number)))
  WHERE knec_number IS NOT NULL AND BTRIM(knec_number) <> '';
-- Timestamp used for deterministic conflict resolution on synced records.
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE teacher_attendance ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
