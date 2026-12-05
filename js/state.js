// Shared Application State & Core Derived Helpers
import { TIME_SIGS, MIN_TRIPLET_LEVEL, encodeFullSeedCode } from "./rhythm.js";

export const IS_MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "");
export const INTRO_CURSOR_STORAGE_KEY = "rhythm_practice_intro_cursor_v1";
export const INTRO_CURSOR_TARGET_TAKES = 2;

export const app = {
  bpm: 60,
  level: 1,
  tripletMode: 0, // 0=OFF, 1=8th triplets (T1), 2=+2-beat quarter triplets (T2)
  staccatoOn: false,
  ghostOn: false,
  timeSig: "4/4",
  numBars: 4,
  dailyDate: null,  // "YYYY-MM-DD" when playing Daily / Daily+ Challenge
  dailyPlus: false, // false = 4/4 Daily, true = non-4/4 Daily+
  customMode: false,
  focusDrill: null, // { target, beat, bar4, label } when Weakness Focus Drill is active
  soundOn: true,
  drumBacking: false, // false = Metronome click | true = Drum backing beat groove
  hitSfxOn: true,     // KEY/PAD percussive hit sound (auto-OFF in AUDIO mode)
  clickVol: 100,    // 0..200 (%) real-time metronome click volume
  showBeatNums: false,
  showCursor: false,
  introCursorActive: false,    // auto-ON guide cursor for brand-new visitors (first 2 valid takes)
  introCursorDoneTakes: 0,     // valid takes (hits > 0) completed under intro guide cursor
  firstRunStripDismissed: false,
  blindGrade: false,
  gapClick: "OFF",  // Special Training BETA: OFF | 1+1 | 2+2 | 1+3
  fadeBeats: 0,     // Special Training BETA: 0 | 1 | 2
  callResponseBars: 0,      // 0=OFF | 1=1-bar | 2=2-bar (shared by C&R Echo & Ear-Copy)
  callResponseMode: "off",  // "off" | "echo" (C&R visible score) | "ear" (Ear-Copy hidden score)
  callResponseBlind: false, // derived true only when callResponseMode === "ear"
  crSchedule: null,        // active Call & Response timeline schedule
  crActivePhase: null,     // "COUNTIN" | "CALL" | "RESPONSE" | "DONE" | null
  crActiveChunkIdx: -1,    // active chunk index during PLAY
  crRevealedUntilBar: -1,  // bars <= this index revealed during blind C&R
  suddenDeath: false,   // Solo 3-miss Sudden Death elimination mode
  suddenDeathMax: 3,
  suddenDeathOut: false,
  endlessMode: false,   // Endless 2-line double-buffered infinite survival sight-reading
  pitchMode: false,     // Pitch Sight-Reading BETA (flat-key jazz 5-line bass/treble clef)
  pitchClef: "bass",    // "bass" (F-clef) | "treble" (G-clef)
  pitchKey: "Bb",       // "RND" | C | F | Bb | Eb | Ab | Db | Dm | Gm | Cm
  pitchRange: "std",    // bass: std | fret_0_5 | fret_5_12 | bass_5str · treble: std | staff_only | low_mid | high
  pitchProg: "auto",    // auto | ii-V-I | tritone | backdoor | I-vi-ii-V | blues | modal
  pitchRelative: false, // false = Fixed/Absolute pitch | true = Relative/Movable-Do (Keyboard/MIDI only; Audio stays Absolute)
  pitchShowHints: false,// optional note-name or degree labels for learning clef reading
  pitchFreeMode: false, // Free-Tempo wait-for-note sight-reading (no metronome pressure)
  pitchFreeIdx: 0,      // current target index in Free-Tempo mode
  pitchFreeMistakes: 0, // total wrong-note attempts in current Free-Tempo run
  keyOn: true,
  midiOn: false,
  showTouchDock: false,
  audioOn: false,
  inputMode: "KEY", // derived: KEY (Keyboard + Touch Pad) | AUDIO | MIDI
  keyLatencyMs: 0,  // optional offset for KEY/Touch (e.g. Bluetooth headphones)
  state: "READY",   // READY | COUNTIN | PLAY | DEMO | CAL | DONE
  viewMode: "home", // "home" | "practice"
  demoPlaysOnPhrase: 0,
  demoHeardSeeds: new Set(),
  consecutiveNewSkips: 0,
  takeId: 1,
  phrase: null,
  scoreLayout: null,
  startAudioT: 0,
  activeSustainTgt: null,
  activeKeyStac: null,
  activeKeySustain: null,
  heldKeyCodes: new Set(),
  runInputSources: new Set(),
  activeMidiSustain: null,
  runEventLog: [],          // raw { t, rel, stillHeld, kind, src } events for server re-grading
  serverGradingSession: null, // active Stage 2 server grading nonce session
  extraHits: 0,
  keyExtraHits: 0,
  audioExtraHits: 0,
  history: [],
  lastResult: null,
  runSeq: 0,
  runTrackOpen: false,
  dirtyScore: true,
};


