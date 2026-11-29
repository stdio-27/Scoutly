BEGIN;

CREATE TABLE public.contact_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  college_id uuid REFERENCES public.colleges(id),
  organization_id uuid REFERENCES public.organizations(id),
  share_email boolean NOT NULL DEFAULT false,
  phone_ciphertext text,
  linkedin_ciphertext text,
  CHECK ((college_id IS NULL) <> (organization_id IS NULL)),
  UNIQUE NULLS NOT DISTINCT (user_id, college_id, organization_id)
);
CREATE TABLE public.application_contact_consents (
  application_id uuid PRIMARY KEY,
  college_id uuid NOT NULL,
  student_user_id uuid NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (application_id, college_id),
  FOREIGN KEY (application_id, college_id) REFERENCES public.applications(id, college_id) ON DELETE CASCADE,
  FOREIGN KEY (student_user_id, college_id) REFERENCES public.users(id, college_id) ON DELETE CASCADE
);
CREATE TABLE public.contact_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  college_id uuid NOT NULL,
  student_user_id uuid NOT NULL,
  recruiter_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  opening_id uuid REFERENCES public.openings(id) ON DELETE RESTRICT,
  application_id uuid UNIQUE,
  initiated_by text NOT NULL CHECK (initiated_by IN ('student', 'recruiter')),
  message text NOT NULL DEFAULT '' CHECK (length(message) <= 500),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','declined','expired','withdrawn')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  resolved_at timestamptz,
  student_consented boolean NOT NULL DEFAULT false,
  recruiter_consented boolean NOT NULL DEFAULT false,
  CHECK ((state = 'pending') = (resolved_at IS NULL)),
  CHECK (application_id IS NULL OR (opening_id IS NOT NULL AND initiated_by = 'recruiter')),
  UNIQUE (application_id, college_id),
  FOREIGN KEY (application_id, college_id) REFERENCES public.applications(id, college_id) ON DELETE CASCADE,
  FOREIGN KEY (student_user_id, college_id) REFERENCES public.users(id, college_id) ON DELETE CASCADE
);
CREATE INDEX contact_requests_due ON public.contact_requests (expires_at, id) WHERE state = 'pending';
CREATE INDEX contact_requests_opening ON public.contact_requests (opening_id, id) WHERE state = 'pending';
CREATE INDEX contact_requests_student_created ON public.contact_requests (student_user_id, created_at DESC);
CREATE INDEX contact_requests_recruiter_created ON public.contact_requests (recruiter_user_id, created_at DESC);
CREATE UNIQUE INDEX contact_requests_pending_outreach ON public.contact_requests
  (student_user_id, recruiter_user_id, initiated_by, coalesce(opening_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE application_id IS NULL AND state = 'pending';

CREATE TABLE public.saved_students (
  recruiter_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  college_id uuid NOT NULL,
  student_profile_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (recruiter_user_id, organization_id, student_profile_id),
  FOREIGN KEY (student_profile_id, college_id) REFERENCES public.student_profiles(id, college_id) ON DELETE CASCADE
);

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  college_id uuid REFERENCES public.colleges(id),
  subject_id uuid NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz,
  email_status text NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending','sent','skipped')),
  emailed_at timestamptz,
  UNIQUE (user_id, subject_id, reason)
);
CREATE INDEX notifications_inbox ON public.notifications (user_id, created_at DESC, id);
CREATE INDEX notifications_mail_queue ON public.notifications (created_at, id) WHERE email_status = 'pending';
CREATE INDEX notifications_mail_rate ON public.notifications (user_id, emailed_at) WHERE email_status = 'sent';
CREATE TABLE public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  college_id uuid REFERENCES public.colleges(id),
  email_enabled boolean NOT NULL
);
CREATE TABLE public.contact_outbox (
  id uuid PRIMARY KEY,
  event_type text NOT NULL CHECK (event_type IN ('contact.expiry_scheduled', 'notification.requested')),
  payload jsonb NOT NULL,
  contact_request_id uuid REFERENCES public.contact_requests(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  processed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  dead_at timestamptz,
  CHECK ((event_type = 'contact.expiry_scheduled') = (contact_request_id IS NOT NULL)),
  CHECK (jsonb_typeof(payload) = 'object' AND payload ?& ARRAY['id','type']
    AND payload->>'id' = id::text AND payload->>'type' = event_type AND CASE event_type
    WHEN 'contact.expiry_scheduled' THEN payload->>'requestId' = contact_request_id::text
      AND payload->>'expiresAt' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
      AND payload ?& ARRAY['requestId','expiresAt'] AND payload - ARRAY['id','type','requestId','expiresAt'] = '{}'::jsonb
    WHEN 'notification.requested' THEN (payload->>'notificationId')::uuid IS NOT NULL
      AND payload - ARRAY['id','type','notificationId'] = '{}'::jsonb
    ELSE false END)
);
CREATE INDEX contact_outbox_ready ON public.contact_outbox (next_attempt_at, id)
  WHERE processed_at IS NULL AND dead_at IS NULL;
CREATE INDEX contact_outbox_retention ON public.contact_outbox (processed_at) WHERE processed_at IS NOT NULL;
CREATE UNIQUE INDEX contact_outbox_expiry_once ON public.contact_outbox (contact_request_id) WHERE contact_request_id IS NOT NULL;
CREATE INDEX audit_profile_contact_views ON public.audit_logs (resource_id, college_id, created_at)
  WHERE resource_type = 'profile' AND action = 'view';

INSERT INTO public.contact_requests
  (college_id, student_user_id, recruiter_user_id, organization_id, opening_id, application_id, initiated_by, created_at, expires_at)
SELECT a.college_id, p.user_id, r.user_id, o.organization_id, a.opening_id, a.id, 'recruiter',
       coalesce(invitation.created_at, a.responded_at, a.submitted_at),
       clock_timestamp() + make_interval(hours => coalesce(nullif(current_setting('scoutly.contact_expiry_hours', true), '')::int, 168))
FROM public.applications a JOIN public.student_profiles p ON p.id = a.student_profile_id
JOIN public.openings o ON o.id = a.opening_id JOIN public.recruiters r ON r.id = o.recruiter_id
LEFT JOIN (SELECT resource_id, max(created_at) AS created_at FROM public.audit_logs
  WHERE resource_type = 'application' AND action = 'application_invited' GROUP BY resource_id) invitation
  ON invitation.resource_id = a.id
WHERE a.state = 'invited'
ON CONFLICT (application_id) DO NOTHING;

WITH legacy AS (
  SELECT gen_random_uuid() AS event_id, id, expires_at FROM public.contact_requests WHERE state = 'pending'
)
INSERT INTO public.contact_outbox (id,event_type,payload,contact_request_id)
SELECT event_id, 'contact.expiry_scheduled', jsonb_build_object(
  'id',event_id,'type','contact.expiry_scheduled','requestId',id,
  'expiresAt',to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), id
FROM legacy ON CONFLICT DO NOTHING;

INSERT INTO public.notifications (user_id, college_id, subject_id, reason, created_at, email_status)
SELECT p.user_id, a.college_id, a.id, a.system_reason::text, a.notice_at, 'skipped'
FROM public.applications a JOIN public.student_profiles p ON p.id = a.student_profile_id
WHERE a.notice_at IS NOT NULL AND a.system_reason IN ('deadline','opening_closed','opening_filled')
ON CONFLICT (user_id, subject_id, reason) DO NOTHING;

DROP TRIGGER close_submitted_applications ON public.openings;
DROP FUNCTION scoutly_context.close_opening_applications();

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['contact_preferences','application_contact_consents','contact_requests',
    'saved_students','notifications','notification_preferences','contact_outbox']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', name);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scoutly_contact_projection') THEN
    CREATE ROLE scoutly_contact_projection NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE, CREATE ON SCHEMA scoutly_context TO scoutly_contact_projection;
