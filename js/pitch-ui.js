// Pitch Sight-Reading BETA UI, QWERTY/Dock Piano, Free-Tempo & MIDI Input Module
import { app, edState } from "./state.js";
import { t } from "./i18n.js";
import { generatePhrase } from "./rhythm.js";
import {
  JAZZ_KEYS, PITCH_RANGE_PRESETS, getPitchRangeSpec, DEGREE_NAMES, getRelativeDegreeName, getPcNameForKey, isSharpKey, midiToFreq,
  assignPitchesToPhrase, applyCustomPitchesToPhrase, clearPitchesFromPhrase,
} from "./pitch-gen.js";
import { comparePitchClass } from "./pitch-detect.js?v=20261202v";
import { computePitchFreeScore } from "./scoring.js";
import { getAudioCtx, ensureAudioCtx, startPolyNote, stopPolyNote, stopAllPolyNotes } from "./audio-out.js";

// Shifted ergonomic DAW layout starting from E = C (e 4 r 5 t y 7 u 8 i 9 o p),
// plus low A-Bb-B (q 2 w) on the left for natural leading tones.
export const PITCH_WHITE_KEYS = [
  { code: "KeyQ", kbd: "Q", midi: 33, note: "A" },
  { code: "KeyW", kbd: "W", midi: 35, note: "B" },
  { code: "KeyE", kbd: "E", midi: 36, note: "C", cAnchor: true },
  { code: "KeyR", kbd: "R", midi: 38, note: "D" },
  { code: "KeyT", kbd: "T", midi: 40, note: "E" },
  { code: "KeyY", kbd: "Y", midi: 41, note: "F" },
  { code: "KeyU", kbd: "U", midi: 43, note: "G" },
  { code: "KeyI", kbd: "I", midi: 45, note: "A" },
  { code: "KeyO", kbd: "O", midi: 47, note: "B" },
  { code: "KeyP", kbd: "P", midi: 48, note: "C", cAnchor: true },
];
export const PITCH_BLACK_KEYS = [
  { code: "Digit2", kbd: "2", midi: 34, note: "B♭", leftPct: 6.6 },
  { code: "Digit4", kbd: "4", midi: 37, note: "D♭", leftPct: 26.6 },
  { code: "Digit5", kbd: "5", midi: 39, note: "E♭", leftPct: 36.6 },
  { code: "Digit7", kbd: "7", midi: 42, note: "G♭", leftPct: 56.6 },
  { code: "Digit8", kbd: "8", midi: 44, note: "A♭", leftPct: 66.6 },
  { code: "Digit9", kbd: "9", midi: 46, note: "B♭", leftPct: 76.6 },
];
export const PITCH_KEY_MAP = new Map([...PITCH_WHITE_KEYS, ...PITCH_BLACK_KEYS].map((k) => [k.code, k]));
// Unused top-row digits (gaps between black keys: 1, 3, 6, 0) swallowed while Pitch BETA is ON so level shortcuts never misfire
export const PITCH_TOP_ROW_SWALLOW = new Set(["Digit1", "Digit3", "Digit6", "Digit0"]);

const DOCK_WHITE_KEYS = [
  { code: "DockC",  midi: 36, note: "C", cAnchor: true },
  { code: "DockD",  midi: 38, note: "D" },
  { code: "DockE",  midi: 40, note: "E" },
  { code: "DockF",  midi: 41, note: "F" },
  { code: "DockG",  midi: 43, note: "G" },
  { code: "DockA",  midi: 45, note: "A" },
  { code: "DockB",  midi: 47, note: "B" },
  { code: "DockC2", midi: 48, note: "C", cAnchor: true },
];
const DOCK_BLACK_KEYS = [
  { code: "DockDb", midi: 37, note: "D♭", leftPct: 8.2 },
  { code: "DockEb", midi: 39, note: "E♭", leftPct: 20.7 },
  { code: "DockGb", midi: 42, note: "G♭", leftPct: 45.7 },
  { code: "DockAb", midi: 44, note: "A♭", leftPct: 58.2 },
  { code: "DockBb", midi: 46, note: "B♭", leftPct: 70.7 },
];

