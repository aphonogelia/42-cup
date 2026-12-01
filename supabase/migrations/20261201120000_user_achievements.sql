-- Achievements: one row per (user, key). The primary key is the claim, so an
-- insert with ON CONFLICT DO NOTHING is the one-time guarantee across devices
-- and retries.
--
--   key                       kind           meta
--   words_<n>                 words          { count }
--   streak_<n>                streak         { days }
--   month_<YYYY-MM>           month_rank     { rank }   (month being ranked)
--   fastest_word_<wordId>     fastest_word   { time }
--   fastest_day_<YYYY-MM-DD>  fastest_day    { time }
--
-- seeded = true means "stored silently, never sent to a client": the backfill
-- uses it so nobody gets a popup for a milestone they had already reached.

CREATE TABLE public.user_achievements (
  user_id    uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  key        text        NOT NULL,
  kind       text        NOT NULL,
  meta       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  seeded     boolean     NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_achievements_pkey PRIMARY KEY (user_id, key)
);

-- Backend only (service role), like valid_results and guess_submissions: the
-- client reads achievements through POST /api/achievements/check and never
-- talks to this table. No policy on purpose.
ALTER TABLE public.user_achievements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_achievements FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
