BEGIN;
ALTER TABLE public.colleges ADD COLUMN recruiter_discovery_opt_in boolean NOT NULL DEFAULT false;

CREATE POLICY discovery_directory ON public.colleges FOR SELECT TO scoutly_app
USING (status = 'active' AND scoutly_context.role() = 'recruiter' AND EXISTS (
  SELECT 1 FROM public.recruiters r WHERE r.user_id = scoutly_context.user_id() AND r.approval_status = 'approved'
));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'scoutly_discovery_index') THEN
    CREATE ROLE scoutly_discovery_index NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE rolname = 'scoutly_discovery_index'
      AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid)))
    THEN RAISE EXCEPTION 'Invalid discovery index owner'; END IF;
END
$$;

-- This read model is maintained entirely by database triggers. Prisma does not write it.
CREATE TABLE public.discovery_profiles (
  profile_id uuid PRIMARY KEY REFERENCES public.student_profiles (id) ON DELETE CASCADE,
  college_id uuid NOT NULL,
  handle text NOT NULL,
  headline text NOT NULL,
  bio text NOT NULL,
  department text,
  graduation_year integer,
  visibility public."ProfileVisibility" NOT NULL,
  skill_slugs text[] NOT NULL,
  skill_names text[] NOT NULL,
  project_count integer NOT NULL,
  top_projects jsonb NOT NULL,
  search_text text NOT NULL,
  document tsvector GENERATED ALWAYS AS (to_tsvector('english'::regconfig, search_text)) STORED
);
CREATE INDEX discovery_document_gin ON public.discovery_profiles USING gin (document);
CREATE INDEX discovery_trigram_gin ON public.discovery_profiles USING gin (search_text gin_trgm_ops);
CREATE INDEX discovery_skills_gin ON public.discovery_profiles USING gin (skill_slugs);
CREATE INDEX discovery_college_filter ON public.discovery_profiles (college_id, graduation_year, lower(department));

ALTER TABLE public.discovery_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_profiles FORCE ROW LEVEL SECURITY;
GRANT SELECT ON public.discovery_profiles TO scoutly_app;
CREATE POLICY discovery_recruiter_read ON public.discovery_profiles FOR SELECT TO scoutly_app
USING (scoutly_context.role() = 'recruiter' AND visibility IN ('public', 'recruiters_only')
  AND EXISTS (SELECT 1 FROM public.recruiters r WHERE r.user_id = scoutly_context.user_id() AND r.approval_status = 'approved')
  AND EXISTS (SELECT 1 FROM public.colleges c WHERE c.id = discovery_profiles.college_id AND c.status = 'active'
    AND (coalesce(current_setting('scoutly.discovery_scope', true), '') = 'all' OR c.recruiter_discovery_opt_in))
);

CREATE SCHEMA scoutly_discovery;
REVOKE ALL ON SCHEMA scoutly_discovery FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO scoutly_discovery_index;
GRANT USAGE, CREATE ON SCHEMA scoutly_discovery TO scoutly_discovery_index;
GRANT SELECT, INSERT, UPDATE ON public.discovery_profiles TO scoutly_discovery_index;
CREATE POLICY maintain_index ON public.discovery_profiles FOR ALL TO scoutly_discovery_index USING (true) WITH CHECK (true);

GRANT SELECT (id, college_id, handle, headline, bio, department, graduation_year, visibility) ON public.student_profiles TO scoutly_discovery_index;
GRANT SELECT (id, profile_id, title, description, status, updated_at) ON public.projects TO scoutly_discovery_index;
GRANT SELECT (profile_id, skill_id) ON public.profile_skills TO scoutly_discovery_index;
GRANT SELECT (project_id, skill_id) ON public.project_skills TO scoutly_discovery_index;
GRANT SELECT (id, name, slug) ON public.skills TO scoutly_discovery_index;
CREATE POLICY index_profiles ON public.student_profiles FOR SELECT TO scoutly_discovery_index USING (true);
CREATE POLICY index_projects ON public.projects FOR SELECT TO scoutly_discovery_index USING (status = 'published');
CREATE POLICY index_profile_skills ON public.profile_skills FOR SELECT TO scoutly_discovery_index USING (true);
CREATE POLICY index_project_skills ON public.project_skills FOR SELECT TO scoutly_discovery_index USING (true);
CREATE POLICY index_skills ON public.skills FOR SELECT TO scoutly_discovery_index USING (true);

