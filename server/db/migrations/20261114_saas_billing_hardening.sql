BEGIN;
SELECT set_config('app.current_school_id', '', true);
SELECT set_config('app.is_super_admin', 'true', true);

ALTER TABLE schools ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMPTZ;
UPDATE schools SET trial_started_at = COALESCE(trial_started_at, now()),
  trial_ends_at = COALESCE(trial_ends_at, now() + interval '14 days')
WHERE plan = 'trial';

CREATE TABLE IF NOT EXISTS subscription_plan_prices (
  plan TEXT PRIMARY KEY CHECK (plan IN ('basic','premium')),
  monthly_price_kes INTEGER CHECK (monthly_price_kes IS NULL OR monthly_price_kes > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES users(id)
);
INSERT INTO subscription_plan_prices(plan, monthly_price_kes)
VALUES ('basic', NULL), ('premium', NULL)
ON CONFLICT (plan) DO NOTHING;
ALTER TABLE subscription_plan_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_plan_prices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS subscription_plan_prices_read ON subscription_plan_prices;
DROP POLICY IF EXISTS subscription_plan_prices_write ON subscription_plan_prices;
CREATE POLICY subscription_plan_prices_read ON subscription_plan_prices FOR SELECT USING (true);
CREATE POLICY subscription_plan_prices_write ON subscription_plan_prices FOR ALL
  USING (current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (current_setting('app.is_super_admin', true)::boolean = true);

CREATE TABLE IF NOT EXISTS subscription_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id TEXT NOT NULL REFERENCES schools(admin_key),
  plan TEXT NOT NULL CHECK (plan IN ('basic','premium')),
  expected_amount_kes INTEGER NOT NULL CHECK (expected_amount_kes > 0),
  transaction_code_hash TEXT NOT NULL UNIQUE,
  transaction_code_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verification_requested','manual_review','verified','rejected','amount_mismatch')),
  verification_method TEXT NOT NULL DEFAULT 'manual' CHECK (verification_method IN ('manual','daraja_transaction_status')),
  daraja_conversation_id TEXT,
  daraja_originator_conversation_id TEXT,
  submitted_by UUID REFERENCES users(id),
  reviewed_by UUID REFERENCES users(id),
  review_note TEXT,
  verified_amount_kes NUMERIC(12,2),
  verified_receipt TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  activated_at TIMESTAMPTZ
);
ALTER TABLE subscription_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_payments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS subscription_payments_tenant_isolation ON subscription_payments;
CREATE POLICY subscription_payments_tenant_isolation ON subscription_payments
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX IF NOT EXISTS idx_subscription_payments_school ON subscription_payments(school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscription_payments_status ON subscription_payments(status, created_at DESC);

-- Existing paid tenants without an expiry receive a one-time 14-day migration grace period.
UPDATE schools SET subscription_expires_at = now() + interval '14 days'
WHERE plan IN ('basic','premium') AND subscription_expires_at IS NULL;

CREATE TABLE IF NOT EXISTS subscription_audit_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id TEXT REFERENCES schools(admin_key),
  payment_id UUID REFERENCES subscription_payments(id),
  actor_user_id UUID REFERENCES users(id),
  event_type TEXT NOT NULL,
  event_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO subscription_audit_events(school_id,event_type,event_data)
SELECT admin_key,'migration_grace_granted',jsonb_build_object('days',14,'subscriptionExpiresAt',subscription_expires_at)
FROM schools WHERE plan IN ('basic','premium') AND subscription_expires_at > now()
  AND NOT EXISTS (SELECT 1 FROM subscription_audit_events e WHERE e.school_id=schools.admin_key AND e.event_type='migration_grace_granted');

ALTER TABLE subscription_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_audit_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS subscription_audit_events_tenant_isolation ON subscription_audit_events;
CREATE POLICY subscription_audit_events_tenant_isolation ON subscription_audit_events
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);

CREATE OR REPLACE FUNCTION reject_subscription_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'subscription_audit_events is append-only';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS subscription_audit_events_immutable ON subscription_audit_events;
DROP TRIGGER IF EXISTS subscription_audit_events_no_truncate ON subscription_audit_events;
CREATE TRIGGER subscription_audit_events_immutable
BEFORE UPDATE OR DELETE ON subscription_audit_events
FOR EACH ROW EXECUTE FUNCTION reject_subscription_audit_mutation();
CREATE TRIGGER subscription_audit_events_no_truncate
BEFORE TRUNCATE ON subscription_audit_events
FOR EACH STATEMENT EXECUTE FUNCTION reject_subscription_audit_mutation();

COMMIT;
