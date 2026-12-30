CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SEQUENCE IF NOT EXISTS public.sync_version_seq AS BIGINT INCREMENT BY 1 MINVALUE 1 NO MAXVALUE CACHE 1;

CREATE TABLE schools (
  admin_key      TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  address        TEXT,
  -- SaaS subscription fields — the reason this is a real multi-tenant
  -- product rather than just "shared database": every onboarded school
  -- is a paying (or trialing) tenant with its own plan/status.
  plan           TEXT NOT NULL DEFAULT 'trial' CHECK (plan IN ('trial', 'basic', 'premium')),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'trial_expired')),
  trial_started_at TIMESTAMPTZ,
  trial_ends_at  TIMESTAMPTZ,
  subscription_expires_at TIMESTAMPTZ,
  active         BOOLEAN NOT NULL DEFAULT true, -- kept for parity with the client's simpler on/off flag
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE schools FORCE ROW LEVEL SECURITY;
CREATE POLICY schools_tenant_isolation ON schools
  USING (admin_key = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (current_setting('app.is_super_admin', true)::boolean = true); -- only super_admin can create/edit school rows

-- USERS
CREATE TABLE users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email          TEXT UNIQUE NOT NULL,
  password_hash  TEXT NOT NULL,
  password_salt  TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'principal', 'deputy_principal', 'teacher', 'accountant', 'student')),
  school_id      TEXT REFERENCES schools(admin_key), -- NULL for super_admin, same as the client model
  name           TEXT,
  first_name     TEXT,
  last_name      TEXT,
  avatar_url     TEXT,
  student_id     UUID,
  theme_preference TEXT,
  active         BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_tenant_isolation ON users
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);

--  STUDENTS
CREATE TABLE students (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         TEXT NOT NULL REFERENCES schools(admin_key),
  adm_no            TEXT NOT NULL,
  knec_number       TEXT,
  first_name        TEXT NOT NULL,
  last_name         TEXT NOT NULL,
  gender            TEXT,
  grade             INTEGER NOT NULL CHECK (grade BETWEEN 1 AND 12),
  level             TEXT NOT NULL CHECK (level IN ('lower_primary', 'upper_primary', 'junior', 'senior')),
  class             TEXT DEFAULT '',  -- stream optional (CBC Grade X without stream)
  pathway           TEXT,             -- only meaningful when level = 'senior'
  electives         TEXT[],           -- exactly 3 entries when level = 'senior'
  guardian_contact  TEXT,             -- legacy; prefer guardian_phone
  guardian_id       UUID,
  guardian_name     TEXT,
  guardian_phone    TEXT,
  guardian_relation TEXT,
  guardian_email    TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at         TIMESTAMPTZ,      -- last-write-wins marker, mirrors the client's _syncedAt,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT '',
  UNIQUE (school_id, adm_no)          -- admission numbers are unique PER SCHOOL, not globally
);
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE students FORCE ROW LEVEL SECURITY;
CREATE POLICY students_tenant_isolation ON students
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE UNIQUE INDEX uq_students_knec_number_global ON students (UPPER(BTRIM(knec_number))) WHERE knec_number IS NOT NULL AND BTRIM(knec_number) <> '';
CREATE INDEX idx_students_school ON students(school_id);
CREATE INDEX idx_students_class ON students(school_id, class);

--  TEACHERS
CREATE TABLE teachers (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       TEXT NOT NULL REFERENCES schools(admin_key),
  first_name      TEXT NOT NULL,
  last_name       TEXT NOT NULL,
  email           TEXT NOT NULL,
  phone           TEXT,
  subjects        TEXT[],
  classes_taught  TEXT[],
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at       TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT '',
  UNIQUE (school_id, email)
);
ALTER TABLE teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE teachers FORCE ROW LEVEL SECURITY;
CREATE POLICY teachers_tenant_isolation ON teachers
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_teachers_school ON teachers(school_id);

--  MARKS
CREATE TABLE marks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     TEXT NOT NULL REFERENCES schools(admin_key),
  student_id    UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject       TEXT NOT NULL,
  score         INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  grade         TEXT NOT NULL CHECK (grade IN ('EE', 'ME', 'AE', 'BE')),
  term          TEXT NOT NULL,
  remarks       TEXT,
  recorded_by   UUID REFERENCES users(id),
  recorded_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at     TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT ''
);
ALTER TABLE marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE marks FORCE ROW LEVEL SECURITY;
CREATE POLICY marks_tenant_isolation ON marks
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_marks_school ON marks(school_id);
CREATE INDEX idx_marks_student ON marks(student_id);

