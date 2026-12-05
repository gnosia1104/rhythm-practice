// Client Bridge for Stage 2 Server-Authoritative Re-Grading (`grade-run` Edge Function)
// Provides seamless zero-downtime fallback to legacy RPCs when the Edge Function is not yet deployed,
// while strictly respecting active anti-cheat rejections (never falling back on rejected runs).
import { app } from "./state.js";
import {
  SUPABASE_URL, SUPABASE_ANON_KEY, isSupabaseConfigured,
  getSupabaseClient, ensureSupabaseAuth, getSignedInAccount,
} from "./supabase-client.js?v=20261129zf";

const ACTIVE_REJECT_ERRORS = new Set([
  "suspicious_timing",
  "too_fast",
  "chart_not_in_pool",
  "league_mismatch",
  "invalid_board_date",
  "session_invalid_or_used",
  "rate_limited",
  "account_required",
  "invalid_chart_key",
]);

async function getCallerAccessToken(requireRealAccount = false) {
  if (!isSupabaseConfigured()) return null;
  try {
    const sb = await getSupabaseClient();
    if (!sb) return null;
    if (requireRealAccount) {
      const acct = await getSignedInAccount();
      if (!acct || !acct.id) return null;
    } else {
      const user = await ensureSupabaseAuth();
      if (!user || !user.id) return null;
    }
    const { data } = await sb.auth.getSession();
    return (data && data.session && data.session.access_token) ? data.session.access_token : null;
  } catch (_) {
    return null;
  }
}

async function callGradeRunEndpoint(payload, { requireRealAccount = false, timeoutMs = 7000 } = {}) {
  if (!isSupabaseConfigured()) {
    return { ok: false, fallback: true, rejected: false, error: "unconfigured" };
  }
  const token = await getCallerAccessToken(requireRealAccount);
  if (!token) {
    return { ok: false, fallback: true, rejected: false, error: "auth_unavailable" };
  }

  const url = `${SUPABASE_URL.replace(/\/+$/, "")}/functions/v1/grade-run`;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const tid = ctrl ? window.setTimeout(() => ctrl.abort(), timeoutMs) : null;

  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined,
    });

    if (resp.status === 404 || resp.status === 502 || resp.status === 503 || resp.status === 504) {
      return { ok: false, fallback: true, rejected: false, error: `http_${resp.status}` };
    }

    let data = null;
    try {
      data = await resp.json();
    } catch (_) {
      data = null;
    }

    if (resp.ok && data && data.ok) {
      return { ...data, ok: true, fallback: false, rejected: false };
    }

    const errCode = String((data && (data.error || data.message)) || `http_${resp.status}`);
    if (resp.status >= 500 || errCode === "server_misconfigured") {
      return { ok: false, fallback: true, rejected: false, error: errCode };
    }
    if (ACTIVE_REJECT_ERRORS.has(errCode)) {
      return { ok: false, fallback: false, rejected: true, error: errCode, detail: data };
    }
    // Unknown 4xx (e.g. legacy deployment mismatch): safe fallback unless explicitly verified=false
    if (data && data.verified === false) {
      return { ok: false, fallback: false, rejected: true, error: errCode, detail: data };
    }
    return { ok: false, fallback: true, rejected: false, error: errCode };
  } catch (err) {
    // Network / CORS / Edge Function not yet deployed -> graceful fallback
    return { ok: false, fallback: true, rejected: false, error: (err && err.name === "AbortError") ? "timeout" : "network_error" };
  } finally {
    if (tid !== null) window.clearTimeout(tid);
  }
}

export function clearServerGradingSession() {
  app.serverGradingSession = null;
}

export function startServerGradingSession({
  kind,
  chartKey,
  bpm,
  inputMode = "KEY",
  opts = {},
  oppReplayB64 = "",
}) {
  if (!isSupabaseConfigured() || !kind || !chartKey) {
    app.serverGradingSession = null;
    return null;
  }
  const requireReal = kind === "ranked";
  const sessionObj = {
    kind,
    chartKey,
    sessionId: null,
    oppGhost: null,
    fallback: false,
    rejected: false,
    error: null,
    startedAtMs: Date.now(),
    promise: null,
  };

  sessionObj.promise = callGradeRunEndpoint({
    action: "start",
    kind,
    chartKey,
    bpm: Math.round(Number(bpm) || 80),
    inputMode: String(inputMode || "KEY").toUpperCase(),
    opts,
    oppReplayB64: oppReplayB64 || "",
  }, { requireRealAccount: requireReal, timeoutMs: 5500 }).then((res) => {
    if (res && res.ok && res.sessionId) {
      sessionObj.sessionId = res.sessionId;
      sessionObj.oppGhost = res.oppGhost || null;
      return sessionObj;
    }
    sessionObj.fallback = Boolean(res && res.fallback);
    sessionObj.rejected = Boolean(res && res.rejected);
    sessionObj.error = (res && res.error) || "start_failed";
    return sessionObj;
  });

  app.serverGradingSession = sessionObj;
  return sessionObj;
}

export async function submitServerGradingSession({
  expectedKind,
  expectedChartKey,
  events = [],
  restErrIndices = [],
  nickname = "",
  title = "",
}) {
  const sess = app.serverGradingSession;
  app.serverGradingSession = null;
  if (!sess || sess.kind !== expectedKind || sess.chartKey !== expectedChartKey) {
    return { ok: false, fallback: true, rejected: false, error: "no_active_session" };
  }
  try {
    if (sess.promise) await sess.promise;
  } catch (_) {}

  if (sess.rejected) {
    return { ok: false, fallback: false, rejected: true, error: sess.error || "start_rejected" };
  }
  if (!sess.sessionId) {
    return { ok: false, fallback: true, rejected: false, error: sess.error || "no_session_id" };
  }

  return callGradeRunEndpoint({
    action: "submit",
    sessionId: sess.sessionId,
    events: Array.isArray(events) ? events.slice(0, 600) : [],
    restErrIndices: Array.isArray(restErrIndices) ? restErrIndices.slice(0, 200) : [],
    nickname: String(nickname || "").slice(0, 16),
    title: String(title || "").slice(0, 32),
  }, { requireRealAccount: expectedKind === "ranked", timeoutMs: 8000 });
}

export async function forfeitServerRankedSession({
  sessionId = "",
  league = "tap",
  oppRating = 500,
  oppSource = "AI",
  nickname = "",
}) {
  let sid = String(sessionId || "");
  const sess = app.serverGradingSession;
  app.serverGradingSession = null;
  if (!sid && sess && sess.kind === "ranked") {
    try {
      if (sess.promise) await sess.promise;
    } catch (_) {}
    if (sess.sessionId) sid = sess.sessionId;
  }
  return callGradeRunEndpoint({
    action: "forfeit",
    sessionId: sid,
    league: league === "inst" ? "inst" : "tap",
    oppRating: Math.round(Number(oppRating) || 500),
    oppSource: String(oppSource || "AI").toUpperCase(),
    nickname: String(nickname || "").slice(0, 16),
  }, { requireRealAccount: true, timeoutMs: 6000 });
}
