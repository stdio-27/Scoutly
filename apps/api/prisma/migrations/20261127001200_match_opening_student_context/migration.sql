BEGIN;

ALTER POLICY eligible_openings ON public.openings USING (
  scoutly_context.role() = 'student' AND scoutly_context.college_id() IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = scoutly_context.user_id() AND u.college_id = scoutly_context.college_id()
      AND u.role = 'student' AND u.status = 'active'
  )
  AND status = 'published' AND (closes_at IS NULL OR closes_at > CURRENT_TIMESTAMP)
  AND NOT EXISTS (
    SELECT 1 FROM public.student_profiles p
    WHERE p.user_id = scoutly_context.user_id() AND p.college_id = scoutly_context.college_id()
      AND ((cardinality(openings.eligible_graduation_years) > 0 AND p.graduation_year IS NOT NULL
              AND NOT (p.graduation_year = ANY(openings.eligible_graduation_years)))
        OR (cardinality(openings.eligible_departments) > 0 AND nullif(btrim(p.department), '') IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM unnest(openings.eligible_departments) d(name)
              WHERE lower(btrim(d.name)) = lower(btrim(p.department))
        )))
  )
);

COMMIT;
