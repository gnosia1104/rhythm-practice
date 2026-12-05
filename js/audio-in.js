// Multi-Channel (4-16ch) Discrete Web Audio Input & Sustain/Rest Detection Engine
import { app, audioIn, IS_MOBILE, hitWindowSec } from "./state.js";
import { t } from "./i18n.js";
import { getRestMuteGraceSec, isRestOwnedByEarlyNextNote } from "./scoring.js";
import { getAudioCtx, ensureAudioCtx, resetAudioCtxIfIdle, setAudioSessionType } from "./audio-out.js";
import { detectBassPitchMultiRes, comparePitchClass } from "./pitch-detect.js?v=20261202v";

let lastLivePitchMs = 0;
let lastLivePitchValidMs = 0;
let lastSlurCheckAudioT = 0;
let lastFreePc = null;
let freeMutedSinceStep = true;
let freeQuietFrames = 10;
let freeSustainPeak = 0;

function updateLivePitchReadout(det) {
  if (det && Number.isFinite(det.midi)) {
    audioIn.lastDetectedMidi = det.midi;
  }
  const el = document.getElementById("audioPitchReadout");
  if (!el) return;
  if (det) {
    const cSign = det.cents > 0 ? "+" : "";
    const cStr = Math.abs(det.cents) <= 3 ? "0¢" : `${cSign}${det.cents}¢`;
    el.textContent = `🎵 ${det.fullName || det.noteName} · ${Math.round(det.freq)}Hz (${cStr})`;
    el.classList.add("has-pitch");
    lastLivePitchValidMs = performance.now();
  } else if (performance.now() - lastLivePitchValidMs > 1100) {
    el.textContent = "🎵 —";
    el.classList.remove("has-pitch");
  }
}

const audioInCbs = {
  handleHit: () => {},
  handlePitchFreeStep: () => {},
  recordCalibrationTap: () => {},
  setHitBadge: () => {},
};

export function registerAudioInCallbacks(cbs) {
  Object.assign(audioInCbs, cbs);
}

const BUILTIN_MIC_RE = /macbook|built-in|internal|내장|iphone|continuity|airpods/i;
const EXT_IFACE_RE = /anagram|darkglass|scarlett|focusrite|usb|audio|interface|steinberg|audient|motu|apollo|universal audio|ssl|zoom|helix|hx |cortex|kemper|fractal|boss|presonus|behringer|roland|yamaha|rme|irig|line 6/i;

export async function populateAudioDevices(activeDeviceId = "") {
  const sel = document.getElementById("audioDeviceSelect");
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return { inputs: [], opaqueIds: false };
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const rawInputs = devices.filter(d => d.kind === "audioinput");
    const inputs = rawInputs.filter(d => d.deviceId !== "default" && d.deviceId !== "communications");
    const opaqueIds = rawInputs.length > 0 && rawInputs.every(d => !d.deviceId);
    const prev = activeDeviceId || audioIn.deviceId || sel.value;

    sel.innerHTML = "";
    const defOpt = document.createElement("option");
    defOpt.value = "";
    defOpt.textContent = (opaqueIds && audioIn.deviceLabel) ? audioIn.deviceLabel : t("sysDefault");
    sel.appendChild(defOpt);
    if (!opaqueIds) {
      inputs.forEach((d, idx) => {
        const opt = document.createElement("option");
        opt.value = d.deviceId;
        opt.textContent = d.label || t("audioInputN", idx + 1);
        sel.appendChild(opt);
      });
    }
    if (!opaqueIds && prev && inputs.some(d => d.deviceId === prev)) {
      sel.value = prev;
    } else {
      sel.value = "";
    }
    return { inputs, opaqueIds };
  } catch (_) {
    return { inputs: [], opaqueIds: false };
  }
}

export function findPreferredInterface(inputs) {
  const valid = inputs.filter(d => d.deviceId && d.label);
  return (
    valid.find(d => EXT_IFACE_RE.test(d.label)) ||
    valid.find(d => !BUILTIN_MIC_RE.test(d.label) && !/blackhole|teams|zoomaudio|virtual/i.test(d.label)) ||
    null
  );
}

export function populateChannelSelect(chCount) {
  const sel = document.getElementById("audioChSelect");
  const prev = audioIn.channelMode;
  sel.innerHTML = "";
  const allOpt = document.createElement("option");
  allOpt.value = "ALL";
  allOpt.textContent = t("allChannels", chCount);
  sel.appendChild(allOpt);
  if (chCount >= 4) {
    for (let i = 0; i + 1 < chCount; i += 2) {
      const pairOpt = document.createElement("option");
      pairOpt.value = `${i}-${i + 1}`;
      pairOpt.textContent = `Ch ${i + 1}-${i + 2}`;
      sel.appendChild(pairOpt);
    }
  }
  for (let i = 0; i < chCount; i++) {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = `Ch ${i + 1}`;
    sel.appendChild(opt);
  }
  const validValues = new Set([...sel.options].map(o => o.value));
  if (validValues.has(prev)) {
    sel.value = prev;
  } else {
    audioIn.channelMode = "ALL";
    sel.value = "ALL";
  }
}

