BEGIN;

SELECT set_config('app.is_super_admin', 'true', true);

CREATE UNIQUE INDEX IF NOT EXISTS students_school_id_id_uidx
ON students (school_id, id);

CREATE TABLE fee_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  school_id TEXT NOT NULL
    REFERENCES schools(admin_key) ON DELETE RESTRICT,

  student_id UUID NOT NULL,

  academic_year TEXT NOT NULL
    CHECK (academic_year ~ '^[0-9]{4}(/[0-9]{4})?$'),

  term_code TEXT NOT NULL
    CHECK (term_code IN ('term1', 'term2', 'term3')),

  term_name TEXT NOT NULL
    CHECK (length(trim(term_name)) BETWEEN 1 AND 100),

  student_level TEXT NOT NULL
    CHECK (student_level IN (
      'lower_primary',
      'upper_primary',
      'junior',
      'senior'
    )),

  grade_snapshot INTEGER NOT NULL
    CHECK (grade_snapshot BETWEEN 1 AND 12),

  amount NUMERIC(12,2) NOT NULL
    CHECK (amount > 0),

  currency TEXT NOT NULL DEFAULT 'KES'
    CHECK (currency = 'KES'),

  idempotency_key TEXT NOT NULL
    CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 200),

  assessed_by UUID REFERENCES users(id) ON DELETE RESTRICT,

  assessed_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fee_assessments_level_grade_check
    CHECK (
      (student_level = 'lower_primary' AND grade_snapshot BETWEEN 1 AND 3)
      OR
      (student_level = 'upper_primary' AND grade_snapshot BETWEEN 4 AND 6)
      OR
      (student_level = 'junior' AND grade_snapshot BETWEEN 7 AND 9)
      OR
      (student_level = 'senior' AND grade_snapshot BETWEEN 10 AND 12)
    ),

  CONSTRAINT fee_assessments_student_fk
    FOREIGN KEY (school_id, student_id)
    REFERENCES students (school_id, id)
    ON DELETE RESTRICT,

  CONSTRAINT fee_assessments_period_unique
    UNIQUE (school_id, student_id, academic_year, term_code),

  CONSTRAINT fee_assessments_idempotency_unique
    UNIQUE (school_id, idempotency_key),

  CONSTRAINT fee_assessments_school_id_unique
    UNIQUE (school_id, id)
);

CREATE INDEX fee_assessments_student_period_idx
ON fee_assessments (school_id, student_id, academic_year, term_code);

CREATE INDEX fee_assessments_period_idx
ON fee_assessments (school_id, academic_year, term_code);


CREATE TABLE fee_ledger_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  school_id TEXT NOT NULL
    REFERENCES schools(admin_key) ON DELETE RESTRICT,

  student_id UUID NOT NULL,

  transaction_type TEXT NOT NULL
    CHECK (transaction_type IN (
      'payment',
      'credit',
      'waiver',
      'debit_adjustment',
      'opening_balance',
      'reversal'
    )),

  amount NUMERIC(12,2) NOT NULL
    CHECK (amount > 0),

  currency TEXT NOT NULL DEFAULT 'KES'
    CHECK (currency = 'KES'),

  method TEXT,

  reference_enc TEXT,

  reversal_of_id UUID,

  academic_year TEXT
    CHECK (
      academic_year IS NULL
      OR academic_year ~ '^[0-9]{4}(/[0-9]{4})?$'
    ),

  term_code TEXT
    CHECK (
      term_code IS NULL
      OR term_code IN ('term1', 'term2', 'term3')
    ),

  effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  idempotency_key TEXT NOT NULL
    CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 200),

  source TEXT NOT NULL DEFAULT 'online'
    CHECK (source IN ('online', 'offline', 'migration', 'system')),

  created_by UUID REFERENCES users(id) ON DELETE RESTRICT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),

  CONSTRAINT fee_ledger_transaction_method_check
    CHECK (
      (
        transaction_type = 'payment'
        AND method IS NOT NULL
        AND method IN ('mpesa', 'cash', 'bank')
      )
      OR
      (
        transaction_type <> 'payment'
        AND (method IS NULL OR method = 'adjustment')
      )
    ),

  CONSTRAINT fee_ledger_opening_balance_direction_check
    CHECK (
      transaction_type <> 'opening_balance'
      OR COALESCE(metadata->>'balance_direction', '') IN ('debit', 'credit')
    ),

  CONSTRAINT fee_ledger_transactions_student_fk
    FOREIGN KEY (school_id, student_id)
    REFERENCES students (school_id, id)
    ON DELETE RESTRICT,

  CONSTRAINT fee_ledger_transactions_reversal_fk
    FOREIGN KEY (school_id, reversal_of_id)
    REFERENCES fee_ledger_transactions (school_id, id)
    ON DELETE RESTRICT,

  CONSTRAINT fee_ledger_transactions_reversal_check
    CHECK (
      (transaction_type = 'reversal' AND reversal_of_id IS NOT NULL)
      OR
      (transaction_type <> 'reversal' AND reversal_of_id IS NULL)
    ),

  CONSTRAINT fee_ledger_transactions_idempotency_unique
    UNIQUE (school_id, idempotency_key),

  CONSTRAINT fee_ledger_transactions_school_id_unique
    UNIQUE (school_id, id)
);