// Relative Major <-> Minor pairs for each of the 15 key signatures (0..7b / 1#..7#)
const RELATIVE_KEY_PAIRS = [
  ["C", "Am"], ["F", "Dm"], ["Bb", "Gm"], ["Eb", "Cm"], ["Ab", "Fm"], ["Db", "Bbm"], ["Gb", "Ebm"], ["Cb", "Abm"],
  ["G", "Em"], ["D", "Bm"], ["A", "Fsm"], ["E", "Csm"], ["B", "Gsm"], ["Fs", "Dsm"], ["Cs", "Asm"],
];
const MAJ_TO_MIN = new Map(RELATIVE_KEY_PAIRS);
const MIN_TO_MAJ = new Map(RELATIVE_KEY_PAIRS.map(([maj, min]) => [min, maj]));

function isMinorPitchKey(keyId) {
  return MIN_TO_MAJ.has(keyId);
}

function toKeySigSlot(keyId) {
  if (!keyId || String(keyId).startsWith("RND")) return keyId || "Bb";
  return MIN_TO_MAJ.get(keyId) || keyId;
}

function applyQualityToSlot(slot, wantMinor) {
  if (!slot || String(slot).startsWith("RND")) return slot || "Bb";
  return wantMinor ? (MAJ_TO_MIN.get(slot) || slot) : (MIN_TO_MAJ.get(slot) || slot);
}

let cbs = {
  resetTargets: () => {},
  stopRun: () => {},
  updateMeta: () => {},
  setHitBadge: () => {},
  handleHit: () => {},
  closeKeySustain: () => {},
  closeKeyStaccato: () => {},
  recordCalibrationTap: () => {},
  onPitchFreeEnabled: () => {},
  onPitchFreeComplete: () => {},
  onEditorPitchKey: null,
  onUiChange: () => {},
};

export function applyPitchToCurrentPhrase(rebuildRhythm = false) {
  if (!app.phrase) return;
  if (rebuildRhythm && !app.customMode && !app.dailyDate) {
    app.phrase = generatePhrase(app.numBars, app.level, app.tripletMode, app.timeSig, app.phrase.seed, app.staccatoOn, app.ghostOn, app.pitchMode);
  }
  if (app.pitchMode) {
    const hasCustomMidi = Boolean(app.customMode && app.phrase.targets && app.phrase.targets.some((tg) => Number.isFinite(tg.customMidi)));
    if (hasCustomMidi) {
      applyCustomPitchesToPhrase(app.phrase, app.pitchKey, app.pitchClef);
    } else {
      assignPitchesToPhrase(app.phrase, app.pitchKey, app.pitchProg, app.pitchClef, app.pitchRange);
    }
  } else {
    clearPitchesFromPhrase(app.phrase);
  }
  syncPitchPianoLabels();
  app.dirtyScore = true;
}

export function getActivePitchKeyId() {
  if (app.phrase && app.phrase.pitchMeta && app.phrase.pitchMeta.key) {
    return app.phrase.pitchMeta.key;
  }
  return String(app.pitchKey || "").startsWith("RND") ? "Bb" : app.pitchKey;
}

export function getActiveKeyRootPc() {
  return (JAZZ_KEYS[getActivePitchKeyId()] || JAZZ_KEYS.C).rootPc;
}

export function findNextPitchFreeIdx(startIdx) {
  const tgts = (app.phrase && app.phrase.targets) || [];
  let idx = startIdx;
  while (idx < tgts.length && tgts[idx].art === "ghost") idx++;
  return idx;
}

