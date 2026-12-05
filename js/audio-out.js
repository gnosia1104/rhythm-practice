// Web Audio Output Engine (Hardware-Clock Metronome & Bass Synth)
import { TIME_SIGS } from "./rhythm.js";
import { isTimelineBarInCall, getChunkForBar } from "./drills.js?v=20261205f";
import { app, audioIn, IS_MOBILE, isGapBar } from "./state.js";

let audioCtx = null;
let audioUnlocked = false;
let scheduledNodes = [];
const audioStateListeners = new Set();

export function isAudioCtxRunning() {
  return Boolean(audioCtx && audioCtx.state === "running");
}

export function onAudioStateChange(fn) {
  if (typeof fn === "function") audioStateListeners.add(fn);
}

function notifyAudioStateChange() {
  for (const fn of audioStateListeners) {
    try { fn(isAudioCtxRunning()); } catch (_) {}
  }
}

export function setAudioSessionType(mode) {
  try {
    if (navigator.audioSession && navigator.audioSession.type !== mode) {
      navigator.audioSession.type = mode;
    }
  } catch (_) {}
}

function createFreshAudioCtx() {
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx;
  try {
    ctx = new AC({ latencyHint: "interactive" });
  } catch (_) {
    ctx = new AC();
  }
  ctx.onstatechange = () => {
    if (audioCtx === ctx && ctx.state === "running") {
      audioUnlocked = true;
    } else if (audioCtx === ctx) {
      audioUnlocked = false;
    }
    notifyAudioStateChange();
  };
  return ctx;
}

export function ensureAudioCtx() {
  if (audioCtx && audioCtx.state === "closed") {
    audioCtx = null;
    audioUnlocked = false;
  }
  if (audioCtx && audioCtx.state === "running" && audioUnlocked) {
    return audioCtx;
  }
  setAudioSessionType(audioIn && audioIn.active ? "play-and-record" : "playback");
  if (!audioCtx) {
    audioCtx = createFreshAudioCtx();
  }
  if (audioCtx.state !== "running") {
    try {
      const p = audioCtx.resume();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (audioCtx && audioCtx.state === "running") audioUnlocked = true;
          notifyAudioStateChange();
        }).catch(() => {});
      }
    } catch (_) {}
  }
  if (!audioUnlocked) {
    try {
      const buf = audioCtx.createBuffer(1, 1, 22050);
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(audioCtx.destination);
      src.start(0);
      if (audioCtx.state === "running") audioUnlocked = true;
    } catch (_) {}
  }
  notifyAudioStateChange();
  return audioCtx;
}

async function waitForClockAdvance(ctx, maxWaitMs = 360) {
  const t0 = ctx.currentTime;
  const wallStart = performance.now();
  while (ctx.currentTime <= t0 + 0.010 && (performance.now() - wallStart) < maxWaitMs) {
    await new Promise(r => window.setTimeout(r, 16));
  }
  return ctx.currentTime > t0 + 0.004;
}

export async function ensureAudioCtxReady() {
  let ctx = ensureAudioCtx();
  if (ctx.state === "running" && ctx.currentTime > 0.05) {
    // Quick sanity check that clock isn't frozen (e.g., after OS sleep / Bluetooth device swap)
    const tCheck = ctx.currentTime;
    await new Promise(r => window.setTimeout(r, 20));
    if (ctx.state === "running" && ctx.currentTime > tCheck + 0.002) {
      return ctx;
    }
  }
  if (ctx.state !== "running") {
    try {
      await Promise.race([
        ctx.resume().catch(() => {}),
        new Promise(r => window.setTimeout(r, 350)),
      ]);
    } catch (_) {}
    notifyAudioStateChange();
  }
  let clockAlive = ctx.state === "running" && await waitForClockAdvance(ctx, 360);

  // Self-heal frozen / interrupted / stuck AudioContext (prevents Start button deadlock until refresh!)
  if (!clockAlive) {
    const stale = audioCtx;
    audioCtx = null;
    audioUnlocked = false;
    clickMasterGain = null;
    if (stale && stale.state !== "closed") {
      try { stale.close().catch(() => {}); } catch (_) {}
    }
    ctx = ensureAudioCtx();
    if (ctx.state !== "running") {
      try {
        await Promise.race([
          ctx.resume().catch(() => {}),
          new Promise(r => window.setTimeout(r, 350)),
        ]);
      } catch (_) {}
      notifyAudioStateChange();
    }
    if (ctx.state === "running") {
      await waitForClockAdvance(ctx, 360);
    }
  }
  return ctx;
}