CREATE INDEX fee_ledger_transactions_student_idx
ON fee_ledger_transactions (school_id, student_id, effective_at, id);

CREATE INDEX fee_ledger_transactions_type_idx
ON fee_ledger_transactions (school_id, transaction_type);

CREATE INDEX fee_ledger_transactions_reversal_idx
ON fee_ledger_transactions (school_id, reversal_of_id)
WHERE reversal_of_id IS NOT NULL;


CREATE TABLE fee_ledger_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  school_id TEXT NOT NULL
    REFERENCES schools(admin_key) ON DELETE RESTRICT,

  transaction_id UUID NOT NULL,

  assessment_id UUID NOT NULL,

  allocation_type TEXT NOT NULL DEFAULT 'apply'
    CHECK (allocation_type IN ('apply', 'release')),

  amount NUMERIC(12,2) NOT NULL
    CHECK (amount > 0),

  reverses_allocation_id UUID,

  idempotency_key TEXT NOT NULL
    CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 200),

  created_by UUID REFERENCES users(id) ON DELETE RESTRICT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fee_ledger_allocations_transaction_fk
    FOREIGN KEY (school_id, transaction_id)
    REFERENCES fee_ledger_transactions (school_id, id)
    ON DELETE RESTRICT,

  CONSTRAINT fee_ledger_allocations_assessment_fk
    FOREIGN KEY (school_id, assessment_id)
    REFERENCES fee_assessments (school_id, id)
    ON DELETE RESTRICT,

  CONSTRAINT fee_ledger_allocations_reversal_fk
    FOREIGN KEY (school_id, reverses_allocation_id)
    REFERENCES fee_ledger_allocations (school_id, id)
    ON DELETE RESTRICT,

  CONSTRAINT fee_ledger_allocations_release_check
    CHECK (
      (allocation_type = 'apply' AND reverses_allocation_id IS NULL)
      OR
      (allocation_type = 'release' AND reverses_allocation_id IS NOT NULL)
    ),

  CONSTRAINT fee_ledger_allocations_idempotency_unique
    UNIQUE (school_id, idempotency_key),

  CONSTRAINT fee_ledger_allocations_school_id_unique
    UNIQUE (school_id, id)
);

CREATE INDEX fee_ledger_allocations_transaction_idx
ON fee_ledger_allocations (school_id, transaction_id);

CREATE INDEX fee_ledger_allocations_assessment_idx
ON fee_ledger_allocations (school_id, assessment_id);

CREATE INDEX fee_ledger_allocations_reversal_idx
ON fee_ledger_allocations (school_id, reverses_allocation_id)
WHERE reverses_allocation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION validate_fee_ledger_transaction()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_original_student UUID;
  v_original_type TEXT;
  v_original_amount NUMERIC(12,2);
  v_prior_reversals NUMERIC(12,2);