function attachSourceToAudioIn(ctx, source, chCount, { stream = null, isDebug = false, monitor = false } = {}) {
  // Split every input channel FIRST with discrete interpretation (prevents 4ch->2ch surround downmix in Web Audio),
  // then apply dedicated mono 26Hz..1200Hz bass bandpass + analyser per channel.
  const safeCh = Math.max(1, Math.min(16, chCount || 1));
  const splitter = ctx.createChannelSplitter(safeCh);
  splitter.channelInterpretation = "discrete";
  const zeroGain = ctx.createGain();
  zeroGain.gain.value = 0;
  zeroGain.connect(ctx.destination);

  let monitorGain = null;
  if (isDebug && monitor) {
    monitorGain = ctx.createGain();
    monitorGain.gain.value = 0.7;
    source.connect(monitorGain);
    monitorGain.connect(ctx.destination);
  }

  source.connect(splitter);
  const filters = [];
  const analysers = [];
  const pitchAnalysers = [];
  // 170ms multi-res pitch ring buffer (8192@48kHz / 16384@96kHz) -> 5+ full cycles of 5-string Low B0 (30.87Hz)
  const panFftSize = (ctx.sampleRate && ctx.sampleRate > 55000) ? 16384 : 8192;
  for (let c = 0; c < safeCh; c++) {
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 26;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1200;
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    const pan = ctx.createAnalyser();
    pan.fftSize = panFftSize;
    splitter.connect(hp, c);
    hp.connect(lp);
    lp.connect(an);
    lp.connect(pan);
    an.connect(zeroGain);
    pan.connect(zeroGain);
    filters.push(hp, lp);
    analysers.push(an);
    pitchAnalysers.push(pan);
  }

  audioIn.stream = stream;
  audioIn.source = source;
  audioIn.filters = filters;
  audioIn.splitter = splitter;
  audioIn.analysers = analysers;
  audioIn.pitchAnalysers = pitchAnalysers;
  audioIn.zeroGain = zeroGain;
  audioIn.debugMonitorGain = monitorGain;
  audioIn.debugInjected = Boolean(isDebug);
  audioIn.buf = new Float32Array(1024);
  audioIn.pitchBuf = new Float32Array(panFftSize);
  audioIn.pendingPitchChecks = [];
  audioIn.channelCount = safeCh;
  audioIn.active = true;
  audioIn.prevLevel = 0;
  audioIn.recentLevels = [];
  audioIn.fluxBase = 0;
  audioIn.wasAbove = false;
  audioIn.lastOnset = 0;
  audioIn.lastOnsetLevel = 0;
  lastFreePc = null;
  freeMutedSinceStep = true;
  freeQuietFrames = 10;
  freeSustainPeak = 0;
  return safeCh;
}

export async function startDebugAudioBuffer(audioBuffer, { startAtAudioT = null, offsetSec = 0, monitor = true, label = "Debug WAV", onEnded = null } = {}) {
  if (!audioBuffer) return false;
  stopAudioInput();
  const ctx = ensureAudioCtx();
  if (ctx.state !== "running") {
    try { await ctx.resume(); } catch (_) {}
  }

  const bufSrc = ctx.createBufferSource();
  bufSrc.buffer = audioBuffer;
  bufSrc.channelInterpretation = "discrete";
  const chCount = attachSourceToAudioIn(ctx, bufSrc, audioBuffer.numberOfChannels || 1, {
    stream: null,
    isDebug: true,
    monitor,
  });
  audioIn.deviceLabel = `🧪 ${label}`;
  populateChannelSelect(chCount);

  const msgEl = document.getElementById("audioMsg");
  if (msgEl) {
    const srKhz = (ctx.sampleRate / 1000).toFixed(1).replace(/\.0$/, "");
    msgEl.style.color = "var(--accent)";
    msgEl.textContent = `🧪 Debug Injection: ${label} (${srKhz}kHz · ${chCount}ch · ${audioBuffer.duration.toFixed(2)}s)`;
  }

  const when = Number.isFinite(startAtAudioT) ? Math.max(ctx.currentTime, startAtAudioT) : ctx.currentTime;
  const off = Math.max(0, Number(offsetSec) || 0);
  if (off < audioBuffer.duration) {
    bufSrc.start(when, off);
  }
  bufSrc.onended = () => {
    if (audioIn.source === bufSrc && typeof onEnded === "function") {
      try { onEnded(); } catch (_) {}
    }
  };
  audioIn.pollId = window.setInterval(pollAudioInput, 6);
  return true;
}

export function stopDebugAudioBuffer() {
  if (audioIn.debugInjected) stopAudioInput();
}