export function stopScheduledAudio() {
  stopAllKeyHoldTones();
  stopAllPolyNotes();
  for (const node of scheduledNodes) {
    try { node.stop(); } catch (_) {}
    try { node.disconnect(); } catch (_) {}
  }
  scheduledNodes = [];
}

let clickMasterGain = null;
let activeKeyVoice = null; // { code, osc, clickOsc, gain, filter }

function getFastRunningAudioCtx() {
  if (audioCtx && audioCtx.state === "running") return audioCtx;
  return ensureAudioCtx();
}

export function startKeyHoldTone(code, freq = 146.83) {
  const ctx = getFastRunningAudioCtx();
  if (!ctx || ctx.state !== "running") return;
  if (app && (!app.hitSfxOn || app.audioOn || app.pitchMode)) return;

  // Monophonic clean cut of any previous held key/pad voice (snappy for alternating J/K & TAP L/R patterns)
  stopAllKeyHoldTones();

  // 3ms quantum lookahead + zero-init gain prevents iOS WebKit onset clicks on rapid mobile taps
  const t0 = ctx.currentTime + 0.003;
  const volScale = Math.max(0.25, Math.min(1.5, ((app && app.clickVol) || 100) / 100));
  const mobileBoost = IS_MOBILE ? 1.2 : 1.0;

  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  gain.gain.value = 0;

  osc.type = "triangle";
  osc.frequency.setValueAtTime(freq * 2, t0); // D4 (293.66Hz) crisp, clear pitch audible on phone speakers

  filter.type = "lowpass";
  filter.frequency.setValueAtTime(2200, t0);
  filter.frequency.exponentialRampToValueAtTime(640, t0 + 0.12);
  filter.Q.value = 0.7;

  const peakAmp = Math.min(0.42, 0.24 * volScale * mobileBoost);
  const susAmp = Math.min(0.26, 0.13 * volScale * mobileBoost);
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(peakAmp, t0 + 0.006);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, susAmp), t0 + 0.10);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(getPolyMasterBus(ctx));

  osc.start(t0);
  activeKeyVoice = { code, osc, gain, filter, startedAt: t0 };
}

function smoothFadeOutParam(gainParam, now, tauSec = 0.012) {
  // WebKit/iOS Safari-safe click-free release: never read gain.value after cancelScheduledValues
  // (WebKit returns the stale static value and causes an audible step pop).
  if (typeof gainParam.cancelAndHoldAtTime === "function") {
    try { gainParam.cancelAndHoldAtTime(now); } catch (_) { gainParam.cancelScheduledValues(now); }
  } else {
    gainParam.cancelScheduledValues(now);
  }
  gainParam.setTargetAtTime(0.0001, now, tauSec);
}

export function stopKeyHoldTone(code = null) {
  if (!activeKeyVoice) return;
  if (code !== null && activeKeyVoice.code !== code) return;
  const v = activeKeyVoice;
  activeKeyVoice = null;
  const ctx = audioCtx;
  if (!ctx) return;
  try {
    const fadeStart = Math.max(ctx.currentTime + 0.002, (v.startedAt || 0) + 0.006);
    smoothFadeOutParam(v.gain.gain, fadeStart, 0.009);
    v.osc.stop(fadeStart + 0.075);
    v.osc.onended = () => {
      try { v.osc.disconnect(); v.filter.disconnect(); v.gain.disconnect(); } catch (_) {}
    };
  } catch (_) {}
}

export function stopAllKeyHoldTones() {
  stopKeyHoldTone(null);
}

// Polyphonic held synth voices for QWERTY Pitch Piano & USB MIDI (up to 8 simultaneous chord notes)
const polyVoices = new Map(); // voiceId -> { osc1, osc2, osc2Mix, osc3, osc3Mix, filter, gain }
const pendingPolyTriggers = new Map(); // voiceId -> { token, released }
let polyBus = null;

function getPolyMasterBus(ctx) {
  if (polyBus && polyBus.context === ctx) return polyBus;
  const input = ctx.createGain();
  input.gain.value = 1.0;
  if (typeof ctx.createDynamicsCompressor === "function") {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -8;
    comp.knee.value = 14;
    comp.ratio.value = 10;
    comp.attack.value = 0.002;
    comp.release.value = 0.06;
    input.connect(comp).connect(ctx.destination);
  } else {
    input.connect(ctx.destination);
  }
  polyBus = input;
  return polyBus;
}

