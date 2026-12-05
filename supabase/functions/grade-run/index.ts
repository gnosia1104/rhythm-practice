// Supabase Edge Function: grade-run
// Server-Authoritative Re-Grading for Daily, Daily+, and Official 1v1 Ranked Matches
//
// Security Guarantees:
// 1. Caller JWT is verified via Supabase Auth; Ranked enforces non-anonymous Google account.
// 2. `action: "start"` issues a single-use server nonce (`grading_sessions`), validates chart key
//    against caller's RP pool (Ranked) or ±1 day UTC window (Daily), locks BPM/mods/opponent ghost,
//    and computes `min_duration_ms` from the exact musical duration.
// 3. `action: "submit"` atomically consumes the single-use nonce, verifies wall-clock elapsed time
//    >= min_duration_ms, reconstructs the exact deterministic phrase, re-grades raw note/release
//    timestamps via the shared pure engine, blocks robotic macro timing, and writes authoritatively
//    to `leaderboard_scores`, `ghost_replays`, and `ranked_profiles` via `service_role`.
// 4. `action: "forfeit"` settles mid-match / disconnect forfeits authoritatively on `ranked_profiles`.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildServerChallengeChart,
  regradeRunFromEvents,
  buildServerAiGhost,
} from "./_shared/replay-grader.js";
import {
  ELEMENT_RANKS,
  getDivisionForRpValue,
  getTierForRpValue,
  buildSlidingRankedPool,
} from "./_shared/ranked-tiers.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const VALID_INPUT_MODES = new Set(["KEY", "AUDIO", "MIDI", "PAD", "BOTH"]);
const VALID_TITLES = new Set([
  "first_take", "notes_100", "notes_1000", "notes_5000", "notes_20000", "streak_3",
  "streak_7", "streak_14", "streak_30", "first_key_take", "first_pad_take", "first_audio_take",
  "first_midi_take", "daily_first_clear", "pitch_first_clear", "weak_drill_clear", "weak_beat_overcome", "bias_halved",
  "clean_rest", "s_plus", "human_metro",
  "syncopation_16", "endless_20", "endless_50", "room_win", "ghost_first_win", "ghost_real_win",
  "ranked_first_win", "ranked_streak_3", "ranked_streak_5", "ranked_dual_league", "tier_cobalt", "tier_silver",
  "tier_gold", "tier_platinum", "tier_osmium", "tier_master", "first_d_rank", "chronic_rusher",
  "chronic_dragger", "extra_hit_storm", "sudden_death_quick", "comeback_kid", "room_play", "room_loss",
  "odd_meter_clear", "funk_ghost_pocket", "hidden_433", "hidden_night_owl", "hidden_rest_destroyer", "hidden_one_miss",
  "hidden_speed_demon", "hidden_inner_clock", "hidden_composer", "setting_tweaker", "read_the_manual", "room_silent_wolf",
  "room_chatterbox", "room_procrastinator", "room_soap_mouth", "all_four_inputs", "hidden_chart_shopper", "hidden_peek_demo",
  "hidden_slow_40", "hidden_blind_a", "hidden_night_theme", "hidden_whiplash", "hidden_its_jazz", "hidden_up_to_eleven",
  "hidden_flat_hell", "hidden_clap_13", "hidden_no_swing",
]);

function jsonRes(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function isRealAccount(user: Record<string, unknown> | null): boolean {
  if (!user || !user.id) return false;
  if (user.is_anonymous === true) return false;
  const meta = (user.app_metadata || {}) as Record<string, unknown>;
  if (String(meta.provider || "").toLowerCase() === "anonymous") return false;
  if (Array.isArray(user.identities) && user.identities.length > 0) {
    return user.identities.some((id: Record<string, unknown>) => id && id.provider && id.provider !== "anonymous");
  }
  return Boolean(user.email);
}

function sanitizeOpts(raw: unknown) {
  const o = (raw && typeof raw === "object") ? (raw as Record<string, unknown>) : {};
  const gap = String(o.gapClick || "OFF");
  return {
    soundOn: o.soundOn !== false,
    showBeatNums: Boolean(o.showBeatNums),
    showCursor: Boolean(o.showCursor),
    blindGrade: Boolean(o.blindGrade),
    gapClick: ["OFF", "1+1", "2+2", "1+3"].includes(gap) ? gap : "OFF",
    fadeBeats: Math.max(0, Math.min(2, Math.floor(Number(o.fadeBeats) || 0))),
  };
}

function isDailyDateInWindow(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const targetMs = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(targetMs)) return false;
  const now = new Date();
  const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diffDays = Math.round((targetMs - todayUtcMs) / 86400000);
  return diffDays >= -1 && diffDays <= 1;
}

