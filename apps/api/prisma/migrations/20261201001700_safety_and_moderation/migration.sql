BEGIN;

CREATE TABLE public.recruiter_blocks (
  student_user_id uuid NOT NULL,
  college_id uuid NOT NULL,
  recruiter_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (student_user_id, recruiter_user_id),
  FOREIGN KEY (student_user_id,college_id) REFERENCES public.users(id,college_id) ON DELETE CASCADE
);
CREATE INDEX recruiter_blocks_recruiter_idx ON public.recruiter_blocks (recruiter_user_id,student_user_id);

CREATE TABLE public.safety_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  college_id uuid REFERENCES public.colleges(id),
  target_type text NOT NULL CHECK (target_type IN ('profile','opening','recruiter')),
  target_ref text NOT NULL CHECK (length(target_ref) BETWEEN 1 AND 80),
  reason text NOT NULL CHECK (reason IN ('harassment','spam','impersonation','inappropriate','other')),
  notes text NOT NULL CHECK (length(notes) <= 600),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','dismissed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  CHECK ((status = 'open') = (resolved_at IS NULL))
);
CREATE INDEX safety_reports_queue_idx ON public.safety_reports (status,created_at,id);

ALTER TABLE public.recruiter_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recruiter_blocks FORCE ROW LEVEL SECURITY;
ALTER TABLE public.safety_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safety_reports FORCE ROW LEVEL SECURITY;

GRANT SELECT,INSERT ON public.recruiter_blocks,public.safety_reports TO scoutly_app;
GRANT UPDATE (status,resolved_at) ON public.safety_reports TO scoutly_app;
CREATE POLICY own_recruiter_blocks ON public.recruiter_blocks FOR SELECT TO scoutly_app USING (
  scoutly_context.role() = 'student' AND student_user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id()
);
CREATE POLICY create_recruiter_block ON public.recruiter_blocks FOR INSERT TO scoutly_app WITH CHECK (
  scoutly_context.role() = 'student' AND student_user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id()
  AND EXISTS (SELECT FROM public.contact_requests cr WHERE cr.college_id = recruiter_blocks.college_id
    AND cr.student_user_id = recruiter_blocks.student_user_id AND cr.recruiter_user_id = recruiter_blocks.recruiter_user_id)
);
CREATE POLICY report_submit ON public.safety_reports FOR INSERT TO scoutly_app WITH CHECK (
  reporter_user_id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id()
    AND status = 'open' AND resolved_at IS NULL
);
CREATE POLICY report_moderator_read ON public.safety_reports FOR SELECT TO scoutly_app USING (scoutly_context.role() = 'platform_admin');
CREATE POLICY report_moderator_update ON public.safety_reports FOR UPDATE TO scoutly_app
  USING (scoutly_context.role() = 'platform_admin' AND status = 'open')
  WITH CHECK (scoutly_context.role() = 'platform_admin' AND status IN ('reviewed','dismissed'));

CREATE FUNCTION scoutly_context.redact_deleted_reporter() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.reporter_user_id IS NOT NULL AND NEW.reporter_user_id IS NULL THEN NEW.notes := ''; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER safety_reports_redact_deleted_reporter BEFORE UPDATE OF reporter_user_id ON public.safety_reports
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.redact_deleted_reporter();

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'scoutly_safety_projection') THEN
    CREATE ROLE scoutly_safety_projection NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO scoutly_safety_projection;
GRANT USAGE, CREATE ON SCHEMA scoutly_context TO scoutly_safety_projection;
GRANT EXECUTE ON FUNCTION scoutly_context.user_id(),scoutly_context.role(),scoutly_context.is_contact_worker() TO scoutly_safety_projection;
GRANT SELECT (student_user_id,recruiter_user_id) ON public.recruiter_blocks TO scoutly_safety_projection;
GRANT SELECT (id,user_id) ON public.student_profiles, public.recruiters TO scoutly_safety_projection;
GRANT SELECT (id,recruiter_id) ON public.openings TO scoutly_safety_projection;
CREATE POLICY safety_read ON public.recruiter_blocks FOR SELECT TO scoutly_safety_projection USING (true);
CREATE POLICY safety_read ON public.student_profiles FOR SELECT TO scoutly_safety_projection USING (true);
CREATE POLICY safety_read ON public.recruiters FOR SELECT TO scoutly_safety_projection USING (true);
CREATE POLICY safety_read ON public.openings FOR SELECT TO scoutly_safety_projection USING (true);

