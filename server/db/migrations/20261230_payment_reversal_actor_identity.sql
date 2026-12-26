-- Separates reversible staff attribution from immutable payment reversal facts.
-- Legacy actor_user_id values remain untouched; new reversals use actor_ref only.
ALTER TABLE payment_reversals
  ADD COLUMN actor_ref UUID;

ALTER TABLE payment_reversals
  ADD CONSTRAINT payment_reversals_school_actor_ref_unique
  UNIQUE (school_id, actor_ref);

ALTER TABLE payment_reversals
  ADD CONSTRAINT payment_reversals_actor_ref_legacy_check
  CHECK (actor_ref IS NULL OR actor_user_id IS NULL);

CREATE TABLE payment_reversal_actor_identity (
  school_id TEXT NOT NULL,
  actor_ref UUID NOT NULL,
  actor_user_id_enc TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, actor_ref),
  CONSTRAINT payment_reversal_actor_identity_reversal_fkey
    FOREIGN KEY (school_id, actor_ref)
    REFERENCES payment_reversals(school_id, actor_ref)
    ON DELETE RESTRICT
);

CREATE INDEX idx_payment_reversal_actor_identity_school
  ON payment_reversal_actor_identity(school_id);

ALTER TABLE payment_reversal_actor_identity ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_reversal_actor_identity FORCE ROW LEVEL SECURITY;
CREATE POLICY payment_reversal_actor_identity_tenant_isolation
  ON payment_reversal_actor_identity
  USING (
    school_id = current_setting('app.current_school_id', true)
    OR current_setting('app.is_super_admin', true)::boolean = true
  )
  WITH CHECK (
    school_id = current_setting('app.current_school_id', true)
    OR current_setting('app.is_super_admin', true)::boolean = true
  );

COMMENT ON TABLE payment_reversal_actor_identity IS
  'Encrypted, erasable actor attribution for immutable payment reversal rows. Mapping deletion is permitted only after the approved recovery and retention process.';
