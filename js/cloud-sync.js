// Security-Hardened Cloud Save Sync for Google-Signed-In Accounts
// Syncs ONLY non-PII game progress across PC & mobile:
//   - achievements (unlocked map, equippedTitleId, totalHits, totalTakes, streak, lastPlayDate)
//   - history (Recent Practice Log, max 20 sanitized entries)
//   - endless (Endless & Sudden Death best survived bars)
//   - rush (BPM Rush peak BPM & rounds)
//   - daily (Daily & Daily+ completion dates/scores, max 60 recent entries)
//   - diag (Personal Performance Analytics buckets & 60-run trend)
//
// Security guarantees:
// 1. NEVER reads or syncs auth tokens, emails, Google real names, device audio latency, or Ranked RP.
// 2. Shared-browser account isolation: tracks `rhythm_cloud_owner_uid` so signing into a DIFFERENT
//    Google account on the same browser NEVER merges the previous user's local records into the new account!
// 3. Strict schema sanitization on both upload & download (prototype-pollution & XSS safe).
import { isSupabaseConfigured, getSupabaseClient } from "./supabase-client.js?v=20261129zf";
import { ACHIEVEMENTS } from "./achievements.js?v=20261206a";

const OWNER_UID_KEY = "rhythm_cloud_owner_uid_v1";
const ACH_KEY = "rhythm_practice_achievements_v1";
const HIST_KEY = "rhythm_practice_history_v1";
const ENDLESS_KEY = "rhythm_practice_endless_best_v1";
const SD_KEY = "rhythm_practice_sd_best_v1";
const RUSH_KEY = "rhythm_practice_rush_best";
const DIAG_KEY = "rhythm_diag_v1";

