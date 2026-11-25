BEGIN;

INSERT INTO public.colleges (name, slug, email_domains)
VALUES ('National Institute of Technology Silchar', 'nit-silchar', ARRAY['nits.ac.in'])
ON CONFLICT (slug) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'scoutly_auth_owner') THEN
    CREATE ROLE scoutly_auth_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles AS r
    WHERE r.rolname = 'scoutly_auth_owner'
      AND (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreatedb
           OR r.rolcreaterole OR r.rolinherit OR r.rolreplication OR EXISTS (
             SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid
           ))
  ) THEN RAISE EXCEPTION 'Invalid sign-in function owner'; END IF;
END
$$;

CREATE SCHEMA scoutly_auth;
REVOKE ALL ON SCHEMA scoutly_auth FROM PUBLIC;
GRANT USAGE ON SCHEMA scoutly_auth TO scoutly_app;
GRANT USAGE, CREATE ON SCHEMA scoutly_auth TO scoutly_auth_owner;
GRANT USAGE ON SCHEMA public TO scoutly_auth_owner;

GRANT SELECT (id, email_domains, status) ON public.colleges TO scoutly_auth_owner;
GRANT SELECT (id, email, role, college_id, status, email_verified_at),
  INSERT (id, email, role, college_id, email_verified_at),
  UPDATE (email_verified_at, updated_at) ON public.users TO scoutly_auth_owner;
GRANT INSERT (id, name) ON public.organizations TO scoutly_auth_owner;
GRANT INSERT (user_id, organization_id, approval_status) ON public.recruiters TO scoutly_auth_owner;

CREATE POLICY sign_in_colleges ON public.colleges FOR SELECT TO scoutly_auth_owner
  USING (status = 'active');
CREATE POLICY sign_in_users ON public.users FOR SELECT TO scoutly_auth_owner
  USING (email = current_setting('scoutly_auth.email', true) AND status = 'active');
CREATE POLICY sign_in_verify_email ON public.users FOR UPDATE TO scoutly_auth_owner
  USING (email = current_setting('scoutly_auth.email', true) AND status = 'active')
  WITH CHECK (email = current_setting('scoutly_auth.email', true) AND status = 'active');
CREATE POLICY sign_in_create_user ON public.users FOR INSERT TO scoutly_auth_owner
  WITH CHECK (email = current_setting('scoutly_auth.email', true) AND role IN ('student', 'recruiter'));
CREATE POLICY sign_in_create_org ON public.organizations FOR INSERT TO scoutly_auth_owner
  WITH CHECK (id::text = current_setting('scoutly_auth.organization_id', true));
CREATE POLICY sign_in_create_recruiter ON public.recruiters FOR INSERT TO scoutly_auth_owner
  WITH CHECK (user_id::text = current_setting('scoutly_auth.new_user_id', true)
    AND organization_id::text = current_setting('scoutly_auth.organization_id', true)
    AND approval_status = 'pending');

CREATE FUNCTION scoutly_auth.complete_sign_in(address text, intent text)
RETURNS TABLE (user_id uuid, account_role public."AccountRole", tenant_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  domain_name text;
  matched_id uuid;
  account record;
  new_id uuid;
  org_id uuid;
BEGIN
  IF address IS NULL OR length(address) > 254 OR address <> lower(address)
    OR address !~ '^[^@[:space:]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'
    OR intent IS NULL OR intent NOT IN ('login', 'student', 'recruiter') THEN
    RETURN;
  END IF;

  domain_name := split_part(address, '@', 2);
  PERFORM pg_advisory_xact_lock(hashtextextended(address, 6391));
  PERFORM set_config('scoutly_auth.email', address, true);

  IF intent = 'student' THEN
    SELECT c.id INTO matched_id
    FROM public.colleges c CROSS JOIN LATERAL unnest(c.email_domains) AS d(domain)
    WHERE c.status = 'active'
      AND (domain_name = lower(d.domain)
        OR right(domain_name, length(d.domain) + 1) = '.' || lower(d.domain))
    ORDER BY length(d.domain) DESC, c.id
    LIMIT 1;
    IF matched_id IS NULL THEN RETURN; END IF;
  END IF;

  SELECT u.id, u.role, u.college_id, u.email_verified_at INTO account
    FROM public.users u WHERE u.email = address AND u.status = 'active';
  IF FOUND THEN
    IF intent <> 'login' AND account.role::text <> intent THEN RETURN; END IF;
    IF intent = 'student' AND account.college_id IS DISTINCT FROM matched_id THEN RETURN; END IF;
    IF account.email_verified_at IS NULL THEN
      UPDATE public.users u SET email_verified_at = statement_timestamp(), updated_at = statement_timestamp()
        WHERE u.id = account.id;
    END IF;
    RETURN QUERY SELECT account.id, account.role, account.college_id;
    RETURN;
  END IF;
  IF intent = 'login' THEN RETURN; END IF;

  new_id := gen_random_uuid();
  INSERT INTO public.users (id, email, role, college_id, email_verified_at)
    VALUES (new_id, address, intent::public."AccountRole", matched_id, statement_timestamp())
    ON CONFLICT (email) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  IF intent = 'recruiter' THEN
    org_id := gen_random_uuid();
    PERFORM set_config('scoutly_auth.organization_id', org_id::text, true);
    PERFORM set_config('scoutly_auth.new_user_id', new_id::text, true);
    INSERT INTO public.organizations (id, name) VALUES (org_id, domain_name);
    INSERT INTO public.recruiters (user_id, organization_id, approval_status)
      VALUES (new_id, org_id, 'pending');
  END IF;
  RETURN QUERY SELECT new_id, intent::public."AccountRole", matched_id;
END
$$;

ALTER FUNCTION scoutly_auth.complete_sign_in(text, text) OWNER TO scoutly_auth_owner;
REVOKE CREATE ON SCHEMA scoutly_auth FROM scoutly_auth_owner;
REVOKE ALL ON FUNCTION scoutly_auth.complete_sign_in(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_auth.complete_sign_in(text, text) TO scoutly_app;

COMMIT;
