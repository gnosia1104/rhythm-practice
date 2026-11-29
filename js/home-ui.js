// Home Screen & Lightweight Lv1–Lv6 S-Rank Curriculum Controller
import { app } from "./state.js";
import { t } from "./i18n.js";
import { getDailyStreak, getTodayDateStr } from "./rhythm.js";

const HOME_SEEN_KEY = "rhythm_practice_home_seen_v1";
const HOME_ON_BOOT_KEY = "rhythm_practice_home_on_boot_v2";
const CURR_STORAGE_KEY = "rhythm_practice_curriculum_v1";
export const CURR_REQ_PER_LEVEL = 3;

let currState = {
  sCounts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
  totalRuns: 0,
};

let homeOnBoot = true;

let cbs = {
  onBeforeLeavePractice: () => true,
  onStartContinue: () => {},
  onStartDaily: () => {},
  onStartDailyPlus: () => {},
  onStartRanked: () => {},
  onStartRoom: () => {},
  onStartFree: () => {},
  onStartPitch: () => {},
  onStartEditor: () => {},
  onStartEndless: () => {},
  onStartDrill: () => {},
  onOpenLeaderboard: () => {},
  onOpenDiagnostics: () => {},
  onOpenAchievements: () => {},
  onOpenGuide: () => {},
  onHomeAuthClick: () => {},
  onHomeSignIn: () => {},
  onHomeSignOut: () => {},
  onHomeOpenProfile: () => {},
  getProfileSnapshot: () => null,
  onSaveNickname: async () => false,
  onToggleTheme: () => {},
  onChangeLang: () => {},
  getAuthStatus: () => ({ signedIn: false, nickname: "" }),
  getPracticeSummary: () => ({ totalHits: 0, totalTakes: 0, streak: 0 }),
  getRankedCardSummary: () => "",
  getAchCountSummary: () => "0/24",
  isNightTheme: () => false,
  getCurLang: () => "ko",
};

function loadCurriculum() {
  try {
    const raw = localStorage.getItem(CURR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const sc = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
        if (parsed.sCounts && typeof parsed.sCounts === "object") {
          for (let lv = 1; lv <= 6; lv++) {
            sc[lv] = Math.max(0, Math.min(99, Number(parsed.sCounts[lv]) || 0));
          }
        }
        currState = {
          sCounts: sc,
          totalRuns: Math.max(0, Number(parsed.totalRuns) || 0),
        };
      }
    }
  } catch (_) {}

  // Retroactively seed from existing practice history if curriculum is fresh
  if (currState.totalRuns === 0 && Array.isArray(app.history) && app.history.length > 0) {
    currState.totalRuns = app.history.length;
    for (const h of app.history) {
      const lv = Number(h.lv);
      if (lv >= 1 && lv <= 6 && (h.rank === "S" || h.rank === "S+")) {
        currState.sCounts[lv] = Math.min(CURR_REQ_PER_LEVEL, (currState.sCounts[lv] || 0) + 1);
      }
    }
    persistCurriculum();
  }

  try {
    const savedBoot = localStorage.getItem(HOME_ON_BOOT_KEY);
    // Default ON: always start on Home Screen unless user explicitly switched to skip Home
    homeOnBoot = savedBoot !== "0";
  } catch (_) {}
}

function persistCurriculum() {
  try {
    localStorage.setItem(CURR_STORAGE_KEY, JSON.stringify(currState));
  } catch (_) {}
}

export function getCurriculumStatus() {
  let activeLv = 1;
  let allMastered = true;
  for (let lv = 1; lv <= 6; lv++) {
    if ((currState.sCounts[lv] || 0) < CURR_REQ_PER_LEVEL) {
      activeLv = lv;
      allMastered = false;
      break;
    }
  }
  if (allMastered) activeLv = 6;
  const curCount = Math.min(CURR_REQ_PER_LEVEL, currState.sCounts[activeLv] || 0);
  return {
    activeLv,
    curCount,
    req: CURR_REQ_PER_LEVEL,
    allMastered,
    isFirstTimer: currState.totalRuns === 0 && app.history.length === 0,
    sCounts: { ...currState.sCounts },
  };
}