export function handlePitchFreeStep(playedMidiFloat, sourceTag = "KEY") {
  if (!app.pitchMode || !app.pitchFreeMode || !app.phrase) return;
  const tgts = app.phrase.targets || [];
  if (!tgts.length) return;
  if (app.pitchFreeIdx >= tgts.length) {
    cbs.resetTargets();
  }
  const curIdx = findNextPitchFreeIdx(app.pitchFreeIdx);
  if (curIdx >= tgts.length) return;
  const tgt = tgts[curIdx];
  if (!tgt.pitch) return;

  const useRel = Boolean(app.pitchRelative && sourceTag !== "AUD");
  const keyId = getActivePitchKeyId();
  const cmp = comparePitchClass(playedMidiFloat, tgt.pitch.midi, 45);
  const tgtLbl = useRel ? getRelativeDegreeName(tgt.pitch.midi, keyId) : tgt.pitch.name;
  const detLbl = useRel ? getRelativeDegreeName(Math.round(playedMidiFloat), keyId) : getPcNameForKey(cmp.detectedPc, keyId);

  if (cmp.ok) {
    if (app.runInputSources) app.runInputSources.add(sourceTag === "AUD" ? "AUDIO" : sourceTag);
    tgt.hit = true;
    tgt.pitchOk = true;
    tgt.detectedPitch = detLbl;
    app.pitchFreeIdx = findNextPitchFreeIdx(curIdx + 1);
    app.dirtyScore = true;

    if (app.pitchFreeIdx >= tgts.length) {
      const pitchRes = computePitchFreeScore(app.phrase, app.pitchFreeMistakes);
      setPitchMsg(
        t(
          "pitchFreeDone",
          pitchRes.score,
          pitchRes.maxScore,
          pitchRes.firstTryOk,
          pitchRes.pitchCount,
          pitchRes.firstTryPct,
          pitchRes.mistakes
        ),
        pitchRes.firstTryPct >= 85 ? "var(--green)" : (pitchRes.firstTryPct >= 65 ? "var(--amber)" : "var(--red)")
      );
      cbs.setHitBadge(
        `[${sourceTag}] 🎼 ${pitchRes.score.toLocaleString()}/${pitchRes.maxScore.toLocaleString()} (${pitchRes.firstTryPct.toFixed(0)}%)`,
        pitchRes.firstTryPct >= 85 ? "tight" : (pitchRes.firstTryPct >= 65 ? "warn" : "err")
      );
      cbs.onPitchFreeComplete(pitchRes);
    } else {
      cbs.setHitBadge(`[${sourceTag}] ✓ ${tgtLbl}`, "tight");
    }
  } else {
    tgt.pitchOk = false;
    tgt.hadWrongTry = true;
    tgt.detectedPitch = detLbl;
    app.pitchFreeMistakes += 1;
    app.dirtyScore = true;
    cbs.setHitBadge(`[${sourceTag}] ${tgtLbl} ≠ ${detLbl}`, "err");
  }
}

const pianoKeyEls = new Map(); // code -> button element (cached for zero-query hot path)
const dockKeyEls = new Map();
const keyPressTimeMs = new WeakMap();
const keyReleaseTimer = new WeakMap();
const MIN_VISUAL_PRESS_MS = 65;

function setKeyPressedVisual(el, pressed) {
  if (!el) return;
  const pending = keyReleaseTimer.get(el);
  if (pending) {
    window.clearTimeout(pending);
    keyReleaseTimer.delete(el);
  }
  if (pressed) {
    keyPressTimeMs.set(el, performance.now());
    el.classList.add("pressed");
    return;
  }
  const downAt = keyPressTimeMs.get(el) || 0;
  const remain = MIN_VISUAL_PRESS_MS - (performance.now() - downAt);
  if (remain > 8) {
    const tid = window.setTimeout(() => {
      keyReleaseTimer.delete(el);
      el.classList.remove("pressed");
    }, remain);
    keyReleaseTimer.set(el, tid);
  } else {
    el.classList.remove("pressed");
  }
}

export function flashPianoKeyByMidi(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const match = [...PITCH_WHITE_KEYS, ...PITCH_BLACK_KEYS].find((k) => (k.midi % 12) === pc);
  if (!match) return;
  const kEl = pianoKeyEls.get(match.code) || document.querySelector(`#pitchPiano [data-code="${match.code}"]`);
  if (kEl) {
    kEl.classList.add("pressed");
    window.setTimeout(() => kEl.classList.remove("pressed"), 150);
  }
}

const heldPianoLabels = new Map(); // voiceId -> note label

