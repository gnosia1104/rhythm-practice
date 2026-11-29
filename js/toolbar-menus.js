// Unified Settings Slide-Over Drawer, Compact Header Badges & Click Volume
import { app, getTimeSig, tripletsAllowed } from "./state.js";
import { t } from "./i18n.js";
import { setClickMasterGainVol, ensureAudioCtx, scheduleClick } from "./audio-out.js";

const AUTO_CLOSE_BTN_IDS = new Set([
  "btnRanked", "btnDaily", "btnDailyPlus", "btnRoom", "btnLeaderboard",
  "btnPitchBeta", "btnEditor", "btnDrill", "btnDiagnostics", "btnAchievements",
  "btnSyncCal", "btnTour", "btnGuide", "btnFeedback", "btnPrint", "btnSettingsOpenLog",
]);

export function isSettingsDrawerOpen() {
  const drawer = document.getElementById("settingsDrawer");
  return Boolean(drawer && !drawer.classList.contains("hidden"));
}

export function setSettingsDrawerOpen(open, focusSectionId = null) {
  const drawer = document.getElementById("settingsDrawer");
  const backdrop = document.getElementById("settingsBackdrop");
  const btn = document.getElementById("btnSettingsDrawer");
  if (!drawer) return;
  const next = Boolean(open);
  drawer.classList.toggle("hidden", !next);
  if (backdrop) backdrop.classList.toggle("hidden", !next);
  if (btn) {
    btn.setAttribute("aria-expanded", next ? "true" : "false");
    btn.classList.toggle("active", next);
  }
  document.body.classList.toggle("drawer-open", next);
  if (next && focusSectionId) {
    const sec = document.getElementById(focusSectionId);
    if (sec) {
      sec.scrollIntoView({ behavior: "smooth", block: "start" });
      sec.classList.remove("settings-sec-flash");
      void sec.offsetWidth;
      sec.classList.add("settings-sec-flash");
    }
  }
  syncAllDropdownBadges();
}

export function closeAllToolbarMenus() {
  setSettingsDrawerOpen(false);
}

export function syncAllDropdownBadges() {
  const allowTri = tripletsAllowed(app.level, getTimeSig());
  const effTri = allowTri ? app.tripletMode : 0;
  const tTag = effTri === 2 ? "T2" : (effTri === 1 ? "T1" : "");
  const lvFlags = `${tTag}${app.staccatoOn ? "S" : ""}${app.ghostOn ? "G" : ""}`;

  // Compact score-options summary pill inside settings header or tooltip
  const diffBadge = document.getElementById("diffSummaryBadge");
  if (diffBadge) {
    const parts = [`Lv${app.level}${lvFlags}`, app.timeSig, `${app.numBars}B`];
    diffBadge.textContent = parts.join(" · ");
  }

  // Active mode pill in 1-row Practice Header (hidden during plain free practice)
  const modeTag = document.getElementById("practiceModeTag");
  if (modeTag) {
    let tagText = "";
    let tagCls = "";
    const roomOpen = !document.getElementById("roomBar")?.classList.contains("hidden");
    const rankedOpen = !document.getElementById("rankedBar")?.classList.contains("hidden");
    if (roomOpen) {
      tagText = t("btnRoom") || "⚔️ 방 대결";
      tagCls = "mode-room";
    } else if (rankedOpen) {
      tagText = t("btnRanked") || "🏆 랭크";
      tagCls = "mode-ranked";
    } else if (app.dailyDate) {
      tagText = app.dailyPlus ? (t("btnDailyPlus") || "🔥 데일리+") : (t("btnDaily") || "🏆 데일리");
      tagCls = "mode-daily";
    } else if (app.endlessMode) {
      tagText = app.suddenDeath ? "💀 SD3" : "♾️ Endless";
      tagCls = "mode-endless";
    } else if (app.pitchMode) {
      tagText = t("btnPitch") || "🎼 음정";
      tagCls = "mode-pitch";
    } else if (app.customMode) {
      tagText = "✏️ Custom";
      tagCls = "mode-custom";
    }
    modeTag.textContent = tagText;
    modeTag.className = `practice-mode-tag${tagCls ? " " + tagCls : ""}${tagText ? "" : " hidden"}`;
  }

  // Settings gear active indicator dot
  const anySpecial =
    (app.gapClick !== "OFF") || (app.fadeBeats > 0) || app.rushOn ||
    app.pitchMode || app.endlessMode || app.suddenDeath ||
    app.staccatoOn || app.ghostOn || effTri > 0 || !app.soundOn || app.blindGrade;
  const settingsBtn = document.getElementById("btnSettingsDrawer");
  const dot = document.getElementById("toolsActiveDot");
  if (settingsBtn) {
    settingsBtn.classList.toggle("active", isSettingsDrawerOpen());
  }
  if (dot) {
    dot.classList.toggle("hidden", !anySpecial);
  }

  // Compact input-mode status chip in 1-row Practice Header
  const inBtn = document.getElementById("btnQuickInput");
  const inLbl = document.getElementById("inputMenuLabel");
  if (inBtn && inLbl) {
    const lblKey = app.audioOn ? "btnInAudio" : (app.midiOn ? "btnInMidi" : (app.showTouchDock ? "btnPad" : "btnInKey"));
    inLbl.textContent = t(lblKey);
    inBtn.classList.toggle("active", app.audioOn || app.midiOn);
  }
}

