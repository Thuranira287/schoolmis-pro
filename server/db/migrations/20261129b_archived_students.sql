-- Match www IndexedDB archived_students (DB v11)
BEGIN;
SELECT set_config('app.is_super_admin', 'true', true);

CREATE TABLE IF NOT EXISTS archived_students (
  id                UUID PRIMARY KEY,
  school_id         TEXT NOT NULL REFERENCES schools(admin_key),
  adm_no            TEXT NOT NULL,
  knec_number       TEXT,
  first_name        TEXT NOT NULL,
  last_name         TEXT NOT NULL,
  gender            TEXT,
  grade             INTEGER,
  level             TEXT,
  class             TEXT DEFAULT '',
  pathway           TEXT,
  electives         TEXT[],
  guardian_contact  TEXT,
  guardian_id       UUID,
  guardian_name     TEXT,
  guardian_phone    TEXT,
  guardian_relation TEXT,
  guardian_email    TEXT,
  archive_reason    TEXT,
  archive_note      TEXT,
  archived_by       UUID,
  archived_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload           JSONB,
  synced_at         TIMESTAMPTZ
);
ALTER TABLE archived_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE archived_students FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS archived_students_tenant_isolation ON archived_students;
CREATE POLICY archived_students_tenant_isolation ON archived_students
  USING (school_id = current_setting('app.current_school_id', true)
         OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)
              OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX IF NOT EXISTS idx_archived_students_school ON archived_students(school_id);
CREATE INDEX IF NOT EXISTS idx_archived_students_adm ON archived_students(school_id, adm_no);

COMMIT;
