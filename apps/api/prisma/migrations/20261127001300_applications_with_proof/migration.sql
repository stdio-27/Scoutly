BEGIN;

CREATE TYPE public."ApplicationState" AS ENUM ('submitted','shortlisted','invited','declined','withdrawn','expired');
CREATE TYPE public."ApplicationDeclineReason" AS ENUM ('skills_gap','role_filled','not_a_fit','other');
CREATE TYPE public."ApplicationSystemReason" AS ENUM ('deadline','opening_closed','opening_filled');

CREATE TABLE public.applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  college_id uuid NOT NULL,
  opening_id uuid NOT NULL REFERENCES public.openings(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  student_profile_id uuid NOT NULL,
  opening_title text NOT NULL,
  blind_first boolean NOT NULL,
  consent_version text NOT NULL,
  consent_text text NOT NULL,
  consent_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  submitted_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deadline_at timestamptz(6) NOT NULL,
  responded_at timestamptz(6),
  shortlisted_at timestamptz(6),
  deadline_queued_at timestamptz(6),
  notice_at timestamptz(6),
  state public."ApplicationState" NOT NULL DEFAULT 'submitted',
  decline_reason public."ApplicationDeclineReason",
  decline_note text CHECK (char_length(decline_note) <= 300),
  system_reason public."ApplicationSystemReason",
  score_version text NOT NULL,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 10000),
  attached_coverage integer NOT NULL CHECK (attached_coverage BETWEEN 0 AND 10000),
  requirement_summary jsonb NOT NULL,
  evidence_changed boolean NOT NULL DEFAULT false,
  CHECK ((state = 'declined') = (decline_reason IS NOT NULL)),
  CHECK ((state = 'expired') = (system_reason IS NOT NULL) AND (system_reason IS NULL) = (notice_at IS NULL)),
  CONSTRAINT applications_student_profile_id_college_id_fkey FOREIGN KEY (student_profile_id, college_id)
    REFERENCES public.student_profiles(id, college_id) ON UPDATE CASCADE ON DELETE CASCADE,
  UNIQUE (id, college_id),
  UNIQUE (opening_id, student_profile_id)
);
CREATE INDEX applications_student_state_idx ON public.applications (student_profile_id, college_id, state);
CREATE INDEX applications_opening_score_idx ON public.applications (opening_id, score DESC, id);
CREATE INDEX applications_deadline_idx ON public.applications (state, deadline_at, id);
CREATE INDEX applications_unqueued_idx ON public.applications (deadline_queued_at, state, deadline_at);

-- These submission details have a stricter read policy than the application roster.
CREATE TABLE public.application_details (
  application_id uuid PRIMARY KEY,
  college_id uuid NOT NULL,
  note text CHECK (char_length(note) <= 300),
  handle text NOT NULL,
  college_name text NOT NULL,
  match_breakdown jsonb NOT NULL,
  UNIQUE (application_id, college_id),
  CONSTRAINT application_details_application_id_college_id_fkey FOREIGN KEY (application_id, college_id)
    REFERENCES public.applications(id, college_id) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE TABLE public.application_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  college_id uuid NOT NULL,
  project_id uuid NOT NULL,
  requirement_id uuid NOT NULL,
  project_snapshot jsonb NOT NULL,
  project_changed boolean NOT NULL DEFAULT false,
  CONSTRAINT application_proofs_application_id_college_id_fkey FOREIGN KEY (application_id, college_id)
    REFERENCES public.applications(id, college_id) ON UPDATE CASCADE ON DELETE CASCADE,
  UNIQUE (application_id, project_id, requirement_id)
);
-- Project and requirement IDs are submission-time references. Their deletion never deletes proof.
CREATE INDEX application_proofs_project_idx ON public.application_proofs (project_id, college_id);

CREATE FUNCTION scoutly_context.is_application_worker() RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(current_setting('app.application_worker', true), '') = 'on'
    AND scoutly_context.user_id() IS NULL
$$;

ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applications FORCE ROW LEVEL SECURITY;
ALTER TABLE public.application_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_details FORCE ROW LEVEL SECURITY;
ALTER TABLE public.application_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_proofs FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.applications, public.application_details, public.application_proofs TO scoutly_app;
GRANT UPDATE (state, decline_reason, decline_note, responded_at, shortlisted_at, system_reason, notice_at, deadline_queued_at)
  ON public.applications TO scoutly_app;