export function releasePitchPianoKey(code, fromPointer = false) {
  const voiceId = `${fromPointer ? "ptr" : "key"}:${code}`;
  stopPolyNote(voiceId);
  heldPianoLabels.delete(voiceId);
  setKeyPressedVisual(pianoKeyEls.get(code) || dockKeyEls.get(code), false);
  if (fromPointer) {
    app.heldKeyCodes.delete(code);
    const ctx = getAudioCtx();
    if (ctx) {
      const relElapsed = (ctx.currentTime - app.keyLatencyMs / 1000) - app.startAudioT;
      if (app.activeKeySustain && app.activeKeySustain.code === code) {
        cbs.closeKeySustain(relElapsed, false);
      }
      if (app.activeKeyStac && app.activeKeyStac.code === code) {
        cbs.closeKeyStaccato(relElapsed);
      }
    }
  }
}

export function releaseMidiPolyNote(midiNote) {
  const voiceId = `midi:${midiNote}`;
  stopPolyNote(voiceId);
  heldPianoLabels.delete(voiceId);
}

export function clearAllPitchPianoVoices() {
  stopAllPolyNotes();
  heldPianoLabels.clear();
  for (const el of pianoKeyEls.values()) {
    const tid = keyReleaseTimer.get(el);
    if (tid) { window.clearTimeout(tid); keyReleaseTimer.delete(el); }
    el.classList.remove("pressed");
  }
  for (const el of dockKeyEls.values()) {
    const tid = keyReleaseTimer.get(el);
    if (tid) { window.clearTimeout(tid); keyReleaseTimer.delete(el); }
    el.classList.remove("pressed");
  }
}

export function triggerPitchPianoKey(keySpec, fromPointer = false, hitAudioT = null) {
  if (!keySpec) return;
  // Capture hardware audio clock IMMEDIATELY before any synth or DOM work (zero timestamp jitter!)
  const ctx = ensureAudioCtx();
  const hitT = Number.isFinite(hitAudioT) ? hitAudioT : (ctx ? ctx.currentTime : null);

  const rootShift = app.pitchRelative ? getActiveKeyRootPc() : 0;
  const effectiveMidi = keySpec.midi + rootShift;
  const voiceId = `${fromPointer ? "ptr" : "key"}:${keySpec.code}`;
  let soundMidi = app.pitchClef === "treble" ? (effectiveMidi + 24) : effectiveMidi;
  if (app.pitchClef === "bass" && soundMidi > 55) soundMidi -= 12;
  if (app.pitchClef === "treble" && soundMidi > 84) soundMidi -= 12;
  if (ctx) {
    startPolyNote(voiceId, midiToFreq(soundMidi));
  }
  setKeyPressedVisual(pianoKeyEls.get(keySpec.code) || dockKeyEls.get(keySpec.code), true);

  const keyId = getActivePitchKeyId();
  const lbl = app.pitchRelative ? DEGREE_NAMES[((keySpec.midi % 12) + 12) % 12] : getPcNameForKey(keySpec.midi % 12, keyId);
  heldPianoLabels.set(voiceId, lbl);

  if (app.state === "CAL" && hitT !== null) {
    cbs.recordCalibrationTap(hitT, "KEY");
  } else if ((app.state === "COUNTIN" || app.state === "PLAY") && hitT !== null) {
    if (app.keyOn || fromPointer) {
      cbs.handleHit(hitT - app.keyLatencyMs / 1000, fromPointer ? "PAD" : "KEY", "NORMAL", keySpec.code, effectiveMidi);
    }
  } else if (edState && edState.open && app.pitchMode && app.state === "READY" && typeof cbs.onEditorPitchKey === "function") {
    cbs.onEditorPitchKey(soundMidi);
  } else if (app.pitchFreeMode) {
    handlePitchFreeStep(effectiveMidi, fromPointer ? "PAD" : "KEY");
  } else {
    const srcTag = fromPointer ? "PAD" : "KEY";
    const chordTxt = Array.from(heldPianoLabels.values()).join(" + ");
    cbs.setHitBadge(
      heldPianoLabels.size > 1
        ? `[${srcTag}] 🎵 ${chordTxt}`
        : (keySpec.kbd ? `[${srcTag}] ${lbl} (${keySpec.kbd})` : `[${srcTag}] ${lbl}`),
      "tight"
    );
  }
}

