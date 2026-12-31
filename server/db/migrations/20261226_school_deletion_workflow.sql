-- Auditable school data deletion requests and timed access restrictions.
ALTER TABLE schools
  ADD COLUMN IF NOT EXISTS deletion_status TEXT NOT NULL DEFAULT 'none'
    CHECK (deletion_status IN ('none','requested','notice_period','blocked','restored','purged')),
  ADD COLUMN IF NOT EXISTS deletion_blocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deletion_recovery_expires_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS school_deletion_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id TEXT NOT NULL REFERENCES schools(admin_key),
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','notice_period','blocked','restored','purged','cancelled')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processing_due_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
  initiated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  notice_started_at TIMESTAMPTZ,
  access_blocked_at TIMESTAMPTZ,
  recovery_expires_at TIMESTAMPTZ,
  restored_by UUID REFERENCES users(id) ON DELETE SET NULL,
  restored_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_school_deletion_active_request
  ON school_deletion_requests(school_id)
  WHERE status IN ('requested','notice_period','blocked');

ALTER TABLE school_deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_deletion_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS school_deletion_requests_access ON school_deletion_requests;
CREATE POLICY school_deletion_requests_access ON school_deletion_requests
  USING (
    current_setting('app.is_super_admin', true)::boolean = true
    OR school_id = current_setting('app.current_school_id', true)
  )
  WITH CHECK (
    current_setting('app.is_super_admin', true)::boolean = true
    OR school_id = current_setting('app.current_school_id', true)
  );

CREATE TABLE IF NOT EXISTS platform_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id TEXT REFERENCES schools(admin_key) ON DELETE SET NULL,
  recipient_scope TEXT NOT NULL CHECK (recipient_scope IN ('super_admin','school_admin')),
  notification_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  reference_id UUID,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_platform_notifications_scope_created
  ON platform_notifications(recipient_scope, school_id, created_at DESC);

ALTER TABLE platform_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_notifications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_notifications_access ON platform_notifications;
CREATE POLICY platform_notifications_access ON platform_notifications
  USING (
    current_setting('app.is_super_admin', true)::boolean = true
    OR (
      recipient_scope = 'school_admin'
      AND school_id = current_setting('app.current_school_id', true)
    )
  )
  WITH CHECK (
    current_setting('app.is_super_admin', true)::boolean = true
    OR (
      recipient_scope = 'school_admin'
      AND school_id = current_setting('app.current_school_id', true)
    )
  );

CREATE TABLE IF NOT EXISTS school_deletion_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id TEXT,
  request_id UUID,
  actor_user_id UUID,
  event_type TEXT NOT NULL,
  event_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE school_deletion_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_deletion_audit FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS school_deletion_audit_super_admin_only ON school_deletion_audit;
CREATE POLICY school_deletion_audit_super_admin_only ON school_deletion_audit
  USING (current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (current_setting('app.is_super_admin', true)::boolean = true);
