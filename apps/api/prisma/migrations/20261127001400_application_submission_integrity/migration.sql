BEGIN;

ALTER POLICY application_student_create ON public.applications WITH CHECK (
  scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND state = 'submitted'
  AND responded_at IS NULL AND shortlisted_at IS NULL AND decline_note IS NULL
  AND deadline_queued_at IS NULL AND NOT evidence_changed
  AND EXISTS (SELECT 1 FROM public.student_profiles p WHERE p.id = applications.student_profile_id
    AND p.college_id = applications.college_id AND p.user_id = scoutly_context.user_id())
  AND EXISTS (SELECT 1 FROM public.openings o WHERE o.id = applications.opening_id AND o.status = 'published'
    AND (o.closes_at IS NULL OR o.closes_at > clock_timestamp()))
);

-- Write attached evidence and private details only in the transaction that creates the application.
ALTER POLICY application_details_submit ON public.application_details WITH CHECK (
  scoutly_context.role() = 'student' AND EXISTS (
    SELECT 1 FROM public.applications a
    WHERE a.id = application_details.application_id AND a.college_id = application_details.college_id
      AND a.state = 'submitted' AND a.xmin = pg_current_xact_id()::xid
  )
);
ALTER POLICY application_proofs_submit ON public.application_proofs WITH CHECK (
  scoutly_context.role() = 'student' AND NOT project_changed AND EXISTS (
    SELECT 1 FROM public.applications a
    JOIN public.projects p ON p.id = application_proofs.project_id AND p.profile_id = a.student_profile_id AND p.college_id = a.college_id
    JOIN public.opening_requirements r ON r.id = application_proofs.requirement_id AND r.opening_id = a.opening_id
    WHERE a.id = application_proofs.application_id AND a.college_id = application_proofs.college_id
      AND a.state = 'submitted' AND a.xmin = pg_current_xact_id()::xid AND p.status = 'published'
  )
);

CREATE FUNCTION scoutly_context.guard_application_response() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.shortlisted_at IS DISTINCT FROM OLD.shortlisted_at
    AND NOT (coalesce(scoutly_context.role(), '') = 'recruiter'
      AND OLD.state = 'submitted' AND NEW.state = 'shortlisted' AND NEW.shortlisted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Only shortlisting can reveal a blind application' USING ERRCODE = '42501';
  END IF;
  IF NEW.responded_at IS DISTINCT FROM OLD.responded_at
    AND NOT (coalesce(scoutly_context.role(), '') = 'recruiter' AND OLD.state = 'submitted'
      AND NEW.state IN ('shortlisted','invited','declined') AND NEW.responded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Only the first recruiter response can set the response time' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'shortlisted' AND NEW.shortlisted_at IS NULL THEN
    RAISE EXCEPTION 'Shortlisting requires a timestamp' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER application_response_integrity BEFORE UPDATE OF state, shortlisted_at, responded_at ON public.applications
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.guard_application_response();
REVOKE ALL ON FUNCTION scoutly_context.guard_application_response() FROM PUBLIC;

COMMIT;