function startPolyVoiceNow(ctx, voiceId, freq, autoStopSec = 0) {
  // Replace only the same key/note voice so other held keys keep ringing as a chord!
  if (polyVoices.has(voiceId)) {
    stopPolyNote(voiceId);
  }
  // Cap at 8 simultaneous voices (evict oldest if exceeded)
  if (polyVoices.size >= 8) {
    const oldestKey = polyVoices.keys().next().value;
    if (oldestKey !== undefined) stopPolyNote(oldestKey);
  }

  // 3ms quantum lookahead guarantees WebKit/iOS never starts mid-ramp in the past
  const t0 = ctx.currentTime + 0.003;
  const volScale = Math.max(0.25, Math.min(1.5, ((app && app.clickVol) || 100) / 100));
  const mobileBoost = IS_MOBILE ? ((audioIn && audioIn.active) ? 1.65 : 1.25) : 1.0;
  const voiceCount = polyVoices.size + 1;
  const polyGainScale = 1 / Math.sqrt(Math.max(1, voiceCount * 0.85));

  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const osc2Mix = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  // Explicitly zero-init before connect so iOS WebKit never leaks a 1-block gain=1.0 pop
  gain.gain.value = 0;

  const isBass = freq < 220;
  const osc2Amp = isBass ? (IS_MOBILE ? 0.55 : 0.40) : 0.22;
  const osc3Amp = isBass ? (IS_MOBILE ? 0.28 : 0.14) : 0;
  const oscNorm = 1 / (1 + osc2Amp + osc3Amp);

  osc1.type = "triangle";
  osc1.frequency.setValueAtTime(freq, t0);
  osc2.type = "triangle";
  osc2.frequency.setValueAtTime(freq * 2, t0);
  osc2Mix.gain.value = osc2Amp;

  // Subtle 3rd harmonic for bass notes so small phone speakers render clear warm pitch
  // via missing-fundamental perception (routed through lowpass — zero click/harshness!)
  let osc3 = null;
  let osc3Mix = null;
  if (isBass) {
    osc3 = ctx.createOscillator();
    osc3Mix = ctx.createGain();
    osc3.type = "sine";
    osc3.frequency.setValueAtTime(freq * 3, t0);
    osc3Mix.gain.value = osc3Amp;
    osc3.connect(osc3Mix);
    osc3Mix.connect(filter);
  }

  filter.type = "lowpass";
  filter.frequency.setValueAtTime(isBass ? Math.min(1700, Math.max(900, freq * 9.5)) : Math.min(3200, freq * 6.0), t0);
  filter.frequency.exponentialRampToValueAtTime(isBass ? Math.min(880, Math.max(440, freq * 4.2)) : Math.min(1700, Math.max(500, freq * 3.0)), t0 + 0.18);
  filter.Q.value = 0.65;

  const peakAmp = Math.min(0.45, 0.34 * oscNorm * volScale * polyGainScale * mobileBoost);
  const susAmp = Math.min(0.30, 0.21 * oscNorm * volScale * polyGainScale * mobileBoost);
  gain.gain.setValueAtTime(0, t0);
  // 8ms smooth onset eliminates iOS 128-sample quantum step clicks even on rapid repeated taps
  gain.gain.linearRampToValueAtTime(peakAmp, t0 + 0.008);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, susAmp), t0 + 0.14);

  osc1.connect(filter);
  osc2.connect(osc2Mix);
  osc2Mix.connect(filter);
  filter.connect(gain);
  gain.connect(getPolyMasterBus(ctx));

  osc1.start(t0);
  osc2.start(t0);
  if (osc3) osc3.start(t0);

  polyVoices.set(voiceId, { osc1, osc2, osc2Mix, osc3, osc3Mix, filter, gain, startedAt: t0 });
  if (autoStopSec > 0) {
    window.setTimeout(() => {
      const cur = polyVoices.get(voiceId);
      if (cur && cur.osc1 === osc1) stopPolyNote(voiceId);
    }, Math.round(autoStopSec * 1000));
  }
}

export function startPolyNote(voiceId, freq) {
  const ctx = getFastRunningAudioCtx();
  if (!ctx || !Number.isFinite(freq) || freq <= 0) return;

  if (ctx.state !== "running") {
    const token = Symbol("polyPending");
    pendingPolyTriggers.set(voiceId, { token, released: false });
    try {
      const p = ctx.resume();
      if (p && typeof p.then === "function") {
        p.then(() => {
          const entry = pendingPolyTriggers.get(voiceId);
          if (!entry || entry.token !== token) return;
          pendingPolyTriggers.delete(voiceId);
          if (ctx.state === "running") {
            audioUnlocked = true;
            startPolyVoiceNow(ctx, voiceId, freq, entry.released ? 0.18 : 0);
          }
        }).catch(() => {});
      }
    } catch (_) {}
    return;
  }

  pendingPolyTriggers.delete(voiceId);
  startPolyVoiceNow(ctx, voiceId, freq, 0);
}

