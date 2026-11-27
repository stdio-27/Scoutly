BEGIN;

ALTER TABLE public.student_profiles ADD COLUMN match_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.openings ADD COLUMN match_revision bigint NOT NULL DEFAULT 0;

CREATE TABLE public.skill_aliases (
  slug text PRIMARY KEY,
  skill_id uuid NOT NULL REFERENCES public.skills(id) ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO public.skills (name, slug)
VALUES ('JavaScript','javascript'), ('TypeScript','typescript'), ('Kubernetes','kubernetes')
ON CONFLICT (slug) DO NOTHING;
INSERT INTO public.skill_aliases (slug, skill_id)
SELECT alias.slug, s.id FROM (VALUES ('js','javascript'), ('ts','typescript'), ('k8s','kubernetes')) alias(slug, canonical)
JOIN public.skills s ON s.slug = alias.canonical;
ALTER TABLE public.skill_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skill_aliases FORCE ROW LEVEL SECURITY;
GRANT SELECT ON public.skill_aliases TO scoutly_app;

CREATE FUNCTION scoutly_context.is_matching_worker() RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$ SELECT coalesce(current_setting('app.match_worker', true), '') = 'on'
     AND scoutly_context.user_id() IS NULL $$;
REVOKE ALL ON FUNCTION scoutly_context.is_matching_worker() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.is_matching_worker() TO scoutly_app;

CREATE POLICY matching_alias_read ON public.skill_aliases FOR SELECT TO scoutly_app
  USING (scoutly_context.role() IS NOT NULL OR scoutly_context.is_matching_worker());

-- The matching worker uses an internal transaction context with no authenticated user.
CREATE POLICY matching_opening_inputs ON public.openings FOR SELECT TO scoutly_app USING (scoutly_context.is_matching_worker() AND status = 'published');
CREATE POLICY matching_profile_inputs ON public.student_profiles FOR SELECT TO scoutly_app USING (scoutly_context.is_matching_worker());
CREATE POLICY matching_user_inputs ON public.users FOR SELECT TO scoutly_app USING (scoutly_context.is_matching_worker() AND role = 'student');
CREATE POLICY matching_college_inputs ON public.colleges FOR SELECT TO scoutly_app USING (scoutly_context.is_matching_worker() AND status = 'active');
CREATE POLICY matching_project_inputs ON public.projects FOR SELECT TO scoutly_app USING (scoutly_context.is_matching_worker() AND status = 'published');
CREATE POLICY matching_skill_inputs ON public.skills FOR SELECT TO scoutly_app USING (scoutly_context.is_matching_worker());
CREATE POLICY matching_claim_inputs ON public.profile_skills FOR SELECT TO scoutly_app USING (scoutly_context.is_matching_worker());
CREATE POLICY matching_project_skill_inputs ON public.project_skills FOR SELECT TO scoutly_app USING (scoutly_context.is_matching_worker() AND EXISTS (
  SELECT 1 FROM public.projects p WHERE p.id = project_skills.project_id AND p.college_id = project_skills.college_id
));
CREATE POLICY matching_connection_inputs ON public.import_connections FOR SELECT TO scoutly_app USING (scoutly_context.is_matching_worker() AND provider = 'github');

-- Missing eligibility information is visible to the student as a profile-completion state.
-- A known disqualifying value still excludes the opening.
ALTER POLICY eligible_openings ON public.openings USING (
  scoutly_context.role() = 'student' AND scoutly_context.college_id() IS NOT NULL
  AND status = 'published' AND (closes_at IS NULL OR closes_at > CURRENT_TIMESTAMP)
  AND NOT EXISTS (
    SELECT 1 FROM public.student_profiles p
    WHERE p.user_id = scoutly_context.user_id() AND p.college_id = scoutly_context.college_id()
      AND ((cardinality(openings.eligible_graduation_years) > 0 AND p.graduation_year IS NOT NULL
              AND NOT (p.graduation_year = ANY(openings.eligible_graduation_years)))
        OR (cardinality(openings.eligible_departments) > 0 AND nullif(btrim(p.department), '') IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM unnest(openings.eligible_departments) d(name)
              WHERE lower(btrim(d.name)) = lower(btrim(p.department))
        )))
  )
);

CREATE TABLE public.match_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opening_id uuid NOT NULL REFERENCES public.openings(id) ON DELETE CASCADE ON UPDATE CASCADE,
  student_profile_id uuid NOT NULL,
  college_id uuid NOT NULL,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 10000),
  must_coverage integer NOT NULL CHECK (must_coverage BETWEEN 0 AND 10000),
  breakdown jsonb NOT NULL,
  score_version text NOT NULL,
  opening_revision bigint NOT NULL,
  profile_revision bigint NOT NULL,
  CONSTRAINT match_results_student_profile_id_college_id_fkey FOREIGN KEY (student_profile_id, college_id)
    REFERENCES public.student_profiles(id, college_id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (opening_id, student_profile_id)
);
CREATE INDEX match_results_opening_score_idx ON public.match_results (opening_id, score DESC, id);
CREATE INDEX match_results_profile_college_idx ON public.match_results (student_profile_id, college_id);
ALTER TABLE public.match_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_results FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.match_results TO scoutly_app;

CREATE POLICY matching_worker_results ON public.match_results FOR ALL TO scoutly_app
  USING (scoutly_context.is_matching_worker()) WITH CHECK (scoutly_context.is_matching_worker());

