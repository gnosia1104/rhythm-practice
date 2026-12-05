-- =============================================================================
-- [4/6] Rhythm Sight-Reader — Stage 2 Server-Authoritative Re-Grading Schema
-- =============================================================================
-- Run AFTER [1/6] leaderboard.sql, [2/6] ranked_profiles.sql, [3/6] ghost_replays.sql.
-- Pairs with Supabase Edge Function: `supabase/functions/grade-run/index.ts`
--
-- Deploy Edge Function:
--   npx supabase functions deploy grade-run --remote=fdpnrxkohvfrcesoxpwo --no-verify-jwt
-- =============================================================================

-- 1) Single-use server grading session nonces (RLS locked, service_role only)
create table if not exists public.grading_sessions (
  id              uuid         primary key default gen_random_uuid(),
  user_id         uuid         not null,
  kind            text         not null,
  chart_key       text         not null,
  league          text         not null default 'tap',
  elem_id         text         not null default '',
  bpm             integer      not null,
  input_mode      text         not null default 'KEY',
  opts_json       jsonb        not null default '{}'::jsonb,
  opp_ghost       jsonb,
  min_duration_ms integer      not null default 3000,
  started_at      timestamptz  not null default now(),
  expires_at      timestamptz  not null default (now() + interval '10 minutes'),
  used_at         timestamptz,
  constraint chk_gs_kind       check (kind in ('daily', 'dailyplus', 'ranked')),
  constraint chk_gs_league     check (league in ('tap', 'inst')),
  constraint chk_gs_bpm        check (bpm >= 40 and bpm <= 180),
  constraint chk_gs_input_mode check (input_mode in ('KEY', 'AUDIO', 'MIDI', 'PAD', 'BOTH')),
  constraint chk_gs_min_dur    check (min_duration_ms >= 1000 and min_duration_ms <= 120000)
);

create index if not exists idx_grading_sessions_user_active
  on public.grading_sessions (user_id, used_at, expires_at);

create index if not exists idx_grading_sessions_expires
  on public.grading_sessions (expires_at);

-- 2) Strict RLS + explicit service_role privileges for Edge Function (`grade-run`)
alter table public.grading_sessions enable row level security;
revoke all on table public.grading_sessions from public, anon, authenticated;

grant all on table public.grading_sessions to service_role;
grant all on table public.leaderboard_scores to service_role;
grant all on table public.ghost_replays to service_role;
grant all on table public.ranked_profiles to service_role;
grant execute on function public.is_clean_nickname(text, integer) to service_role;

-- 3) Ensure legacy direct client write RPCs stay locked to service_role
revoke execute on function public.record_ranked_match(text, text, text, integer, text, text) from public, anon, authenticated;
revoke execute on function public.submit_ghost_replay(
  text, text, text, integer, integer, integer, numeric, numeric, integer, integer, text, text, integer
) from public, anon, authenticated;

notify pgrst, 'reload schema';