CREATE POLICY application_student_read ON public.applications FOR SELECT TO scoutly_app USING (
  scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id()
  AND EXISTS (SELECT 1 FROM public.student_profiles p WHERE p.id = applications.student_profile_id
    AND p.college_id = applications.college_id AND p.user_id = scoutly_context.user_id())
);
CREATE POLICY application_student_create ON public.applications FOR INSERT TO scoutly_app WITH CHECK (
  scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND state = 'submitted'
  AND EXISTS (SELECT 1 FROM public.student_profiles p WHERE p.id = applications.student_profile_id
    AND p.college_id = applications.college_id AND p.user_id = scoutly_context.user_id())
  AND EXISTS (SELECT 1 FROM public.openings o WHERE o.id = applications.opening_id AND o.status = 'published'
    AND (o.closes_at IS NULL OR o.closes_at > clock_timestamp()))
);
CREATE POLICY application_student_withdraw ON public.applications FOR UPDATE TO scoutly_app USING (
  scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id()
  AND state IN ('submitted', 'shortlisted', 'invited')
  AND EXISTS (SELECT 1 FROM public.student_profiles p WHERE p.id = applications.student_profile_id
    AND p.college_id = applications.college_id AND p.user_id = scoutly_context.user_id())
) WITH CHECK (
  scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND state = 'withdrawn'
  AND EXISTS (SELECT 1 FROM public.student_profiles p WHERE p.id = applications.student_profile_id
    AND p.college_id = applications.college_id AND p.user_id = scoutly_context.user_id())
);
CREATE POLICY application_recruiter_read ON public.applications FOR SELECT TO scoutly_app USING (
  scoutly_context.role() = 'recruiter'
  AND EXISTS (SELECT 1 FROM public.openings o WHERE o.id = applications.opening_id)
);
CREATE POLICY application_recruiter_update ON public.applications FOR UPDATE TO scoutly_app USING (
  scoutly_context.role() = 'recruiter' AND state IN ('submitted','shortlisted','invited')
  AND EXISTS (SELECT 1 FROM public.openings o WHERE o.id = applications.opening_id)
) WITH CHECK (
  scoutly_context.role() = 'recruiter'
  AND EXISTS (SELECT 1 FROM public.openings o WHERE o.id = applications.opening_id)
);
CREATE POLICY application_worker_read ON public.applications FOR SELECT TO scoutly_app
  USING (scoutly_context.is_application_worker());
CREATE POLICY application_worker_update ON public.applications FOR UPDATE TO scoutly_app
  USING (scoutly_context.is_application_worker() AND state = 'submitted')
  WITH CHECK (scoutly_context.is_application_worker() AND (state = 'submitted'
    OR (state = 'expired' AND system_reason = 'deadline' AND deadline_at <= clock_timestamp())));
CREATE POLICY application_worker_audit ON public.audit_logs FOR INSERT TO scoutly_app
  WITH CHECK (scoutly_context.is_application_worker() AND actor_user_id IS NULL AND college_id IS NOT NULL
    AND resource_type = 'application' AND resource_id IS NOT NULL AND action = 'application_expired');

CREATE FUNCTION scoutly_context.can_read_application_details(app_id uuid, tenant_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.applications a
    WHERE a.id = app_id AND a.college_id = tenant_id AND (
      scoutly_context.role() = 'student' OR (
        scoutly_context.role() = 'recruiter' AND (
          a.shortlisted_at IS NOT NULL OR (
            NOT a.blind_first AND NOT EXISTS (SELECT 1 FROM public.openings o WHERE o.id = a.opening_id AND o.blind_first)
          )
        )
      )
    )
  )
$$;
CREATE POLICY application_details_read ON public.application_details FOR SELECT TO scoutly_app
  USING (scoutly_context.can_read_application_details(application_id, college_id));
CREATE POLICY application_proofs_read ON public.application_proofs FOR SELECT TO scoutly_app
  USING (scoutly_context.can_read_application_details(application_id, college_id));
CREATE POLICY application_details_submit ON public.application_details FOR INSERT TO scoutly_app
  WITH CHECK (scoutly_context.role() = 'student' AND EXISTS (
    SELECT 1 FROM public.applications a WHERE a.id = application_details.application_id AND a.college_id = application_details.college_id AND a.state = 'submitted'
  ));
CREATE POLICY application_proofs_submit ON public.application_proofs FOR INSERT TO scoutly_app
  WITH CHECK (scoutly_context.role() = 'student' AND NOT project_changed AND EXISTS (
    SELECT 1 FROM public.applications a
    JOIN public.projects p ON p.id = application_proofs.project_id AND p.profile_id = a.student_profile_id AND p.college_id = a.college_id
    JOIN public.opening_requirements r ON r.id = application_proofs.requirement_id AND r.opening_id = a.opening_id
    WHERE a.id = application_proofs.application_id AND a.college_id = application_proofs.college_id AND a.state = 'submitted' AND p.status = 'published'
  ));