export function handleMidiNoteOn(midiNote) {
  const ctx = ensureAudioCtx();
  const hitT = ctx ? ctx.currentTime : null;
  const rootShift = (app.pitchMode && app.pitchRelative) ? getActiveKeyRootPc() : 0;
  const effectiveMidi = midiNote + rootShift;
  const pc = ((effectiveMidi % 12) + 12) % 12;
  const noteName = (app.pitchMode && app.pitchRelative)
    ? DEGREE_NAMES[((midiNote % 12) + 12) % 12]
    : getPcNameForKey(pc, getActivePitchKeyId());
  if (app.pitchMode) {
    flashPianoKeyByMidi(midiNote);
    if (ctx) {
      const playMidi = app.pitchClef === "treble"
        ? (effectiveMidi < 48 ? effectiveMidi + 24 : (effectiveMidi > 84 ? effectiveMidi - 12 : effectiveMidi))
        : (effectiveMidi < 28 ? effectiveMidi + 12 : (effectiveMidi > 60 ? effectiveMidi - 12 : effectiveMidi));
      startPolyNote(`midi:${midiNote}`, midiToFreq(playMidi));
      heldPianoLabels.set(`midi:${midiNote}`, noteName);
    }
  }
  if (app.state === "CAL" && hitT !== null) {
    cbs.recordCalibrationTap(hitT, "MIDI");
  } else if ((app.state === "COUNTIN" || app.state === "PLAY") && hitT !== null) {
    cbs.handleHit(hitT, "MIDI", "NORMAL", midiNote, app.pitchMode ? effectiveMidi : null);
  } else if (app.pitchMode && app.pitchFreeMode) {
    handlePitchFreeStep(effectiveMidi, "MIDI");
  } else {
    const chordTxt = heldPianoLabels.size > 1 ? `🎵 ${Array.from(heldPianoLabels.values()).join(" + ")}` : noteName;
    cbs.setHitBadge(`[MIDI] ${chordTxt}`, "tight");
  }
}

export function syncPitchPianoLabels() {
  const keyId = getActivePitchKeyId();
  const sharp = isSharpKey(keyId);
  const labelFor = (k) => (
    app.pitchRelative
      ? DEGREE_NAMES[((k.midi % 12) + 12) % 12]
      : (sharp ? getPcNameForKey(k.midi % 12, keyId) : k.note)
  );
  for (const k of [...PITCH_WHITE_KEYS, ...PITCH_BLACK_KEYS]) {
    const node = document.querySelector(`#pitchPiano [data-code="${k.code}"] .pk-note`);
    if (node) node.textContent = labelFor(k);
  }
  for (const k of [...DOCK_WHITE_KEYS, ...DOCK_BLACK_KEYS]) {
    const node = document.querySelector(`#dockPitchPiano [data-code="${k.code}"] .pk-note`);
    if (node) node.textContent = labelFor(k);
  }
}

let lastPianoTouchMs = 0;
const pianoForceReleasers = [];
let pianoGlobalGuardsBound = false;