export async function startAudioInput(forceReconnect = false) {
  if (audioIn.active && !audioIn.debugInjected && !forceReconnect) return true;
  stopAudioInput();

  const msgEl = document.getElementById("audioMsg");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    msgEl.textContent = t("audioNoApi");
    return false;
  }
  try {
    // Keep AudioContext created & unlocked synchronously inside user gesture on mobile (iOS Safari/Android)
    setAudioSessionType("play-and-record");
    let ctx = ensureAudioCtx();
    if (!IS_MOBILE && forceReconnect) {
      await resetAudioCtxIfIdle();
      ctx = ensureAudioCtx();
    }
    if (ctx.state !== "running") {
      try { await ctx.resume(); } catch (_) {}
    }

    const baseConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    };
    if (audioIn.deviceId) {
      baseConstraints.deviceId = { exact: audioIn.deviceId };
    }

    // Multi-channel negotiation ladder:
    // 1) Request >=4ch (ideal 16) first so CoreAudio/Chrome opens all 4/6/8/16 channels instead of defaulting to 2ch stereo
    // 2) Fallback to ideal 2ch for 1-2ch interfaces/mics
    // 3) Final safe fallback if deviceId vanished or channelCount constraint was rejected
    let stream = null;
    const attempts = [
      { ...baseConstraints, channelCount: { ideal: 16, min: 4 } },
      { ...baseConstraints, channelCount: { ideal: 2 } },
    ];
    let lastErr = null;
    for (const audioConstraint of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint });
        break;
      } catch (err) {
        lastErr = err;
        if (err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) {
          throw err;
        }
      }
    }
    if (!stream) {
      const fallback = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (audioIn.deviceId && lastErr && lastErr.name !== "OverconstrainedError" && lastErr.name !== "NotFoundError") {
        fallback.deviceId = { ideal: audioIn.deviceId };
      } else if (lastErr && (lastErr.name === "OverconstrainedError" || lastErr.name === "NotFoundError")) {
        audioIn.deviceId = "";
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: fallback });
    }

    // If hardware reports >2 channels (e.g. 4ch/8ch interface) but track opened with fewer, upgrade explicitly
    let track = stream.getAudioTracks()[0];
    let settings = track && track.getSettings ? track.getSettings() : {};
    const caps = track && track.getCapabilities ? track.getCapabilities() : null;
    const capMax = caps && caps.channelCount && Number.isFinite(caps.channelCount.max)
      ? Math.min(16, caps.channelCount.max)
      : 0;
    if (capMax > (settings.channelCount || 1)) {
      try {
        await track.applyConstraints({ channelCount: { exact: capMax } });
        settings = track.getSettings ? track.getSettings() : settings;
      } catch (_) {}
      if ((settings.channelCount || 1) < capMax) {
        try {
          const devId = settings.deviceId || audioIn.deviceId;
          const exactReq = {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: { exact: capMax },
          };
          if (devId) exactReq.deviceId = { exact: devId };
          const upgraded = await navigator.mediaDevices.getUserMedia({ audio: exactReq });
          for (const oldT of stream.getTracks()) oldT.stop();
          stream = upgraded;
          track = stream.getAudioTracks()[0];
          settings = track && track.getSettings ? track.getSettings() : {};
        } catch (_) {}
      }
    }

    // iOS Safari & Android Chrome often interrupt/suspend AudioContext when getUserMedia switches audio session
    if (ctx.state !== "running") {
      try { await ctx.resume(); } catch (_) {}
    }

    const source = ctx.createMediaStreamSource(stream);
    source.channelInterpretation = "discrete";
    const chCount = attachSourceToAudioIn(ctx, source, settings.channelCount || source.channelCount || 1, {
      stream,
      isDebug: false,
      monitor: false,
    });

    audioIn.deviceLabel = track ? (track.label || "Default Input") : "Default Input";
    const actualId = settings.deviceId || audioIn.deviceId || "";

    populateChannelSelect(chCount);
    const { inputs, opaqueIds } = await populateAudioDevices(actualId);

    // If browser grabbed the built-in MacBook mic while an external interface (e.g. Anagram) is available, auto-switch once
    if (!audioIn.userPickedDevice && !opaqueIds && BUILTIN_MIC_RE.test(audioIn.deviceLabel)) {
      const preferred = findPreferredInterface(inputs);
      if (preferred && preferred.deviceId !== actualId) {
        audioIn.deviceId = preferred.deviceId;
        audioIn.userPickedDevice = true;
        return startAudioInput(true);
      }
    }

    const srKhz = (ctx.sampleRate / 1000).toFixed(1).replace(/\.0$/, "");
    const isBuiltin = BUILTIN_MIC_RE.test(audioIn.deviceLabel);
    if (isBuiltin && (opaqueIds || location.protocol === "file:")) {
      msgEl.style.color = "var(--red)";
      msgEl.textContent = t("audioBuiltinFile", audioIn.deviceLabel);
    } else if (isBuiltin) {
      msgEl.style.color = "var(--amber)";
      msgEl.textContent = t("audioBuiltinSelect", audioIn.deviceLabel);
    } else {
      msgEl.style.color = "var(--muted)";
      msgEl.textContent = t("audioConnected", audioIn.deviceLabel, srKhz, chCount);
    }

    audioIn.pollId = window.setInterval(pollAudioInput, 6);
    return true;
  } catch (err) {
    msgEl.textContent = t("audioFail", err.message || err, location.protocol === "file:");
    return false;
  }
}

export function stopAudioInput() {
  if (audioIn.pollId !== null) {
    clearInterval(audioIn.pollId);
    audioIn.pollId = null;
  }
  if (audioIn.source) {
    try { if (typeof audioIn.source.stop === "function") audioIn.source.stop(); } catch (_) {}
    try { audioIn.source.disconnect(); } catch (_) {}
  }
  if (audioIn.debugMonitorGain) { try { audioIn.debugMonitorGain.disconnect(); } catch (_) {} }
  for (const flt of (audioIn.filters || [])) { try { flt.disconnect(); } catch (_) {} }
  if (audioIn.splitter) { try { audioIn.splitter.disconnect(); } catch (_) {} }
  for (const an of audioIn.analysers) { try { an.disconnect(); } catch (_) {} }
  for (const pan of (audioIn.pitchAnalysers || [])) { try { pan.disconnect(); } catch (_) {} }
  if (audioIn.zeroGain) { try { audioIn.zeroGain.disconnect(); } catch (_) {} }
  if (audioIn.stream) {
    for (const t of audioIn.stream.getTracks()) t.stop();
  }
  audioIn.stream = null;
  audioIn.source = null;
  audioIn.debugMonitorGain = null;
  audioIn.debugInjected = false;
  audioIn.filters = [];
  audioIn.splitter = null;
  audioIn.analysers = [];
  audioIn.pitchAnalysers = [];
  audioIn.pendingPitchChecks = [];
  audioIn.zeroGain = null;
  audioIn.active = false;
  audioIn.level = 0;
  audioIn.rawPeak = 0;
  setAudioSessionType("playback");
  if (getAudioCtx() && getAudioCtx().state !== "running") {
    try { getAudioCtx().resume(); } catch (_) {}
  }
}

