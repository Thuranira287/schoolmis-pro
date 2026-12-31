-- Encrypted, recoverable school snapshots. Existing tenant RLS and audit triggers are untouched.
CREATE TABLE IF NOT EXISTS school_deletion_archives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES school_deletion_requests(id),
  school_id TEXT NOT NULL REFERENCES schools(admin_key),
  format_version INTEGER NOT NULL DEFAULT 1 CHECK (format_version = 1),
  algorithm TEXT NOT NULL DEFAULT 'aes-256-gcm' CHECK (algorithm = 'aes-256-gcm'),
  key_version TEXT NOT NULL,
  iv BYTEA NOT NULL CHECK (octet_length(iv) = 12),
  auth_tag BYTEA NOT NULL CHECK (octet_length(auth_tag) = 16),
  ciphertext BYTEA NOT NULL,
  record_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  restored_at TIMESTAMPTZ,
  restored_by UUID REFERENCES users(id),
  UNIQUE(request_id)
);
ALTER TABLE school_deletion_archives ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_deletion_archives FORCE ROW LEVEL SECURITY;
CREATE POLICY school_deletion_archives_super_admin_only
  ON school_deletion_archives
  USING (current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX IF NOT EXISTS idx_school_deletion_archives_school_created
  ON school_deletion_archives(school_id, created_at DESC);
