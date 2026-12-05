-- =============================================================================
-- [3/6] Rhythm Sight-Reader — Hybrid Real-Player Ghost Replay Schema & RPCs (v2)
-- =============================================================================
-- Run AFTER [1/6] leaderboard.sql and [2/6] ranked_profiles.sql.
--
-- Security & Free-Plan guarantees:
--   1. Zero direct table access: RLS enabled + grants revoked from anon/authenticated
--      (explicit service_role grant for `grade-run` Edge Function).
--   2. Read RPCs (get_ghost_opponent / get_ghost_from_pool) are callable by
--      anon/authenticated WITHOUT creating an anonymous account (0 MAU burn) and
--      NEVER return user_id.
--   3. Ghost writes run exclusively through the `grade-run` Edge Function (server
--      re-grading). Direct client execution of `submit_ghost_replay` is revoked.
--   4. Compact Base64URL per-note errMs payloads (~50-80 bytes per replay).
-- =============================================================================

drop function if exists public.submit_ghost_replay(
  text, text, text, integer, integer, integer, numeric, numeric, integer, integer, text, text, integer
);
drop function if exists public.get_ghost_opponent(text, integer);
drop function if exists public.get_ghost_opponent(text, integer, text);
drop function if exists public.get_ghost_from_pool(text[], integer);
drop function if exists public.get_ghost_from_pool(text[], integer, text);

-- 1) Table keyed by (chart_key, user_id)
create table if not exists public.ghost_replays (
  chart_key   text         not null,
  user_id     uuid         not null,
  nickname    text         not null,
  tier_id     text         not null default 'bronze',
  rating      integer      not null default 500,
  score       integer      not null default 0,
  max_score   integer      not null default 0,
  acc         numeric(5,1) not null default 0,
  sd_ms       numeric(6,1) not null default 0,
  bpm         integer      not null default 80,
  level       integer      not null default 1,
  input_mode  text         not null default 'KEY',
  replay_b64  text         not null,
  note_count  integer      not null default 0,
  updated_at  timestamptz  not null default now(),
  primary key (chart_key, user_id),
  constraint chk_gr_tier       check (tier_id in ('bronze', 'silver', 'gold', 'platinum', 'master')),
  constraint chk_gr_rating     check (rating >= 0 and rating <= 5000),
  constraint chk_gr_acc        check (acc >= 0 and acc <= 100),
  constraint chk_gr_sd         check (sd_ms >= 0 and sd_ms <= 500),
  constraint chk_gr_bpm        check (bpm >= 40 and bpm <= 180),
  constraint chk_gr_level      check (level >= 1 and level <= 12),
  constraint chk_gr_input_mode check (input_mode in ('KEY', 'AUDIO', 'MIDI', 'PAD', 'BOTH')),
  constraint chk_gr_notes      check (note_count >= 1 and note_count <= 240),
  constraint chk_gr_b64_len    check (length(replay_b64) >= 4 and length(replay_b64) <= 340)
);

-- Safe idempotent migration for already-provisioned tables (no DROP TABLE)
alter table public.ghost_replays
  drop constraint if exists chk_gr_level;
alter table public.ghost_replays
  add constraint chk_gr_level check (level >= 1 and level <= 12);

-- Index for fast closest-score opponent matching on any chart_key
create index if not exists idx_ghost_replays_match
  on public.ghost_replays (chart_key, score desc, updated_at desc);

-- Strict RLS & zero direct exposure (service_role only for Edge Function writes)
alter table public.ghost_replays enable row level security;
revoke all on public.ghost_replays from public, anon, authenticated;
grant all on table public.ghost_replays to service_role;

