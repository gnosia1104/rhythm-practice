-- ============================================================================
-- [2/6] Rhythm Sight-Reader — Server-Authoritative Ranked Profiles (v2)
-- ============================================================================
-- Run AFTER [1/6] leaderboard.sql (requires public.is_clean_nickname).
--
-- Security design:
-- 1. Only real authenticated accounts (auth.users.is_anonymous = false, e.g. Google OAuth)
--    can read/write official Ranked RP, wins, losses, and streaks.
-- 2. First login starts cleanly at 500 RP (Ni 3) for both leagues (tap & inst).
-- 3. Official match settlement runs exclusively inside the `grade-run` Edge Function
--    (`service_role`). Direct client execution of `record_ranked_match` is revoked.
-- 4. Zero direct table access for anon/authenticated (RLS enabled, service_role only).
-- ============================================================================

create table if not exists public.ranked_profiles (
  user_id         uuid not null,
  league          text not null,
  nickname        text not null default '',
  rp              integer not null default 500,
  peak_rp         integer not null default 500,
  wins            integer not null default 0,
  losses          integer not null default 0,
  draws           integer not null default 0,
  streak          integer not null default 0,
  best_streak     integer not null default 0,
  ghost_wins      integer not null default 0,
  real_ghost_wins integer not null default 0,
  updated_at      timestamptz not null default now(),
  constraint ranked_profiles_pkey primary key (user_id, league),
  constraint chk_rp_league check (league in ('tap', 'inst')),
  constraint chk_rp_range check (rp >= 0 and rp <= 5000),
  constraint chk_peak_rp_range check (peak_rp >= 0 and peak_rp <= 5000),
  constraint chk_rp_counts check (
    wins >= 0 and losses >= 0 and draws >= 0
    and streak >= 0 and best_streak >= 0
    and ghost_wins >= 0 and real_ghost_wins >= 0
  )
);

create index if not exists idx_ranked_profiles_league_rp
  on public.ranked_profiles (league, rp desc, wins desc, updated_at asc);

alter table public.ranked_profiles enable row level security;

revoke all on table public.ranked_profiles from public, anon, authenticated;
grant all on table public.ranked_profiles to service_role;