export function measureAnalyser(an, buf) {
  an.getFloatTimeDomainData(buf);
  const n = buf.length;
  const split = Math.floor(n * 0.50); // balanced 10.7ms vs 10.7ms halves (avoids 41Hz E1 half-cycle ripple)
  let sqAll = 0, sqHead = 0, sqTail = 0;
  let peak = 0;
  let tailFlux = 0;
  for (let i = 0; i < n; i++) {
    const v = buf[i];
    const av = v < 0 ? -v : v;
    if (av > peak) peak = av;
    const v2 = v * v;
    sqAll += v2;
    if (i < split) {
      sqHead += v2;
    } else {
      sqTail += v2;
      tailFlux += Math.abs(v - buf[i - 1]);
    }
  }
  const rms = Math.sqrt(sqAll / n);
  const headRms = Math.sqrt(sqHead / split);
  const tailRms = Math.sqrt(sqTail / (n - split));
  const flux = tailFlux / (n - split);
  // RMS-weighted level ignores single-sample spikes while keeping bass attack crisp
  return { rms, peak, headRms, tailRms, flux, level: rms * 1.2 + peak * 0.25 };
}

export function detectTimedAudioOnset({
  level, tailLevel, headLevel, prevLevel, minRecent, fluxScaled, fluxBase,
  thr, freshAttack, sinceLast, lastOnsetLevel = 0, isActivePlay = false,
}) {
  // 1) Normal fresh attack rising from below release hysteresis
  if (freshAttack && level >= thr) return true;

  // 2) Standard macro envelope jump or crisp pluck transient while sustaining
  const legatoJump = (level >= minRecent * 1.60) && (level >= prevLevel * 1.15) && (tailLevel >= headLevel * 1.30);
  const pluckTransient = (fluxBase > 0) && (fluxScaled >= fluxBase * 2.75) && (level >= thr * 1.15) && (level >= minRecent * 1.25);
  const settleGuardOk = sinceLast >= 0.14 || level >= (lastOnsetLevel || 0) * 1.25;
  if (level >= thr && settleGuardOk && (legatoJump || pluckTransient)) return true;

  // 3) Weak 2nd 8th/16th-note re-attack rescue (timed play only):
  //    Requires BOTH envelope rebound AND pluck derivative flux spike inside rapid-run window (125..480ms),
  //    rejecting smooth low-string harmonic beating (low flux) and quiet fret/ghost noise (below dynFloor).
  if (isActivePlay && sinceLast >= 0.125 && sinceLast <= 0.48) {
    const dynFloor = Math.max(thr * 0.78, Math.min(thr, (lastOnsetLevel || thr) * 0.34));
    const hasEnvelopeRebound = (level >= minRecent * 1.32) && (level >= prevLevel * 1.08) && (tailLevel >= headLevel * 1.18);
    const hasPluckFlux = (fluxBase > 0) && (fluxScaled >= fluxBase * 1.85);
    if (level >= dynFloor && hasEnvelopeRebound && hasPluckFlux) {
      return true;
    }
  }
  return false;
}

