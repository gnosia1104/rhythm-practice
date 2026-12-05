-- ============================================================================
-- [5/6] Rhythm Sight-Reader — Hardened Google-Account Cloud Save Sync
-- ============================================================================
-- Run AFTER [2/6] ranked_profiles.sql.
--
-- Security guarantees:
-- 1. Real Google/OAuth accounts ONLY (auth.users.is_anonymous = false).
--    Anonymous sessions are strictly rejected (account_required).
-- 2. Zero direct table access: RLS enabled + all direct grants revoked.
-- 3. Zero IDOR: both RPCs operate strictly on auth.uid() (no p_user_id arg).
-- 4. Server-side key allowlist: stores ONLY the 6 game-progress keys
--    (achievements, history, endless, rush[legacy compat], daily, diag). Never stores PII,
--    emails, tokens, or authoritative Ranked RP (which lives in ranked_profiles).
-- 5. Hard DoS limits: 48 KB max payload per user + 3-second write cooldown.
-- ============================================================================

create table if not exists public.user_cloud_saves (
  user_id    uuid        primary key,
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint chk_ucs_is_obj  check (jsonb_typeof(data) = 'object'),
  constraint chk_ucs_max_len check (octet_length(data::text) <= 49152)
);

alter table public.user_cloud_saves enable row level security;
revoke all on table public.user_cloud_saves from public, anon, authenticated;
grant all on table public.user_cloud_saves to service_role;

-- 1) Read caller's own cloud save (real non-anonymous account only)
create or replace function public.get_my_cloud_save()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid     uuid := auth.uid();
  v_is_anon boolean := true;
  v_data    jsonb;
  v_upd     timestamptz;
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

  select s.data, s.updated_at
  into v_data, v_upd
  from public.user_cloud_saves s
  where s.user_id = v_uid;

  if not found then
    return jsonb_build_object('exists', false, 'data', '{}'::jsonb, 'updated_at', null);
  end if;

  return jsonb_build_object('exists', true, 'data', v_data, 'updated_at', v_upd);
end;
$$;

-- 2) Save caller's own cloud save (strict allowlist + 48KB cap + 3s cooldown)
create or replace function public.save_my_cloud_save(
  p_data jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid      uuid := auth.uid();
  v_is_anon  boolean := true;
  v_clean    jsonb := '{}'::jsonb;
  v_last_upd timestamptz;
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

  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  -- Strict server-side top-level key allowlist (strips any unexpected keys / PII)
  if p_data ? 'achievements' and jsonb_typeof(p_data->'achievements') = 'object' then
    v_clean := v_clean || jsonb_build_object('achievements', p_data->'achievements');
  end if;
  if p_data ? 'history' and jsonb_typeof(p_data->'history') = 'array' then
    v_clean := v_clean || jsonb_build_object('history', p_data->'history');
  end if;
  if p_data ? 'endless' and jsonb_typeof(p_data->'endless') = 'object' then
    v_clean := v_clean || jsonb_build_object('endless', p_data->'endless');
  end if;
  if p_data ? 'rush' and jsonb_typeof(p_data->'rush') = 'object' then
    v_clean := v_clean || jsonb_build_object('rush', p_data->'rush');
  end if;
  if p_data ? 'daily' and jsonb_typeof(p_data->'daily') = 'object' then
    v_clean := v_clean || jsonb_build_object('daily', p_data->'daily');
  end if;
  if p_data ? 'diag' and jsonb_typeof(p_data->'diag') = 'object' then
    v_clean := v_clean || jsonb_build_object('diag', p_data->'diag');
  end if;

  if octet_length(v_clean::text) > 49152 then
    raise exception 'payload_too_large' using errcode = '22023';
  end if;

  -- Per-user 3-second write cooldown against rapid flooding
  select s.updated_at into v_last_upd
  from public.user_cloud_saves s
  where s.user_id = v_uid
  for update;

  if v_last_upd is not null and v_last_upd > (now() - interval '3 seconds') then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.user_cloud_saves (user_id, data, updated_at)
  values (v_uid, v_clean, now())
  on conflict (user_id) do update
    set data = excluded.data,
        updated_at = now();

  return jsonb_build_object('ok', true, 'bytes', octet_length(v_clean::text), 'updated_at', now());
end;
$$;

revoke all on function public.get_my_cloud_save() from public, anon, authenticated;
grant execute on function public.get_my_cloud_save() to authenticated;

revoke all on function public.save_my_cloud_save(jsonb) from public, anon, authenticated;
grant execute on function public.save_my_cloud_save(jsonb) to authenticated;

notify pgrst, 'reload schema';