function bindPianoKeyButton(btn, keySpec, isBlack = false) {
  const activePointers = new Set();
  const forceRel = () => {
    if (activePointers.size === 0) return;
    activePointers.clear();
    releasePitchPianoKey(keySpec.code, true);
  };
  pianoForceReleasers.push(forceRel);
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
  btn.addEventListener("touchstart", (e) => {
    lastPianoTouchMs = performance.now();
    e.preventDefault();
  }, { passive: false });
  btn.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") {
      if (e.button !== 0) return;
      if ((performance.now() - lastPianoTouchMs) < 750) return;
    } else if (e.pointerType === "touch") {
      lastPianoTouchMs = performance.now();
    }
    if (activePointers.has(e.pointerId)) return;
    e.preventDefault();
    if (isBlack) e.stopPropagation();
    activePointers.add(e.pointerId);
    try { btn.setPointerCapture(e.pointerId); } catch (_) {}
    const ctxNow = getAudioCtx();
    const hitT = ctxNow ? ctxNow.currentTime : null;
    if (app.state === "COUNTIN" || app.state === "PLAY") {
      app.heldKeyCodes.add(keySpec.code);
    }
    triggerPitchPianoKey(keySpec, true, hitT);
  }, { passive: false });
  const releasePtr = (e) => {
    if (!activePointers.delete(e.pointerId)) return;
    if (activePointers.size === 0) {
      releasePitchPianoKey(keySpec.code, true);
    }
  };
  btn.addEventListener("pointerup", releasePtr);
  btn.addEventListener("pointercancel", releasePtr);
  btn.addEventListener("lostpointercapture", releasePtr);
  window.addEventListener("pointerup", releasePtr);
  window.addEventListener("pointercancel", releasePtr);
  if (!pianoGlobalGuardsBound) {
    pianoGlobalGuardsBound = true;
    const onAllTouchesGone = (e) => {
      if (!e.touches || e.touches.length === 0) {
        for (const fn of pianoForceReleasers) fn();
      }
    };
    window.addEventListener("touchend", onAllTouchesGone, { passive: true });
    window.addEventListener("touchcancel", onAllTouchesGone, { passive: true });
    window.addEventListener("blur", () => { for (const fn of pianoForceReleasers) fn(); });
  }
}

function buildPitchPianoUi() {
  const wrap = document.getElementById("pitchPiano");
  if (wrap && wrap.childElementCount === 0) {
    for (const k of PITCH_WHITE_KEYS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = k.cAnchor ? "pk-white c-anchor" : "pk-white";
      btn.dataset.code = k.code;
      btn.innerHTML = `<span class="pk-note">${k.note}</span><span class="pk-kbd">${k.kbd}</span>`;
      pianoKeyEls.set(k.code, btn);
      bindPianoKeyButton(btn, k, false);
      wrap.appendChild(btn);
    }
    for (const k of PITCH_BLACK_KEYS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pk-black";
      btn.style.left = `${k.leftPct}%`;
      btn.dataset.code = k.code;
      btn.innerHTML = `<span class="pk-note">${k.note}</span><span class="pk-kbd">${k.kbd}</span>`;
      pianoKeyEls.set(k.code, btn);
      bindPianoKeyButton(btn, k, true);
      wrap.appendChild(btn);
    }
  }
  const dockWrap = document.getElementById("dockPitchPiano");
  if (dockWrap && dockWrap.childElementCount === 0) {
    for (const k of DOCK_WHITE_KEYS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = k.cAnchor ? "pk-white c-anchor" : "pk-white";
      btn.dataset.code = k.code;
      btn.innerHTML = `<span class="pk-note">${k.note}</span>`;
      dockKeyEls.set(k.code, btn);
      bindPianoKeyButton(btn, k, false);
      dockWrap.appendChild(btn);
    }
    for (const k of DOCK_BLACK_KEYS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pk-black";
      btn.style.left = `${k.leftPct}%`;
      btn.dataset.code = k.code;
      btn.innerHTML = `<span class="pk-note">${k.note}</span>`;
      dockKeyEls.set(k.code, btn);
      bindPianoKeyButton(btn, k, true);
      dockWrap.appendChild(btn);
    }
  }
}

export function setPitchMsg(text, color = "var(--muted)") {
  const msgEl = document.getElementById("pitchMsg");
  if (!msgEl) return;
  const clean = String(text || "").trim();
  msgEl.classList.toggle("hidden", !clean);
  msgEl.style.color = color;
  msgEl.textContent = clean;
}