export function pollAudioInput() {
  const ctx = getAudioCtx();
  if (!audioIn.active || !audioIn.analysers.length || !ctx) return;
  if (ctx.state === "suspended") ctx.resume();

  let best = null;
  let bestCh = 0;

  let chIndices;
  if (audioIn.channelMode === "ALL") {
    chIndices = audioIn.analysers.map((_, i) => i);
  } else if (String(audioIn.channelMode).includes("-")) {
    const [a, b] = String(audioIn.channelMode).split("-").map(Number);
    chIndices = [a, b].filter(i => Number.isFinite(i) && i >= 0 && i < audioIn.analysers.length);
    if (!chIndices.length) chIndices = [0];
  } else {
    const idx = Math.min(audioIn.analysers.length - 1, Math.max(0, Number(audioIn.channelMode) || 0));
    chIndices = [idx];
  }
  for (const c of chIndices) {
    const m = measureAnalyser(audioIn.analysers[c], audioIn.buf);
    if (!best || m.level > best.level) {
      best = m;
      bestCh = c;
    }
  }

  const level = best.level * audioIn.gain;
  const tailLevel = best.tailRms * 1.4 * audioIn.gain;
  const headLevel = best.headRms * 1.4 * audioIn.gain;
  const fluxScaled = best.flux * audioIn.gain;

  audioIn.level = level;
  audioIn.rawPeak = best.peak;
  audioIn.hotChannel = bestCh;

  if (audioIn.calibrating) {
    if (level > audioIn.calMaxLevel) audioIn.calMaxLevel = level;
    return;
  }

  // Track trailing ~36ms minimum level so legato/consecutive plucks trigger reliably without bass-wave ripple false-triggers
  audioIn.recentLevels.push(level);
  if (audioIn.recentLevels.length > 6) audioIn.recentLevels.shift();
  let minRecent = level;
  for (let i = 0; i < audioIn.recentLevels.length - 1; i++) {
    if (audioIn.recentLevels[i] < minRecent) minRecent = audioIn.recentLevels[i];
  }

  const now = getAudioCtx().currentTime;
  const thr = audioIn.threshold;
  const isFreeTempoNow = Boolean(app.pitchMode && app.pitchFreeMode && (app.state === "READY" || app.state === "DONE"));
  const freshAttack = !audioIn.wasAbove;

  // In Free-Tempo mode, a decaying bass note oscillates across thr*0.72 due to harmonic beating.
  // Require genuine silence (< thr*0.45 for ~45ms = 7 frames) before re-arming soft freshAttack;
  // while still ringing, require an unmistakable new pluck (>= 2.4x envelope jump) so sustain NEVER false-triggers!
  let rising = false;
  let freeFromSustain = false;
  const sinceLast = now - audioIn.lastOnset;
  const minCooldown = isFreeTempoNow ? Math.max(audioIn.cooldownSec, 0.25) : audioIn.cooldownSec;

  if (isFreeTempoNow) {
    if (level < Math.max(0.025, thr * 0.45)) {
      freeQuietFrames = Math.min(20, freeQuietFrames + 1);
      if (freeQuietFrames >= 7) {
        freeMutedSinceStep = true;
        freeSustainPeak = 0;
      }
    } else {
      freeQuietFrames = 0;
      if (level > freeSustainPeak) freeSustainPeak = level;
    }
    const cleanFresh = freeMutedSinceStep && (level >= thr);
    const strongNewPluck = !freeMutedSinceStep
      && (sinceLast >= 0.28)
      && (level >= thr * 1.35)
      && (level >= minRecent * 2.35)
      && (tailLevel >= headLevel * 1.45);
    rising = cleanFresh || strongNewPluck;
    freeFromSustain = !cleanFresh;
  } else {
    rising = detectTimedAudioOnset({
      level,
      tailLevel,
      headLevel,
      prevLevel: audioIn.prevLevel,
      minRecent,
      fluxScaled,
      fluxBase: audioIn.fluxBase,
      thr,
      freshAttack,
      sinceLast,
      lastOnsetLevel: audioIn.lastOnsetLevel || 0,
      isActivePlay: app.state === "COUNTIN" || app.state === "PLAY",
    });
  }

  if (rising && (sinceLast >= minCooldown)) {
    audioIn.lastOnset = now;
    audioIn.lastOnsetLevel = level;
    audioIn.lastTriggerMs = performance.now();
    if (isFreeTempoNow) {
      freeMutedSinceStep = false;
      freeQuietFrames = 0;
      freeSustainPeak = level;
    }
    if (app.state === "CAL") {
      audioInCbs.recordCalibrationTap(now, "AUDIO");
    } else if (app.inputMode === "AUDIO" || app.inputMode === "BOTH") {
      if (app.state === "COUNTIN" || app.state === "PLAY") {
        audioInCbs.handleHit(now - audioIn.latencyMs / 1000, "AUDIO");
      } else if (app.state === "READY" || app.state === "DONE") {
        if (audioIn.pitchAnalysers[bestCh] && audioIn.pitchBuf) {
          // Wait +85ms (full post-attack steady bass wave) + 1 automatic retry if transient/low note needs settling
          if (isFreeTempoNow) {
            audioIn.pendingPitchChecks = audioIn.pendingPitchChecks.filter((it) => !it.isReadyPreview);
          }
          audioIn.pendingPitchChecks.push({
            tgt: null,
            ch: bestCh,
            onsetAudioT: now,
            checkAt: now + 0.085,
            isReadyPreview: true,
            fromSustain: freeFromSustain,
            windowMode: null,
            retriesLeft: 1,
          });
        } else {
          audioInCbs.setHitBadge(t("badgeDetected", bestCh + 1), "tight");
        }
      }
    }
  }

  // Dual-Track Pitch: process post-onset pitch checks (zero timing latency impact)
  if (audioIn.pendingPitchChecks.length && audioIn.pitchBuf) {
    processPendingPitchChecks(ctx, now);
  }

  // Read-only Live Pitch Tuner Monitor in READY/DONE (never auto-steps Free-Tempo on sustain!)
  if ((app.state === "READY" || app.state === "DONE") && audioIn.pitchAnalysers[bestCh] && audioIn.pitchBuf) {
    const perfNow = performance.now();
    if (perfNow - lastLivePitchMs >= 95) {
      lastLivePitchMs = perfNow;
      if (level >= Math.max(0.03, thr * 0.40)) {
        audioIn.pitchAnalysers[bestCh].getFloatTimeDomainData(audioIn.pitchBuf);
        const sinceOnset = audioIn.lastOnset > 0 ? Math.max(0.06, now - audioIn.lastOnset) : 0.17;
        const postSamples = Math.floor(sinceOnset * ctx.sampleRate);
        const liveDet = detectBassPitchMultiRes(audioIn.pitchBuf, ctx.sampleRate, postSamples, null);
        updateLivePitchReadout(liveDet);
      } else {
        updateLivePitchReadout(null);
      }
    }
  }

  if ((app.inputMode === "AUDIO" || app.inputMode === "BOTH") &&
      (app.state === "COUNTIN" || app.state === "PLAY")) {
    const adjT = now - audioIn.latencyMs / 1000;
    checkAudioSlurTransition(ctx, now, adjT, level, bestCh);
    updateAudioSustain(adjT, level);
    checkAudioRestViolation(adjT, level);
  }

  audioIn.wasAbove = level >= thr * 0.72;
  audioIn.prevLevel = level;
  audioIn.fluxBase = audioIn.fluxBase === 0
    ? fluxScaled
    : (audioIn.fluxBase * 0.80 + fluxScaled * 0.20);
}

/**
 * Pure Slur (Hammer-On / Pull-Off) pitch-transition detector.
 * Evaluates the latest short steady slice of the pitch ring-buffer so a legato pitch flip
 * is detected with minimal latency even when envelope amplitude stays flat or drops.
 */
