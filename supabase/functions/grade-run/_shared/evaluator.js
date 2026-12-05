// AUTO-SYNCED FROM js/evaluator.js — DO NOT EDIT DIRECTLY (run: node scripts/sync-edge-shared.mjs)
// Pure Rhythm Difficulty Evaluator (standalone zero-import leaf module)
// Two core music-cognition metrics:
//   1. LHL-family metrical syncopation (Longuet-Higgins & Lee metrical salience crossing + rest-induced syncopation)
//   2. IOI distribution complexity (inter-onset interval Shannon entropy + rhythmic subdivision fineness)
const METER_SPECS = {
  "4/4":  { beatsPerBar: 4, beatTicks: 12, barTicks: 48, compound: false },
  "3/4":  { beatsPerBar: 3, beatTicks: 12, barTicks: 36, compound: false },
  "2/4":  { beatsPerBar: 2, beatTicks: 12, barTicks: 24, compound: false },
  "5/4":  { beatsPerBar: 5, beatTicks: 12, barTicks: 60, compound: false },
  "6/4":  { beatsPerBar: 6, beatTicks: 12, barTicks: 72, compound: false },
  "7/4":  { beatsPerBar: 7, beatTicks: 12, barTicks: 84, compound: false },
  "6/8":  { beatsPerBar: 2, beatTicks: 18, barTicks: 36, compound: true },
  "9/8":  { beatsPerBar: 3, beatTicks: 18, barTicks: 54, compound: true },
  "12/8": { beatsPerBar: 4, beatTicks: 18, barTicks: 72, compound: true },
};

function resolveMeterSpec(timeSigOrKey) {
  if (timeSigOrKey && typeof timeSigOrKey === "object" && Number.isFinite(timeSigOrKey.barTicks)) {
    return timeSigOrKey;
  }
  return METER_SPECS[timeSigOrKey] || METER_SPECS["4/4"];
}

/**
 * Metrical salience weight W(tick) inside a bar (0 = strongest downbeat, more negative = weaker).
 */
function metricalWeight(tick, ts) {
  if (tick === 0) return 0;
  if (ts.compound) {
    // Compound meters (6/8, 9/8, 12/8): 18 ticks/beat (dotted quarter), 6 ticks/8th, 3 ticks/16th
    if (tick % 18 === 0) return (ts.beatsPerBar === 4 && tick === 36) || ts.beatsPerBar === 2 ? -1 : -1.5;
    if (tick % 6 === 0) return -2;
    if (tick % 3 === 0) return -4;
    return -4.5;
  }
  const beatTicks = ts.beatTicks; // 12
  const bt = Math.floor(tick / beatTicks);
  const slot = tick % beatTicks;
  if (slot === 0) {
    if (ts.beatsPerBar === 4 && bt === 2) return -1;
    if (ts.beatsPerBar === 5 && bt === 3) return -1;
    if (ts.beatsPerBar === 6 && bt === 3) return -1;
    if (ts.beatsPerBar === 7 && bt === 4) return -1;
    return -2;
  }
  if (slot === 6) return -3;           // 8th off-beat ("&")
  if (slot === 4 || slot === 8) return -3.5; // triplet subdivision
  if (slot === 3 || slot === 9) return -4;   // 16th off-beat ("e" / "a")
  return -4.5;
}

/**
 * Extract note attacks (startTick, durTicks, endTick, tuplet) & rest spans inside a single bar.
 */
function extractBarEvents(bar, ts) {
  const attacks = [];
  const rests = [];
  for (let bt = 0; bt < bar.length; bt++) {
    const events = bar[bt] || [];
    for (const ev of events) {
      const start = bt * ts.beatTicks + (ev.slot || 0);
      const dur = ev.dur || ts.beatTicks;
      if (ev.rest) {
        rests.push({ start, dur, end: start + dur });
      } else if (ev.tiedIn && attacks.length) {
        const prev = attacks[attacks.length - 1];
        prev.dur += dur;
        prev.end += dur;
        prev.tied = true;
      } else if (!ev.tiedIn) {
        attacks.push({
          start,
          dur,
          end: start + dur,
          slot: ev.slot || 0,
          tuplet: ev.tuplet || null,
          tied: Boolean(ev.tiedOut),
          art: ev.art || null,
        });
      }
    }
  }
  return { attacks, rests };
}

/**
 * Metric 1: LHL-family metrical syncopation & rest-silence disruption score for one bar.
 * - Counts classic LHL syncopation: a note attacking on a weak tick `s` and sustaining across
 *   a strictly stronger metrical tick `q` (or tied across a beat boundary).
 * - Also counts metrical rest disruption: a rest sitting on a stronger beat/sub-beat than
 *   the neighboring attack (e.g., quarter rest on beat 1/3, 8th rest on downbeat before "&", 16th rest).
 */