GRANT USAGE ON SCHEMA public TO scoutly_contact_projection;

CREATE FUNCTION scoutly_context.is_contact_worker() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(current_setting('app.contact_worker', true), '') = 'on' AND scoutly_context.user_id() IS NULL
$$;

CREATE FUNCTION scoutly_context.active_contact_recruiter(uid uuid, org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.recruiters r JOIN public.organizations o ON o.id = r.organization_id
    JOIN public.users u ON u.id = r.user_id
    WHERE r.user_id = uid AND r.organization_id = org AND r.approval_status = 'approved'
      AND o.status = 'active' AND u.status = 'active')
$$;

CREATE FUNCTION scoutly_context.contact_party(student_id uuid, tenant_id uuid, recruiter_id uuid, org uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE scoutly_context.role()
    WHEN 'student' THEN student_id = scoutly_context.user_id() AND tenant_id = scoutly_context.college_id()
    WHEN 'recruiter' THEN recruiter_id = scoutly_context.user_id()
      AND scoutly_context.active_contact_recruiter(recruiter_id, org)
    ELSE false END
$$;

CREATE POLICY projection_read ON public.users FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.recruiters FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.organizations FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.colleges FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.student_profiles FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.openings FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.applications FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.contact_requests FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.contact_preferences FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.audit_logs FOR SELECT TO scoutly_contact_projection USING (true);
CREATE POLICY projection_read ON public.notifications FOR SELECT TO scoutly_contact_projection USING (true);
GRANT SELECT (id,email,college_id,status,role,email_verified_at) ON public.users TO scoutly_contact_projection;
GRANT SELECT (id,user_id,organization_id,approval_status) ON public.recruiters TO scoutly_contact_projection;
GRANT SELECT (id,name,status) ON public.organizations TO scoutly_contact_projection;
GRANT SELECT (id,status,recruiter_discovery_opt_in) ON public.colleges TO scoutly_contact_projection;
GRANT SELECT (id,user_id,college_id,handle,visibility,department,graduation_year) ON public.student_profiles TO scoutly_contact_projection;
GRANT SELECT (id,recruiter_id,organization_id,status,blind_first,closes_at,eligible_graduation_years,eligible_departments)
  ON public.openings TO scoutly_contact_projection;
GRANT SELECT (id,college_id,student_profile_id,opening_id,state,shortlisted_at,blind_first) ON public.applications TO scoutly_contact_projection;
GRANT SELECT (id,college_id,student_user_id,recruiter_user_id,organization_id,application_id,opening_id,
  initiated_by,state,student_consented,recruiter_consented,created_at) ON public.contact_requests TO scoutly_contact_projection;
GRANT SELECT ON public.contact_preferences TO scoutly_contact_projection;
GRANT SELECT (actor_user_id,college_id,resource_type,resource_id,action,created_at) ON public.audit_logs TO scoutly_contact_projection;
GRANT SELECT (id,user_id,college_id,email_status) ON public.notifications TO scoutly_contact_projection;

CREATE FUNCTION scoutly_context.contact_visible_profile(profile_id uuid, handle_name text)
RETURNS TABLE (id uuid, college_id uuid, user_id uuid, handle text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.id, p.college_id, p.user_id, p.handle FROM public.student_profiles p
  JOIN public.colleges c ON c.id = p.college_id JOIN public.users u ON u.id = p.user_id
  JOIN public.recruiters r ON r.user_id = scoutly_context.user_id()
  WHERE scoutly_context.role() = 'recruiter' AND (p.id = profile_id OR p.handle = handle_name)
    AND scoutly_context.active_contact_recruiter(r.user_id, r.organization_id)
    AND p.visibility IN ('public','recruiters_only') AND c.status = 'active' AND u.status = 'active'
    AND (current_setting('scoutly.discovery_scope', true) = 'all'
      OR (current_setting('scoutly.discovery_scope', true) = 'opted_in' AND c.recruiter_discovery_opt_in))
$$;

CREATE FUNCTION scoutly_context.contact_application_parties(aid uuid)
RETURNS TABLE (college_id uuid, student_user_id uuid, recruiter_user_id uuid, organization_id uuid, opening_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.college_id, p.user_id, r.user_id, o.organization_id, o.id FROM public.applications a
  JOIN public.student_profiles p ON p.id = a.student_profile_id AND p.college_id = a.college_id
  JOIN public.openings o ON o.id = a.opening_id JOIN public.recruiters r ON r.id = o.recruiter_id
  JOIN public.users u ON u.id = p.user_id JOIN public.colleges c ON c.id = a.college_id
  WHERE a.id = aid AND u.status = 'active' AND c.status = 'active'
    AND scoutly_context.contact_party(p.user_id, a.college_id, r.user_id, o.organization_id)
    AND (scoutly_context.role() = 'student' OR (
      (NOT (a.blind_first OR o.blind_first) OR a.shortlisted_at IS NOT NULL)
      AND a.state IN ('submitted', 'shortlisted', 'invited')))
$$;

CREATE FUNCTION scoutly_context.contact_application_recipient(aid uuid)
RETURNS TABLE (student_user_id uuid, college_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.user_id, a.college_id FROM public.applications a
  JOIN public.student_profiles p ON p.id = a.student_profile_id AND p.college_id = a.college_id
  JOIN public.openings o ON o.id = a.opening_id JOIN public.recruiters r ON r.id = o.recruiter_id
  WHERE a.id = aid AND a.state = 'expired'
    AND (scoutly_context.is_application_worker() OR scoutly_context.is_contact_worker()
      OR scoutly_context.contact_party(p.user_id, a.college_id, r.user_id, o.organization_id))
$$;

CREATE FUNCTION scoutly_context.contact_opening_target(oid uuid)
RETURNS TABLE (college_id uuid, student_user_id uuid, recruiter_user_id uuid, organization_id uuid, opening_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT scoutly_context.college_id(), scoutly_context.user_id(), r.user_id, o.organization_id, o.id
  FROM public.openings o JOIN public.recruiters r ON r.id = o.recruiter_id
  WHERE scoutly_context.role() = 'student' AND o.id = oid AND NOT o.blind_first AND o.status = 'published'
    AND (o.closes_at IS NULL OR o.closes_at > clock_timestamp())
    AND scoutly_context.active_contact_recruiter(r.user_id, o.organization_id)
    AND EXISTS (SELECT FROM public.users u JOIN public.colleges c ON c.id = u.college_id
      WHERE u.id = scoutly_context.user_id() AND u.college_id = scoutly_context.college_id()
        AND u.role = 'student' AND u.status = 'active' AND c.status = 'active')
    AND NOT EXISTS (SELECT FROM public.student_profiles p
      WHERE p.user_id = scoutly_context.user_id() AND p.college_id = scoutly_context.college_id()
      AND ((cardinality(o.eligible_graduation_years) > 0 AND p.graduation_year IS NOT NULL
          AND NOT (p.graduation_year = ANY(o.eligible_graduation_years)))
        OR (cardinality(o.eligible_departments) > 0 AND nullif(btrim(p.department), '') IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM unnest(o.eligible_departments) d(name)
            WHERE lower(btrim(d.name)) = lower(btrim(p.department))))))
$$;

CREATE FUNCTION scoutly_context.valid_contact_request(sid uuid, cid uuid, rid uuid, org uuid, oid uuid, aid uuid, initiator text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN aid IS NOT NULL THEN initiator = 'recruiter' AND scoutly_context.role() = 'recruiter'
      AND EXISTS (SELECT 1 FROM scoutly_context.contact_application_parties(aid) a
        WHERE (a.student_user_id, a.college_id, a.recruiter_user_id, a.organization_id, a.opening_id) = (sid, cid, rid, org, oid))
    WHEN initiator = 'student' THEN scoutly_context.role() = 'student' AND
      EXISTS (SELECT 1 FROM scoutly_context.contact_opening_target(oid) a
        WHERE (a.student_user_id, a.college_id, a.recruiter_user_id, a.organization_id) = (sid, cid, rid, org))
    ELSE scoutly_context.role() = 'recruiter' AND oid IS NULL AND rid = scoutly_context.user_id()
      AND scoutly_context.active_contact_recruiter(rid, org)
      AND EXISTS (SELECT 1 FROM public.student_profiles p
        JOIN LATERAL scoutly_context.contact_visible_profile(p.id, NULL) v ON true
        WHERE p.user_id = sid AND p.college_id = cid)
  END
$$;

CREATE POLICY own_contact_preferences ON public.contact_preferences FOR ALL TO scoutly_app
  USING (scoutly_context.contact_party(user_id, college_id, user_id, organization_id))
  WITH CHECK (scoutly_context.contact_party(user_id, college_id, user_id, organization_id));
CREATE POLICY student_records_consent ON public.application_contact_consents FOR INSERT TO scoutly_app
  WITH CHECK (scoutly_context.role() = 'student' AND student_user_id = scoutly_context.user_id()
    AND college_id = scoutly_context.college_id()
    AND EXISTS (SELECT FROM public.applications ap
      WHERE ap.id = application_id AND ap.college_id = application_contact_consents.college_id
        AND ap.state = 'submitted' AND ap.xmin = pg_current_xact_id()::xid));
CREATE POLICY linked_consent_read ON public.application_contact_consents FOR SELECT TO scoutly_app
  USING (EXISTS (SELECT FROM scoutly_context.contact_application_parties(application_id)));
CREATE POLICY contact_read ON public.contact_requests FOR SELECT TO scoutly_app USING (
  scoutly_context.contact_party(student_user_id, college_id, recruiter_user_id, organization_id)
  OR scoutly_context.is_contact_worker());
CREATE POLICY contact_create ON public.contact_requests FOR INSERT TO scoutly_app WITH CHECK (
  state = 'pending' AND scoutly_context.valid_contact_request(student_user_id, college_id, recruiter_user_id,
    organization_id, opening_id, application_id, initiated_by)
  AND recruiter_consented = (initiated_by = 'recruiter')
  AND student_consented = (initiated_by = 'student' OR EXISTS (
    SELECT FROM public.application_contact_consents c WHERE c.application_id = contact_requests.application_id)));
CREATE POLICY contact_transition ON public.contact_requests FOR UPDATE TO scoutly_app USING (
  scoutly_context.contact_party(student_user_id, college_id, recruiter_user_id, organization_id)
  OR (scoutly_context.is_contact_worker() AND state = 'pending'))
  WITH CHECK (scoutly_context.contact_party(student_user_id, college_id, recruiter_user_id, organization_id)
    OR (scoutly_context.is_contact_worker() AND state = 'expired' AND expires_at <= clock_timestamp()));
CREATE POLICY contact_worker_app_read ON public.applications FOR SELECT TO scoutly_app USING (
  scoutly_context.is_contact_worker() AND state IN ('invited','expired','connected','withdrawn','declined'));
CREATE POLICY contact_worker_app_transition ON public.applications FOR UPDATE TO scoutly_app
  USING (scoutly_context.is_contact_worker() AND state IN ('invited','expired','connected','withdrawn','declined'))
  WITH CHECK (scoutly_context.is_contact_worker() AND state = 'expired' AND system_reason = 'invite_expired');
CREATE POLICY student_accept_invite ON public.applications FOR UPDATE TO scoutly_app USING (
  scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND state IN ('invited','expired','connected','withdrawn','declined')
  AND EXISTS (SELECT 1 FROM public.student_profiles p WHERE p.id = applications.student_profile_id
    AND p.college_id = applications.college_id AND p.user_id = scoutly_context.user_id()))
  WITH CHECK (scoutly_context.role() = 'student' AND college_id = scoutly_context.college_id() AND state = 'connected'
    AND EXISTS (SELECT 1 FROM public.student_profiles p WHERE p.id = applications.student_profile_id
      AND p.college_id = applications.college_id AND p.user_id = scoutly_context.user_id()));
ALTER POLICY application_recruiter_update ON public.applications USING (
  scoutly_context.role() = 'recruiter' AND EXISTS (SELECT FROM public.openings o WHERE o.id = applications.opening_id)
);
CREATE POLICY contact_worker_audit ON public.audit_logs FOR INSERT TO scoutly_app
  WITH CHECK (scoutly_context.is_contact_worker() AND actor_user_id IS NULL AND college_id IS NOT NULL
    AND resource_id IS NOT NULL AND ((resource_type = 'application' AND action = 'application_expired')
      OR (resource_type = 'contact_request' AND action = 'contact_expired')));

CREATE POLICY saved_student_read ON public.saved_students FOR SELECT TO scoutly_app USING (
  scoutly_context.role() = 'recruiter' AND recruiter_user_id = scoutly_context.user_id()
  AND scoutly_context.active_contact_recruiter(recruiter_user_id, organization_id)
  AND EXISTS (SELECT FROM scoutly_context.contact_visible_profile(student_profile_id, NULL)));
CREATE POLICY saved_student_insert ON public.saved_students FOR INSERT TO scoutly_app WITH CHECK (
  scoutly_context.role() = 'recruiter' AND recruiter_user_id = scoutly_context.user_id()
  AND scoutly_context.active_contact_recruiter(recruiter_user_id, organization_id)
  AND EXISTS (SELECT FROM scoutly_context.contact_visible_profile(student_profile_id, NULL)));
CREATE POLICY saved_student_delete ON public.saved_students FOR DELETE TO scoutly_app USING (
  scoutly_context.role() = 'recruiter' AND recruiter_user_id = scoutly_context.user_id()
  AND scoutly_context.active_contact_recruiter(recruiter_user_id, organization_id));

CREATE POLICY notifications_read ON public.notifications FOR SELECT TO scoutly_app USING (
  (user_id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id())
    OR scoutly_context.is_contact_worker());
CREATE POLICY notifications_create ON public.notifications FOR INSERT TO scoutly_app
  WITH CHECK (scoutly_context.is_contact_worker());
CREATE POLICY notifications_update ON public.notifications FOR UPDATE TO scoutly_app USING (
  (user_id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id())
    OR scoutly_context.is_contact_worker()) WITH CHECK (
  (user_id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id())
    OR scoutly_context.is_contact_worker());
CREATE POLICY notification_preferences_owner ON public.notification_preferences FOR ALL TO scoutly_app
  USING (user_id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id())
  WITH CHECK (user_id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id());
CREATE POLICY notification_preferences_worker ON public.notification_preferences FOR SELECT TO scoutly_app USING (scoutly_context.is_contact_worker());

CREATE POLICY outbox_insert ON public.contact_outbox FOR INSERT TO scoutly_app WITH CHECK (
  scoutly_context.role() IN ('student','recruiter') OR scoutly_context.is_contact_worker() OR scoutly_context.is_application_worker());
CREATE POLICY outbox_worker ON public.contact_outbox FOR ALL TO scoutly_app
  USING (scoutly_context.is_contact_worker()) WITH CHECK (scoutly_context.is_contact_worker());

GRANT SELECT,INSERT ON public.contact_preferences, public.application_contact_consents, public.contact_requests,
  public.saved_students, public.notifications, public.notification_preferences, public.contact_outbox TO scoutly_app;
GRANT UPDATE (share_email,phone_ciphertext,linkedin_ciphertext) ON public.contact_preferences TO scoutly_app;
GRANT UPDATE (state,resolved_at,student_consented,recruiter_consented) ON public.contact_requests TO scoutly_app;
GRANT DELETE ON public.saved_students, public.contact_outbox TO scoutly_app;
GRANT UPDATE (read_at,email_status,emailed_at) ON public.notifications TO scoutly_app;
GRANT UPDATE (email_enabled) ON public.notification_preferences TO scoutly_app;
GRANT UPDATE (processed_at,attempts,next_attempt_at,dead_at) ON public.contact_outbox TO scoutly_app;

GRANT INSERT (actor_user_id,college_id,action,resource_type,resource_id) ON public.audit_logs TO scoutly_contact_projection;
CREATE POLICY projection_audit_reveal ON public.audit_logs FOR INSERT TO scoutly_contact_projection WITH CHECK (
  actor_user_id = scoutly_context.user_id() AND action = 'contact_revealed' AND resource_type = 'contact_request'
  AND EXISTS (SELECT FROM public.contact_requests cr WHERE cr.id = resource_id AND cr.college_id = audit_logs.college_id
    AND cr.state = 'accepted' AND cr.student_consented AND cr.recruiter_consented
    AND scoutly_context.contact_party(cr.student_user_id, cr.college_id, cr.recruiter_user_id, cr.organization_id)));

CREATE FUNCTION scoutly_context.reveal_contact_values(request_id uuid)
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
    AND u.status = 'active' AND u.email_verified_at IS NOT NULL
  ), audited AS (
    INSERT INTO public.audit_logs (actor_user_id,college_id,action,resource_type,resource_id)
    SELECT scoutly_context.user_id(), college_id, 'contact_revealed', 'contact_request', request_id FROM disclosed
  )
  SELECT disclosed.email, disclosed.phone_ciphertext, disclosed.linkedin_ciphertext FROM disclosed
$$;
CREATE FUNCTION scoutly_context.notification_recipient(notification_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.email FROM public.notifications n JOIN public.users u ON u.id = n.user_id
    AND n.college_id IS NOT DISTINCT FROM u.college_id
  WHERE scoutly_context.is_contact_worker() AND n.id = notification_id AND n.email_status = 'pending'
    AND u.status = 'active' AND u.email_verified_at IS NOT NULL
$$;
GRANT SELECT (system_reason) ON public.applications TO scoutly_contact_projection;
GRANT SELECT (subject_id,reason), INSERT (user_id,college_id,subject_id,reason)
  ON public.notifications TO scoutly_contact_projection;
CREATE POLICY notification_projection_create ON public.notifications FOR INSERT TO scoutly_contact_projection WITH CHECK (true);
CREATE FUNCTION scoutly_context.create_contact_notification(subject uuid, recipient uuid, tenant uuid, notice_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE notification_id uuid;
BEGIN
  IF NOT coalesce((
    (notice_reason IN ('contact_pending','contact_accepted','contact_declined','contact_withdrawn','contact_expired','consent_granted','consent_revoked')
      AND recipient IS DISTINCT FROM scoutly_context.user_id()
      AND EXISTS (SELECT FROM public.contact_requests cr WHERE cr.id = subject
        AND ((cr.student_user_id = recipient AND cr.college_id = tenant)
          OR (cr.recruiter_user_id = recipient AND tenant IS NULL))
        AND (scoutly_context.contact_party(cr.student_user_id, cr.college_id, cr.recruiter_user_id, cr.organization_id)
          OR (scoutly_context.is_contact_worker() AND notice_reason = 'contact_expired'))
        AND (notice_reason = 'contact_' || cr.state OR (notice_reason IN ('consent_granted','consent_revoked') AND cr.state IN ('accepted','pending')))))
    OR (notice_reason IN ('deadline','opening_closed','opening_filled','invite_expired')
      AND EXISTS (SELECT FROM scoutly_context.contact_application_recipient(subject) a
        JOIN public.applications ap ON ap.id = subject AND ap.system_reason::text = notice_reason
        WHERE a.student_user_id = recipient AND a.college_id = tenant))
  ), false) THEN RAISE EXCEPTION 'Notification is outside actor scope' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.notifications (user_id,college_id,subject_id,reason)
    VALUES (recipient,tenant,subject,notice_reason)
    ON CONFLICT (user_id,subject_id,reason) DO NOTHING RETURNING id INTO notification_id;
  RETURN notification_id;
END $$;

CREATE FUNCTION scoutly_context.contact_activity_summary(since_at timestamptz)
RETURNS TABLE (organization_id uuid, organization text, views integer, contacts integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH profile AS (
    SELECT p.id, p.user_id, p.college_id FROM public.student_profiles p
    WHERE scoutly_context.role() = 'student' AND p.user_id = scoutly_context.user_id() AND p.college_id = scoutly_context.college_id()
  ), activity AS (
    SELECT r.organization_id, 1 AS viewed, 0 AS contacted FROM profile p
    JOIN public.audit_logs a ON a.resource_id = p.id AND a.college_id = p.college_id
    JOIN public.recruiters r ON r.user_id = a.actor_user_id
    WHERE a.action = 'view' AND a.resource_type = 'profile' AND a.created_at >= since_at
      AND NOT EXISTS (SELECT FROM public.applications ap JOIN public.openings o ON o.id = ap.opening_id
        JOIN public.recruiters owner ON owner.id = o.recruiter_id
        WHERE ap.student_profile_id = p.id AND owner.organization_id = r.organization_id
          AND (ap.blind_first OR o.blind_first) AND ap.shortlisted_at IS NULL)
    UNION ALL
    SELECT cr.organization_id, 0, 1 FROM profile p JOIN public.contact_requests cr
      ON cr.student_user_id = p.user_id AND cr.college_id = p.college_id
    WHERE cr.initiated_by = 'recruiter' AND cr.created_at >= since_at
      AND NOT EXISTS (SELECT FROM public.applications ap JOIN public.openings o ON o.id = ap.opening_id
        JOIN public.recruiters owner ON owner.id = o.recruiter_id
        WHERE ap.student_profile_id = p.id AND owner.organization_id = cr.organization_id
          AND (ap.blind_first OR o.blind_first) AND ap.shortlisted_at IS NULL)
  )
  SELECT o.id,o.name,sum(viewed)::int,sum(contacted)::int FROM activity JOIN public.organizations o ON o.id = activity.organization_id
    GROUP BY o.id,o.name ORDER BY o.name,o.id
$$;

CREATE FUNCTION scoutly_context.contact_request_label(rid uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE scoutly_context.role()
    WHEN 'student' THEN (SELECT o.name FROM public.organizations o WHERE o.id = cr.organization_id)
    WHEN 'recruiter' THEN (SELECT v.handle FROM public.student_profiles p
      JOIN LATERAL scoutly_context.contact_visible_profile(p.id, NULL) v ON true
      WHERE p.user_id = cr.student_user_id AND p.college_id = cr.college_id)
    END
  FROM public.contact_requests cr WHERE cr.id = rid
    AND scoutly_context.contact_party(cr.student_user_id, cr.college_id, cr.recruiter_user_id, cr.organization_id)
$$;

CREATE FUNCTION scoutly_context.guard_notification_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.email_status, NEW.emailed_at) IS DISTINCT FROM (OLD.email_status, OLD.emailed_at)
    AND NOT scoutly_context.is_contact_worker() AND session_user = 'scoutly_app' THEN
    RAISE EXCEPTION 'Only the notification worker may set the delivery status' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_notification_delivery BEFORE UPDATE OF email_status,emailed_at ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.guard_notification_update();

CREATE FUNCTION scoutly_context.check_application_invite() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE aid uuid;
DECLARE app_state text;
DECLARE invite_state text;
BEGIN
  aid := CASE WHEN TG_TABLE_NAME = 'applications' THEN (to_jsonb(NEW)->>'id')::uuid
    ELSE coalesce((to_jsonb(NEW)->>'application_id')::uuid, (to_jsonb(OLD)->>'application_id')::uuid) END;
  IF aid IS NULL THEN RETURN NULL; END IF;
  SELECT a.state::text INTO app_state FROM public.applications a WHERE a.id = aid;
  IF app_state IS NULL THEN RETURN NULL; END IF;
  SELECT cr.state INTO invite_state FROM public.contact_requests cr WHERE cr.application_id = aid;
  IF ((app_state = 'invited') IS DISTINCT FROM coalesce(invite_state = 'pending', false))
    OR ((app_state = 'connected') IS DISTINCT FROM coalesce(invite_state = 'accepted', false)) THEN
    RAISE EXCEPTION 'Application and contact request disagree' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER application_invite_agreement AFTER INSERT OR UPDATE OF state ON public.applications
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION scoutly_context.check_application_invite();
CREATE CONSTRAINT TRIGGER contact_invite_agreement AFTER INSERT OR UPDATE OF state OR DELETE ON public.contact_requests
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION scoutly_context.check_application_invite();

CREATE FUNCTION scoutly_context.check_opening_contact_closure() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT FROM public.openings o WHERE o.id = NEW.id AND o.status IN ('closed','filled'))
    AND (EXISTS (SELECT FROM public.applications a WHERE a.opening_id = NEW.id AND a.state IN ('submitted','shortlisted','invited'))
      OR EXISTS (SELECT FROM public.contact_requests r WHERE r.opening_id = NEW.id AND r.state = 'pending')) THEN
    RAISE EXCEPTION 'Opening closure must resolve open applications and pending contacts' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER opening_contact_closure AFTER UPDATE OF status ON public.openings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('closed','filled'))
  EXECUTE FUNCTION scoutly_context.check_opening_contact_closure();

CREATE FUNCTION scoutly_context.guard_contact_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor text := scoutly_context.role();
BEGIN
  IF ((NEW.student_consented IS DISTINCT FROM OLD.student_consented) AND actor IS DISTINCT FROM 'student')
    OR ((NEW.recruiter_consented IS DISTINCT FROM OLD.recruiter_consented) AND actor IS DISTINCT FROM 'recruiter') THEN
    RAISE EXCEPTION 'Only the account owner may change contact consent' USING ERRCODE = '42501';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND (
    OLD.state <> 'pending'
    OR NOT coalesce(CASE NEW.state
      WHEN 'accepted' THEN actor <> OLD.initiated_by AND NEW.student_consented AND NEW.recruiter_consented AND OLD.expires_at > statement_timestamp()
      WHEN 'declined' THEN actor <> OLD.initiated_by AND OLD.expires_at > statement_timestamp()
      WHEN 'withdrawn' THEN actor = OLD.initiated_by AND OLD.expires_at > statement_timestamp()
      WHEN 'expired' THEN (scoutly_context.is_contact_worker() AND OLD.expires_at <= clock_timestamp())
        OR (actor = 'recruiter' AND EXISTS (SELECT FROM public.openings o WHERE o.id = OLD.opening_id AND o.status IN ('closed','filled')))
      ELSE false END, false)
  ) THEN RAISE EXCEPTION 'Invalid contact transition' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;
GRANT SELECT (expires_at) ON public.contact_requests TO scoutly_contact_projection;
CREATE TRIGGER guard_contact_transition BEFORE UPDATE ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.guard_contact_transition();

CREATE FUNCTION scoutly_context.audit_contact_state() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM NEW.state THEN
    INSERT INTO public.audit_logs (actor_user_id,college_id,action,resource_type,resource_id)
    VALUES (scoutly_context.user_id(), NEW.college_id, 'contact_' || NEW.state, 'contact_request', NEW.id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER contact_state_audit AFTER INSERT OR UPDATE OF state ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.audit_contact_state();

CREATE FUNCTION scoutly_context.freeze_terminal_application() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.state IN ('connected','declined','withdrawn','expired') AND
    (NEW.state, NEW.decline_reason, NEW.decline_note, NEW.system_reason, NEW.notice_at, NEW.deadline_queued_at)
    IS DISTINCT FROM (OLD.state, OLD.decline_reason, OLD.decline_note, OLD.system_reason, OLD.notice_at, OLD.deadline_queued_at) THEN
    RAISE EXCEPTION 'This application is already closed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER freeze_terminal_application BEFORE UPDATE OF state,decline_reason,decline_note,system_reason,notice_at,deadline_queued_at
  ON public.applications FOR EACH ROW EXECUTE FUNCTION scoutly_context.freeze_terminal_application();

ALTER FUNCTION scoutly_context.active_contact_recruiter(uuid,uuid) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.contact_visible_profile(uuid,text) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.contact_application_parties(uuid) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.contact_application_recipient(uuid) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.contact_opening_target(uuid) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.valid_contact_request(uuid,uuid,uuid,uuid,uuid,uuid,text) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.reveal_contact_values(uuid) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.notification_recipient(uuid) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.create_contact_notification(uuid,uuid,uuid,text) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.contact_activity_summary(timestamptz) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.contact_request_label(uuid) OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.check_application_invite() OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.check_opening_contact_closure() OWNER TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.guard_contact_transition() OWNER TO scoutly_contact_projection;
REVOKE CREATE ON SCHEMA scoutly_context FROM scoutly_contact_projection;

REVOKE ALL ON FUNCTION scoutly_context.is_contact_worker(), scoutly_context.active_contact_recruiter(uuid,uuid),
  scoutly_context.contact_party(uuid,uuid,uuid,uuid), scoutly_context.contact_visible_profile(uuid,text),
  scoutly_context.contact_application_parties(uuid), scoutly_context.contact_application_recipient(uuid),
  scoutly_context.contact_opening_target(uuid), scoutly_context.valid_contact_request(uuid,uuid,uuid,uuid,uuid,uuid,text),
  scoutly_context.reveal_contact_values(uuid), scoutly_context.notification_recipient(uuid),
  scoutly_context.create_contact_notification(uuid,uuid,uuid,text),
  scoutly_context.contact_activity_summary(timestamptz), scoutly_context.check_application_invite(),
  scoutly_context.check_opening_contact_closure(), scoutly_context.guard_contact_transition(),
  scoutly_context.freeze_terminal_application(), scoutly_context.contact_request_label(uuid),
  scoutly_context.guard_notification_update(), scoutly_context.audit_contact_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.is_contact_worker(), scoutly_context.active_contact_recruiter(uuid,uuid),
  scoutly_context.contact_party(uuid,uuid,uuid,uuid), scoutly_context.contact_visible_profile(uuid,text),
  scoutly_context.contact_application_parties(uuid), scoutly_context.contact_application_recipient(uuid),
  scoutly_context.contact_opening_target(uuid), scoutly_context.valid_contact_request(uuid,uuid,uuid,uuid,uuid,uuid,text),
  scoutly_context.reveal_contact_values(uuid), scoutly_context.notification_recipient(uuid),
  scoutly_context.create_contact_notification(uuid,uuid,uuid,text),
  scoutly_context.contact_activity_summary(timestamptz), scoutly_context.contact_request_label(uuid) TO scoutly_app;
GRANT EXECUTE ON FUNCTION scoutly_context.contact_party(uuid,uuid,uuid,uuid), scoutly_context.is_contact_worker(),
  scoutly_context.is_application_worker(), scoutly_context.user_id(), scoutly_context.role(), scoutly_context.college_id()
  TO scoutly_contact_projection;
COMMIT;
