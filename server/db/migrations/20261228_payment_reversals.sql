-- Append-only, tenant-scoped payment reversals.
-- Original payment rows are never modified by a reversal.
ALTER TABLE payments
  ADD CONSTRAINT payments_school_id_id_unique UNIQUE (school_id, id);

CREATE TABLE payment_reversals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id TEXT NOT NULL REFERENCES schools(admin_key),
  payment_id UUID NOT NULL,
  amount_enc TEXT NOT NULL,
  reversal_type TEXT NOT NULL
    CHECK (reversal_type IN ('refund', 'void', 'correction')),
  reason_code TEXT NOT NULL
    CHECK (reason_code IN (
      'duplicate_receipt',
      'incorrect_amount',
      'overpayment',
      'service_cancelled',
      'data_entry_error',
      'other'
    )),
  actor_user_id UUID, -- opaque actor ID; no FK so immutable history survives account anonymisation/deletion
  idempotency_key UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payment_reversals_payment_school_fkey
    FOREIGN KEY (school_id, payment_id)
    REFERENCES payments(school_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT payment_reversals_school_idempotency_unique
    UNIQUE (school_id, idempotency_key)
);

CREATE INDEX idx_payment_reversals_school_payment_created
  ON payment_reversals(school_id, payment_id, created_at);

ALTER TABLE payment_reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_reversals FORCE ROW LEVEL SECURITY;
CREATE POLICY payment_reversals_tenant_isolation
  ON payment_reversals
  USING (
    school_id = current_setting('app.current_school_id', true)
    OR current_setting('app.is_super_admin', true)::boolean = true
  )
  WITH CHECK (
    school_id = current_setting('app.current_school_id', true)
    OR current_setting('app.is_super_admin', true)::boolean = true
  );

CREATE OR REPLACE FUNCTION prevent_payment_reversal_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Payment reversal ledger entries are append-only'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER payment_reversals_immutable
  BEFORE UPDATE OR DELETE ON payment_reversals
  FOR EACH ROW EXECUTE FUNCTION prevent_payment_reversal_mutation();

-- Once a payment has reversals, protect its original financial facts from
-- edits through any future sync or administrative write path. The only
-- permitted identity change is the one-way, fully validated anonymisation.
CREATE OR REPLACE FUNCTION prevent_reversed_payment_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM payment_reversals
     WHERE school_id = OLD.school_id
       AND payment_id = OLD.id
  ) THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.school_id IS DISTINCT FROM OLD.school_id
       OR NEW.amount_enc IS DISTINCT FROM OLD.amount_enc
       OR NEW.method IS DISTINCT FROM OLD.method
       OR NEW.term IS DISTINCT FROM OLD.term
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at THEN
      RAISE EXCEPTION 'Original payment facts are immutable after a reversal'
        USING ERRCODE = '55000';
    END IF;

    IF OLD.anonymized_at IS NULL AND NEW.anonymized_at IS NOT NULL THEN
      IF NEW.student_id IS NOT NULL
         OR NEW.recorded_by IS NOT NULL
         OR NEW.reference_enc IS NOT NULL
         OR NEW.anonymization_version IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'Reversed payments may only transition through complete anonymisation'
          USING ERRCODE = '55000';
      END IF;
    ELSIF NEW.student_id IS DISTINCT FROM OLD.student_id
       OR NEW.recorded_by IS DISTINCT FROM OLD.recorded_by
       OR NEW.reference_enc IS DISTINCT FROM OLD.reference_enc
       OR NEW.anonymized_at IS DISTINCT FROM OLD.anonymized_at
       OR NEW.anonymization_version IS DISTINCT FROM OLD.anonymization_version THEN
      RAISE EXCEPTION 'Payment identity fields are immutable after a reversal except for complete anonymisation'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER payments_reversed_row_immutable
  BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION prevent_reversed_payment_mutation();
