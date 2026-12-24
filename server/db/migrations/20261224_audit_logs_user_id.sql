-- Keep auth.js audit inserts compatible with the initial and upgraded schemas.
-- This is idempotent for databases where the column was added manually.
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS user_id UUID
  REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_audit_logs_user
  ON public.audit_logs(user_id);
