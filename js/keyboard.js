// Global IME-Independent Keyboard Shortcut & Input Router
// Zero overlap with Pitch Sight-Reading QWERTY piano keys (Q..P / 1..0).
import { app, audioIn, tourState, tripletsAllowed } from "./state.js";
import { TIME_SIG_OPTIONS, BAR_OPTIONS } from "./rhythm.js";
import { getAudioCtx, stopScheduledAudio } from "./audio-out.js";
import { t } from "./i18n.js";

let keyCheckOn = false;
const kcHeld = new Map(); // normalizedCode -> performance.now()
let kcPressCount = 0;

function normalizeKcCode(code) {
  if (code === "NumpadEnter") return "Enter";
  if (code === "NumpadAdd") return "Equal";
  if (code === "NumpadSubtract") return "Minus";
  return code;
}

function formatKcLabel(code) {
  if (code === "Space") return "Space";
  if (code === "Escape") return "Esc";
  if (code === "Slash") return "/";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code;
}

function clearKeyCheckLights() {
  kcHeld.clear();
  document.querySelectorAll("#keyCheckPanel .kc-key.is-lit").forEach((el) => el.classList.remove("is-lit"));
  const led = document.getElementById("kcLed");
  if (led) led.classList.remove("is-on");
}

function updateKeyCheckButton() {
  const btn = document.getElementById("btnKeyCheckToggle");
  const panel = document.getElementById("keyCheckPanel");
  if (btn) {
    btn.classList.toggle("active", keyCheckOn);
    btn.setAttribute("aria-pressed", keyCheckOn ? "true" : "false");
    btn.textContent = keyCheckOn ? t("btnKeyCheckOn") : t("btnKeyCheckOff");
  }
  if (panel) panel.classList.toggle("hidden", !keyCheckOn);
}

export function isKeyCheckActive() {
  return keyCheckOn;
}

export function setKeyCheckActive(nextOn) {
  keyCheckOn = Boolean(nextOn);
  if (!keyCheckOn) {
    clearKeyCheckLights();
  } else {
    kcPressCount = 0;
    const statusEl = document.getElementById("kcStatus");
    if (statusEl) statusEl.textContent = t("keyCheckIdle");
    const metaEl = document.getElementById("kcMeta");
    if (metaEl) metaEl.textContent = t("keyCheckCount", 0);
  }
  updateKeyCheckButton();
}

export function syncKeyCheckLanguage() {
  updateKeyCheckButton();
  const setTxt = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  };
  setTxt("lblKcRhythm", "keyCheckGrpRhythm");
  setTxt("lblKcCtrl", "keyCheckGrpCtrl");
  setTxt("lblKcPitch", "keyCheckGrpPitch");
  if (kcHeld.size === 0) {
    const statusEl = document.getElementById("kcStatus");
    if (statusEl) statusEl.textContent = t("keyCheckIdle");
    const metaEl = document.getElementById("kcMeta");
    if (metaEl) metaEl.textContent = t("keyCheckCount", kcPressCount);
  }
}

function handleKeyCheckDown(code) {
  const norm = normalizeKcCode(code);
  kcHeld.set(norm, performance.now());
  kcPressCount += 1;
  const keyEl = document.querySelector(`#keyCheckPanel .kc-key[data-kc-code="${norm}"]`);
  if (keyEl) keyEl.classList.add("is-lit");
  const led = document.getElementById("kcLed");
  if (led) led.classList.add("is-on");
  const statusEl = document.getElementById("kcStatus");
  if (statusEl) {
    const heldLabels = Array.from(kcHeld.keys()).map(formatKcLabel).join(" + ");
    statusEl.textContent = t("keyCheckDown", heldLabels, norm);
  }
  const metaEl = document.getElementById("kcMeta");
  if (metaEl) metaEl.textContent = t("keyCheckCount", kcPressCount);
}

function handleKeyCheckUp(code) {
  const norm = normalizeKcCode(code);
  const t0 = kcHeld.get(norm);
  kcHeld.delete(norm);
  const keyEl = document.querySelector(`#keyCheckPanel .kc-key[data-kc-code="${norm}"]`);
  if (keyEl) keyEl.classList.remove("is-lit");
  const led = document.getElementById("kcLed");
  if (led) led.classList.toggle("is-on", kcHeld.size > 0);
  const statusEl = document.getElementById("kcStatus");
  if (statusEl) {
    if (kcHeld.size > 0) {
      const heldLabels = Array.from(kcHeld.keys()).map(formatKcLabel).join(" + ");
      statusEl.textContent = t("keyCheckDown", heldLabels, Array.from(kcHeld.keys()).slice(-1)[0]);
    } else if (t0 != null) {
      const holdMs = Math.max(0, Math.round(performance.now() - t0));
      statusEl.textContent = t("keyCheckUp", formatKcLabel(norm), holdMs);
    }
  }
}

