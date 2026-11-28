// Ranked Rating & Hybrid 1v1 Ghost Opponent Engine
// 1. Real-Player Ghosts via Supabase RPC (get_ghost_opponent / submit_ghost_replay)
// 2. Official Tier AI Ghosts (cold-start / offline fallback, realistic per-note ms simulation)
// 3. Serverless Friend/Teacher 1v1 Ghost Challenge URLs (?ghost=...) & Local PB Ghosts
import { app, getTimeSig, currentFullSeedCode } from "./state.js";
import { t } from "./i18n.js";
import { getTodayDateStr, decodeFullSeedCode } from "./rhythm.js";
import { getTimingThresholds, computeChartMaxInfo, computeDetailedScore, computeAttackPrecision } from "./scoring.js";
import { copyToClipboard, flashBtnText, buildShareUrl } from "./share-card.js";
import { trackEvent } from "./analytics.js";
import {
  isSupabaseConfigured, getSupabaseClient, ensureSupabaseAuth,
  loadSavedNickname, getPersistentClientId,
} from "./supabase-client.js";

export const RANKED_STORAGE_KEY = "rhythm_ranked_v1";

// 5 Progressive Musical Tiers with anti-abuse minimum difficulty floors
export const RANKED_TIERS = [
  {
    id: "bronze",
    icon: "🥉",
    color: "#b45309",
    minRp: 0,
    nextRp: 1000,
    name: { ko: "브론즈", en: "Bronze", ja: "ブロンズ" },
    spec: { timeSig: "4/4", level: 2, numBars: 4, bpm: 80, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "BronzeBot", sdMs: 34, biasMs: 6, hitRate: 0.88, restErrProb: 0.14 },
  },
  {
    id: "silver",
    icon: "🥈",
    color: "#475569",
    minRp: 1000,
    nextRp: 1400,
    name: { ko: "실버", en: "Silver", ja: "シルバー" },
    spec: { timeSig: "4/4", level: 3, numBars: 8, bpm: 90, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "SilverGroove", sdMs: 25, biasMs: -4, hitRate: 0.93, restErrProb: 0.08 },
  },
  {
    id: "gold",
    icon: "🥇",
    color: "#d97706",
    minRp: 1400,
    nextRp: 1800,
    name: { ko: "골드", en: "Gold", ja: "ゴールド" },
    spec: { timeSig: "4/4", level: 4, numBars: 8, bpm: 100, tripletMode: 1, staccatoOn: false, ghostOn: false },
    ai: { name: "GoldPocket", sdMs: 18, biasMs: 3, hitRate: 0.96, restErrProb: 0.05 },
  },
  {
    id: "platinum",
    icon: "💎",
    color: "#0284c7",
    minRp: 1800,
    nextRp: 2200,
    name: { ko: "플래티넘", en: "Platinum", ja: "プラチナ" },
    spec: { timeSig: "4/4", level: 5, numBars: 8, bpm: 110, tripletMode: 1, staccatoOn: true, ghostOn: false },
    ai: { name: "PlatSync", sdMs: 13, biasMs: -2, hitRate: 0.98, restErrProb: 0.02 },
  },
  {
    id: "master",
    icon: "👑",
    color: "#7c3aed",
    minRp: 2200,
    nextRp: null,
    name: { ko: "포켓 마스터", en: "Pocket Master", ja: "ポケットマスター" },
    spec: { timeSig: "4/4", level: 6, numBars: 8, bpm: 120, tripletMode: 1, staccatoOn: true, ghostOn: true },
    ai: { name: "PocketMaster", sdMs: 9, biasMs: 0, hitRate: 0.995, restErrProb: 0.01 },
  },
];

export const TIER_MAP = new Map(RANKED_TIERS.map((tr) => [tr.id, tr]));

export const rankedState = {
  open: false,
  rp: 500,
  peakRp: 500,
  wins: 0,
  losses: 0,
  draws: 0,
  streak: 0,
  bestStreak: 0,
  ghostWins: 0,
  realGhostWins: 0,
  pbGhosts: {}, // chartKey -> { score, acc, sd, b64, noteCount, date }
  recentKeys: [], // sliding anti-repeat deck (last 10 played ranked chart keys)
  // Active duel state
  isRankedMatch: false,
  rankedChartKey: "",
  rankedTierId: "bronze",
  activeGhost: null, // { source: "REAL"|"FRIEND"|"PB"|"AI", nickname, tierId, rating, score, maxScore, acc, sd, noteErrs: (number|null)[], restErrs, extraHits, cumScores: number[], poolSize }
  lastGhostUrl: "",
  lastLiveUpdateMs: 0,
  matching: false,
};

let cbs = {
  applyRankedChartSpec: () => {},
  loadDailyChallenge: () => {},
  setHitBadge: () => {},
  onUiChange: () => {},
  onRankedAchievements: () => {},
};