export function detectSlurPitchTransition(buf, sampleRate, prevMidi, targetMidi, minClarity = 0.72) {
  if (!buf || !buf.length || !Number.isFinite(targetMidi)) return { matched: false, det: null, latencyCompSec: 0 };
  const isVeryLow = targetMidi <= 31; // Low 5-string B0..G1 needs ~96ms for >=3 periods
  const winSec = isVeryLow ? 0.096 : 0.062;
  const sliceSamples = Math.min(buf.length, Math.max(1024, Math.floor(sampleRate * winSec)));
  const det = detectBassPitchMultiRes(buf, sampleRate, sliceSamples, isVeryLow ? "wide" : "fast");
  if (!det || (det.clarity || 0) < minClarity) return { matched: false, det, latencyCompSec: 0 };

  const targetMatch = comparePitchClass(det.midiFloat, targetMidi);
  if (!targetMatch.ok) return { matched: false, det, latencyCompSec: 0 };

  if (Number.isFinite(prevMidi) && prevMidi !== targetMidi) {
    const samePitchClass = ((Math.round(prevMidi) % 12) + 12) % 12 === ((Math.round(targetMidi) % 12) + 12) % 12;
    if (samePitchClass) {
      // Octave slur: require exact register match within 0.45 semitones of targetMidi
      if (Math.abs(det.midiFloat - targetMidi) > 0.45) return { matched: false, det, latencyCompSec: 0 };
    } else if (comparePitchClass(det.midiFloat, prevMidi).ok) {
      return { matched: false, det, latencyCompSec: 0 };
    }
  }
  // Compensate ~40% of YIN analysis slice group delay so recorded slur timing matches physical finger landing
  return { matched: true, det, latencyCompSec: winSec * 0.40 };
}

function checkAudioSlurTransition(ctx, now, adjT, level, ch) {
  if (!app.pitchMode || !app.phrase || !app.phrase.targets) return;
  if (!audioIn.pitchAnalysers[ch] || !audioIn.pitchBuf) return;
  if (now - lastSlurCheckAudioT < 0.014) return;
  const minRingLevel = Math.max(audioIn.threshold * 0.22, 0.004);
  if (level < minRingLevel) return;

  const elapsed = adjT - app.startAudioT;
  const win = hitWindowSec();
  const targets = app.phrase.targets;

  let activeSlur = null;
  let prevTgt = null;
  for (let i = 1; i < targets.length; i++) {
    const tgt = targets[i];
    if (!tgt.slurIn || tgt.hit || tgt.missed || !tgt.pitch || tgt.art === "ghost") continue;
    const prev = targets[i - 1];
    if (!prev || !prev.hit) continue;
    if (elapsed >= tgt.timeSec - win && elapsed <= tgt.timeSec + win) {
      activeSlur = tgt;
      prevTgt = prev;
      break;
    }
  }
  if (!activeSlur) return;

  // Give at least ~35ms after the origin note's hit so we don't read the origin note's initial transient
  if (elapsed < (prevTgt.hitTimeSec || 0) + 0.035) return;

  lastSlurCheckAudioT = now;
  audioIn.pitchAnalysers[ch].getFloatTimeDomainData(audioIn.pitchBuf);
  const prevMidi = (prevTgt.pitch && Number.isFinite(prevTgt.pitch.midi)) ? prevTgt.pitch.midi : null;
  const res = detectSlurPitchTransition(audioIn.pitchBuf, ctx.sampleRate, prevMidi, activeSlur.pitch.midi);
  if (!res.matched) {
    activeSlur._slurConfirmFrames = 0;
    return;
  }

  activeSlur._slurConfirmFrames = (activeSlur._slurConfirmFrames || 0) + 1;
  // Trigger immediately on high-clarity clean flip (>=0.86), or after 2 consecutive frames to ignore fret buzz
  if (activeSlur._slurConfirmFrames >= 2 || (res.det && res.det.clarity >= 0.86)) {
    activeSlur._slurConfirmFrames = 0;
    audioIn.lastOnset = now;
    audioIn.lastOnsetLevel = level;
    audioIn.lastTriggerMs = performance.now();
    const transitionAudioT = Math.max(app.startAudioT + (prevTgt.hitTimeSec || 0) + 0.02, adjT - res.latencyCompSec);
    audioInCbs.handleHit(transitionAudioT, "AUDIO", "SLUR", null, Math.round(res.det.midiFloat));
  }
}

export function schedulePitchCheck(tgt, onsetAudioT) {
  if (!app.pitchMode || !tgt || !tgt.pitch || tgt.art === "ghost") return;
  if (!audioIn.active || !audioIn.pitchAnalysers.length) return;
  const ch = Math.min(audioIn.pitchAnalysers.length - 1, Math.max(0, audioIn.hotChannel || 0));
  // Check ~82ms after onset with fast 85ms post-onset slice; retry at +45ms unlocks full 170ms wide B0 fallback
  const delaySec = Math.min(0.082, Math.max(0.048, (tgt.durSec || 0.25) * 0.55));
  audioIn.pendingPitchChecks.push({
    tgt,
    ch,
    onsetAudioT,
    checkAt: onsetAudioT + delaySec,
    isReadyPreview: false,
    windowMode: null,
    retriesLeft: (tgt.durSec || 0.25) >= 0.14 ? 1 : 0,
  });
}