export function stopPolyNote(voiceId) {
  const pending = pendingPolyTriggers.get(voiceId);
  if (pending) pending.released = true;
  const v = polyVoices.get(voiceId);
  if (!v) return;
  polyVoices.delete(voiceId);
  const ctx = audioCtx;
  if (!ctx) return;
  try {
    const fadeStart = Math.max(ctx.currentTime + 0.002, (v.startedAt || 0) + 0.008);
    smoothFadeOutParam(v.gain.gain, fadeStart, 0.010);
    const stopT = fadeStart + 0.095;
    v.osc1.stop(stopT);
    v.osc2.stop(stopT);
    if (v.osc3) v.osc3.stop(stopT);
    v.osc1.onended = () => {
      try {
        v.osc1.disconnect();
        v.osc2.disconnect();
        v.osc2Mix.disconnect();
        if (v.osc3) v.osc3.disconnect();
        if (v.osc3Mix) v.osc3Mix.disconnect();
        v.filter.disconnect();
        v.gain.disconnect();
      } catch (_) {}
    };
  } catch (_) {}
}

export function stopAllPolyNotes() {
  pendingPolyTriggers.clear();
  for (const id of Array.from(polyVoices.keys())) {
    stopPolyNote(id);
  }
}

export function getClickMasterGain(ctx) {
  if (!clickMasterGain || clickMasterGain.context !== ctx) {
    clickMasterGain = ctx.createGain();
    clickMasterGain.gain.value = (typeof app !== "undefined" ? app.clickVol : 100) / 100;
    clickMasterGain.connect(ctx.destination);
  }
  return clickMasterGain;
}

export function scheduleClick(ctx, when, freq, amp) {
  // Compensate for iOS/Android PlayAndRecord volume ducking while mic is open
  const effAmp = (IS_MOBILE && audioIn && audioIn.active) ? Math.min(0.85, amp * 2.1) : amp;
  const outNode = getClickMasterGain(ctx);
  // Stable-pitch metronome click (no downward pitch sweep)
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, when);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(effAmp, when + 0.0015);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.028);
  osc.connect(gain).connect(outNode);
  osc.start(when);
  osc.stop(when + 0.032);

  // Subtle octave-up attack transient for crisp rhythmic definition
  const hiOsc = ctx.createOscillator();
  const hiGain = ctx.createGain();
  hiOsc.type = "sine";
  hiOsc.frequency.setValueAtTime(freq * 2, when);
  hiGain.gain.setValueAtTime(0.0001, when);
  hiGain.gain.linearRampToValueAtTime(effAmp * 0.25, when + 0.001);
  hiGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.008);
  hiOsc.connect(hiGain).connect(outNode);
  hiOsc.start(when);
  hiOsc.stop(when + 0.010);

  scheduledNodes.push(osc, gain, hiOsc, hiGain);
}

export function scheduleBassNote(ctx, when, durSec, freq) {
  const playDur = Math.max(0.09, durSec * 0.90);
  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc1.type = "triangle";
  osc1.frequency.setValueAtTime(freq, when);
  osc2.type = "sawtooth";
  osc2.frequency.setValueAtTime(freq, when);

  const isTreble = freq > 190;
  filter.type = "lowpass";
  if (isTreble) {
    filter.frequency.setValueAtTime(Math.min(4800, freq * 5.2), when);
    filter.frequency.exponentialRampToValueAtTime(Math.min(2200, freq * 2.0), when + Math.min(0.28, playDur));
  } else {
    filter.frequency.setValueAtTime(900, when);
    filter.frequency.exponentialRampToValueAtTime(240, when + Math.min(0.28, playDur));
  }

  const g2 = ctx.createGain();
  g2.gain.value = isTreble ? 0.16 : 0.32;

  const peakGain = isTreble ? 0.30 : 0.45;
  const susGain = isTreble ? 0.16 : 0.24;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(peakGain, when + 0.007);
  gain.gain.exponentialRampToValueAtTime(susGain, when + Math.min(0.18, playDur * 0.7));
  gain.gain.setValueAtTime(susGain, Math.max(when + 0.02, when + playDur - 0.025));
  gain.gain.exponentialRampToValueAtTime(0.0001, when + playDur);

  osc1.connect(filter);
  osc2.connect(g2).connect(filter);
  filter.connect(gain).connect(ctx.destination);

  osc1.start(when);
  osc2.start(when);
  osc1.stop(when + playDur + 0.01);
  osc2.stop(when + playDur + 0.01);
  scheduledNodes.push(osc1, osc2, g2, filter, gain);
}

