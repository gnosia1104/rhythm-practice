// Dual-Track Real-Time Bass Pitch Detector (YIN with Dynamic Rate Decimation, Leading-Silence Trim & Sub-Harmonic Rescue)
// Supports 44.1kHz / 48kHz / 88.2kHz / 96kHz audio interfaces from Low B0 (30.9 Hz) & E1 (41.2 Hz) up to A5 (880 Hz).

import { FLAT_PC_NAMES } from "./pitch-gen.js";

// Preallocated reusable scratch buffers (zero GC pressure in audio loop)
let decBuf = new Float32Array(2048);
let yinDiff = new Float32Array(1024);

export function freqToMidiFloat(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}

/**
 * Detect fundamental frequency of an electric bass / instrument note from a Float32Array.
 * Handles low DI levels (raw RMS down to 0.0012), 48kHz & 96kHz sample rates,
 * leading pre-attack silence, and strong 2nd-harmonic bass pickups (B0 / E1 / A1 / Bb1).
 */
export function detectBassPitch(rawBuf, sampleRate) {
  if (!rawBuf || rawBuf.length < 1024 || !sampleRate) return null;

  // Quick RMS gate (YIN CMNDF is amplitude-invariant, so quiet DI bass signals still detect accurately!)
  let sq = 0;
  let peakAbs = 0;
  for (let i = 0; i < rawBuf.length; i++) {
    const v = rawBuf[i];
    const av = v < 0 ? -v : v;
    if (av > peakAbs) peakAbs = av;
    sq += v * v;
  }
  const rms = Math.sqrt(sq / rawBuf.length);
  if (rms < 0.0012 || peakAbs < 0.0025) return null;

  // Dynamic boxcar decimation targeting ~12kHz effective rate:
  // 44.1kHz -> 4 (~11kHz), 48kHz -> 4 (12kHz), 88.2kHz -> 7 (~12.6kHz), 96kHz -> 8 (12kHz)
  const decim = Math.max(2, Math.min(12, Math.round(sampleRate / 12000)));
  const totalN = Math.floor(rawBuf.length / decim);
  const fs = sampleRate / decim;
  if (totalN < 256) return null;
  if (decBuf.length < totalN) decBuf = new Float32Array(totalN);

  for (let i = 0; i < totalN; i++) {
    let s = 0;
    const base = i * decim;
    for (let k = 0; k < decim; k++) s += rawBuf[base + k];
    decBuf[i] = s / decim;
  }

  // Trim any leading pre-attack silence so YIN never compares silence against steady wave
  // (critical for low bass notes like E1 41Hz / Bb1 58Hz where tau is 17-24ms!)
  let startOff = 0;
  const blk = 32; // ~2.7ms per block at 12kHz
  let maxBlkRms = 0;
  for (let p = 0; p + blk <= totalN; p += blk) {
    let bs = 0;
    for (let k = 0; k < blk; k++) {
      const v = decBuf[p + k];
      bs += v * v;
    }
    const br = Math.sqrt(bs / blk);
    if (br > maxBlkRms) maxBlkRms = br;
  }
  const activeGate = maxBlkRms * 0.25;
  let firstActive = 0;
  for (let p = 0; p + blk <= totalN; p += blk) {
    let bs = 0;
    for (let k = 0; k < blk; k++) {
      const v = decBuf[p + k];
      bs += v * v;
    }
    if (Math.sqrt(bs / blk) >= activeGate) {
      firstActive = p;
      break;
    }
  }
  // Only trim if we keep at least ~60ms (~720 samples at 12kHz) so 2+ cycles of E1/Bb1 still fit
  const minKeep = Math.min(totalN, Math.floor(fs * 0.062));
  if (firstActive > 0 && totalN - firstActive >= minKeep) {
    startOff = firstActive;
  }

  const n = totalN - startOff;
  // Remove DC offset on the active slice
  let mean = 0;
  for (let i = 0; i < n; i++) mean += decBuf[startOff + i];
  mean /= n;
  for (let i = 0; i < n; i++) decBuf[startOff + i] -= mean;

  const minFreq = 28;  // Covers 5-string Low B0 (30.9Hz), D1 (36.7Hz), E1 (41.2Hz), Bb1 (58.3Hz)
  const maxFreq = 920; // Covers Bass E1..G4 AND Treble C4..A5 (880Hz)
  const tauMin = Math.max(2, Math.floor(fs / maxFreq));
  // Adaptive integration window W so even 85ms buffers can evaluate tau up to 36ms (28Hz) cleanly!
  // We need W + tauMax <= n, and W >= max(1 cycle of lowest note, 42% of n).
  const maxAllowedTau = Math.floor(n * 0.54);
  const tauMax = Math.min(maxAllowedTau - 2, Math.ceil(fs / minFreq));
  const winLen = Math.min(Math.floor(n * 0.50), n - tauMax - 1);
  if (tauMax <= tauMin + 2 || winLen < 120) return null;
  if (yinDiff.length <= tauMax + 1) yinDiff = new Float32Array(tauMax + 4);

  // YIN Difference Function + Cumulative Mean Normalized Difference (CMNDF)
  yinDiff[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let j = 0; j < winLen; j++) {
      const d = decBuf[startOff + j] - decBuf[startOff + j + tau];
      sum += d * d;
    }
    runningSum += sum;
    yinDiff[tau] = runningSum > 0 ? (sum * tau) / runningSum : 1;
  }

  // First local minimum below YIN threshold
  const threshold = 0.18;
  let bestTau = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (yinDiff[tau] < threshold) {
      while (tau + 1 <= tauMax && yinDiff[tau + 1] < yinDiff[tau]) tau++;
      bestTau = tau;
      break;
    }
  }

  // Fallback: global minimum if slightly noisier than 0.18 but still tonal (<0.34)
  if (bestTau === -1) {
    let minVal = 0.34;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (yinDiff[tau] < minVal) {
        minVal = yinDiff[tau];
        bestTau = tau;
      }
    }
  }
  if (bestTau === -1) return null;

  // Sub-harmonic Octave Rescue: ONLY drop an octave when the 2*tau dip is genuinely cleaner
  // than bestTau (proving bestTau was a strong 2nd harmonic, NOT a clean fundamental whose 2*T alias also dips!)
  const estFreq = fs / bestTau;
  if (bestTau * 2 <= tauMax && estFreq > 60 && estFreq < 260 && yinDiff[bestTau] > 0.03) {
    const subCenter = bestTau * 2;
    let subTau = subCenter;
    let subMin = yinDiff[subCenter];
    for (let t = Math.max(tauMin, subCenter - 4); t <= Math.min(tauMax, subCenter + 4); t++) {
      if (yinDiff[t] < subMin) {
        subMin = yinDiff[t];
        subTau = t;
      }
    }
    if (subMin < 0.22 && subMin < yinDiff[bestTau] * 0.82) {
      bestTau = subTau;
    }
  }

  // Parabolic interpolation around bestTau for sub-sample precision (~1 cent accuracy)
  let betterTau = bestTau;
  if (bestTau > tauMin && bestTau < tauMax) {
    const s0 = yinDiff[bestTau - 1];
    const s1 = yinDiff[bestTau];
    const s2 = yinDiff[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-6) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) < 1) betterTau = bestTau + shift;
    }
  }

  const freq = fs / betterTau;
  if (!Number.isFinite(freq) || freq < minFreq || freq > maxFreq) return null;

  const midiFloat = freqToMidiFloat(freq);
  const midi = Math.round(midiFloat);
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  const cents = Math.round((midiFloat - midi) * 100);
  const clarity = Math.max(0, 1 - yinDiff[bestTau]);
  return {
    freq,
    midiFloat,
    midi,
    pc,
    oct,
    cents,
    noteName: FLAT_PC_NAMES[pc],
    fullName: `${FLAT_PC_NAMES[pc]}${oct}`,
    clarity,
  };
}

/**
 * Octave-agnostic pitch-class comparison:
 * Playing high B or low B both match a written B! (±45 cents tolerance for vibrato/intonation)
 */
export function comparePitchClass(detectedMidiFloat, targetMidi, tolCents = 45) {
  const diffSemi = ((((detectedMidiFloat - targetMidi) % 12) + 18) % 12) - 6; // [-6, +6)
  const cents = diffSemi * 100;
  const detectedMidi = Math.round(detectedMidiFloat);
  const detectedPc = ((detectedMidi % 12) + 12) % 12;
  const targetPc = ((targetMidi % 12) + 12) % 12;
  return {
    ok: Math.abs(cents) <= tolCents,
    cents,
    detectedPc,
    targetPc,
    detectedName: FLAT_PC_NAMES[detectedPc],
  };
}