-- Audit only state changes. The timestamp and reason form the student's durable in-app notice.
CREATE FUNCTION scoutly_context.audit_application_state() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM NEW.state THEN
    INSERT INTO public.audit_logs (actor_user_id, college_id, action, resource_type, resource_id, metadata)
    VALUES (scoutly_context.user_id(), NEW.college_id, 'application_' || NEW.state::text, 'application', NEW.id,
      jsonb_strip_nulls(jsonb_build_object('systemReason', NEW.system_reason, 'fromState',
        CASE WHEN TG_OP = 'UPDATE' THEN OLD.state::text END)));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER application_state_audit AFTER INSERT OR UPDATE OF state ON public.applications
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.audit_application_state();

CREATE FUNCTION scoutly_context.close_opening_applications() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.applications SET
    state = 'expired',
    system_reason = CASE WHEN NEW.status = 'filled' THEN 'opening_filled'::public."ApplicationSystemReason"
      ELSE 'opening_closed'::public."ApplicationSystemReason" END,
    notice_at = clock_timestamp()
  WHERE opening_id = NEW.id AND state IN ('submitted', 'shortlisted', 'invited');
  RETURN NULL;
END $$;
CREATE TRIGGER close_submitted_applications AFTER UPDATE OF status ON public.openings
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('closed', 'filled'))
  EXECUTE FUNCTION scoutly_context.close_opening_applications();

CREATE FUNCTION scoutly_context.lock_opening_status_change() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('opening-apply:' || OLD.id::text, 0));
  RETURN NEW;
END $$;
CREATE TRIGGER serialize_opening_application_status BEFORE UPDATE OF status ON public.openings
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION scoutly_context.lock_opening_status_change();

-- This no-login role can mark stale proof without reading or changing any snapshot content.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'scoutly_application_maintenance') THEN
    CREATE ROLE scoutly_application_maintenance NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE rolname = 'scoutly_application_maintenance'
    AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid))) THEN
    RAISE EXCEPTION 'Invalid application maintenance role';
  END IF;
END $$;
GRANT USAGE, CREATE ON SCHEMA scoutly_context TO scoutly_application_maintenance;
GRANT USAGE ON SCHEMA public TO scoutly_application_maintenance;
GRANT SELECT (id, college_id, evidence_changed), UPDATE (evidence_changed) ON public.applications TO scoutly_application_maintenance;
GRANT SELECT (application_id, college_id, project_id, project_changed), UPDATE (project_changed)
  ON public.application_proofs TO scoutly_application_maintenance;
CREATE POLICY application_maintenance_read ON public.applications FOR SELECT TO scoutly_application_maintenance USING (true);
CREATE POLICY application_maintenance_mark ON public.applications FOR UPDATE TO scoutly_application_maintenance USING (true) WITH CHECK (true);
CREATE POLICY proof_maintenance_read ON public.application_proofs FOR SELECT TO scoutly_application_maintenance USING (true);
CREATE POLICY proof_maintenance_mark ON public.application_proofs FOR UPDATE TO scoutly_application_maintenance USING (true) WITH CHECK (true);

CREATE FUNCTION scoutly_context.mark_application_proof_changed() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD IS NOT DISTINCT FROM NEW THEN RETURN NULL; END IF;
  WITH changed AS (
    UPDATE public.application_proofs SET project_changed = true
    WHERE project_id = OLD.id AND college_id = OLD.college_id AND NOT project_changed
    RETURNING application_id, college_id
  )
  UPDATE public.applications a SET evidence_changed = true
  FROM changed p WHERE a.id = p.application_id AND a.college_id = p.college_id AND NOT a.evidence_changed;
  RETURN NULL;
END $$;
ALTER FUNCTION scoutly_context.mark_application_proof_changed() OWNER TO scoutly_application_maintenance;
REVOKE CREATE ON SCHEMA scoutly_context FROM scoutly_application_maintenance;
CREATE TRIGGER mark_submitted_proof_changed AFTER UPDATE OR DELETE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.mark_application_proof_changed();

REVOKE ALL ON FUNCTION scoutly_context.is_application_worker(), scoutly_context.can_read_application_details(uuid,uuid),
  scoutly_context.audit_application_state(), scoutly_context.close_opening_applications(),
  scoutly_context.lock_opening_status_change(),
  scoutly_context.mark_application_proof_changed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.is_application_worker(), scoutly_context.can_read_application_details(uuid,uuid) TO scoutly_app;

COMMIT;
