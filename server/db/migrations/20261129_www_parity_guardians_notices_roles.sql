BEGIN;
SELECT set_config('app.is_super_admin', 'true', true);

--  USERS
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN (
    'super_admin', 'admin', 'principal', 'deputy_principal',
    'teacher', 'accountant', 'student'
  ));

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS student_id UUID;
ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS theme_preference TEXT;

--  STUDENTS
ALTER TABLE students ALTER COLUMN class DROP NOT NULL;
ALTER TABLE students ALTER COLUMN class SET DEFAULT '';

ALTER TABLE students ADD COLUMN IF NOT EXISTS guardian_id UUID;
ALTER TABLE students ADD COLUMN IF NOT EXISTS guardian_name TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS guardian_phone TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS guardian_relation TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS guardian_email TEXT;

-- Backfill phone from legacy guardian_contact
UPDATE students
SET guardian_phone = guardian_contact
WHERE (guardian_phone IS NULL OR guardian_phone = '')
  AND guardian_contact IS NOT NULL
  AND BTRIM(guardian_contact) <> '';

-- ─ GUARDIANS directory
CREATE TABLE IF NOT EXISTS guardians (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    TEXT NOT NULL REFERENCES schools(admin_key),
  name         TEXT NOT NULL,
  phone        TEXT NOT NULL,
  email        TEXT,
  relation     TEXT DEFAULT 'Parent/Guardian',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at    TIMESTAMPTZ
);
ALTER TABLE guardians ENABLE ROW LEVEL SECURITY;
ALTER TABLE guardians FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS guardians_tenant_isolation ON guardians;
CREATE POLICY guardians_tenant_isolation ON guardians
  USING (school_id = current_setting('app.current_school_id', true)
         OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)
              OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX IF NOT EXISTS idx_guardians_school ON guardians(school_id);
CREATE INDEX IF NOT EXISTS idx_guardians_school_phone ON guardians(school_id, phone);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'students_guardian_id_fkey'
  ) THEN
    ALTER TABLE students
      ADD CONSTRAINT students_guardian_id_fkey
      FOREIGN KEY (guardian_id) REFERENCES guardians(id) ON DELETE SET NULL;
  END IF;
EXCEPTION WHEN others THEN
  RAISE NOTICE 'guardian_id FK skipped: %', SQLERRM;
END $$;

-- STAFF NOTICE BOARD
CREATE TABLE IF NOT EXISTS staff_notices (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     TEXT NOT NULL REFERENCES schools(admin_key),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  priority      TEXT NOT NULL DEFAULT 'normal'
                  CHECK (priority IN ('normal', 'important', 'urgent')),
  author_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name   TEXT,
  author_role   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at     TIMESTAMPTZ
);
ALTER TABLE staff_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_notices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS staff_notices_tenant_isolation ON staff_notices;
CREATE POLICY staff_notices_tenant_isolation ON staff_notices
  USING (school_id = current_setting('app.current_school_id', true)
         OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)
              OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX IF NOT EXISTS idx_staff_notices_school ON staff_notices(school_id);
CREATE INDEX IF NOT EXISTS idx_staff_notices_created ON staff_notices(school_id, created_at DESC);


COMMIT;