-- 1) Read/Initialize caller's official Ranked profiles (tap & inst, fresh 500 RP = Ni 3)
create or replace function public.get_my_ranked_profiles()
returns table (
  league          text,
  nickname        text,
  rp              integer,
  peak_rp         integer,
  wins            integer,
  losses          integer,
  draws           integer,
  streak          integer,
  best_streak     integer,
  ghost_wins      integer,
  real_ghost_wins integer,
  updated_at      timestamptz
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid     uuid := auth.uid();
  v_is_anon boolean := true;
begin
  if v_uid is null then
    raise exception 'account_required' using errcode = '42501';
  end if;

  select coalesce(u.is_anonymous, true)
  into v_is_anon
  from auth.users u
  where u.id = v_uid;

  if not found or v_is_anon then
    raise exception 'account_required' using errcode = '42501';
  end if;

  insert into public.ranked_profiles (user_id, league)
  values (v_uid, 'tap'), (v_uid, 'inst')
  on conflict (user_id, league) do nothing;

  return query
  select
    p.league,
    p.nickname,
    p.rp,
    p.peak_rp,
    p.wins,
    p.losses,
    p.draws,
    p.streak,
    p.best_streak,
    p.ghost_wins,
    p.real_ghost_wins,
    p.updated_at
  from public.ranked_profiles p
  where p.user_id = v_uid
  order by p.league asc;
end;
$$;

-- 2) Authoritative Server-Side Ranked Match Settlement (Elo + Streak Bonus)
create or replace function public.record_ranked_match(
  p_league     text,
  p_nickname   text,
  p_outcome    text,
  p_opp_rating integer,
  p_opp_source text,
  p_chart_key  text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid        uuid := auth.uid();
  v_is_anon    boolean := true;
  v_league     text := lower(btrim(coalesce(p_league, 'tap')));
  v_outcome    text := upper(btrim(coalesce(p_outcome, '')));
  v_src        text := upper(btrim(coalesce(p_opp_source, 'AI')));
  v_opp_rating integer := greatest(0, least(5000, coalesce(p_opp_rating, 500)));
  v_nick       text := btrim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g'));
  v_row        public.ranked_profiles%rowtype;
  v_gap        integer := 0;
  v_elo        integer := 0;
  v_expected   numeric := 0.5;
  v_actual     numeric := 0.0;
  v_raw_delta  integer := 0;
  v_streak_bon integer := 0;
  v_delta      integer := 0;
  v_new_rp     integer := 500;
  v_new_peak   integer := 500;
  v_new_wins   integer := 0;
  v_new_losses integer := 0;
  v_new_draws  integer := 0;
  v_new_streak integer := 0;
  v_new_best   integer := 0;
  v_new_gw     integer := 0;
  v_new_rgw    integer := 0;
begin
  if v_uid is null then
    raise exception 'account_required' using errcode = '42501';
  end if;

  select coalesce(u.is_anonymous, true)
  into v_is_anon
  from auth.users u
  where u.id = v_uid;

  if not found or v_is_anon then
    raise exception 'account_required' using errcode = '42501';
  end if;

  if v_league not in ('tap', 'inst') then
    raise exception 'invalid_league' using errcode = '22023';
  end if;
  if v_outcome not in ('WIN', 'LOSE', 'DRAW') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if v_src not in ('REAL', 'AI', 'FRIEND', 'PB') then
    v_src := 'AI';
  end if;
  if coalesce(btrim(p_chart_key), '') <> ''
     and btrim(p_chart_key) !~ '^ranked:(tap|inst):(cu|fe|ni|co|ti|ag|pd|au|pt|ir|os|bronze|silver|gold|platinum|master):([0-9]{4}-W[0-9]{2}:[0-9]|[0-9]{4}-[0-9]{2}-[0-9]{2}:[0-9])$' then
    raise exception 'invalid_chart_key' using errcode = '22023';
  end if;

  if v_nick = '' or length(v_nick) > 16 or not public.is_clean_nickname(v_nick, 16) then
    v_nick := 'Player-' || upper(substr(replace(v_uid::text, '-', ''), 1, 4));
  end if;

  insert into public.ranked_profiles (user_id, league, nickname)
  values (v_uid, v_league, v_nick)
  on conflict (user_id, league) do nothing;

  select * into v_row
  from public.ranked_profiles
  where user_id = v_uid and league = v_league
  for update;

  -- Prevent rapid console RP farming: a real 4-bar match + 5s scan + count-in takes >= 14s
  if (v_row.wins + v_row.losses + v_row.draws) > 0
     and v_row.updated_at > now() - interval '12 seconds' then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  v_new_wins   := v_row.wins;
  v_new_losses := v_row.losses;
  v_new_draws  := v_row.draws;
  v_new_streak := v_row.streak;
  v_new_best   := v_row.best_streak;
  v_new_gw     := v_row.ghost_wins;
  v_new_rgw    := v_row.real_ghost_wins;

  -- Tiered Elo (mirrors ranked-tiers.js computeRankedRpDelta & grade-run Edge Function):
  --   < 1000 RP (Cu..Ti): gentle asymmetric climb (+22 / -12, streak up to +6, draw +4)
  --   >= 1000 RP (Ag..PM): classic symmetric Elo (K=36 -> even ±18, draw 0, no streak inflation)
  if v_row.rp < 1000 then
    v_opp_rating := greatest(0, least(v_row.rp + 250, v_opp_rating));
    v_gap := v_opp_rating - v_row.rp;
    v_elo := greatest(-6, least(8, round(v_gap::numeric / 50.0)::integer));
    if v_outcome = 'WIN' then
      v_new_wins   := v_row.wins + 1;
      v_new_streak := v_row.streak + 1;
      v_new_best   := greatest(v_row.best_streak, v_new_streak);
      v_streak_bon := least(6, (v_new_streak - 1) * 2);
      v_delta      := greatest(14, least(34, 22 + v_elo + v_streak_bon));
      v_new_gw     := v_row.ghost_wins + 1;
      if v_src in ('REAL', 'FRIEND') then v_new_rgw := v_row.real_ghost_wins + 1; end if;
    elsif v_outcome = 'DRAW' then
      v_new_draws := v_row.draws + 1;
      v_delta     := 4;
    else
      v_new_losses := v_row.losses + 1;
      v_new_streak := 0;
      v_delta      := -greatest(7, least(16, 12 - round(v_elo::numeric / 2.0)::integer));
    end if;
  else
    v_opp_rating := greatest(greatest(0, v_row.rp - 300), least(v_row.rp + 300, v_opp_rating));
    v_expected   := 1.0 / (1.0 + power(10.0, (v_opp_rating - v_row.rp)::numeric / 400.0));
    v_actual     := case when v_outcome = 'WIN' then 1.0 when v_outcome = 'DRAW' then 0.5 else 0.0 end;
    v_raw_delta  := round(36.0 * (v_actual - v_expected))::integer;
    if v_outcome = 'WIN' then
      v_new_wins   := v_row.wins + 1;
      v_new_streak := v_row.streak + 1;
      v_new_best   := greatest(v_row.best_streak, v_new_streak);
      v_delta      := greatest(10, least(26, v_raw_delta));
      v_new_gw     := v_row.ghost_wins + 1;
      if v_src in ('REAL', 'FRIEND') then v_new_rgw := v_row.real_ghost_wins + 1; end if;
    elsif v_outcome = 'DRAW' then
      v_new_draws := v_row.draws + 1;
      v_delta     := greatest(-4, least(4, v_raw_delta));
    else
      v_new_losses := v_row.losses + 1;
      v_new_streak := 0;
      v_delta      := -greatest(10, least(26, -v_raw_delta));
    end if;
  end if;

  v_new_rp   := greatest(0, least(5000, v_row.rp + v_delta));
  v_new_peak := greatest(v_row.peak_rp, v_new_rp);

  update public.ranked_profiles
  set
    nickname        = v_nick,
    rp              = v_new_rp,
    peak_rp         = v_new_peak,
    wins            = v_new_wins,
    losses          = v_new_losses,
    draws           = v_new_draws,
    streak          = v_new_streak,
    best_streak     = v_new_best,
    ghost_wins      = v_new_gw,
    real_ghost_wins = v_new_rgw,
    updated_at      = now()
  where user_id = v_uid and league = v_league;

  return jsonb_build_object(
    'league', v_league,
    'rp', v_new_rp,
    'peak_rp', v_new_peak,
    'rp_delta', v_delta,
    'wins', v_new_wins,
    'losses', v_new_losses,
    'draws', v_new_draws,
    'streak', v_new_streak,
    'best_streak', v_new_best,
    'ghost_wins', v_new_gw,
    'real_ghost_wins', v_new_rgw
  );
end;
$$;

-- 3) Update caller's custom public nickname (never exposes Google real name)
--    Syncs across both ranked_profiles leagues & caller's existing ghost_replays!
create or replace function public.update_ranked_nickname(
  p_nickname text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid     uuid := auth.uid();
  v_is_anon boolean := true;
  v_nick    text := btrim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g'));
begin
  if v_uid is null then
    raise exception 'account_required' using errcode = '42501';
  end if;

  select coalesce(u.is_anonymous, true)
  into v_is_anon
  from auth.users u
  where u.id = v_uid;

  if not found or v_is_anon then
    raise exception 'account_required' using errcode = '42501';
  end if;

  if v_nick = '' or length(v_nick) > 16 or not public.is_clean_nickname(v_nick, 16) then
    raise exception 'invalid_nickname' using errcode = '22023';
  end if;

  insert into public.ranked_profiles (user_id, league, nickname)
  values (v_uid, 'tap', v_nick), (v_uid, 'inst', v_nick)
  on conflict (user_id, league) do update
    set nickname = excluded.nickname,
        updated_at = now();

  -- Also update caller's existing ghost replays so previous runs show the new handle (never real name)
  update public.ghost_replays
  set nickname = v_nick
  where user_id = v_uid;

  return jsonb_build_object('ok', true, 'nickname', v_nick);
end;
$$;

-- 4) Public Read-Only Global Ranked Leaderboard (Top 50 per League: tap / inst)
--    Never exposes user_id/email; returns custom handle + RP + W/L + is_me boolean.
create or replace function public.get_ranked_leaderboard(
  p_league text default 'tap',
  p_limit  integer default 50
)
returns table (
  rank_pos    integer,
  nickname    text,
  rp          integer,
  peak_rp     integer,
  wins        integer,
  losses      integer,
  draws       integer,
  best_streak integer,
  is_me       boolean,
  updated_at  timestamptz
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_league text := case when lower(btrim(coalesce(p_league, 'tap'))) = 'inst' then 'inst' else 'tap' end;
  v_limit  integer := greatest(1, least(50, coalesce(p_limit, 50)));
  v_uid    uuid := auth.uid();
begin
  return query
  select
    row_number() over (order by p.rp desc, p.wins desc, p.updated_at asc)::integer as rank_pos,
    case
      when btrim(coalesce(p.nickname, '')) <> '' then p.nickname
      else 'Player-' || upper(substr(replace(p.user_id::text, '-', ''), 1, 4))
    end as nickname,
    p.rp,
    p.peak_rp,
    p.wins,
    p.losses,
    p.draws,
    p.best_streak,
    (v_uid is not null and p.user_id = v_uid) as is_me,
    p.updated_at
  from public.ranked_profiles p
  where p.league = v_league
    and (p.wins + p.losses + p.draws) > 0
  order by p.rp desc, p.wins desc, p.updated_at asc
  limit v_limit;
end;
$$;

revoke all on function public.get_my_ranked_profiles() from public, anon, authenticated;
grant execute on function public.get_my_ranked_profiles() to authenticated;

-- Locked to service_role only: clients MUST settle Ranked matches via `grade-run` Edge Function!
revoke all on function public.record_ranked_match(text, text, text, integer, text, text) from public, anon, authenticated;
grant execute on function public.record_ranked_match(text, text, text, integer, text, text) to service_role;

revoke all on function public.update_ranked_nickname(text) from public, anon, authenticated;
grant execute on function public.update_ranked_nickname(text) to authenticated;

revoke all on function public.get_ranked_leaderboard(text, integer) from public, anon, authenticated;
grant execute on function public.get_ranked_leaderboard(text, integer) to anon, authenticated;

notify pgrst, 'reload schema';