function calcBarLhlSyncopation(attacks, rests, ts) {
  const step = 3; // 16th grid resolution (triplets checked directly via attack positions)
  let syncSum = 0;

  for (const a of attacks) {
    const wStart = metricalWeight(a.start, ts);
    // 1a. Classic LHL sustain-crossing: find strongest metrical position strictly inside (a.start, a.end)
    let strongestCrossed = -Infinity;
    for (let q = Math.ceil((a.start + 1) / step) * step; q < a.end && q < ts.barTicks; q += step) {
      const wq = metricalWeight(q, ts);
      if (wq > strongestCrossed) strongestCrossed = wq;
    }
    if (strongestCrossed > wStart) {
      // Classic LHL magnitude (W(q) - W(s) + 1); extra weight when explicitly tied across a beat
      syncSum += (strongestCrossed - wStart + 0.8) * (a.tied ? 1.25 : 1.0);
    } else if (wStart <= -3) {
      // Un-tied off-beat attack ("&", "e", "a", triplet) still carries mild metrical tension
      syncSum += (wStart <= -4 ? 0.45 : (wStart <= -3.5 ? 0.35 : 0.20));
    }
  }

  // 1b. Rest-induced metrical silence (active mute & strong-beat omission)
  const attackSet = new Set(attacks.map((a) => a.start));
  for (const r of rests) {
    const wRest = metricalWeight(r.start, ts);
    // Rest occupying a strong beat or beat-head before a weaker off-beat entry
    const nextIsOffbeat = attackSet.has(r.end) && metricalWeight(r.end, ts) < wRest;
    if (nextIsOffbeat) {
      syncSum += (wRest - metricalWeight(r.end, ts)) * 0.75 + 0.5;
    } else {
      // Plain beat/half rest still requires active silence/counting
      syncSum += (r.dur <= 3 ? 0.95 : (r.dur <= 6 ? 0.75 : 0.55));
    }
  }

  // Normalize by bar beats (4/4 -> 4 beats) so 2/4, 3/4, 4/4, 5/4 are comparable
  return syncSum / Math.max(1, ts.beatsPerBar);
}

/**
 * Metric 2: IOI (Inter-Onset Interval) distribution complexity for one bar.
 * Combines:
 *   - IOI Shannon entropy (rewards varied rhythmic durations; penalizes monotonous streams like pure 16-16-16-16)
 *   - Finest subdivision level present (16th / triplet / 8th / quarter)
 *   - Transitions between different IOIs (consecutive IOI changes inside the bar)
 */
function calcBarIoiComplexity(attacks, rests, ts) {
  if (!attacks.length) return { ioiScore: 0, entropy: 0, subdivFine: 0, changeRatio: 0, iois: [] };

  // Build IOIs between attacks + trailing gap to bar end (captures rests as longer IOIs!)
  const iois = [];
  for (let i = 0; i < attacks.length; i++) {
    const nextStart = (i + 1 < attacks.length) ? attacks[i + 1].start : ts.barTicks;
    const gap = Math.max(1, nextStart - attacks[i].start);
    iois.push(gap);
  }
  // If bar starts with a rest, include leading silence duration as an interval context
  if (attacks[0].start > 0) {
    iois.unshift(attacks[0].start);
  }

  // Shannon entropy of IOI histogram (bits)
  const counts = new Map();
  for (const d of iois) counts.set(d, (counts.get(d) || 0) + 1);
  let entropy = 0;
  for (const c of counts.values()) {
    const p = c / iois.length;
    entropy -= p * Math.log2(p);
  }

  // Consecutive IOI change ratio (0 = completely uniform pulse, 1 = every step shifts duration)
  let changes = 0;
  for (let i = 1; i < iois.length; i++) {
    if (iois[i] !== iois[i - 1]) changes += 1;
  }
  const changeRatio = iois.length > 1 ? (changes / (iois.length - 1)) : 0;

  // Subdivision fineness (0..1 based on finest rhythmic unit in the bar: quarter=0.18, 8th=0.48, triplet=0.68, 16th=1.0)
  let minUnit = ts.beatTicks;
  let hasTriplet = false;
  for (const a of attacks) {
    if (a.tuplet) hasTriplet = true;
    const u = Math.min(a.dur, a.slot > 0 ? gcd(a.slot, ts.beatTicks) : ts.beatTicks);
    if (u < minUnit) minUnit = u;
  }
  for (const r of rests) {
    const u = Math.min(r.dur, (r.start % ts.beatTicks) > 0 ? gcd(r.start % ts.beatTicks, ts.beatTicks) : ts.beatTicks);
    if (u < minUnit) minUnit = u;
  }
  let subdivFine = 0.18;
  if (minUnit <= 3) subdivFine = 1.00;
  else if (hasTriplet || minUnit === 4) subdivFine = 0.72;
  else if (minUnit <= 6) subdivFine = 0.50;

  // Articulation micro-bonus (if staccato/ghost present)
  const artCount = attacks.filter((a) => a.art === "staccato" || a.art === "ghost").length;
  const artBonus = Math.min(0.25, (artCount / Math.max(1, attacks.length)) * 0.35);

  // Combine IOI entropy (norm ~2.0 bits), IOI change ratio, and subdivision fineness
  const normEntropy = Math.min(1.25, entropy / 2.0);
  const ioiScore = (0.37 * normEntropy) + (0.17 * changeRatio) + (0.46 * subdivFine) + artBonus;
  return { ioiScore, entropy, subdivFine, changeRatio, iois };
}

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) { const t = x % y; x = y; y = t; }
  return x || 1;
}

