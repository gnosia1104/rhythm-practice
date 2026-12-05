// Practice Toolbar, Settings Drawer Controls, Theme, Touch Pad Dock & Audio/MIDI Sliders
import { t } from "./i18n.js";
import { app, audioIn, edState, tripletsAllowed, deriveInputMode, markIntroCursorManualOverride } from "./state.js";
import { getAudioCtx, ensureAudioCtx, stopScheduledAudio, startKeyHoldTone, stopKeyHoldTone } from "./audio-out.js";
import { populateAudioDevices, startAudioInput } from "./audio-in.js?v=20261205i";
import { midiIn, startMidiInput } from "./midi-in.js";
import { makeDefaultBar, applyCustomToApp, renderEditorUi, pushEdUndo } from "./editor.js?v=20261205a";
import { isRoomCountingDown } from "./room.js?v=20261205b";
import { renderEndlessHud, buildEndlessPreviewPhrase } from "./endless.js?v=20261203c";
import { resetSuddenDeathRunState, renderSdLivesHud } from "./sudden-death.js?v=20261205f";
import { onAudioNoiseCalDone } from "./audio-wizard.js";
import { recordCalibrationTap, toggleCalBar } from "./calibration.js";
import { syncPitchUi } from "./pitch-ui.js?v=20261204d";
import { renderLog, showResultCard } from "./results-ui.js?v=20261205h";
import { renderHomeUi, setAppView } from "./home-ui.js?v=20261204g";
import { handleHit, closeKeySustain, closeKeyStaccato } from "./play-grading.js";

const THEME_STORAGE_KEY = "rhythm_practice_theme_v1";
const BT_OUTPUT_RE = /(?:bluetooth|airpods|galaxy\s?buds|pixel\s?buds|earbuds|beats|wh-1000|wf-1000|bose\s?qc|jabra|btooth|hands-free|a2dp)/i;
let btHintShown = false;

export function detectBluetoothOutputLabel(devices) {
  if (!Array.isArray(devices)) return "";
  for (const d of devices) {
    if (!d || d.kind !== "audiooutput") continue;
    const lbl = String(d.label || "").trim();
    if (lbl && BT_OUTPUT_RE.test(lbl)) return lbl;
  }
  return "";
}