export function recordCurriculumRun(level, rankGrade) {
  const lv = Math.max(1, Math.min(6, Number(level) || 1));
  currState.totalRuns += 1;
  const prevCount = currState.sCounts[lv] || 0;
  let leveledUpTo = null;
  let progressed = false;

  if (rankGrade === "S" || rankGrade === "S+") {
    if (prevCount < CURR_REQ_PER_LEVEL) {
      currState.sCounts[lv] = prevCount + 1;
      progressed = true;
      if (currState.sCounts[lv] >= CURR_REQ_PER_LEVEL && lv < 6) {
        leveledUpTo = lv + 1;
      }
    }
  }
  persistCurriculum();
  return {
    lv,
    curCount: Math.min(CURR_REQ_PER_LEVEL, currState.sCounts[lv] || 0),
    req: CURR_REQ_PER_LEVEL,
    progressed,
    leveledUpTo,
  };
}

export function isHomeOnBootEnabled() {
  return homeOnBoot;
}

export function setHomeOnBootEnabled(on) {
  homeOnBoot = Boolean(on);
  try {
    localStorage.setItem(HOME_ON_BOOT_KEY, homeOnBoot ? "1" : "0");
  } catch (_) {}
  syncHomeOnBootButton();
}

export function syncHomeOnBootButton() {
  const btn = document.getElementById("btnHomeOnBootToggle");
  if (!btn) return;
  btn.textContent = homeOnBoot ? t("btnHomeOnBootOn") : t("btnHomeOnBootOff");
  btn.classList.toggle("active", homeOnBoot);
}

export function hasSeenHome() {
  try {
    return localStorage.getItem(HOME_SEEN_KEY) === "1";
  } catch (_) {
    return false;
  }
}

export function markHomeSeen() {
  try {
    localStorage.setItem(HOME_SEEN_KEY, "1");
  } catch (_) {}
}

export function shouldStartOnHome(arrivedViaSharedLink) {
  if (arrivedViaSharedLink) return false;
  return Boolean(homeOnBoot);
}

export function setAppView(mode) {
  const next = mode === "home" ? "home" : "practice";
  if (next === "home" && app.viewMode === "practice") {
    const ok = cbs.onBeforeLeavePractice();
    if (ok === false) return false;
  }
  app.viewMode = next;
  if (next === "practice") {
    markHomeSeen();
  }
  const homeEl = document.getElementById("homeView");
  const pracEl = document.getElementById("practiceView");
  if (homeEl) homeEl.classList.toggle("hidden", next !== "home");
  if (pracEl) pracEl.classList.toggle("hidden", next !== "practice");
  document.body.classList.toggle("view-home", next === "home");
  if (next === "home") {
    renderHomeUi();
    try { window.scrollTo(0, 0); } catch (_) {}
  }
  return true;
}

function setHomeAuthMenuOpen(open) {
  const menu = document.getElementById("homeAuthMenu");
  const btn = document.getElementById("btnHomeAuth");
  if (!menu) return;
  const next = Boolean(open);
  menu.classList.toggle("hidden", !next);
  if (btn) btn.setAttribute("aria-expanded", next ? "true" : "false");
}

