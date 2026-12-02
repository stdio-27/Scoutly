BEGIN;

-- Keep hidden application rows available to the opening-closing workflow.
-- Evidence and interactive review require an active applicant account.
CREATE FUNCTION scoutly_context.recruiter_can_read_applicant(application_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT scoutly_context.role() = 'recruiter' AND EXISTS (
    SELECT FROM public.applications a
    JOIN public.openings o ON o.id = a.opening_id
    JOIN public.recruiters r ON r.id = o.recruiter_id
    JOIN public.student_profiles p ON p.id = a.student_profile_id AND p.college_id = a.college_id
    JOIN public.users u ON u.id = p.user_id AND u.college_id = p.college_id
    WHERE a.id = application_id AND r.user_id = scoutly_context.user_id()
      AND u.status = 'active'
      AND scoutly_context.active_contact_recruiter(r.user_id, o.organization_id)
  )
$$;
GRANT CREATE ON SCHEMA scoutly_context TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.recruiter_can_read_applicant(uuid) OWNER TO scoutly_contact_projection;
REVOKE CREATE ON SCHEMA scoutly_context FROM scoutly_contact_projection;
REVOKE ALL ON FUNCTION scoutly_context.recruiter_can_read_applicant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.recruiter_can_read_applicant(uuid) TO scoutly_app;

CREATE OR REPLACE FUNCTION scoutly_context.can_read_application_details(app_id uuid, tenant_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.applications a WHERE a.id = app_id AND a.college_id = tenant_id AND (
      scoutly_context.role() = 'student' OR (
        scoutly_context.recruiter_can_read_applicant(a.id) AND (
          a.shortlisted_at IS NOT NULL OR (
            NOT a.blind_first AND NOT EXISTS (
              SELECT FROM public.openings o WHERE o.id = a.opening_id AND o.blind_first
            )
          )
        )
      )
    )
  )
$$;

-- Purging an account cascades through its profile and all matching rows.
-- There is no surviving profile to invalidate when its skill links disappear.
CREATE OR REPLACE FUNCTION scoutly_context.invalidate_link_match() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  link record;
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'scoutly_account_privacy' THEN RETURN NULL; END IF;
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

-- Keep the moderation outcome and its audit, while removing the deleted
-- profile handle and any identifying text attached to the report.
CREATE INDEX safety_reports_profile_target_idx ON public.safety_reports (target_ref)
  WHERE target_type = 'profile';
GRANT SELECT (target_type,target_ref), UPDATE (target_ref,notes) ON public.safety_reports TO scoutly_safety_projection;
GRANT EXECUTE ON FUNCTION scoutly_context.is_account_privacy_worker() TO scoutly_safety_projection;
CREATE POLICY purge_profile_report_read ON public.safety_reports FOR SELECT TO scoutly_safety_projection
  USING (scoutly_context.is_account_privacy_worker() AND target_type = 'profile');
CREATE POLICY purge_profile_report_update ON public.safety_reports FOR UPDATE TO scoutly_safety_projection
  USING (scoutly_context.is_account_privacy_worker() AND target_type = 'profile')
  WITH CHECK (scoutly_context.is_account_privacy_worker() AND target_type = 'profile'
    AND target_ref ~ '^[a-f0-9-]{36}$');
CREATE FUNCTION scoutly_context.redact_deleted_profile_reports() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.safety_reports SET target_ref = OLD.id::text, notes = ''
    WHERE target_type = 'profile' AND target_ref = OLD.handle;
  RETURN OLD;
END
$$;
GRANT CREATE ON SCHEMA scoutly_context TO scoutly_safety_projection;
ALTER FUNCTION scoutly_context.redact_deleted_profile_reports() OWNER TO scoutly_safety_projection;
REVOKE CREATE ON SCHEMA scoutly_context FROM scoutly_safety_projection;
REVOKE ALL ON FUNCTION scoutly_context.redact_deleted_profile_reports() FROM PUBLIC;
CREATE TRIGGER safety_reports_redact_deleted_profile BEFORE DELETE ON public.student_profiles
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.redact_deleted_profile_reports();

COMMIT;
