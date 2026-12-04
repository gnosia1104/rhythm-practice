// Local Debug WAV/WebM Audio Injection Harness & A/B Grading Benchmark (Sandboxed — Never Submits)
import { app, audioIn, getTimeSig } from "./state.js";
import { GRADING_ENGINE_VERSION } from "./scoring.js";
import { ensureAudioCtx, ensureAudioCtxReady } from "./audio-out.js";
import { startDebugAudioBuffer, stopDebugAudioBuffer } from "./audio-in.js?v=20261204h";

const BASELINE_STORAGE_KEY = "rhythm_debug_ab_baseline_v1";

let cbs = {
  prepareAudioModeForDebug: () => {},
  startRunForDebug: async () => null,
  stopRun: () => {},
  syncLatency: () => {},
  setHitBadge: () => {},
};

const dbgState = {
  buffer: null,
  label: "",
  lastSnapshot: null,
  baseline: null,
  mounted: false,
};

try {
  const raw = localStorage.getItem(BASELINE_STORAGE_KEY);
  if (raw) dbgState.baseline = JSON.parse(raw);
} catch (_) {}

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function addPluckedBassNote(data, sr, startSec, durSec, freq, amp = 0.34, { ghost = false, bleedSec = 0 } = {}) {
  const totalDur = ghost ? Math.min(0.075, Math.max(0.045, durSec)) : Math.max(0.08, durSec + bleedSec);
  const startIdx = Math.max(0, Math.floor(startSec * sr));
  const endIdx = Math.min(data.length, Math.floor((startSec + totalDur) * sr));
  if (endIdx <= startIdx) return;

  let seed = (startIdx * 1664525 + 1013904223) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let i = startIdx; i < endIdx; i++) {
    const t = (i - startIdx) / sr;
    let s = 0;
    if (ghost) {
      const env = Math.min(1, t / 0.003) * Math.exp(-t / 0.016);
      const thump = Math.sin(2 * Math.PI * (95 * Math.exp(-t * 14)) * t) * 0.55;
      const clack = rand() * Math.exp(-t / 0.008) * 0.45;
      s = (thump + clack) * env * amp;
    } else {
      const atk = Math.min(1, t / 0.005);
      const decay = Math.exp(-t / Math.max(0.45, durSec * 1.4));
      let rel = 1;
      if (t > durSec) {
        const over = t - durSec;
        rel = bleedSec > 0 ? Math.exp(-over / Math.max(0.06, bleedSec * 0.65)) : Math.max(0, 1 - over / 0.015);
      } else if (t > durSec - 0.014 && bleedSec <= 0) {
        rel = Math.max(0, (durSec - t) / 0.014);
      }
      const w = 2 * Math.PI * freq * t;
      // Rich realistic electric bass DI spectrum (fundamental + 2nd/3rd/4th harmonics + brief pick click)
      const body =
        Math.sin(w) * 0.62 +
        Math.sin(2 * w) * 0.28 * Math.exp(-t * 1.8) +
        Math.sin(3 * w) * 0.14 * Math.exp(-t * 3.2) +
        Math.sin(4 * w) * 0.07 * Math.exp(-t * 5.0);
      const pick = rand() * Math.exp(-t / 0.005) * 0.18;
      s = (body + pick) * atk * decay * rel * amp;
    }
    data[i] = Math.max(-0.98, Math.min(0.98, data[i] + s));
  }
}

/**
 * Synthesize a phase-continuous legato bass chain (hammer-on / pull-off) with ZERO pick re-attack
 * at slurred boundaries — lets us benchmark real pitch-transition detection end-to-end.
 */
