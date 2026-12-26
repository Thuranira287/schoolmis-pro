-- Prepare school fee payments for post-recovery anonymisation.
-- This is additive and preserves existing payment rows and encrypted values.
-- It does not anonymise records or delete student/school data.

ALTER TABLE payments
  ALTER COLUMN student_id DROP NOT NULL;

DO $$
DECLARE
  student_fk RECORD;
BEGIN
  FOR student_fk IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'payments'::regclass
       AND contype = 'f'
       AND confrelid = 'students'::regclass
       AND conkey = ARRAY[
         (SELECT attnum
            FROM pg_attribute
           WHERE attrelid = 'payments'::regclass
             AND attname = 'student_id'
             AND NOT attisdropped)
       ]::smallint[]
  LOOP
    EXECUTE format('ALTER TABLE payments DROP CONSTRAINT %I', student_fk.conname);
  END LOOP;
END $$;

ALTER TABLE payments
  ADD CONSTRAINT payments_student_id_fkey
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT;

ALTER TABLE payments
  ADD COLUMN anonymized_at TIMESTAMPTZ,
  ADD COLUMN anonymization_version SMALLINT;

ALTER TABLE payments
  ADD CONSTRAINT payments_anonymization_metadata_check
  CHECK (
    (anonymized_at IS NULL AND anonymization_version IS NULL)
    OR
    (
      anonymized_at IS NOT NULL
      AND anonymization_version IS NOT DISTINCT FROM 1
      AND student_id IS NULL
      AND recorded_by IS NULL
      AND reference_enc IS NULL
    )
  );

CREATE INDEX idx_payments_school_paid_at
  ON payments(school_id, paid_at DESC);
