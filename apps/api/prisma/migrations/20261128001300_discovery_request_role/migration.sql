BEGIN;

-- Resolve the transaction-local request role once per statement. The old
-- expression called the same SQL function for every candidate profile.
ALTER POLICY discovery_recruiter_read ON public.discovery_profiles
USING ((SELECT scoutly_context.role()) = 'recruiter'
  AND visibility IN ('public', 'recruiters_only')
  AND EXISTS (SELECT 1 FROM public.recruiters r
    WHERE r.user_id = scoutly_context.user_id() AND r.approval_status = 'approved')
  AND college_id IN (
    SELECT c.id FROM public.colleges c WHERE c.status = 'active'
      AND (coalesce(current_setting('scoutly.discovery_scope', true), '') = 'all' OR c.recruiter_discovery_opt_in)
  )
);

COMMIT;
