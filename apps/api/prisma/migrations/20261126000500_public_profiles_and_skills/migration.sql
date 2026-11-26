BEGIN;
CREATE POLICY student_add_skill ON public.skills FOR INSERT TO scoutly_app
  WITH CHECK (scoutly_context.role() = 'student');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'scoutly_public_profile') THEN
    CREATE ROLE scoutly_public_profile NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r WHERE rolname = 'scoutly_public_profile'
      AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit
        OR rolreplication OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid))
  ) THEN RAISE EXCEPTION 'Invalid public profile function owner'; END IF;
END
$$;

CREATE SCHEMA scoutly_profiles;
REVOKE ALL ON SCHEMA scoutly_profiles FROM PUBLIC;
GRANT USAGE ON SCHEMA scoutly_profiles TO scoutly_app;
GRANT USAGE, CREATE ON SCHEMA scoutly_profiles TO scoutly_public_profile;
GRANT USAGE ON SCHEMA public TO scoutly_public_profile;

GRANT SELECT (id, college_id, handle, headline, bio, department, graduation_year, visibility)
  ON public.student_profiles TO scoutly_public_profile;
GRANT SELECT (id, profile_id, title, description, tech_stack, repo_url, demo_url, status, created_at)
  ON public.projects TO scoutly_public_profile;
GRANT SELECT (profile_id, skill_id) ON public.profile_skills TO scoutly_public_profile;
GRANT SELECT (project_id, skill_id) ON public.project_skills TO scoutly_public_profile;
GRANT SELECT (id, name) ON public.skills TO scoutly_public_profile;
GRANT INSERT (college_id, action, resource_type, resource_id)
  ON public.audit_logs TO scoutly_public_profile;

CREATE POLICY public_by_handle ON public.student_profiles FOR SELECT TO scoutly_public_profile
  USING (visibility = 'public' AND handle = current_setting('scoutly_profiles.handle', true));
CREATE POLICY public_published ON public.projects FOR SELECT TO scoutly_public_profile
  USING (status = 'published' AND EXISTS (SELECT 1 FROM public.student_profiles WHERE id = projects.profile_id));
CREATE POLICY public_profile_links ON public.profile_skills FOR SELECT TO scoutly_public_profile
  USING (EXISTS (SELECT 1 FROM public.student_profiles WHERE id = profile_skills.profile_id));
CREATE POLICY public_project_links ON public.project_skills FOR SELECT TO scoutly_public_profile
  USING (EXISTS (SELECT 1 FROM public.projects WHERE id = project_skills.project_id));
CREATE POLICY public_skill_names ON public.skills FOR SELECT TO scoutly_public_profile USING (true);
CREATE POLICY public_view_audit ON public.audit_logs FOR INSERT TO scoutly_public_profile
  WITH CHECK (actor_user_id IS NULL AND action = 'view' AND resource_type = 'profile'
    AND EXISTS (
      SELECT 1 FROM public.student_profiles p
      WHERE p.id = audit_logs.resource_id AND p.college_id = audit_logs.college_id
    ));

CREATE FUNCTION scoutly_profiles.view_public_profile(profile_handle text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  profile record;
  payload jsonb;
BEGIN
  IF profile_handle IS NULL OR profile_handle !~ '^[a-z0-9][a-z0-9-]{1,59}$' THEN RETURN NULL; END IF;
  PERFORM set_config('scoutly_profiles.handle', profile_handle, true);

  SELECT p.id, p.college_id, p.handle, p.headline, p.bio, p.department, p.graduation_year INTO profile
  FROM public.student_profiles p WHERE p.handle = profile_handle;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT jsonb_build_object(
    'handle', profile.handle, 'headline', profile.headline, 'bio', profile.bio,
    'department', profile.department, 'graduationYear', profile.graduation_year,
    'skills', COALESCE((
      SELECT jsonb_agg(s.name ORDER BY s.name) FROM public.profile_skills ps
      JOIN public.skills s ON s.id = ps.skill_id WHERE ps.profile_id = profile.id
    ), '[]'::jsonb),
    'projects', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'title', p.title, 'description', p.description,
        'techStack', COALESCE(p.tech_stack, ARRAY[]::text[]), 'repoUrl', p.repo_url, 'demoUrl', p.demo_url,
        'skills', COALESCE((
          SELECT jsonb_agg(s.name ORDER BY s.name) FROM public.project_skills ps
          JOIN public.skills s ON s.id = ps.skill_id WHERE ps.project_id = p.id
        ), '[]'::jsonb)
      ) ORDER BY p.created_at DESC, p.id) FROM public.projects p WHERE p.profile_id = profile.id
    ), '[]'::jsonb)
  ) INTO payload;

  INSERT INTO public.audit_logs (college_id, action, resource_type, resource_id)
  VALUES (profile.college_id, 'view', 'profile', profile.id);
  RETURN payload;
END
$$;

ALTER FUNCTION scoutly_profiles.view_public_profile(text) OWNER TO scoutly_public_profile;
REVOKE CREATE ON SCHEMA scoutly_profiles FROM scoutly_public_profile;
REVOKE ALL ON FUNCTION scoutly_profiles.view_public_profile(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_profiles.view_public_profile(text) TO scoutly_app;

COMMIT;