BEGIN
  IF NEW.transaction_type <> 'reversal' THEN
    RETURN NEW;
  END IF;

  SELECT student_id, transaction_type, amount
  INTO v_original_student, v_original_type, v_original_amount
  FROM fee_ledger_transactions
  WHERE school_id = NEW.school_id
    AND id = NEW.reversal_of_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Original transaction not found.';
  END IF;

  IF v_original_student IS DISTINCT FROM NEW.student_id THEN
    RAISE EXCEPTION
      'A reversal must belong to the original transaction student.';
  END IF;

  IF v_original_type = 'reversal' THEN
    RAISE EXCEPTION 'A reversal cannot reverse another reversal.';
  END IF;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_prior_reversals
  FROM fee_ledger_transactions
  WHERE school_id = NEW.school_id
    AND reversal_of_id = NEW.reversal_of_id;

  IF NEW.amount > v_original_amount - v_prior_reversals THEN
    RAISE EXCEPTION
      'Cumulative reversals cannot exceed the original transaction amount.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER fee_ledger_transaction_validate
BEFORE INSERT ON fee_ledger_transactions
FOR EACH ROW
EXECUTE FUNCTION validate_fee_ledger_transaction();

CREATE OR REPLACE FUNCTION validate_fee_ledger_allocation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_transaction_student UUID;
  v_transaction_type TEXT;
  v_transaction_reversal UUID;
  v_transaction_amount NUMERIC(12,2);

  v_assessment_student UUID;
  v_assessment_amount NUMERIC(12,2);

  v_original_transaction UUID;
  v_original_assessment UUID;
  v_original_type TEXT;
  v_original_amount NUMERIC(12,2);
  v_original_student UUID;

  v_prior_releases NUMERIC(12,2);
  v_transaction_allocated NUMERIC(12,2);
  v_transaction_reversed NUMERIC(12,2);
  v_assessment_allocated NUMERIC(12,2);
  v_reversal_allocated NUMERIC(12,2);