function strHash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    let x = (a += 0x6D2B79F5);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRand(rand) {
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

export function getTierForRp(rp = rankedState.rp) {
  const val = Math.max(0, Number(rp) || 0);
  let found = RANKED_TIERS[0];
  for (const tr of RANKED_TIERS) {
    if (val >= tr.minRp) found = tr;
  }
  return found;
}

export function getTierName(tierOrId, lang = null) {
  const tr = typeof tierOrId === "string" ? (TIER_MAP.get(tierOrId) || RANKED_TIERS[0]) : (tierOrId || RANKED_TIERS[0]);
  const l = lang || (document.getElementById("langSelect") ? document.getElementById("langSelect").value : "ko");
  return tr.name[l] || tr.name.en || tr.name.ko;
}

export function getCurrentIsoWeekKey() {
  const d = new Date();
  const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

// Sliding-Window Ranked Chart Pool:
// 8 rolling days × 2 charts/day = 16 active charts per tier (80 charts across 5 tiers!).
// Every day, the 2 oldest charts retire and 2 fresh charts enter automatically.
const SLIDING_POOL_DAYS = 8;
const SLIDING_SLOTS_PER_DAY = 2;

function formatUtcDateOffset(daysAgo = 0) {
  const d = new Date(Date.now() - daysAgo * 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function buildRankedChartSpecForKey(tierId, chartKey) {
  const tier = TIER_MAP.get(tierId) || RANKED_TIERS[0];
  const h = strHash32(chartKey);
  const seed = (h % 0xEFFFFFFF) + 1;
  const r = mulberry32(h ^ 0x9E3779B9);
  const base = tier.spec;
  const bpmJitter = [-5, 0, +5][Math.floor(r() * 3)];
  const bpm = Math.max(60, Math.min(160, base.bpm + bpmJitter));
  let timeSig = "4/4";
  const meterRoll = r();
  if (tier.id === "bronze") {
    timeSig = meterRoll < 0.78 ? "4/4" : "3/4";
  } else if (tier.id === "silver") {
    timeSig = meterRoll < 0.72 ? "4/4" : (meterRoll < 0.88 ? "3/4" : "6/8");
  } else if (tier.id === "gold") {
    timeSig = meterRoll < 0.68 ? "4/4" : (meterRoll < 0.84 ? "3/4" : "6/8");
  } else if (tier.id === "platinum") {
    timeSig = meterRoll < 0.62 ? "4/4" : (meterRoll < 0.76 ? "3/4" : (meterRoll < 0.90 ? "6/8" : "5/4"));
  } else {
    timeSig = meterRoll < 0.56 ? "4/4" : (meterRoll < 0.72 ? "6/8" : (meterRoll < 0.86 ? "5/4" : "3/4"));
  }
  const tripletMode = timeSig === "6/8" ? 0 : base.tripletMode;
  return {
    chartKey,
    seed,
    spec: {
      ...base,
      timeSig,
      bpm,
      tripletMode,
    },
  };
}

export function buildSlidingRankedPool(tierId) {
  const pool = [];
  for (let ago = 0; ago < SLIDING_POOL_DAYS; ago++) {
    const dateStr = formatUtcDateOffset(ago);
    for (let slot = 0; slot < SLIDING_SLOTS_PER_DAY; slot++) {
      const chartKey = `ranked:${tierId}:${dateStr}:${slot}`;
      pool.push(buildRankedChartSpecForKey(tierId, chartKey));
    }
  }
  return pool;
}

export function loadRankedState() {
  try {
    const raw = localStorage.getItem(RANKED_STORAGE_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p && typeof p === "object") {
      rankedState.rp = Math.max(0, Math.min(5000, Math.round(Number(p.rp) ?? 500)));
      rankedState.peakRp = Math.max(rankedState.rp, Math.round(Number(p.peakRp) || rankedState.rp));
      rankedState.wins = Math.max(0, Number(p.wins) || 0);
      rankedState.losses = Math.max(0, Number(p.losses) || 0);
      rankedState.draws = Math.max(0, Number(p.draws) || 0);
      rankedState.streak = Math.max(0, Number(p.streak) || 0);
      rankedState.bestStreak = Math.max(rankedState.streak, Number(p.bestStreak) || 0);
      rankedState.ghostWins = Math.max(0, Number(p.ghostWins) || 0);
      rankedState.realGhostWins = Math.max(0, Number(p.realGhostWins) || 0);
      rankedState.pbGhosts = (p.pbGhosts && typeof p.pbGhosts === "object") ? p.pbGhosts : {};
      rankedState.recentKeys = Array.isArray(p.recentKeys) ? p.recentKeys.slice(-10) : [];
    }
  } catch (_) {}
}

export function saveRankedState() {
  try {
    const keys = Object.keys(rankedState.pbGhosts || {});
    if (keys.length > 24) {
      keys.slice(0, keys.length - 24).forEach((k) => { delete rankedState.pbGhosts[k]; });
    }
    localStorage.setItem(RANKED_STORAGE_KEY, JSON.stringify({
      rp: rankedState.rp,
      peakRp: rankedState.peakRp,
      wins: rankedState.wins,
      losses: rankedState.losses,
      draws: rankedState.draws,
      streak: rankedState.streak,
      bestStreak: rankedState.bestStreak,
      ghostWins: rankedState.ghostWins,
      realGhostWins: rankedState.realGhostWins,
      pbGhosts: rankedState.pbGhosts,
      recentKeys: (rankedState.recentKeys || []).slice(-10),
    }));
  } catch (_) {}
}

// ---------------------------------------------------------------------------
// Compact Base64URL Per-Note Timing Replay Codec (1 byte per note + 2 header)
// Byte 0: restErrs (0..250)
// Byte 1: extraHits (0..250)
// Byte 2..N+1: 255 = miss, else round(clamp(errMs, -125, +125)) + 125 (0..250)
// ---------------------------------------------------------------------------
function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(b64) {
  try {
    const clean = String(b64 || "").trim().replace(/-/g, "+").replace(/_/g, "/");
    if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
    const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
    const bin = atob(clean + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch (_) {
    return null;
  }
}

export function encodeGhostReplayBytes(targets, restErrs = 0, extraHits = 0) {
  const tgts = Array.isArray(targets) ? targets : [];
  const bytes = new Uint8Array(2 + tgts.length);
  bytes[0] = Math.max(0, Math.min(250, Math.round(restErrs || 0)));
  bytes[1] = Math.max(0, Math.min(250, Math.round(extraHits || 0)));
  for (let i = 0; i < tgts.length; i++) {
    const tg = tgts[i];
    if (!tg || !tg.hit || tg.errMs === null || !Number.isFinite(tg.errMs)) {
      bytes[2 + i] = 255;
    } else {
      const clamped = Math.max(-125, Math.min(125, Math.round(tg.errMs)));
      bytes[2 + i] = clamped + 125;
    }
  }
  return bytesToBase64Url(bytes);
}

export function decodeGhostReplayBytes(b64) {
  const bytes = base64UrlToBytes(b64);
  if (!bytes || bytes.length < 3) return null;
  const restErrs = bytes[0];
  const extraHits = bytes[1];
  const noteErrs = [];
  for (let i = 2; i < bytes.length; i++) {
    noteErrs.push(bytes[i] === 255 ? null : (bytes[i] - 125));
  }
  return { restErrs, extraHits, noteErrs };
}

// Compute cumulative ghost score progression across targets of the current phrase
export function buildGhostTimeline(phrase, noteErrs, restErrs = 0, extraHits = 0, overrideFinalScore = null) {
  const tgts = (phrase && phrase.targets) || [];
  const maxInfo = computeChartMaxInfo(phrase);
  const total = tgts.length;
  const cumScores = [];
  let hits = 0;
  const hitErrs = [];
  let runningNotePts = 0;

  const simTargets = tgts.map((tg, i) => {
    const e = i < noteErrs.length ? noteErrs[i] : null;
    const isHit = e !== null && Number.isFinite(e);
    if (isHit) {
      hits += 1;
      hitErrs.push(e);
      const w = (maxInfo.weights && maxInfo.weights[i]) ? maxInfo.weights[i] : 1;
      runningNotePts += w * maxInfo.attackUnitScale * computeAttackPrecision(Math.abs(e), app.bpm);
    }
    cumScores.push(Math.round(runningNotePts));
    return { ...tg, hit: isHit, errMs: isHit ? e : null, missed: !isHit };
  });

  let sd = 0;
  if (hitErrs.length > 1) {
    const mean = hitErrs.reduce((a, b) => a + b, 0) / hitErrs.length;
    sd = Math.sqrt(hitErrs.reduce((s, v) => s + (v - mean) ** 2, 0) / hitErrs.length);
  }
  const acc = total > 0 ? (hits / total) * 100 : 0;
  const simPhrase = { ...phrase, targets: simTargets };
  const simFinal = computeDetailedScore(simPhrase, hits, total, sd, extraHits, restErrs, 0, 0);
  const finalScore = Number.isFinite(overrideFinalScore) && overrideFinalScore >= 0
    ? Math.min(maxInfo.maxScore, Math.round(overrideFinalScore))
    : simFinal.score;
  const lastRaw = cumScores.length ? cumScores[cumScores.length - 1] : 0;
  const scale = lastRaw > 0 ? (finalScore / lastRaw) : 1;
  const scaledCum = cumScores.map((v, idx) => (
    idx === cumScores.length - 1 ? finalScore : Math.min(finalScore, Math.round(v * scale))
  ));

  return {
    hits,
    total,
    acc,
    sd,
    finalScore,
    maxScore: maxInfo.maxScore,
    cumScores: scaledCum,
  };
}

// Generate realistic per-note timing ghost for cold-start / offline fallback
export function buildAiGhostForPhrase(phrase, tierId = "bronze", seedSalt = 0) {
  const tier = TIER_MAP.get(tierId) || RANKED_TIERS[0];
  const tgts = (phrase && phrase.targets) || [];
  const rand = mulberry32(strHash32(`AI:${tier.id}:${phrase?.seed || 1}:${seedSalt}`));
  const noteErrs = tgts.map(() => {
    if (rand() > tier.ai.hitRate) return null;
    const raw = tier.ai.biasMs + gaussianRand(rand) * tier.ai.sdMs;
    return Math.max(-115, Math.min(115, Math.round(raw)));
  });
  const restCount = (phrase && phrase.rests) ? phrase.rests.length : 0;
  let restErrs = 0;
  for (let i = 0; i < restCount; i++) {
    if (rand() < tier.ai.restErrProb) restErrs += 1;
  }
  const tl = buildGhostTimeline(phrase, noteErrs, restErrs, 0);
  return {
    source: "AI",
    nickname: tier.ai.name,
    tierId: tier.id,
    rating: tier.minRp + 150,
    score: tl.finalScore,
    maxScore: tl.maxScore,
    acc: tl.acc,
    sd: tl.sd,
    noteErrs,
    restErrs,
    extraHits: 0,
    cumScores: tl.cumScores,
    poolSize: 0,
  };
}

// Encode/decode shareable Friend/Teacher 1v1 Ghost URL parameter (?ghost=...)
export function buildFriendGhostChallengeUrl() {
  const r = app.lastResult;
  if (!r || !app.phrase || !app.phrase.targets || !app.phrase.targets.length) return "";
  const nick = (loadSavedNickname() || `Player-${getPersistentClientId().slice(-4)}`).slice(0, 14);
  const tier = getTierForRp();
  const restErrs = r.sustainStats ? (r.sustainStats.restErrs || 0) : 0;
  const replayB64 = encodeGhostReplayBytes(app.phrase.targets, restErrs, r.extra || 0);
  const payload = {
    v: 1,
    n: nick,
    t: tier.id,
    r: rankedState.rp,
    s: Math.round(r.score || 0),
    a: Math.round((r.total ? (r.hits / r.total) * 100 : 0) * 10) / 10,
    d: Math.round((r.sd || 0) * 10) / 10,
    b: replayB64,
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  const token = `G1_${bytesToBase64Url(jsonBytes)}`;
  const baseUrl = buildShareUrl();
  const sep = baseUrl.includes("?") ? "&" : "?";
  return `${baseUrl}${sep}ghost=${encodeURIComponent(token)}`;
}

export function parseFriendGhostParam(rawToken) {
  try {
    const s = String(rawToken || "").trim();
    if (!s.startsWith("G1_")) return null;
    const bytes = base64UrlToBytes(s.slice(3));
    if (!bytes) return null;
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (!obj || obj.v !== 1 || typeof obj.b !== "string") return null;
    const decoded = decodeGhostReplayBytes(obj.b);
    if (!decoded || !decoded.noteErrs.length) return null;
    const nick = String(obj.n || "Challenger").trim().replace(/\s+/g, " ").slice(0, 14) || "Challenger";
    const tierId = TIER_MAP.has(obj.t) ? obj.t : "bronze";
    return {
      source: "FRIEND",
      nickname: nick,
      tierId,
      rating: Math.max(0, Math.min(5000, Math.round(Number(obj.r) || 500))),
      score: Math.max(0, Math.round(Number(obj.s) || 0)),
      acc: Math.max(0, Math.min(100, Number(obj.a) || 0)),
      sd: Math.max(0, Math.min(500, Number(obj.d) || 0)),
      noteErrs: decoded.noteErrs,
      restErrs: decoded.restErrs,
      extraHits: decoded.extraHits,
      poolSize: 1,
    };
  } catch (_) {
    return null;
  }
}

export function armFriendGhostFromParam(rawToken) {
  const parsed = parseFriendGhostParam(rawToken);
  if (!parsed || !app.phrase) return false;
  const tl = buildGhostTimeline(app.phrase, parsed.noteErrs, parsed.restErrs, parsed.extraHits, parsed.score);
  rankedState.isRankedMatch = false;
  rankedState.rankedChartKey = "";
  rankedState.activeGhost = {
    ...parsed,
    score: tl.finalScore,
    maxScore: tl.maxScore,
    acc: tl.acc,
    sd: tl.sd,
    cumScores: tl.cumScores,
  };
  renderGhostHud(0, 0, "READY");
  renderRankedUi();
  cbs.setHitBadge(t("ghostFriendArmed", parsed.nickname, tl.finalScore.toLocaleString()), "tight");
  return true;
}

// Compute Supabase chart_key for Daily / Daily+ / Ranked charts
export function getActiveGhostChartKey() {
  if (rankedState.isRankedMatch && rankedState.rankedChartKey) return rankedState.rankedChartKey;
  if (app.dailyDate) return `${app.dailyPlus ? "dailyplus" : "daily"}:${app.dailyDate}`;
  return "";
}

// Fetch Real-Player Ghost from Supabase (0 MAU burn — no signInAnonymously on read! 3s timeout guard)
export async function fetchSupabaseGhostOpponent(chartKey, targetScore = 0) {
  if (!chartKey || !isSupabaseConfigured()) return null;
  try {
    const queryPromise = (async () => {
      const sb = await getSupabaseClient();
      if (!sb) return null;
      const { data, error } = await sb.rpc("get_ghost_opponent", {
        p_chart_key: chartKey,
        p_target_score: Math.max(0, Math.round(targetScore || 0)),
      });
      if (error || !Array.isArray(data) || !data.length) return null;
      return data[0];
    })();
    const timeoutPromise = new Promise((resolve) => window.setTimeout(() => resolve(null), 3000));
    const row = await Promise.race([queryPromise, timeoutPromise]);
    if (!row) return null;
    const decoded = decodeGhostReplayBytes(row.replay_b64);
    if (!decoded || !decoded.noteErrs.length) return null;
    return {
      source: "REAL",
      nickname: String(row.nickname || "Rival").slice(0, 16),
      tierId: TIER_MAP.has(row.tier_id) ? row.tier_id : "bronze",
      rating: Math.max(0, Math.round(Number(row.rating) || 500)),
      score: Math.max(0, Math.round(Number(row.score) || 0)),
      acc: Number(row.acc) || 0,
      sd: Number(row.sd_ms) || 0,
      noteErrs: decoded.noteErrs,
      restErrs: decoded.restErrs,
      extraHits: decoded.extraHits,
      poolSize: Math.max(1, Number(row.pool_size) || 1),
    };
  } catch (_) {
    return null;
  }
}

// Upload caller's real note-by-note timing replay to Supabase on Daily/Ranked finish
async function submitGhostReplayOnline({ chartKey, score, maxScore, acc, sd, bpm, level, inputMode, targets, restErrs, extraHits }) {
  if (!chartKey || !isSupabaseConfigured() || !targets || !targets.length) return;
  try {
    const user = await ensureSupabaseAuth();
    if (!user) return;
    const sb = await getSupabaseClient();
    if (!sb) return;
    const tier = getTierForRp();
    const nick = loadSavedNickname() || `Player-${getPersistentClientId().slice(-4)}`;
    const b64 = encodeGhostReplayBytes(targets, restErrs, extraHits);
    await sb.rpc("submit_ghost_replay", {
      p_chart_key: chartKey,
      p_nickname: nick,
      p_tier_id: tier.id,
      p_rating: rankedState.rp,
      p_score: Math.round(score || 0),
      p_max_score: Math.round(maxScore || 0),
      p_acc: Number((acc || 0).toFixed(1)),
      p_sd_ms: Number((sd || 0).toFixed(1)),
      p_bpm: Math.round(bpm || 80),
      p_level: Math.round(level || 1),
      p_input_mode: String(inputMode || "KEY").toUpperCase(),
      p_replay_b64: b64,
      p_note_count: targets.length,
    });
  } catch (_) {}
}

// Fetch Real-Player Ghost across an entire sliding pool of unseen chart_keys in 1 RPC!
export async function fetchSupabaseGhostFromPool(chartKeys, targetScore = 0) {
  if (!Array.isArray(chartKeys) || !chartKeys.length || !isSupabaseConfigured()) return null;
  try {
    const queryPromise = (async () => {
      const sb = await getSupabaseClient();
      if (!sb) return null;
      const { data, error } = await sb.rpc("get_ghost_from_pool", {
        p_chart_keys: chartKeys.slice(0, 24),
        p_target_score: Math.max(0, Math.round(targetScore || 0)),
      });
      if (error || !Array.isArray(data) || !data.length) return null;
      return data[0];
    })();
    const timeoutPromise = new Promise((resolve) => window.setTimeout(() => resolve(null), 3000));
    const row = await Promise.race([queryPromise, timeoutPromise]);
    if (!row || !row.chart_key) return null;
    const decoded = decodeGhostReplayBytes(row.replay_b64);
    if (!decoded || !decoded.noteErrs.length) return null;
    return {
      chartKey: String(row.chart_key),
      source: "REAL",
      nickname: String(row.nickname || "Rival").slice(0, 16),
      tierId: TIER_MAP.has(row.tier_id) ? row.tier_id : "bronze",
      rating: Math.max(0, Math.round(Number(row.rating) || 500)),
      score: Math.max(0, Math.round(Number(row.score) || 0)),
      acc: Number(row.acc) || 0,
      sd: Number(row.sd_ms) || 0,
      noteErrs: decoded.noteErrs,
      restErrs: decoded.restErrs,
      extraHits: decoded.extraHits,
      poolSize: Math.max(1, Number(row.pool_size) || 1),
    };
  } catch (_) {
    return null;
  }
}

// Start an Official Ranked Match:
// 1. Builds today's 16-chart sliding window (8 rolling days × 2 slots, retires 2 oldest / adds 2 new daily)
// 2. Excludes recently played charts so you ALWAYS sight-read fresh random charts (no memorization!)
// 3. Searches all unseen charts in 1 RPC to maximize real-player ghost matches even with small user count!
export async function startRankedMatch() {
  if (rankedState.matching) return;
  rankedState.matching = true;
  const tier = getTierForRp();
  const pool = buildSlidingRankedPool(tier.id);
  const poolMap = new Map(pool.map((item) => [item.chartKey, item]));
  const recentSet = new Set((rankedState.recentKeys || []).slice(-10));
  let unseen = pool.filter((item) => !recentSet.has(item.chartKey));
  if (!unseen.length) {
    // Played all 16 charts recently — exclude only the last 2 so you never repeat back-to-back
    const lastTwo = new Set((rankedState.recentKeys || []).slice(-2));
    unseen = pool.filter((item) => !lastTwo.has(item.chartKey));
    if (!unseen.length) unseen = pool;
  }

  setRankedMsg(t("rankedMatching"), "var(--accent)");
  renderRankedUi();

  // Rough target score estimate for tier matching before loading final phrase
  const approxScoreByTier = { bronze: 2200, silver: 4800, gold: 6400, platinum: 8200, master: 9600 };
  const targetScore = approxScoreByTier[tier.id] || 4000;

  // Query all unseen pool charts at once for a real-player ghost!
  const poolHit = await fetchSupabaseGhostFromPool(unseen.map((u) => u.chartKey), targetScore);

  let chosenEntry = (poolHit && poolMap.has(poolHit.chartKey))
    ? poolMap.get(poolHit.chartKey)
    : unseen[Math.floor(Math.random() * unseen.length)];

  // Remember chosen chart in anti-repeat deck
  rankedState.recentKeys = [...(rankedState.recentKeys || []).filter((k) => k !== chosenEntry.chartKey), chosenEntry.chartKey].slice(-10);
  saveRankedState();

  rankedState.isRankedMatch = true;
  rankedState.rankedChartKey = chosenEntry.chartKey;
  rankedState.rankedTierId = tier.id;

  // Apply chosen chart's deterministic tier spec (meter, BPM, level, seed)
  cbs.applyRankedChartSpec({ ...chosenEntry.spec, seed: chosenEntry.seed });

  // If pool RPC wasn't deployed yet, try single-chart RPC as graceful fallback
  let onlineGhost = poolHit;
  if (!onlineGhost) {
    const maxInfo = computeChartMaxInfo(app.phrase);
    const fallbackTarget = Math.round(maxInfo.maxScore * (tier.id === "bronze" ? 0.72 : (tier.id === "silver" ? 0.80 : (tier.id === "gold" ? 0.86 : (tier.id === "platinum" ? 0.91 : 0.95)))));
    onlineGhost = await fetchSupabaseGhostOpponent(chosenEntry.chartKey, fallbackTarget);
  }

  let ghost;
  if (onlineGhost && app.phrase && onlineGhost.noteErrs.length === app.phrase.targets.length) {
    const tl = buildGhostTimeline(app.phrase, onlineGhost.noteErrs, onlineGhost.restErrs, onlineGhost.extraHits, onlineGhost.score);
    ghost = { ...onlineGhost, score: tl.finalScore, maxScore: tl.maxScore, acc: tl.acc, sd: tl.sd, cumScores: tl.cumScores };
    setRankedMsg(t("rankedMatchedReal", ghost.nickname, getTierName(ghost.tierId), ghost.score.toLocaleString(), ghost.poolSize), "var(--green)");
  } else {
    ghost = buildAiGhostForPhrase(app.phrase, tier.id, chosenEntry.seed + rankedState.wins + rankedState.losses);
    setRankedMsg(t("rankedMatchedAi", ghost.nickname, getTierName(tier), ghost.score.toLocaleString()), "var(--accent)");
  }

  rankedState.activeGhost = ghost;
  rankedState.matching = false;
  renderGhostHud(0, 0, "READY");
  renderRankedUi();
  cbs.setHitBadge(t("ghostArmedBadge", ghost.nickname, ghost.score.toLocaleString()), "tight");
  trackEvent("ranked_match_armed", { tier: tier.id, source: ghost.source });
}

// Arm a Ghost Opponent on Today's Daily / Daily+ (Real-Player Ghost preferred, else PB / AI!)
export async function armDailyGhostBattle(isPlus = false) {
  if (rankedState.matching) return;
  rankedState.matching = true;
  rankedState.isRankedMatch = false;
  rankedState.rankedChartKey = "";

  if (!app.dailyDate || Boolean(app.dailyPlus) !== Boolean(isPlus)) {
    cbs.loadDailyChallenge(null, Boolean(isPlus));
  }
  const chartKey = `${isPlus ? "dailyplus" : "daily"}:${app.dailyDate || getTodayDateStr()}`;
  setRankedMsg(t("rankedMatching"), "var(--accent)");
  renderRankedUi();

  const maxInfo = computeChartMaxInfo(app.phrase);
  const pb = rankedState.pbGhosts[chartKey];
  const targetScore = pb ? pb.score : Math.round(maxInfo.maxScore * 0.82);
  const onlineGhost = await fetchSupabaseGhostOpponent(chartKey, targetScore);

  let ghost = null;
  if (onlineGhost && app.phrase && onlineGhost.noteErrs.length === app.phrase.targets.length) {
    const tl = buildGhostTimeline(app.phrase, onlineGhost.noteErrs, onlineGhost.restErrs, onlineGhost.extraHits, onlineGhost.score);
    ghost = { ...onlineGhost, score: tl.finalScore, maxScore: tl.maxScore, acc: tl.acc, sd: tl.sd, cumScores: tl.cumScores };
    setRankedMsg(t("rankedMatchedReal", ghost.nickname, getTierName(ghost.tierId), ghost.score.toLocaleString(), ghost.poolSize), "var(--green)");
  } else if (pb && app.phrase) {
    const dec = decodeGhostReplayBytes(pb.b64);
    if (dec && dec.noteErrs.length === app.phrase.targets.length) {
      const tl = buildGhostTimeline(app.phrase, dec.noteErrs, dec.restErrs, dec.extraHits, pb.score);
      ghost = {
        source: "PB",
        nickname: t("ghostPbName"),
        tierId: getTierForRp().id,
        rating: rankedState.rp,
        score: tl.finalScore,
        maxScore: tl.maxScore,
        acc: tl.acc,
        sd: tl.sd,
        noteErrs: dec.noteErrs,
        restErrs: dec.restErrs,
        extraHits: dec.extraHits,
        cumScores: tl.cumScores,
        poolSize: 1,
      };
      setRankedMsg(t("ghostMatchedPb", ghost.score.toLocaleString()), "var(--accent)");
    }
  }
  if (!ghost) {
    const tier = getTierForRp();
    ghost = buildAiGhostForPhrase(app.phrase, tier.id, 99);
    setRankedMsg(t("rankedMatchedAi", ghost.nickname, getTierName(tier), ghost.score.toLocaleString()), "var(--accent)");
  }

  rankedState.activeGhost = ghost;
  rankedState.matching = false;
  renderGhostHud(0, 0, "READY");
  renderRankedUi();
  cbs.setHitBadge(t("ghostArmedBadge", ghost.nickname, ghost.score.toLocaleString()), "tight");
}

export function clearActiveGhost(silent = false) {
  rankedState.activeGhost = null;
  rankedState.isRankedMatch = false;
  rankedState.rankedChartKey = "";
  renderGhostHud(0, 0, "HIDDEN");
  if (!silent) renderRankedUi();
}

// Called when user manually changes chart (New Phrase, Custom, Level, BPM, etc.) outside Ranked setup
export function onPhraseReplacedExternally() {
  if (rankedState.activeGhost || rankedState.isRankedMatch) {
    clearActiveGhost(false);
  }
}

export function computeLivePlayerScoreNow() {
  if (!app.phrase || !app.phrase.targets) return 0;
  const tgts = app.phrase.targets;
  const total = tgts.length;
  let hits = 0;
  const errs = [];
  for (const tg of tgts) {
    if (tg.hit) {
      hits += 1;
      if (tg.errMs !== null) errs.push(tg.errMs);
    }
  }
  let sd = 0;
  if (errs.length > 1) {
    const m = errs.reduce((a, b) => a + b, 0) / errs.length;
    sd = Math.sqrt(errs.reduce((s, e) => s + (e - m) ** 2, 0) / errs.length);
  }
  const restErrs = (app.phrase.rests || []).filter((r) => r.error).length;
  const det = computeDetailedScore(app.phrase, hits, total, sd, app.extraHits, restErrs, app.keyExtraHits, app.audioExtraHits);
  return det.score;
}

export function updateLiveGhostHud(elapsedSec) {
  const g = rankedState.activeGhost;
  if (!g || !app.phrase || !app.phrase.targets) return;
  const nowMs = performance.now();
  if (nowMs - rankedState.lastLiveUpdateMs < 65) return;
  rankedState.lastLiveUpdateMs = nowMs;

  const tgts = app.phrase.targets;
  let ghostScore = 0;
  for (let i = 0; i < tgts.length; i++) {
    const err = i < g.noteErrs.length ? g.noteErrs[i] : null;
    const ghostHitTime = tgts[i].timeSec + (err !== null ? err / 1000 : 0.05);
    if (elapsedSec >= ghostHitTime) {
      ghostScore = g.cumScores[i] ?? ghostScore;
    } else {
      break;
    }
  }
  const myScore = computeLivePlayerScoreNow();
  renderGhostHud(myScore, ghostScore, "PLAY");
}

export function renderGhostHud(myScore = 0, ghostScore = 0, mode = "READY", resultInfo = null) {
  const hud = document.getElementById("ghostHud");
  if (!hud) return;
  const g = rankedState.activeGhost;
  if (!g || mode === "HIDDEN") {
    hud.classList.add("hidden");
    return;
  }
  hud.classList.remove("hidden");

  const maxScore = Math.max(1, g.maxScore || 1000);
  const myPct = Math.max(0, Math.min(100, (myScore / maxScore) * 100));
  const ghShownScore = mode === "READY" ? g.score : ghostScore;
  const ghPct = Math.max(0, Math.min(100, (ghShownScore / maxScore) * 100));

  const srcBadge = g.source === "REAL"
    ? t("ghostSrcReal")
    : (g.source === "FRIEND" ? t("ghostSrcFriend") : (g.source === "PB" ? t("ghostSrcPb") : t("ghostSrcAi")));
  const tierObj = TIER_MAP.get(g.tierId) || RANKED_TIERS[0];

  const myEl = document.getElementById("ghostHudMyScore");
  const oppNameEl = document.getElementById("ghostHudOppName");
  const oppScoreEl = document.getElementById("ghostHudOppScore");
  const srcEl = document.getElementById("ghostHudSrc");
  const deltaEl = document.getElementById("ghostHudDelta");
  const myBar = document.getElementById("ghostHudMyBar");
  const oppBar = document.getElementById("ghostHudOppBar");

  if (myEl) myEl.textContent = mode === "READY" ? t("ghostReadyYou") : `${Math.round(myScore).toLocaleString()} pts`;
  if (oppNameEl) oppNameEl.textContent = `👻 ${g.nickname} (${tierObj.icon})`;
  if (oppScoreEl) oppScoreEl.textContent = `${Math.round(ghShownScore).toLocaleString()} pts`;
  if (srcEl) {
    srcEl.textContent = srcBadge;
    srcEl.className = `ghost-src-pill src-${g.source.toLowerCase()}`;
  }
  if (myBar) myBar.style.width = `${myPct.toFixed(1)}%`;
  if (oppBar) oppBar.style.width = `${ghPct.toFixed(1)}%`;

  if (deltaEl) {
    if (mode === "DONE" && resultInfo) {
      const rpTxt = resultInfo.rpDelta !== null
        ? ` (${resultInfo.rpDelta >= 0 ? "+" : ""}${resultInfo.rpDelta} RP)`
        : "";
      deltaEl.textContent = `${resultInfo.outcomeLabel}${rpTxt}`;
      deltaEl.className = `ghost-delta-pill ${resultInfo.outcome === "WIN" ? "win" : (resultInfo.outcome === "LOSE" ? "lose" : "draw")}`;
    } else if (mode === "READY") {
      deltaEl.textContent = rankedState.isRankedMatch ? t("ghostRankedTag") : "VS";
      deltaEl.className = "ghost-delta-pill ready";
    } else {
      const diff = Math.round(myScore - ghostScore);
      deltaEl.textContent = diff === 0 ? "EVEN" : `${diff > 0 ? "+" : ""}${diff.toLocaleString()}`;
      deltaEl.className = `ghost-delta-pill ${diff > 0 ? "win" : (diff < 0 ? "lose" : "draw")}`;
    }
  }
}

// Called at end of finalizeRun() in main.js
export function handleRankedAndGhostFinish({ score, maxScore, acc, sd, bpm, level, inputMode, targets, restErrs, extraHits }) {
  const chartKey = getActiveGhostChartKey();

  // 1. Save local PB ghost & upload real-player replay to Supabase for Daily / Daily+ / Ranked
  if (chartKey && targets && targets.length) {
    const b64 = encodeGhostReplayBytes(targets, restErrs, extraHits);
    const prevPb = rankedState.pbGhosts[chartKey];
    if (!prevPb || score > prevPb.score || (score === prevPb.score && sd < prevPb.sd)) {
      rankedState.pbGhosts[chartKey] = {
        score: Math.round(score),
        acc: Number(acc.toFixed(1)),
        sd: Number(sd.toFixed(1)),
        b64,
        noteCount: targets.length,
        date: getTodayDateStr(),
      };
      saveRankedState();
    }
    // Async fire-and-forget upload (never blocks UI)
    submitGhostReplayOnline({ chartKey, score, maxScore, acc, sd, bpm, level, inputMode, targets, restErrs, extraHits });
  }

  // Show "Share Ghost Challenge" button on post-run card
  const btnGhostShare = document.getElementById("btnShareGhost");
  if (btnGhostShare) btnGhostShare.classList.remove("hidden");

  // 2. Resolve active Ghost 1v1 Duel + Ranked RP update!
  const g = rankedState.activeGhost;
  if (!g) return null;

  const diff = Math.round(score - g.score);
  const outcome = diff > 15 ? "WIN" : (diff < -15 ? "LOSE" : "DRAW");
  const prevTier = getTierForRp();
  let rpDelta = null;
  let promoted = false;

  if (outcome === "WIN") {
    rankedState.ghostWins += 1;
    if (g.source === "REAL" || g.source === "FRIEND") {
      rankedState.realGhostWins += 1;
    }
  }

  if (rankedState.isRankedMatch) {
    const ratingGap = (g.rating || prevTier.minRp) - rankedState.rp;
    const eloFactor = Math.max(-8, Math.min(12, Math.round(ratingGap / 45)));
    if (outcome === "WIN") {
      rankedState.wins += 1;
      rankedState.streak += 1;
      if (rankedState.streak > rankedState.bestStreak) rankedState.bestStreak = rankedState.streak;
      const streakBonus = Math.min(10, (rankedState.streak - 1) * 3);
      rpDelta = Math.max(18, Math.min(45, 26 + eloFactor + streakBonus));
      rankedState.rp = Math.min(5000, rankedState.rp + rpDelta);
      if (rankedState.rp > rankedState.peakRp) rankedState.peakRp = rankedState.rp;
    } else if (outcome === "DRAW") {
      rankedState.draws += 1;
      rpDelta = 8;
      rankedState.rp = Math.min(5000, rankedState.rp + rpDelta);
      if (rankedState.rp > rankedState.peakRp) rankedState.peakRp = rankedState.rp;
    } else {
      rankedState.losses += 1;
      rankedState.streak = 0;
      rpDelta = -Math.max(8, Math.min(18, 14 - Math.round(eloFactor / 2)));
      // Soft floor at current tier minimum if just promoted or >= 0
      rankedState.rp = Math.max(0, rankedState.rp + rpDelta);
    }
    const nextTier = getTierForRp();
    promoted = nextTier.minRp > prevTier.minRp;
  }

  saveRankedState();
  const curTier = getTierForRp();
  const outcomeLabel = outcome === "WIN"
    ? t("ghostResultWin")
    : (outcome === "LOSE" ? t("ghostResultLose") : t("ghostResultDraw"));

  renderGhostHud(score, g.score, "DONE", { outcome, outcomeLabel, rpDelta });

  if (promoted) {
    setRankedMsg(t("rankedPromotedMsg", `${curTier.icon} ${getTierName(curTier)}`, rankedState.rp), "var(--green)");
  } else if (rpDelta !== null) {
    setRankedMsg(
      t("rankedMatchResultMsg", outcomeLabel, g.nickname, rpDelta >= 0 ? `+${rpDelta}` : `${rpDelta}`, rankedState.rp),
      outcome === "WIN" ? "var(--green)" : (outcome === "DRAW" ? "var(--amber)" : "var(--red)")
    );
  } else {
    setRankedMsg(
      t("ghostCasualResultMsg", outcomeLabel, g.nickname, diff >= 0 ? `+${diff}` : `${diff}`),
      outcome === "WIN" ? "var(--green)" : (outcome === "DRAW" ? "var(--amber)" : "var(--red)")
    );
  }

  cbs.onRankedAchievements({
    outcome,
    ghostSource: g.source,
    rp: rankedState.rp,
    tierId: curTier.id,
    ghostWins: rankedState.ghostWins,
    realGhostWins: rankedState.realGhostWins,
  });

  renderRankedUi();
  trackEvent("ghost_duel_complete", {
    ranked: rankedState.isRankedMatch,
    source: g.source,
    outcome,
    tier: curTier.id,
  });

  return { outcome, rpDelta, promoted, tier: curTier, ghost: g };
}

function setRankedMsg(text, color = "var(--muted)") {
  const el = document.getElementById("rankedMsg");
  if (!el) return;
  el.style.color = color;
  el.textContent = text;
}

export function getRankedSummaryForCard() {
  const tier = getTierForRp();
  return {
    tierId: tier.id,
    icon: tier.icon,
    name: getTierName(tier),
    rp: rankedState.rp,
    wins: rankedState.wins,
    color: tier.color,
  };
}

export function renderRankedUi() {
  const tier = getTierForRp();
  const nextRp = tier.nextRp;
  const pct = nextRp
    ? Math.max(0, Math.min(100, ((rankedState.rp - tier.minRp) / Math.max(1, nextRp - tier.minRp)) * 100))
    : 100;

  const pill = document.getElementById("rankedTierPill");
  if (pill) {
    pill.textContent = `${tier.icon} ${getTierName(tier)} · ${rankedState.rp} RP`;
    pill.style.borderColor = tier.color;
  }
  const badgeBtn = document.getElementById("rankedMenuBadge");
  if (badgeBtn) badgeBtn.textContent = `${tier.icon} ${rankedState.rp}`;

  const fill = document.getElementById("rankedProgressFill");
  if (fill) {
    fill.style.width = `${pct.toFixed(1)}%`;
    fill.style.background = tier.color;
  }
  const nextLbl = document.getElementById("rankedNextLbl");
  if (nextLbl) {
    nextLbl.textContent = nextRp
      ? t("rankedNextTier", nextRp - rankedState.rp, getTierName(RANKED_TIERS[RANKED_TIERS.indexOf(tier) + 1]))
      : t("rankedTopTier");
  }
  const statsEl = document.getElementById("rankedStatsText");
  if (statsEl) {
    statsEl.textContent = t("rankedRecordStats", rankedState.wins, rankedState.losses, rankedState.draws, rankedState.bestStreak, rankedState.ghostWins);
  }
  const specEl = document.getElementById("rankedSpecText");
  if (specEl) {
    const sp = tier.spec;
    const modTag = `${sp.tripletMode ? "T1" : ""}${sp.staccatoOn ? "S" : ""}${sp.ghostOn ? "G" : ""}`;
    specEl.textContent = t("rankedTierSpec", `${tier.icon} ${getTierName(tier)}`, `Lv${sp.level}${modTag}`, sp.bpm, sp.numBars);
  }
  const matchBtn = document.getElementById("btnRankedMatch");
  if (matchBtn) {
    matchBtn.disabled = rankedState.matching;
    matchBtn.textContent = rankedState.matching ? t("rankedMatchingBtn") : t("rankedMatchBtn");
  }
  const clearBtn = document.getElementById("btnGhostClear");
  if (clearBtn) clearBtn.classList.toggle("hidden", !rankedState.activeGhost);
}

export function toggleRankedBar(forceOpen = null) {
  const bar = document.getElementById("rankedBar");
  if (!bar) return;
  const willOpen = forceOpen !== null ? forceOpen : bar.classList.contains("hidden");
  rankedState.open = willOpen;
  bar.classList.toggle("hidden", !willOpen);
  const btn = document.getElementById("btnRanked");
  if (btn) btn.classList.toggle("active", willOpen);
  if (willOpen) renderRankedUi();
  cbs.onUiChange();
}

export function syncRankedLanguage() {
  const setTxt = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  };
  setTxt("btnRankedText", "btnRanked");
  setTxt("lblRankedTitle", "rankedTitle");
  setTxt("btnRankedDailyGhost", "rankedDailyGhostBtn");
  setTxt("btnRankedDailyPlusGhost", "rankedDailyPlusGhostBtn");
  setTxt("btnGhostClear", "ghostClearBtn");
  setTxt("btnShareGhost", "ghostShareBtn");
  if (!rankedState.activeGhost) setRankedMsg(t("rankedIdleMsg"), "var(--muted)");
  renderRankedUi();
  if (rankedState.activeGhost) renderGhostHud(0, rankedState.activeGhost.score, "READY");
}

export function initRanked(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };
  loadRankedState();

  const btnOpen = document.getElementById("btnRanked");
  if (btnOpen) {
    btnOpen.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleRankedBar();
    });
  }
  const btnClose = document.getElementById("btnRankedClose");
  if (btnClose) btnClose.addEventListener("click", () => toggleRankedBar(false));

  const btnMatch = document.getElementById("btnRankedMatch");
  if (btnMatch) {
    btnMatch.addEventListener("click", (e) => {
      e.currentTarget.blur();
      startRankedMatch();
    });
  }
  const btnDailyGhost = document.getElementById("btnRankedDailyGhost");
  if (btnDailyGhost) {
    btnDailyGhost.addEventListener("click", (e) => {
      e.currentTarget.blur();
      armDailyGhostBattle(false);
    });
  }
  const btnDailyPlusGhost = document.getElementById("btnRankedDailyPlusGhost");
  if (btnDailyPlusGhost) {
    btnDailyPlusGhost.addEventListener("click", (e) => {
      e.currentTarget.blur();
      armDailyGhostBattle(true);
    });
  }
  const btnClear = document.getElementById("btnGhostClear");
  if (btnClear) {
    btnClear.addEventListener("click", (e) => {
      e.currentTarget.blur();
      clearActiveGhost();
      setRankedMsg(t("rankedIdleMsg"), "var(--muted)");
    });
  }
  const btnHudDismiss = document.getElementById("btnGhostHudClose");
  if (btnHudDismiss) {
    btnHudDismiss.addEventListener("click", (e) => {
      e.currentTarget.blur();
      clearActiveGhost();
    });
  }
  const btnShareGhost = document.getElementById("btnShareGhost");
  if (btnShareGhost) {
    btnShareGhost.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.blur();
      const url = buildFriendGhostChallengeUrl();
      if (!url) return;
      await copyToClipboard(url);
      trackEvent("ghost_url_shared", { tier: getTierForRp().id });
      flashBtnText(btn, t("btnShareCopied"), () => t("ghostShareBtn"));
      cbs.setHitBadge(t("ghostShareCopiedMsg"), "tight");
    });
  }

  syncRankedLanguage();
}