CREATE FUNCTION scoutly_context.recruiter_blocked(rid uuid,sid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT (scoutly_context.user_id() IN (rid,sid) OR scoutly_context.is_contact_worker()) AND EXISTS (
    SELECT FROM public.recruiter_blocks b WHERE b.recruiter_user_id = rid AND b.student_user_id = sid
  )
$$;
CREATE FUNCTION scoutly_context.recruiter_has_blocks() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT scoutly_context.role() = 'recruiter' AND EXISTS (
    SELECT FROM public.recruiter_blocks b WHERE b.recruiter_user_id = scoutly_context.user_id()
  )
$$;
CREATE FUNCTION scoutly_context.blocked_profile(pid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.student_profiles p JOIN public.recruiter_blocks b ON b.student_user_id = p.user_id
    WHERE p.id = pid AND b.recruiter_user_id = scoutly_context.user_id() AND scoutly_context.role() = 'recruiter'
  )
$$;
CREATE FUNCTION scoutly_context.blocked_opening(oid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.openings o JOIN public.recruiters r ON r.id = o.recruiter_id
    JOIN public.recruiter_blocks b ON b.recruiter_user_id = r.user_id
    WHERE o.id = oid AND b.student_user_id = scoutly_context.user_id() AND scoutly_context.role() = 'student'
  )
$$;

ALTER FUNCTION scoutly_context.recruiter_blocked(uuid,uuid) OWNER TO scoutly_safety_projection;
ALTER FUNCTION scoutly_context.recruiter_has_blocks() OWNER TO scoutly_safety_projection;
ALTER FUNCTION scoutly_context.blocked_profile(uuid) OWNER TO scoutly_safety_projection;
ALTER FUNCTION scoutly_context.blocked_opening(uuid) OWNER TO scoutly_safety_projection;
REVOKE CREATE ON SCHEMA scoutly_context FROM scoutly_safety_projection;
REVOKE ALL ON FUNCTION scoutly_context.recruiter_blocked(uuid,uuid),scoutly_context.recruiter_has_blocks(),
  scoutly_context.blocked_profile(uuid),scoutly_context.blocked_opening(uuid),scoutly_context.redact_deleted_reporter() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.recruiter_blocked(uuid,uuid),scoutly_context.blocked_profile(uuid)
  TO scoutly_app,scoutly_contact_projection;
GRANT EXECUTE ON FUNCTION scoutly_context.recruiter_has_blocks(),scoutly_context.blocked_opening(uuid) TO scoutly_app;

CREATE POLICY safety_guard ON public.student_profiles AS RESTRICTIVE FOR SELECT TO scoutly_app USING (
  scoutly_context.role() IS DISTINCT FROM 'recruiter' OR NOT (SELECT scoutly_context.recruiter_has_blocks())
    OR NOT scoutly_context.recruiter_blocked(scoutly_context.user_id(),user_id)
);
CREATE POLICY safety_guard ON public.discovery_profiles AS RESTRICTIVE FOR SELECT TO scoutly_app USING (
  NOT (SELECT scoutly_context.recruiter_has_blocks()) OR NOT scoutly_context.blocked_profile(profile_id)
);
CREATE POLICY safety_guard ON public.openings AS RESTRICTIVE FOR SELECT TO scoutly_app USING (
  scoutly_context.role() IS DISTINCT FROM 'student' OR NOT scoutly_context.blocked_opening(id)
);
CREATE POLICY safety_guard ON public.applications AS RESTRICTIVE FOR SELECT TO scoutly_app USING (
  scoutly_context.role() IS DISTINCT FROM 'recruiter' OR NOT (SELECT scoutly_context.recruiter_has_blocks())
    OR NOT scoutly_context.blocked_profile(student_profile_id)
);
CREATE POLICY safety_guard ON public.saved_students AS RESTRICTIVE FOR ALL TO scoutly_app
  USING (NOT (SELECT scoutly_context.recruiter_has_blocks()) OR NOT scoutly_context.blocked_profile(student_profile_id))
  WITH CHECK (NOT (SELECT scoutly_context.recruiter_has_blocks()) OR NOT scoutly_context.blocked_profile(student_profile_id));
CREATE POLICY safety_read ON public.contact_requests AS RESTRICTIVE FOR SELECT TO scoutly_app USING (
  scoutly_context.role() IS DISTINCT FROM 'recruiter' OR NOT coalesce(scoutly_context.recruiter_blocked(recruiter_user_id,student_user_id),false)
);
CREATE POLICY safety_create ON public.contact_requests AS RESTRICTIVE FOR INSERT TO scoutly_app WITH CHECK (
  NOT coalesce(scoutly_context.recruiter_blocked(recruiter_user_id,student_user_id),false)
);
CREATE POLICY safety_update ON public.contact_requests AS RESTRICTIVE FOR UPDATE TO scoutly_app USING (
  scoutly_context.role() IS NULL OR NOT coalesce(scoutly_context.recruiter_blocked(recruiter_user_id,student_user_id),false)
) WITH CHECK (scoutly_context.role() IS NULL OR NOT coalesce(scoutly_context.recruiter_blocked(recruiter_user_id,student_user_id),false));

CREATE OR REPLACE FUNCTION scoutly_context.reveal_contact_values(request_id uuid)
RETURNS TABLE (email text, phone_ciphertext text, linkedin_ciphertext text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH disclosed AS MATERIALIZED (
  SELECT cr.college_id, CASE WHEN p.share_email THEN u.email END AS email, p.phone_ciphertext, p.linkedin_ciphertext
  FROM public.contact_requests cr JOIN public.users u ON u.id =
    CASE WHEN scoutly_context.role() = 'student' THEN cr.recruiter_user_id ELSE cr.student_user_id END
  LEFT JOIN public.contact_preferences p ON p.user_id = u.id AND
    CASE WHEN scoutly_context.role() = 'student' THEN p.organization_id = cr.organization_id ELSE p.college_id = cr.college_id END
  WHERE cr.id = request_id AND cr.state = 'accepted' AND cr.student_consented AND cr.recruiter_consented
    AND scoutly_context.contact_party(cr.student_user_id, cr.college_id, cr.recruiter_user_id, cr.organization_id)
    AND scoutly_context.active_contact_recruiter(cr.recruiter_user_id, cr.organization_id)
    AND NOT scoutly_context.recruiter_blocked(cr.recruiter_user_id,cr.student_user_id)
    AND u.status = 'active' AND u.email_verified_at IS NOT NULL
  ), audited AS (
    INSERT INTO public.audit_logs (actor_user_id,college_id,action,resource_type,resource_id)
    SELECT scoutly_context.user_id(), college_id, 'contact_revealed', 'contact_request', request_id FROM disclosed
  )
  SELECT disclosed.email, disclosed.phone_ciphertext, disclosed.linkedin_ciphertext FROM disclosed
$$;
CREATE OR REPLACE FUNCTION scoutly_context.notification_recipient(notification_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.email FROM public.notifications n JOIN public.users u ON u.id = n.user_id
    AND n.college_id IS NOT DISTINCT FROM u.college_id
  WHERE scoutly_context.is_contact_worker() AND n.id = notification_id AND n.email_status = 'pending'
    AND u.status = 'active' AND u.email_verified_at IS NOT NULL
    AND NOT EXISTS (SELECT FROM public.contact_requests cr WHERE cr.id = n.subject_id
      AND scoutly_context.recruiter_blocked(cr.recruiter_user_id,cr.student_user_id))
$$;

CREATE OR REPLACE FUNCTION scoutly_context.contact_visible_profile(profile_id uuid, handle_name text)
RETURNS TABLE (id uuid, college_id uuid, user_id uuid, handle text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.id, p.college_id, p.user_id, p.handle FROM public.student_profiles p
  JOIN public.colleges c ON c.id = p.college_id JOIN public.users u ON u.id = p.user_id
  JOIN public.recruiters r ON r.user_id = scoutly_context.user_id()
  WHERE scoutly_context.role() = 'recruiter' AND (p.id = profile_id OR p.handle = handle_name)
    AND scoutly_context.active_contact_recruiter(r.user_id, r.organization_id)
    AND NOT scoutly_context.recruiter_blocked(r.user_id,p.user_id)
    AND p.visibility IN ('public','recruiters_only') AND c.status = 'active' AND u.status = 'active'
    AND (current_setting('scoutly.discovery_scope', true) = 'all'
      OR (current_setting('scoutly.discovery_scope', true) = 'opted_in' AND c.recruiter_discovery_opt_in))
$$;

CREATE OR REPLACE FUNCTION scoutly_context.contact_application_parties(aid uuid)
RETURNS TABLE (college_id uuid, student_user_id uuid, recruiter_user_id uuid, organization_id uuid, opening_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.college_id, p.user_id, r.user_id, o.organization_id, o.id FROM public.applications a
  JOIN public.student_profiles p ON p.id = a.student_profile_id AND p.college_id = a.college_id
  JOIN public.openings o ON o.id = a.opening_id JOIN public.recruiters r ON r.id = o.recruiter_id
  JOIN public.users u ON u.id = p.user_id JOIN public.colleges c ON c.id = a.college_id
  WHERE a.id = aid AND u.status = 'active' AND c.status = 'active'
    AND scoutly_context.contact_party(p.user_id, a.college_id, r.user_id, o.organization_id)
    AND NOT scoutly_context.recruiter_blocked(r.user_id,p.user_id)
    AND (scoutly_context.role() = 'student' OR (
      (NOT (a.blind_first OR o.blind_first) OR a.shortlisted_at IS NOT NULL)
      AND a.state IN ('submitted', 'shortlisted', 'invited')))
$$;

GRANT CREATE ON SCHEMA scoutly_context TO scoutly_safety_projection;
GRANT SELECT (reporter_user_id,id,target_type,reason,notes,created_at) ON public.safety_reports TO scoutly_safety_projection;
CREATE POLICY safety_export_reporter ON public.safety_reports FOR SELECT TO scoutly_safety_projection
  USING (reporter_user_id = scoutly_context.user_id());
CREATE FUNCTION scoutly_context.export_my_safety_reports()
RETURNS TABLE (id uuid,target_type text,reason text,notes text,created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT r.id,r.target_type,r.reason,r.notes,r.created_at
  FROM public.safety_reports r WHERE r.reporter_user_id = scoutly_context.user_id()
  ORDER BY r.created_at,r.id
$$;
ALTER FUNCTION scoutly_context.export_my_safety_reports() OWNER TO scoutly_safety_projection;
REVOKE CREATE ON SCHEMA scoutly_context FROM scoutly_safety_projection;
REVOKE ALL ON FUNCTION scoutly_context.export_my_safety_reports() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.export_my_safety_reports() TO scoutly_app;
COMMIT;