BEGIN
  SELECT student_id, transaction_type, reversal_of_id, amount
  INTO
    v_transaction_student,
    v_transaction_type,
    v_transaction_reversal,
    v_transaction_amount
  FROM fee_ledger_transactions
  WHERE school_id = NEW.school_id
    AND id = NEW.transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fee ledger transaction not found.';
  END IF;

  SELECT student_id, amount
  INTO v_assessment_student, v_assessment_amount
  FROM fee_assessments
  WHERE school_id = NEW.school_id
    AND id = NEW.assessment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fee assessment not found.';
  END IF;

  IF v_transaction_student IS DISTINCT FROM v_assessment_student THEN
    RAISE EXCEPTION
      'A transaction cannot be allocated to another student.';
  END IF;

  IF NEW.allocation_type = 'apply' THEN

    IF v_transaction_type NOT IN ('payment', 'credit', 'waiver') THEN
      RAISE EXCEPTION
        'Only payments, credits and waivers can be applied to assessments.';
    END IF;

    SELECT
      COALESCE((
        SELECT SUM(a.amount)
        FROM fee_ledger_allocations a
        WHERE a.school_id = NEW.school_id
          AND a.transaction_id = NEW.transaction_id
          AND a.allocation_type = 'apply'
      ), 0)
      -
      COALESCE((
        SELECT SUM(r.amount)
        FROM fee_ledger_allocations r
        JOIN fee_ledger_allocations original
          ON original.school_id = r.school_id
         AND original.id = r.reverses_allocation_id
        WHERE r.school_id = NEW.school_id
          AND r.allocation_type = 'release'
          AND original.transaction_id = NEW.transaction_id
      ), 0)
    INTO v_transaction_allocated;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_transaction_reversed
    FROM fee_ledger_transactions
    WHERE school_id = NEW.school_id
      AND reversal_of_id = NEW.transaction_id;

    IF NEW.amount >
       v_transaction_amount
       - v_transaction_allocated
       - v_transaction_reversed THEN
      RAISE EXCEPTION
        'Allocation exceeds the remaining transaction amount.';
    END IF;

    SELECT COALESCE(SUM(
      CASE
        WHEN allocation_type = 'apply' THEN amount
        ELSE -amount
      END
    ), 0)
    INTO v_assessment_allocated
    FROM fee_ledger_allocations
    WHERE school_id = NEW.school_id
      AND assessment_id = NEW.assessment_id;

    IF NEW.amount > v_assessment_amount - v_assessment_allocated THEN
      RAISE EXCEPTION
        'Allocation exceeds the outstanding assessment balance.';
    END IF;

  ELSIF NEW.allocation_type = 'release' THEN

    IF v_transaction_type <> 'reversal'
       OR v_transaction_reversal IS NULL THEN
      RAISE EXCEPTION
        'Only a reversal transaction can release an allocation.';
    END IF;

    SELECT transaction_id, assessment_id, allocation_type, amount
    INTO
      v_original_transaction,
      v_original_assessment,
      v_original_type,
      v_original_amount
    FROM fee_ledger_allocations
    WHERE school_id = NEW.school_id
      AND id = NEW.reverses_allocation_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Original allocation not found.';
    END IF;

    IF v_original_type <> 'apply'
       OR v_original_assessment <> NEW.assessment_id
       OR v_original_transaction <> v_transaction_reversal THEN
      RAISE EXCEPTION
        'Release must match the original applied allocation and reversal.';
    END IF;

    SELECT student_id
    INTO v_original_student
    FROM fee_ledger_transactions
    WHERE school_id = NEW.school_id
      AND id = v_original_transaction
    FOR UPDATE;

    IF NOT FOUND
       OR v_original_student IS DISTINCT FROM v_transaction_student THEN
      RAISE EXCEPTION
        'Reversal and original allocation must belong to the same student.';
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_prior_releases
    FROM fee_ledger_allocations
    WHERE school_id = NEW.school_id
      AND allocation_type = 'release'
      AND reverses_allocation_id = NEW.reverses_allocation_id;

    IF NEW.amount > v_original_amount - v_prior_releases THEN
      RAISE EXCEPTION
        'Cumulative releases cannot exceed the original allocation.';
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_reversal_allocated
    FROM fee_ledger_allocations
    WHERE school_id = NEW.school_id
      AND transaction_id = NEW.transaction_id
      AND allocation_type = 'release';

    IF NEW.amount > v_transaction_amount - v_reversal_allocated THEN
      RAISE EXCEPTION
        'Released allocations exceed the reversal transaction amount.';
    END IF;

  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER fee_ledger_allocation_validate
BEFORE INSERT ON fee_ledger_allocations
FOR EACH ROW
EXECUTE FUNCTION validate_fee_ledger_allocation();


CREATE OR REPLACE FUNCTION public.validate_fee_ledger_reversal_allocations()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
    v_original_amount NUMERIC(12,2);
    v_total_reversals NUMERIC(12,2);
    v_original_applied NUMERIC(12,2);
    v_available_unallocated NUMERIC(12,2);
    v_required_release NUMERIC(12,2);
    v_actual_release NUMERIC(12,2);
BEGIN
    IF NEW.transaction_type <> 'reversal' THEN
        RETURN NULL;
    END IF;

    SELECT amount
    INTO v_original_amount
    FROM fee_ledger_transactions
    WHERE school_id = NEW.school_id
      AND id = NEW.reversal_of_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Original transaction not found for reversal.';
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_total_reversals
    FROM fee_ledger_transactions
    WHERE school_id = NEW.school_id
      AND reversal_of_id = NEW.reversal_of_id;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_original_applied
    FROM fee_ledger_allocations
    WHERE school_id = NEW.school_id
      AND transaction_id = NEW.reversal_of_id
      AND allocation_type = 'apply';

    v_available_unallocated :=
        GREATEST(0, v_original_amount - v_original_applied);

    v_required_release :=
        GREATEST(0, v_total_reversals - v_available_unallocated);

    SELECT COALESCE(SUM(r.amount), 0)
    INTO v_actual_release
    FROM fee_ledger_allocations r
    JOIN fee_ledger_allocations original
      ON original.school_id = r.school_id
     AND original.id = r.reverses_allocation_id
    WHERE r.school_id = NEW.school_id
      AND r.allocation_type = 'release'
      AND original.transaction_id = NEW.reversal_of_id
      AND original.allocation_type = 'apply';

    IF v_actual_release <> v_required_release THEN
        RAISE EXCEPTION
            'Reversal allocations must release exactly the previously allocated portion. Required: %, supplied: %.',
            v_required_release,
            v_actual_release;
    END IF;

    RETURN NULL;
