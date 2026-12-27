BEGIN;
CREATE TABLE public.student_match_pages (
  snapshot_id uuid NOT NULL,
  user_id uuid NOT NULL,
  college_id uuid NOT NULL,
  opening_id uuid NOT NULL REFERENCES public.openings(id) ON DELETE CASCADE,
  score integer CHECK (score BETWEEN 0 AND 10000),
  state text NOT NULL CHECK (state IN ('scored','pending','complete_profile')),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (snapshot_id, opening_id),
  FOREIGN KEY (user_id, college_id) REFERENCES public.users(id,college_id) ON DELETE CASCADE,
  CHECK ((state = 'scored') = (score IS NOT NULL))
);
CREATE INDEX student_match_pages_order ON public.student_match_pages (snapshot_id, (coalesce(score, -1)) DESC, opening_id);
CREATE INDEX student_match_pages_expiry ON public.student_match_pages (expires_at);
CREATE INDEX student_match_pages_owner ON public.student_match_pages (user_id, college_id);
ALTER TABLE public.student_match_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_match_pages FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON public.student_match_pages TO scoutly_app;
CREATE POLICY student_match_page_read ON public.student_match_pages FOR SELECT TO scoutly_app USING (
  (scoutly_context.role() = 'student' AND user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id())
  OR (scoutly_context.is_matching_worker() AND expires_at <= statement_timestamp())
);
CREATE POLICY student_match_page_write ON public.student_match_pages FOR INSERT TO scoutly_app WITH CHECK (
  scoutly_context.role() = 'student' AND user_id = scoutly_context.user_id() AND college_id = scoutly_context.college_id()
);
CREATE POLICY student_match_page_reap ON public.student_match_pages FOR DELETE TO scoutly_app USING (
  scoutly_context.is_matching_worker() AND expires_at <= statement_timestamp()
);
COMMIT;