function leagueForInputMode(mode: string): "tap" | "inst" {
  return (mode === "AUDIO" || mode === "BOTH" || mode === "MIDI") ? "inst" : "tap";
}

async function resolveCleanNickname(admin: ReturnType<typeof createClient>, userId: string, rawNick: unknown) {
  const cleaned = String(rawNick || "").trim().replace(/\s+/g, " ").slice(0, 16);
  const fallback = `Player-${String(userId).replace(/-/g, "").slice(0, 4).toUpperCase()}`;
  if (!cleaned) return { nickname: fallback, sanitized: false };
  try {
    const { data, error } = await admin.rpc("is_clean_nickname", { p_nick: cleaned, p_max_len: 16 });
    if (!error && data === true) return { nickname: cleaned, sanitized: false };
    if (!error && data === false) return { nickname: fallback, sanitized: true };
  } catch (_) {}
  // Fallback basic check if RPC unavailable
  if (/https?:\/\/|www\.|discord\.gg/i.test(cleaned)) return { nickname: fallback, sanitized: true };
  return { nickname: cleaned, sanitized: false };
}

async function getOrCreateRankedProfile(admin: ReturnType<typeof createClient>, userId: string, league: "tap" | "inst", nickname = "") {
  const { data: existing } = await admin
    .from("ranked_profiles")
    .select("*")
    .eq("user_id", userId)
    .eq("league", league)
    .maybeSingle();
  if (existing) return existing;

  const insertRow = {
    user_id: userId,
    league,
    nickname: nickname || "",
    rp: 500,
    peak_rp: 500,
    wins: 0,
    losses: 0,
    draws: 0,
    streak: 0,
    best_streak: 0,
    ghost_wins: 0,
    real_ghost_wins: 0,
  };
  await admin.from("ranked_profiles").upsert(insertRow, { onConflict: "user_id,league", ignoreDuplicates: true });
  const { data: created } = await admin
    .from("ranked_profiles")
    .select("*")
    .eq("user_id", userId)
    .eq("league", league)
    .single();
  return created || insertRow;
}

function computeRankedDelta(row: Record<string, number>, outcome: "WIN" | "LOSE" | "DRAW", oppRating: number, oppSource: string) {
  const curRp = Number(row.rp ?? 500);
  const clampedOpp = Math.max(0, Math.min(curRp + 250, Math.round(oppRating || 500)));
  const gap = clampedOpp - curRp;
  const elo = Math.max(-8, Math.min(12, Math.round(gap / 45)));

  let wins = Number(row.wins || 0);
  let losses = Number(row.losses || 0);
  let draws = Number(row.draws || 0);
  let streak = Number(row.streak || 0);
  let bestStreak = Number(row.best_streak || 0);
  let ghostWins = Number(row.ghost_wins || 0);
  let realGhostWins = Number(row.real_ghost_wins || 0);
  let delta = 0;
  let newRp = curRp;

  if (outcome === "WIN") {
    wins += 1;
    streak += 1;
    bestStreak = Math.max(bestStreak, streak);
    const streakBon = Math.min(10, (streak - 1) * 3);
    delta = Math.max(18, Math.min(45, 26 + elo + streakBon));
    newRp = Math.min(5000, curRp + delta);
    ghostWins += 1;
    if (oppSource === "REAL" || oppSource === "FRIEND") realGhostWins += 1;
  } else if (outcome === "DRAW") {
    draws += 1;
    delta = 8;
    newRp = Math.min(5000, curRp + delta);
  } else {
    losses += 1;
    streak = 0;
    delta = -Math.max(8, Math.min(18, 14 - Math.round(elo / 2)));
    newRp = Math.max(0, curRp + delta);
  }
  const peakRp = Math.max(Number(row.peak_rp ?? 500), newRp);
  return {
    rp: newRp,
    peak_rp: peakRp,
    rp_delta: delta,
    wins,
    losses,
    draws,
    streak,
    best_streak: bestStreak,
    ghost_wins: ghostWins,
    real_ghost_wins: realGhostWins,
  };
}