function evalBarInternal(bar, ts) {
  const { attacks, rests } = extractBarEvents(bar || [], ts);
  const lhlSync = calcBarLhlSyncopation(attacks, rests, ts);
  const ioi = calcBarIoiComplexity(attacks, rests, ts);

  // Weighted blend of the 2 core metrics (LHL syncopation + IOI complexity), calibrated to avoid premature 100-clamping
  const raw = (lhlSync * 14.5) + (ioi.ioiScore * 50.0);
  const score = Number(Math.max(0, Math.min(100, raw)).toFixed(2));
  return {
    metrics: {
      score,
      lhlSync: Number(lhlSync.toFixed(3)),
      ioiScore: Number(ioi.ioiScore.toFixed(3)),
      ioiEntropy: Number(ioi.entropy.toFixed(3)),
      subdivFine: Number(ioi.subdivFine.toFixed(3)),
      noteCount: attacks.length,
      restCount: rests.length,
    },
    iois: ioi.iois,
  };
}

/**
 * Pure bar difficulty evaluator.
 * Returns { score (0..100), lhlSync, ioiScore, ioiEntropy, subdivFine, noteCount, restCount }
 */
export function calcBarDifficulty(bar, timeSigOrKey = "4/4") {
  const ts = resolveMeterSpec(timeSigOrKey);
  return evalBarInternal(bar, ts).metrics;
}

/**
 * Pure phrase difficulty evaluator across an array of bars.
 * Captures per-bar mean/peak difficulty, phrase-level IOI entropy, and inter-bar reading novelty.
 */
export function calcPhraseMetrics(bars = [], timeSigOrKey = "4/4") {
  if (!Array.isArray(bars) || !bars.length) {
    return {
      phraseDiff: 0, meanBarDiff: 0, maxBarDiff: 0,
      lhlMean: 0, ioiMean: 0, phraseIoiEntropy: 0, uniqueBarRatio: 0, bars: [],
    };
  }
  const ts = resolveMeterSpec(timeSigOrKey);
  const rawBars = bars.map((b) => evalBarInternal(b, ts));
  const barMetrics = rawBars.map((r) => r.metrics);
  const n = barMetrics.length;
  const meanBarDiff = barMetrics.reduce((s, m) => s + m.score, 0) / n;
  const maxBarDiff = Math.max(...barMetrics.map((m) => m.score));
  const lhlMean = barMetrics.reduce((s, m) => s + m.lhlSync, 0) / n;
  const ioiMean = barMetrics.reduce((s, m) => s + m.ioiScore, 0) / n;

  // Phrase-level IOI Shannon entropy across all bars (captures rhythmic vocabulary breadth across the phrase)
  const allIois = [];
  for (const r of rawBars) {
    if (r.iois.length) allIois.push(...r.iois);
  }
  let phraseIoiEntropy = 0;
  if (allIois.length) {
    const counts = new Map();
    for (const d of allIois) counts.set(d, (counts.get(d) || 0) + 1);
    for (const c of counts.values()) {
      const p = c / allIois.length;
      phraseIoiEntropy -= p * Math.log2(p);
    }
  }

  // Phrase-level sight-reading load: unique bars require fresh reading vs repeated bars
  const sigs = new Set(bars.map((bar) =>
    bar.map((bt) => bt.map((ev) => `${ev.slot}:${ev.dur}:${ev.rest ? "r" : "n"}:${ev.tuplet || ""}:${ev.tiedIn ? "i" : ""}${ev.tiedOut ? "o" : ""}`).join(",")).join("/")
  ));
  const uniqueBarRatio = sigs.size / n;

  // Blend mean bar difficulty + peak bar difficulty + phrase reading novelty + phrase IOI vocabulary entropy
  const phraseDiff = Number((
    (meanBarDiff * 0.68) +
    (maxBarDiff * 0.16) +
    (uniqueBarRatio * 9.0) +
    (Math.min(1.3, phraseIoiEntropy / 2.4) * 7.0)
  ).toFixed(2));
  return {
    phraseDiff,
    meanBarDiff: Number(meanBarDiff.toFixed(2)),
    maxBarDiff: Number(maxBarDiff.toFixed(2)),
    lhlMean: Number(lhlMean.toFixed(3)),
    ioiMean: Number(ioiMean.toFixed(3)),
    phraseIoiEntropy: Number(phraseIoiEntropy.toFixed(3)),
    uniqueBarRatio: Number(uniqueBarRatio.toFixed(3)),
    bars: barMetrics,
  };
}