export function syncPitchUi() {
  const bar = document.getElementById("pitchBar");
  if (!bar) return;
  const barOpen = !bar.classList.contains("hidden");
  document.getElementById("btnPitchBeta").classList.toggle("active", barOpen || app.pitchMode);
  const toggleBtn = document.getElementById("btnPitchToggle");
  toggleBtn.textContent = app.pitchMode ? t("pitchOn") : t("pitchOff");
  toggleBtn.classList.toggle("active", app.pitchMode);
  const freeBtn = document.getElementById("btnPitchFreeMode");
  freeBtn.textContent = app.pitchFreeMode ? t("pitchFree") : t("pitchTimed");
  freeBtn.classList.toggle("active", app.pitchFreeMode);
  const relBtn = document.getElementById("btnPitchRelMode");
  relBtn.textContent = app.pitchRelative ? t("pitchRel") : t("pitchAbs");
  relBtn.classList.toggle("active", app.pitchRelative);
  document.getElementById("pitchClefSelect").value = app.pitchClef;
  const isRndKey = String(app.pitchKey || "").startsWith("RND");
  const isMinKey = isMinorPitchKey(app.pitchKey);
  document.getElementById("pitchKeySelect").value = toKeySigSlot(app.pitchKey);
  const qualBtn = document.getElementById("btnPitchQuality");
  if (qualBtn) {
    qualBtn.disabled = isRndKey;
    qualBtn.classList.toggle("active", !isRndKey && isMinKey);
    qualBtn.textContent = isRndKey
      ? (t("pitchQualityRnd") || "Maj/min")
      : (isMinKey ? (t("pitchQualityMin") || "Minor") : (t("pitchQualityMaj") || "Major"));
    qualBtn.title = t("pitchQualityTitle") || "Major ↔ Minor";
  }
  document.getElementById("pitchProgSelect").value = app.pitchProg;
  const rangeSel = document.getElementById("pitchRangeSelect");
  if (rangeSel) {
    const isTreble = app.pitchClef === "treble";
    const presets = isTreble ? PITCH_RANGE_PRESETS.treble : PITCH_RANGE_PRESETS.bass;
    const labels = (isTreble ? t("pitchRangeTrebleOpts") : t("pitchRangeBassOpts")) || {};
    const resolved = getPitchRangeSpec(app.pitchClef, app.pitchRange);
    app.pitchRange = resolved.id;
    rangeSel.innerHTML = presets
      .map((p) => `<option value="${p.id}">${labels[p.id] || p.id}</option>`)
      .join("");
    rangeSel.value = app.pitchRange;
    rangeSel.title = t("pitchRangeTitle") || "Filter generated note range or bass fret position";
  }
  const hintBtn = document.getElementById("btnPitchHints");
  hintBtn.textContent = app.pitchShowHints ? t("pitchHintsOn") : t("pitchHintsOff");
  hintBtn.classList.toggle("active", app.pitchShowHints);
  const dockVisible = Boolean(app.keyOn && app.showTouchDock);
  const pianoBar = document.getElementById("pitchPianoBar");
  if (pianoBar) pianoBar.classList.toggle("hidden", !app.pitchMode || dockVisible);
  const pianoEl = document.getElementById("pitchPiano");
  if (pianoEl) pianoEl.classList.toggle("hidden", !app.pitchMode || dockVisible);
  const dockPadsEl = document.getElementById("dockPads");
  const dockPianoEl = document.getElementById("dockPitchPiano");
  if (dockPadsEl) dockPadsEl.classList.toggle("hidden", app.pitchMode);
  if (dockPianoEl) dockPianoEl.classList.toggle("hidden", !app.pitchMode);
  syncPitchPianoLabels();
  cbs.onUiChange();
}

