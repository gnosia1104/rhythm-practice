// Ranked Rating (Dual-League: Tap KEY/PAD vs Instrument AUDIO/MIDI)
// + True Sight-Reading 5-Second Auto-Start Countdown + Hybrid 1v1 Ghost Opponent Engine
// 1. Real-Player Ghosts via Supabase RPC (get_ghost_from_pool / get_ghost_opponent / submit_ghost_replay)
// 2. Official Tier AI Ghosts (cold-start / offline fallback, realistic per-note ms simulation)
// 3. Serverless Friend/Teacher 1v1 Ghost Challenge URLs (?ghost=...) & Local PB Ghosts
import { app } from "./state.js";
import { t } from "./i18n.js";
import { getTodayDateStr } from "./rhythm.js";
import { computeChartMaxInfo, computeDetailedScore, computeAttackPrecision } from "./scoring.js";
import { copyToClipboard, flashBtnText, buildShareUrl } from "./share-card.js?v=20261129zg";
import { trackEvent } from "./analytics.js";
import {
  isSupabaseConfigured, getSupabaseClient, ensureSupabaseAuth,
  getSignedInAccount, signInWithGoogleForRanked, signOutAccount,
  subscribeSupabaseAuth, hasStoredSupabaseAuthHint,
  loadSavedNickname, saveNickname, getPersistentClientId,
} from "./supabase-client.js?v=20261129zf";

export const RANKED_STORAGE_KEY = "rhythm_ranked_v1";
const PENDING_FORFEIT_KEY = "rhythm_ranked_pending_forfeit_v1";
const RANKED_PREVIEW_SEC = 5;
const SLIDING_POOL_DAYS = 8;
const SLIDING_SLOTS_PER_DAY = 2;

// 5 Progressive Musical Tiers with anti-abuse minimum difficulty floors
export const RANKED_TIERS = [
  {
    id: "bronze",
    icon: "🥉",
    color: "#b45309",
    minRp: 0,
    nextRp: 1000,
    name: { ko: "브론즈", en: "Bronze", ja: "ブロンズ", es: "Bronce" },
    spec: { timeSig: "4/4", level: 2, numBars: 4, bpm: 80, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "BronzeBot", sdMs: 34, biasMs: 6, hitRate: 0.88, restErrProb: 0.14 },
  },
  {
    id: "silver",
    icon: "🥈",
    color: "#475569",
    minRp: 1000,
    nextRp: 1400,
    name: { ko: "실버", en: "Silver", ja: "シルバー", es: "Plata" },
    spec: { timeSig: "4/4", level: 3, numBars: 8, bpm: 90, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "SilverGroove", sdMs: 25, biasMs: -4, hitRate: 0.93, restErrProb: 0.08 },
  },
  {
    id: "gold",
    icon: "🥇",
    color: "#d97706",
    minRp: 1400,
    nextRp: 1800,
    name: { ko: "골드", en: "Gold", ja: "ゴールド", es: "Oro" },
    spec: { timeSig: "4/4", level: 4, numBars: 8, bpm: 100, tripletMode: 1, staccatoOn: false, ghostOn: false },
    ai: { name: "GoldPocket", sdMs: 18, biasMs: 3, hitRate: 0.96, restErrProb: 0.05 },
  },
  {
    id: "platinum",
    icon: "💎",
    color: "#0284c7",
    minRp: 1800,
    nextRp: 2200,
    name: { ko: "플래티넘", en: "Platinum", ja: "プラチナ", es: "Platino" },
    spec: { timeSig: "4/4", level: 5, numBars: 8, bpm: 110, tripletMode: 1, staccatoOn: true, ghostOn: false },
    ai: { name: "PlatSync", sdMs: 13, biasMs: -2, hitRate: 0.98, restErrProb: 0.02 },
  },
  {
    id: "master",
    icon: "👑",
    color: "#7c3aed",
    minRp: 2200,
    nextRp: null,
    name: { ko: "포켓 마스터", en: "Pocket Master", ja: "ポケットマスター", es: "Pocket Master" },
    spec: { timeSig: "4/4", level: 6, numBars: 8, bpm: 120, tripletMode: 1, staccatoOn: true, ghostOn: true },
    ai: { name: "PocketMaster", sdMs: 9, biasMs: 0, hitRate: 0.995, restErrProb: 0.01 },
  },
];

export const TIER_MAP = new Map(RANKED_TIERS.map((tr) => [tr.id, tr]));

function makeEmptyLeagueProfile() {
  return {
    rp: 500,
    peakRp: 500,
    wins: 0,
    losses: 0,
    draws: 0,
    streak: 0,
    bestStreak: 0,
    recentKeys: [],
  };
}

export const rankedState = {
  open: false,
  guideOpen: false,
  account: null,        // { id, email, name, provider } when signed in with Google; null = Guest Trial
  serverNickname: "",   // Custom public game handle synced from Supabase ranked_profiles (never Google real name)
  editingNick: false,
  authReady: false,
  authBusy: false,
  profileSynced: false,
  leagues: {
    tap: makeEmptyLeagueProfile(),  // Keyboard (KEY) + Touch Pad (PAD)
    inst: makeEmptyLeagueProfile(), // Audio Interface (AUDIO/BOTH) + USB MIDI (MIDI)
  },
  ghostWins: 0,
  realGhostWins: 0,
  pbGhosts: {}, // chartKey -> { score, acc, sd, b64, noteCount, date }
  // Active duel & sight-read countdown state
  isRankedMatch: false,
  isTrialRankedMatch: false,
  lastMatchWasRanked: false,
  rankedChartKey: "",
  rankedTierId: "bronze",
  rankedLeagueId: "tap",
  countdownSec: 0,
  countdownTimerId: null,
  countdownTickTimers: [],
  activeGhost: null,
  lastLiveUpdateMs: 0,
  matching: false,
};

export function isOfficialRankedSignedIn() {
  return Boolean(rankedState.account && rankedState.account.id);
}

// Public handle used in Ranked UI, Ghosts & Leaderboard — NEVER exposes Google real name!
export function getRankedDisplayNickname() {
  const serverNick = String(rankedState.serverNickname || "").trim();
  if (serverNick) return serverNick.slice(0, 16);
  const localNick = loadSavedNickname();
  if (localNick) return localNick;
  if (rankedState.account && rankedState.account.id) {
    return `Player-${rankedState.account.id.replace(/-/g, "").slice(0, 4).toUpperCase()}`;
  }
  return `Player-${getPersistentClientId().slice(-4)}`;
}

let cbs = {
  applyRankedChartSpec: () => {},
  loadDailyChallenge: () => {},
  unlockAudio: () => {},
  playCountdownBeep: () => {},
  startRankedRun: () => {},
  setHitBadge: () => {},
  onUiChange: () => {},
  onRankedAchievements: () => {},
  onRankedPromoted: () => {},
  onOpenRankedLeaderboard: () => {},
  onBeforeOpen: () => {},
  onAccountChanged: () => {},
  onStateChange: () => {},
};

// Fair input league separation: KEY+PAD ("tap") vs AUDIO+MIDI ("inst")
export function getActiveLeagueId() {
  return (app.audioOn || app.midiOn || app.inputMode === "AUDIO" || app.inputMode === "BOTH" || app.inputMode === "MIDI")
    ? "inst"
    : "tap";
}

export function getLeagueProfile(leagueId = getActiveLeagueId()) {
  const id = leagueId === "inst" ? "inst" : "tap";
  if (!rankedState.leagues[id]) rankedState.leagues[id] = makeEmptyLeagueProfile();
  return rankedState.leagues[id];
}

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