function addLegatoBassChain(data, sr, notes, amp = 0.34) {
  if (!notes.length) return;
  const firstStart = notes[0].startSec;
  const last = notes[notes.length - 1];
  const endSec = last.startSec + last.playDur + (last.bleedSec || 0);
  const startIdx = Math.max(0, Math.floor(firstStart * sr));
  const endIdx = Math.min(data.length, Math.floor(endSec * sr));
  if (endIdx <= startIdx) return;

  let seed = (startIdx * 1664525 + 1013904223) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  let phase = 0;
  let nIdx = 0;
  const totalDur = Math.max(0.12, (last.startSec + last.playDur) - firstStart);
  for (let i = startIdx; i < endIdx; i++) {
    const absT = i / sr;
    const t = absT - firstStart;
    while (nIdx + 1 < notes.length && absT >= notes[nIdx + 1].startSec) nIdx++;
    const cur = notes[nIdx];
    let freq = cur.freq;
    if (nIdx > 0) {
      const dt = absT - cur.startSec;
      if (dt < 0.010) {
        const u = dt / 0.010;
        freq = notes[nIdx - 1].freq * Math.pow(cur.freq / notes[nIdx - 1].freq, u);
      }
    }
    phase += (2 * Math.PI * freq) / sr;
    const atk = Math.min(1, t / 0.005);
    const decay = Math.exp(-t / Math.max(0.65, totalDur * 1.4));
    let rel = 1;
    const mainEnd = last.startSec + last.playDur;
    if (absT > mainEnd) {
      const over = absT - mainEnd;
      rel = last.bleedSec > 0 ? Math.exp(-over / Math.max(0.06, last.bleedSec * 0.65)) : Math.max(0, 1 - over / 0.015);
    } else if (absT > mainEnd - 0.014 && !(last.bleedSec > 0)) {
      rel = Math.max(0, (mainEnd - absT) / 0.014);
    }
    const body =
      Math.sin(phase) * 0.65 +
      Math.sin(2 * phase) * 0.26 * Math.exp(-t * 1.4) +
      Math.sin(3 * phase) * 0.12 * Math.exp(-t * 2.4);
    const pick = t < 0.025 ? (rand() * Math.exp(-t / 0.005) * 0.16) : 0;
    const s = (body + pick) * atk * decay * rel * amp;
    data[i] = Math.max(-0.98, Math.min(0.98, data[i] + s));
  }
}

