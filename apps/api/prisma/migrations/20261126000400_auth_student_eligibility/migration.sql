BEGIN;

-- Returning students must still have an email domain allowed by their college.
ALTER POLICY sign_in_users ON public.users
  USING (
    email = current_setting('scoutly_auth.email', true)
    AND status = 'active'
    AND (
      role <> 'student'
      OR EXISTS (
        SELECT 1
        FROM public.colleges AS c
        CROSS JOIN LATERAL unnest(c.email_domains) AS d(domain)
        WHERE c.id = users.college_id AND c.status = 'active'
          AND (
            split_part(users.email, '@', 2) = lower(d.domain)
            OR right(split_part(users.email, '@', 2), length(d.domain) + 1) = '.' || lower(d.domain)
          )
      )
    )
  );

COMMIT;
