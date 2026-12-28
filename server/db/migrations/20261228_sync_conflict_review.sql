-- Explicit, tenant-scoped review queue for edits whose base revision is stale.
-- Snapshots are encrypted at rest using the same school-key envelope as payment data.
CREATE TABLE IF NOT EXISTS public.sync_conflicts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id TEXT NOT NULL REFERENCES public.schools(admin_key),
  store_name TEXT NOT NULL CHECK (store_name IN (
    'students','archived_students','teachers','marks','attendance',
    'teacher_attendance','payments','guardians','staff_notices',
    'revision_materials','quizzes','quiz_attempts'
  )),
  record_id UUID NOT NULL,
  base_sync_version BIGINT NOT NULL,
  current_sync_version BIGINT NOT NULL,
  incoming_device_id TEXT NOT NULL,
  incoming_fingerprint TEXT NOT NULL,
  incoming_user_id UUID REFERENCES public.users(id),
  incoming_snapshot_enc TEXT NOT NULL,
  current_snapshot_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved','dismissed')),
  resolution TEXT CHECK (resolution IN ('keep_current','keep_incoming','merged')),
  resolution_snapshot_enc TEXT,
  resolved_by UUID REFERENCES public.users(id),
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (status = 'pending' AND resolved_by IS NULL AND resolved_at IS NULL AND resolution IS NULL)
    OR
    (status <> 'pending' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND resolution IS NOT NULL)
  )
);
DROP INDEX IF EXISTS public.uq_sync_conflicts_pending_device_base;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_conflicts_pending_device_base
  ON public.sync_conflicts (school_id, store_name, record_id, incoming_device_id, base_sync_version, incoming_fingerprint)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_school_status_created
  ON public.sync_conflicts (school_id, status, created_at DESC);

ALTER TABLE public.sync_conflicts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_conflicts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sync_conflicts_tenant_isolation ON public.sync_conflicts;
CREATE POLICY sync_conflicts_tenant_isolation ON public.sync_conflicts
  USING (
    school_id = current_setting('app.current_school_id', true)
    OR current_setting('app.is_super_admin', true)::boolean = true
  )
  WITH CHECK (
    school_id = current_setting('app.current_school_id', true)
    OR current_setting('app.is_super_admin', true)::boolean = true
  );

DO $migration$
BEGIN
  -- The conflict review API reads, creates and updates queue entries.
  -- It does not delete them; keep DELETE unavailable to the application role.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmis_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.sync_conflicts TO schoolmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmis_dev_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.sync_conflicts TO schoolmis_dev_app';
  END IF;
END
$migration$;
