// Ranked Rating (Dual-League: Tap KEY/PAD vs Instrument AUDIO/MIDI)
// + True Sight-Reading 5-Second Auto-Start Countdown + Hybrid 1v1 Ghost Opponent Engine
// 1. Real-Player Ghosts via Supabase RPC (get_ghost_from_pool / get_ghost_opponent / submit_ghost_replay)
// 2. Official Tier AI Ghosts (cold-start / offline fallback, realistic per-note ms simulation)
// 3. Serverless Friend/Teacher 1v1 Ghost Challenge URLs (?ghost=...) & Local PB Ghosts
import { app } from "./state.js";
import { t } from "./i18n.js";
import { getTodayDateStr } from "./rhythm.js";
import { computeChartMaxInfo, computeDetailedScore } from "./scoring.js";
import { copyToClipboard, flashBtnText, buildShareUrl } from "./share-card.js?v=20261202a";
import { trackEvent } from "./analytics.js";
import {
  isSupabaseConfigured, getSupabaseClient,
  getSignedInAccount, signInWithGoogleForRanked, signOutAccount,
  subscribeSupabaseAuth, hasStoredSupabaseAuthHint,
  loadSavedNickname, saveNickname, getPersistentClientId,
} from "./supabase-client.js?v=20261129zf";
import {
  RANKED_TIERS, TIER_MAP, ELEMENT_RANKS, ELEM_MAP, RANKED_DIVISIONS,
  getTierForRpValue, getDivisionForRpValue, getTierName, getElementName,
  buildRankedChartSpecForKey, buildSlidingRankedPool,
} from "./ranked-tiers.js";
import {
  bytesToBase64Url, encodeGhostReplayBytes, decodeGhostReplayBytes,
  buildGhostTimeline, buildAiGhostForPhrase, parseFriendGhostParam,
  fetchSupabaseGhostOpponent, fetchSupabaseGhostFromPool, submitGhostReplayOnline,
} from "./ranked-ghost.js";

export {
  RANKED_TIERS, TIER_MAP, ELEMENT_RANKS, ELEM_MAP, RANKED_DIVISIONS,
  getTierName, getElementName, buildRankedChartSpecForKey, buildSlidingRankedPool,
  encodeGhostReplayBytes, decodeGhostReplayBytes,
  buildGhostTimeline, buildAiGhostForPhrase, parseFriendGhostParam,
  fetchSupabaseGhostOpponent, fetchSupabaseGhostFromPool,
};

export const RANKED_STORAGE_KEY = "rhythm_ranked_v1";
const PENDING_FORFEIT_KEY = "rhythm_ranked_pending_forfeit_v1";
const RANKED_PREVIEW_SEC = 5;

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

export function getTierForRp(rp = null) {
  return getTierForRpValue(rp === null ? getLeagueProfile().rp : rp);
}

