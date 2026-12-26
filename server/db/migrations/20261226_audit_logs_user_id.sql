-- Add the nullable actor reference expected by audit logging.
-- Existing audit entries remain intact; deleted users are detached, not cascading.
ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
