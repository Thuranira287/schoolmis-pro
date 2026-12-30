-- Correct overly broad default privileges for the application role.
-- Portable across environments: discovers the application role from
-- the migration owner's existing public-schema default ACLs.
-- Does not revoke privileges on unrelated existing tables or sequences.

DO $migration$
DECLARE
  app_roles TEXT[];
  app_role TEXT;
  table_owner OID;
  function_owner OID;
  global_privileges TEXT[];
BEGIN
  -- Require the expected reservation objects.
  SELECT c.relowner
    INTO table_owner
  FROM pg_class c
  WHERE c.oid = to_regclass('public.admission_number_reservations')
    AND c.relkind IN ('r', 'p');

  IF table_owner IS NULL THEN
    RAISE EXCEPTION
      'Required table public.admission_number_reservations is missing.';
  END IF;

  SELECT p.proowner
    INTO function_owner
  FROM pg_proc p
  WHERE p.oid =
    to_regprocedure('public.reserve_school_admission_number()');

  IF function_owner IS NULL THEN
    RAISE EXCEPTION
      'Required function public.reserve_school_admission_number() is missing.';
  END IF;

  IF table_owner <> (SELECT oid FROM pg_roles WHERE rolname = current_user)
     OR function_owner <> (SELECT oid FROM pg_roles WHERE rolname = current_user)
  THEN
    RAISE EXCEPTION
      'Migration role must own the reservation table and trigger function.';
  END IF;

  -- Identify the application role by the presence of BOTH table and
  -- function defaults. A read-only backup role may have table-only SELECT
  -- defaults and must not be mistaken for the application role.
  SELECT array_agg(role_name ORDER BY role_name)
    INTO app_roles
  FROM (
    SELECT recipient.rolname AS role_name
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
    JOIN pg_roles recipient ON recipient.oid = acl.grantee
    WHERE d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      AND d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype IN ('r', 'f')
      AND acl.grantee <> 0
      AND acl.grantee <> d.defaclrole
    GROUP BY recipient.rolname
    HAVING bool_or(d.defaclobjtype = 'r')
       AND bool_or(d.defaclobjtype = 'f')
  ) AS configured_application_roles;

  IF COALESCE(array_length(app_roles, 1), 0) <> 1 THEN
    RAISE EXCEPTION
      'Expected exactly one non-owner application role in public table/function default ACLs; found: %.',
      COALESCE(app_roles::TEXT, 'none');
  END IF;

  app_role := app_roles[1];

  -- Global defaults are additive to schema-specific defaults. A schema-level
  -- REVOKE cannot cancel a grant inherited from the global default ACL.
  SELECT array_agg(DISTINCT
           CASE d.defaclobjtype
             WHEN 'r' THEN 'tables:' || acl.privilege_type
             WHEN 'f' THEN 'functions:' || acl.privilege_type
           END
         ORDER BY
           CASE d.defaclobjtype
             WHEN 'r' THEN 'tables:' || acl.privilege_type
             WHEN 'f' THEN 'functions:' || acl.privilege_type
           END)
    INTO global_privileges
  FROM pg_default_acl d
  CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
  WHERE d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
    AND d.defaclnamespace = 0
    AND d.defaclobjtype IN ('r', 'f')
    AND acl.grantee <> 0
    AND acl.grantee <> d.defaclrole;

  IF COALESCE(array_length(global_privileges, 1), 0) > 0 THEN
    RAISE EXCEPTION
      'Unexpected global default table/function privileges exist for non-owner roles: %. Remove global grants and configure only public-schema defaults.',
      global_privileges;
  END IF;

  -- Remove broad defaults for future objects created by this migration role.
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public
     REVOKE ALL PRIVILEGES ON TABLES FROM %I',
    current_user,
    app_role
  );

  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public
     REVOKE ALL PRIVILEGES ON FUNCTIONS FROM %I',
    current_user,
    app_role
  );

  -- The reservation registry is managed exclusively by its SECURITY DEFINER
  -- trigger function, subject to its RLS policy.
  EXECUTE format(
    'REVOKE ALL PRIVILEGES ON TABLE
     public.admission_number_reservations FROM %I',
    app_role
  );

  EXECUTE format(
    'REVOKE ALL PRIVILEGES ON FUNCTION
     public.reserve_school_admission_number() FROM %I, PUBLIC',
    app_role
  );

  RAISE NOTICE
    'Removed reservation registry access and broad table/function defaults for application role %.',
    app_role;
END
$migration$;