// 11 Periodic-Table Element Ranks (200 RP each = 4 divisions × 50 RP!) + Apex Pocket Master (2,200+ RP)
// Each element has its own smooth musical difficulty spec & calibrated AI fallback!
// When matched against a lower-ranked real player, the match automatically plays on that lower player's easier difficulty chart.
export const ELEMENT_RANKS = [
  {
    id: "cu", sym: "Cu", icon: "🟠", color: "#b45309", minRp: 0, poolTierId: "bronze",
    name: { ko: "구리", en: "Copper", ja: "銅", es: "Cobre" },
    spec: { timeSig: "4/4", level: 1, numBars: 4, bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "CopperBot", sdMs: 38, biasMs: 7, hitRate: 0.84, restErrProb: 0.16 },
  },
  {
    id: "fe", sym: "Fe", icon: "⚙️", color: "#64748b", minRp: 200, poolTierId: "bronze",
    name: { ko: "철", en: "Iron", ja: "鉄", es: "Hierro" },
    spec: { timeSig: "4/4", level: 2, numBars: 4, bpm: 75, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "IronPulse", sdMs: 35, biasMs: 5, hitRate: 0.87, restErrProb: 0.14 },
  },
  {
    id: "ni", sym: "Ni", icon: "🎸", color: "#0d9488", minRp: 400, poolTierId: "bronze",
    name: { ko: "니켈", en: "Nickel", ja: "ニッケル", es: "Níquel" },
    spec: { timeSig: "4/4", level: 2, numBars: 4, bpm: 80, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "NickelGroove", sdMs: 31, biasMs: -4, hitRate: 0.89, restErrProb: 0.12 },
  },
  {
    id: "co", sym: "Co", icon: "🔵", color: "#2563eb", minRp: 600, poolTierId: "bronze",
    name: { ko: "코발트", en: "Cobalt", ja: "コバルト", es: "Cobalto" },
    spec: { timeSig: "4/4", level: 3, numBars: 4, bpm: 85, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "CobaltBeat", sdMs: 28, biasMs: 4, hitRate: 0.91, restErrProb: 0.10 },
  },
  {
    id: "ti", sym: "Ti", icon: "🛡️", color: "#475569", minRp: 800, poolTierId: "bronze",
    name: { ko: "티타늄", en: "Titanium", ja: "チタン", es: "Titanio" },
    spec: { timeSig: "4/4", level: 3, numBars: 8, bpm: 90, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "TitanLock", sdMs: 25, biasMs: -3, hitRate: 0.93, restErrProb: 0.08 },
  },
  {
    id: "ag", sym: "Ag", icon: "🥈", color: "#64748b", minRp: 1000, poolTierId: "silver",
    name: { ko: "은", en: "Silver", ja: "銀", es: "Plata" },
    spec: { timeSig: "4/4", level: 4, numBars: 8, bpm: 95, tripletMode: 0, staccatoOn: false, ghostOn: false },
    ai: { name: "SilverSwing", sdMs: 22, biasMs: 3, hitRate: 0.945, restErrProb: 0.06 },
  },
  {
    id: "pd", sym: "Pd", icon: "✨", color: "#0891b2", minRp: 1200, poolTierId: "silver",
    name: { ko: "팔라듐", en: "Palladium", ja: "パラジウム", es: "Paladio" },
    spec: { timeSig: "4/4", level: 4, numBars: 8, bpm: 100, tripletMode: 1, staccatoOn: false, ghostOn: false },
    ai: { name: "PalladiumQ", sdMs: 20, biasMs: -2, hitRate: 0.955, restErrProb: 0.05 },
  },
  {
    id: "au", sym: "Au", icon: "🥇", color: "#d97706", minRp: 1400, poolTierId: "gold",
    name: { ko: "금", en: "Gold", ja: "金", es: "Oro" },
    spec: { timeSig: "4/4", level: 4, numBars: 8, bpm: 105, tripletMode: 1, staccatoOn: true, ghostOn: false },
    ai: { name: "GoldPocket", sdMs: 17, biasMs: 2, hitRate: 0.965, restErrProb: 0.04 },
  },
  {
    id: "pt", sym: "Pt", icon: "💎", color: "#0284c7", minRp: 1600, poolTierId: "gold",
    name: { ko: "백금", en: "Platinum", ja: "白金", es: "Platino" },
    spec: { timeSig: "4/4", level: 5, numBars: 8, bpm: 110, tripletMode: 1, staccatoOn: false, ghostOn: false },
    ai: { name: "PlatSync", sdMs: 15, biasMs: -2, hitRate: 0.975, restErrProb: 0.03 },
  },
  {
    id: "ir", sym: "Ir", icon: "🔮", color: "#7c3aed", minRp: 1800, poolTierId: "platinum",
    name: { ko: "이리듐", en: "Iridium", ja: "イリジウム", es: "Iridio" },
    spec: { timeSig: "4/4", level: 5, numBars: 8, bpm: 115, tripletMode: 1, staccatoOn: true, ghostOn: false },
    ai: { name: "IridiumGrid", sdMs: 13, biasMs: 1, hitRate: 0.985, restErrProb: 0.02 },
  },
  {
    id: "os", sym: "Os", icon: "⚡", color: "#4338ca", minRp: 2000, poolTierId: "platinum",
    name: { ko: "오스뮴", en: "Osmium", ja: "オスミウム", es: "Osmio" },
    spec: { timeSig: "4/4", level: 6, numBars: 8, bpm: 120, tripletMode: 1, staccatoOn: true, ghostOn: false },
    ai: { name: "OsmiumCore", sdMs: 11, biasMs: -1, hitRate: 0.99, restErrProb: 0.015 },
  },
  {
    id: "master", sym: "PM", icon: "👑", color: "#9333ea", minRp: 2200, poolTierId: "master", apex: true,
    name: { ko: "포켓 마스터", en: "Pocket Master", ja: "ポケットマスター", es: "Pocket Master" },
    spec: { timeSig: "4/4", level: 6, numBars: 8, bpm: 125, tripletMode: 1, staccatoOn: true, ghostOn: true },
    ai: { name: "PocketMaster", sdMs: 9, biasMs: 0, hitRate: 0.995, restErrProb: 0.01 },
  },
];

export const ELEM_MAP = new Map(ELEMENT_RANKS.map((el) => [el.id, el]));

// Build 45 total steps: 11 elements × 4 divisions (50 RP each!) + single apex Pocket Master (2200+)
export const RANKED_DIVISIONS = [];
for (const el of ELEMENT_RANKS) {
  if (el.apex) {
    RANKED_DIVISIONS.push({
      elemId: el.id,
      sym: el.sym,
      icon: el.icon,
      color: el.color,
      name: el.name,
      tierId: el.poolTierId,
      div: null,
      minRp: el.minRp,
      nextRp: null,
    });
  } else {
    for (let d = 1; d <= 4; d++) {
      const start = el.minRp + (d - 1) * 50;
      RANKED_DIVISIONS.push({
        elemId: el.id,
        sym: el.sym,
        icon: el.icon,
        color: el.color,
        name: el.name,
        tierId: el.poolTierId,
        div: d,
        minRp: start,
        nextRp: start + 50,
      });
    }
  }
}

export function getTierForRp(rp = null) {
  const raw = rp === null ? getLeagueProfile().rp : rp;
  const val = Math.max(0, Number(raw) || 0);
  let found = RANKED_TIERS[0];
  for (const tr of RANKED_TIERS) {
    if (val >= tr.minRp) found = tr;
  }
  return found;
}

export function getDivisionForRp(rp = null) {
  const raw = rp === null ? getLeagueProfile().rp : rp;
  const val = Math.max(0, Number(raw) || 0);
  let idx = 0;
  for (let i = 0; i < RANKED_DIVISIONS.length; i++) {
    if (val >= RANKED_DIVISIONS[i].minRp) idx = i;
  }
  const d = RANKED_DIVISIONS[idx];
  const tier = TIER_MAP.get(d.tierId) || RANKED_TIERS[0];
  const nextDiv = idx + 1 < RANKED_DIVISIONS.length ? RANKED_DIVISIONS[idx + 1] : null;
  return { ...d, idx, tier, nextDiv };
}

export function getTierName(tierOrId, lang = null) {
  const tr = typeof tierOrId === "string" ? (TIER_MAP.get(tierOrId) || RANKED_TIERS[0]) : (tierOrId || RANKED_TIERS[0]);
  const l = lang || (typeof document !== "undefined" && document.getElementById("langSelect") ? document.getElementById("langSelect").value : "ko");
  return tr.name[l] || tr.name.en || tr.name.ko;
}

export function getElementName(divObj, lang = null) {
  const l = lang || (typeof document !== "undefined" && document.getElementById("langSelect") ? document.getElementById("langSelect").value : "ko");
  return (divObj && divObj.name && (divObj.name[l] || divObj.name.en || divObj.name.ko)) || "";
}

export function getDivisionLabel(rp = null, lang = null) {
  const d = getDivisionForRp(rp);
  const nm = getElementName(d, lang);
  return d.div ? `${nm}(${d.sym}) ${d.div}` : nm;
}

export function getDivisionShortTag(rp = null) {
  const d = getDivisionForRp(rp);
  return d.div ? `${d.icon}${d.sym}${d.div}` : `${d.icon}`;
}

export function isRankedCountdown() {
  return rankedState.countdownSec > 0;
}

export function getRankedCountdownText() {
  if (rankedState.countdownSec <= 0) return "";
  const opp = rankedState.activeGhost ? rankedState.activeGhost.nickname : "Ghost";
  return t("rankedCountdownBanner", rankedState.countdownSec, opp);
}

export function isRankedLocked() {
  return Boolean(
    rankedState.matching ||
    rankedState.countdownSec > 0 ||
    (rankedState.isRankedMatch && (app.state === "COUNTIN" || app.state === "PLAY"))
  );
}

// True when the Ranked Match drawer is open and Enter / #btnStart should launch a Ranked Match hands-free
// (Closing the drawer or switching to normal/daily/pitch/custom/endless immediately returns Start to normal practice!)
export function isRankedLobbyReadyForStart() {
  if (!rankedState.open) return false;
  if (rankedState.isRankedMatch || isRankedCountdown() || rankedState.matching) return false;
  // If a casual Daily/Daily+/Friend/PB ghost is armed, Enter should play that ghost instead of replacing it
  if (rankedState.activeGhost && !rankedState.lastMatchWasRanked) return false;
  if (app.dailyDate || app.customMode || app.pitchMode || app.endlessMode) return false;
  return true;
}

function clearCountdownTimersOnly() {
  if (rankedState.countdownTimerId) {
    window.clearTimeout(rankedState.countdownTimerId);
    rankedState.countdownTimerId = null;
  }
  for (const tid of rankedState.countdownTickTimers) {
    window.clearTimeout(tid);
  }
  rankedState.countdownTickTimers = [];
  rankedState.countdownSec = 0;
}

function savePendingForfeit(payload) {
  try {
    if (payload) localStorage.setItem(PENDING_FORFEIT_KEY, JSON.stringify(payload));
    else localStorage.removeItem(PENDING_FORFEIT_KEY);
  } catch (_) {}
}

function consumePendingForfeit() {
  try {
    const raw = localStorage.getItem(PENDING_FORFEIT_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_FORFEIT_KEY);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    // Ignore stale entries older than 24h
    if (parsed.ts && (Date.now() - Number(parsed.ts)) > 86400000) return null;
    return parsed;
  } catch (_) {
    try { localStorage.removeItem(PENDING_FORFEIT_KEY); } catch (_2) {}
    return null;
  }
}