/**
 * Play a slurred hammer-on / pull-off chain through one continuous legato synth voice
 * (phase-continuous pitch shift without a pick re-attack transient).
 */
export function scheduleLegatoBassChain(ctx, chain) {
  if (!chain || !chain.length) return;
  if (chain.length === 1) {
    const n = chain[0];
    scheduleBassNote(ctx, n.when, n.isStaccato ? Math.max(0.08, n.durSec * 0.50) : n.durSec, n.freq);
    return;
  }
  const first = chain[0];
  const last = chain[chain.length - 1];
  const lastPlayDur = last.isStaccato ? Math.max(0.08, last.durSec * 0.50) : Math.max(0.09, last.durSec * 0.92);
  const startT = first.when;
  const endT = last.when + lastPlayDur;
  const isTreble = first.freq > 190;

  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  const g2 = ctx.createGain();

  osc1.type = "triangle";
  osc2.type = "sawtooth";
  osc1.frequency.setValueAtTime(first.freq, startT);
  osc2.frequency.setValueAtTime(first.freq, startT);

  filter.type = "lowpass";
  filter.frequency.setValueAtTime(isTreble ? Math.min(4800, first.freq * 5.2) : 900, startT);
  filter.frequency.exponentialRampToValueAtTime(
    isTreble ? Math.min(2200, first.freq * 2.0) : 260,
    startT + Math.min(0.24, Math.max(0.06, first.durSec * 0.8))
  );

  g2.gain.value = isTreble ? 0.16 : 0.30;
  const peakGain = isTreble ? 0.30 : 0.45;
  const susGain = isTreble ? 0.17 : 0.25;
  gain.gain.setValueAtTime(0.0001, startT);
  gain.gain.linearRampToValueAtTime(peakGain, startT + 0.007);
  gain.gain.exponentialRampToValueAtTime(susGain, startT + Math.min(0.16, Math.max(0.04, first.durSec * 0.7)));

  // Schedule smooth legato pitch transitions + subtle fret-finger articulation at each slurIn note
  for (let i = 1; i < chain.length; i++) {
    const prev = chain[i - 1];
    const curr = chain[i];
    const t0 = Math.max(startT + 0.015, curr.when);
    const glideEnd = t0 + 0.014;
    osc1.frequency.setValueAtTime(Math.max(20, prev.freq), t0);
    osc2.frequency.setValueAtTime(Math.max(20, prev.freq), t0);
    osc1.frequency.exponentialRampToValueAtTime(Math.max(20, curr.freq), glideEnd);
    osc2.frequency.exponentialRampToValueAtTime(Math.max(20, curr.freq), glideEnd);
    // Gentle fret-tap brightness nudge (far softer than a plucked attack)
    const tapPeakF = isTreble ? Math.min(3400, curr.freq * 3.4) : 520;
    const tapSusF = isTreble ? Math.min(2000, curr.freq * 1.9) : 240;
    filter.frequency.setValueAtTime(tapPeakF, t0);
    filter.frequency.exponentialRampToValueAtTime(tapSusF, t0 + Math.min(0.18, Math.max(0.05, curr.durSec * 0.75)));
    // Slight legato swell (keeps string energy realistic across hammer-ons/pull-offs)
    const legGain = susGain * (curr.freq > prev.freq ? 1.08 : 0.96);
    gain.gain.setValueAtTime(susGain * 0.90, t0);
    gain.gain.linearRampToValueAtTime(legGain, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(susGain * 0.88, Math.min(endT - 0.025, t0 + Math.max(0.05, curr.durSec * 0.85)));
  }

  gain.gain.setValueAtTime(susGain * 0.88, Math.max(startT + 0.03, endT - 0.025));
  gain.gain.exponentialRampToValueAtTime(0.0001, endT);

  osc1.connect(filter);
  osc2.connect(g2).connect(filter);
  filter.connect(gain).connect(ctx.destination);

  osc1.start(startT);
  osc2.start(startT);
  osc1.stop(endT + 0.01);
  osc2.stop(endT + 0.01);
  scheduledNodes.push(osc1, osc2, g2, filter, gain);
}

let ghostNoiseBuf = null;
export function scheduleGhostNote(ctx, when) {
  // Realistic percussive muted bass dead-note: short dampened thump + fret clack noise
  if (!ghostNoiseBuf || ghostNoiseBuf.sampleRate !== ctx.sampleRate) {
    const len = Math.floor(ctx.sampleRate * 0.05);
    ghostNoiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = ghostNoiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
  }
  const noise = ctx.createBufferSource();
  noise.buffer = ghostNoiseBuf;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(420, when);
  bp.Q.value = 1.6;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.0001, when);
  ng.gain.linearRampToValueAtTime(0.32, when + 0.003);
  ng.gain.exponentialRampToValueAtTime(0.0001, when + 0.038);
  noise.connect(bp).connect(ng).connect(ctx.destination);
  noise.start(when);
  noise.stop(when + 0.042);

  const thump = ctx.createOscillator();
  const tg = ctx.createGain();
  thump.type = "triangle";
  thump.frequency.setValueAtTime(118, when);
  thump.frequency.exponentialRampToValueAtTime(52, when + 0.04);
  tg.gain.setValueAtTime(0.0001, when);
  tg.gain.linearRampToValueAtTime(0.34, when + 0.004);
  tg.gain.exponentialRampToValueAtTime(0.0001, when + 0.044);
  thump.connect(tg).connect(ctx.destination);
  thump.start(when);
  thump.stop(when + 0.048);

  scheduledNodes.push(noise, bp, ng, thump, tg);
}


