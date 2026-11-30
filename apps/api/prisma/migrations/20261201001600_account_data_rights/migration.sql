BEGIN;

CREATE TABLE public.account_deletions (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  college_id uuid REFERENCES public.colleges(id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  purge_at timestamptz NOT NULL,
  CHECK (purge_at >= requested_at + interval '30 days')
);
CREATE INDEX account_deletions_due_idx ON public.account_deletions (purge_at, user_id);

-- Retain the object ownership manifest when a project is deleted.
CREATE TABLE public.account_upload_assets (
  upload_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  college_id uuid NOT NULL,
  FOREIGN KEY (user_id, college_id) REFERENCES public.users(id, college_id) ON DELETE CASCADE
);
CREATE INDEX account_upload_assets_owner_idx ON public.account_upload_assets (user_id, college_id);
INSERT INTO public.account_upload_assets (upload_id,user_id,college_id)
  SELECT id,user_id,college_id FROM public.project_uploads;

ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_deletions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.account_upload_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_upload_assets FORCE ROW LEVEL SECURITY;
ALTER TABLE public.openings ALTER COLUMN recruiter_id DROP NOT NULL;
ALTER TABLE public.contact_requests ALTER COLUMN recruiter_user_id DROP NOT NULL;
ALTER TABLE public.contact_requests DROP CONSTRAINT contact_requests_recruiter_user_id_fkey;
ALTER TABLE public.contact_requests ADD CONSTRAINT contact_requests_recruiter_user_id_fkey
  FOREIGN KEY (recruiter_user_id) REFERENCES public.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'scoutly_account_privacy') THEN
    CREATE ROLE scoutly_account_privacy NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO scoutly_account_privacy;
GRANT USAGE, CREATE ON SCHEMA scoutly_context TO scoutly_account_privacy;
GRANT EXECUTE ON FUNCTION scoutly_context.user_id(),scoutly_context.college_id(),
  scoutly_context.role(),scoutly_context.is_matching_worker(),scoutly_context.active_contact_recruiter(uuid,uuid)
  TO scoutly_account_privacy;

CREATE FUNCTION scoutly_context.is_account_privacy_worker() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT current_setting('app.account_privacy_worker',true) = 'on' AND scoutly_context.user_id() IS NULL
$$;

GRANT SELECT,INSERT ON public.account_deletions,public.account_upload_assets TO scoutly_account_privacy;
CREATE POLICY privacy_deletion_read ON public.account_deletions FOR SELECT TO scoutly_account_privacy USING (
  scoutly_context.is_account_privacy_worker() OR (user_id = scoutly_context.user_id()
    AND college_id IS NOT DISTINCT FROM scoutly_context.college_id())
);
CREATE POLICY privacy_deletion_create ON public.account_deletions FOR INSERT TO scoutly_account_privacy WITH CHECK (
  user_id = scoutly_context.user_id() AND college_id IS NOT DISTINCT FROM scoutly_context.college_id()
);
CREATE POLICY privacy_assets_read ON public.account_upload_assets FOR SELECT TO scoutly_account_privacy USING (
  scoutly_context.is_account_privacy_worker() OR (user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id())
);
CREATE POLICY privacy_assets_record ON public.account_upload_assets FOR INSERT TO scoutly_account_privacy WITH CHECK (
  user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id()
);
GRANT SELECT (id,college_id,status,role), UPDATE (status), DELETE ON public.users TO scoutly_account_privacy;
CREATE POLICY privacy_user_read ON public.users FOR SELECT TO scoutly_account_privacy USING (
  id = scoutly_context.user_id() OR (scoutly_context.is_account_privacy_worker() AND EXISTS (
    SELECT FROM public.account_deletions d WHERE d.user_id = users.id))
);
CREATE POLICY privacy_user_suspend ON public.users FOR UPDATE TO scoutly_account_privacy
  USING (id = scoutly_context.user_id() AND status = 'active')
  WITH CHECK (id = scoutly_context.user_id() AND status = 'suspended' AND EXISTS (
    SELECT FROM public.account_deletions d WHERE d.user_id = users.id));
CREATE POLICY privacy_user_purge ON public.users FOR DELETE TO scoutly_account_privacy
  USING (scoutly_context.is_account_privacy_worker() AND status = 'suspended' AND EXISTS (
    SELECT FROM public.account_deletions d WHERE d.user_id = users.id AND d.purge_at <= clock_timestamp())
  );

GRANT SELECT (id,user_id,college_id,visibility,match_revision),UPDATE (visibility,match_revision) ON public.student_profiles TO scoutly_account_privacy;
CREATE POLICY privacy_profile_read ON public.student_profiles FOR SELECT TO scoutly_account_privacy
  USING (user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id());