export const audioIn = {
  active: false,
  stream: null,
  source: null,
  filters: [],
  splitter: null,
  analysers: [],
  pitchAnalysers: [],
  zeroGain: null,
  buf: null,
  pitchBuf: null,
  pendingPitchChecks: [],
  pollId: null,
  deviceId: "",
  userPickedDevice: false,
  channelMode: "ALL", // "ALL", pair "0-1" / "2-3", or single index "0", "1", "2", "3", ...
  channelCount: 2,
  hotChannel: 0,
  gain: 2,
  threshold: 0.16,
  latencyMs: 25,
  cooldownSec: 0.075,
  level: 0,
  rawPeak: 0,
  prevLevel: 0,
  recentLevels: [],
  fluxBase: 0,
  wasAbove: false,
  lastOnset: 0,
  lastTriggerMs: 0,
  calibrating: false,
  calMaxLevel: 0,
  deviceLabel: "",
  lastDetectedMidi: null,
  debugInjected: false,
  debugMonitorGain: null,
};


export const calState = {
  totalClicks: 16,
  warmupClicks: 4,
  minTaps: 6,
  beatSec: 60 / 90,
  startAudioT: 0,
  taps: [],      // { idx, deltaMs, source }
  captured: {},  // idx -> true
};


export const edState = {
  open: false,
  selBar: 0,
  selBeat: 0,
  selTick: 0,
  selNoteIdx: 0,
  dotOn: false,
  restOn: false,
  tripletOn: false,
  timeSig: "4/4",
  bars: [],
  undoStack: [],
  activeCat: "basic",
};


export const tourState = { open: false, idx: 0, mode: "tour" };

export function getTimeSig(key = null) {
  return TIME_SIGS[key || app.timeSig] || TIME_SIGS["4/4"];
}


export function tripletsAllowed(level = app.level, ts = null) {
  const t = ts || getTimeSig();
  return !t.compound && level >= MIN_TRIPLET_LEVEL;
}


export function isGapBar(playBar, gapMode = "OFF") {
  if (playBar < 0 || !gapMode || gapMode === "OFF") return false;
  if (gapMode === "1+1") return (playBar % 2) >= 1;
  if (gapMode === "2+2") return (playBar % 4) >= 2;
  if (gapMode === "1+3") return (playBar % 4) >= 1;
  return false;
}


export function hitWindowSec() {
  const ts = getTimeSig();
  const beatSec = 60 / app.bpm;
  if (ts.compound) {
    // In 6/8 at dotted-quarter = bpm, 8th note is beatSec/3, 16th is beatSec/6 (Lv9+)
    return app.level >= 9 ? Math.min(0.115, (beatSec / 6) * 0.48) : Math.min(0.135, (beatSec / 3) * 0.46);
  }
  if (app.level >= 9) return Math.min(0.120, (beatSec / 4) * 0.48);
  if (app.tripletMode > 0 && tripletsAllowed()) return Math.min(0.135, (beatSec / 3) * 0.46);
  if (app.level <= 4) return Math.min(0.165, (beatSec / 2) * 0.46);
  return Math.min(0.150, (beatSec / 2) * 0.45);
}