function processPendingPitchChecks(ctx, now) {
  const remaining = [];
  for (const item of audioIn.pendingPitchChecks) {
    if (now < item.checkAt) {
      remaining.push(item);
      continue;
    }
    const pan = audioIn.pitchAnalysers[item.ch];
    if (!pan) continue;
    pan.getFloatTimeDomainData(audioIn.pitchBuf);
    // Slice strictly post-onset samples (skipping initial 8ms pick transient when possible; NEVER zero-pad!)
    const sinceOnset = Number.isFinite(item.onsetAudioT) ? Math.max(0.045, now - item.onsetAudioT) : 0.17;
    const postAttackSec = sinceOnset > 0.058 ? (sinceOnset - 0.008) : sinceOnset;
    const postOnsetSamples = Math.floor(postAttackSec * ctx.sampleRate);
    const det = detectBassPitchMultiRes(audioIn.pitchBuf, ctx.sampleRate, postOnsetSamples, item.windowMode);

    // Retry once if detection failed OR very low bass (<46Hz, e.g. 5-string B0..F1) hasn't yet accumulated 120ms for wide fallback
    const needsWideRetry = Boolean(
      det && det.freq < 46 && det.clarity < 0.86 && det.windowMode === "fast" && postAttackSec < 0.125
    );
    if ((!det || needsWideRetry) && (item.retriesLeft || 0) > 0) {
      remaining.push({
        ...item,
        checkAt: now + (item.isReadyPreview ? 0.060 : 0.048),
        windowMode: "wide",
        retriesLeft: item.retriesLeft - 1,
      });
      continue;
    }

    if (item.isReadyPreview) {
      if (det) {
        updateLivePitchReadout(det);
        if (app.pitchMode && app.pitchFreeMode) {
          // If this fired while the previous note was still sustaining continuously AND the pitch class is unchanged,
          // only pass it through if the current target note actually expects that same pitch class (prevents sustain false-wrongs!)
          const curTgts = (app.phrase && app.phrase.targets) || [];
          const curTgt = curTgts[app.pitchFreeIdx || 0];
          const targetPc = (curTgt && curTgt.pitch) ? (((curTgt.pitch.midi % 12) + 12) % 12) : null;
          if (item.fromSustain && lastFreePc !== null && det.pc === lastFreePc && targetPc !== det.pc) {
            continue;
          }
          lastFreePc = det.pc;
          freeMutedSinceStep = false;
          audioInCbs.handlePitchFreeStep(det.midiFloat, "AUD");
        } else {
          audioInCbs.setHitBadge(`[AUD] Ch${item.ch + 1} · ${det.fullName || det.noteName} (${Math.round(det.freq)}Hz)`, "tight");
        }
      } else {
        audioInCbs.setHitBadge(t("badgeDetected", item.ch + 1), "tight");
      }
      continue;
    }

    const tgt = item.tgt;
    if (!tgt || !tgt.pitch || !tgt.hit) continue;
    if (det) {
      updateLivePitchReadout(det);
      const cmp = comparePitchClass(det.midiFloat, tgt.pitch.midi, 45);
      tgt.pitchOk = cmp.ok;
      tgt.detectedPitch = cmp.detectedName;
      tgt.pitchCents = cmp.cents;
      if (!app.blindGrade) {
        if (!cmp.ok) {
          audioInCbs.setHitBadge(`[AUD] ${tgt.pitch.name} ≠ ${cmp.detectedName}`, "err");
        }
        app.dirtyScore = true;
      }
    }
  }
  audioIn.pendingPitchChecks = remaining;
}

export function markRestsInRange(startSec, endSec, kind) {
  let changed = false;
  for (const rst of (app.phrase.rests || [])) {
    if (endSec > rst.timeSec + 0.01 && startSec < rst.endSec - 0.01) {
      if (!rst.error || (kind === "HIT" && rst.errorKind !== "HIT")) {
        rst.error = true;
        rst.passed = false;
        rst.errorKind = kind;
        changed = true;
      }
    }
  }
  if (changed) app.dirtyScore = true;
  return changed;
}

export function checkAudioRestViolation(hitAudioT, level) {
  if (app.state !== "PLAY") return;
  const elapsed = hitAudioT - app.startAudioT;
  const rests = app.phrase.rests || [];
  const restNoiseThr = Math.max(audioIn.threshold * 0.70, 0.02);
  for (const rst of rests) {
    if (rst.error) continue;
    // Never double-penalize a rest when sound at the tail belongs to an already-matched Early next note
    if (isRestOwnedByEarlyNextNote(rst, elapsed)) {
      rst.ringFrames = 0;
      continue;
    }
    // Forward-only check inside the rest [timeSec + pitch-aware mute grace, endSec]
    const restDur = rst.endSec - rst.timeSec;
    if (restDur < 0.14) continue;
    const graceSec = rst.isActiveMuteRest
      ? getRestMuteGraceSec(restDur, rst.prevTgt, audioIn.lastDetectedMidi)
      : Math.min(0.06, restDur * 0.20); // Tighter false-start guard on leading / consecutive rests
    const graceStart = rst.timeSec + graceSec;
    if (elapsed >= graceStart && elapsed <= rst.endSec) {
      if (level >= restNoiseThr) {
        rst.ringFrames += 1;
        if (rst.ringFrames >= 5) {
          rst.error = true;
          rst.passed = false;
          rst.errorKind = "RING";
          rst.ringErrorAtSec = elapsed;
          if (!app.blindGrade) {
            audioInCbs.setHitBadge("[AUD] REST ERR !", "err");
            app.dirtyScore = true;
          }
        }
      } else {
        rst.ringFrames = 0;
      }
    }
  }
}