export function getAudioCtx() {
  return audioCtx;
}

export function setClickMasterGainVol(volPct) {
  if (audioCtx && clickMasterGain && clickMasterGain.context === audioCtx) {
    clickMasterGain.gain.setTargetAtTime(volPct / 100, audioCtx.currentTime, 0.015);
  }
}

let drumNoiseBuf = null;
function getDrumNoiseBuf(ctx) {
  if (!drumNoiseBuf || drumNoiseBuf.sampleRate !== ctx.sampleRate) {
    const len = Math.floor(ctx.sampleRate * 0.16);
    drumNoiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = drumNoiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  return drumNoiseBuf;
}

function scheduleDrumKick(ctx, when, amp = 0.42) {
  const outNode = getClickMasterGain(ctx);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(140, when);
  osc.frequency.exponentialRampToValueAtTime(44, when + 0.085);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(amp, when + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.13);
  osc.connect(gain).connect(outNode);
  osc.start(when);
  osc.stop(when + 0.14);
  scheduledNodes.push(osc, gain);
}

function scheduleDrumSnare(ctx, when, amp = 0.28) {
  const outNode = getClickMasterGain(ctx);
  const noise = ctx.createBufferSource();
  noise.buffer = getDrumNoiseBuf(ctx);
  const hp = ctx.createBiquadFilter();
  hp.type = "bandpass";
  hp.frequency.setValueAtTime(1850, when);
  hp.Q.value = 0.85;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.0001, when);
  ng.gain.linearRampToValueAtTime(amp, when + 0.002);
  ng.gain.exponentialRampToValueAtTime(0.0001, when + 0.11);
  noise.connect(hp).connect(ng).connect(outNode);
  noise.start(when);
  noise.stop(when + 0.12);

  const body = ctx.createOscillator();
  const bg = ctx.createGain();
  body.type = "triangle";
  body.frequency.setValueAtTime(210, when);
  body.frequency.exponentialRampToValueAtTime(115, when + 0.055);
  bg.gain.setValueAtTime(0.0001, when);
  bg.gain.linearRampToValueAtTime(amp * 0.72, when + 0.002);
  bg.gain.exponentialRampToValueAtTime(0.0001, when + 0.065);
  body.connect(bg).connect(outNode);
  body.start(when);
  body.stop(when + 0.07);
  scheduledNodes.push(noise, hp, ng, body, bg);
}

function scheduleDrumHat(ctx, when, amp = 0.11) {
  const outNode = getClickMasterGain(ctx);
  const noise = ctx.createBufferSource();
  noise.buffer = getDrumNoiseBuf(ctx);
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.setValueAtTime(6800, when);
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.0001, when);
  ng.gain.linearRampToValueAtTime(amp, when + 0.0015);
  ng.gain.exponentialRampToValueAtTime(0.0001, when + 0.032);
  noise.connect(hp).connect(ng).connect(outNode);
  noise.start(when);
  noise.stop(when + 0.036);
  scheduledNodes.push(noise, hp, ng);
}

