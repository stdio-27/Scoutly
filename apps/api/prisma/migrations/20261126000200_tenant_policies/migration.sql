BEGIN;

-- Keep deployment and runtime credentials separate. Provision the login password separately.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'scoutly_app') THEN
    CREATE ROLE scoutly_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r
    WHERE r.rolname = 'scoutly_app'
      AND (NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole
           OR r.rolcreatedb OR r.rolreplication OR r.rolinherit
           OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid))
  ) THEN
    RAISE EXCEPTION 'scoutly_app must be an unprivileged login role without memberships';
  END IF;
END
$$;

CREATE SCHEMA scoutly_context;
REVOKE ALL ON SCHEMA scoutly_context FROM PUBLIC;
GRANT USAGE ON SCHEMA scoutly_context, public TO scoutly_app;

-- Transaction-local settings can read back as empty strings once a transaction ends.
CREATE FUNCTION scoutly_context.user_id() RETURNS uuid
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE FUNCTION scoutly_context.role() RETURNS text
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$
    SELECT CASE WHEN scoutly_context.user_id() IS NOT NULL
      AND current_setting('app.role', true) IN ('student', 'recruiter', 'college_admin', 'platform_admin')
      THEN current_setting('app.role', true)
    END
  $$;

CREATE FUNCTION scoutly_context.college_id() RETURNS uuid
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('app.college_id', true), '')::uuid $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA scoutly_context FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA scoutly_context TO scoutly_app;

ALTER TABLE public.users ADD CONSTRAINT users_role_college_check
  CHECK ((role IN ('student', 'college_admin')) = (college_id IS NOT NULL));

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'colleges', 'users', 'organizations', 'recruiters', 'student_profiles', 'skills',
    'profile_skills', 'projects', 'project_skills', 'import_connections', 'audit_logs', 'consent_records'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO scoutly_app', table_name);
  END LOOP;
END
$$;

REVOKE UPDATE, DELETE ON TABLE public.audit_logs, public.consent_records FROM scoutly_app;

CREATE POLICY read ON public.colleges FOR SELECT TO scoutly_app
  USING (scoutly_context.role() IN ('student', 'college_admin') AND id = scoutly_context.college_id());

CREATE POLICY manage ON public.colleges FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin')
  WITH CHECK (scoutly_context.role() = 'platform_admin');

CREATE POLICY read ON public.users FOR SELECT TO scoutly_app
  USING ((scoutly_context.role() = 'college_admin' AND college_id = scoutly_context.college_id()) OR (scoutly_context.role() IS NOT NULL AND id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id()));

CREATE POLICY manage ON public.users FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin')
  WITH CHECK (scoutly_context.role() = 'platform_admin');

CREATE POLICY read ON public.organizations FOR SELECT TO scoutly_app
  USING (scoutly_context.role() = 'recruiter' AND EXISTS (
    SELECT 1 FROM public.recruiters r
    WHERE r.organization_id = organizations.id AND r.user_id = scoutly_context.user_id()
  ));

CREATE POLICY manage ON public.organizations FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin')
  WITH CHECK (scoutly_context.role() = 'platform_admin');

CREATE POLICY read ON public.recruiters FOR SELECT TO scoutly_app
  USING (scoutly_context.role() = 'recruiter' AND user_id = scoutly_context.user_id());

CREATE POLICY manage ON public.recruiters FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin')
  WITH CHECK (scoutly_context.role() = 'platform_admin');

CREATE POLICY read ON public.student_profiles FOR SELECT TO scoutly_app
  USING ((scoutly_context.role() = 'college_admin' AND college_id = scoutly_context.college_id())
    OR (scoutly_context.role() = 'recruiter' AND visibility IN ('public', 'recruiters_only') AND EXISTS (
      SELECT 1 FROM public.recruiters r
      WHERE r.user_id = scoutly_context.user_id() AND r.approval_status = 'approved'
    )));