CREATE POLICY privacy_profile_hide ON public.student_profiles FOR UPDATE TO scoutly_account_privacy
  USING (user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id())
  WITH CHECK (user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id() AND visibility = 'hidden');

GRANT SELECT (id,user_id,organization_id) ON public.recruiters TO scoutly_account_privacy;
CREATE POLICY privacy_recruiter_read ON public.recruiters FOR SELECT TO scoutly_account_privacy USING (
  scoutly_context.is_account_privacy_worker() OR scoutly_context.role() = 'student' OR scoutly_context.is_matching_worker());
GRANT SELECT (id,recruiter_id,organization_id,title,description,first_30_days,location,duration,status),
  UPDATE (recruiter_id,title,description,first_30_days,location,duration) ON public.openings TO scoutly_account_privacy;
CREATE POLICY privacy_opening_read ON public.openings FOR SELECT TO scoutly_account_privacy
  USING (scoutly_context.is_account_privacy_worker() OR scoutly_context.role() = 'student' OR scoutly_context.is_matching_worker());
CREATE POLICY privacy_opening_anonymize ON public.openings FOR UPDATE TO scoutly_account_privacy
  USING (scoutly_context.is_account_privacy_worker()) WITH CHECK (scoutly_context.is_account_privacy_worker() AND recruiter_id IS NULL);
GRANT SELECT (id,owner_user_id),UPDATE (owner_user_id) ON public.organizations TO scoutly_account_privacy;
CREATE POLICY privacy_organization_read ON public.organizations FOR SELECT TO scoutly_account_privacy USING (scoutly_context.is_account_privacy_worker());
CREATE POLICY privacy_organization_unlink ON public.organizations FOR UPDATE TO scoutly_account_privacy
  USING (scoutly_context.is_account_privacy_worker()) WITH CHECK (scoutly_context.is_account_privacy_worker() AND owner_user_id IS NULL);
GRANT SELECT (id,recruiter_user_id,student_user_id,state,initiated_by,expires_at), UPDATE (expires_at,message)
  ON public.contact_requests TO scoutly_account_privacy;
CREATE POLICY privacy_contacts_read ON public.contact_requests FOR SELECT TO scoutly_account_privacy USING (
  scoutly_context.is_account_privacy_worker() OR scoutly_context.user_id() IN (recruiter_user_id,student_user_id));
CREATE POLICY privacy_contacts_update ON public.contact_requests FOR UPDATE TO scoutly_account_privacy USING (
  scoutly_context.is_account_privacy_worker() OR scoutly_context.user_id() IN (recruiter_user_id,student_user_id))
  WITH CHECK (scoutly_context.is_account_privacy_worker() OR scoutly_context.user_id() IN (recruiter_user_id,student_user_id));

GRANT INSERT (actor_user_id,college_id,action,resource_type,resource_id) ON public.audit_logs TO scoutly_account_privacy;
CREATE POLICY privacy_audit ON public.audit_logs FOR INSERT TO scoutly_account_privacy WITH CHECK (
  resource_type = 'account' AND (
    (action = 'account_deletion_requested' AND actor_user_id = scoutly_context.user_id() AND resource_id = actor_user_id
      AND college_id IS NOT DISTINCT FROM scoutly_context.college_id())
    OR (action = 'account_purged' AND actor_user_id IS NULL AND scoutly_context.is_account_privacy_worker())
  )
);

CREATE FUNCTION scoutly_context.record_account_upload_asset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF session_user <> 'scoutly_app' THEN RETURN NEW; END IF;
  PERFORM 1 FROM public.users u WHERE u.id = NEW.user_id AND u.status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Account is unavailable' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.account_upload_assets (upload_id,user_id,college_id) VALUES (NEW.id,NEW.user_id,NEW.college_id);
  RETURN NEW;
END $$;
CREATE TRIGGER account_upload_asset AFTER INSERT ON public.project_uploads
  FOR EACH ROW EXECUTE FUNCTION scoutly_context.record_account_upload_asset();