function showBluetoothLatencyToast(titleText = null, descText = null) {
  const stack = document.getElementById("achToastStack");
  if (!stack || document.getElementById("btLatencyToast")) return;
  const el = document.createElement("div");
  el.id = "btLatencyToast";
  el.className = "ach-toast bt-toast";
  el.innerHTML = `<div class="ach-toast-body">
      <div class="ach-toast-title">${titleText || t("btToastTitle")}</div>
      <div class="ach-toast-desc">${descText || t("btToastDesc")}</div>
      <div class="bt-toast-actions">
        <button type="button" class="bt-toast-cal-btn">${t("btToastCalBtn")}</button>
        <button type="button" class="bt-toast-close-btn" aria-label="Close">✕</button>
      </div>
    </div>`;
  const removeToast = () => {
    if (el.parentNode) el.parentNode.removeChild(el);
  };
  el.querySelector(".bt-toast-cal-btn")?.addEventListener("click", () => {
    removeToast();
    if (app.viewMode !== "practice") setAppView("practice");
    toggleCalBar(true);
    document.getElementById("calBar")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  el.querySelector(".bt-toast-close-btn")?.addEventListener("click", removeToast);
  stack.appendChild(el);
  window.setTimeout(() => {
    el.classList.add("fade-out");
    window.setTimeout(removeToast, 450);
  }, 12000);
}

export function isConsistentLagPattern({ mean = 0, sd = 999, hits = 0, inputMode = "", soundOn = true, keyLatencyMs = 0 }) {
  if (!soundOn || (keyLatencyMs || 0) > 0) return false;
  if (inputMode !== "KEY" && inputMode !== "PAD") return false;
  if ((hits || 0) < 6) return false;
  return Number.isFinite(mean) && Number.isFinite(sd) && mean >= 80 && sd <= 35;
}

export function maybeHintBluetoothLagAfterRun({ mean = 0, sd = 999, hits = 0, inputMode = "", soundOn = true }) {
  if (btHintShown) return false;
  if (!isConsistentLagPattern({ mean, sd, hits, inputMode, soundOn, keyLatencyMs: app.keyLatencyMs })) {
    return false;
  }
  btHintShown = true;
  showBluetoothLatencyToast(t("btLagToastTitle", Math.round(mean)), t("btLagToastDesc"));
  return true;
}

async function checkBluetoothOutputHint() {
  if (btHintShown) return;
  if (app.state === "COUNTIN" || app.state === "PLAY" || app.state === "DEMO" || app.state === "CAL") return;
  if (!app.soundOn || (app.keyLatencyMs || 0) > 0) return;
  const ctx = getAudioCtx();
  const highOutLat = Boolean(ctx && Number.isFinite(ctx.outputLatency) && ctx.outputLatency >= 0.08);
  let btLbl = "";
  if (!highOutLat && navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      btLbl = detectBluetoothOutputLabel(devs);
    } catch (_) {}
  }
  if (!highOutLat && !btLbl) return;
  btHintShown = true;
  showBluetoothLatencyToast();
}

let cbs = {
  handleMainStartAction: () => {},
  handleMainStopAction: () => {},
  handleMainNewAction: () => {},
  handleMainDemoAction: () => {},
  setBpm: () => {},
  newPhrase: () => {},
  updateMeta: () => {},
  setHitBadge: () => {},
  selectInputMode: () => {},
  applyLanguage: () => {},
  loadDailyChallenge: () => {},
};

export function meterPct(val) {
  return Math.min(100, Math.sqrt(Math.max(0, val) / 0.5) * 100);
}

export function setLevel(lv) {
  app.level = Math.max(1, Math.min(12, Number(lv) || 1));
  cbs.newPhrase();
}

export function isNightTheme() {
  return document.documentElement.dataset.theme === "night";
}

export function syncThemeButton() {
  const btn = document.getElementById("btnDarkMode");
  if (!btn) return;
  const night = isNightTheme();
  btn.textContent = night ? t("btnLightMode") : t("btnDarkMode");
  btn.classList.toggle("active", night);
}

export function applyTheme(night, persist = true) {
  if (night) document.documentElement.dataset.theme = "night";
  else delete document.documentElement.dataset.theme;
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, night ? "night" : "light"); } catch (_) {}
  }
  syncThemeButton();
  renderHomeUi();
}

export function syncTouchDock() {
  const dockVisible = Boolean(app.keyOn && app.showTouchDock);
  document.getElementById("touchDock")?.classList.toggle("visible", dockVisible);
  document.body.classList.toggle("has-dock", dockVisible);
  const padBtn = document.getElementById("btnTouchPad");
  if (padBtn) {
    padBtn.classList.toggle("active", Boolean(app.showTouchDock));
    padBtn.setAttribute("aria-pressed", app.showTouchDock ? "true" : "false");
    padBtn.textContent = t(app.showTouchDock ? "btnPadOn" : "btnPadOff");
  }
  syncPitchUi();
}

