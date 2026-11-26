BEGIN;

CREATE TYPE public."OpeningType" AS ENUM ('internship','full_time','project','gig');
CREATE TYPE public."OpeningStatus" AS ENUM ('draft','published','paused','closed','filled');
CREATE TYPE public."OpeningPayPeriod" AS ENUM ('hour','day','week','month','year','fixed');
CREATE TYPE public."OpeningRequirementKind" AS ENUM ('must','nice');

ALTER TABLE public.recruiters ADD CONSTRAINT recruiters_id_organization_id_key UNIQUE (id, organization_id);
CREATE TABLE public.openings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  recruiter_id uuid NOT NULL,
  title text NOT NULL,
  type public."OpeningType" NOT NULL,
  first_30_days text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  location text,
  remote boolean NOT NULL DEFAULT false,
  duration text,
  pay_min numeric(12,2),
  pay_max numeric(12,2),
  pay_currency text,
  pay_period public."OpeningPayPeriod",
  pay_is_zero boolean NOT NULL DEFAULT false,
  eligible_graduation_years integer[] NOT NULL DEFAULT '{}',
  eligible_departments text[] NOT NULL DEFAULT '{}',
  response_deadline_days integer CHECK (response_deadline_days > 0),
  closes_at timestamptz(6),
  status public."OpeningStatus" NOT NULL DEFAULT 'draft',
  blind_first boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT openings_recruiter_id_organization_id_fkey FOREIGN KEY (recruiter_id, organization_id)
    REFERENCES public.recruiters(id, organization_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT openings_pay_nonnegative CHECK ((pay_min IS NULL OR pay_min >= 0) AND (pay_max IS NULL OR pay_max >= 0)),
  CONSTRAINT openings_publish_fields CHECK (status <> 'published' OR (
    response_deadline_days IS NOT NULL AND (
      (pay_is_zero AND pay_min IS NULL AND pay_max IS NULL AND pay_currency IS NULL AND pay_period IS NULL)
      OR (NOT pay_is_zero AND pay_min IS NOT NULL AND pay_max IS NOT NULL AND pay_max >= pay_min
          AND pay_max > 0 AND pay_currency IS NOT NULL AND pay_currency ~ '^[A-Z]{3}$' AND pay_period IS NOT NULL)
    )
  ))
);
CREATE INDEX openings_owner_idx ON public.openings(recruiter_id, organization_id, created_at);
CREATE INDEX openings_status_idx ON public.openings(status, created_at, id);

CREATE TABLE public.opening_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opening_id uuid NOT NULL REFERENCES public.openings(id) ON DELETE CASCADE ON UPDATE CASCADE,
  skill_id uuid NOT NULL REFERENCES public.skills(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  kind public."OpeningRequirementKind" NOT NULL,
  proof_expected text NOT NULL DEFAULT '',
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (opening_id, skill_id)
);

ALTER TABLE public.openings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.openings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.opening_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opening_requirements FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.openings, public.opening_requirements TO scoutly_app;

CREATE POLICY owner_openings ON public.openings FOR ALL TO scoutly_app
USING (scoutly_context.role() = 'recruiter' AND EXISTS (
  SELECT 1 FROM public.recruiters r JOIN public.organizations org ON org.id = r.organization_id
  WHERE r.id = openings.recruiter_id AND r.organization_id = openings.organization_id
    AND r.user_id = scoutly_context.user_id() AND r.approval_status = 'approved' AND org.status = 'active'
))
WITH CHECK (scoutly_context.role() = 'recruiter' AND EXISTS (
  SELECT 1 FROM public.recruiters r JOIN public.organizations org ON org.id = r.organization_id
  WHERE r.id = openings.recruiter_id AND r.organization_id = openings.organization_id
    AND r.user_id = scoutly_context.user_id() AND r.approval_status = 'approved' AND org.status = 'active'
));

CREATE POLICY eligible_openings ON public.openings FOR SELECT TO scoutly_app
USING (scoutly_context.role() = 'student' AND scoutly_context.college_id() IS NOT NULL
  AND status = 'published' AND (closes_at IS NULL OR closes_at > CURRENT_TIMESTAMP)
  AND ((cardinality(eligible_graduation_years) = 0 AND cardinality(eligible_departments) = 0) OR EXISTS (
    SELECT 1 FROM public.student_profiles p
    WHERE p.user_id = scoutly_context.user_id() AND p.college_id = scoutly_context.college_id()
      AND (cardinality(openings.eligible_graduation_years) = 0 OR p.graduation_year = ANY(openings.eligible_graduation_years))
      AND (cardinality(openings.eligible_departments) = 0 OR EXISTS (
        SELECT 1 FROM unnest(openings.eligible_departments) d(name)
        WHERE lower(btrim(d.name)) = lower(btrim(p.department))
      ))
  ))
);

CREATE POLICY readable_opening_requirements ON public.opening_requirements FOR SELECT TO scoutly_app
USING (EXISTS (SELECT 1 FROM public.openings o WHERE o.id = opening_requirements.opening_id));
CREATE POLICY owner_opening_requirements ON public.opening_requirements FOR ALL TO scoutly_app
USING (scoutly_context.role() = 'recruiter' AND EXISTS (SELECT 1 FROM public.openings o WHERE o.id = opening_requirements.opening_id AND o.status IN ('draft','paused')))
WITH CHECK (scoutly_context.role() = 'recruiter' AND EXISTS (SELECT 1 FROM public.openings o WHERE o.id = opening_requirements.opening_id AND o.status IN ('draft','paused')));

CREATE POLICY approved_recruiter_add_skill ON public.skills FOR INSERT TO scoutly_app
WITH CHECK (scoutly_context.role() = 'recruiter' AND EXISTS (
  SELECT 1 FROM public.recruiters r WHERE r.user_id = scoutly_context.user_id() AND r.approval_status = 'approved'
));

CREATE FUNCTION scoutly_context.require_opening_proof() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.status = 'published' AND NOT EXISTS (
    SELECT 1 FROM public.opening_requirements r WHERE r.opening_id = NEW.id AND r.kind = 'must'
      AND r.proof_expected ~ '[^[:space:]]'
  ) THEN
    RAISE EXCEPTION 'A published opening must have a must-have skill with expected proof' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION scoutly_context.require_opening_proof() FROM PUBLIC;
CREATE TRIGGER opening_proof_on_publish BEFORE INSERT OR UPDATE OF status ON public.openings
FOR EACH ROW EXECUTE FUNCTION scoutly_context.require_opening_proof();

COMMIT;
