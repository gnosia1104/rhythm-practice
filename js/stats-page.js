// Dedicated Stats Hub Controller (stats.html: Leaderboard · Personal Analytics · Achievements)
import { I18N, getCurLang, setCurLang, t } from "./i18n.js";
import { initAchievements, syncAchievementsLanguage, renderAchievementsUi } from "./achievements.js?v=20261129zg";
import { initDiagnostics, syncDiagnosticsLanguage, renderDiagnosticsUi } from "./diagnostics.js?v=20261129zk";
import { initLeaderboard, syncLeaderboardLanguage, toggleLeaderboardBar } from "./leaderboard.js?v=20261129zg";
import {
  loadRankedState, getDivisionForRp, getDivisionLabel, getActiveLeagueId, getLeagueProfile,
  isOfficialRankedSignedIn, getRankedDisplayNickname, saveRankedNickname,
} from "./ranked.js?v=20261129zg";
import { getSignedInAccount, hasStoredSupabaseAuthHint } from "./supabase-client.js?v=20261129zf";

const THEME_STORAGE_KEY = "rhythm_practice_theme_v1";
const VALID_TABS = new Set(["leaderboard", "analytics", "achievements"]);
let activeTab = "leaderboard";
let toastTimer = null;

function isNightTheme() {
  return document.documentElement.dataset.theme === "night";
}

function syncThemeBtn() {
  const btn = document.getElementById("btnStatsTheme");
  if (!btn) return;
  const night = isNightTheme();
  btn.textContent = night ? "☀️" : "🌙";
  btn.title = night ? t("btnLightMode") : t("btnDarkMode");
}

function applyTheme(night) {
  if (night) document.documentElement.dataset.theme = "night";
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem(THEME_STORAGE_KEY, night ? "night" : "light"); } catch (_) {}
  syncThemeBtn();
}

function showToast(msg, cls = "") {
  const el = document.getElementById("statsToast");
  if (!el || !msg) return;
  el.textContent = msg;
  el.className = `stats-toast${cls ? " " + cls : ""}`;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.add("hidden"), 2600);
}

function setActiveTab(tab, opts = {}) {
  const next = VALID_TABS.has(tab) ? tab : "leaderboard";
  activeTab = next;

  document.querySelectorAll(".stats-tab-btn").forEach((btn) => {
    const on = btn.dataset.statsTab === next;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  });

  const lbBar = document.getElementById("lbBar");
  const diagBar = document.getElementById("diagBar");
  const achBar = document.getElementById("achBar");
  if (lbBar) lbBar.classList.toggle("hidden", next !== "leaderboard");
  if (diagBar) diagBar.classList.toggle("hidden", next !== "analytics");
  if (achBar) achBar.classList.toggle("hidden", next !== "achievements");

  if (next === "leaderboard") {
    toggleLeaderboardBar(true, opts.sub || null, opts.league || null, opts.date || null);
  } else if (next === "analytics") {
    renderDiagnosticsUi();
  } else if (next === "achievements") {
    renderAchievementsUi();
  }

  if (opts.updateUrl !== false && location.protocol !== "file:") {
    try {
      const url = new URL(location.href);
      url.searchParams.set("tab", next);
      if (next !== "leaderboard") {
        url.searchParams.delete("sub");
        url.searchParams.delete("league");
        url.searchParams.delete("date");
      }
      history.replaceState(null, "", url.pathname + url.search);
    } catch (_) {}
  }
}

function applyStatsLanguage(lang) {
  if (!I18N[lang]) return;
  setCurLang(lang);
  try { localStorage.setItem("rhythm_practice_lang", lang); } catch (_) {}
  document.documentElement.lang = lang;
  const sel = document.getElementById("statsLangSelect");
  if (sel) sel.value = lang;

  const backEl = document.getElementById("lnkStatsBack");
  if (backEl) backEl.textContent = t("btnBackHome");
  document.querySelectorAll(".pro-preview-pill").forEach((el) => {
    el.textContent = t("proFreePreviewPill");
  });

  syncThemeBtn();
  syncAchievementsLanguage();
  syncDiagnosticsLanguage();
  syncLeaderboardLanguage();
}

