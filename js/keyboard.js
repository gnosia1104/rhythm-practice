// Global IME-Independent Keyboard Shortcut & Input Router
// Zero overlap with Pitch Sight-Reading QWERTY piano keys (Q..P / 1..0).
import { app, audioIn, edState, tourState, tripletsAllowed, markIntroCursorManualOverride } from "./state.js";
import { TIME_SIG_OPTIONS, BAR_OPTIONS } from "./rhythm.js";
import { getAudioCtx, stopScheduledAudio, startKeyHoldTone, stopKeyHoldTone, stopAllKeyHoldTones } from "./audio-out.js";
import { t } from "./i18n.js";

const KEY_LIGHT_STORAGE_KEY = "rhythm_practice_key_light_v1";
let keyCheckOn = true;
try {
  const saved = localStorage.getItem(KEY_LIGHT_STORAGE_KEY);
  if (saved === "0") keyCheckOn = false;
} catch (_) {}

const CODE_TO_KBD_LABEL = {
  Space: "Space",
  KeyJ: "J",
  KeyK: "K",
  KeyF: "F",
  KeyD: "D",
  Enter: "Enter",
  NumpadEnter: "Enter",
  KeyA: "A",
  Escape: "Esc",
  KeyN: "N",
  KeyH: "H",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Equal: "+",
  NumpadAdd: "+",
  Minus: "−",
  NumpadSubtract: "−",
  KeyS: "S",
  KeyL: "L",
  KeyZ: "Z",
  KeyX: "X",
  KeyC: "C",
  KeyM: "M",
  KeyB: "B",
  KeyV: "V",
  KeyG: "G",
  Slash: "/",
  BracketLeft: "[",
  BracketRight: "]",
  Comma: ",",
  Period: ".",
  KeyQ: "Q",
  KeyP: "P",
};

function kbdGlowClassForCode(code) {
  if (code === "Space" || code === "KeyJ" || code === "KeyK") return "kbd-lit-rhythm";
  if (code === "KeyF" || code === "KeyD") return "kbd-lit-ghost";
  return "kbd-lit-ctrl";
}

let kbdCache = null; // label -> HTMLElement[]

function rebuildKbdCache() {
  const map = new Map();
  document.querySelectorAll("#tapHintBrief kbd, #tapHint kbd, #helpPopover kbd").forEach((el) => {
    const lbl = (el.textContent || "").trim();
    if (!lbl) return;
    if (!map.has(lbl)) map.set(lbl, []);
    map.get(lbl).push(el);
  });
  kbdCache = map;
}

export function invalidateKbdCache() {
  clearKeyCheckLights();
  kbdCache = null;
}

function setShortcutKbdLit(code, lit) {
  const lbl = CODE_TO_KBD_LABEL[code];
  if (!lbl) return;
  if (!kbdCache) rebuildKbdCache();
  const els = kbdCache.get(lbl);
  if (!els) return;
  const cls = kbdGlowClassForCode(code);
  for (let i = 0; i < els.length; i++) {
    els[i].classList.toggle("kbd-lit", lit);
    els[i].classList.toggle(cls, lit);
  }
}

function clearKeyCheckLights() {
  if (!kbdCache) return;
  for (const els of kbdCache.values()) {
    for (let i = 0; i < els.length; i++) {
      els[i].classList.remove("kbd-lit", "kbd-lit-rhythm", "kbd-lit-ghost", "kbd-lit-ctrl");
    }
  }
}

function updateKeyCheckButton() {
  const btn = document.getElementById("btnKeyCheckToggle");
  if (btn) {
    btn.classList.toggle("active", keyCheckOn);
    btn.setAttribute("aria-pressed", keyCheckOn ? "true" : "false");
    btn.textContent = keyCheckOn ? t("btnKeyCheckOn") : t("btnKeyCheckOff");
  }
}

export function isKeyCheckActive() {
  return keyCheckOn;
}

export function setKeyCheckActive(nextOn) {
  keyCheckOn = Boolean(nextOn);
  try { localStorage.setItem(KEY_LIGHT_STORAGE_KEY, keyCheckOn ? "1" : "0"); } catch (_) {}
  if (!keyCheckOn) clearKeyCheckLights();
  updateKeyCheckButton();
}

export function syncKeyCheckLanguage() {
  kbdCache = null;
  updateKeyCheckButton();
}