export function generateSyntheticPresetBuffer(presetId) {
  const ctx = ensureAudioCtx();
  const sr = ctx.sampleRate || 48000;
  const ts = getTimeSig(app.phrase ? app.phrase.timeSig : app.timeSig);
  const clickSec = ts.clickSec(app.bpm);
  const tickSec = clickSec / ts.clickTicks;
  const countInSec = ts.countInClicks * clickSec;
  const barsLen = (app.phrase && app.phrase.bars) ? app.phrase.bars.length : app.numBars;
  const chartDurSec = barsLen * ts.barTicks * tickSec;

  if (presetId === "lowB0") {
    const notes = [23, 24, 25, 26, 27, 28, 29]; // B0(30.87Hz) .. F1(43.65Hz)
    const step = 1.15;
    const totalSec = notes.length * step + 0.5;
    const buf = ctx.createBuffer(1, Math.ceil(totalSec * sr), sr);
    const data = buf.getChannelData(0);
    notes.forEach((midi, idx) => {
      addPluckedBassNote(data, sr, 0.15 + idx * step, 0.85, midiToHz(midi), 0.36);
    });
    return { buffer: buf, label: "Synth: 5-String Low B0..F1 Chromatic", startsAfterCountIn: false };
  }

  const totalSec = Math.max(1.5, chartDurSec + 0.6);
  const buf = ctx.createBuffer(1, Math.ceil(totalSec * sr), sr);
  const data = buf.getChannelData(0);

  if (presetId === "afk") {
    // Low -66dB room/DI noise floor, zero notes
    let seed = 424242;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = ((seed / 0xffffffff) * 2 - 1) * 0.0005;
    }
    return { buffer: buf, label: `Synth: AFK Silence (${app.bpm}BPM)`, startsAfterCountIn: true };
  }

  const tgts = (app.phrase && app.phrase.targets) || [];
  let prevStart = -999;
  for (let i = 0; i < tgts.length; i++) {
    const tg = tgts[i];
    const relStart = Math.max(0, (tg.timeSec || (countInSec + tg.globalSlot * tickSec)) - countInSec);
    const baseDur = tg.durSec || (tg.durSlots * tickSec);
    const playDur = tg.art === "staccato" ? Math.max(0.06, baseDur * 0.42) : Math.max(0.08, baseDur * 0.90);
    const freq = (tg.pitch && Number.isFinite(tg.pitch.freq)) ? tg.pitch.freq : 73.42; // D2 default
    let amp = 0.34;
    if (presetId === "weak8th" && (relStart - prevStart) <= 0.38 && (i % 2 === 1)) {
      amp = 0.13; // ~38% weak 2nd 8th-note attack
    }
    const bleedSec = (presetId === "bleed" && tg.hasRestAfter) ? 0.22 : 0;
    if (tg.slurOut && tg.art !== "ghost" && i + 1 < tgts.length && tgts[i + 1].slurIn && tgts[i + 1].art !== "ghost") {
      const chain = [{ startSec: relStart, playDur, freq, bleedSec: 0 }];
      while (i + 1 < tgts.length && tgts[i].slurOut && tgts[i + 1].slurIn && tgts[i + 1].art !== "ghost") {
        i += 1;
        const nt = tgts[i];
        const ntStart = Math.max(0, (nt.timeSec || (countInSec + nt.globalSlot * tickSec)) - countInSec);
        const ntBaseDur = nt.durSec || (nt.durSlots * tickSec);
        const ntPlayDur = nt.art === "staccato" ? Math.max(0.06, ntBaseDur * 0.42) : Math.max(0.08, ntBaseDur * 0.92);
        const ntFreq = (nt.pitch && Number.isFinite(nt.pitch.freq)) ? nt.pitch.freq : 73.42;
        const ntBleed = (presetId === "bleed" && nt.hasRestAfter) ? 0.22 : 0;
        chain.push({ startSec: ntStart, playDur: ntPlayDur, freq: ntFreq, bleedSec: ntBleed });
      }
      addLegatoBassChain(data, sr, chain, amp);
    } else {
      addPluckedBassNote(data, sr, relStart, playDur, freq, amp, {
        ghost: tg.art === "ghost",
        bleedSec,
      });
    }
    prevStart = relStart;
  }

  const tagMap = {
    chart: "Current Chart Ideal Bass",
    weak8th: "Weak 2nd 8th-Note Attack",
    bleed: "Rest Bleed (+220ms)",
  };
  return {
    buffer: buf,
    label: `Synth: ${tagMap[presetId] || presetId} (${app.bpm}BPM)`,
    startsAfterCountIn: true,
  };
}

export function buildDebugRunSnapshot() {
  const r = app.lastResult;
  if (!r || !app.phrase) return null;
  const tgts = app.phrase.targets || [];
  const rests = app.phrase.rests || [];
  return {
    engineVer: r.engineVer || GRADING_ENGINE_VERSION,
    capturedAt: new Date().toISOString(),
    source: dbgState.label || audioIn.deviceLabel || "AUDIO",
    bpm: app.bpm,
    level: app.level,
    timeSig: app.timeSig,
    pitchMode: app.pitchMode,
    seedCode: r.snap ? r.snap.seedCode : "",
    score: r.score,
    maxScore: r.maxScore,
    hits: r.hits,
    total: r.total,
    accPct: r.total ? Number(((r.hits / r.total) * 100).toFixed(1)) : 0,
    tight: r.tight,
    meanMs: Number((r.mean || 0).toFixed(2)),
    sdMs: Number((r.sd || 0).toFixed(2)),
    extra: r.extra || 0,
    sustain: r.sustainStats ? { ...r.sustainStats } : null,
    pitch: r.pitchStats ? { ...r.pitchStats } : null,
    restErrs: rests.filter((x) => x.error).length,
    restPassed: rests.filter((x) => x.passed).length,
    notes: tgts.map((tg, idx) => ({
      i: idx,
      bar: tg.bar,
      beat: tg.beat,
      slot: tg.slotInBeat,
      art: tg.art || null,
      hit: Boolean(tg.hit),
      missed: Boolean(tg.missed),
      errMs: tg.errMs !== null ? Number(tg.errMs.toFixed(1)) : null,
      sus: tg.sustainStatus || null,
      bleedMs: tg.bleedMs ? Math.round(tg.bleedMs) : 0,
      tgtPitch: tg.pitch ? tg.pitch.name : null,
      detPitch: tg.detectedPitch || null,
      pitchOk: tg.pitchOk,
    })),
  };
}

