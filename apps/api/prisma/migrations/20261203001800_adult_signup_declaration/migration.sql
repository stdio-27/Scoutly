BEGIN;

ALTER TABLE public.users ADD COLUMN adult_declared_at timestamptz;
GRANT INSERT (adult_declared_at) ON public.users TO scoutly_auth_owner;

CREATE FUNCTION scoutly_auth.complete_sign_in(address text, intent text, declares_adult boolean)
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
  IF intent = 'login' OR declares_adult IS DISTINCT FROM true THEN RETURN; END IF;

  new_id := gen_random_uuid();
  INSERT INTO public.users (id, email, role, college_id, email_verified_at, adult_declared_at)
    VALUES (new_id, address, intent::public."AccountRole", matched_id, statement_timestamp(), statement_timestamp())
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

ALTER FUNCTION scoutly_auth.complete_sign_in(text, text, boolean) OWNER TO scoutly_auth_owner;

REVOKE ALL ON FUNCTION scoutly_auth.complete_sign_in(text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_auth.complete_sign_in(text, text, boolean) TO scoutly_app;

-- Keep the existing entry point for sign-in only. Account creation uses the
-- explicit declaration on the verified challenge.
CREATE OR REPLACE FUNCTION scoutly_auth.complete_sign_in(address text, intent text)
RETURNS TABLE (user_id uuid, account_role public."AccountRole", tenant_id uuid)
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT * FROM scoutly_auth.complete_sign_in(address, intent, false)
$$;

COMMIT;