--  ATTENDANCE (students)
CREATE TABLE attendance (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     TEXT NOT NULL REFERENCES schools(admin_key),
  student_id    UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date          DATE NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
  note          TEXT,
  recorded_by   UUID REFERENCES users(id),
  synced_at     TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT '',
  UNIQUE (student_id, date)
);
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance FORCE ROW LEVEL SECURITY;
CREATE POLICY attendance_tenant_isolation ON attendance
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_attendance_school ON attendance(school_id);
CREATE INDEX idx_attendance_date ON attendance(school_id, date);

--  TEACHER ATTENDANCE (clock in/out)
CREATE TABLE teacher_attendance (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           TEXT NOT NULL REFERENCES schools(admin_key),
  teacher_id          UUID NOT NULL,
  staff_name          TEXT,
  date                DATE NOT NULL,
  time_in             TIMESTAMPTZ,
  time_out            TIMESTAMPTZ,
  hours_worked        NUMERIC(5,2),
  clock_in_latitude   NUMERIC(9,6),
  clock_in_longitude  NUMERIC(9,6),
  clock_out_latitude  NUMERIC(9,6),
  clock_out_longitude NUMERIC(9,6),
  synced_at           TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT '',
  UNIQUE (teacher_id, date)
);
ALTER TABLE teacher_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE teacher_attendance FORCE ROW LEVEL SECURITY;
CREATE POLICY teacher_attendance_tenant_isolation ON teacher_attendance
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_teacher_attendance_school ON teacher_attendance(school_id);

--  PAYMENTS
CREATE TABLE payments (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      TEXT NOT NULL REFERENCES schools(admin_key),
  student_id     UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  amount_enc     TEXT NOT NULL,
  reference_enc  TEXT,
  method         TEXT NOT NULL CHECK (method IN ('mpesa', 'cash', 'bank')),
  term           TEXT NOT NULL,
  paid_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by    UUID REFERENCES users(id),
  synced_at      TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT ''
);
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments FORCE ROW LEVEL SECURITY;
CREATE POLICY payments_tenant_isolation ON payments
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_payments_school ON payments(school_id);
CREATE INDEX idx_payments_student ON payments(student_id);

--  AUDIT LOGS
CREATE TABLE audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   TEXT REFERENCES schools(admin_key),
  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT NOT NULL,
  meta        JSONB,
  timestamp   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_logs_tenant_isolation ON audit_logs
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_audit_logs_school ON audit_logs(school_id);
CREATE INDEX idx_audit_logs_user ON audit_logs(user_id);

--  PER-SCHOOL SETTINGS
CREATE TABLE school_settings (
  school_id   TEXT PRIMARY KEY REFERENCES schools(admin_key),
  config      JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE school_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY school_settings_tenant_isolation ON school_settings
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);