CREATE POLICY manage ON public.student_profiles FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id()))
  WITH CHECK (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id()));

CREATE POLICY read ON public.skills FOR SELECT TO scoutly_app
  USING (scoutly_context.role() IS NOT NULL);

CREATE POLICY manage ON public.skills FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin')
  WITH CHECK (scoutly_context.role() = 'platform_admin');

CREATE POLICY read ON public.profile_skills FOR SELECT TO scoutly_app
  USING (EXISTS (
    SELECT 1 FROM public.student_profiles p
    WHERE p.id = profile_skills.profile_id AND p.college_id = profile_skills.college_id
  ));

CREATE POLICY manage ON public.profile_skills FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND EXISTS (
    SELECT 1 FROM public.student_profiles p
    WHERE p.id = profile_skills.profile_id AND p.college_id = profile_skills.college_id AND p.user_id = scoutly_context.user_id()
  )))
  WITH CHECK (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND EXISTS (
    SELECT 1 FROM public.student_profiles p
    WHERE p.id = profile_skills.profile_id AND p.college_id = profile_skills.college_id AND p.user_id = scoutly_context.user_id()
  )));

CREATE POLICY read ON public.projects FOR SELECT TO scoutly_app
  USING ((scoutly_context.role() IN ('student', 'college_admin') OR (scoutly_context.role() = 'recruiter' AND status = 'published'))
    AND EXISTS (
    SELECT 1 FROM public.student_profiles p
    WHERE p.id = projects.profile_id AND p.college_id = projects.college_id
  ));

CREATE POLICY manage ON public.projects FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND EXISTS (
    SELECT 1 FROM public.student_profiles p
    WHERE p.id = projects.profile_id AND p.college_id = projects.college_id AND p.user_id = scoutly_context.user_id()
  )))
  WITH CHECK (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND EXISTS (
    SELECT 1 FROM public.student_profiles p
    WHERE p.id = projects.profile_id AND p.college_id = projects.college_id AND p.user_id = scoutly_context.user_id()
  )));

CREATE POLICY read ON public.project_skills FOR SELECT TO scoutly_app
  USING (EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = project_skills.project_id AND p.college_id = project_skills.college_id
  ));

CREATE POLICY manage ON public.project_skills FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND EXISTS (
    SELECT 1 FROM public.projects p JOIN public.student_profiles sp ON sp.id = p.profile_id AND sp.college_id = p.college_id
    WHERE p.id = project_skills.project_id AND p.college_id = project_skills.college_id AND sp.user_id = scoutly_context.user_id()
  )))
  WITH CHECK (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND EXISTS (
    SELECT 1 FROM public.projects p JOIN public.student_profiles sp ON sp.id = p.profile_id AND sp.college_id = p.college_id
    WHERE p.id = project_skills.project_id AND p.college_id = project_skills.college_id AND sp.user_id = scoutly_context.user_id()
  )));

CREATE POLICY manage ON public.import_connections FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id()))
  WITH CHECK (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'student' AND user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id()));

CREATE POLICY read ON public.audit_logs FOR SELECT TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'college_admin' AND college_id = scoutly_context.college_id()));

CREATE POLICY append ON public.audit_logs FOR INSERT TO scoutly_app
  WITH CHECK (scoutly_context.role() IS NOT NULL AND actor_user_id = scoutly_context.user_id()
    AND (scoutly_context.role() IN ('platform_admin', 'recruiter') OR college_id = scoutly_context.college_id()));

CREATE POLICY read ON public.consent_records FOR SELECT TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin' OR (scoutly_context.role() = 'college_admin' AND college_id = scoutly_context.college_id()) OR (scoutly_context.role() IS NOT NULL AND user_id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id()));

CREATE POLICY append ON public.consent_records FOR INSERT TO scoutly_app
  WITH CHECK (scoutly_context.role() IS NOT NULL AND user_id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id());

COMMIT;
