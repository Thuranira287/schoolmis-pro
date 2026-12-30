-- Keep auth.js audit inserts compatible with the initial and upgraded schemas.
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS user_id UUID;

-- Ensure the reference exists even if user_id was added manually before
-- this migration. The baseline schema uses the same constraint name.
DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.audit_logs'::regclass
      AND conname = 'audit_logs_user_id_fkey'
  ) THEN
    ALTER TABLE public.audit_logs
      ADD CONSTRAINT audit_logs_user_id_fkey
      FOREIGN KEY (user_id)
      REFERENCES public.users(id)
      ON DELETE SET NULL;
  END IF;
END
$migration$;

CREATE INDEX IF NOT EXISTS idx_audit_logs_user
  ON public.audit_logs(user_id);