function applyOfficialRankedForfeit(meta = null, isRecoveredDisconnect = false) {
  if (!isOfficialRankedSignedIn()) return null;
  savePendingForfeit(null);
  const g = rankedState.activeGhost;
  const leagueId = (meta && meta.leagueId) || rankedState.rankedLeagueId || getActiveLeagueId();
  const prof = getLeagueProfile(leagueId);
  const prevDiv = getDivisionForRp(prof.rp);
  const oppRating = Number((meta && meta.oppRating) || (g && g.rating) || prevDiv.tier.minRp) || prevDiv.tier.minRp;
  const oppSource = (meta && meta.oppSource) || (g && g.source) || "AI";
  const oppNick = (meta && meta.oppNick) || (g && g.nickname) || "Rival";
  const chartKey = (meta && meta.chartKey) || rankedState.rankedChartKey || "ranked:forfeit";
  const ratingGap = oppRating - prof.rp;
  const eloFactor = Math.max(-8, Math.min(12, Math.round(ratingGap / 45)));
  const rpDelta = -Math.max(8, Math.min(18, 14 - Math.round(eloFactor / 2)));

  prof.losses += 1;
  prof.streak = 0;
  prof.rp = Math.max(0, prof.rp + rpDelta);

  rankedState.isRankedMatch = false;
  rankedState.isTrialRankedMatch = false;
  saveRankedState();

  recordRankedMatchOnline({
    leagueId,
    outcome: "LOSE",
    oppRating,
    oppSource,
    chartKey,
  }).then((serverRow) => {
    if (serverRow) renderRankedUi();
  });

  if (g && !isRecoveredDisconnect) {
    renderGhostHud(0, g.score, "DONE", {
      outcome: "LOSE",
      outcomeLabel: t("ghostResultLose"),
      rpDelta,
      isTrial: false,
    });
  }
  const msg = isRecoveredDisconnect
    ? t("rankedDisconnectForfeitMsg", rpDelta, prof.rp)
    : t("rankedForfeitMsg", oppNick, rpDelta, prof.rp);
  setRankedMsg(msg, "var(--red)");
  cbs.setHitBadge(t("rankedForfeitBadge", rpDelta), "err");
  trackEvent("ranked_forfeit", {
    league: leagueId,
    reason: isRecoveredDisconnect ? "disconnect" : "quit",
    rpDelta,
  });
  return { rpDelta, rp: prof.rp, leagueId };
}

export function cancelRankedCountdown(forfeitMatch = false) {
  const wasCounting = rankedState.countdownSec > 0;
  clearCountdownTimersOnly();
  let forfeitedOfficial = false;
  if (forfeitMatch && rankedState.isRankedMatch) {
    const wasTrial = rankedState.isTrialRankedMatch || !isOfficialRankedSignedIn();
    if (!wasTrial) {
      applyOfficialRankedForfeit(null, false);
      forfeitedOfficial = true;
    } else {
      rankedState.isRankedMatch = false;
      rankedState.isTrialRankedMatch = false;
      savePendingForfeit(null);
      setRankedMsg(t("rankedTrialAbortedMsg"), "var(--amber)");
    }
  }
  if (wasCounting || forfeitMatch) {
    renderRankedUi();
    cbs.onStateChange();
  }
  return forfeitedOfficial;
}

function formatDateOffset(daysAgo = 0) {
  const d = new Date(Date.now() - daysAgo * 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function buildRankedChartSpecForKey(elemOrTierId, chartKey) {
  const elem = ELEM_MAP.get(elemOrTierId) || null;
  const fallbackTier = TIER_MAP.get(elemOrTierId) || RANKED_TIERS[0];
  const base = elem ? elem.spec : fallbackTier.spec;
  const rankId = elem ? elem.id : fallbackTier.id;
  const h = strHash32(chartKey);
  const seed = (h % 0xEFFFFFFF) + 1;
  const r = mulberry32(h ^ 0x9E3779B9);
  const bpmJitter = [-5, 0, +5][Math.floor(r() * 3)];
  const bpm = Math.max(60, Math.min(160, base.bpm + bpmJitter));
  let timeSig = "4/4";
  const meterRoll = r();
  if (rankId === "cu" || rankId === "fe") {
    timeSig = "4/4";
  } else if (rankId === "ni" || rankId === "co" || rankId === "bronze") {
    timeSig = meterRoll < 0.78 ? "4/4" : "3/4";
  } else if (rankId === "ti" || rankId === "ag" || rankId === "pd" || rankId === "au" || rankId === "silver" || rankId === "gold") {
    timeSig = meterRoll < 0.70 ? "4/4" : (meterRoll < 0.85 ? "3/4" : "6/8");
  } else if (rankId === "pt" || rankId === "ir" || rankId === "os" || rankId === "platinum") {
    timeSig = meterRoll < 0.62 ? "4/4" : (meterRoll < 0.76 ? "3/4" : (meterRoll < 0.90 ? "6/8" : "5/4"));
  } else {
    timeSig = meterRoll < 0.56 ? "4/4" : (meterRoll < 0.72 ? "6/8" : (meterRoll < 0.86 ? "5/4" : "3/4"));
  }
  const tripletMode = timeSig === "6/8" ? 0 : base.tripletMode;
  return {
    chartKey,
    elemId: elem ? elem.id : null,
    seed,
    spec: {
      ...base,
      timeSig,
      bpm,
      tripletMode,
    },
  };
}

// 16-chart sliding daily pool per (league, element): 8 rolling days × 2 slots
export function buildSlidingRankedPool(elemOrTierId, leagueId = "tap") {
  const lg = leagueId === "inst" ? "inst" : "tap";
  const pool = [];
  for (let ago = 0; ago < SLIDING_POOL_DAYS; ago++) {
    const dateStr = formatDateOffset(ago);
    for (let slot = 0; slot < SLIDING_SLOTS_PER_DAY; slot++) {
      const chartKey = `ranked:${lg}:${elemOrTierId}:${dateStr}:${slot}`;
      pool.push(buildRankedChartSpecForKey(elemOrTierId, chartKey));
    }
  }
  return pool;
}

function hydrateLeagueObj(src) {
  const base = makeEmptyLeagueProfile();
  if (!src || typeof src !== "object") return base;
  base.rp = Math.max(0, Math.min(5000, Math.round(Number(src.rp ?? 500))));
  base.peakRp = Math.max(base.rp, Math.round(Number(src.peakRp) || base.rp));
  base.wins = Math.max(0, Number(src.wins) || 0);
  base.losses = Math.max(0, Number(src.losses) || 0);
  base.draws = Math.max(0, Number(src.draws) || 0);
  base.streak = Math.max(0, Number(src.streak) || 0);
  base.bestStreak = Math.max(base.streak, Number(src.bestStreak) || 0);
  base.recentKeys = Array.isArray(src.recentKeys) ? src.recentKeys.slice(-10) : [];
  return base;
}

export function loadRankedState() {
  try {
    const raw = localStorage.getItem(RANKED_STORAGE_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p && typeof p === "object") {
      // Only restore recentKeys, PB ghosts & casual ghost wins locally.
      // Official RP & W/L always come from Supabase ranked_profiles for signed-in Google accounts (fresh 500 RP start).
      if (p.leagues && typeof p.leagues === "object") {
        if (Array.isArray(p.leagues.tap?.recentKeys)) rankedState.leagues.tap.recentKeys = p.leagues.tap.recentKeys.slice(-10);
        if (Array.isArray(p.leagues.inst?.recentKeys)) rankedState.leagues.inst.recentKeys = p.leagues.inst.recentKeys.slice(-10);
      } else if (Array.isArray(p.recentKeys)) {
        rankedState.leagues.tap.recentKeys = p.recentKeys.slice(-10);
      }
      rankedState.ghostWins = Math.max(0, Number(p.ghostWins) || 0);
      rankedState.realGhostWins = Math.max(0, Number(p.realGhostWins) || 0);
      rankedState.pbGhosts = (p.pbGhosts && typeof p.pbGhosts === "object") ? p.pbGhosts : {};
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
      version: 2,
      leagues: {
        tap: { ...rankedState.leagues.tap, recentKeys: (rankedState.leagues.tap.recentKeys || []).slice(-10) },
        inst: { ...rankedState.leagues.inst, recentKeys: (rankedState.leagues.inst.recentKeys || []).slice(-10) },
      },
      ghostWins: rankedState.ghostWins,
      realGhostWins: rankedState.realGhostWins,
      pbGhosts: rankedState.pbGhosts,
    }));
  } catch (_) {}
}

// ---------------------------------------------------------------------------
// Compact Base64URL Per-Note Timing Replay Codec (1 byte per note + 2 header)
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

  return { hits, total, acc, sd, finalScore, maxScore: maxInfo.maxScore, cumScores: scaledCum };
}