export function initKeyboard(cbs) {
  const btnKc = document.getElementById("btnKeyCheckToggle");
  if (!btnKc) keyCheckOn = true;
  updateKeyCheckButton();
  if (btnKc) {
    btnKc.addEventListener("click", (e) => {
      e.currentTarget.blur();
      setKeyCheckActive(!keyCheckOn);
    });
  }
  window.addEventListener("blur", () => {
    clearKeyCheckLights();
    app.heldKeyCodes.clear();
    stopAllKeyHoldTones();
    if (cbs.clearAllPitchPianoVoices) cbs.clearAllPitchPianoVoices();
    if (app.activeKeySustain && getAudioCtx()) {
      cbs.closeKeySustain((getAudioCtx().currentTime - app.keyLatencyMs / 1000) - app.startAudioT, false);
    }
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

    // On Home Screen: Enter launches "Continue Practicing"; ignore practice shortcuts
    if (app.viewMode === "home") {
      if (e.code === "Enter" || e.code === "NumpadEnter") {
        e.preventDefault();
        if (cbs.onHomeEnter) cbs.onHomeEnter();
      }
      return;
    }

    // While Settings Drawer is open: Escape closes it; pause practice shortcuts
    if (cbs.isSettingsOpen && cbs.isSettingsOpen()) {
      if (e.code === "Escape") {
        e.preventDefault();
        if (cbs.closeSettings) cbs.closeSettings();
      }
      return;
    }

    // Capture hardware audio clock IMMEDIATELY before any DOM or synth work (zero timestamp jitter!)
    const ctxNow = getAudioCtx();
    const hitAudioT = ctxNow ? ctxNow.currentTime : null;

    // Physical key code (e.code) works regardless of KO/JA IME state
    const code = e.code;

    // In Pitch Sight-Reading BETA, top 2 rows (1..0 & Q..P) are dedicated to playable piano input
    if (app.pitchMode) {
      if (cbs.PITCH_KEY_MAP.has(code)) {
        e.preventDefault();
        if (keyCheckOn) setShortcutKbdLit(code, true);
        if (app.state === "COUNTIN" || app.state === "PLAY") app.heldKeyCodes.add(code);
        cbs.triggerPitchPianoKey(cbs.PITCH_KEY_MAP.get(code), false, hitAudioT);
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
      if (app.state === "CAL" && hitAudioT !== null) {
        cbs.recordCalibrationTap(hitAudioT, "KEY");
      } else if (app.state === "COUNTIN" || app.state === "PLAY") {
        if (app.keyOn && hitAudioT !== null) {
          if (hitKind === "NORMAL") {
            app.heldKeyCodes.add(code);
            startKeyHoldTone(code);
          }
          cbs.handleHit(hitAudioT - app.keyLatencyMs / 1000, "KEY", hitKind, code);
        }
      } else if (app.state === "READY" || app.state === "DONE") {
        // Preview key feel/sound without accidentally starting the run (only Enter / A starts!)
        if (app.keyOn && hitKind === "NORMAL") {
          startKeyHoldTone(code);
          if (app.state === "READY" && !cbs.isRoomCountingDown() && !cbs.isRankedCountdown()) {
            cbs.setHitBadge(t("readyKeyTestBadge") || "✓ 키 입력 OK! Enter 또는 ▶ 시작을 누르세요", "tight");
          }
        }
      }
      if (keyCheckOn) setShortcutKbdLit(code, true);
      return;
    }

    if (code === "Escape") {
      e.preventDefault();
      if (keyCheckOn) setShortcutKbdLit(code, true);
      if (app.state === "DONE" && cbs.hideResultCard) {
        cbs.hideResultCard();
      }
      cbs.handleMainStopAction();
      return;
    }

    // Lock all non-play shortcuts while actively playing or counting in (prevents accidental H/N/M/S/C/B/V hits!)
    if (app.state === "COUNTIN" || app.state === "PLAY") {
      return;
    }

    if (keyCheckOn) {
      setShortcutKbdLit(code, true);
    }

    if (code === "Enter" || code === "NumpadEnter" || code === "KeyA") {
      e.preventDefault();
      cbs.handleMainStartAction();
    } else if (code === "KeyH") {
      e.preventDefault();
      cbs.handleMainDemoAction();
    } else if (code === "Equal" || code === "NumpadAdd" || e.key === "+" || e.key === "=") {
      e.preventDefault();
      cbs.setBpm(app.bpm + 5);
    } else if (code === "Minus" || code === "NumpadSubtract" || e.key === "-" || e.key === "_") {
      e.preventDefault();
      cbs.setBpm(app.bpm - 5);
    } else if (edState.open && (code === "ArrowUp" || code === "ArrowDown" || code === "ArrowLeft" || code === "ArrowRight" || code === "KeyN" || code === "KeyZ" || code === "KeyC" || code === "KeyX" || code === "KeyS" || code === "KeyL")) {
      // While Custom Editor is open, protect custom score from destructive practice shortcuts
      // (Arrow keys are handled by editor.js for pitch step & note/beat navigation)
      return;
    } else if (code === "KeyN") {
      e.preventDefault();
      cbs.handleMainNewAction();
    } else if (code === "ArrowUp") {
      e.preventDefault();
      if (app.level < 12) cbs.setLevel(app.level + 1);
    } else if (code === "ArrowDown") {
      e.preventDefault();
      if (app.level > 1) cbs.setLevel(app.level - 1);
    } else if (code === "KeyV") {
      e.preventDefault();
      markIntroCursorManualOverride();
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
    if (keyCheckOn) setShortcutKbdLit(e.code, false);
    app.heldKeyCodes.delete(e.code);
    stopKeyHoldTone(e.code);
    if (cbs.PITCH_KEY_MAP.has(e.code)) {
      if (cbs.releasePitchPianoKey) cbs.releasePitchPianoKey(e.code, false);
      else {
        const kEl = document.querySelector(`#pitchPiano [data-code="${e.code}"]`);
        if (kEl) kEl.classList.remove("pressed");
      }
    }
    if (app.activeKeySustain && app.activeKeySustain.code === e.code && getAudioCtx()) {
      cbs.closeKeySustain((getAudioCtx().currentTime - app.keyLatencyMs / 1000) - app.startAudioT, false);
    }
    if (app.activeKeyStac && app.activeKeyStac.code === e.code && getAudioCtx()) {
      cbs.closeKeyStaccato((getAudioCtx().currentTime - app.keyLatencyMs / 1000) - app.startAudioT);
    }
  });
}
