BEGIN;

-- The application role can read raw snapshots only as the owning student.
ALTER POLICY application_details_read ON public.application_details
  USING (scoutly_context.role() = 'student' AND scoutly_context.can_read_application_details(application_id, college_id));
ALTER POLICY application_proofs_read ON public.application_proofs
  USING (scoutly_context.role() = 'student' AND scoutly_context.can_read_application_details(application_id, college_id));

CREATE FUNCTION scoutly_context.redact_recruiter_evidence(value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT regexp_replace(
    regexp_replace(
      regexp_replace(value, $pattern$\m[\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d.-]+\.[a-z]{2,}\M$pattern$, '[contact hidden]', 'gi'),
      $pattern$(?:https?://)?(?:[a-z\d-]+\.)?(?:linkedin\.com/in/|wa\.me/|t\.me/|api\.whatsapp\.com/)[^\s<>"']+$pattern$, '[contact hidden]', 'gi'),
    $pattern$(?<![\w.])\+?\d(?:[ .()-]*\d){6,}(?![\w.])$pattern$, '[contact hidden]', 'g')
$$;
REVOKE ALL ON FUNCTION scoutly_context.redact_recruiter_evidence(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.redact_recruiter_evidence(text) TO scoutly_contact_projection;
GRANT EXECUTE ON FUNCTION scoutly_context.blocked_profile(uuid) TO scoutly_contact_projection;
GRANT SELECT (application_id, college_id, handle, college_name, note)
  ON public.application_details TO scoutly_contact_projection;
GRANT SELECT (id, application_id, college_id, requirement_id, project_snapshot, project_changed)
  ON public.application_proofs TO scoutly_contact_projection;
CREATE POLICY recruiter_projection ON public.application_details FOR SELECT TO scoutly_contact_projection
  USING (scoutly_context.recruiter_can_read_applicant(application_id));
CREATE POLICY recruiter_projection ON public.application_proofs FOR SELECT TO scoutly_contact_projection
  USING (scoutly_context.recruiter_can_read_applicant(application_id));

CREATE FUNCTION scoutly_context.recruiter_application_evidence(application_id uuid)
RETURNS TABLE (masked boolean, handle text, college text, note text, proofs jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT gate.masked, d.handle, d.college_name,
    scoutly_context.redact_recruiter_evidence(nullif(d.note, '')),
    coalesce(p.proofs, '[]'::jsonb)
  FROM public.applications a
  JOIN public.openings o ON o.id = a.opening_id
  CROSS JOIN LATERAL (
    SELECT (a.blind_first OR o.blind_first) AS blind,
      (a.blind_first OR o.blind_first) AND a.shortlisted_at IS NULL AS masked
  ) gate
  LEFT JOIN public.application_details d
    ON NOT gate.masked AND d.application_id = a.id AND d.college_id = a.college_id
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
      'id', item.id, 'requirementId', item.requirement_id, 'changed', item.project_changed,
      'project', jsonb_build_object(
        'title', scoutly_context.redact_recruiter_evidence(item.project_snapshot ->> 'title'),
        'summary', CASE WHEN gate.blind THEN '' ELSE scoutly_context.redact_recruiter_evidence(item.project_snapshot ->> 'summary') END,
        'links', CASE WHEN gate.blind THEN '[]'::jsonb ELSE coalesce((
          SELECT jsonb_agg(link.value ORDER BY link.position)
          FROM jsonb_array_elements_text(item.project_snapshot -> 'links') WITH ORDINALITY link(value, position)
          WHERE scoutly_context.redact_recruiter_evidence(link.value) = link.value
        ), '[]'::jsonb) END
      )
    ) ORDER BY item.requirement_id, item.id) AS proofs
    FROM public.application_proofs item
    WHERE NOT gate.masked AND item.application_id = a.id AND item.college_id = a.college_id
  ) p ON NOT gate.masked
  WHERE a.id = $1 AND scoutly_context.recruiter_can_read_applicant(a.id)
    AND scoutly_context.college_id() IS NULL
    AND NOT scoutly_context.blocked_profile(a.student_profile_id)
$$;

GRANT CREATE ON SCHEMA scoutly_context TO scoutly_contact_projection;
ALTER FUNCTION scoutly_context.recruiter_application_evidence(uuid) OWNER TO scoutly_contact_projection;
REVOKE CREATE ON SCHEMA scoutly_context FROM scoutly_contact_projection;
REVOKE ALL ON FUNCTION scoutly_context.recruiter_application_evidence(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoutly_context.recruiter_application_evidence(uuid) TO scoutly_app;
GRANT EXECUTE ON FUNCTION scoutly_context.college_id() TO scoutly_contact_projection;
COMMIT;
