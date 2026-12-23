-- Revision materials, quizzes, attempts — parity with www IndexedDB v12
BEGIN;
SELECT set_config('app.is_super_admin', 'true', true);

CREATE TABLE IF NOT EXISTS revision_materials (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        TEXT NOT NULL REFERENCES schools(admin_key),
  title            TEXT NOT NULL,
  type             TEXT NOT NULL CHECK (type IN ('past_paper', 'assignment', 'revision')),
  subject          TEXT,
  grade            INTEGER CHECK (grade IS NULL OR (grade BETWEEN 1 AND 12)),
  description      TEXT,
  external_url     TEXT,
  file_name        TEXT,
  -- Large blobs stay client-side when possible; server stores optional link or small payload
  file_data        TEXT,
  mime_type        TEXT,
  uploaded_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  uploaded_by_name TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at        TIMESTAMPTZ
);
ALTER TABLE revision_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE revision_materials FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS revision_materials_tenant ON revision_materials;
CREATE POLICY revision_materials_tenant ON revision_materials
  USING (school_id = current_setting('app.current_school_id', true)
         OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)
              OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX IF NOT EXISTS idx_revision_materials_school ON revision_materials(school_id);
CREATE INDEX IF NOT EXISTS idx_revision_materials_grade ON revision_materials(school_id, grade);

CREATE TABLE IF NOT EXISTS quizzes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        TEXT NOT NULL REFERENCES schools(admin_key),
  title            TEXT NOT NULL,
  subject          TEXT,
  grade            INTEGER CHECK (grade IS NULL OR (grade BETWEEN 1 AND 12)),
  instructions     TEXT,
  questions        JSONB NOT NULL DEFAULT '[]'::jsonb,
  published        BOOLEAN NOT NULL DEFAULT true,
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at        TIMESTAMPTZ
);
ALTER TABLE quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE quizzes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS quizzes_tenant ON quizzes;
CREATE POLICY quizzes_tenant ON quizzes
  USING (school_id = current_setting('app.current_school_id', true)
         OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)
              OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX IF NOT EXISTS idx_quizzes_school ON quizzes(school_id);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     TEXT NOT NULL REFERENCES schools(admin_key),
  quiz_id       UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  quiz_title    TEXT,
  student_id    UUID,
  user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  student_name  TEXT,
  answers       JSONB NOT NULL DEFAULT '{}'::jsonb,
  results       JSONB NOT NULL DEFAULT '[]'::jsonb,
  score         INTEGER NOT NULL DEFAULT 0,
  total         INTEGER NOT NULL DEFAULT 0,
  percent       INTEGER NOT NULL DEFAULT 0,
  submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at     TIMESTAMPTZ
);
ALTER TABLE quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_attempts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS quiz_attempts_tenant ON quiz_attempts;
CREATE POLICY quiz_attempts_tenant ON quiz_attempts
  USING (school_id = current_setting('app.current_school_id', true)
         OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)
              OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_quiz ON quiz_attempts(school_id, quiz_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_student ON quiz_attempts(school_id, student_id);

COMMIT;