function fmtDelta(a, b, unit = "", digits = 0) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return "—";
  const d = b - a;
  const sign = d > 0 ? "+" : "";
  return `${sign}${d.toFixed(digits)}${unit}`;
}

function renderDebugStatus() {
  const infoEl = document.getElementById("dbgFileInfo");
  if (infoEl) {
    if (dbgState.buffer) {
      const b = dbgState.buffer;
      infoEl.textContent = `${dbgState.label} · ${(b.sampleRate / 1000).toFixed(1).replace(/\.0$/, "")}kHz · ${b.numberOfChannels}ch · ${b.duration.toFixed(2)}s`;
    } else {
      infoEl.textContent = "로드된 오디오 없음 (WAV/WebM 파일 선택 또는 합성 프리셋 생성)";
    }
  }
  const snapEl = document.getElementById("dbgSnapSummary");
  if (snapEl) {
    const s = dbgState.lastSnapshot;
    if (!s) {
      snapEl.textContent = `Engine v${GRADING_ENGINE_VERSION} · 주입 런 완료 시 A/B 비교 스냅샷이 여기에 표시됩니다.`;
    } else {
      const pitchTxt = s.pitch ? ` · Pitch ${s.pitch.hits}/${s.pitch.total}` : "";
      const susTxt = (s.sustain && s.sustain.total) ? ` · Sus ${s.sustain.ok}/${s.sustain.total}` : "";
      let line = `[v${s.engineVer}] ${s.score}/${s.maxScore} · Hits ${s.hits}/${s.total} (${s.accPct}%) · ${s.meanMs >= 0 ? "+" : ""}${s.meanMs}ms (SD ${s.sdMs}ms)${pitchTxt}${susTxt} · RestErr ${s.restErrs} · Ext ${s.extra}`;
      if (dbgState.baseline) {
        const a = dbgState.baseline;
        line += `\nA(v${a.engineVer}) → B(v${s.engineVer}): ΔScore ${fmtDelta(a.score, s.score)} · ΔHits ${fmtDelta(a.hits, s.hits)} · ΔMean ${fmtDelta(a.meanMs, s.meanMs, "ms", 1)} · ΔSD ${fmtDelta(a.sdMs, s.sdMs, "ms", 1)} · ΔRestErr ${fmtDelta(a.restErrs, s.restErrs)} · ΔExt ${fmtDelta(a.extra, s.extra)}`;
      }
      snapEl.textContent = line;
    }
  }
}

export function onDebugRunFinalized() {
  if (!dbgState.mounted) return;
  const snap = buildDebugRunSnapshot();
  if (!snap) return;
  dbgState.lastSnapshot = snap;
  renderDebugStatus();
}

async function runInjectedBuffer({ afterCountIn = true, offsetMs = 0, monitor = true, zeroLatency = true } = {}) {
  if (!dbgState.buffer) {
    const gen = generateSyntheticPresetBuffer("chart");
    dbgState.buffer = gen.buffer;
    dbgState.label = gen.label;
  }
  if (zeroLatency) cbs.syncLatency(0, false);
  cbs.prepareAudioModeForDebug();
  await ensureAudioCtxReady();
  const startAudioT = await cbs.startRunForDebug();
  if (!Number.isFinite(startAudioT)) return false;

  const ts = getTimeSig(app.phrase ? app.phrase.timeSig : app.timeSig);
  const countInSec = ts.countInClicks * ts.clickSec(app.bpm);
  const baseWhen = afterCountIn ? (startAudioT + countInSec) : startAudioT;
  const shiftSec = (Number(offsetMs) || 0) / 1000;
  const startAt = shiftSec >= 0 ? (baseWhen + shiftSec) : baseWhen;
  const bufOffset = shiftSec < 0 ? -shiftSec : 0;

  await startDebugAudioBuffer(dbgState.buffer, {
    startAtAudioT: startAt,
    offsetSec: bufOffset,
    monitor,
    label: dbgState.label || "Debug WAV",
  });
  renderDebugStatus();
  return true;
}