export function initKeyboard(cbs) {
  const btnKc = document.getElementById("btnKeyCheckToggle");
  if (btnKc) {
    btnKc.addEventListener("click", (e) => {
      e.currentTarget.blur();
      setKeyCheckActive(!keyCheckOn);
    });
  }
  window.addEventListener("blur", () => {
    if (keyCheckOn) clearKeyCheckLights();
  });

  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (tourState && tourState.open) {
      if (e.code === "Escape") {
        e.preventDefault();
        cbs.closeTour(true);
      } else if (e.code === "ArrowRight" || e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Space") {
        e.preventDefault();
        cbs.nextTourStep();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        cbs.prevTourStep();
      }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;

    // Physical key code (e.code) works regardless of KO/JA IME state
    const code = e.code;

    if (keyCheckOn) {
      handleKeyCheckDown(code);
      // In READY (idle) state, safely absorb shortcuts so users can test every key without starting/shuffling
      if (app.state === "READY" && !cbs.isRankedCountdown()) {
        e.preventDefault();
        return;
      }
    }

    // In Pitch Sight-Reading BETA, top 2 rows (1..0 & Q..P) are dedicated to playable piano input
    if (app.pitchMode) {
      if (cbs.PITCH_KEY_MAP.has(code)) {
        e.preventDefault();
        cbs.triggerPitchPianoKey(cbs.PITCH_KEY_MAP.get(code));
        return;
      }
      if (cbs.PITCH_TOP_ROW_SWALLOW.has(code)) {
        e.preventDefault();
        return;
      }
    }

    if (code === "Space" || code === "KeyJ" || code === "KeyK" || code === "KeyF" || code === "KeyD") {
      e.preventDefault();
      const hitKind = (code === "KeyF" || code === "KeyD") ? "GHOST" : "NORMAL";
      if (app.state === "CAL" && getAudioCtx()) {
        cbs.recordCalibrationTap(getAudioCtx().currentTime, "KEY");
      } else if (app.state === "COUNTIN" || app.state === "PLAY") {
        if (app.keyOn && getAudioCtx()) {
          cbs.handleHit(getAudioCtx().currentTime - app.keyLatencyMs / 1000, "KEY", hitKind, code);
        }
      } else if (app.state === "READY") {
        if (!cbs.isRoomCountingDown() && !cbs.isRankedCountdown()) cbs.handleMainStartAction();
      }
    } else if (code === "Enter" || code === "NumpadEnter" || code === "KeyA") {
      e.preventDefault();
      cbs.handleMainStartAction();
    } else if (code === "Escape") {
      e.preventDefault();
      cbs.handleMainStopAction();
    } else if (code === "KeyN") {
      e.preventDefault();
      cbs.handleMainNewAction();
    } else if (code === "KeyH") {
      e.preventDefault();
      cbs.handleMainDemoAction();
    } else if (code === "Equal" || code === "NumpadAdd" || e.key === "+" || e.key === "=") {
      e.preventDefault();
      cbs.setBpm(app.bpm + 5);
    } else if (code === "Minus" || code === "NumpadSubtract" || e.key === "-" || e.key === "_") {
      e.preventDefault();
      cbs.setBpm(app.bpm - 5);
    } else if (code === "ArrowUp") {
      e.preventDefault();
      if (app.level < 6) cbs.setLevel(app.level + 1);
    } else if (code === "ArrowDown") {
      e.preventDefault();
      if (app.level > 1) cbs.setLevel(app.level - 1);
    } else if (code === "KeyV") {
      e.preventDefault();
      app.showCursor = !app.showCursor;
      cbs.updateMeta();
    } else if (code === "KeyZ") {
      e.preventDefault();
      if (tripletsAllowed()) {
        app.tripletMode = (app.tripletMode + 1) % 3;
        cbs.newPhrase();
      }
    } else if (code === "KeyC") {
      e.preventDefault();
      app.staccatoOn = !app.staccatoOn;
      cbs.newPhrase();
    } else if (code === "KeyX") {
      e.preventDefault();
      app.ghostOn = !app.ghostOn;
      cbs.newPhrase();
    } else if (code === "KeyS") {
      e.preventDefault();
      const idx = TIME_SIG_OPTIONS.indexOf(app.timeSig);
      app.timeSig = TIME_SIG_OPTIONS[(idx + 1) % TIME_SIG_OPTIONS.length];
      cbs.newPhrase();
    } else if (code === "KeyL") {
      e.preventDefault();
      const idx = BAR_OPTIONS.indexOf(app.numBars);
      app.numBars = BAR_OPTIONS[(idx + 1) % BAR_OPTIONS.length];
      cbs.newPhrase();
    } else if (code === "KeyM") {
      e.preventDefault();
      app.soundOn = !app.soundOn;
      if (!app.soundOn) stopScheduledAudio();
      cbs.updateMeta();
    } else if (code === "KeyB") {
      e.preventDefault();
      app.showBeatNums = !app.showBeatNums;
      app.dirtyScore = true;
      cbs.updateMeta();
    } else if (code === "KeyG") {
      e.preventDefault();
      app.blindGrade = !app.blindGrade;
      app.dirtyScore = true;
      if (app.state === "PLAY" && app.blindGrade) cbs.setHitBadge(t("badgeBlindPlay"), "");
      cbs.updateMeta();
    } else if (code === "Slash") {
      e.preventDefault();
      cbs.cycleInputMode();
    } else if (code === "BracketLeft") {
      cbs.syncThreshold(Math.round(audioIn.threshold * 100) - 2);
    } else if (code === "BracketRight") {
      cbs.syncThreshold(Math.round(audioIn.threshold * 100) + 2);
    } else if (code === "Comma") {
      cbs.syncLatency(audioIn.latencyMs - 5, true);
    } else if (code === "Period") {
      cbs.syncLatency(audioIn.latencyMs + 5, true);
    }
  });

  window.addEventListener("keyup", (e) => {
    if (keyCheckOn) handleKeyCheckUp(e.code);
    if (cbs.PITCH_KEY_MAP.has(e.code)) {
      const kEl = document.querySelector(`#pitchPiano [data-code="${e.code}"]`);
      if (kEl) kEl.classList.remove("pressed");
    }
    if (app.activeKeyStac && app.activeKeyStac.code === e.code && getAudioCtx()) {
      cbs.closeKeyStaccato((getAudioCtx().currentTime - app.keyLatencyMs / 1000) - app.startAudioT);
    }
  });
}
