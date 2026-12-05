// Special Training Module (Gap Click · Look-ahead Fade-out · Call & Response Ear-Copy · BPM Rush)
import { app } from "./state.js";
import { t } from "./i18n.js";

let cbs = {
  updateMeta: () => {},
  newPhrase: () => {},
  onUiChange: () => {},
  onResetTargets: () => {},
};

// -------------------------------------------------------------------------
// Pure Call & Response (C&R) Ear-Training / Rhythm-Copy Timeline Engine
// -------------------------------------------------------------------------
export function isCallResponseActive(extra = {}) {
  if (!(app.callResponseBars === 1 || app.callResponseBars === 2)) return false;
  if (app.dailyDate || app.endlessMode) return false;
  if (app.pitchMode && app.pitchFreeMode) return false;
  if (extra.isRanked || extra.isRoom || extra.demo) return false;
  if (typeof document !== "undefined") {
    const rankedBar = document.getElementById("rankedBar");
    if (rankedBar && !rankedBar.classList.contains("hidden")) return false;
    const roomBar = document.getElementById("roomBar");
    if (roomBar && !roomBar.classList.contains("hidden")) return false;
  }
  return true;
}

export function buildCallResponseSchedule(numBars, chunkBars, ts, bpm) {
  const safeBars = Math.max(1, Math.floor(Number(numBars) || 4));
  const cLen = chunkBars === 2 ? 2 : 1;
  const clickSec = ts.clickSec(bpm);
  const tickSec = clickSec / ts.clickTicks;
  const barSec = ts.clicksPerBar * clickSec;
  const countInSec = ts.countInClicks * clickSec;

  const chunks = [];
  for (let startBar = 0; startBar < safeBars; startBar += cLen) {
    const len = Math.min(cLen, safeBars - startBar);
    const endBar = startBar + len - 1;
    const callStartBar = startBar * 2;
    const respStartBar = callStartBar + len;
    const callStartSec = countInSec + callStartBar * barSec;
    const callEndSec = callStartSec + len * barSec;
    const respStartSec = callEndSec;
    const respEndSec = respStartSec + len * barSec;
    chunks.push({
      idx: chunks.length,
      startBar,
      endBar,
      len,
      callStartBar,
      respStartBar,
      callStartSec,
      callEndSec,
      respStartSec,
      respEndSec,
    });
  }

  const totalTimelineBars = safeBars * 2;
  const totalPlaySec = countInSec + totalTimelineBars * barSec;
  return {
    numBars: safeBars,
    chunkBars: cLen,
    clickSec,
    tickSec,
    barSec,
    countInSec,
    barTicks: ts.barTicks,
    clicksPerBar: ts.clicksPerBar,
    totalTimelineBars,
    totalPlaySec,
    chunks,
  };
}

export function getChunkForBar(schedule, barIdx) {
  if (!schedule || !Array.isArray(schedule.chunks)) return null;
  for (const c of schedule.chunks) {
    if (barIdx >= c.startBar && barIdx <= c.endBar) return c;
  }
  return schedule.chunks[schedule.chunks.length - 1] || null;
}

export function getCallResponsePhaseAt(schedule, elapsed) {
  if (!schedule || !Array.isArray(schedule.chunks) || !schedule.chunks.length) {
    return { phase: null, chunkIdx: -1, barIdx: -1, tickInBar: 0, chunk: null };
  }
  if (elapsed < schedule.countInSec) {
    return { phase: "COUNTIN", chunkIdx: -1, barIdx: -1, tickInBar: 0, chunk: null };
  }
  for (const c of schedule.chunks) {
    if (elapsed >= c.callStartSec && elapsed < c.callEndSec) {
      const rel = elapsed - c.callStartSec;
      const barOff = Math.min(c.len - 1, Math.floor(rel / schedule.barSec));
      const tickInBar = (rel - barOff * schedule.barSec) / schedule.tickSec;
      return { phase: "CALL", chunkIdx: c.idx, barIdx: c.startBar + barOff, tickInBar, chunk: c };
    }
    if (elapsed >= c.respStartSec && elapsed < c.respEndSec) {
      const rel = elapsed - c.respStartSec;
      const barOff = Math.min(c.len - 1, Math.floor(rel / schedule.barSec));
      const tickInBar = (rel - barOff * schedule.barSec) / schedule.tickSec;
      return { phase: "RESPONSE", chunkIdx: c.idx, barIdx: c.startBar + barOff, tickInBar, chunk: c };
    }
  }
  const last = schedule.chunks[schedule.chunks.length - 1];
  return { phase: "DONE", chunkIdx: last.idx, barIdx: last.endBar, tickInBar: schedule.barTicks, chunk: last };
}

export function isCallInputBlockedAt(schedule, elapsed, winSec = 0.12) {
  if (!schedule || !Array.isArray(schedule.chunks)) return false;
  for (const c of schedule.chunks) {
    if (elapsed >= c.callStartSec && elapsed < c.callEndSec) {
      // Allow early Beat-1 anticipation entering this chunk's RESPONSE window
      if (elapsed >= c.respStartSec - winSec) return false;
      // Allow slightly late tail hit from the immediately preceding RESPONSE window
      if (c.idx > 0 && elapsed <= c.callStartSec + winSec) return false;
      return true;
    }
  }
  return false;
}