CREATE FUNCTION scoutly_discovery.refresh_profile(pid uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF pid IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(pid::text, 9347));
  INSERT INTO public.discovery_profiles
    (profile_id, college_id, handle, headline, bio, department, graduation_year, visibility,
     skill_slugs, skill_names, project_count, top_projects, search_text)
  SELECT p.id, p.college_id, p.handle, p.headline, p.bio, p.department, p.graduation_year, p.visibility,
    skill_data.slugs, skill_data.names, project_data.count, top_data.items,
    lower(concat_ws(' ', p.headline, p.bio, project_data.terms, array_to_string(skill_data.names, ' ')))
  FROM public.student_profiles p
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS count, string_agg(concat_ws(' ', x.title, x.description), ' ') AS terms
    FROM public.projects x WHERE x.profile_id = p.id AND x.status = 'published'
  ) project_data
  CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'description', left(x.description, 240))
      ORDER BY x.updated_at DESC, x.id), '[]'::jsonb) AS items
    FROM (SELECT id, title, description, updated_at FROM public.projects
      WHERE profile_id = p.id AND status = 'published' ORDER BY updated_at DESC, id LIMIT 3) x
  ) top_data
  CROSS JOIN LATERAL (
    SELECT coalesce(array_agg(s.slug ORDER BY s.slug), ARRAY[]::text[]) AS slugs,
      coalesce(array_agg(s.name ORDER BY s.name), ARRAY[]::text[]) AS names
    FROM public.skills s JOIN (
      SELECT ps.skill_id FROM public.profile_skills ps WHERE ps.profile_id = p.id
      UNION
      SELECT ps.skill_id FROM public.project_skills ps JOIN public.projects x ON x.id = ps.project_id
      WHERE x.profile_id = p.id AND x.status = 'published'
    ) links ON links.skill_id = s.id
  ) skill_data
  WHERE p.id = pid
  ON CONFLICT (profile_id) DO UPDATE SET
    college_id = excluded.college_id, handle = excluded.handle, headline = excluded.headline,
    bio = excluded.bio, department = excluded.department, graduation_year = excluded.graduation_year,
    visibility = excluded.visibility, skill_slugs = excluded.skill_slugs, skill_names = excluded.skill_names,
    project_count = excluded.project_count, top_projects = excluded.top_projects, search_text = excluded.search_text;
END
$$;

CREATE FUNCTION scoutly_discovery.sync_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  prior uuid;
  current_profile uuid;
BEGIN
  IF TG_TABLE_NAME = 'student_profiles' THEN
    current_profile := NEW.id;
  ELSIF TG_TABLE_NAME IN ('projects', 'profile_skills') THEN
    IF TG_OP <> 'INSERT' THEN prior := OLD.profile_id; END IF;
    IF TG_OP <> 'DELETE' THEN current_profile := NEW.profile_id; END IF;
  ELSIF TG_TABLE_NAME = 'project_skills' THEN
    IF TG_OP <> 'INSERT' THEN
      SELECT profile_id INTO prior FROM public.projects WHERE id = OLD.project_id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      SELECT profile_id INTO current_profile FROM public.projects WHERE id = NEW.project_id;
    END IF;
  END IF;
  IF prior IS DISTINCT FROM current_profile THEN PERFORM scoutly_discovery.refresh_profile(prior); END IF;
  PERFORM scoutly_discovery.refresh_profile(current_profile);
  RETURN NULL;
END
$$;

CREATE FUNCTION scoutly_discovery.sync_skill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE pid uuid;
BEGIN
  FOR pid IN
    SELECT profile_id FROM public.profile_skills WHERE skill_id = NEW.id
    UNION SELECT p.profile_id FROM public.projects p JOIN public.project_skills ps ON ps.project_id = p.id
    WHERE ps.skill_id = NEW.id AND p.status = 'published'
    ORDER BY 1
  LOOP
    PERFORM scoutly_discovery.refresh_profile(pid);
  END LOOP;
  RETURN NULL;
END
$$;

ALTER FUNCTION scoutly_discovery.sync_profile() OWNER TO scoutly_discovery_index;
ALTER FUNCTION scoutly_discovery.sync_skill() OWNER TO scoutly_discovery_index;
ALTER FUNCTION scoutly_discovery.refresh_profile(uuid) OWNER TO scoutly_discovery_index;
REVOKE CREATE ON SCHEMA scoutly_discovery FROM scoutly_discovery_index;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA scoutly_discovery FROM PUBLIC;

CREATE TRIGGER discovery_profile AFTER INSERT OR UPDATE OF college_id, handle, headline, bio, department, graduation_year, visibility
ON public.student_profiles FOR EACH ROW EXECUTE FUNCTION scoutly_discovery.sync_profile();
CREATE TRIGGER discovery_projects AFTER INSERT OR UPDATE OF profile_id, title, description, status, updated_at OR DELETE
ON public.projects FOR EACH ROW EXECUTE FUNCTION scoutly_discovery.sync_profile();
CREATE TRIGGER discovery_profile_skills AFTER INSERT OR UPDATE OR DELETE
ON public.profile_skills FOR EACH ROW EXECUTE FUNCTION scoutly_discovery.sync_profile();
CREATE TRIGGER discovery_project_skills AFTER INSERT OR UPDATE OR DELETE
ON public.project_skills FOR EACH ROW EXECUTE FUNCTION scoutly_discovery.sync_profile();
CREATE TRIGGER discovery_skill_names AFTER UPDATE OF name, slug ON public.skills
FOR EACH ROW EXECUTE FUNCTION scoutly_discovery.sync_skill();

-- Populate the index for profiles created before this migration.
UPDATE public.student_profiles SET visibility = visibility;
COMMIT;
