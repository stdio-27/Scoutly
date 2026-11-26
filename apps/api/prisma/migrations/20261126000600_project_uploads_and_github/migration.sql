BEGIN;
ALTER TABLE public.import_connections ADD COLUMN github_login text;
ALTER TABLE public.projects
  ADD COLUMN github_repo_id text,
  ADD COLUMN github_owner text,
  ADD COLUMN github_metadata jsonb;
CREATE UNIQUE INDEX projects_profile_id_github_repo_id_key
  ON public.projects (profile_id, github_repo_id);

CREATE TABLE public.project_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  user_id uuid NOT NULL,
  college_id uuid NOT NULL,
  mime_type text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
  expires_at timestamptz(6) NOT NULL,
  object_key text,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT project_uploads_project_id_college_id_fkey FOREIGN KEY (project_id, college_id)
    REFERENCES public.projects (id, college_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT project_uploads_user_id_college_id_fkey FOREIGN KEY (user_id, college_id)
    REFERENCES public.users (id, college_id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX project_uploads_user_id_college_id_idx ON public.project_uploads (user_id, college_id);
CREATE INDEX project_uploads_project_id_college_id_idx ON public.project_uploads (project_id, college_id);
ALTER TABLE public.project_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_uploads FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.project_uploads TO scoutly_app;
CREATE POLICY own_project_uploads ON public.project_uploads FOR ALL TO scoutly_app
  USING (scoutly_context.role() = 'student' AND user_id = scoutly_context.user_id()
    AND college_id = scoutly_context.college_id()
    AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_uploads.project_id))
  WITH CHECK (scoutly_context.role() = 'student' AND user_id = scoutly_context.user_id()
    AND college_id = scoutly_context.college_id()
    AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_uploads.project_id));
GRANT SELECT (media) ON public.projects TO scoutly_public_profile;

CREATE OR REPLACE FUNCTION scoutly_profiles.view_public_profile(profile_handle text) RETURNS jsonb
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
        'id', p.id, 'media', p.media, 'title', p.title, 'description', p.description,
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

COMMIT;