export function currentFullSeedCode() {
  const resolvedKey = (app.phrase && app.phrase.pitchMeta && app.phrase.pitchMeta.key)
    ? app.phrase.pitchMeta.key
    : (String(app.pitchKey || "").startsWith("RND") ? "Bb" : app.pitchKey);
  return encodeFullSeedCode({
    timeSig: app.timeSig,
    level: app.level,
    tripletMode: app.tripletMode,
    staccatoOn: app.staccatoOn,
    ghostOn: app.ghostOn,
    numBars: app.numBars,
    bpm: app.bpm,
    seed: app.phrase ? app.phrase.seed : 0x1000,
    pitchMode: app.pitchMode,
    pitchClef: app.pitchClef,
    pitchKey: resolvedKey,
    pitchProg: app.pitchProg,
  });
}


export function getCurrentDemoSeedKey() {
  if (!app.phrase) return "";
  if (app.customMode && app.phrase.customCode) {
    return `custom:${app.phrase.customCode}`;
  }
  return currentFullSeedCode();
}

export function markCurrentSeedDemoHeard() {
  app.demoPlaysOnPhrase = (app.demoPlaysOnPhrase || 0) + 1;
  const key = getCurrentDemoSeedKey();
  if (key) {
    if (app.demoHeardSeeds.size >= 200) {
      const oldest = app.demoHeardSeeds.values().next().value;
      if (oldest !== undefined) app.demoHeardSeeds.delete(oldest);
    }
    app.demoHeardSeeds.add(key);
  }
}

export function isCurrentSeedPractice() {
  if ((app.demoPlaysOnPhrase || 0) > 0) return true;
  const key = getCurrentDemoSeedKey();
  return Boolean(key && app.demoHeardSeeds.has(key));
}

export function deriveInputMode() {
  if (app.audioOn) return "AUDIO";
  if (app.midiOn) return "MIDI";
  return "KEY";
}

// First-visit Intro Guide Cursor lifecycle:
// - Brand-new visitors (0 prior takes, no manual override) start with showCursor = true for 2 valid takes (hits > 0).
// - After 2 valid takes, showCursor turns OFF automatically for real sight-reading, with a clear notice that it can be re-enabled anytime via V or Settings.
export function initIntroCursorState(historyCount = app.history.length) {
  let saved = null;
  try {
    if (typeof localStorage !== "undefined") saved = localStorage.getItem(INTRO_CURSOR_STORAGE_KEY);
  } catch (_) {}
  if (saved === "done" || saved === "manual" || (Number(historyCount) || 0) >= INTRO_CURSOR_TARGET_TAKES) {
    app.introCursorActive = false;
    return false;
  }
  const doneCount = Math.max(0, Math.min(INTRO_CURSOR_TARGET_TAKES, Number(saved) || 0));
  if ((Number(historyCount) || 0) > 0 && saved === null) {
    // Returning user from before this feature existed: respect classic cursor OFF default
    app.introCursorActive = false;
    return false;
  }
  if (doneCount < INTRO_CURSOR_TARGET_TAKES) {
    app.introCursorActive = true;
    app.introCursorDoneTakes = doneCount;
    app.showCursor = true;
    return true;
  }
  app.introCursorActive = false;
  return false;
}

export function markIntroCursorManualOverride() {
  if (!app.introCursorActive) return;
  app.introCursorActive = false;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(INTRO_CURSOR_STORAGE_KEY, "manual");
  } catch (_) {}
}

export function advanceIntroCursorOnValidTake(hits) {
  if (!app.introCursorActive) return null;
  if (!(Number(hits) > 0)) return { status: "waiting", remaining: Math.max(1, INTRO_CURSOR_TARGET_TAKES - app.introCursorDoneTakes) };
  app.introCursorDoneTakes += 1;
  if (app.introCursorDoneTakes >= INTRO_CURSOR_TARGET_TAKES) {
    app.introCursorActive = false;
    app.showCursor = false;
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(INTRO_CURSOR_STORAGE_KEY, "done");
    } catch (_) {}
    return { status: "graduated", remaining: 0 };
  }
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(INTRO_CURSOR_STORAGE_KEY, String(app.introCursorDoneTakes));
  } catch (_) {}
  return { status: "active", remaining: INTRO_CURSOR_TARGET_TAKES - app.introCursorDoneTakes };
}