export const syncToolsMenuBadge = syncAllDropdownBadges;

export function syncClickVol(val, persist = true) {
  const v = Math.max(0, Math.min(200, Math.round(Number(val) || 0)));
  app.clickVol = v;
  const slider = document.getElementById("clickVolSlider");
  const valEl = document.getElementById("clickVolVal");
  if (slider) slider.value = String(v);
  if (valEl) valEl.textContent = `${v}%`;
  setClickMasterGainVol(v);
  if (persist) {
    try { localStorage.setItem("rhythm_practice_click_vol", String(v)); } catch (_) {}
  }
}

export function syncGuideUi() {
  const guideCard = document.getElementById("guideCard");
  const guideToggleHint = document.getElementById("guideToggleHint");
  if (!guideCard || !guideToggleHint) return;
  const opened = guideCard.open;
  guideToggleHint.textContent = opened ? t("guideClose") : t("guideOpen");
}

export function initToolbarMenus() {
  const btnSettings = document.getElementById("btnSettingsDrawer");
  const btnClose = document.getElementById("btnSettingsClose");
  const backdrop = document.getElementById("settingsBackdrop");
  const drawer = document.getElementById("settingsDrawer");
  const btnQuickInput = document.getElementById("btnQuickInput");

  if (btnSettings) {
    btnSettings.addEventListener("click", (e) => {
      e.stopPropagation();
      e.currentTarget.blur();
      setSettingsDrawerOpen(!isSettingsDrawerOpen());
    });
  }
  if (btnQuickInput) {
    btnQuickInput.addEventListener("click", (e) => {
      e.stopPropagation();
      e.currentTarget.blur();
      setSettingsDrawerOpen(true, "settingsSecInput");
    });
  }
  if (btnClose) {
    btnClose.addEventListener("click", (e) => {
      e.stopPropagation();
      e.currentTarget.blur();
      setSettingsDrawerOpen(false);
    });
  }
  if (backdrop) {
    backdrop.addEventListener("click", () => setSettingsDrawerOpen(false));
  }

  if (drawer) {
    drawer.addEventListener("click", (e) => {
      const btn = e.target.closest("button, a");
      if (!btn) return;
      if (AUTO_CLOSE_BTN_IDS.has(btn.id)) {
        window.setTimeout(() => setSettingsDrawerOpen(false), 0);
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.code === "Escape" && isSettingsDrawerOpen()) {
      setSettingsDrawerOpen(false);
    }
  });

  ["btnEdClose", "btnCalClose", "btnDrillClose", "btnPitchClose", "btnFbClose", "btnRoomClose", "btnLbClose", "btnRankedClose"].forEach((id) => {
    const elBtn = document.getElementById(id);
    if (elBtn) elBtn.addEventListener("click", () => window.setTimeout(syncAllDropdownBadges, 0));
  });

  const volSlider = document.getElementById("clickVolSlider");
  if (volSlider) {
    volSlider.addEventListener("input", (e) => {
      syncClickVol(e.target.value, true);
    });
    volSlider.addEventListener("change", (e) => {
      syncClickVol(e.target.value, true);
      e.target.blur();
      if ((app.state === "READY" || app.state === "DONE") && app.clickVol > 0) {
        const ctx = ensureAudioCtx();
        scheduleClick(ctx, ctx.currentTime + 0.02, 1318.51, 0.32);
      }
    });
  }
}