export function getDivisionForRp(rp = null) {
  return getDivisionForRpValue(rp === null ? getLeagueProfile().rp : rp);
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

export function buildFriendGhostChallengeUrl() {
  const r = app.lastResult;
  if (!r || !app.phrase || !app.phrase.targets || !app.phrase.targets.length) return "";
  const nick = (loadSavedNickname() || `Player-${getPersistentClientId().slice(-4)}`).slice(0, 14);
  const prof = getLeagueProfile();
  const tier = getTierForRp(prof.rp);
  const restErrs = r.sustainStats ? (r.sustainStats.restErrs || 0) : 0;
  const payload = {
    v: 1,
    n: nick,
    t: tier.id,
    r: prof.rp,
    s: Math.round(r.score || 0),
    a: Math.round((r.total ? (r.hits / r.total) * 100 : 0) * 10) / 10,
    d: Math.round((r.sd || 0) * 10) / 10,
    b: encodeGhostReplayBytes(app.phrase.targets, restErrs, r.extra || 0),
  };
  const token = `G1_${bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)))}`;
  const baseUrl = buildShareUrl();
  return `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}ghost=${encodeURIComponent(token)}`;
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
      const leagueProf = getLeagueProfile(leagueId);
      submitGhostReplayOnline({
        chartKey, score, maxScore, acc, sd, bpm, level, inputMode, targets, restErrs, extraHits,
        tierId: getTierForRp(leagueProf.rp).id,
        rating: leagueProf.rp,
        nickname: getRankedDisplayNickname(),
        isOfficial: isOfficialRankedSignedIn(),
      });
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

const RANKED_TXT_BINDINGS = [
  ["btnRankedText", "btnRanked"],
  ["lblRankedTitle", "rankedTitle"],
  ["btnRankedOpenLb", "btnRankedOpenLb"],
  ["btnRankedDailyGhost", "rankedDailyGhostBtn"],
  ["btnRankedDailyPlusGhost", "rankedDailyPlusGhostBtn"],
  ["btnGhostClear", "ghostClearBtn"],
  ["btnShareGhost", "ghostShareBtn"],
];

export function syncRankedLanguage() {
  for (const [id, key] of RANKED_TXT_BINDINGS) {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  }
  if (!rankedState.activeGhost) {
    setRankedMsg("");
  }
  renderRankedUi();
  if (rankedState.activeGhost) renderGhostHud(0, rankedState.activeGhost.score, "READY");
}

export function initRanked(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };
  loadRankedState();

  const nickInput = document.getElementById("rankedNickInput");
  const clickBindings = [
    ["btnRanked", () => toggleRankedBar()],
    ["btnRankedClose", () => toggleRankedBar(false)],
    ["btnRankedGoogleSignIn", () => handleGoogleSignInClick()],
    ["btnRankedSignOut", () => handleGoogleSignOutClick()],
    ["btnRankedEditNick", () => {
      rankedState.editingNick = true;
      renderRankedUi();
      if (nickInput) {
        nickInput.value = rankedState.serverNickname || loadSavedNickname() || "";
        nickInput.focus();
        nickInput.select();
      }
    }],
    ["btnRankedSaveNick", () => saveRankedNickname(nickInput ? nickInput.value : "")],
    ["btnRankedCancelNick", () => { rankedState.editingNick = false; renderRankedUi(); }],
    ["btnRankedMatch", () => startRankedMatch()],
    ["btnRankedOpenLb", () => cbs.onOpenRankedLeaderboard(getActiveLeagueId())],
    ["btnRankedTierGuide", () => { rankedState.guideOpen = !rankedState.guideOpen; renderRankedUi(); }],
    ["btnRankedExitPractice", () => {
      if (isRankedLocked()) return;
      toggleRankedBar(false);
      cbs.setHitBadge(t("rankedPracticeReturnBadge"), "tight");
    }],
    ["btnRankedDailyGhost", () => armDailyGhostBattle(false)],
    ["btnRankedDailyPlusGhost", () => armDailyGhostBattle(true)],
    ["btnGhostClear", () => { clearActiveGhost(); setRankedMsg(""); }],
    ["btnGhostHudClose", () => clearActiveGhost()],
    ["btnShareGhost", async (btn) => {
      const url = buildFriendGhostChallengeUrl();
      if (!url) return;
      await copyToClipboard(url);
      trackEvent("ghost_url_shared", { league: getActiveLeagueId(), tier: getTierForRp().id });
      flashBtnText(btn, t("btnShareCopied"), () => t("ghostShareBtn"));
      cbs.setHitBadge(t("ghostShareCopiedMsg"), "tight");
    }],
  ];
  for (const [id, fn] of clickBindings) {
    document.getElementById(id)?.addEventListener("click", (e) => {
      e.currentTarget.blur();
      fn(e.currentTarget);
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

  syncRankedLanguage();

  // Only hydrate Supabase auth immediately on boot if user already has a token or just returned from Google OAuth
  if (hasStoredSupabaseAuthHint()) {
    hydrateRankedAuth(true);
  }
}