export function scheduleBarGroove(ctx, barStartSec, timeSigKey, clickSec, useDrum = Boolean(app && app.drumBacking)) {
  const ts = TIME_SIGS[timeSigKey] || TIME_SIGS["4/4"];
  if (!useDrum) {
    for (let c = 0; c < ts.clicksPerBar; c++) {
      const isDownbeat = c === 0;
      const isSubAcc = !isDownbeat && ts.subAcc.includes(c);
      const freq = isDownbeat ? 1318.51 : (isSubAcc ? 1046.50 : 880.0);
      const amp = isDownbeat ? 0.32 : (isSubAcc ? 0.25 : 0.20);
      scheduleClick(ctx, barStartSec + c * clickSec, freq, amp);
    }
    return;
  }

  // Drum backing groove tailored to each time signature (routed through clickMasterGain!)
  if (ts.compound) {
    // 6/8 (2×3), 9/8 (3×3), 12/8 (4×3 blues shuffle)
    const compKicks = timeSigKey === "12/8" ? [0, 6] : [0];
    const compSnares = timeSigKey === "12/8" ? [3, 9] : (timeSigKey === "9/8" ? [3, 6] : [3]);
    for (let c = 0; c < ts.clicksPerBar; c++) {
      const w = barStartSec + c * clickSec;
      scheduleDrumHat(ctx, w, (c % 3 === 0) ? 0.14 : 0.08);
      if (compKicks.includes(c)) scheduleDrumKick(ctx, w, c === 0 ? 0.44 : 0.36);
      if (compSnares.includes(c)) scheduleDrumSnare(ctx, w, 0.28);
    }
    return;
  }

  const kicks = timeSigKey === "4/4" ? [0, 2]
    : (timeSigKey === "5/4" ? [0, 3]
      : (timeSigKey === "6/4" ? [0, 3]
        : (timeSigKey === "7/4" ? [0, 2, 4] : [0])));
  const snares = timeSigKey === "4/4" ? [1, 3]
    : (timeSigKey === "5/4" ? [2, 4]
      : (timeSigKey === "6/4" ? [2, 5]
        : (timeSigKey === "7/4" ? [1, 3, 5]
          : (timeSigKey === "3/4" ? [2] : [1]))));

  for (let c = 0; c < ts.clicksPerBar; c++) {
    const w = barStartSec + c * clickSec;
    const isDown = c === 0;
    scheduleDrumHat(ctx, w, isDown ? 0.14 : 0.10);
    scheduleDrumHat(ctx, w + clickSec * 0.5, 0.065);
    if (kicks.includes(c)) scheduleDrumKick(ctx, w, isDown ? 0.45 : 0.38);
    if (snares.includes(c)) scheduleDrumSnare(ctx, w, 0.27);
  }
}

export function playKeyHitSfx(kind = "tight") {
  const ctx = getFastRunningAudioCtx();
  if (!ctx || ctx.state !== "running") return;
  const now = ctx.currentTime;
  const volScale = Math.max(0.25, Math.min(1.5, ((app && app.clickVol) || 100) / 100));

  if (kind === "err") {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(155, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.055);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14 * volScale, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
    return;
  }

  if (kind === "ghost") {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.032);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.18 * volScale, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
    return;
  }

  // Crisp woodblock/rim tap for TIGHT / OK hits (distinct timbre from metronome sine click)
  const baseFreq = kind === "tight" ? 760 : 580;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(baseFreq, now);
  osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.62, now + 0.032);
  g.gain.setValueAtTime(0.0001, now);
  g.gain.linearRampToValueAtTime((kind === "tight" ? 0.22 : 0.16) * volScale, now + 0.0015);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);
  osc.connect(g).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.042);
}

export function playRankFanfare(grade) {
  const ctx = ensureAudioCtx();
  if (!ctx || ctx.state !== "running" || (app && app.clickVol <= 0)) return;
  const notes = grade === "S+"
    ? [523.25, 659.25, 783.99, 987.77, 1174.66] // Cmaj9 sparkle
    : (grade === "S" ? [523.25, 659.25, 783.99, 1046.50] : []);
  if (!notes.length) return;
  const t0 = ctx.currentTime + 0.04;
  notes.forEach((freq, i) => {
    const when = t0 + i * 0.068;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, when);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(0.14, when + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, when + (i === notes.length - 1 ? 0.42 : 0.18));
    osc.connect(g).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + (i === notes.length - 1 ? 0.45 : 0.20));
  });
}

