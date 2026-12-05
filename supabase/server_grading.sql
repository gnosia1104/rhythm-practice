-- =============================================================================
-- Rhythm Sight-Reader — Stage 2: Server-Authoritative Re-Grading Schema
-- =============================================================================
-- Run STEP 1 in Supabase SQL Editor BEFORE deploying Edge Function `grade-run`.
-- Run STEP 2 (Optional Final Anti-Cheat Lockdown, at the bottom) ONLY AFTER
-- deploying `grade-run` and confirming Daily + Ranked runs save cleanly!
-- =============================================================================

-- =============================================================================
-- STEP 1: Create single-use grading_sessions table (service_role only)
-- =============================================================================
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

-- Strict RLS with ZERO client policies: only Edge Function (service_role) can read/write
alter table public.grading_sessions enable row level security;
revoke all on table public.grading_sessions from public, anon, authenticated;
grant all on table public.grading_sessions to service_role;

-- Ensure Edge Function (service_role) has explicit table privileges on all authoritative tables
grant all on table public.leaderboard_scores to service_role;
grant all on table public.ghost_replays to service_role;
grant all on table public.ranked_profiles to service_role;

-- Allow Edge Function (service_role) to call nickname moderation helper directly
grant execute on function public.is_clean_nickname(text, integer) to service_role;

-- Refresh PostgREST schema cache
notify pgrst, 'reload schema';

-- =============================================================================
-- STEP 2 (OPTIONAL FINAL ANTI-CHEAT LOCKDOWN — RUN ONLY AFTER DEPLOYING `grade-run`)
-- =============================================================================
-- Uncomment and execute the block below ONCE you have verified that Daily, Daily+,
-- and Official 1v1 Ranked runs succeed through the `grade-run` Edge Function!
-- Once executed, console spoofing via direct `sb.rpc(...)` calls is completely blocked:
--   - `record_ranked_match` & `submit_ghost_replay` become server-only (revoked from clients).
--   - `submit_leaderboard_score` still allows Endless (`endless:all`, `endless_sd3:all`),
--     while rejecting direct client writes to `daily:*` and `dailyplus:*`.
-- =============================================================================
/*
revoke execute on function public.record_ranked_match(text, text, text, integer, text, text) from public, anon, authenticated;
revoke execute on function public.submit_ghost_replay(
  text, text, text, integer, integer, integer, numeric, numeric, integer, integer, text, text, integer
) from public, anon, authenticated;

create or replace function public.submit_leaderboard_score(
  p_board_key   text,
  p_nickname    text,
  p_title       text    default '',
  p_score       integer default 0,
  p_max_score   integer default 0,
  p_bars        integer default 0,
  p_acc         numeric default 0,
  p_sd_ms       numeric default 0,
  p_rank_grade  text    default 'C',
  p_bpm         integer default 60,
  p_level       integer default 1,
  p_input_mode  text    default 'KEY',
  p_engine_ver  text    default 'unknown'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid            uuid := auth.uid();
  v_nick           text;
  v_nick_sanitized boolean := false;
  v_title          text;
  v_rank           text;
  v_mode           text;
  v_engine_ver     text;
  v_acc            numeric(5,1);
  v_sd             numeric(6,1);
  v_last_upd       timestamptz;
begin
  if v_uid is null then
    raise exception 'auth_required';
  end if;

  -- Daily & Daily+ MUST go through the `grade-run` Edge Function (server re-grading)!
  if p_board_key not in ('endless:all', 'endless_sd3:all') then
    raise exception 'server_grading_required' using errcode = '42501';
  end if;

  select updated_at into v_last_upd
  from public.leaderboard_scores
  where board_key = p_board_key and user_id = v_uid;

  if v_last_upd is not null and v_last_upd > (now() - interval '2 seconds') then
    raise exception 'rate_limited';
  end if;

  v_nick := left(regexp_replace(btrim(coalesce(p_nickname, '')), '\s+', ' ', 'g'), 16);
  if v_nick = '' or not public.is_clean_nickname(v_nick, 16) then
    if v_nick <> '' then v_nick_sanitized := true; end if;
    v_nick := 'Player-' || upper(left(replace(v_uid::text, '-', ''), 4));
  end if;

  v_title := left(btrim(coalesce(p_title, '')), 32);
  v_engine_ver := left(btrim(coalesce(p_engine_ver, '')), 16);
  if v_engine_ver = '' or v_engine_ver !~ '^[0-9A-Za-z._-]+$' then v_engine_ver := 'unknown'; end if;

  v_rank := upper(btrim(coalesce(p_rank_grade, '')));
  if v_rank not in ('S+', 'S', 'A', 'B', 'C', 'D') then raise exception 'invalid_rank_grade'; end if;

  v_mode := upper(btrim(coalesce(p_input_mode, 'KEY')));
  if v_mode not in ('KEY', 'AUDIO', 'MIDI', 'PAD', 'BOTH') then raise exception 'invalid_input_mode'; end if;

  if p_bpm is null or p_bpm < 40 or p_bpm > 180 then raise exception 'invalid_bpm'; end if;
  if p_level is null or p_level < 1 or p_level > 12 then raise exception 'invalid_level'; end if;
  if p_acc is null or p_acc < 0 or p_acc > 100 then raise exception 'invalid_acc'; end if;
  if p_sd_ms is null or p_sd_ms < 0 or p_sd_ms > 500 then raise exception 'invalid_sd_ms'; end if;
  if p_bars is null or p_bars <= 0 or p_bars > 2000 then raise exception 'invalid_bars'; end if;
  if p_score is null or p_score < 0 or p_score > (p_bars * 200 + 20000) then raise exception 'invalid_survival_score'; end if;

  v_acc := round(p_acc::numeric, 1);
  v_sd  := round(p_sd_ms::numeric, 1);

  insert into public.leaderboard_scores (
    board_key, user_id, nickname, title,
    score, max_score, bars, acc, sd_ms,
    rank_grade, bpm, level, input_mode, engine_ver, updated_at
  ) values (
    p_board_key, v_uid, v_nick, v_title,
    p_score, greatest(0, coalesce(p_max_score, 0)), p_bars,
    v_acc, v_sd, v_rank, p_bpm, p_level, v_mode, v_engine_ver, now()
  )
  on conflict (board_key, user_id) do update
  set
    nickname   = excluded.nickname,
    title      = excluded.title,
    updated_at = now(),
    score      = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.score else leaderboard_scores.score end,
    max_score  = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.max_score else leaderboard_scores.max_score end,
    bars       = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.bars else leaderboard_scores.bars end,
    acc        = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.acc else leaderboard_scores.acc end,
    sd_ms      = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.sd_ms else leaderboard_scores.sd_ms end,
    rank_grade = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.rank_grade else leaderboard_scores.rank_grade end,
    bpm        = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.bpm else leaderboard_scores.bpm end,
    level      = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.level else leaderboard_scores.level end,
    input_mode = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.input_mode else leaderboard_scores.input_mode end,
    engine_ver = case when (excluded.bars > leaderboard_scores.bars or (excluded.bars = leaderboard_scores.bars and excluded.acc > leaderboard_scores.acc) or (excluded.bars = leaderboard_scores.bars and excluded.acc = leaderboard_scores.acc and excluded.bpm > leaderboard_scores.bpm)) then excluded.engine_ver else leaderboard_scores.engine_ver end;

  return jsonb_build_object('ok', true, 'nickname', v_nick, 'nickname_sanitized', v_nick_sanitized);
end;
$$;

notify pgrst, 'reload schema';
*/