function escapeHtmlSafe(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setProfileModalMsg(txt, cls = "") {
  const el = document.getElementById("profileNickMsg");
  if (!el) return;
  el.textContent = txt || "";
  el.className = `profile-msg${cls ? " " + cls : ""}${txt ? "" : " hidden"}`;
}

function renderProfileModalContent() {
  const snap = cbs.getProfileSnapshot ? cbs.getProfileSnapshot() : null;
  const titleEl = document.getElementById("profileModalTitle");
  const lblEl = document.getElementById("lblProfileNick");
  const saveBtn = document.getElementById("btnProfileNickSave");
  const statsLnk = document.getElementById("lnkProfileStats");
  const outBtn = document.getElementById("btnProfileSignOut");
  if (titleEl) titleEl.textContent = t("profileModalTitle") || "👤 내 프로필 · 닉네임";
  if (lblEl) lblEl.textContent = t("profileNickLabel") || "공개 닉네임 (실명 비공개)";
  if (saveBtn) saveBtn.textContent = t("profileNickSave") || "저장";
  if (statsLnk) statsLnk.textContent = t("profileStatsLink") || "🏆 랭킹 · 통계 허브 ↗";
  if (outBtn) outBtn.textContent = t("homeAuthSignOutBtn") || "🚪 로그아웃";

  const inp = document.getElementById("profileNickInput");
  if (inp && snap) inp.value = snap.nickname || "";

  const grid = document.getElementById("profileLeaguesGrid");
  if (grid && snap) {
    const leagues = [
      { title: t("rankedLeagueTap") || "⌨️ 탭 리그 (KEY/PAD)", data: snap.tap },
      { title: t("rankedLeagueInst") || "🎸 악기 리그 (AUDIO/MIDI)", data: snap.inst },
    ];
    grid.innerHTML = leagues.map(({ title, data }) => {
      if (!data) return "";
      const rec = `${data.wins || 0}W · ${data.losses || 0}L${data.draws ? ` · ${data.draws}D` : ""}`;
      return `<div class="profile-league-box">
        <div class="profile-lg-name">${escapeHtmlSafe(title)}</div>
        <div class="profile-lg-tier" style="color:${escapeHtmlSafe(data.color || "var(--ink)")}">${escapeHtmlSafe(data.icon || "")} ${escapeHtmlSafe(data.label || "")}</div>
        <div class="profile-lg-meta">${Math.round(Number(data.rp) || 0)} RP · ${rec}</div>
      </div>`;
    }).join("");
  }
}

function setProfileModalOpen(open) {
  const ov = document.getElementById("profileModalOverlay");
  if (!ov) return;
  const next = Boolean(open);
  ov.classList.toggle("hidden", !next);
  if (next) {
    setProfileModalMsg("");
    renderProfileModalContent();
  }
}

export function renderHomeUi() {
  const cur = getCurriculumStatus();
  const lvMap = t("lvBtns") || {};
  const rawLvTitle = String(lvMap[cur.activeLv] || `Lv${cur.activeLv}`);
  const cleanLvTitle = rawLvTitle.replace(/^Lv\d+\s*·\s*/i, "");

  const setTxt = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };

  setTxt("homeSub", t("homeSub"));

  const statsEl = document.getElementById("homeStatsStrip");
  if (statsEl) {
    const ps = cbs.getPracticeSummary ? cbs.getPracticeSummary() : { totalHits: 0, totalTakes: 0, streak: 0 };
    const totalHits = Number(ps.totalHits) || 0;
    const totalTakes = Math.max(Number(ps.totalTakes) || 0, app.history.length);
    const playStreak = Math.max(Number(ps.streak) || 0, getDailyStreak(false));
    let todayDaily = null;
    try {
      const raw = localStorage.getItem(`rhythm_practice_daily_${getTodayDateStr()}`);
      if (raw) todayDaily = JSON.parse(raw);
    } catch (_) {}

    if (totalHits > 0 || totalTakes > 0 || todayDaily) {
      const chips = [];
      if (playStreak > 0) {
        chips.push(`<span class="home-stat-chip accent">${t("homeStatStreak", playStreak)}</span>`);
      } else {
        chips.push(`<span class="home-stat-chip">${t("homeStatTakes", totalTakes)}</span>`);
      }
      if (totalHits > 0) {
        chips.push(`<span class="home-stat-chip">${t("homeStatNotes", totalHits.toLocaleString())}</span>`);
      }
      if (todayDaily && Number.isFinite(Number(todayDaily.acc))) {
        chips.push(`<span class="home-stat-chip done">${t("homeStatDailyDone", Math.round(Number(todayDaily.acc)))}</span>`);
      } else {
        chips.push(`<span class="home-stat-chip">${t("homeStatDailyOpen")}</span>`);
      }
      statsEl.innerHTML = chips.join("");
    } else {
      const fresh = t("homeStatFresh") || [];
      statsEl.innerHTML = fresh.map((txt) => `<span class="home-stat-chip">${txt}</span>`).join("");
    }
  }

  const heroTitleEl = document.getElementById("homeHeroTitle");
  const heroSubEl = document.getElementById("homeHeroSub");
  const heroFillEl = document.getElementById("homeCurrFill");
  const basicsLinkEl = document.getElementById("homeBasicsLink");

  if (heroTitleEl) {
    heroTitleEl.textContent = cur.isFirstTimer ? t("homeStartBasicsTitle") : t("homeContinueTitle");
  }
  if (heroSubEl) {
    if (cur.isFirstTimer) {
      heroSubEl.textContent = t("homeStartBasicsSub");
    } else if (cur.allMastered) {
      heroSubEl.textContent = t("homeCurrMastered");
    } else {
      heroSubEl.textContent = t("homeCurrProgress", cur.activeLv, cleanLvTitle, cur.curCount, cur.req);
    }
  }
  if (heroFillEl) {
    const pct = cur.allMastered ? 100 : Math.round((cur.curCount / cur.req) * 100);
    heroFillEl.style.width = `${pct}%`;
  }
  if (basicsLinkEl) {
    basicsLinkEl.textContent = t("homeBasicsLink");
    basicsLinkEl.classList.toggle("hidden", !cur.isFirstTimer);
  }

  const streak = getDailyStreak(false);
  setTxt("homeDailyTitle", t("homeCardDaily"));
  setTxt("homeDailySub", t("homeCardDailySub", streak));
  setTxt("homeDailyPlusChip", t("homeCardDailyPlusBtn"));

  setTxt("homeRankedTitle", t("homeCardRanked"));
  setTxt("homeRankedSub", cbs.getRankedCardSummary() || t("rankedTrialBadge"));

  setTxt("homeRoomTitle", t("homeCardRoom"));
  setTxt("homeRoomSub", t("homeCardRoomSub"));

  setTxt("homeFreeTitle", t("homeCardFree"));
  setTxt("homeFreeSub", t("homeCardFreeSub"));

  setTxt("homeQuickPitch", t("homeQuickPitch"));
  setTxt("homeQuickEditor", t("homeQuickEditor"));
  setTxt("homeQuickEndless", t("homeQuickEndless"));
  setTxt("homeQuickDrill", t("homeQuickDrill"));

  setTxt("homeFootLb", t("btnLbText") || "🏆 리더보드");
  setTxt("homeFootDiag", t("btnDiag") || "📊 연주 분석");
  setTxt("homeFootAch", `${t("btnAch") || "🏅 도전과제"} (${cbs.getAchCountSummary()})`);
  setTxt("homeFootLearn", t("btnLearnPage"));

  const themeBtn = document.getElementById("btnHomeTheme");
  if (themeBtn) {
    const night = cbs.isNightTheme();
    themeBtn.textContent = night ? "☀️" : "🌙";
    themeBtn.title = night ? t("btnLightMode") : t("btnDarkMode");
  }
  const guideBtn = document.getElementById("btnHomeGuide");
  if (guideBtn) guideBtn.textContent = t("btnTopGuide");

  const auth = cbs.getAuthStatus ? cbs.getAuthStatus() : { signedIn: false, nickname: "" };
  const isSignedIn = Boolean(auth && auth.signedIn);
  const displayNick = (auth && auth.nickname) || "Profile";
  const signOutLabel = t("homeAuthSignOutBtn") || `🚪 ${t("rankedSignOutBtn") || "로그아웃"}`;
  const signInLabel = t("homeLoginBtn") || "🔐 로그인";

  const authBtn = document.getElementById("btnHomeAuth");
  if (authBtn) {
    if (isSignedIn) {
      authBtn.textContent = `👤 ${displayNick} ▾`;
      authBtn.classList.add("signed-in");
    } else {
      authBtn.textContent = signInLabel;
      authBtn.classList.remove("signed-in");
      setHomeAuthMenuOpen(false);
    }
    authBtn.title = t("homeLoginTip");
  }

  setTxt("homeAuthMenuName", displayNick);
  setTxt("homeAuthMenuSub", t("homeAuthSignedInSub") || "Google");
  setTxt("btnHomeAuthProfile", t("homeAuthProfileBtn") || "🏆 랭크 프로필 · 닉네임");
  setTxt("btnHomeAuthSignOut", signOutLabel);

  // Sync Settings Drawer account row (Practice view)
  const settingsSignInBtn = document.getElementById("btnSettingsSignIn");
  const settingsAuthUser = document.getElementById("settingsAuthUser");
  const settingsAuthName = document.getElementById("settingsAuthName");
  const settingsSignOutBtn = document.getElementById("btnSettingsSignOut");
  if (settingsSignInBtn) {
    settingsSignInBtn.textContent = signInLabel;
    settingsSignInBtn.classList.toggle("hidden", isSignedIn);
  }
  if (settingsAuthUser) {
    settingsAuthUser.classList.toggle("hidden", !isSignedIn);
  }
  if (settingsAuthName) {
    settingsAuthName.textContent = `👤 ${displayNick}`;
  }
  if (settingsSignOutBtn) {
    settingsSignOutBtn.textContent = signOutLabel;
  }

  const homeLangSel = document.getElementById("homeLangSelect");
  if (homeLangSel) homeLangSel.value = cbs.getCurLang();

  syncHomeOnBootButton();
}