export function closeSustainTarget(tgt, endSec, stillRingingAtEnd, isLegatoSlur = false) {
  if (!tgt || tgt.sustainDone) return;
  const heldSec = Math.max(0, endSec - tgt.hitTimeSec);
  const expectedSec = tgt.durSec;
  const ratio = expectedSec > 0 ? heldSec / expectedSec : 1;
  tgt.sustainEndSec = endSec;
  tgt.sustainRatio = ratio;

  if (isLegatoSlur && tgt.slurOut && tgt.art !== "ghost" && tgt.art !== "staccato") {
    // Legato slur smoothly hands the vibrating string directly to the next note (no false SHORT penalty)
    tgt.sustainStatus = "OK";
    tgt.sustainDone = true;
    if (app.activeSustainTgt === tgt) app.activeSustainTgt = null;
    if (!app.blindGrade) app.dirtyScore = true;
    return;
  }

  const restDurSec = Math.max(0, tgt.restEndSec - tgt.endSec);
  const muteGraceSec = getRestMuteGraceSec(restDurSec, tgt, audioIn.lastDetectedMidi);
  const checkHold = expectedSec >= 0.30;
  const checkBleed = tgt.hasRestAfter && restDurSec >= 0.18;

  if (tgt.art === "ghost") {
    // Percussive bass dead-note: must die out rapidly instead of ringing like an open/fretted note
    const maxGhostSec = Math.min(0.17, Math.max(0.115, expectedSec * 0.65));
    tgt.ghostHeldMs = Math.round(heldSec * 1000);
    if (!stillRingingAtEnd && heldSec <= maxGhostSec) {
      tgt.sustainStatus = "OK";
    } else {
      tgt.sustainStatus = "LONG";
    }
  } else if (tgt.art === "staccato") {
    // Musical staccato: sustain ~half written duration (target 50%: OK 25%..58%, SHORT <25% on long notes, LONG >58%)
    const stacBleed = checkBleed && (tgt.bleedMs > muteGraceSec * 1000 || (stillRingingAtEnd && (endSec - tgt.endSec) > muteGraceSec));
    if (stacBleed || stillRingingAtEnd || (ratio > 0.58 && heldSec > 0.14)) {
      tgt.sustainStatus = "LONG";
      if (stacBleed) {
        tgt.bleedMs = Math.max(tgt.bleedMs, (endSec - tgt.endSec) * 1000);
        markRestsInRange(tgt.endSec, Math.max(endSec, tgt.endSec + tgt.bleedMs / 1000), "RING");
      }
    } else if (expectedSec >= 0.50 && ratio < 0.25) {
      tgt.sustainStatus = "SHORT";
    } else {
      tgt.sustainStatus = "OK";
    }
  } else if (checkBleed && (tgt.bleedMs > muteGraceSec * 1000 || (stillRingingAtEnd && (endSec - tgt.endSec) > muteGraceSec))) {
    tgt.sustainStatus = "LONG";
    tgt.bleedMs = Math.max(tgt.bleedMs, (endSec - tgt.endSec) * 1000);
    markRestsInRange(tgt.endSec, Math.max(endSec, tgt.endSec + tgt.bleedMs / 1000), "RING");
  } else if (checkHold && ratio < 0.62) {
    tgt.sustainStatus = "SHORT";
  } else if (checkHold || checkBleed) {
    tgt.sustainStatus = "OK";
  }

  tgt.sustainDone = true;
  if (tgt._logEv) {
    tgt._logEv.rel = Number(endSec.toFixed(4));
    tgt._logEv.stillHeld = Boolean(stillRingingAtEnd);
    if (tgt.sustainStatus) tgt._logEv.susStatus = tgt.sustainStatus;
    if (Number.isFinite(tgt.sustainRatio)) tgt._logEv.susRatio = Number(tgt.sustainRatio.toFixed(3));
    if (Number.isFinite(tgt.bleedMs) && tgt.bleedMs > 0) tgt._logEv.bleedMs = Math.round(tgt.bleedMs);
  }
  if (app.activeSustainTgt === tgt) app.activeSustainTgt = null;
  if (!app.blindGrade) app.dirtyScore = true;
}

export function updateAudioSustain(hitAudioT, level) {
  const tgt = app.activeSustainTgt;
  if (!tgt || tgt.sustainDone) return;
  const elapsed = hitAudioT - app.startAudioT;
  if (elapsed < tgt.hitTimeSec + 0.025) return;

  // Capture attack peak during first 45ms so ghost-note percussive decay can be judged relative to peak
  if (elapsed <= tgt.hitTimeSec + 0.045) {
    tgt.peakLevel = Math.max(tgt.peakLevel || 0, level);
  }

  const restDurSec = Math.max(0, tgt.restEndSec - tgt.endSec);
  const monitorEndSec = tgt.art === "ghost"
    ? Math.min(tgt.endSec + 0.06, tgt.hitTimeSec + 0.24)
    : (tgt.hasRestAfter
      ? Math.min(tgt.restEndSec - 0.02, tgt.endSec + Math.min(0.32, Math.max(0.18, restDurSec * 0.8)))
      : tgt.endSec + 0.04);

  const floor = tgt.art === "ghost"
    ? Math.max((tgt.peakLevel || 0) * 0.34, tgt.sustainFloor * 1.15)
    : tgt.sustainFloor;
  const neededQuiet = tgt.art === "ghost" ? 5 : (tgt.art === "staccato" ? 6 : 7);
  const minCheckSec = tgt.art === "ghost" ? 0.045 : 0.06;

  if (level >= floor) {
    tgt.quietFrames = 0;
    tgt.lastAudibleSec = elapsed;
    if (tgt.hasRestAfter && elapsed > tgt.endSec && level >= tgt.sustainFloor * 1.15) {
      tgt.bleedMs = Math.max(tgt.bleedMs, (elapsed - tgt.endSec) * 1000);
    }
    if (elapsed >= monitorEndSec) {
      closeSustainTarget(tgt, elapsed, true);
    }
  } else {
    tgt.quietFrames += 1;
    if (tgt.quietFrames >= neededQuiet && elapsed >= tgt.hitTimeSec + minCheckSec) {
      const endT = tgt.lastAudibleSec ?? Math.max(tgt.hitTimeSec, elapsed - neededQuiet * 0.006);
      closeSustainTarget(tgt, endT, false);
    } else if (elapsed >= monitorEndSec) {
      const endT = tgt.lastAudibleSec ?? elapsed;
      closeSustainTarget(tgt, endT, false);
    }
  }
}

