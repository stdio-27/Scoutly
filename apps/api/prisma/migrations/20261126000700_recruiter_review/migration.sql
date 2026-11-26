BEGIN;
ALTER TABLE public.organizations ADD COLUMN domain text, ADD COLUMN hiring_for text, ADD COLUMN owner_user_id uuid;
CREATE UNIQUE INDEX organizations_domain_key ON public.organizations (domain);
ALTER TABLE public.recruiters ADD COLUMN review_reason text, ADD COLUMN submitted_at timestamptz(6);

CREATE FUNCTION scoutly_context.recruiter_domain() RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT split_part(u.email, '@', 2) FROM public.users u
  WHERE u.id = scoutly_context.user_id() AND u.email_verified_at IS NOT NULL
$$;
REVOKE ALL ON FUNCTION scoutly_context.recruiter_domain() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.recruiter_domain() TO scoutly_app;

CREATE POLICY recruiter_domain_directory ON public.organizations FOR SELECT TO scoutly_app
  USING (scoutly_context.role() = 'recruiter' AND status = 'active' AND domain = scoutly_context.recruiter_domain());

CREATE POLICY recruiter_company_onboarding ON public.organizations FOR UPDATE TO scoutly_app
  USING (scoutly_context.role() = 'recruiter' AND status = 'active'
    AND (owner_user_id IS NULL OR owner_user_id = scoutly_context.user_id())
    AND EXISTS (SELECT 1 FROM public.recruiters r WHERE r.organization_id = organizations.id
      AND r.user_id = scoutly_context.user_id() AND r.approval_status <> 'approved'))
  WITH CHECK (scoutly_context.role() = 'recruiter' AND status = 'active'
    AND owner_user_id = scoutly_context.user_id() AND domain = scoutly_context.recruiter_domain());

CREATE POLICY recruiter_submit_review ON public.recruiters FOR UPDATE TO scoutly_app
  USING (scoutly_context.role() = 'recruiter' AND user_id = scoutly_context.user_id()
    AND approval_status <> 'approved')
  WITH CHECK (scoutly_context.role() = 'recruiter' AND user_id = scoutly_context.user_id()
    AND approval_status = 'pending' AND review_reason IS NULL AND submitted_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = recruiters.organization_id
      AND o.status = 'active' AND o.domain = scoutly_context.recruiter_domain()
      AND o.website IS NOT NULL AND o.hiring_for IS NOT NULL));
COMMIT;