END;
$function$;

CREATE CONSTRAINT TRIGGER fee_ledger_reversal_allocations_check
AFTER INSERT ON fee_ledger_transactions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION validate_fee_ledger_reversal_allocations();

CREATE OR REPLACE FUNCTION prevent_fee_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'Fee ledger records are immutable. Create a reversal or adjustment instead.';
END;
$$;

CREATE TRIGGER fee_assessments_immutable
BEFORE UPDATE OR DELETE ON fee_assessments
FOR EACH ROW
EXECUTE FUNCTION prevent_fee_ledger_mutation();

CREATE TRIGGER fee_assessments_no_truncate
BEFORE TRUNCATE ON fee_assessments
FOR EACH STATEMENT
EXECUTE FUNCTION prevent_fee_ledger_mutation();

CREATE TRIGGER fee_ledger_transactions_immutable
BEFORE UPDATE OR DELETE ON fee_ledger_transactions
FOR EACH ROW
EXECUTE FUNCTION prevent_fee_ledger_mutation();

CREATE TRIGGER fee_ledger_transactions_no_truncate
BEFORE TRUNCATE ON fee_ledger_transactions
FOR EACH STATEMENT
EXECUTE FUNCTION prevent_fee_ledger_mutation();

CREATE TRIGGER fee_ledger_allocations_immutable
BEFORE UPDATE OR DELETE ON fee_ledger_allocations
FOR EACH ROW
EXECUTE FUNCTION prevent_fee_ledger_mutation();

CREATE TRIGGER fee_ledger_allocations_no_truncate
BEFORE TRUNCATE ON fee_ledger_allocations
FOR EACH STATEMENT
EXECUTE FUNCTION prevent_fee_ledger_mutation();

ALTER TABLE fee_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE fee_assessments FORCE ROW LEVEL SECURITY;

CREATE POLICY fee_assessments_tenant_policy
ON fee_assessments
USING (
  school_id = current_setting('app.current_school_id', true)
  OR COALESCE(
    NULLIF(current_setting('app.is_super_admin', true), '')::boolean,
    false
  )
)
WITH CHECK (
  school_id = current_setting('app.current_school_id', true)
  OR COALESCE(
    NULLIF(current_setting('app.is_super_admin', true), '')::boolean,
    false
  )
);

ALTER TABLE fee_ledger_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE fee_ledger_transactions FORCE ROW LEVEL SECURITY;

CREATE POLICY fee_ledger_transactions_tenant_policy
ON fee_ledger_transactions
USING (
  school_id = current_setting('app.current_school_id', true)
  OR COALESCE(
    NULLIF(current_setting('app.is_super_admin', true), '')::boolean,
    false
  )
)
WITH CHECK (
  school_id = current_setting('app.current_school_id', true)
  OR COALESCE(
    NULLIF(current_setting('app.is_super_admin', true), '')::boolean,
    false
  )
);

ALTER TABLE fee_ledger_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE fee_ledger_allocations FORCE ROW LEVEL SECURITY;

CREATE POLICY fee_ledger_allocations_tenant_policy
ON fee_ledger_allocations
USING (
  school_id = current_setting('app.current_school_id', true)
  OR COALESCE(
    NULLIF(current_setting('app.is_super_admin', true), '')::boolean,
    false
  )
)
WITH CHECK (
  school_id = current_setting('app.current_school_id', true)
  OR COALESCE(
    NULLIF(current_setting('app.is_super_admin', true), '')::boolean,
    false
  )
);

COMMIT;