async function upsertBestGhostReplay(admin: ReturnType<typeof createClient>, row: {
  chart_key: string;
  user_id: string;
  nickname: string;
  tier_id: string;
  rating: number;
  score: number;
  max_score: number;
  acc: number;
  sd_ms: number;
  bpm: number;
  level: number;
  input_mode: string;
  replay_b64: string;
  note_count: number;
}) {
  if (!row.replay_b64 || row.replay_b64.length < 4 || row.replay_b64.length > 340) return false;
  if (row.note_count < 1 || row.note_count > 240 || row.max_score < 100) return false;
  const { data: prev } = await admin
    .from("ghost_replays")
    .select("score, sd_ms")
    .eq("chart_key", row.chart_key)
    .eq("user_id", row.user_id)
    .maybeSingle();

  const isBetter = !prev
    || row.score > Number(prev.score || 0)
    || (row.score === Number(prev.score || 0) && row.sd_ms < Number(prev.sd_ms ?? 999));

  if (!isBetter) return false;
  const { error } = await admin.from("ghost_replays").upsert({
    ...row,
    updated_at: new Date().toISOString(),
  }, { onConflict: "chart_key,user_id" });
  return !error;
}

async function upsertBestLeaderboardScore(admin: ReturnType<typeof createClient>, row: {
  board_key: string;
  user_id: string;
  nickname: string;
  title: string;
  score: number;
  max_score: number;
  bars: number;
  acc: number;
  sd_ms: number;
  rank_grade: string;
  bpm: number;
  level: number;
  input_mode: string;
  engine_ver: string;
}) {
  if (row.score <= 0 || row.max_score < 100) return false;
  const { data: prev } = await admin
    .from("leaderboard_scores")
    .select("score, sd_ms, acc")
    .eq("board_key", row.board_key)
    .eq("user_id", row.user_id)
    .maybeSingle();

  const nowIso = new Date().toISOString();
  if (!prev) {
    const { error } = await admin.from("leaderboard_scores").insert({ ...row, updated_at: nowIso });
    return !error;
  }

  const prevScore = Number(prev.score || 0);
  const prevSd = Number(prev.sd_ms ?? 999);
  const prevAcc = Number(prev.acc || 0);
  const isBetter = row.score > prevScore
    || (row.score === prevScore && row.sd_ms < prevSd)
    || (row.score === prevScore && row.sd_ms === prevSd && row.acc > prevAcc);

  if (isBetter) {
    const { error } = await admin
      .from("leaderboard_scores")
      .update({ ...row, updated_at: nowIso })
      .eq("board_key", row.board_key)
      .eq("user_id", row.user_id);
    return !error;
  }

  // Keep nickname & title fresh even when not beating PB
  await admin
    .from("leaderboard_scores")
    .update({ nickname: row.nickname, title: row.title, updated_at: nowIso })
    .eq("board_key", row.board_key)
    .eq("user_id", row.user_id);
  return true;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonRes({ ok: false, error: "method_not_allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonRes({ ok: false, error: "server_misconfigured" }, 500);
  }

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return jsonRes({ ok: false, error: "auth_required" }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  const user = userData && userData.user ? (userData.user as unknown as Record<string, unknown>) : null;
  if (userErr || !user || !user.id) {
    return jsonRes({ ok: false, error: "invalid_token" }, 401);
  }
  const userId = String(user.id);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch (_) {
    return jsonRes({ ok: false, error: "invalid_json" }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const action = String(body.action || "");

  // ---------------------------------------------------------------------------
  // ACTION 1: START — issue single-use server grading session nonce
  // ---------------------------------------------------------------------------
  if (action === "start") {
    const kind = String(body.kind || "");
    if (!["daily", "dailyplus", "ranked"].includes(kind)) {
      return jsonRes({ ok: false, error: "invalid_kind" }, 400);
    }

    const chartKey = String(body.chartKey || "").trim();
    const rawMode = String(body.inputMode || "KEY").toUpperCase();
    const inputMode = VALID_INPUT_MODES.has(rawMode) ? rawMode : "KEY";
    const league = leagueForInputMode(inputMode);
    const opts = sanitizeOpts(body.opts);

    if (kind === "daily" || kind === "dailyplus") {
      const prefix = kind === "dailyplus" ? "dailyplus:" : "daily:";
      if (!chartKey.startsWith(prefix)) {
        return jsonRes({ ok: false, error: "invalid_chart_key" }, 400);
      }
      const dateStr = chartKey.slice(prefix.length);
      if (!isDailyDateInWindow(dateStr)) {
        return jsonRes({ ok: false, error: "invalid_board_date" }, 400);
      }
      let built;
      try {
        built = buildServerChallengeChart({
          kind,
          boardOrChartKey: chartKey,
          requestedBpm: body.bpm,
        });
      } catch (e) {
        return jsonRes({ ok: false, error: String((e as Error).message || "chart_error") }, 400);
      }

      const minDurationMs = Math.max(3000, Math.round((built.playDurationSec - 1.5) * 1000));
      // Best-effort cleanup of old expired sessions
      await admin.from("grading_sessions").delete().lt("expires_at", new Date(Date.now() - 3600_000).toISOString());

      const { data: inserted, error: insErr } = await admin
        .from("grading_sessions")
        .insert({
          user_id: userId,
          kind,
          chart_key: chartKey,
          league,
          elem_id: "",
          bpm: built.spec.bpm,
          input_mode: inputMode,
          opts_json: opts,
          opp_ghost: null,
          min_duration_ms: minDurationMs,
        })
        .select("id, min_duration_ms")
        .single();

      if (insErr || !inserted) {
        console.error("[grade-run:start:daily] insert failed", insErr);
        return jsonRes({ ok: false, error: "session_create_failed", dbCode: insErr?.code || "" }, 500);
      }
      return jsonRes({
        ok: true,
        sessionId: inserted.id,
        minDurationMs: inserted.min_duration_ms,
        bpm: built.spec.bpm,
      });
    }

    // Ranked match start — requires real Google account (non-anonymous)
    if (!isRealAccount(user)) {
      return jsonRes({ ok: false, error: "account_required" }, 403);
    }

    const parts = chartKey.split(":");
    if (parts.length !== 5 || parts[0] !== "ranked" || (parts[1] !== "tap" && parts[1] !== "inst")) {
      return jsonRes({ ok: false, error: "invalid_chart_key" }, 400);
    }
    const keyLeague = parts[1] as "tap" | "inst";
    if (keyLeague !== league) {
      return jsonRes({ ok: false, error: "league_mismatch" }, 400);
    }

    const profile = await getOrCreateRankedProfile(admin, userId, league);
    const myRp = Number(profile.rp ?? 500);
    const myDiv = getDivisionForRpValue(myRp);
    const myElemIdx = Math.max(0, ELEMENT_RANKS.findIndex((el) => el.id === myDiv.elemId));

    // Validate chartKey is inside caller's authoritative sliding pool (own element or 1-2 elements below)
    const allowedKeys = new Set<string>();
    for (let d = 0; d <= 2; d++) {
      if (myElemIdx - d >= 0) {
        const el = ELEMENT_RANKS[myElemIdx - d];
        for (const item of buildSlidingRankedPool(el.id, league)) {
          allowedKeys.add(item.chartKey);
        }
      }
    }
    if (!allowedKeys.has(chartKey)) {
      return jsonRes({ ok: false, error: "chart_not_in_pool" }, 400);
    }

    let built;
    try {
      built = buildServerChallengeChart({ kind: "ranked", boardOrChartKey: chartKey });
    } catch (e) {
      return jsonRes({ ok: false, error: String((e as Error).message || "chart_error") }, 400);
    }

    // Lock authoritative opponent ghost on server:
    // If client matched a REAL ghost in ghost_replays, verify it directly in DB (by chart_key + replay_b64 + user_id != caller).
    // Otherwise compute deterministic AI ghost with the exact same seedSalt as client!
    let lockedOpp: Record<string, unknown> | null = null;
    const reqOppB64 = typeof body.oppReplayB64 === "string" ? body.oppReplayB64.trim() : "";
    if (reqOppB64 && reqOppB64.length >= 4 && reqOppB64.length <= 340) {
      const { data: realGhostRow } = await admin
        .from("ghost_replays")
        .select("nickname, tier_id, rating, score, max_score, acc, sd_ms")
        .eq("chart_key", chartKey)
        .eq("replay_b64", reqOppB64)
        .neq("user_id", userId)
        .limit(1)
        .maybeSingle();

      if (realGhostRow) {
        lockedOpp = {
          source: "REAL",
          nickname: String(realGhostRow.nickname || "Rival").slice(0, 16),
          rating: Math.max(0, Math.min(5000, Number(realGhostRow.rating || 500))),
          score: Math.max(0, Math.round(Number(realGhostRow.score || 0))),
          maxScore: Math.max(0, Math.round(Number(realGhostRow.max_score || 0))),
        };
      }
    }

    if (!lockedOpp) {
      const seedSalt = Number(profile.wins || 0) + Number(profile.losses || 0);
      const ai = buildServerAiGhost(built.phrase, built.spec, built.elemId || myDiv.elemId, built.seed + seedSalt, inputMode);
      const myElem = ELEMENT_RANKS[myElemIdx];
      lockedOpp = {
        source: "AI",
        nickname: ai.nickname,
        rating: Math.max(myElem.minRp, Math.min(4999, myRp)),
        score: ai.score,
        maxScore: ai.maxScore,
      };
    }

    // Ranked has 5s scan countdown + count-in + 4 bars; keep conservative floor (playDurationSec - 1.5s)
    // so fast clocks never false-reject while instant console attacks are impossible.
    const minDurationMs = Math.max(4000, Math.round((built.playDurationSec - 1.5) * 1000));
    const { data: inserted, error: insErr } = await admin
      .from("grading_sessions")
      .insert({
        user_id: userId,
        kind: "ranked",
        chart_key: chartKey,
        league,
        elem_id: built.elemId || myDiv.elemId,
        bpm: built.spec.bpm,
        input_mode: inputMode,
        opts_json: opts,
        opp_ghost: lockedOpp,
        min_duration_ms: minDurationMs,
      })
      .select("id, min_duration_ms")
      .single();

    if (insErr || !inserted) {
      console.error("[grade-run:start:ranked] insert failed", insErr);
      return jsonRes({ ok: false, error: "session_create_failed", dbCode: insErr?.code || "" }, 500);
    }

    return jsonRes({
      ok: true,
      sessionId: inserted.id,
      minDurationMs: inserted.min_duration_ms,
      oppGhost: lockedOpp,
    });
  }

  // ---------------------------------------------------------------------------
  // ACTION 2: SUBMIT — consume nonce, verify time, re-grade raw events, persist
  // ---------------------------------------------------------------------------
  if (action === "submit") {
    const sessionId = String(body.sessionId || "").trim();
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) {
      return jsonRes({ ok: false, error: "invalid_session_id" }, 400);
    }

    // Atomic single-use session consumption (prevents replay/double-submit races)
    const nowIso = new Date().toISOString();
    const { data: session, error: sessErr } = await admin
      .from("grading_sessions")
      .update({ used_at: nowIso })
      .eq("id", sessionId)
      .eq("user_id", userId)
      .is("used_at", null)
      .gt("expires_at", nowIso)
      .select("*")
      .maybeSingle();

    if (sessErr || !session) {
      return jsonRes({ ok: false, error: "session_invalid_or_used" }, 400);
    }

    const startedMs = Date.parse(String(session.started_at));
    const elapsedMs = Date.now() - startedMs;
    if (!Number.isFinite(startedMs) || elapsedMs < Number(session.min_duration_ms || 3000)) {
      return jsonRes({
        ok: false,
        error: "too_fast",
        elapsedMs,
        requiredMs: Number(session.min_duration_ms || 3000),
      }, 400);
    }

    const kind = String(session.kind);
    const chartKey = String(session.chart_key);
    const inputMode = String(session.input_mode || "KEY");
    const league = (session.league === "inst" ? "inst" : "tap") as "tap" | "inst";
    const opts = sanitizeOpts(session.opts_json);

    let built;
    try {
      built = buildServerChallengeChart({
        kind,
        boardOrChartKey: chartKey,
        elemId: session.elem_id || null,
        requestedBpm: session.bpm,
      });
    } catch (e) {
      return jsonRes({ ok: false, error: String((e as Error).message || "chart_reconstruct_failed") }, 400);
    }

    const events = Array.isArray(body.events) ? body.events : [];
    const restErrIndices = Array.isArray(body.restErrIndices) ? body.restErrIndices : [];
    const graded = regradeRunFromEvents({
      phrase: built.phrase,
      spec: built.spec,
      events,
      restErrIndices,
      inputMode,
      opts,
    });

    if (graded.suspicious) {
      return jsonRes({ ok: false, error: "suspicious_timing", verified: false }, 400);
    }

    const { nickname, sanitized: nicknameSanitized } = await resolveCleanNickname(admin, userId, body.nickname);
    const rawTitle = String(body.title || "").trim().slice(0, 32);
    const cleanTitle = VALID_TITLES.has(rawTitle) ? rawTitle : "";

    // Persist Daily / Daily+ Leaderboard + Ghost Replay
    if (kind === "daily" || kind === "dailyplus") {
      if (graded.score > 0) {
        await upsertBestLeaderboardScore(admin, {
          board_key: chartKey,
          user_id: userId,
          nickname,
          title: cleanTitle,
          score: graded.score,
          max_score: graded.maxScore,
          bars: built.spec.numBars,
          acc: graded.acc,
          sd_ms: graded.sd,
          rank_grade: graded.rank,
          bpm: built.spec.bpm,
          level: built.spec.level,
          input_mode: inputMode,
          engine_ver: graded.engineVer,
        });

        let rating = 500;
        let tierId = "bronze";
        if (isRealAccount(user)) {
          const { data: rpRow } = await admin
            .from("ranked_profiles")
            .select("rp")
            .eq("user_id", userId)
            .eq("league", league)
            .maybeSingle();
          if (rpRow && Number.isFinite(Number(rpRow.rp))) {
            rating = Number(rpRow.rp);
            tierId = getTierForRpValue(rating).id;
          }
        }

        await upsertBestGhostReplay(admin, {
          chart_key: chartKey,
          user_id: userId,
          nickname,
          tier_id: tierId,
          rating,
          score: graded.score,
          max_score: graded.maxScore,
          acc: graded.acc,
          sd_ms: graded.sd,
          bpm: built.spec.bpm,
          level: built.spec.level,
          input_mode: inputMode,
          replay_b64: graded.replayB64,
          note_count: graded.noteCount,
        });
      }

      return jsonRes({
        ok: true,
        verified: true,
        kind,
        nickname,
        nicknameSanitized,
        graded,
      });
    }

    // Persist Official 1v1 Ranked Match + Authoritative RP Settlement + Ghost Replay
    if (!isRealAccount(user)) {
      return jsonRes({ ok: false, error: "account_required" }, 403);
    }

    const profile = await getOrCreateRankedProfile(admin, userId, league, nickname);
    const totalMatches = Number(profile.wins || 0) + Number(profile.losses || 0) + Number(profile.draws || 0);
    if (totalMatches > 0 && profile.updated_at && (Date.now() - Date.parse(String(profile.updated_at))) < 12_000) {
      return jsonRes({ ok: false, error: "rate_limited" }, 429);
    }

    const opp = (session.opp_ghost && typeof session.opp_ghost === "object")
      ? (session.opp_ghost as Record<string, unknown>)
      : { source: "AI", rating: 500, score: 0 };
    const oppScore = Math.max(0, Math.round(Number(opp.score || 0)));
    const oppRating = Math.max(0, Math.min(5000, Math.round(Number(opp.rating || 500))));
    const oppSource = String(opp.source || "AI").toUpperCase();

    const diff = Math.round(graded.score - oppScore);
    const outcome: "WIN" | "LOSE" | "DRAW" = diff > 15 ? "WIN" : (diff < -15 ? "LOSE" : "DRAW");
    const nextStats = computeRankedDelta(profile as Record<string, number>, outcome, oppRating, oppSource);

    const { error: updErr } = await admin
      .from("ranked_profiles")
      .update({
        nickname,
        rp: nextStats.rp,
        peak_rp: nextStats.peak_rp,
        wins: nextStats.wins,
        losses: nextStats.losses,
        draws: nextStats.draws,
        streak: nextStats.streak,
        best_streak: nextStats.best_streak,
        ghost_wins: nextStats.ghost_wins,
        real_ghost_wins: nextStats.real_ghost_wins,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId)
      .eq("league", league);

    if (updErr) {
      console.error("[grade-run:submit:ranked] update failed", updErr);
      return jsonRes({ ok: false, error: "profile_update_failed", dbCode: updErr?.code || "" }, 500);
    }

    const newTierId = getTierForRpValue(nextStats.rp).id;
    await upsertBestGhostReplay(admin, {
      chart_key: chartKey,
      user_id: userId,
      nickname,
      tier_id: newTierId,
      rating: nextStats.rp,
      score: graded.score,
      max_score: graded.maxScore,
      acc: graded.acc,
      sd_ms: graded.sd,
      bpm: built.spec.bpm,
      level: built.spec.level,
      input_mode: inputMode,
      replay_b64: graded.replayB64,
      note_count: graded.noteCount,
    });

    return jsonRes({
      ok: true,
      verified: true,
      kind: "ranked",
      nickname,
      outcome,
      oppScore,
      graded,
      profile: { league, ...nextStats },
    });
  }

  // ---------------------------------------------------------------------------
  // ACTION 3: FORFEIT — authoritative Ranked forfeit (works even after SQL lockdown)
  // ---------------------------------------------------------------------------
  if (action === "forfeit") {
    if (!isRealAccount(user)) {
      return jsonRes({ ok: false, error: "account_required" }, 403);
    }
    const league: "tap" | "inst" = String(body.league || "tap") === "inst" ? "inst" : "tap";
    const sessionId = String(body.sessionId || "").trim();
    let oppRating = Number(body.oppRating || 500);
    let oppSource = String(body.oppSource || "AI").toUpperCase();

    if (/^[0-9a-f-]{36}$/i.test(sessionId)) {
      const { data: session } = await admin
        .from("grading_sessions")
        .update({ used_at: new Date().toISOString() })
        .eq("id", sessionId)
        .eq("user_id", userId)
        .is("used_at", null)
        .select("opp_ghost, league")
        .maybeSingle();
      if (session && session.opp_ghost && typeof session.opp_ghost === "object") {
        const opp = session.opp_ghost as Record<string, unknown>;
        oppRating = Number(opp.rating || oppRating);
        oppSource = String(opp.source || oppSource).toUpperCase();
      }
    }

    const { nickname } = await resolveCleanNickname(admin, userId, body.nickname);
    const profile = await getOrCreateRankedProfile(admin, userId, league, nickname);
    const nextStats = computeRankedDelta(profile as Record<string, number>, "LOSE", oppRating, oppSource);

    await admin
      .from("ranked_profiles")
      .update({
        nickname,
        rp: nextStats.rp,
        peak_rp: nextStats.peak_rp,
        wins: nextStats.wins,
        losses: nextStats.losses,
        draws: nextStats.draws,
        streak: nextStats.streak,
        best_streak: nextStats.best_streak,
        ghost_wins: nextStats.ghost_wins,
        real_ghost_wins: nextStats.real_ghost_wins,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId)
      .eq("league", league);

    return jsonRes({
      ok: true,
      verified: true,
      profile: { league, ...nextStats },
    });
  }

  return jsonRes({ ok: false, error: "unsupported_action" }, 400);
});