-- 2) Read RPC: returns 1 real-player ghost opponent near p_target_score (excluding caller) + pool_size
--    p_league: 'all' | 'tap' (KEY/PAD) | 'inst' (AUDIO/BOTH/MIDI)
create or replace function public.get_ghost_opponent(
  p_chart_key    text,
  p_target_score integer default 0,
  p_league       text    default 'all'
)
returns table (
  nickname   text,
  tier_id    text,
  rating     integer,
  score      integer,
  max_score  integer,
  acc        numeric,
  sd_ms      numeric,
  bpm        integer,
  level      integer,
  input_mode text,
  replay_b64 text,
  note_count integer,
  updated_at timestamptz,
  pool_size  integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_key    text := btrim(coalesce(p_chart_key, ''));
  v_tgt    integer := greatest(0, coalesce(p_target_score, 0));
  v_league text := lower(btrim(coalesce(p_league, 'all')));
  v_count  integer := 0;
begin
  if v_key = '' or length(v_key) > 64 or v_key !~ '^[A-Za-z0-9:_-]+$' then
    return;
  end if;
  if v_league not in ('all', 'tap', 'inst') then
    v_league := 'all';
  end if;

  select count(*)::integer into v_count
  from public.ghost_replays g
  where g.chart_key = v_key
    and (v_uid is null or g.user_id <> v_uid)
    and (
      v_league = 'all'
      or (v_league = 'tap' and g.input_mode in ('KEY', 'PAD'))
      or (v_league = 'inst' and g.input_mode in ('AUDIO', 'BOTH', 'MIDI'))
    );

  if v_count = 0 then
    return;
  end if;

  -- Pick randomly from up to 8 players closest to target score so rematches stay fresh!
  return query
  with nearby as (
    select
      g.nickname,
      g.tier_id,
      g.rating,
      g.score,
      g.max_score,
      g.acc,
      g.sd_ms,
      g.bpm,
      g.level,
      g.input_mode,
      g.replay_b64,
      g.note_count,
      g.updated_at
    from public.ghost_replays g
    where g.chart_key = v_key
      and (v_uid is null or g.user_id <> v_uid)
      and (
        v_league = 'all'
        or (v_league = 'tap' and g.input_mode in ('KEY', 'PAD'))
        or (v_league = 'inst' and g.input_mode in ('AUDIO', 'BOTH', 'MIDI'))
      )
    order by abs(g.score - v_tgt) asc, g.updated_at desc
    limit 8
  )
  select
    n.nickname,
    n.tier_id,
    n.rating,
    n.score,
    n.max_score,
    n.acc,
    n.sd_ms,
    n.bpm,
    n.level,
    n.input_mode,
    n.replay_b64,
    n.note_count,
    n.updated_at,
    v_count as pool_size
  from nearby n
  order by random()
  limit 1;
end;
$$;

-- 2B) Pool Read RPC: searches a sliding window of unseen chart_keys in 1 query filtered by input league!
create or replace function public.get_ghost_from_pool(
  p_chart_keys   text[],
  p_target_score integer default 0,
  p_league       text    default 'all'
)
returns table (
  chart_key  text,
  nickname   text,
  tier_id    text,
  rating     integer,
  score      integer,
  max_score  integer,
  acc        numeric,
  sd_ms      numeric,
  bpm        integer,
  level      integer,
  input_mode text,
  replay_b64 text,
  note_count integer,
  updated_at timestamptz,
  pool_size  integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_tgt    integer := greatest(0, coalesce(p_target_score, 0));
  v_len    integer := coalesce(array_length(p_chart_keys, 1), 0);
  v_league text := lower(btrim(coalesce(p_league, 'all')));
  v_count  integer := 0;
begin
  if v_len < 1 or v_len > 48 then
    return;
  end if;
  if v_league not in ('all', 'tap', 'inst') then
    v_league := 'all';
  end if;

  select count(*)::integer into v_count
  from public.ghost_replays g
  where g.chart_key = any(p_chart_keys)
    and (v_uid is null or g.user_id <> v_uid)
    and (
      v_league = 'all'
      or (v_league = 'tap' and g.input_mode in ('KEY', 'PAD'))
      or (v_league = 'inst' and g.input_mode in ('AUDIO', 'BOTH', 'MIDI'))
    );

  if v_count = 0 then
    return;
  end if;

  return query
  with nearby as (
    select
      g.chart_key,
      g.nickname,
      g.tier_id,
      g.rating,
      g.score,
      g.max_score,
      g.acc,
      g.sd_ms,
      g.bpm,
      g.level,
      g.input_mode,
      g.replay_b64,
      g.note_count,
      g.updated_at
    from public.ghost_replays g
    where g.chart_key = any(p_chart_keys)
      and (v_uid is null or g.user_id <> v_uid)
      and (
        v_league = 'all'
        or (v_league = 'tap' and g.input_mode in ('KEY', 'PAD'))
        or (v_league = 'inst' and g.input_mode in ('AUDIO', 'BOTH', 'MIDI'))
      )
    order by abs(g.score - v_tgt) asc, g.updated_at desc
    limit 12
  )
  select
    n.chart_key,
    n.nickname,
    n.tier_id,
    n.rating,
    n.score,
    n.max_score,
    n.acc,
    n.sd_ms,
    n.bpm,
    n.level,
    n.input_mode,
    n.replay_b64,
    n.note_count,
    n.updated_at,
    v_count as pool_size
  from nearby n
  order by random()
  limit 1;
end;
$$;

-- 3) Write RPC: saves/updates caller's real per-note timing replay (best score wins)
create or replace function public.submit_ghost_replay(
  p_chart_key  text,
  p_nickname   text,
  p_tier_id    text,
  p_rating     integer,
  p_score      integer,
  p_max_score  integer,
  p_acc        numeric,
  p_sd_ms      numeric,
  p_bpm        integer,
  p_level      integer,
  p_input_mode text,
  p_replay_b64 text,
  p_note_count integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid           uuid := auth.uid();
  v_is_anon       boolean := true;
  v_key           text := btrim(coalesce(p_chart_key, ''));
  v_nick          text := btrim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g'));
  v_nick_fallback boolean := false;
  v_tier          text := lower(btrim(coalesce(p_tier_id, 'bronze')));
  v_mode          text := upper(btrim(coalesce(p_input_mode, 'KEY')));
  v_b64           text := btrim(coalesce(p_replay_b64, ''));
  v_prev          public.ghost_replays%rowtype;
  v_found         boolean := false;
  v_is_better     boolean := false;
  v_auth_rp       integer := greatest(0, least(5000, coalesce(p_rating, 500)));
  v_rk_league     text := 'tap';
begin
  if v_uid is null then
    raise exception 'auth_required' using errcode = '42501';
  end if;

  if v_key = '' or length(v_key) > 64 or v_key !~ '^(daily:[0-9]{4}-[0-9]{2}-[0-9]{2}|dailyplus:[0-9]{4}-[0-9]{2}-[0-9]{2}|ranked:((tap|inst):)?(cu|fe|ni|co|ti|ag|pd|au|pt|ir|os|bronze|silver|gold|platinum|master):([0-9]{4}-W[0-9]{2}:[0-9]|[0-9]{4}-[0-9]{2}-[0-9]{2}:[0-9]))$' then
    raise exception 'invalid_chart_key' using errcode = '22023';
  end if;

  -- Official Ranked ghost pool requires a real signed-in account (non-anonymous).
  -- Also pull authoritative RP from ranked_profiles so nobody can spoof high RP on ghosts!
  if v_key like 'ranked:%' then
    select coalesce(u.is_anonymous, true)
    into v_is_anon
    from auth.users u
    where u.id = v_uid;

    if not found or v_is_anon then
      raise exception 'account_required' using errcode = '42501';
    end if;

    v_rk_league := case when v_key like 'ranked:inst:%' then 'inst' else 'tap' end;
    select coalesce(rp.rp, 500)
    into v_auth_rp
    from public.ranked_profiles rp
    where rp.user_id = v_uid and rp.league = v_rk_league;
    if not found then
      v_auth_rp := 500;
    end if;
  end if;

  if v_tier not in ('bronze', 'silver', 'gold', 'platinum', 'master') then
    v_tier := 'bronze';
  end if;

  if v_mode not in ('KEY', 'AUDIO', 'MIDI', 'PAD', 'BOTH') then
    raise exception 'invalid_input_mode' using errcode = '22023';
  end if;

  -- Non-destructive nickname moderation (reuses leaderboard helper)
  if v_nick = '' or length(v_nick) > 16 or not public.is_clean_nickname(v_nick, 16) then
    v_nick := 'Player-' || upper(substr(replace(v_uid::text, '-', ''), 1, 4));
    v_nick_fallback := true;
  end if;

  if p_max_score is null or p_max_score < 100 or p_max_score > 120000 then
    raise exception 'invalid_max_score' using errcode = '22023';
  end if;
  if p_score is null or p_score < 0 or p_score > p_max_score then
    raise exception 'invalid_score' using errcode = '22023';
  end if;
  if p_acc is null or p_acc < 0 or p_acc > 100 then
    raise exception 'invalid_acc' using errcode = '22023';
  end if;
  if p_sd_ms is null or p_sd_ms < 0 or p_sd_ms > 500 then
    raise exception 'invalid_sd' using errcode = '22023';
  end if;
  if p_bpm is null or p_bpm < 40 or p_bpm > 180 then
    raise exception 'invalid_bpm' using errcode = '22023';
  end if;
  if p_level is null or p_level < 1 or p_level > 12 then
    raise exception 'invalid_level' using errcode = '22023';
  end if;
  if p_note_count is null or p_note_count < 1 or p_note_count > 240 then
    raise exception 'invalid_note_count' using errcode = '22023';
  end if;
  if length(v_b64) < 4 or length(v_b64) > 340 or v_b64 !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'invalid_replay_payload' using errcode = '22023';
  end if;

  select * into v_prev
  from public.ghost_replays
  where chart_key = v_key and user_id = v_uid;
  v_found := found;

  -- Per-chart 2-second write cooldown
  if v_found and v_prev.updated_at > now() - interval '2 seconds' then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if not v_found then
    insert into public.ghost_replays (
      chart_key, user_id, nickname, tier_id, rating, score, max_score,
      acc, sd_ms, bpm, level, input_mode, replay_b64, note_count, updated_at
    ) values (
      v_key, v_uid, v_nick, v_tier, v_auth_rp,
      p_score, p_max_score, round(p_acc::numeric, 1), round(p_sd_ms::numeric, 1),
      p_bpm, p_level, v_mode, v_b64, p_note_count, now()
    );
    return jsonb_build_object('saved', true, 'nickname', v_nick, 'nickname_fallback', v_nick_fallback);
  end if;

  v_is_better :=
    (p_score > v_prev.score) or
    (p_score = v_prev.score and p_sd_ms < v_prev.sd_ms);

  if v_is_better then
    update public.ghost_replays
    set
      nickname   = v_nick,
      tier_id    = v_tier,
      rating     = v_auth_rp,
      score      = p_score,
      max_score  = p_max_score,
      acc        = round(p_acc::numeric, 1),
      sd_ms      = round(p_sd_ms::numeric, 1),
      bpm        = p_bpm,
      level      = p_level,
      input_mode = v_mode,
      replay_b64 = v_b64,
      note_count = p_note_count,
      updated_at = now()
    where chart_key = v_key and user_id = v_uid;
    return jsonb_build_object('saved', true, 'nickname', v_nick, 'nickname_fallback', v_nick_fallback);
  end if;

  return jsonb_build_object('saved', false, 'nickname', v_nick, 'nickname_fallback', v_nick_fallback);
end;
$$;

revoke all on function public.get_ghost_opponent(text, integer, text) from public;
grant execute on function public.get_ghost_opponent(text, integer, text) to anon, authenticated;

revoke all on function public.get_ghost_from_pool(text[], integer, text) from public;
grant execute on function public.get_ghost_from_pool(text[], integer, text) to anon, authenticated;

-- Locked to service_role only: clients MUST submit ghosts via `grade-run` Edge Function!
revoke all on function public.submit_ghost_replay(
  text, text, text, integer, integer, integer, numeric, numeric, integer, integer, text, text, integer
) from public, anon, authenticated;
grant execute on function public.submit_ghost_replay(
  text, text, text, integer, integer, integer, numeric, numeric, integer, integer, text, text, integer
) to service_role;

notify pgrst, 'reload schema';