export function initHomeUi(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };
  loadCurriculum();

  const onClick = (id, fn) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.currentTarget && e.currentTarget.blur) e.currentTarget.blur();
      fn(e);
    });
  };

  onClick("btnBackHome", () => setAppView("home"));

  onClick("homeCardContinue", () => {
    const cur = getCurriculumStatus();
    setAppView("practice");
    cbs.onStartContinue(cur.activeLv);
  });

  onClick("homeCardDaily", () => {
    setAppView("practice");
    cbs.onStartDaily();
  });

  onClick("homeDailyPlusChip", () => {
    setAppView("practice");
    cbs.onStartDailyPlus();
  });

  onClick("homeCardRanked", () => {
    setAppView("practice");
    cbs.onStartRanked();
  });

  onClick("homeCardRoom", () => {
    setAppView("practice");
    cbs.onStartRoom();
  });

  onClick("homeCardFree", () => {
    setAppView("practice");
    cbs.onStartFree();
  });

  onClick("homeQuickPitch", () => {
    setAppView("practice");
    cbs.onStartPitch();
  });

  onClick("homeQuickEditor", () => {
    setAppView("practice");
    cbs.onStartEditor();
  });

  onClick("homeQuickEndless", () => {
    setAppView("practice");
    cbs.onStartEndless();
  });

  onClick("homeQuickDrill", () => {
    setAppView("practice");
    cbs.onStartDrill();
  });

  onClick("btnHomeGuide", () => cbs.onOpenGuide());
  onClick("btnHomeAuth", () => {
    const auth = cbs.getAuthStatus ? cbs.getAuthStatus() : { signedIn: false };
    if (auth && auth.signedIn) {
      const menu = document.getElementById("homeAuthMenu");
      const isOpen = menu && !menu.classList.contains("hidden");
      setHomeAuthMenuOpen(!isOpen);
    } else {
      setHomeAuthMenuOpen(false);
      if (cbs.onHomeSignIn) cbs.onHomeSignIn();
      else cbs.onHomeAuthClick();
    }
  });
  onClick("btnHomeAuthProfile", () => {
    setHomeAuthMenuOpen(false);
    setProfileModalOpen(true);
  });
  onClick("btnProfileClose", () => setProfileModalOpen(false));
  const profileOv = document.getElementById("profileModalOverlay");
  if (profileOv) {
    profileOv.addEventListener("click", (e) => {
      if (e.target === profileOv) setProfileModalOpen(false);
    });
  }
  const handleProfileSave = async () => {
    const inp = document.getElementById("profileNickInput");
    const btn = document.getElementById("btnProfileNickSave");
    if (!inp) return;
    if (btn) btn.disabled = true;
    const ok = await cbs.onSaveNickname(inp.value);
    if (btn) btn.disabled = false;
    if (ok) {
      setProfileModalMsg(t("profileNickSaved") || "✅ 닉네임이 저장되었습니다.", "ok");
      renderHomeUi();
      renderProfileModalContent();
    } else {
      setProfileModalMsg(t("profileNickFailed") || "⚠️ 사용할 수 없는 닉네임입니다 (1~16자).", "err");
    }
  };
  onClick("btnProfileNickSave", handleProfileSave);
  const profileNickIn = document.getElementById("profileNickInput");
  if (profileNickIn) {
    profileNickIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleProfileSave();
      }
    });
  }
  onClick("btnProfileSignOut", async () => {
    setProfileModalOpen(false);
    await cbs.onHomeSignOut();
    renderHomeUi();
  });
  onClick("btnHomeAuthSignOut", async () => {
    setHomeAuthMenuOpen(false);
    await cbs.onHomeSignOut();
    renderHomeUi();
  });
  onClick("btnSettingsSignIn", () => {
    cbs.onHomeSignIn();
  });
  onClick("btnSettingsSignOut", async () => {
    await cbs.onHomeSignOut();
    renderHomeUi();
  });

  document.addEventListener("click", (e) => {
    const wrap = document.getElementById("homeAuthWrap");
    if (wrap && !wrap.contains(e.target)) {
      setHomeAuthMenuOpen(false);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      setHomeAuthMenuOpen(false);
      setProfileModalOpen(false);
    }
  });

  onClick("btnHomeTheme", () => {
    cbs.onToggleTheme();
    renderHomeUi();
  });

  const homeLangSel = document.getElementById("homeLangSelect");
  if (homeLangSel) {
    homeLangSel.addEventListener("change", (e) => {
      cbs.onChangeLang(e.target.value);
      e.target.blur();
    });
  }

  onClick("btnHomeOnBootToggle", () => {
    setHomeOnBootEnabled(!homeOnBoot);
  });

  renderHomeUi();
}