const VALID_ACH_IDS = new Set(ACHIEVEMENTS.map((a) => a.id));
const VALID_TS = new Set(["4/4", "3/4", "2/4", "5/4", "6/4", "7/4", "6/8", "9/8", "12/8"]);
const VALID_RANKS = new Set(["S+", "S", "A", "B", "C", "D"]);
const VALID_RANK_CLS = new Set(["rank-sp", "rank-s", "rank-a", "rank-b", "rank-c", "rank-d"]);
const VALID_MODES = new Set(["KEY", "AUDIO", "MIDI", "PAD", "BOTH"]);
const SUB_KEYS = ["beat", "e", "and", "a", "tri"];
const BEAT_KEYS = ["b1", "b2", "b3", "b4", "b5"];
const BAR4_KEYS = ["m1", "m2", "m3", "m4"];
const SECTION_KEYS = ["intro", "verse", "bridge", "outro"];
const BAND_KEYS = ["slow", "mid", "fast", "max"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAILY_STORAGE_RE = /^rhythm_practice_(daily|dailyplus)_(\d{4}-\d{2}-\d{2})$/;
const DAILY_CLOUD_RE = /^(daily|dailyplus)_(\d{4}-\d{2}-\d{2})$/;

let activeAccountId = null;
let pushTimerId = null;
let pushInFlight = false;
let lastPushMs = 0;

function clampNum(v, min, max, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanStr(v, maxLen = 64) {
  return String(v ?? "").replace(/[<>'"`]/g, "").trim().slice(0, maxLen);
}

function readJson(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

const VALID_HELP_KEYS = new Set(["audio", "ranked", "shortcuts", "grading", "guide"]);
const VALID_WEAK_BEAT_KEYS = new Set(["b1", "b2", "b3", "b4", "b5", "sub:beat", "sub:e", "sub:and", "sub:a", "sub:tri"]);

export function sanitizeAchievementsData(raw) {
  const out = {
    unlocked: {},
    equippedTitleId: "",
    totalHits: 0,
    totalTakes: 0,
    streak: 0,
    lastPlayDate: "",
    settingTweaks: 0,
    openedHelps: [],
    weakBeatsSeen: [],
    baselineBiasMs: 0,
  };
  if (!raw || typeof raw !== "object") return out;
  if (raw.unlocked && typeof raw.unlocked === "object") {
    for (const id of Object.keys(raw.unlocked)) {
      if (!VALID_ACH_IDS.has(id)) continue;
      const d = String(raw.unlocked[id] || "").trim();
      if (DATE_RE.test(d)) out.unlocked[id] = d;
    }
  }
  const eq = String(raw.equippedTitleId || "").trim();
  if (VALID_ACH_IDS.has(eq) && out.unlocked[eq]) out.equippedTitleId = eq;
  out.totalHits = Math.floor(clampNum(raw.totalHits, 0, 10000000, 0));
  out.totalTakes = Math.floor(clampNum(raw.totalTakes, 0, 1000000, 0));
  out.streak = Math.floor(clampNum(raw.streak, 0, 3650, 0));
  const lp = String(raw.lastPlayDate || "").trim();
  if (DATE_RE.test(lp)) out.lastPlayDate = lp;
  out.settingTweaks = Math.floor(clampNum(raw.settingTweaks, 0, 9999, 0));
  if (Array.isArray(raw.openedHelps)) {
    out.openedHelps = [...new Set(raw.openedHelps.filter((k) => VALID_HELP_KEYS.has(k)))];
  }
  if (Array.isArray(raw.weakBeatsSeen)) {
    out.weakBeatsSeen = [...new Set(raw.weakBeatsSeen.filter((k) => VALID_WEAK_BEAT_KEYS.has(k)))];
  }
  out.baselineBiasMs = Number(clampNum(raw.baselineBiasMs, 0, 500, 0).toFixed(1));
  return out;
}

export function sanitizeHistoryArray(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const rankStr = String(item.rank || "").trim();
    const cleanRank = (VALID_RANKS.has(rankStr) || /^\d{1,4}B$/.test(rankStr)) ? rankStr : "C";
    const clsStr = String(item.rankCls || "").trim();
    const cleanCls = VALID_RANK_CLS.has(clsStr) ? clsStr : "rank-b";
    const tsStr = String(item.ts || "4/4").trim();
    const modeStr = String(item.mode || "KEY").toUpperCase().trim();
    const row = {
      take: Math.floor(clampNum(item.take, 1, 1000000, out.length + 1)),
      lv: Math.floor(clampNum(item.lv, 1, 12, 1)),
      ts: VALID_TS.has(tsStr) ? tsStr : "4/4",
      bars: Math.floor(clampNum(item.bars, 1, 2000, 4)),
      bpm: Math.floor(clampNum(item.bpm, 40, 240, 60)),
      mode: VALID_MODES.has(modeStr) ? modeStr : "KEY",
      hits: Math.floor(clampNum(item.hits, 0, 10000, 0)),
      total: Math.floor(clampNum(item.total, 0, 10000, 0)),
      acc: Number(clampNum(item.acc, 0, 100, 0).toFixed(1)),
      tight: Math.floor(clampNum(item.tight, 0, 10000, 0)),
      mean: Number(clampNum(item.mean, -500, 500, 0).toFixed(1)),
      sd: Number(clampNum(item.sd, 0, 500, 0).toFixed(1)),
      extra: Math.floor(clampNum(item.extra, 0, 5000, 0)),
      restErrs: Math.floor(clampNum(item.restErrs, 0, 5000, 0)),
      susOk: Math.floor(clampNum(item.susOk, 0, 5000, 0)),
      susTotal: Math.floor(clampNum(item.susTotal, 0, 5000, 0)),
      score: Math.floor(clampNum(item.score, 0, 500000, 0)),
      maxScore: Math.floor(clampNum(item.maxScore, 0, 500000, 0)),
      rank: cleanRank,
      rankCls: cleanCls,
      tripletMode: Math.floor(clampNum(item.tripletMode, 0, 2, 0)),
      staccato: Boolean(item.staccato),
      ghost: Boolean(item.ghost),
      daily: Boolean(item.daily),
      dailyPlus: Boolean(item.dailyPlus),
      custom: Boolean(item.custom),
      endless: Boolean(item.endless),
      pitchFree: Boolean(item.pitchFree),
      soundOn: item.soundOn !== false,
      showBeatNums: Boolean(item.showBeatNums),
      showCursor: Boolean(item.showCursor),
      blindGrade: Boolean(item.blindGrade),
      fadeBeats: Math.floor(clampNum(item.fadeBeats, 0, 2, 0)),
      rushOn: Boolean(item.rushOn),
      gapClick: ["OFF", "1+1", "2+2", "1+3"].includes(item.gapClick) ? item.gapClick : "OFF",
      fullSeed: cleanStr(item.fullSeed || "", 120),
      dailyDate: DATE_RE.test(String(item.dailyDate || "")) ? String(item.dailyDate) : "",
    };
    out.push(row);
  }
  return out;
}

export function sanitizeEndlessData(raw) {
  return {
    bestBars: Math.floor(clampNum(raw && raw.bestBars, 0, 9999, 0)),
    sdBestBars: Math.floor(clampNum(raw && raw.sdBestBars, 0, 9999, 0)),
  };
}

export function sanitizeRushData(raw) {
  return {
    peakBpm: Math.floor(clampNum(raw && raw.peakBpm, 0, 240, 0)),
    rounds: Math.floor(clampNum(raw && raw.rounds, 0, 999, 0)),
  };
}

export function sanitizeDailyMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  const validKeys = Object.keys(raw).filter((k) => DAILY_CLOUD_RE.test(k)).sort().slice(-60);
  for (const k of validKeys) {
    const v = raw[k];
    if (!v || typeof v !== "object") continue;
    out[k] = {
      acc: Math.round(clampNum(v.acc, 0, 100, 0)),
      tight: Math.floor(clampNum(v.tight, 0, 500, 0)),
    };
  }
  return out;
}

function sanitizeDiagBucket(b) {
  return {
    hits: Math.floor(clampNum(b && b.hits, 0, 1000000, 0)),
    misses: Math.floor(clampNum(b && b.misses, 0, 1000000, 0)),
    tight: Math.floor(clampNum(b && b.tight, 0, 1000000, 0)),
    sumErr: Number(clampNum(b && b.sumErr, -50000000, 50000000, 0).toFixed(1)),
    sumSq: Number(clampNum(b && b.sumSq, 0, 1e11, 0).toFixed(1)),
    restTotal: Math.floor(clampNum(b && b.restTotal, 0, 1000000, 0)),
    restErrs: Math.floor(clampNum(b && b.restErrs, 0, 1000000, 0)),
  };
}

export function sanitizeDiagData(raw) {
  const subs = {};
  for (const k of SUB_KEYS) subs[k] = sanitizeDiagBucket(raw && raw.subs && raw.subs[k]);
  const beats = {};
  for (const k of BEAT_KEYS) beats[k] = sanitizeDiagBucket(raw && raw.beats && raw.beats[k]);
  const bar4 = {};
  for (const k of BAR4_KEYS) bar4[k] = sanitizeDiagBucket(raw && raw.bar4 && raw.bar4[k]);
  const sections = {};
  for (const k of SECTION_KEYS) sections[k] = sanitizeDiagBucket(raw && raw.sections && raw.sections[k]);
  const bands = {};
  for (const k of BAND_KEYS) bands[k] = sanitizeDiagBucket(raw && raw.bands && raw.bands[k]);
  const trend = [];
  if (raw && Array.isArray(raw.trend)) {
    for (const pt of raw.trend.slice(-60)) {
      if (!pt || typeof pt !== "object") continue;
      const d = String(pt.date || "").trim();
      const row = {
        acc: Number(clampNum(pt.acc, 0, 100, 0).toFixed(1)),
        sd: Number(clampNum(pt.sd, 0, 500, 0).toFixed(1)),
        mean: Number(clampNum(pt.mean, -500, 500, 0).toFixed(1)),
        bpm: Math.floor(clampNum(pt.bpm, 40, 240, 60)),
        lv: Math.floor(clampNum(pt.lv, 1, 12, 1)),
      };
      if (DATE_RE.test(d)) row.date = d;
      trend.push(row);
    }
  }
  return {
    runs: Math.floor(clampNum(raw && raw.runs, 0, 1000000, 0)),
    totalNotes: Math.floor(clampNum(raw && raw.totalNotes, 0, 10000000, 0)),
    subs,
    beats,
    bar4,
    sections,
    bands,
    trend,
  };
}

export function collectLocalCloudPayload() {
  const daily = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const m = k && k.match(DAILY_STORAGE_RE);
      if (!m) continue;
      const val = readJson(k);
      if (val) daily[`${m[1]}_${m[2]}`] = val;
    }
  } catch (_) {}

  return {
    achievements: sanitizeAchievementsData(readJson(ACH_KEY)),
    history: sanitizeHistoryArray(readJson(HIST_KEY)),
    endless: sanitizeEndlessData({
      bestBars: Number(localStorage.getItem(ENDLESS_KEY) || "0"),
      sdBestBars: Number(localStorage.getItem(SD_KEY) || "0"),
    }),
    rush: sanitizeRushData(readJson(RUSH_KEY)),
    daily: sanitizeDailyMap(daily),
    diag: sanitizeDiagData(readJson(DIAG_KEY)),
  };
}

export function mergeCloudPayloads(localRaw, cloudRaw) {
  const loc = {
    achievements: sanitizeAchievementsData(localRaw && localRaw.achievements),
    history: sanitizeHistoryArray(localRaw && localRaw.history),
    endless: sanitizeEndlessData(localRaw && localRaw.endless),
    rush: sanitizeRushData(localRaw && localRaw.rush),
    daily: sanitizeDailyMap(localRaw && localRaw.daily),
    diag: sanitizeDiagData(localRaw && localRaw.diag),
  };
  const cld = {
    achievements: sanitizeAchievementsData(cloudRaw && cloudRaw.achievements),
    history: sanitizeHistoryArray(cloudRaw && cloudRaw.history),
    endless: sanitizeEndlessData(cloudRaw && cloudRaw.endless),
    rush: sanitizeRushData(cloudRaw && cloudRaw.rush),
    daily: sanitizeDailyMap(cloudRaw && cloudRaw.daily),
    diag: sanitizeDiagData(cloudRaw && cloudRaw.diag),
  };

  // Achievements: union of unlocked dates (earliest date wins), max counters
  const mergedUnlocked = { ...cld.achievements.unlocked };
  for (const [id, d] of Object.entries(loc.achievements.unlocked)) {
    if (!mergedUnlocked[id] || d < mergedUnlocked[id]) mergedUnlocked[id] = d;
  }
  const eq = loc.achievements.equippedTitleId || cld.achievements.equippedTitleId || "";
  const achievements = {
    unlocked: mergedUnlocked,
    equippedTitleId: mergedUnlocked[eq] ? eq : "",
    totalHits: Math.max(loc.achievements.totalHits, cld.achievements.totalHits),
    totalTakes: Math.max(loc.achievements.totalTakes, cld.achievements.totalTakes),
    streak: Math.max(loc.achievements.streak, cld.achievements.streak),
    lastPlayDate: (loc.achievements.lastPlayDate >= cld.achievements.lastPlayDate)
      ? loc.achievements.lastPlayDate
      : cld.achievements.lastPlayDate,
    settingTweaks: Math.max(loc.achievements.settingTweaks, cld.achievements.settingTweaks),
    openedHelps: [...new Set([...loc.achievements.openedHelps, ...cld.achievements.openedHelps])],
    weakBeatsSeen: [...new Set([...loc.achievements.weakBeatsSeen, ...cld.achievements.weakBeatsSeen])],
    baselineBiasMs: Math.max(loc.achievements.baselineBiasMs, cld.achievements.baselineBiasMs),
  };

  // History: merge unique runs (dedup by signature), newest up to 20
  const seen = new Set();
  const history = [];
  const sigOf = (h) => `${h.fullSeed}|${h.score}|${h.bpm}|${h.hits}/${h.total}|${h.mean}|${h.sd}`;
  for (const h of [...loc.history, ...cld.history]) {
    const s = sigOf(h);
    if (seen.has(s)) continue;
    seen.add(s);
    history.push(h);
    if (history.length >= 20) break;
  }

  // Endless & Rush: max of both
  const endless = {
    bestBars: Math.max(loc.endless.bestBars, cld.endless.bestBars),
    sdBestBars: Math.max(loc.endless.sdBestBars, cld.endless.sdBestBars),
  };
  const rush = {
    peakBpm: Math.max(loc.rush.peakBpm, cld.rush.peakBpm),
    rounds: Math.max(loc.rush.rounds, cld.rush.rounds),
  };

  // Daily: union of dates, best acc/tight per date
  const daily = { ...cld.daily };
  for (const [k, v] of Object.entries(loc.daily)) {
    const p = daily[k];
    if (!p || v.acc > p.acc || (v.acc === p.acc && v.tight > p.tight)) {
      daily[k] = v;
    }
  }

  // Diagnostics: pick whichever snapshot has more recorded notes/runs (avoids double-counting!)
  const diag = (cld.diag.totalNotes > loc.diag.totalNotes || cld.diag.runs > loc.diag.runs)
    ? cld.diag
    : loc.diag;

  return {
    achievements,
    history,
    endless,
    rush,
    daily: sanitizeDailyMap(daily),
    diag,
  };
}

export function applyCloudPayloadToLocal(payload, clearMissingDaily = false) {
  const clean = {
    achievements: sanitizeAchievementsData(payload && payload.achievements),
    history: sanitizeHistoryArray(payload && payload.history),
    endless: sanitizeEndlessData(payload && payload.endless),
    rush: sanitizeRushData(payload && payload.rush),
    daily: sanitizeDailyMap(payload && payload.daily),
    diag: sanitizeDiagData(payload && payload.diag),
  };
  try {
    localStorage.setItem(ACH_KEY, JSON.stringify(clean.achievements));
    localStorage.setItem(HIST_KEY, JSON.stringify(clean.history));
    localStorage.setItem(ENDLESS_KEY, String(clean.endless.bestBars));
    localStorage.setItem(SD_KEY, String(clean.endless.sdBestBars));
    if (clean.rush.peakBpm > 0 || clean.rush.rounds > 0) {
      localStorage.setItem(RUSH_KEY, JSON.stringify(clean.rush));
    } else if (clearMissingDaily) {
      localStorage.removeItem(RUSH_KEY);
    }
    localStorage.setItem(DIAG_KEY, JSON.stringify(clean.diag));

    if (clearMissingDaily) {
      const toDel = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && DAILY_STORAGE_RE.test(k)) toDel.push(k);
      }
      for (const k of toDel) localStorage.removeItem(k);
    }
    for (const [ck, val] of Object.entries(clean.daily)) {
      const m = ck.match(DAILY_CLOUD_RE);
      if (m) localStorage.setItem(`rhythm_practice_${m[1]}_${m[2]}`, JSON.stringify(val));
    }
  } catch (_) {}
  return clean;
}