CREATE FUNCTION scoutly_context.request_account_deletion() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE uid uuid := scoutly_context.user_id();
DECLARE cid uuid := scoutly_context.college_id();
DECLARE requested timestamptz := clock_timestamp();
BEGIN
  PERFORM 1 FROM public.users u WHERE u.id = uid AND u.status = 'active' AND u.college_id IS NOT DISTINCT FROM cid FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.account_deletions VALUES (uid,cid,requested,requested + interval '30 days');
  UPDATE public.student_profiles SET visibility = 'hidden' WHERE user_id = uid AND college_id = cid;
  UPDATE public.contact_requests SET expires_at = least(expires_at, requested)
    WHERE state = 'pending' AND (student_user_id = uid OR recruiter_user_id = uid);
  UPDATE public.users SET status = 'suspended' WHERE id = uid;
  INSERT INTO public.audit_logs (actor_user_id,college_id,action,resource_type,resource_id)
    VALUES (uid,cid,'account_deletion_requested','account',uid);
  RETURN requested + interval '30 days';
END $$;

CREATE FUNCTION scoutly_context.account_opening_available(oid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT (scoutly_context.role() = 'student' OR scoutly_context.is_matching_worker()) AND EXISTS (
    SELECT FROM public.openings o JOIN public.recruiters r ON r.id = o.recruiter_id
    WHERE o.id = oid AND scoutly_context.active_contact_recruiter(r.user_id,o.organization_id)
  )
$$;
CREATE POLICY privacy_inactive_opening ON public.openings AS RESTRICTIVE FOR SELECT TO scoutly_app USING (
  CASE WHEN scoutly_context.role() = 'student' OR scoutly_context.is_matching_worker()
    THEN scoutly_context.account_opening_available(id) ELSE true END
);

CREATE FUNCTION scoutly_context.due_account_deletions() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT d.user_id FROM public.account_deletions d WHERE scoutly_context.is_account_privacy_worker()
    AND d.purge_at <= clock_timestamp() ORDER BY d.purge_at,d.user_id LIMIT 25
$$;
CREATE FUNCTION scoutly_context.due_account_uploads(uid uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.upload_id FROM public.account_upload_assets a JOIN public.account_deletions d ON d.user_id = a.user_id
    WHERE scoutly_context.is_account_privacy_worker() AND a.user_id = uid AND d.purge_at <= clock_timestamp()
$$;
CREATE FUNCTION scoutly_context.complete_account_purge(uid uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE cid uuid;
BEGIN
  IF NOT coalesce(scoutly_context.is_account_privacy_worker(),false) THEN RETURN false; END IF;
  SELECT d.college_id INTO cid FROM public.account_deletions d WHERE d.user_id = uid AND d.purge_at <= clock_timestamp();
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('account-purge:' || uid::text, 0));
  PERFORM 1 FROM public.users u WHERE u.id = uid AND u.status = 'suspended';
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.openings SET recruiter_id = NULL, title = 'Removed opening', description = '', first_30_days = '',
    location = NULL, duration = NULL WHERE recruiter_id = (SELECT id FROM public.recruiters WHERE user_id = uid);
  UPDATE public.organizations SET owner_user_id = NULL WHERE owner_user_id = uid;
  UPDATE public.contact_requests SET message = '' WHERE recruiter_user_id = uid AND initiated_by = 'recruiter';
  DELETE FROM public.users WHERE id = uid;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_logs (college_id,action,resource_type,resource_id) VALUES (cid,'account_purged','account',uid);
  RETURN true;
END $$;

ALTER FUNCTION scoutly_context.record_account_upload_asset() OWNER TO scoutly_account_privacy;
ALTER FUNCTION scoutly_context.request_account_deletion() OWNER TO scoutly_account_privacy;
ALTER FUNCTION scoutly_context.account_opening_available(uuid) OWNER TO scoutly_account_privacy;
ALTER FUNCTION scoutly_context.due_account_deletions() OWNER TO scoutly_account_privacy;
ALTER FUNCTION scoutly_context.due_account_uploads(uuid) OWNER TO scoutly_account_privacy;
ALTER FUNCTION scoutly_context.complete_account_purge(uuid) OWNER TO scoutly_account_privacy;
REVOKE CREATE ON SCHEMA scoutly_context FROM scoutly_account_privacy;
REVOKE ALL ON FUNCTION scoutly_context.is_account_privacy_worker(),scoutly_context.record_account_upload_asset(),
  scoutly_context.request_account_deletion(),scoutly_context.account_opening_available(uuid),scoutly_context.due_account_deletions(),
  scoutly_context.due_account_uploads(uuid),scoutly_context.complete_account_purge(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.is_account_privacy_worker() TO scoutly_account_privacy;
GRANT EXECUTE ON FUNCTION scoutly_context.request_account_deletion(),scoutly_context.account_opening_available(uuid),
  scoutly_context.due_account_deletions(),scoutly_context.due_account_uploads(uuid),scoutly_context.complete_account_purge(uuid) TO scoutly_app;
COMMIT;