export function buildAiGhostForPhrase(phrase, elemOrTierId = "ni", seedSalt = 0) {
  const elem = ELEM_MAP.get(elemOrTierId) || null;
  const tier = elem ? (TIER_MAP.get(elem.poolTierId) || RANKED_TIERS[0]) : (TIER_MAP.get(elemOrTierId) || RANKED_TIERS[0]);
  const aiCfg = elem ? elem.ai : tier.ai;
  const baseRp = elem ? elem.minRp + 100 : tier.minRp + 150;
  const tgts = (phrase && phrase.targets) || [];
  const rand = mulberry32(strHash32(`AI:${elem ? elem.id : tier.id}:${phrase?.seed || 1}:${seedSalt}`));
  const noteErrs = tgts.map(() => {
    if (rand() > aiCfg.hitRate) return null;
    const raw = aiCfg.biasMs + gaussianRand(rand) * aiCfg.sdMs;
    return Math.max(-115, Math.min(115, Math.round(raw)));
  });
  const restCount = (phrase && phrase.rests) ? phrase.rests.length : 0;
  let restErrs = 0;
  for (let i = 0; i < restCount; i++) {
    if (rand() < aiCfg.restErrProb) restErrs += 1;
  }
  const tl = buildGhostTimeline(phrase, noteErrs, restErrs, 0);
  return {
    source: "AI",
    nickname: aiCfg.name,
    tierId: tier.id,
    rating: baseRp,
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

export function buildFriendGhostChallengeUrl() {
  const r = app.lastResult;
  if (!r || !app.phrase || !app.phrase.targets || !app.phrase.targets.length) return "";
  const nick = (loadSavedNickname() || `Player-${getPersistentClientId().slice(-4)}`).slice(0, 14);
  const prof = getLeagueProfile();
  const tier = getTierForRp(prof.rp);
  const restErrs = r.sustainStats ? (r.sustainStats.restErrs || 0) : 0;
  const replayB64 = encodeGhostReplayBytes(app.phrase.targets, restErrs, r.extra || 0);
  const payload = {
    v: 1,
    n: nick,
    t: tier.id,
    r: prof.rp,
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
  cancelRankedCountdown(false);
  const tl = buildGhostTimeline(app.phrase, parsed.noteErrs, parsed.restErrs, parsed.extraHits, parsed.score);
  rankedState.isRankedMatch = false;
  rankedState.isTrialRankedMatch = false;
  rankedState.lastMatchWasRanked = false;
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

export function getActiveGhostChartKey() {
  if (rankedState.isRankedMatch && rankedState.rankedChartKey) return rankedState.rankedChartKey;
  if (app.dailyDate) return `${app.dailyPlus ? "dailyplus" : "daily"}:${app.dailyDate}`;
  return "";
}

export async function fetchSupabaseGhostOpponent(chartKey, targetScore = 0, leagueId = "all") {
  if (!chartKey || !isSupabaseConfigured()) return null;
  try {
    const queryPromise = (async () => {
      const sb = await getSupabaseClient();
      if (!sb) return null;
      const { data, error } = await sb.rpc("get_ghost_opponent", {
        p_chart_key: chartKey,
        p_target_score: Math.max(0, Math.round(targetScore || 0)),
        p_league: leagueId || "all",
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

export async function fetchSupabaseGhostFromPool(chartKeys, targetScore = 0, leagueId = "all") {
  if (!Array.isArray(chartKeys) || !chartKeys.length || !isSupabaseConfigured()) return null;
  try {
    const queryPromise = (async () => {
      const sb = await getSupabaseClient();
      if (!sb) return null;
      const { data, error } = await sb.rpc("get_ghost_from_pool", {
        p_chart_keys: chartKeys.slice(0, 48),
        p_target_score: Math.max(0, Math.round(targetScore || 0)),
        p_league: leagueId || "all",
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

async function submitGhostReplayOnline({ chartKey, leagueId, score, maxScore, acc, sd, bpm, level, inputMode, targets, restErrs, extraHits }) {
  if (!chartKey || !isSupabaseConfigured() || !targets || !targets.length) return;
  // Official ranked ghost pool requires a real signed-in account; Daily/Daily+ stay open to guests.
  if (chartKey.startsWith("ranked:") && !isOfficialRankedSignedIn()) return;
  try {
    const user = chartKey.startsWith("ranked:")
      ? await getSignedInAccount()
      : await ensureSupabaseAuth();
    if (!user) return;
    const sb = await getSupabaseClient();
    if (!sb) return;
    const prof = getLeagueProfile(leagueId);
    const tier = getTierForRp(prof.rp);
    const nick = getRankedDisplayNickname();
    const b64 = encodeGhostReplayBytes(targets, restErrs, extraHits);
    await sb.rpc("submit_ghost_replay", {
      p_chart_key: chartKey,
      p_nickname: nick,
      p_tier_id: tier.id,
      p_rating: prof.rp,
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

function resetLeaguesToFreshPreview() {
  const tapRecent = (rankedState.leagues.tap?.recentKeys || []).slice(-10);
  const instRecent = (rankedState.leagues.inst?.recentKeys || []).slice(-10);
  rankedState.leagues.tap = { ...makeEmptyLeagueProfile(), recentKeys: tapRecent };
  rankedState.leagues.inst = { ...makeEmptyLeagueProfile(), recentKeys: instRecent };
  rankedState.profileSynced = false;
}

export async function syncServerRankedProfiles() {
  if (!isOfficialRankedSignedIn() || !isSupabaseConfigured()) return false;
  try {
    const sb = await getSupabaseClient();
    if (!sb) return false;
    const { data, error } = await sb.rpc("get_my_ranked_profiles");
    if (error || !Array.isArray(data)) return false;
    let totalGhostWins = 0;
    let totalRealGhostWins = 0;
    let foundServerNick = "";
    for (const row of data) {
      const lg = row.league === "inst" ? "inst" : "tap";
      const prevRecent = (rankedState.leagues[lg]?.recentKeys || []).slice(-10);
      if (row.nickname && String(row.nickname).trim() && !foundServerNick) {
        foundServerNick = String(row.nickname).trim().slice(0, 16);
      }
      rankedState.leagues[lg] = {
        rp: Math.max(0, Math.min(5000, Math.round(Number(row.rp ?? 500)))),
        peakRp: Math.max(0, Math.min(5000, Math.round(Number(row.peak_rp ?? 500)))),
        wins: Math.max(0, Number(row.wins) || 0),
        losses: Math.max(0, Number(row.losses) || 0),
        draws: Math.max(0, Number(row.draws) || 0),
        streak: Math.max(0, Number(row.streak) || 0),
        bestStreak: Math.max(0, Number(row.best_streak) || 0),
        recentKeys: prevRecent,
      };
      totalGhostWins += Math.max(0, Number(row.ghost_wins) || 0);
      totalRealGhostWins += Math.max(0, Number(row.real_ghost_wins) || 0);
    }
    if (foundServerNick) {
      rankedState.serverNickname = foundServerNick;
      saveNickname(foundServerNick);
    } else if (!loadSavedNickname()) {
      // Brand-new Google user with no custom nickname yet -> gently open inline handle editor (never expose real name!)
      rankedState.editingNick = true;
    }
    rankedState.ghostWins = Math.max(rankedState.ghostWins, totalGhostWins);
    rankedState.realGhostWins = Math.max(rankedState.realGhostWins, totalRealGhostWins);
    rankedState.profileSynced = true;
    const maxRpSynced = Math.max(rankedState.leagues.tap.peakRp, rankedState.leagues.inst.peakRp, rankedState.leagues.tap.rp, rankedState.leagues.inst.rp);
    const bestStreakSynced = Math.max(rankedState.leagues.tap.bestStreak, rankedState.leagues.inst.bestStreak);
    cbs.onRankedAchievements({
      outcome: "",
      ghostSource: "",
      rp: maxRpSynced,
      wasOfficialRanked: false,
      bestStreak: bestStreakSynced,
      tapWins: rankedState.leagues.tap.wins,
      instWins: rankedState.leagues.inst.wins,
      totalOfficialWins: rankedState.leagues.tap.wins + rankedState.leagues.inst.wins,
    });
    renderRankedUi();
    cbs.onUiChange();
    cbs.onStateChange();
    return true;
  } catch (_) {
    return false;
  }
}

async function recordRankedMatchOnline({ leagueId, outcome, oppRating, oppSource, chartKey }) {
  if (!isOfficialRankedSignedIn() || !isSupabaseConfigured()) return null;
  try {
    const sb = await getSupabaseClient();
    if (!sb) return null;
    const nick = getRankedDisplayNickname();
    const { data, error } = await sb.rpc("record_ranked_match", {
      p_league: leagueId === "inst" ? "inst" : "tap",
      p_nickname: nick,
      p_outcome: outcome,
      p_opp_rating: Math.max(0, Math.min(5000, Math.round(oppRating || 500))),
      p_opp_source: oppSource || "AI",
      p_chart_key: chartKey || "",
    });
    if (error || !data || typeof data !== "object") return null;
    const lg = data.league === "inst" ? "inst" : "tap";
    const prevRecent = (rankedState.leagues[lg]?.recentKeys || []).slice(-10);
    rankedState.leagues[lg] = {
      rp: Math.max(0, Math.min(5000, Math.round(Number(data.rp ?? 500)))),
      peakRp: Math.max(0, Math.min(5000, Math.round(Number(data.peak_rp ?? 500)))),
      wins: Math.max(0, Number(data.wins) || 0),
      losses: Math.max(0, Number(data.losses) || 0),
      draws: Math.max(0, Number(data.draws) || 0),
      streak: Math.max(0, Number(data.streak) || 0),
      bestStreak: Math.max(0, Number(data.best_streak) || 0),
      recentKeys: prevRecent,
    };
    rankedState.profileSynced = true;
    return data;
  } catch (_) {
    return null;
  }
}

export async function saveRankedNickname(rawNick) {
  const clean = String(rawNick || "").trim().replace(/\s+/g, " ").slice(0, 16);
  if (!clean) {
    setRankedMsg(t("rankedNickEmptyMsg"), "var(--amber)");
    return false;
  }
  if (isOfficialRankedSignedIn() && isSupabaseConfigured()) {
    try {
      const sb = await getSupabaseClient();
      if (sb) {
        const { error } = await sb.rpc("update_ranked_nickname", { p_nickname: clean });
        if (error) {
          const msg = String(error.message || "");
          if (msg.includes("invalid_nickname")) {
            setRankedMsg(t("rankedNickInvalidMsg"), "var(--red)");
            return false;
          }
          // If RPC not yet deployed on Supabase, still persist locally cleanly
        }
      }
    } catch (_) {}
  }
  saveNickname(clean);
  rankedState.serverNickname = clean;
  rankedState.editingNick = false;
  // Keep Leaderboard & Multiplayer Room nickname inputs synced on the same page
  const lbNick = document.getElementById("lbNickInput");
  if (lbNick && lbNick.value !== clean) lbNick.value = clean;
  const roomNick = document.getElementById("roomNickInput");
  if (roomNick && roomNick.value !== clean) roomNick.value = clean;

  setRankedMsg(t("rankedNickSavedMsg", clean), "var(--green)");
  renderRankedUi();
  return true;
}

async function applyAuthAccount(account, { silent = false } = {}) {
  const prevId = rankedState.account ? rankedState.account.id : null;
  const nextId = account ? account.id : null;
  rankedState.account = account || null;
  rankedState.authReady = true;

  if (nextId && nextId !== prevId) {
    resetLeaguesToFreshPreview();
    rankedState.serverNickname = "";
    rankedState.editingNick = false;
    await syncServerRankedProfiles();
    cbs.onAccountChanged(nextId);
    const pendingForfeit = consumePendingForfeit();
    if (pendingForfeit) {
      applyOfficialRankedForfeit(pendingForfeit, true);
    } else if (!silent && !rankedState.activeGhost) {
      setRankedMsg(t("rankedSignedInWelcome", getRankedDisplayNickname()), "var(--green)");
    }
  } else if (!nextId && prevId) {
    resetLeaguesToFreshPreview();
    rankedState.serverNickname = "";
    rankedState.editingNick = false;
    cbs.onAccountChanged(null);
    if (!silent && !rankedState.activeGhost) {
      setRankedMsg(t("rankedSignedOutMsg"), "var(--muted)");
    }
  }
  renderRankedUi();
  cbs.onUiChange();
}

let authSubscriptionStarted = false;
export async function hydrateRankedAuth(autoReopenCheck = false) {
  if (!isSupabaseConfigured()) {
    rankedState.authReady = true;
    renderRankedUi();
    return;
  }
  try {
    const account = await getSignedInAccount();
    await applyAuthAccount(account, { silent: true });

    if (!authSubscriptionStarted) {
      authSubscriptionStarted = true;
      subscribeSupabaseAuth((nextAccount) => {
        applyAuthAccount(nextAccount, { silent: false });
      });
    }

    // Clean up OAuth callback params (?code=..., #access_token=..., or stray empty "#" left by Supabase)
    if (typeof window !== "undefined") {
      const hasOAuthHash = (window.location.hash && window.location.hash.includes("access_token=")) || window.location.href.endsWith("#");
      const params = new URLSearchParams(window.location.search || "");
      const hasOAuthCode = params.has("code");
      if (hasOAuthHash || hasOAuthCode) {
        params.delete("code");
        const cleanQs = params.toString();
        const cleanUrl = `${window.location.pathname}${cleanQs ? `?${cleanQs}` : ""}`;
        try { window.history.replaceState({}, "", cleanUrl); } catch (_) {}
      }
      if (autoReopenCheck) {
        let shouldOpen = false;
        try {
          shouldOpen = sessionStorage.getItem("rhythm_reopen_ranked") === "1";
          if (shouldOpen) sessionStorage.removeItem("rhythm_reopen_ranked");
        } catch (_) {}
        if (shouldOpen) {
          toggleRankedBar(true);
          if (account) setRankedMsg(t("rankedSignedInWelcome", getRankedDisplayNickname()), "var(--green)");
        }
      }
    }
  } catch (_) {
    rankedState.authReady = true;
    renderRankedUi();
  }
}

export async function handleGoogleSignInClick() {
  if (rankedState.authBusy) return;
  rankedState.authBusy = true;
  setRankedMsg(t("rankedSigningInMsg"), "var(--accent)");
  renderRankedUi();
  const res = await signInWithGoogleForRanked();
  if (res.cancelled) {
    rankedState.authBusy = false;
    setRankedMsg("");
    renderRankedUi();
    return;
  }
  if (!res.ok) {
    rankedState.authBusy = false;
    setRankedMsg(t("rankedSignInFailMsg", res.error || "OAuth"), "var(--red)");
    renderRankedUi();
    return;
  }
  if (res.method === "gis") {
    rankedState.authBusy = false;
    if (res.account) {
      await applyAuthAccount(res.account, { silent: false });
    } else {
      renderRankedUi();
    }
  }
}

export async function handleGoogleSignOutClick() {
  if (rankedState.authBusy || isRankedLocked()) return;
  rankedState.authBusy = true;
  renderRankedUi();
  await signOutAccount();
  rankedState.authBusy = false;
  await applyAuthAccount(null, { silent: false });
}

// Launch 5-second True Sight-Reading Scan Countdown -> Auto-Start!
function beginRankedPreviewCountdown() {
  clearCountdownTimersOnly();
  rankedState.countdownSec = RANKED_PREVIEW_SEC;
  const oppName = rankedState.activeGhost ? rankedState.activeGhost.nickname : "Ghost";
  cbs.setHitBadge(t("rankedCountdownBanner", RANKED_PREVIEW_SEC, oppName), "warn");
  renderRankedUi();
  cbs.onStateChange();

  for (let s = RANKED_PREVIEW_SEC; s >= 1; s--) {
    const delayMs = (RANKED_PREVIEW_SEC - s) * 1000;
    const tid = window.setTimeout(() => {
      if (!rankedState.isRankedMatch || rankedState.countdownSec <= 0) return;
      rankedState.countdownSec = s;
      if (s <= 3) cbs.playCountdownBeep(s);
      cbs.setHitBadge(t("rankedCountdownBanner", s, oppName), "warn");
      cbs.onStateChange();
    }, delayMs);
    rankedState.countdownTickTimers.push(tid);
  }

  rankedState.countdownTimerId = window.setTimeout(() => {
    clearCountdownTimersOnly();
    if (!rankedState.isRankedMatch) return;
    cbs.onStateChange();
    cbs.startRankedRun();
  }, RANKED_PREVIEW_SEC * 1000);
}

// Start an Official True Sight-Reading Ranked Match:
// - Uses active Input League ("tap" = KEY/PAD vs "inst" = AUDIO/MIDI)
// - Uses player's exact Element difficulty spec (12 smooth element steps: Cu Lv1 70BPM .. Master Lv6 125BPM)
// - Searches player's own element pool first; if no real player yet, gracefully widens DOWNWARD
//   into 1-2 lower elements so matching a lower-ranked opponent ALWAYS plays on the lower difficulty!
// - Flashes the unseen chart + starts a 5-second sight-read scan countdown -> auto-starts!
export async function startRankedMatch() {
  if (rankedState.matching || isRankedCountdown()) return;
  if (document.activeElement && typeof document.activeElement.blur === "function") {
    document.activeElement.blur();
  }
  cbs.unlockAudio(); // Synchronously unlock audio inside tap gesture for mobile auto-start
  rankedState.matching = true;
  cancelRankedCountdown(false);

  const official = isOfficialRankedSignedIn();
  const leagueId = getActiveLeagueId();
  const prof = getLeagueProfile(leagueId);
  const effectiveRp = official ? prof.rp : 500;
  const myDiv = getDivisionForRp(effectiveRp);
  const myElemIdx = Math.max(0, ELEMENT_RANKS.findIndex((el) => el.id === myDiv.elemId));
  const myElem = ELEMENT_RANKS[myElemIdx];
  const tier = myDiv.tier;

  const recentSet = new Set((prof.recentKeys || []).slice(-10));
  const ownPool = buildSlidingRankedPool(myElem.id, leagueId);
  let ownUnseen = ownPool.filter((item) => !recentSet.has(item.chartKey));
  if (!ownUnseen.length) {
    const lastTwo = new Set((prof.recentKeys || []).slice(-2));
    ownUnseen = ownPool.filter((item) => !lastTwo.has(item.chartKey));
    if (!ownUnseen.length) ownUnseen = ownPool;
  }

  // Also prepare downward fallback pools (1-2 elements below) so matching a lower player uses THEIR easier chart!
  const lowerEntries = [];
  for (let d = 1; d <= 2; d++) {
    if (myElemIdx - d >= 0) {
      const lowElem = ELEMENT_RANKS[myElemIdx - d];
      const lowPool = buildSlidingRankedPool(lowElem.id, leagueId);
      for (const item of lowPool) {
        if (!recentSet.has(item.chartKey)) lowerEntries.push(item);
      }
    }
  }
  const allCandidateMap = new Map([...ownPool, ...lowerEntries].map((item) => [item.chartKey, item]));

  setRankedMsg(t("rankedMatching"), "var(--accent)");
  renderRankedUi();
  cbs.onStateChange();

  const approxScore = Math.round(1400 + myElemIdx * 780);

  // 1) Try player's own element pool first
  let poolHit = await fetchSupabaseGhostFromPool(ownUnseen.map((u) => u.chartKey), approxScore, leagueId);
  // 2) If empty, widen downward into 1-2 lower elements (plays on the LOWER opponent's difficulty!)
  if (!poolHit && lowerEntries.length) {
    poolHit = await fetchSupabaseGhostFromPool(lowerEntries.slice(0, 32).map((u) => u.chartKey), approxScore, leagueId);
  }

  const chosenEntry = (poolHit && allCandidateMap.has(poolHit.chartKey))
    ? allCandidateMap.get(poolHit.chartKey)
    : ownUnseen[Math.floor(Math.random() * ownUnseen.length)];

  prof.recentKeys = [...(prof.recentKeys || []).filter((k) => k !== chosenEntry.chartKey), chosenEntry.chartKey].slice(-10);
  saveRankedState();

  rankedState.isRankedMatch = true;
  rankedState.isTrialRankedMatch = !official;
  rankedState.lastMatchWasRanked = true;
  rankedState.rankedChartKey = chosenEntry.chartKey;
  rankedState.rankedTierId = tier.id;
  rankedState.rankedLeagueId = leagueId;

  // Flash the unseen chart (either my element's spec or the matched lower player's easier spec!)
  cbs.applyRankedChartSpec({ ...chosenEntry.spec, seed: chosenEntry.seed });

  let onlineGhost = poolHit;
  if (!onlineGhost) {
    const maxInfo = computeChartMaxInfo(app.phrase);
    const fallbackTarget = Math.round(maxInfo.maxScore * Math.min(0.95, 0.70 + myElemIdx * 0.022));
    onlineGhost = await fetchSupabaseGhostOpponent(chosenEntry.chartKey, fallbackTarget, leagueId);
  }

  let ghost;
  if (onlineGhost && app.phrase && onlineGhost.noteErrs.length === app.phrase.targets.length) {
    const tl = buildGhostTimeline(app.phrase, onlineGhost.noteErrs, onlineGhost.restErrs, onlineGhost.extraHits, onlineGhost.score);
    ghost = { ...onlineGhost, score: tl.finalScore, maxScore: tl.maxScore, acc: tl.acc, sd: tl.sd, cumScores: tl.cumScores };
    setRankedMsg(
      official
        ? t("rankedMatchedReal", ghost.nickname, getDivisionLabel(ghost.rating), ghost.score.toLocaleString(), ghost.poolSize)
        : t("rankedTrialMatchedReal", ghost.nickname, getDivisionLabel(ghost.rating), ghost.score.toLocaleString()),
      official ? "var(--green)" : "var(--amber)"
    );
  } else {
    ghost = buildAiGhostForPhrase(app.phrase, chosenEntry.elemId || myElem.id, chosenEntry.seed + prof.wins + prof.losses);
    ghost.rating = Math.max(myElem.minRp, Math.min(4999, effectiveRp));
    setRankedMsg(
      official
        ? t("rankedMatchedAi", ghost.nickname, getDivisionLabel(effectiveRp), ghost.score.toLocaleString())
        : t("rankedTrialMatchedAi", ghost.nickname, getDivisionLabel(effectiveRp), ghost.score.toLocaleString()),
      official ? "var(--accent)" : "var(--amber)"
    );
  }

  rankedState.activeGhost = ghost;
  rankedState.matching = false;
  if (official) {
    savePendingForfeit({
      leagueId,
      oppRating: ghost.rating || myElem.minRp,
      oppSource: ghost.source || "AI",
      oppNick: ghost.nickname || "Rival",
      chartKey: chosenEntry.chartKey,
      ts: Date.now(),
    });
  } else {
    savePendingForfeit(null);
  }
  renderGhostHud(0, 0, "READY");
  renderRankedUi();
  trackEvent("ranked_match_armed", { league: leagueId, tier: tier.id, source: ghost.source, trial: !official });

  // Immediately begin 5-second sight-reading preview countdown -> auto-start!
  beginRankedPreviewCountdown();
}

export async function armDailyGhostBattle(isPlus = false) {
  if (rankedState.matching || isRankedCountdown()) return;
  rankedState.matching = true;
  cancelRankedCountdown(false);
  rankedState.isRankedMatch = false;
  rankedState.isTrialRankedMatch = false;
  rankedState.lastMatchWasRanked = false;
  rankedState.rankedChartKey = "";

  const leagueId = getActiveLeagueId();
  const prof = getLeagueProfile(leagueId);
  if (!app.dailyDate || Boolean(app.dailyPlus) !== Boolean(isPlus)) {
    cbs.loadDailyChallenge(null, Boolean(isPlus));
  }
  const chartKey = `${isPlus ? "dailyplus" : "daily"}:${app.dailyDate || getTodayDateStr()}`;
  const pbKey = `${chartKey}:${leagueId}`;
  setRankedMsg(t("rankedMatching"), "var(--accent)");
  renderRankedUi();

  const maxInfo = computeChartMaxInfo(app.phrase);
  const pb = rankedState.pbGhosts[pbKey] || rankedState.pbGhosts[chartKey];
  const targetScore = pb ? pb.score : Math.round(maxInfo.maxScore * 0.82);
  const onlineGhost = await fetchSupabaseGhostOpponent(chartKey, targetScore, leagueId);

  let ghost = null;
  if (onlineGhost && app.phrase && onlineGhost.noteErrs.length === app.phrase.targets.length) {
    const tl = buildGhostTimeline(app.phrase, onlineGhost.noteErrs, onlineGhost.restErrs, onlineGhost.extraHits, onlineGhost.score);
    ghost = { ...onlineGhost, score: tl.finalScore, maxScore: tl.maxScore, acc: tl.acc, sd: tl.sd, cumScores: tl.cumScores };
    setRankedMsg(t("rankedMatchedReal", ghost.nickname, getDivisionLabel(ghost.rating), ghost.score.toLocaleString(), ghost.poolSize), "var(--green)");
  } else if (pb && app.phrase) {
    const dec = decodeGhostReplayBytes(pb.b64);
    if (dec && dec.noteErrs.length === app.phrase.targets.length) {
      const tl = buildGhostTimeline(app.phrase, dec.noteErrs, dec.restErrs, dec.extraHits, pb.score);
      ghost = {
        source: "PB",
        nickname: t("ghostPbName"),
        tierId: getTierForRp(prof.rp).id,
        rating: prof.rp,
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
    const myDiv = getDivisionForRp(prof.rp);
    ghost = buildAiGhostForPhrase(app.phrase, myDiv.elemId, 99);
    setRankedMsg(t("rankedMatchedAi", ghost.nickname, getDivisionLabel(prof.rp), ghost.score.toLocaleString()), "var(--accent)");
  }

  rankedState.activeGhost = ghost;
  rankedState.matching = false;
  renderGhostHud(0, 0, "READY");
  renderRankedUi();
  cbs.setHitBadge(t("ghostArmedBadge", ghost.nickname, ghost.score.toLocaleString()), "tight");
}

export function clearActiveGhost(silent = false) {
  cancelRankedCountdown(false);
  rankedState.activeGhost = null;
  rankedState.isRankedMatch = false;
  rankedState.isTrialRankedMatch = false;
  rankedState.lastMatchWasRanked = false;
  rankedState.rankedChartKey = "";
  renderGhostHud(0, 0, "HIDDEN");
  setRankedMsg("");
  if (!silent) {
    renderRankedUi();
    cbs.onStateChange();
  }
}

export function onPhraseReplacedExternally() {
  if (rankedState.activeGhost || rankedState.isRankedMatch || isRankedCountdown()) {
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
  const oppRp = g.rating ?? (TIER_MAP.get(g.tierId)?.minRp ?? 500);
  const oppShort = getDivisionShortTag(oppRp);

  const myEl = document.getElementById("ghostHudMyScore");
  const oppNameEl = document.getElementById("ghostHudOppName");
  const oppScoreEl = document.getElementById("ghostHudOppScore");
  const srcEl = document.getElementById("ghostHudSrc");
  const deltaEl = document.getElementById("ghostHudDelta");
  const myBar = document.getElementById("ghostHudMyBar");
  const oppBar = document.getElementById("ghostHudOppBar");

  if (myEl) myEl.textContent = mode === "READY" ? t("ghostReadyYou") : `${Math.round(myScore).toLocaleString()} pts`;
  if (oppNameEl) oppNameEl.textContent = `👻 ${g.nickname} (${oppShort})`;
  if (oppScoreEl) oppScoreEl.textContent = `${Math.round(ghShownScore).toLocaleString()} pts`;
  if (srcEl) {
    srcEl.textContent = srcBadge;
    srcEl.className = `ghost-src-pill src-${g.source.toLowerCase()}`;
  }
  if (myBar) myBar.style.width = `${myPct.toFixed(1)}%`;
  if (oppBar) oppBar.style.width = `${ghPct.toFixed(1)}%`;

  if (deltaEl) {
    if (mode === "DONE" && resultInfo) {
      const rpTxt = resultInfo.isTrial
        ? ` (${t("ghostTrialTagShort")})`
        : (resultInfo.rpDelta !== null
          ? ` (${resultInfo.rpDelta >= 0 ? "+" : ""}${resultInfo.rpDelta} RP)`
          : "");
      deltaEl.textContent = `${resultInfo.outcomeLabel}${rpTxt}`;
      deltaEl.className = `ghost-delta-pill ${resultInfo.outcome === "WIN" ? "win" : (resultInfo.outcome === "LOSE" ? "lose" : "draw")}`;
    } else if (mode === "READY") {
      deltaEl.textContent = rankedState.isRankedMatch
        ? (rankedState.isTrialRankedMatch ? t("ghostTrialTag") : t("ghostRankedTag"))
        : "VS";
      deltaEl.className = "ghost-delta-pill ready";
    } else {
      const diff = Math.round(myScore - ghostScore);
      deltaEl.textContent = diff === 0 ? "EVEN" : `${diff > 0 ? "+" : ""}${diff.toLocaleString()}`;
      deltaEl.className = `ghost-delta-pill ${diff > 0 ? "win" : (diff < 0 ? "lose" : "draw")}`;
    }
  }
}

export function handleRankedAndGhostFinish({ score, maxScore, acc, sd, bpm, level, inputMode, targets, restErrs, extraHits }) {
  clearCountdownTimersOnly();
  const leagueId = rankedState.isRankedMatch ? rankedState.rankedLeagueId : getActiveLeagueId();
  const prof = getLeagueProfile(leagueId);
  const chartKey = getActiveGhostChartKey();

  const wasRankedMatch = rankedState.isRankedMatch;
  const wasTrialMatch = Boolean(rankedState.isTrialRankedMatch || !isOfficialRankedSignedIn());
  const wasOfficialRanked = wasRankedMatch && !wasTrialMatch;

  if (chartKey && targets && targets.length) {
    const b64 = encodeGhostReplayBytes(targets, restErrs, extraHits);
    const pbKey = `${chartKey}:${leagueId}`;
    const prevPb = rankedState.pbGhosts[pbKey];
    if (!prevPb || score > prevPb.score || (score === prevPb.score && sd < prevPb.sd)) {
      rankedState.pbGhosts[pbKey] = {
        score: Math.round(score),
        acc: Number(acc.toFixed(1)),
        sd: Number(sd.toFixed(1)),
        b64,
        noteCount: targets.length,
        date: getTodayDateStr(),
      };
      saveRankedState();
    }
    // Daily/Daily+ replays upload for everyone; Ranked replays upload ONLY for official signed-in matches!
    if (!chartKey.startsWith("ranked:") || wasOfficialRanked) {
      submitGhostReplayOnline({ chartKey, leagueId, score, maxScore, acc, sd, bpm, level, inputMode, targets, restErrs, extraHits });
    }
  }

  const btnGhostShare = document.getElementById("btnShareGhost");
  if (btnGhostShare) btnGhostShare.classList.remove("hidden");

  const g = rankedState.activeGhost;
  if (!g) return null;

  const diff = Math.round(score - g.score);
  const outcome = diff > 15 ? "WIN" : (diff < -15 ? "LOSE" : "DRAW");
  const prevDiv = getDivisionForRp(prof.rp);
  const prevTier = prevDiv.tier;
  let rpDelta = null;
  let promoted = false;

  if (outcome === "WIN" && (!wasRankedMatch || wasOfficialRanked)) {
    rankedState.ghostWins += 1;
    if (g.source === "REAL" || g.source === "FRIEND") {
      rankedState.realGhostWins += 1;
    }
  }

  if (wasOfficialRanked) {
    const oppRating = g.rating || prevTier.minRp;
    const ratingGap = oppRating - prof.rp;
    const eloFactor = Math.max(-8, Math.min(12, Math.round(ratingGap / 45)));
    if (outcome === "WIN") {
      prof.wins += 1;
      prof.streak += 1;
      if (prof.streak > prof.bestStreak) prof.bestStreak = prof.streak;
      const streakBonus = Math.min(10, (prof.streak - 1) * 3);
      rpDelta = Math.max(18, Math.min(45, 26 + eloFactor + streakBonus));
      prof.rp = Math.min(5000, prof.rp + rpDelta);
      if (prof.rp > prof.peakRp) prof.peakRp = prof.rp;
    } else if (outcome === "DRAW") {
      prof.draws += 1;
      rpDelta = 8;
      prof.rp = Math.min(5000, prof.rp + rpDelta);
      if (prof.rp > prof.peakRp) prof.peakRp = prof.rp;
    } else {
      prof.losses += 1;
      prof.streak = 0;
      rpDelta = -Math.max(8, Math.min(18, 14 - Math.round(eloFactor / 2)));
      prof.rp = Math.max(0, prof.rp + rpDelta);
    }
    const nextDiv = getDivisionForRp(prof.rp);
    promoted = nextDiv.idx > prevDiv.idx;
    // Persist & reconcile authoritatively on Supabase ranked_profiles (non-blocking)
    recordRankedMatchOnline({
      leagueId,
      outcome,
      oppRating,
      oppSource: g.source || "AI",
      chartKey,
    }).then((serverRow) => {
      if (serverRow) renderRankedUi();
    });
    // Consume the one-shot official sight-reading attempt
    rankedState.isRankedMatch = false;
    rankedState.isTrialRankedMatch = false;
    savePendingForfeit(null);
  } else if (wasRankedMatch) {
    // Consume trial match without touching RP or ranked W/L!
    rankedState.isRankedMatch = false;
    rankedState.isTrialRankedMatch = false;
    savePendingForfeit(null);
  }

  saveRankedState();
  const curDiv = getDivisionForRp(prof.rp);
  const curTier = curDiv.tier;
  const outcomeLabel = outcome === "WIN"
    ? t("ghostResultWin")
    : (outcome === "LOSE" ? t("ghostResultLose") : t("ghostResultDraw"));

  renderGhostHud(score, g.score, "DONE", { outcome, outcomeLabel, rpDelta, isTrial: wasRankedMatch && !wasOfficialRanked });

  if (wasRankedMatch && !wasOfficialRanked) {
    setRankedMsg(
      t("rankedTrialResultMsg", outcomeLabel, g.nickname, diff >= 0 ? `+${diff}` : `${diff}`),
      "var(--amber)"
    );
  } else if (promoted) {
    setRankedMsg(t("rankedPromotedMsg", `${curDiv.icon} ${getDivisionLabel(prof.rp)}`, prof.rp), "var(--green)");
    cbs.onRankedPromoted({ div: curDiv, rp: prof.rp });
  } else if (rpDelta !== null) {
    setRankedMsg(
      t("rankedMatchResultMsg", outcomeLabel, g.nickname, rpDelta >= 0 ? `+${rpDelta}` : `${rpDelta}`, prof.rp),
      outcome === "WIN" ? "var(--green)" : (outcome === "DRAW" ? "var(--amber)" : "var(--red)")
    );
  } else {
    setRankedMsg(
      t("ghostCasualResultMsg", outcomeLabel, g.nickname, diff >= 0 ? `+${diff}` : `${diff}`),
      outcome === "WIN" ? "var(--green)" : (outcome === "DRAW" ? "var(--amber)" : "var(--red)")
    );
  }

  const maxRpAcrossLeagues = isOfficialRankedSignedIn()
    ? Math.max(rankedState.leagues.tap.rp, rankedState.leagues.inst.rp, rankedState.leagues.tap.peakRp, rankedState.leagues.inst.peakRp)
    : 500;
  const bestStreakAcrossLeagues = isOfficialRankedSignedIn()
    ? Math.max(rankedState.leagues.tap.bestStreak, rankedState.leagues.inst.bestStreak)
    : 0;
  cbs.onRankedAchievements({
    outcome,
    ghostSource: g.source,
    rp: maxRpAcrossLeagues,
    tierId: curTier.id,
    ghostWins: rankedState.ghostWins,
    realGhostWins: rankedState.realGhostWins,
    wasOfficialRanked,
    bestStreak: bestStreakAcrossLeagues,
    tapWins: isOfficialRankedSignedIn() ? rankedState.leagues.tap.wins : 0,
    instWins: isOfficialRankedSignedIn() ? rankedState.leagues.inst.wins : 0,
    totalOfficialWins: isOfficialRankedSignedIn() ? (rankedState.leagues.tap.wins + rankedState.leagues.inst.wins) : 0,
  });

  renderRankedUi();
  cbs.onStateChange();
  trackEvent("ghost_duel_complete", {
    ranked: wasOfficialRanked,
    trial: wasRankedMatch && !wasOfficialRanked,
    league: leagueId,
    source: g.source,
    outcome,
    tier: curTier.id,
  });

  return { outcome, rpDelta, promoted, isTrial: wasRankedMatch && !wasOfficialRanked, tier: curTier, leagueId, ghost: g };
}

function setRankedMsg(text, color = "var(--muted)") {
  const el = document.getElementById("rankedMsg");
  if (!el) return;
  const trimmed = String(text || "").trim();
  el.classList.toggle("hidden", !trimmed);
  el.style.color = color;
  el.textContent = trimmed;
}

export function getRankedSummaryForCard() {
  const official = isOfficialRankedSignedIn();
  const leagueId = getActiveLeagueId();
  const prof = getLeagueProfile(leagueId);
  const shownRp = official ? prof.rp : 500;
  const divInfo = getDivisionForRp(shownRp);
  return {
    official,
    leagueId,
    leagueIcon: leagueId === "inst" ? "🎸" : "⌨️",
    tierId: divInfo.tierId,
    elemId: divInfo.elemId,
    sym: divInfo.sym,
    div: divInfo.div,
    icon: divInfo.icon,
    name: official ? getDivisionLabel(shownRp) : `${getDivisionLabel(shownRp)} (${t("ghostTrialTagShort")})`,
    rp: shownRp,
    wins: official ? prof.wins : 0,
    color: divInfo.color,
  };
}

export function renderRankedUi() {
  const official = isOfficialRankedSignedIn();
  const leagueId = getActiveLeagueId();
  const otherId = leagueId === "inst" ? "tap" : "inst";
  const prof = getLeagueProfile(leagueId);
  const otherProf = getLeagueProfile(otherId);
  const shownRp = official ? prof.rp : 500;
  const divInfo = getDivisionForRp(shownRp);
  const tier = divInfo.tier;
  const nextRp = divInfo.nextRp;
  const pct = nextRp
    ? Math.max(0, Math.min(100, ((shownRp - divInfo.minRp) / Math.max(1, nextRp - divInfo.minRp)) * 100))
    : 100;

  // Auth / Guest Trial strip + Custom Nickname Editor (never exposes Google real name)
  const authBadge = document.getElementById("rankedAuthBadge");
  const btnEditNick = document.getElementById("btnRankedEditNick");
  const nickEditor = document.getElementById("rankedNickEditor");
  const nickInput = document.getElementById("rankedNickInput");
  const btnSaveNick = document.getElementById("btnRankedSaveNick");
  const btnCancelNick = document.getElementById("btnRankedCancelNick");
  const btnSignIn = document.getElementById("btnRankedGoogleSignIn");
  const btnSignOut = document.getElementById("btnRankedSignOut");
  if (authBadge) {
    authBadge.classList.toggle("hidden", !official);
    if (official) {
      authBadge.textContent = t("rankedAccountSignedIn", getRankedDisplayNickname());
      authBadge.className = "ranked-auth-badge signed-in";
    } else {
      authBadge.textContent = "";
    }
  }
  if (btnEditNick) {
    btnEditNick.classList.toggle("hidden", !official || rankedState.editingNick);
    btnEditNick.disabled = isRankedLocked();
    btnEditNick.textContent = t("rankedEditNickBtn");
  }
  if (nickEditor) {
    nickEditor.classList.toggle("hidden", !official || !rankedState.editingNick);
  }
  if (nickInput) {
    nickInput.placeholder = t("rankedNickPlaceholder");
  }
  if (btnSaveNick) btnSaveNick.textContent = t("rankedSaveNickBtn");
  if (btnCancelNick) btnCancelNick.textContent = t("rankedCancelNickBtn");
  if (btnSignIn) {
    btnSignIn.classList.toggle("hidden", official);
    btnSignIn.disabled = rankedState.authBusy;
    btnSignIn.textContent = rankedState.authBusy ? t("rankedSigningInBtn") : t("rankedGoogleSignInBtn");
  }
  if (btnSignOut) {
    btnSignOut.classList.toggle("hidden", !official);
    btnSignOut.disabled = rankedState.authBusy || isRankedLocked();
    btnSignOut.textContent = t("rankedSignOutBtn");
  }

  const leaguePill = document.getElementById("rankedLeaguePill");
  if (leaguePill) {
    leaguePill.textContent = leagueId === "inst" ? t("rankedLeagueInst") : t("rankedLeagueTap");
    leaguePill.className = `ranked-league-pill league-${leagueId}`;
  }
  const otherEl = document.getElementById("rankedOtherLeague");
  if (otherEl) {
    if (official) {
      const otherShort = otherId === "inst" ? t("rankedLeagueInstShort") : t("rankedLeagueTapShort");
      otherEl.textContent = `${otherShort} ${getDivisionShortTag(otherProf.rp)} (${otherProf.rp})`;
      otherEl.classList.remove("hidden");
    } else {
      otherEl.classList.add("hidden");
    }
  }

  const pill = document.getElementById("rankedTierPill");
  if (pill) {
    pill.textContent = official
      ? `${divInfo.icon} ${getDivisionLabel(shownRp)} · ${shownRp} RP`
      : `${divInfo.icon} ${getDivisionLabel(shownRp)} · ${t("ghostTrialTagShort")}`;
    pill.style.borderColor = divInfo.color;
  }
  const badgeBtn = document.getElementById("rankedMenuBadge");
  if (badgeBtn) {
    badgeBtn.textContent = official
      ? `${leagueId === "inst" ? "🎸" : "⌨️"}${getDivisionShortTag(shownRp)} ${shownRp}`
      : `🧪 ${t("ghostTrialTagShort")}`;
  }

  const progRow = document.getElementById("rankedProgressRow");
  if (progRow) progRow.classList.toggle("hidden", !official);
  const fill = document.getElementById("rankedProgressFill");
  if (fill) {
    fill.style.width = `${pct.toFixed(1)}%`;
    fill.style.background = official ? divInfo.color : "#94a3b8";
  }
  const nextLbl = document.getElementById("rankedNextLbl");
  if (nextLbl) {
    if (!official) {
      nextLbl.textContent = t("rankedTrialNextHint");
    } else {
      const nextDivName = divInfo.nextDiv
        ? (divInfo.nextDiv.div ? `${getElementName(divInfo.nextDiv)}(${divInfo.nextDiv.sym}) ${divInfo.nextDiv.div}` : getElementName(divInfo.nextDiv))
        : "";
      nextLbl.textContent = (nextRp && divInfo.nextDiv)
        ? t("rankedNextTier", nextRp - shownRp, nextDivName)
        : t("rankedTopTier");
    }
  }
  const statsEl = document.getElementById("rankedStatsText");
  if (statsEl) {
    statsEl.textContent = official
      ? t("rankedRecordStats", prof.wins, prof.losses, prof.draws, prof.bestStreak, rankedState.ghostWins)
      : t("rankedTrialNextHint");
  }
  const specEl = document.getElementById("rankedSpecText");
  if (specEl) {
    const elObj = ELEM_MAP.get(divInfo.elemId);
    const sp = elObj ? elObj.spec : tier.spec;
    const modTag = `${sp.tripletMode ? "T1" : ""}${sp.staccatoOn ? "S" : ""}${sp.ghostOn ? "G" : ""}`;
    specEl.textContent = `Lv${sp.level}${modTag} · ${sp.bpm} BPM · ${sp.numBars}B`;
  }
  const matchBtn = document.getElementById("btnRankedMatch");
  if (matchBtn) {
    matchBtn.disabled = rankedState.matching || isRankedCountdown();
    matchBtn.textContent = rankedState.matching
      ? t("rankedMatchingBtn")
      : (isRankedCountdown()
        ? `⏳ ${rankedState.countdownSec}s...`
        : (official ? t("rankedMatchBtn") : t("rankedTrialMatchBtn")));
  }
  const clearBtn = document.getElementById("btnGhostClear");
  if (clearBtn) clearBtn.classList.toggle("hidden", !rankedState.activeGhost);

  const guideBtn = document.getElementById("btnRankedTierGuide");
  if (guideBtn) {
    guideBtn.classList.toggle("active", rankedState.guideOpen);
    guideBtn.textContent = t("btnRankedTierGuide");
  }
  const exitBtn = document.getElementById("btnRankedExitPractice");
  if (exitBtn) {
    exitBtn.disabled = isRankedLocked();
    exitBtn.textContent = t("btnRankedExitPractice");
  }
  renderRankedTierGuide(divInfo.elemId);
}

function renderRankedTierGuide(activeElemId = "ni") {
  const box = document.getElementById("rankedGuideBox");
  if (!box) return;
  box.classList.toggle("hidden", !rankedState.guideOpen);
  if (!rankedState.guideOpen) return;

  const titleEl = document.getElementById("lblRankedGuideTitle");
  if (titleEl) titleEl.textContent = t("rankedGuideTitle");
  const subEl = document.getElementById("rankedGuideSub");
  if (subEl) subEl.textContent = t("rankedGuideSub");

  const grid = document.getElementById("rankedLadderGrid");
  if (grid) {
    grid.innerHTML = ELEMENT_RANKS.map((el) => {
      const isCur = el.id === activeElemId;
      const nm = getElementName(el);
      const sp = el.spec;
      const modTag = `${sp.tripletMode ? "T1" : ""}${sp.staccatoOn ? "S" : ""}${sp.ghostOn ? "G" : ""}`;
      const rpRange = el.apex ? `${el.minRp.toLocaleString()}+ RP` : `${el.minRp.toLocaleString()}–${(el.minRp + 199).toLocaleString()} RP`;
      const symLabel = el.apex ? `${el.icon} ${nm}` : `${el.icon} ${nm}(${el.sym})`;
      const curTag = isCur ? `<span class="rl-cur-tag">${t("rankedGuideCurTag")}</span>` : "";
      return `<div class="rl-card${isCur ? " is-cur" : ""}${el.apex ? " is-apex" : ""}" style="--el-c:${el.color}">
        <div class="rl-top">
          <span class="rl-name">${symLabel}</span>
          ${curTag}
        </div>
        <div class="rl-rp">${rpRange}</div>
        <div class="rl-spec">Lv${sp.level}${modTag} · ${sp.bpm} BPM · ${sp.numBars}B</div>
      </div>`;
    }).join("");
  }

  const rulesEl = document.getElementById("rankedGuideRules");
  if (rulesEl) {
    const items = t("rankedGuideRules") || [];
    rulesEl.innerHTML = items.map((line) => `<li>${line}</li>`).join("");
  }
}

export function toggleRankedBar(forceOpen = null) {
  const bar = document.getElementById("rankedBar");
  if (!bar) return;
  const willOpen = forceOpen !== null ? forceOpen : bar.classList.contains("hidden");
  if (willOpen) cbs.onBeforeOpen();
  rankedState.open = willOpen;
  bar.classList.toggle("hidden", !willOpen);
  const btn = document.getElementById("btnRanked");
  if (btn) btn.classList.toggle("active", willOpen);
  if (willOpen) {
    renderRankedUi();
    if (!rankedState.authReady) hydrateRankedAuth(false);
  }
  cbs.onUiChange();
  cbs.onStateChange();
}

export function syncRankedLanguage() {
  const setTxt = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  };
  setTxt("btnRankedText", "btnRanked");
  setTxt("lblRankedTitle", "rankedTitle");
  setTxt("btnRankedOpenLb", "btnRankedOpenLb");
  setTxt("btnRankedDailyGhost", "rankedDailyGhostBtn");
  setTxt("btnRankedDailyPlusGhost", "rankedDailyPlusGhostBtn");
  setTxt("btnGhostClear", "ghostClearBtn");
  setTxt("btnShareGhost", "ghostShareBtn");
  if (!rankedState.activeGhost) {
    setRankedMsg("");
  }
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

  const btnGoogle = document.getElementById("btnRankedGoogleSignIn");
  if (btnGoogle) {
    btnGoogle.addEventListener("click", (e) => {
      e.currentTarget.blur();
      handleGoogleSignInClick();
    });
  }
  const btnSignOut = document.getElementById("btnRankedSignOut");
  if (btnSignOut) {
    btnSignOut.addEventListener("click", (e) => {
      e.currentTarget.blur();
      handleGoogleSignOutClick();
    });
  }
  const btnEditNick = document.getElementById("btnRankedEditNick");
  const nickInput = document.getElementById("rankedNickInput");
  const btnSaveNick = document.getElementById("btnRankedSaveNick");
  const btnCancelNick = document.getElementById("btnRankedCancelNick");
  if (btnEditNick) {
    btnEditNick.addEventListener("click", (e) => {
      e.currentTarget.blur();
      rankedState.editingNick = true;
      renderRankedUi();
      if (nickInput) {
        const cur = rankedState.serverNickname || loadSavedNickname() || "";
        nickInput.value = cur;
        nickInput.focus();
        nickInput.select();
      }
    });
  }
  if (btnSaveNick) {
    btnSaveNick.addEventListener("click", (e) => {
      e.currentTarget.blur();
      saveRankedNickname(nickInput ? nickInput.value : "");
    });
  }
  if (btnCancelNick) {
    btnCancelNick.addEventListener("click", (e) => {
      e.currentTarget.blur();
      rankedState.editingNick = false;
      renderRankedUi();
    });
  }
  if (nickInput) {
    nickInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        saveRankedNickname(nickInput.value);
      } else if (e.key === "Escape") {
        e.preventDefault();
        rankedState.editingNick = false;
        renderRankedUi();
      }
    });
  }

  const btnMatch = document.getElementById("btnRankedMatch");
  if (btnMatch) {
    btnMatch.addEventListener("click", (e) => {
      e.currentTarget.blur();
      startRankedMatch();
    });
  }
  const btnOpenLb = document.getElementById("btnRankedOpenLb");
  if (btnOpenLb) {
    btnOpenLb.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cbs.onOpenRankedLeaderboard(getActiveLeagueId());
    });
  }
  const btnTierGuide = document.getElementById("btnRankedTierGuide");
  if (btnTierGuide) {
    btnTierGuide.addEventListener("click", (e) => {
      e.currentTarget.blur();
      rankedState.guideOpen = !rankedState.guideOpen;
      renderRankedUi();
    });
  }
  const btnExitPractice = document.getElementById("btnRankedExitPractice");
  if (btnExitPractice) {
    btnExitPractice.addEventListener("click", (e) => {
      e.currentTarget.blur();
      if (isRankedLocked()) return;
      toggleRankedBar(false);
      cbs.setHitBadge(t("rankedPracticeReturnBadge"), "tight");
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
      setRankedMsg("");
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
      trackEvent("ghost_url_shared", { league: getActiveLeagueId(), tier: getTierForRp().id });
      flashBtnText(btn, t("btnShareCopied"), () => t("ghostShareBtn"));
      cbs.setHitBadge(t("ghostShareCopiedMsg"), "tight");
    });
  }

  syncRankedLanguage();

  // Only hydrate Supabase auth immediately on boot if user already has a token or just returned from Google OAuth
  if (hasStoredSupabaseAuthHint()) {
    hydrateRankedAuth(true);
  }
}
