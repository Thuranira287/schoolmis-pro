CREATE TABLE IF NOT EXISTS public.student_activation_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id TEXT NOT NULL REFERENCES public.schools(admin_key) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  code_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  issued_by_user_id UUID NOT NULL REFERENCES public.users(id),
  consumed_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT student_activation_code_expiry CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS idx_student_activation_codes_student
  ON public.student_activation_codes (school_id, student_id, expires_at)
  WHERE consumed_at IS NULL;
ALTER TABLE public.student_activation_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_activation_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY student_activation_codes_tenant_isolation
  ON public.student_activation_codes
  USING (
    school_id = current_setting('app.current_school_id', true)
    OR current_setting('app.is_super_admin', true)::boolean = true
  )
  WITH CHECK (
    school_id = current_setting('app.current_school_id', true)
    OR current_setting('app.is_super_admin', true)::boolean = true
  );
