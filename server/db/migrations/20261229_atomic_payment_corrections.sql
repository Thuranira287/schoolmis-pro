-- Link each full correction reversal to exactly one replacement receipt.
-- The replacement and reversal are inserted in the same tenant transaction.
ALTER TABLE payments
  ADD COLUMN corrects_payment_id UUID;

ALTER TABLE payments
  ADD CONSTRAINT payments_correction_source_school_fkey
  FOREIGN KEY (school_id, corrects_payment_id)
  REFERENCES payments(school_id, id)
  ON DELETE RESTRICT;

CREATE UNIQUE INDEX idx_payments_one_correction_replacement
  ON payments(school_id, corrects_payment_id)
  WHERE corrects_payment_id IS NOT NULL;

ALTER TABLE payment_reversals
  ADD COLUMN replacement_payment_id UUID,
  ADD CONSTRAINT payment_reversals_replacement_school_fkey
    FOREIGN KEY (school_id, replacement_payment_id)
    REFERENCES payments(school_id, id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT payment_reversals_correction_replacement_check
    CHECK (
      (reversal_type = 'correction' AND replacement_payment_id IS NOT NULL)
      OR
      (reversal_type <> 'correction' AND replacement_payment_id IS NULL)
    );

CREATE INDEX idx_payment_reversals_replacement
  ON payment_reversals(school_id, replacement_payment_id)
  WHERE replacement_payment_id IS NOT NULL;

-- A correction must point to a replacement receipt that points back to the
-- original payment. This also prevents cross-payment or cross-school links.
CREATE OR REPLACE FUNCTION validate_payment_correction_link()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  linked_source UUID;
BEGIN
  IF NEW.reversal_type = 'correction' THEN
    SELECT corrects_payment_id
      INTO linked_source
      FROM payments
     WHERE school_id = NEW.school_id
       AND id = NEW.replacement_payment_id;

    IF linked_source IS DISTINCT FROM NEW.payment_id THEN
      RAISE EXCEPTION 'Correction replacement must reference the reversed payment'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER payment_reversals_validate_correction
  BEFORE INSERT ON payment_reversals
  FOR EACH ROW EXECUTE FUNCTION validate_payment_correction_link();

-- The source link is set only when the replacement receipt is first created.
-- It cannot later be retargeted or removed.
CREATE OR REPLACE FUNCTION prevent_payment_correction_relink()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.corrects_payment_id IS DISTINCT FROM OLD.corrects_payment_id THEN
    RAISE EXCEPTION 'A correction replacement link is immutable'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER payments_correction_link_immutable
  BEFORE UPDATE OF corrects_payment_id ON payments
  FOR EACH ROW EXECUTE FUNCTION prevent_payment_correction_relink();