export function syncGain(mult) {
  const clamped = Math.max(1, Math.min(20, mult));
  audioIn.gain = clamped;
  for (const id of ["gainSlider", "drawerGainSlider"]) {
    const el = document.getElementById(id);
    if (el) el.value = String(clamped);
  }
  for (const id of ["gainVal", "drawerGainVal"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = `${clamped}x`;
  }
}

export function syncThreshold(pct) {
  const clamped = Math.max(2, Math.min(48, pct));
  audioIn.threshold = clamped / 100;
  for (const id of ["thrSlider", "drawerThrSlider"]) {
    const el = document.getElementById(id);
    if (el) el.value = String(clamped);
  }
  for (const id of ["thrVal", "drawerThrVal"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = `${clamped}%`;
  }
  const meterThr = document.getElementById("meterThr");
  const meterSusThr = document.getElementById("meterSusThr");
  if (meterThr) meterThr.style.left = `${Math.min(98, meterPct(audioIn.threshold)).toFixed(1)}%`;
  if (meterSusThr) meterSusThr.style.left = `${Math.min(96, meterPct(audioIn.threshold * 0.28)).toFixed(1)}%`;
}

export function syncDrawerMidiStatus(devices = []) {
  const el = document.getElementById("drawerMidiStatus");
  if (!el) return;
  if (!midiIn.supported) {
    el.textContent = t("drawerMidiUnsupported");
  } else if (devices && devices.length > 0) {
    const fn = t("drawerMidiConnected");
    el.textContent = typeof fn === "function" ? fn(devices[0]) : `🎹 ${devices[0]}`;
  } else {
    el.textContent = t("drawerMidiIdle");
  }
}

function bindBpmInput(el) {
  if (!el) return;
  const commit = () => {
    const digits = el.value.replace(/[^0-9]/g, "");
    if (!digits) { el.value = String(app.bpm); return; }
    cbs.setBpm(Number(digits));
  };
  el.addEventListener("focus", () => el.select());
  el.addEventListener("blur", commit);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); commit(); el.blur(); }
    else if (e.key === "Escape") { e.preventDefault(); el.value = String(app.bpm); el.blur(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); cbs.setBpm(app.bpm + 1); el.select(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); cbs.setBpm(app.bpm - 1); el.select(); }
  });
}

const padForceReleasers = [];
let padGlobalGuardsBound = false;
let lastPadTouchMs = 0;

export function releaseAllTouchPads(emitSustainClose = false) {
  for (const fn of padForceReleasers) fn(emitSustainClose);
}

function bindTouchPad(padEl, hitKind = "NORMAL") {
  if (!padEl) return;
  const padCode = padEl.id || (hitKind === "GHOST" ? "padGhost" : "padMain");
  const activePointers = new Set();
  let pressTimeMs = 0;
  let clearTimerId = null;

  const setPressed = (on, immediate = false) => {
    if (clearTimerId) {
      window.clearTimeout(clearTimerId);
      clearTimerId = null;
    }
    if (on) {
      pressTimeMs = performance.now();
      padEl.classList.add("pressed");
      return;
    }
    if (immediate) {
      padEl.classList.remove("pressed");
      return;
    }
    const remain = 70 - (performance.now() - pressTimeMs);
    if (remain > 8) {
      clearTimerId = window.setTimeout(() => {
        clearTimerId = null;
        if (activePointers.size === 0) padEl.classList.remove("pressed");
      }, remain);
    } else {
      padEl.classList.remove("pressed");
    }
  };

  const finishRelease = (emitSustainClose = true, immediateVisual = false) => {
    const hadActive = activePointers.size > 0 || app.heldKeyCodes.has(padCode) || padEl.classList.contains("pressed");
    activePointers.clear();
    if (!hadActive) return;
    setPressed(false, immediateVisual);
    app.heldKeyCodes.delete(padCode);
    stopKeyHoldTone(padCode);
    if (!emitSustainClose) return;
    const ctx = getAudioCtx();
    if (ctx) {
      const relElapsed = (ctx.currentTime - app.keyLatencyMs / 1000) - app.startAudioT;
      if (app.activeKeySustain && app.activeKeySustain.code === padCode) {
        closeKeySustain(relElapsed, false);
      }
      if (app.activeKeyStac && app.activeKeyStac.code === padCode) {
        closeKeyStaccato(relElapsed);
      }
    }
  };
  padForceReleasers.push((emitClose) => finishRelease(emitClose, !emitClose));

  // Prevent iOS/Android long-press callout, text selection, drag & delayed compatibility mouse events
  padEl.addEventListener("contextmenu", (e) => e.preventDefault());
  padEl.addEventListener("selectstart", (e) => e.preventDefault());
  padEl.addEventListener("dragstart", (e) => e.preventDefault());
  padEl.addEventListener("touchstart", (e) => {
    lastPadTouchMs = performance.now();
    e.preventDefault();
  }, { passive: false });
  padEl.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });

  padEl.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") {
      if (e.button !== 0) return;
      if ((performance.now() - lastPadTouchMs) < 750) return;
    } else if (e.pointerType === "touch") {
      lastPadTouchMs = performance.now();
    }
    if (activePointers.has(e.pointerId)) return;
    e.preventDefault();
    const ctx = ensureAudioCtx();
    const hitAudioT = ctx ? ctx.currentTime : null;
    activePointers.add(e.pointerId);
    try { padEl.setPointerCapture(e.pointerId); } catch (_) {}
    setPressed(true);

    if (app.state === "CAL" && hitAudioT !== null) {
      recordCalibrationTap(hitAudioT, "KEY");
    } else if (app.state === "COUNTIN" || app.state === "PLAY") {
      if (app.keyOn && app.showTouchDock && hitAudioT !== null) {
        if (hitKind === "NORMAL") {
          app.heldKeyCodes.add(padCode);
          startKeyHoldTone(padCode);
        }
        handleHit(hitAudioT - app.keyLatencyMs / 1000, "PAD", hitKind, padCode);
      }
    } else if (app.state === "READY" && !isRoomCountingDown()) {
      cbs.handleMainStartAction();
    } else if (app.state === "DONE" && hitKind === "NORMAL") {
      startKeyHoldTone(padCode);
    }
  }, { passive: false });

  const releasePad = (e) => {
    if (!activePointers.delete(e.pointerId)) return;
    if (activePointers.size > 0) return;
    finishRelease(true, false);
  };

  padEl.addEventListener("pointerup", releasePad);
  padEl.addEventListener("pointercancel", releasePad);
  padEl.addEventListener("lostpointercapture", releasePad);
  // Global fallback: if setPointerCapture fails or thumb slips off left edge (TAP L), still release cleanly
  window.addEventListener("pointerup", releasePad);
  window.addEventListener("pointercancel", releasePad);
}