export function isTimelineBarInCall(schedule, timelineBarIdx) {
  if (!schedule || !Array.isArray(schedule.chunks)) return false;
  for (const c of schedule.chunks) {
    if (timelineBarIdx >= c.callStartBar && timelineBarIdx < c.respStartBar) return true;
  }
  return false;
}

export function cancelRushTimer(resetRound = false) {
  if (app.rushTimerId) {
    window.clearTimeout(app.rushTimerId);
    app.rushTimerId = null;
  }
  if (resetRound) app.rushRound = 0;
}

export function loadRushBest() {
  try {
    const raw = localStorage.getItem("rhythm_practice_rush_best");
    if (raw) {
      const p = JSON.parse(raw);
      if (p && Number.isFinite(p.peakBpm)) return { peakBpm: p.peakBpm, rounds: p.rounds || 0 };
    }
  } catch (_) {}
  return null;
}

export function saveRushBest(bpm, rounds) {
  const prev = loadRushBest();
  const next = {
    peakBpm: prev ? Math.max(prev.peakBpm, bpm) : bpm,
    rounds: prev ? Math.max(prev.rounds, rounds) : rounds,
  };
  try { localStorage.setItem("rhythm_practice_rush_best", JSON.stringify(next)); } catch (_) {}
  syncDrillUi();
  return next;
}

export function clearFadeOutClasses() {
  document.querySelectorAll("#scoreSvg .beat-fade.faded").forEach((n) => n.classList.remove("faded"));
}

export function syncDrillUi() {
  if (typeof document === "undefined") return;
  const bar = document.getElementById("drillBar");
  if (!bar) return;
  const barOpen = !bar.classList.contains("hidden");
  const crOn = app.callResponseBars === 1 || app.callResponseBars === 2;
  const isEcho = crOn && app.callResponseMode !== "ear";
  const isEar = crOn && app.callResponseMode === "ear";
  const anyActive = (app.gapClick !== "OFF") || (app.fadeBeats > 0) || app.rushOn || crOn;
  document.getElementById("btnDrill").classList.toggle("active", barOpen || anyActive);
  cbs.onUiChange();
  document.getElementById("gapClickSelect").value = app.gapClick;
  document.getElementById("fadeOutSelect").value = String(app.fadeBeats);
  const crSel = document.getElementById("callRespSelect");
  if (crSel) crSel.value = isEcho ? String(app.callResponseBars) : "0";
  const earSel = document.getElementById("earCopySelect");
  if (earSel) earSel.value = isEar ? String(app.callResponseBars) : "0";

  const crQuickBtn = document.getElementById("btnCallRespQuick");
  const crQuickTxt = document.getElementById("btnCallRespQuickText");
  if (crQuickBtn) {
    crQuickBtn.classList.toggle("active", isEcho);
    if (crQuickTxt) {
      crQuickTxt.textContent = isEcho
        ? (t("crQuickOn", app.callResponseBars) || `🔁 C&R ${app.callResponseBars}마디`)
        : (t("crQuickOff") || "🔁 C&R 따라치기");
    }
  }
  const earQuickBtn = document.getElementById("btnEarCopyQuick");
  const earQuickTxt = document.getElementById("btnEarCopyQuickText");
  if (earQuickBtn) {
    earQuickBtn.classList.toggle("active", isEar);
    if (earQuickTxt) {
      earQuickTxt.textContent = isEar
        ? (t("earQuickOn", app.callResponseBars) || `👂 청음 ${app.callResponseBars}마디`)
        : (t("earQuickOff") || "👂 청음 카피");
    }
  }
  const rushBtn = document.getElementById("btnRushToggle");
  rushBtn.textContent = app.rushOn ? t("drillRushOn") : t("drillRushOff");
  rushBtn.classList.toggle("active", app.rushOn);
  document.getElementById("rushAccSelect").value = String(app.rushMinAcc);
  const bestEl = document.getElementById("rushBestBadge");
  const best = loadRushBest();
  if (best && best.rounds > 0) {
    bestEl.textContent = t("drillRushBest", best.peakBpm, best.rounds);
    bestEl.classList.remove("hidden");
  } else {
    bestEl.classList.add("hidden");
  }
}