// Boot
loadRankedState();

initAchievements({
  onUiChange: () => {},
  playUnlockChime: () => {},
  onProgressChanged: () => {},
});

initDiagnostics({
  onUiChange: () => {},
  onApplyWeaknessDrill: (weak) => {
    const d = (weak && weak.drill) || {};
    const lv = Math.max(1, Math.min(6, Number(d.level) || 1));
    const tri = Number(d.tripletMode) || 0;
    const lbl = (weak && weak.label) || "";
    const qs = new URLSearchParams({ focus_lv: String(lv), focus_tri: String(tri) });
    if (d.focusTarget) qs.set("focus_target", String(d.focusTarget));
    if (Number.isInteger(d.focusBeat)) qs.set("focus_beat", String(d.focusBeat));
    if (Number.isInteger(d.focusBar4)) qs.set("focus_bar4", String(d.focusBar4));
    if (d.focusBars) qs.set("focus_bars", String(d.focusBars));
    if (d.focusBpm) qs.set("focus_bpm", String(d.focusBpm));
    if (Array.isArray(d.tags) && d.tags.length) qs.set("focus_tags", d.tags.join(" · "));
    if (lbl) qs.set("focus_lbl", lbl);
    location.href = `index.html?${qs.toString()}`;
  },
  setHitBadge: (msg, cls) => showToast(msg, cls),
});

let signedInOfficial = false;
initLeaderboard({
  onUiChange: () => {},
  setHitBadge: (msg, cls) => showToast(msg, cls),
  getActiveRankedLeague: () => getActiveLeagueId(),
  getRankedDivisionInfo: (rp) => {
    const d = getDivisionForRp(rp);
    return { icon: d.icon, label: getDivisionLabel(rp), color: d.color };
  },
  getMyRankedSnapshot: (lg) => {
    if (!signedInOfficial && !isOfficialRankedSignedIn()) return null;
    const p = getLeagueProfile(lg);
    if ((p.wins + p.losses + p.draws) <= 0) return null;
    return {
      nickname: getRankedDisplayNickname(),
      rp: p.rp,
      peak_rp: p.peakRp,
      wins: p.wins,
      losses: p.losses,
      draws: p.draws,
      best_streak: p.bestStreak,
    };
  },
  onSyncRankedNickname: async (nick) => saveRankedNickname(nick),
  onPlayDailyDate: (dateStr, isPlus) => {
    const key = isPlus ? "dailyplus" : "daily";
    location.href = `index.html?${key}=${encodeURIComponent(dateStr)}`;
  },
  onBeforeOpen: () => {},
});

// Wire top controls & tabs
document.getElementById("btnStatsTheme")?.addEventListener("click", (e) => {
  e.currentTarget.blur();
  applyTheme(!isNightTheme());
});
document.getElementById("statsLangSelect")?.addEventListener("change", (e) => {
  applyStatsLanguage(e.target.value);
  e.target.blur();
});
document.querySelectorAll(".stats-tab-btn").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    setActiveTab(btn.dataset.statsTab);
  });
});

// Sync language & open requested tab
applyStatsLanguage(getCurLang());
const params = new URLSearchParams(location.search || "");
const bootTab = params.get("tab") || "leaderboard";
const bootSub = params.get("sub") || null;
const bootLeague = params.get("league") || null;
const bootDate = params.get("date") || null;
setActiveTab(bootTab, { sub: bootSub, league: bootLeague, date: bootDate, updateUrl: false });

// Check existing Supabase Auth session passively if user previously signed in
if (hasStoredSupabaseAuthHint()) {
  getSignedInAccount().then((acc) => {
    if (acc && acc.id) {
      signedInOfficial = true;
      if (activeTab === "leaderboard") {
        toggleLeaderboardBar(true);
      }
    }
  }).catch(() => {});
}