export function scheduleRunAudio(bpm, numBars, startAudioT, playMetronome, demoTargets = null, timeSigKey = "4/4", gapClickMode = "OFF", crSchedule = null) {
  stopScheduledAudio();
  const ctx = ensureAudioCtx();
  const ts = TIME_SIGS[timeSigKey] || TIME_SIGS["4/4"];
  const safeBars = Math.max(1, Number(numBars) || (app && app.phrase && app.phrase.bars ? app.phrase.bars.length : 0) || (app && app.numBars) || 4);
  const clickSec = ts.clickSec(bpm);
  const tickSec = clickSec / ts.clickTicks;
  const countInSec = ts.countInClicks * clickSec;
  const isCrRun = Boolean(crSchedule && Array.isArray(crSchedule.chunks) && crSchedule.chunks.length);
  const grooveBars = isCrRun ? crSchedule.totalTimelineBars : safeBars;

  // Always schedule crisp count-in clicks so the player locks into the tempo immediately
  for (let c = 0; c < ts.countInClicks; c++) {
    const isDownbeat = c === 0;
    const isSubAcc = !isDownbeat && ts.subAcc.includes(c);
    const freq = isDownbeat ? 1318.51 : (isSubAcc ? 1046.50 : 880.0);
    const amp = isDownbeat ? 0.32 : (isSubAcc ? 0.25 : 0.20);
    scheduleClick(ctx, startAudioT + c * clickSec, freq, amp);
  }

  // Schedule play-bar metronome clicks OR drum backing groove
  if (playMetronome || demoTargets) {
    const useDrum = Boolean((!demoTargets || isCrRun) && app && app.drumBacking);
    for (let b = 0; b < grooveBars; b++) {
      if (isCrRun) {
        const inCall = isTimelineBarInCall(crSchedule, b);
        if (!inCall && !playMetronome) continue;
        if (!inCall && isGapBar(b, gapClickMode)) continue;
      } else if (!demoTargets && isGapBar(b, gapClickMode)) {
        continue;
      }
      const barStart = startAudioT + countInSec + b * ts.clicksPerBar * clickSec;
      scheduleBarGroove(ctx, barStart, timeSigKey, clickSec, useDrum);
    }
  }
  if (demoTargets) {
    const targetStartSec = (tgt) => (isCrRun && Number.isFinite(tgt.callTimeSec))
      ? (startAudioT + tgt.callTimeSec)
      : (startAudioT + countInSec + tgt.globalSlot * tickSec);
    for (let ti = 0; ti < demoTargets.length; ti++) {
      const tgt = demoTargets[ti];
      const when = targetStartSec(tgt);
      const durSec = tgt.durSlots * tickSec;
      if (tgt.art === "ghost") {
        scheduleGhostNote(ctx, when);
        continue;
      }
      const demoFreq = (tgt.pitch && Number.isFinite(tgt.pitch.freq)) ? tgt.pitch.freq : 73.42;
      const tgtChunk = isCrRun ? getChunkForBar(crSchedule, tgt.bar) : null;
      const canJoinNext = (curIdx) => {
        if (curIdx + 1 >= demoTargets.length) return false;
        const curT = demoTargets[curIdx];
        const nxtT = demoTargets[curIdx + 1];
        if (!curT.slurOut || !nxtT.slurIn || nxtT.art === "ghost") return false;
        if (tgtChunk && nxtT.bar > tgtChunk.endBar) return false;
        return true;
      };
      // Group contiguous slurred notes (slurOut -> slurIn) into one continuous legato voice
      if (canJoinNext(ti)) {
        const chain = [{ when, durSec, freq: demoFreq, isStaccato: tgt.art === "staccato" }];
        while (canJoinNext(ti)) {
          ti += 1;
          const nt = demoTargets[ti];
          chain.push({
            when: targetStartSec(nt),
            durSec: nt.durSlots * tickSec,
            freq: (nt.pitch && Number.isFinite(nt.pitch.freq)) ? nt.pitch.freq : 73.42,
            isStaccato: nt.art === "staccato",
          });
        }
        scheduleLegatoBassChain(ctx, chain);
      } else if (tgt.art === "staccato") {
        // Musical staccato: sustain half of the written note value (50%), then cut cleanly
        scheduleBassNote(ctx, when, Math.max(0.08, durSec * 0.50), demoFreq);
      } else {
        // Middle line of bass clef = D (sounding D2 = 73.42Hz), or real bass pitch in Pitch BETA
        scheduleBassNote(ctx, when, durSec, demoFreq);
      }
    }
  }
}


export async function resetAudioCtxIfIdle() {
  if (app.state === "COUNTIN" || app.state === "PLAY" || app.state === "DEMO") return;
  stopScheduledAudio();
  if (audioCtx) {
    try { await audioCtx.close(); } catch (_) {}
    audioCtx = null;
    audioUnlocked = false;
  }
}