export function initPracticeControls(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };

  // Auto-enable touch pad dock on touch-only devices (while keeping KEY+PAD unified)
  if (window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches) {
    app.showTouchDock = true;
    app.keyOn = true;
    app.inputMode = deriveInputMode();
  }

  const clickBindings = [
    ["btnStart", () => cbs.handleMainStartAction()],
    ["btnDockStart", () => cbs.handleMainStartAction()],
    ["btnStop", () => cbs.handleMainStopAction()],
    ["btnDockStop", () => cbs.handleMainStopAction()],
    ["btnNew", () => cbs.handleMainNewAction()],
    ["btnDockNew", () => cbs.handleMainNewAction()],
    ["btnDemo", () => cbs.handleMainDemoAction()],
    ["btnBpmDown", () => cbs.setBpm(app.bpm - 5)],
    ["btnBpmUp", () => cbs.setBpm(app.bpm + 5)],
    ["btnDrawerBpmDown", () => cbs.setBpm(app.bpm - 5)],
    ["btnDrawerBpmUp", () => cbs.setBpm(app.bpm + 5)],
    ["btnTriplets", () => { if (tripletsAllowed()) { app.tripletMode = (app.tripletMode + 1) % 3; cbs.newPhrase(); } }],
    ["btnStaccato", () => { app.staccatoOn = !app.staccatoOn; cbs.newPhrase(); }],
    ["btnGhost", () => { app.ghostOn = !app.ghostOn; cbs.newPhrase(); }],
    ["btnSound", () => { app.soundOn = !app.soundOn; if (!app.soundOn) stopScheduledAudio(); cbs.updateMeta(); }],
    ["btnBeatNums", () => { app.showBeatNums = !app.showBeatNums; app.dirtyScore = true; cbs.updateMeta(); }],
    ["btnCursor", () => { markIntroCursorManualOverride(); app.showCursor = !app.showCursor; cbs.updateMeta(); }],
    ["btnBlindGrade", () => {
      app.blindGrade = !app.blindGrade;
      app.dirtyScore = true;
      if (app.state === "PLAY" && app.blindGrade) cbs.setHitBadge(t("badgeBlindPlay"), "");
      cbs.updateMeta();
    }],
    ["btnSuddenDeath", () => {
      app.suddenDeath = !app.suddenDeath;
      resetSuddenDeathRunState();
      if (app.endlessMode) {
        if (app.state === "READY" || app.state === "DONE") buildEndlessPreviewPhrase();
        const msg = document.getElementById("endlessMsg");
        if (msg) {
          msg.style.color = "var(--muted)";
          msg.textContent = app.suddenDeath ? t("sdEndlessIdleMsg") : t("endlessIdleMsg");
        }
        renderEndlessHud();
      }
      cbs.updateMeta();
      renderSdLivesHud(false);
    }],
    ["btnInKey", () => cbs.selectInputMode("KEY")],
    ["btnInAudio", () => cbs.selectInputMode("AUDIO")],
    ["btnInMidi", () => cbs.selectInputMode("MIDI")],
    ["btnTouchPad", () => {
      app.showTouchDock = !app.showTouchDock;
      if (!app.keyOn) {
        cbs.selectInputMode("KEY");
      } else {
        syncTouchDock();
        cbs.updateMeta();
      }
    }],
    ["btnPrint", () => window.print()],
    ["btnDarkMode", () => applyTheme(!isNightTheme(), true)],
    ["btnSettingsOpenLog", () => {
      renderLog();
      showResultCard(true);
      document.getElementById("resultsCard")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }],
    ["btnDaily", () => cbs.loadDailyChallenge(null, false)],
    ["btnDailyPlus", () => cbs.loadDailyChallenge(null, true)],
    ["btnAudioReconnect", async () => { if (app.inputMode === "AUDIO") await startAudioInput(true); }],
    ["btnDrawerMidiReconnect", async () => {
      const res = await startMidiInput();
      if (!res.ok) {
        cbs.setHitBadge(res.reason === "unsupported" ? t("midiUnsupported") : `MIDI: ${res.reason}`, "err");
      } else {
        cbs.setHitBadge(res.devices.length ? t("midiConnected", res.devices[0]) : t("midiNoDevice"), res.devices.length ? "tight" : "warn");
      }
      syncDrawerMidiStatus(res.devices || []);
    }],
    ["btnDrawerAudioWizard", () => document.getElementById("btnAudioWizard")?.click()],
    ["btnDrawerNoiseCal", () => document.getElementById("btnNoiseCal")?.click()],
    ["btnDrawerAudioReconnect", () => document.getElementById("btnAudioReconnect")?.click()],
  ];
  for (const [id, fn] of clickBindings) {
    document.getElementById(id)?.addEventListener("click", (e) => {
      e.currentTarget.blur();
      fn();
    });
  }

  for (const id of ["bpmVal", "drawerBpmVal"]) bindBpmInput(document.getElementById(id));
  for (const id of ["levelSelect", "drawerLevelSelect"]) {
    document.getElementById(id)?.addEventListener("change", (e) => {
      e.target.blur();
      setLevel(Number(e.target.value));
    });
  }

  document.getElementById("timeSigSelect")?.addEventListener("change", (e) => {
    app.timeSig = e.target.value;
    e.target.blur();
    if (edState.open) {
      pushEdUndo();
      edState.timeSig = app.timeSig;
      const nBars = Math.max(1, Math.min(8, edState.bars.length || 4));
      edState.bars = Array.from({ length: nBars }, () => makeDefaultBar(app.timeSig));
      edState.selBar = 0;
      edState.selBeat = 0;
      applyCustomToApp();
      renderEditorUi();
    } else {
      cbs.newPhrase();
    }
  });
  document.getElementById("barsSelect")?.addEventListener("change", (e) => {
    app.numBars = Number(e.target.value);
    e.target.blur();
    cbs.newPhrase();
  });
  document.getElementById("langSelect")?.addEventListener("change", (e) => {
    cbs.applyLanguage(e.target.value);
    e.target.blur();
  });

  for (const [id, kind] of [["padGhost", "GHOST"], ["padLeft", "NORMAL"], ["padRight", "NORMAL"]]) {
    bindTouchPad(document.getElementById(id), kind);
  }
  const touchDockEl = document.getElementById("touchDock");
  if (touchDockEl && !padGlobalGuardsBound) {
    touchDockEl.addEventListener("contextmenu", (e) => e.preventDefault());
    touchDockEl.addEventListener("selectstart", (e) => e.preventDefault());
    touchDockEl.addEventListener("dragstart", (e) => e.preventDefault());
  }
  for (const padWrapId of ["dockPads", "dockPitchPiano"]) {
    const wrap = document.getElementById(padWrapId);
    if (wrap && !padGlobalGuardsBound) {
      wrap.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
    }
  }
  if (!padGlobalGuardsBound) {
    padGlobalGuardsBound = true;
    const onAllFingersUp = (e) => {
      if (!e.touches || e.touches.length === 0) releaseAllTouchPads(true);
    };
    window.addEventListener("touchend", onAllFingersUp, { passive: true });
    window.addEventListener("touchcancel", onAllFingersUp, { passive: true });
    window.addEventListener("blur", () => releaseAllTouchPads(false));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") releaseAllTouchPads(false);
    });
  }

  let lastNarrow = window.innerWidth <= 640;
  window.addEventListener("resize", () => {
    const nowNarrow = window.innerWidth <= 640;
    if (nowNarrow !== lastNarrow) {
      lastNarrow = nowNarrow;
      if (app.endlessMode && app.state === "READY") buildEndlessPreviewPhrase();
      else app.dirtyScore = true;
    }
  });

  document.getElementById("audioDeviceSelect")?.addEventListener("change", async (e) => {
    audioIn.deviceId = e.target.value;
    audioIn.userPickedDevice = Boolean(e.target.value);
    e.target.blur();
    if (app.inputMode === "AUDIO") await startAudioInput(true);
  });
  document.getElementById("audioChSelect")?.addEventListener("change", (e) => {
    audioIn.channelMode = e.target.value;
    e.target.blur();
  });

  const btnNoiseCal = document.getElementById("btnNoiseCal");
  btnNoiseCal?.addEventListener("click", () => {
    if (!audioIn.active || audioIn.calibrating) return;
    audioIn.calibrating = true;
    audioIn.calMaxLevel = 0;
    const msgEl = document.getElementById("audioMsg");
    btnNoiseCal.disabled = true;
    btnNoiseCal.textContent = t("btnMeasuring");
    msgEl.style.color = "var(--accent)";
    msgEl.textContent = t("calMeasuring");
    window.setTimeout(() => {
      audioIn.calibrating = false;
      btnNoiseCal.disabled = false;
      btnNoiseCal.textContent = t("btnNoiseCal");
      syncThreshold(Math.max(6, Math.min(45, Math.ceil(audioIn.calMaxLevel * 220) + 3)));
      msgEl.style.color = "var(--muted)";
      msgEl.textContent = t("calDone", Math.round(audioIn.threshold * 100));
      onAudioNoiseCalDone();
    }, 650);
  });

  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", () => {
      if (audioIn.active) populateAudioDevices(audioIn.deviceId);
      checkBluetoothOutputHint();
    });
  }
  window.setTimeout(() => checkBluetoothOutputHint(), 2200);

  for (const id of ["gainSlider", "drawerGainSlider"]) {
    document.getElementById(id)?.addEventListener("input", (e) => syncGain(Number(e.target.value)));
  }
  for (const id of ["thrSlider", "drawerThrSlider"]) {
    document.getElementById(id)?.addEventListener("input", (e) => syncThreshold(Number(e.target.value)));
  }
}