--  SAAS BILLING / SUBSCRIPTIONS
CREATE TABLE subscription_plan_prices (
  plan TEXT PRIMARY KEY CHECK (plan IN ('basic','premium')),
  monthly_price_kes INTEGER CHECK (monthly_price_kes IS NULL OR monthly_price_kes > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES users(id)
);
INSERT INTO subscription_plan_prices(plan, monthly_price_kes) VALUES ('basic',1000),('premium',2000)
ON CONFLICT (plan) DO NOTHING;
ALTER TABLE subscription_plan_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_plan_prices FORCE ROW LEVEL SECURITY;
CREATE POLICY subscription_plan_prices_read ON subscription_plan_prices FOR SELECT USING (true);
CREATE POLICY subscription_plan_prices_write ON subscription_plan_prices FOR ALL
  USING (current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (current_setting('app.is_super_admin', true)::boolean = true);

CREATE TABLE subscription_payments (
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
CREATE POLICY subscription_payments_tenant_isolation ON subscription_payments
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_subscription_payments_school ON subscription_payments(school_id, created_at DESC);
CREATE INDEX idx_subscription_payments_status ON subscription_payments(status, created_at DESC);

CREATE TABLE subscription_audit_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id TEXT REFERENCES schools(admin_key),
  payment_id UUID REFERENCES subscription_payments(id),
  actor_user_id UUID REFERENCES users(id),
  event_type TEXT NOT NULL,
  event_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE subscription_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY subscription_audit_events_tenant_isolation ON subscription_audit_events
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE OR REPLACE FUNCTION reject_subscription_audit_mutation() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'subscription_audit_events is append-only'; RETURN NULL; END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER subscription_audit_events_immutable
BEFORE UPDATE OR DELETE ON subscription_audit_events
FOR EACH ROW EXECUTE FUNCTION reject_subscription_audit_mutation();
CREATE TRIGGER subscription_audit_events_no_truncate
BEFORE TRUNCATE ON subscription_audit_events
FOR EACH STATEMENT EXECUTE FUNCTION reject_subscription_audit_mutation();


--  GUARDIANS
CREATE TABLE guardians (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    TEXT NOT NULL REFERENCES schools(admin_key),
  name         TEXT NOT NULL,
  phone        TEXT NOT NULL,
  email        TEXT,
  relation     TEXT DEFAULT 'Parent/Guardian',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at    TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT ''
);
ALTER TABLE guardians ENABLE ROW LEVEL SECURITY;
ALTER TABLE guardians FORCE ROW LEVEL SECURITY;
CREATE POLICY guardians_tenant_isolation ON guardians
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_guardians_school ON guardians(school_id);
CREATE INDEX idx_guardians_school_phone ON guardians(school_id, phone);

--  STAFF NOTICES
CREATE TABLE staff_notices (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     TEXT NOT NULL REFERENCES schools(admin_key),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  priority      TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'important', 'urgent')),
  author_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name   TEXT,
  author_role   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at     TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT ''
);
ALTER TABLE staff_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_notices FORCE ROW LEVEL SECURITY;
CREATE POLICY staff_notices_tenant_isolation ON staff_notices
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_staff_notices_school ON staff_notices(school_id);


--  ARCHIVED STUDENTS (graduated / transferred)
CREATE TABLE archived_students (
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
  synced_at         TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT ''
);
ALTER TABLE archived_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE archived_students FORCE ROW LEVEL SECURITY;
CREATE POLICY archived_students_tenant_isolation ON archived_students
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);
CREATE INDEX idx_archived_students_school ON archived_students(school_id);
--  REVISION MATERIALS / QUIZZES
CREATE TABLE revision_materials (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        TEXT NOT NULL REFERENCES schools(admin_key),
  title            TEXT NOT NULL,
  type             TEXT NOT NULL CHECK (type IN ('past_paper', 'assignment', 'revision')),
  subject          TEXT,
  grade            INTEGER,
  description      TEXT,
  external_url     TEXT,
  file_name        TEXT,
  file_data        TEXT,
  mime_type        TEXT,
  uploaded_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  uploaded_by_name TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at        TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT ''
);
ALTER TABLE revision_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE revision_materials FORCE ROW LEVEL SECURITY;
CREATE POLICY revision_materials_tenant ON revision_materials
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);

CREATE TABLE quizzes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        TEXT NOT NULL REFERENCES schools(admin_key),
  title            TEXT NOT NULL,
  subject          TEXT,
  grade            INTEGER,
  instructions     TEXT,
  questions        JSONB NOT NULL DEFAULT '[]'::jsonb,
  published        BOOLEAN NOT NULL DEFAULT true,
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at        TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT ''
);
ALTER TABLE quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE quizzes FORCE ROW LEVEL SECURITY;
CREATE POLICY quizzes_tenant ON quizzes
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);

CREATE TABLE quiz_attempts (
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
  synced_at     TIMESTAMPTZ,
  sync_version BIGINT NOT NULL DEFAULT nextval('public.sync_version_seq'),
  sync_device_id TEXT NOT NULL DEFAULT ''
);
ALTER TABLE quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY quiz_attempts_tenant ON quiz_attempts
  USING (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true)
  WITH CHECK (school_id = current_setting('app.current_school_id', true) OR current_setting('app.is_super_admin', true)::boolean = true);

-- Tenant-scoped indexes keep keyset page reads bounded as school data grows.
CREATE INDEX IF NOT EXISTS idx_sync_students_school_version ON public.students (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_teachers_school_version ON public.teachers (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_marks_school_version ON public.marks (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_attendance_school_version ON public.attendance (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_teacher_att_school_version ON public.teacher_attendance (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_payments_school_version ON public.payments (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_guardians_school_version ON public.guardians (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_notices_school_version ON public.staff_notices (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_archived_students_school_version ON public.archived_students (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_revision_materials_school_version ON public.revision_materials (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_quizzes_school_version ON public.quizzes (school_id, sync_version);
CREATE INDEX IF NOT EXISTS idx_sync_quiz_attempts_school_version ON public.quiz_attempts (school_id, sync_version);