CREATE POLICY matching_current_results ON public.match_results FOR SELECT TO scoutly_app USING (
  EXISTS (SELECT 1 FROM public.openings o WHERE o.id = match_results.opening_id AND o.status = 'published'
    AND (o.closes_at IS NULL OR o.closes_at > CURRENT_TIMESTAMP) AND o.match_revision = match_results.opening_revision)
  AND EXISTS (SELECT 1 FROM public.student_profiles p WHERE p.id = match_results.student_profile_id AND p.college_id = match_results.college_id
    AND p.match_revision = match_results.profile_revision AND nullif(btrim(p.department), '') IS NOT NULL AND p.graduation_year IS NOT NULL
    AND (
      (scoutly_context.role() = 'student' AND p.user_id = scoutly_context.user_id() AND p.college_id = scoutly_context.college_id())
      OR (scoutly_context.role() = 'recruiter' AND match_results.must_coverage > 0
          AND EXISTS (SELECT 1 FROM public.discovery_profiles d WHERE d.profile_id = p.id AND d.college_id = p.college_id))
    ))
);

CREATE VIEW public.match_candidates WITH (security_invoker = true) AS
SELECT o.id AS opening_id, p.id AS profile_id, o.match_revision AS opening_revision, p.match_revision AS profile_revision
FROM public.openings o
CROSS JOIN public.student_profiles p
JOIN public.users u ON u.id = p.user_id AND u.status = 'active'
JOIN public.colleges c ON c.id = p.college_id AND c.status = 'active'
WHERE scoutly_context.is_matching_worker() AND o.status = 'published' AND (o.closes_at IS NULL OR o.closes_at > CURRENT_TIMESTAMP)
  AND p.graduation_year IS NOT NULL AND nullif(btrim(p.department), '') IS NOT NULL
  AND (cardinality(o.eligible_graduation_years) = 0 OR p.graduation_year = ANY(o.eligible_graduation_years))
  AND (cardinality(o.eligible_departments) = 0 OR EXISTS (
    SELECT 1 FROM unnest(o.eligible_departments) d(name) WHERE lower(btrim(d.name)) = lower(btrim(p.department))
  ));
GRANT SELECT ON public.match_candidates TO scoutly_app;

CREATE TABLE public.match_worker_version (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  score_version text NOT NULL
);
ALTER TABLE public.match_worker_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_worker_version FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.match_worker_version TO scoutly_app;
CREATE POLICY matching_worker_version ON public.match_worker_version FOR ALL TO scoutly_app
  USING (scoutly_context.is_matching_worker()) WITH CHECK (scoutly_context.is_matching_worker());

-- Revisions are durable invalidations in the same transaction as each source change.
CREATE FUNCTION scoutly_context.advance_match_revision() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.match_revision := OLD.match_revision + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER match_opening_revision BEFORE UPDATE ON public.openings
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.advance_match_revision();
CREATE TRIGGER match_profile_revision BEFORE UPDATE ON public.student_profiles
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.advance_match_revision();

CREATE FUNCTION scoutly_context.invalidate_project_match() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.status = 'published' THEN
    UPDATE public.student_profiles AS p SET match_revision = p.match_revision + 1
    WHERE p.id = OLD.profile_id AND p.college_id = OLD.college_id;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.status = 'published'
     AND (TG_OP = 'INSERT' OR OLD.status <> 'published' OR NEW.profile_id <> OLD.profile_id) THEN
    UPDATE public.student_profiles AS p SET match_revision = p.match_revision + 1
    WHERE p.id = NEW.profile_id AND p.college_id = NEW.college_id;
  END IF;
  RETURN NULL;
END $$;
-- Update the profile revision before the discovery triggers take a profile advisory lock.
CREATE TRIGGER before_discovery_match_project_revision
  AFTER INSERT OR UPDATE OF status, profile_id, title, repo_url, demo_url, github_metadata OR DELETE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.invalidate_project_match();

CREATE FUNCTION scoutly_context.invalidate_link_match() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  link record;
BEGIN
  IF TG_OP = 'DELETE' THEN link := OLD; ELSE link := NEW; END IF;
  IF TG_TABLE_NAME = 'profile_skills' THEN
    UPDATE public.student_profiles AS p SET match_revision = p.match_revision + 1
    WHERE p.id = link.profile_id AND p.college_id = link.college_id;
  ELSIF TG_TABLE_NAME = 'project_skills' THEN
    UPDATE public.student_profiles AS p SET match_revision = p.match_revision + 1
    FROM public.projects AS project WHERE project.id = link.project_id AND project.college_id = link.college_id
      AND project.status = 'published' AND p.id = project.profile_id AND p.college_id = project.college_id;
  ELSE
    UPDATE public.student_profiles AS p SET match_revision = p.match_revision + 1
    WHERE p.user_id = link.user_id AND p.college_id = link.college_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER before_discovery_match_claim_revision AFTER INSERT OR UPDATE OR DELETE ON public.profile_skills
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.invalidate_link_match();
CREATE TRIGGER before_discovery_match_project_skill_revision AFTER INSERT OR UPDATE OR DELETE ON public.project_skills
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.invalidate_link_match();
CREATE TRIGGER match_connection_revision
  AFTER INSERT OR UPDATE OF external_account_id, github_login OR DELETE ON public.import_connections
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.invalidate_link_match();

CREATE FUNCTION scoutly_context.invalidate_suspended_match() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.student_profiles AS p SET match_revision = p.match_revision + 1
  WHERE p.user_id = NEW.id AND p.college_id = NEW.college_id;
  RETURN NULL;
END $$;
CREATE TRIGGER match_student_status_revision AFTER UPDATE OF status ON public.users
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.role = 'student')
  EXECUTE FUNCTION scoutly_context.invalidate_suspended_match();
REVOKE ALL ON FUNCTION scoutly_context.advance_match_revision(),
  scoutly_context.invalidate_project_match(), scoutly_context.invalidate_link_match(),
  scoutly_context.invalidate_suspended_match() FROM PUBLIC;

COMMIT;