async function previewInjectedBuffer({ offsetMs = 0, monitor = true, zeroLatency = true } = {}) {
  if (!dbgState.buffer) {
    const gen = generateSyntheticPresetBuffer("lowB0");
    dbgState.buffer = gen.buffer;
    dbgState.label = gen.label;
  }
  if (zeroLatency) cbs.syncLatency(0, false);
  cbs.prepareAudioModeForDebug();
  await ensureAudioCtxReady();
  const shiftSec = (Number(offsetMs) || 0) / 1000;
  await startDebugAudioBuffer(dbgState.buffer, {
    startAtAudioT: shiftSec > 0 ? (ensureAudioCtx().currentTime + shiftSec) : null,
    offsetSec: shiftSec < 0 ? -shiftSec : 0,
    monitor,
    label: dbgState.label || "Debug WAV",
  });
  renderDebugStatus();
  return true;
}

export function initAudioDebug(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };
  const bar = document.getElementById("audioBar");
  if (!bar || document.getElementById("audioDebugBox")) return;

  const box = document.createElement("div");
  box.id = "audioDebugBox";
  box.className = "audio-debug-box";
  box.innerHTML = `
    <div class="dbg-head">
      <strong>🧪 로컬 디버그 오디오 주입기 (A/B 벤치마크 · 랭킹/기록 격리)</strong>
      <span class="dbg-ver-pill">Engine v${GRADING_ENGINE_VERSION}</span>
    </div>
    <div class="dbg-row">
      <label class="dbg-file-btn">
        📂 WAV/WebM 불러오기
        <input id="dbgAudioFileInput" type="file" accept="audio/*,.wav,.webm,.m4a,.mp3,.ogg" hidden />
      </label>
      <select id="dbgPresetSelect" title="합성 테스트 베이스 클립 선택">
        <option value="chart">합성: 현재 악보 완벽 연주</option>
        <option value="weak8th">합성: 8비트 약한 2번째 어택</option>
        <option value="lowB0">합성: 5현 Low B0~F1 크로매틱</option>
        <option value="bleed">합성: 쉼표 잔향 (+220ms Bleed)</option>
        <option value="afk">합성: 무입력 방치 (AFK)</option>
      </select>
      <button id="btnDbgGenPreset" type="button">⚡ 합성 생성</button>
      <span id="dbgFileInfo" class="dbg-info"></span>
    </div>
    <div class="dbg-row">
      <label class="dbg-chk"><input id="dbgAfterCountIn" type="checkbox" checked /> 카운트인 뒤 시작 (Bar 1)</label>
      <label class="dbg-chk"><input id="dbgMonitorOut" type="checkbox" checked /> 모니터 듣기</label>
      <label class="dbg-chk"><input id="dbgZeroLat" type="checkbox" checked /> 지연보정 0ms</label>
      <label class="dbg-off">오프셋(ms) <input id="dbgOffsetMs" type="number" value="0" step="5" min="-5000" max="5000" /></label>
      <button id="btnDbgRunInject" type="button" class="primary">▶ 주입 런 시작</button>
      <button id="btnDbgPreview" type="button">♪ 프리뷰/자유템포</button>
      <button id="btnDbgStop" type="button">■ 주입 정지</button>
    </div>
    <div class="dbg-row dbg-ab-row">
      <pre id="dbgSnapSummary" class="dbg-snap"></pre>
      <div class="dbg-ab-btns">
        <button id="btnDbgSaveBase" type="button">📌 기준(A) 저장</button>
        <button id="btnDbgClearBase" type="button">기준 초기화</button>
        <button id="btnDbgCopyJson" type="button">📋 JSON 복사</button>
      </div>
    </div>
  `;
  bar.appendChild(box);
  dbgState.mounted = true;

  const getOpts = () => ({
    afterCountIn: Boolean(document.getElementById("dbgAfterCountIn")?.checked),
    monitor: Boolean(document.getElementById("dbgMonitorOut")?.checked),
    zeroLatency: Boolean(document.getElementById("dbgZeroLat")?.checked),
    offsetMs: Number(document.getElementById("dbgOffsetMs")?.value) || 0,
  });

  document.getElementById("dbgAudioFileInput")?.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const ctx = ensureAudioCtx();
      const ab = await file.arrayBuffer();
      dbgState.buffer = await ctx.decodeAudioData(ab);
      dbgState.label = file.name;
      cbs.setHitBadge(`🧪 WAV 로드 완료: ${file.name}`, "tight");
      renderDebugStatus();
    } catch (err) {
      cbs.setHitBadge(`🧪 디코딩 실패: ${err.message || err}`, "err");
    }
  });

  document.getElementById("btnDbgGenPreset")?.addEventListener("click", (e) => {
    e.currentTarget.blur();
    const pid = document.getElementById("dbgPresetSelect")?.value || "chart";
    const gen = generateSyntheticPresetBuffer(pid);
    dbgState.buffer = gen.buffer;
    dbgState.label = gen.label;
    const afterCb = document.getElementById("dbgAfterCountIn");
    if (afterCb) afterCb.checked = Boolean(gen.startsAfterCountIn);
    cbs.setHitBadge(`🧪 ${gen.label}`, "tight");
    renderDebugStatus();
  });

  document.getElementById("btnDbgRunInject")?.addEventListener("click", async (e) => {
    e.currentTarget.blur();
    await runInjectedBuffer(getOpts());
  });

  document.getElementById("btnDbgPreview")?.addEventListener("click", async (e) => {
    e.currentTarget.blur();
    await previewInjectedBuffer(getOpts());
  });

  document.getElementById("btnDbgStop")?.addEventListener("click", (e) => {
    e.currentTarget.blur();
    stopDebugAudioBuffer();
    cbs.stopRun();
  });

  document.getElementById("btnDbgSaveBase")?.addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (!dbgState.lastSnapshot) {
      cbs.setHitBadge("🧪 먼저 주입 런을 1회 완주하세요", "warn");
      return;
    }
    dbgState.baseline = dbgState.lastSnapshot;
    try { localStorage.setItem(BASELINE_STORAGE_KEY, JSON.stringify(dbgState.baseline)); } catch (_) {}
    cbs.setHitBadge(`🧪 기준(A) 저장 완료 (v${dbgState.baseline.engineVer})`, "tight");
    renderDebugStatus();
  });

  document.getElementById("btnDbgClearBase")?.addEventListener("click", (e) => {
    e.currentTarget.blur();
    dbgState.baseline = null;
    try { localStorage.removeItem(BASELINE_STORAGE_KEY); } catch (_) {}
    renderDebugStatus();
  });

  document.getElementById("btnDbgCopyJson")?.addEventListener("click", async (e) => {
    e.currentTarget.blur();
    const payload = { baseline: dbgState.baseline, latest: dbgState.lastSnapshot };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      cbs.setHitBadge("🧪 A/B JSON 복사 완료", "tight");
    } catch (_) {
      console.log("[RhythmAudioDebug]", payload);
      cbs.setHitBadge("🧪 콘솔에 JSON 출력됨", "warn");
    }
  });

  // Expose programmatic hook for automated Playwright / DevTools A/B verification
  window.__rhythmAudioDebug = {
    engineVersion: GRADING_ENGINE_VERSION,
    loadBuffer: (audioBuffer, label = "Injected Buffer") => {
      dbgState.buffer = audioBuffer;
      dbgState.label = label;
      renderDebugStatus();
    },
    generatePreset: (presetId = "chart") => {
      const gen = generateSyntheticPresetBuffer(presetId);
      dbgState.buffer = gen.buffer;
      dbgState.label = gen.label;
      renderDebugStatus();
      return gen;
    },
    runInjected: (opts) => runInjectedBuffer({ ...getOpts(), ...(opts || {}) }),
    previewInjected: (opts) => previewInjectedBuffer({ ...getOpts(), ...(opts || {}) }),
    stop: () => { stopDebugAudioBuffer(); cbs.stopRun(); },
    getLastSnapshot: () => dbgState.lastSnapshot,
    getBaseline: () => dbgState.baseline,
  };

  renderDebugStatus();
}
