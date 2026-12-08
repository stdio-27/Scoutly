BEGIN;

CREATE TABLE public.admin_mail_outbox (
  id uuid PRIMARY KEY REFERENCES public.audit_logs(id) ON DELETE CASCADE,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  processed_at timestamptz,
  dead_at timestamptz,
  CHECK (processed_at IS NULL OR dead_at IS NULL)
);
CREATE INDEX admin_mail_pending ON public.admin_mail_outbox(next_attempt_at,id)
  WHERE processed_at IS NULL AND dead_at IS NULL;
ALTER TABLE public.admin_mail_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_mail_outbox FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_mail_outbox TO scoutly_app;

CREATE FUNCTION scoutly_context.is_admin_mail_worker() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT scoutly_context.role() IS NULL AND scoutly_context.user_id() IS NULL
    AND current_setting('app.admin_mail_worker', true) = 'on'
$$;
REVOKE ALL ON FUNCTION scoutly_context.is_admin_mail_worker() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.is_admin_mail_worker() TO scoutly_app, scoutly_contact_projection;
CREATE POLICY admin_mail_insert ON public.admin_mail_outbox FOR INSERT TO scoutly_app WITH CHECK (
  scoutly_context.role() = 'platform_admin' AND attempts = 0 AND processed_at IS NULL AND dead_at IS NULL
  AND EXISTS (
    SELECT FROM public.audit_logs a WHERE a.id = admin_mail_outbox.id
      AND a.actor_user_id = scoutly_context.user_id() AND a.resource_type = 'user'
      AND a.action IN ('recruiter_approved', 'recruiter_rejected', 'college_admin_invited')
  )
);
CREATE POLICY admin_mail_worker ON public.admin_mail_outbox FOR ALL TO scoutly_app
  USING (scoutly_context.is_admin_mail_worker()) WITH CHECK (scoutly_context.is_admin_mail_worker());
GRANT SELECT (id, processed_at, dead_at) ON public.admin_mail_outbox TO scoutly_contact_projection;
CREATE POLICY admin_mail_recipient_read ON public.admin_mail_outbox FOR SELECT TO scoutly_contact_projection
  USING (scoutly_context.is_admin_mail_worker());
GRANT SELECT (id) ON public.audit_logs TO scoutly_contact_projection;
CREATE FUNCTION scoutly_context.admin_mail_recipient(notice_id uuid)
RETURNS TABLE (action text, email text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.action, u.email
  FROM public.admin_mail_outbox m JOIN public.audit_logs a ON a.id = m.id
  JOIN public.users u ON u.id = a.resource_id
  WHERE m.id = notice_id AND m.processed_at IS NULL AND m.dead_at IS NULL
    AND a.resource_type = 'user' AND a.action IN ('recruiter_approved', 'recruiter_rejected', 'college_admin_invited')
    AND scoutly_context.is_admin_mail_worker()
$$;
GRANT CREATE ON SCHEMA scoutly_context TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.admin_mail_recipient(uuid) OWNER TO scoutly_contact_projection;
REVOKE CREATE ON SCHEMA scoutly_context FROM scoutly_contact_projection;
REVOKE ALL ON FUNCTION scoutly_context.admin_mail_recipient(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.admin_mail_recipient(uuid) TO scoutly_app;
COMMIT;