export function initPitchUi(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };
  buildPitchPianoUi();

  document.getElementById("btnPitchBeta").addEventListener("click", (e) => {
    e.currentTarget.blur();
    const bar = document.getElementById("pitchBar");
    const willOpen = bar.classList.contains("hidden");
    bar.classList.toggle("hidden", !willOpen);
    if (willOpen && !app.pitchMode) {
      app.pitchMode = true;
      applyPitchToCurrentPhrase(true);
      cbs.resetTargets();
      cbs.updateMeta();
    }
    syncPitchUi();
  });
  document.getElementById("btnPitchClose").addEventListener("click", () => {
    document.getElementById("pitchBar").classList.add("hidden");
    syncPitchUi();
  });
  document.getElementById("btnPitchToggle").addEventListener("click", (e) => {
    e.currentTarget.blur();
    app.pitchMode = !app.pitchMode;
    applyPitchToCurrentPhrase(true);
    cbs.resetTargets();
    setPitchMsg("");
    cbs.updateMeta();
    syncPitchUi();
  });
  document.getElementById("btnPitchFreeMode").addEventListener("click", (e) => {
    e.currentTarget.blur();
    app.pitchFreeMode = !app.pitchFreeMode;
    if (app.pitchFreeMode) {
      cbs.onPitchFreeEnabled();
      if (!app.pitchMode) {
        app.pitchMode = true;
        applyPitchToCurrentPhrase();
      }
    }
    cbs.stopRun();
    app.state = "READY";
    cbs.resetTargets();
    if (app.pitchFreeMode) {
      setPitchMsg(t("pitchFreeReady"), "var(--green)");
      cbs.setHitBadge(t("badgePitchFree"), "tight");
    } else {
      setPitchMsg("");
      cbs.setHitBadge(t("badgeWait"), "");
    }
    cbs.updateMeta();
    syncPitchUi();
  });
  document.getElementById("btnPitchRelMode").addEventListener("click", (e) => {
    e.currentTarget.blur();
    app.pitchRelative = !app.pitchRelative;
    if (app.pitchRelative && !app.pitchMode) {
      app.pitchMode = true;
      applyPitchToCurrentPhrase();
      cbs.resetTargets();
    }
    app.dirtyScore = true;
    cbs.updateMeta();
    syncPitchUi();
  });
  document.getElementById("pitchClefSelect").addEventListener("change", (e) => {
    app.pitchClef = e.target.value === "treble" ? "treble" : "bass";
    app.pitchRange = getPitchRangeSpec(app.pitchClef, app.pitchRange).id;
    e.target.blur();
    if (!app.pitchMode) app.pitchMode = true;
    applyPitchToCurrentPhrase();
    cbs.resetTargets();
    cbs.updateMeta();
    syncPitchUi();
  });
  document.getElementById("pitchRangeSelect")?.addEventListener("change", (e) => {
    app.pitchRange = getPitchRangeSpec(app.pitchClef, e.target.value).id;
    e.target.blur();
    if (!app.pitchMode) app.pitchMode = true;
    applyPitchToCurrentPhrase();
    cbs.resetTargets();
    cbs.updateMeta();
    syncPitchUi();
  });
  document.getElementById("pitchKeySelect").addEventListener("change", (e) => {
    const slot = e.target.value;
    const keepMinor = isMinorPitchKey(app.pitchKey);
    app.pitchKey = String(slot).startsWith("RND") ? slot : applyQualityToSlot(slot, keepMinor);
    e.target.blur();
    if (!app.pitchMode) app.pitchMode = true;
    applyPitchToCurrentPhrase();
    cbs.resetTargets();
    cbs.updateMeta();
    syncPitchUi();
  });
  document.getElementById("btnPitchQuality")?.addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (String(app.pitchKey || "").startsWith("RND")) return;
    const slot = toKeySigSlot(app.pitchKey);
    app.pitchKey = applyQualityToSlot(slot, !isMinorPitchKey(app.pitchKey));
    if (!app.pitchMode) app.pitchMode = true;
    applyPitchToCurrentPhrase();
    cbs.resetTargets();
    cbs.updateMeta();
    syncPitchUi();
  });
  document.getElementById("pitchProgSelect").addEventListener("change", (e) => {
    app.pitchProg = e.target.value;
    e.target.blur();
    if (!app.pitchMode) app.pitchMode = true;
    applyPitchToCurrentPhrase();
    cbs.resetTargets();
    cbs.updateMeta();
    syncPitchUi();
  });
  document.getElementById("btnPitchHints").addEventListener("click", (e) => {
    e.currentTarget.blur();
    app.pitchShowHints = !app.pitchShowHints;
    app.dirtyScore = true;
    syncPitchUi();
  });
}