export async function pushLocalCloudSaveNow() {
  if (!activeAccountId || !isSupabaseConfigured() || pushInFlight) return false;
  const now = Date.now();
  if (now - lastPushMs < 3200) {
    scheduleCloudSavePush(3500 - (now - lastPushMs));
    return false;
  }
  pushInFlight = true;
  try {
    const sb = await getSupabaseClient();
    if (!sb) return false;
    const payload = collectLocalCloudPayload();
    const { error } = await sb.rpc("save_my_cloud_save", { p_data: payload });
    if (!error) {
      lastPushMs = Date.now();
      return true;
    }
    return false;
  } catch (_) {
    return false;
  } finally {
    pushInFlight = false;
  }
}

export function scheduleCloudSavePush(delayMs = 1500) {
  if (!activeAccountId || !isSupabaseConfigured()) return;
  if (pushTimerId) window.clearTimeout(pushTimerId);
  pushTimerId = window.setTimeout(() => {
    pushTimerId = null;
    pushLocalCloudSaveNow();
  }, Math.max(500, delayMs));
}

export function setCloudSyncSignedOut() {
  activeAccountId = null;
  if (pushTimerId) {
    window.clearTimeout(pushTimerId);
    pushTimerId = null;
  }
}

// Called right after Google OAuth sign-in / session restore:
// - Same user or first login from guest -> safely merges local + cloud, applies locally, pushes back.
// - DIFFERENT Google user on a shared browser -> isolates accounts (NEVER leaks prior user's local saves!).
export async function syncCloudSaveForAccount(accountId, onAfterApply = null) {
  if (!accountId || !isSupabaseConfigured()) return false;
  activeAccountId = accountId;
  try {
    const sb = await getSupabaseClient();
    if (!sb) return false;
    const { data, error } = await sb.rpc("get_my_cloud_save");
    if (error || !data || typeof data !== "object") return false;

    let prevOwner = "";
    try { prevOwner = String(localStorage.getItem(OWNER_UID_KEY) || ""); } catch (_) {}
    const isDifferentUserOnSharedDevice = Boolean(prevOwner && prevOwner !== accountId);

    let finalPayload;
    if (isDifferentUserOnSharedDevice) {
      // Strict cross-account isolation: replace local state with THIS account's cloud save only
      finalPayload = applyCloudPayloadToLocal(data.exists ? data.data : {}, true);
    } else {
      const localNow = collectLocalCloudPayload();
      const merged = data.exists ? mergeCloudPayloads(localNow, data.data) : localNow;
      finalPayload = applyCloudPayloadToLocal(merged, false);
    }

    try { localStorage.setItem(OWNER_UID_KEY, accountId); } catch (_) {}
    if (typeof onAfterApply === "function") onAfterApply(finalPayload);

    // Push merged payload back so server stays up to date (skip empty initial push if brand-new)
    const hasAnyProgress =
      finalPayload.achievements.totalTakes > 0 ||
      finalPayload.history.length > 0 ||
      finalPayload.endless.bestBars > 0 ||
      finalPayload.endless.sdBestBars > 0 ||
      finalPayload.rush.rounds > 0 ||
      Object.keys(finalPayload.daily).length > 0 ||
      finalPayload.diag.runs > 0;
    if (hasAnyProgress && !isDifferentUserOnSharedDevice) {
      scheduleCloudSavePush(800);
    }
    return true;
  } catch (_) {
    return false;
  }
}