export function applyCallResponseMode(mode, bars, openDrawer = false) {
  const v = bars === 2 ? 2 : (bars === 1 ? 1 : 0);
  const nextMode = v === 0 ? "off" : (mode === "ear" ? "ear" : "echo");
  app.callResponseBars = v;
  app.callResponseMode = nextMode;
  app.callResponseBlind = (nextMode === "ear");
  app.crActivePhase = null;
  app.crActiveChunkIdx = -1;
  app.crRevealedUntilBar = -1;
  if (v > 0 && app.dailyDate) {
    cbs.newPhrase(); // Exit Daily challenge when entering local C&R / Ear-Copy practice
  }
  if (typeof document !== "undefined") {
    if (v > 0 && openDrawer) {
      const bar = document.getElementById("drillBar");
      if (bar) bar.classList.remove("hidden");
    }
    const msgEl = document.getElementById("drillMsg");
    if (msgEl) {
      if (nextMode === "ear") {
        msgEl.style.color = "#4338ca";
        msgEl.textContent = t("earActiveMsg", v) || `👂 ${v}마디 청음 카피 활성 — 악보를 가린 채 듣고 따라 치면 구간 종료 시 정답이 공개됩니다.`;
      } else if (nextMode === "echo") {
        msgEl.style.color = "#0369a1";
        msgEl.textContent = t("crActiveMsg", v) || `🔁 ${v}마디 C&R 따라치기 활성 — 악보를 보며 예시를 듣고 바로 따라 치세요.`;
      } else {
        msgEl.style.color = "var(--muted)";
        msgEl.textContent = t("drillIdleMsg");
      }
    }
  }
  cbs.onResetTargets();
  app.dirtyScore = true;
  cbs.updateMeta();
  syncDrillUi();
}

export function applyCallResponseBars(nextVal, openDrawer = false) {
  applyCallResponseMode("echo", nextVal, openDrawer);
}

export function initDrills(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };

  document.getElementById("btnDrill").addEventListener("click", (e) => {
    e.currentTarget.blur();
    document.getElementById("drillBar").classList.toggle("hidden");
    syncDrillUi();
  });
  document.getElementById("btnDrillClose").addEventListener("click", () => {
    document.getElementById("drillBar").classList.add("hidden");
    syncDrillUi();
  });
  document.getElementById("gapClickSelect").addEventListener("change", (e) => {
    app.gapClick = e.target.value;
    if (app.gapClick !== "OFF" && !app.soundOn) {
      app.soundOn = true; // Ensure metronome is ON so Gap Click has audible ON bars
    }
    e.target.blur();
    app.dirtyScore = true;
    cbs.updateMeta();
    syncDrillUi();
  });
  document.getElementById("fadeOutSelect").addEventListener("change", (e) => {
    app.fadeBeats = Number(e.target.value) || 0;
    clearFadeOutClasses();
    e.target.blur();
    cbs.updateMeta();
    syncDrillUi();
  });
  const crSel = document.getElementById("callRespSelect");
  if (crSel) {
    crSel.addEventListener("change", (e) => {
      e.target.blur();
      applyCallResponseMode("echo", Number(e.target.value) || 0, false);
    });
  }
  const earSel = document.getElementById("earCopySelect");
  if (earSel) {
    earSel.addEventListener("change", (e) => {
      e.target.blur();
      applyCallResponseMode("ear", Number(e.target.value) || 0, false);
    });
  }
  const crQuickBtn = document.getElementById("btnCallRespQuick");
  if (crQuickBtn) {
    crQuickBtn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      const isEcho = app.callResponseMode === "echo";
      const next = !isEcho ? 1 : (app.callResponseBars === 1 ? 2 : 0);
      applyCallResponseMode("echo", next, next > 0);
    });
  }
  const earQuickBtn = document.getElementById("btnEarCopyQuick");
  if (earQuickBtn) {
    earQuickBtn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      const isEar = app.callResponseMode === "ear";
      const next = !isEar ? 1 : (app.callResponseBars === 1 ? 2 : 0);
      applyCallResponseMode("ear", next, next > 0);
    });
  }
  document.getElementById("btnRushToggle").addEventListener("click", (e) => {
    e.currentTarget.blur();
    app.rushOn = !app.rushOn;
    cancelRushTimer(true);
    if (app.rushOn && (app.dailyDate || app.customMode)) {
      cbs.newPhrase(); // Exit Daily/Custom so Rush can generate fresh phrases each round
    }
    const msgEl = document.getElementById("drillMsg");
    msgEl.style.color = "var(--muted)";
    msgEl.textContent = t("drillIdleMsg");
    cbs.updateMeta();
    syncDrillUi();
  });
  document.getElementById("rushAccSelect").addEventListener("change", (e) => {
    app.rushMinAcc = Number(e.target.value) || 90;
    e.target.blur();
  });
  document.getElementById("btnDrillReset").addEventListener("click", (e) => {
    e.currentTarget.blur();
    cancelRushTimer(true);
    app.gapClick = "OFF";
    app.fadeBeats = 0;
    app.callResponseBars = 0;
    app.callResponseMode = "off";
    app.callResponseBlind = false;
    app.crSchedule = null;
    app.crActivePhase = null;
    app.crActiveChunkIdx = -1;
    app.crRevealedUntilBar = -1;
    app.rushOn = false;
    clearFadeOutClasses();
    const msgEl = document.getElementById("drillMsg");
    msgEl.style.color = "var(--muted)";
    msgEl.textContent = t("drillIdleMsg");
    cbs.onResetTargets();
    app.dirtyScore = true;
    cbs.updateMeta();
    syncDrillUi();
  });
}
