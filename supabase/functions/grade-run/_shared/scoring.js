// AUTO-SYNCED FROM js/scoring.js — DO NOT EDIT DIRECTLY (run: node scripts/sync-edge-shared.mjs)
// Difficulty-Weighted Precision Scoring & Rank Engine
import { app } from "./state.js";
import { calcPhraseMetrics } from "./evaluator.js";

// Bump whenever audio/grading detection rules change so A/B benchmarks & logs stay traceable.
export const GRADING_ENGINE_VERSION = "2.2.0";

/**
 * Pitch-register differentiated bass decay bleed tolerance (seconds).
 * Low 5-string B0/E1 strings carry higher physical mass and damp ~25-45ms slower than upper notes.
 */
export function getRestMuteGraceSec(restDurSec, prevTgt = null, fallbackMidi = null) {
  const safeDur = Math.max(0, Number(restDurSec) || 0);
  const base = Math.min(0.15, Math.max(0.085, safeDur * 0.30));
  const midi = (prevTgt && prevTgt.pitch && Number.isFinite(prevTgt.pitch.midi))
    ? prevTgt.pitch.midi
    : (Number.isFinite(fallbackMidi) ? fallbackMidi : null);
  let bonus = 0.015; // default moderate bass allowance in non-pitch rhythm mode
  if (midi !== null) {
    if (midi <= 31) bonus = 0.045;      // 5-string B0..G1 (31-49Hz)
    else if (midi <= 38) bonus = 0.025; // Ab1..D2 (52-73Hz)
    else if (midi <= 45) bonus = 0.012; // Eb2..A2 (78-110Hz)
    else bonus = 0;                     // upper bass / treble
  }
  const upperCap = Math.min(0.21, Math.max(0.085, safeDur * 0.55));
  return Math.min(upperCap, base + bonus);
}

/**
 * Link each rest to its immediately preceding & following notes:
 * - isActiveMuteRest = true ONLY when a playable note ends right where the rest starts (within 25ms).
 *   Leading rests & consecutive follow-up rests are excluded from accuracy/pass credit (penalty-only on violation).
 * - nextTgt links the note starting right when the rest ends so legal Early hits never trigger double rest penalties.
 */
export function linkRestNeighbors(targets = [], rests = []) {
  for (const rst of rests) {
    let prevTgt = null;
    let nextTgt = null;
    for (const tg of targets) {
      if (Math.abs((tg.endSec || 0) - rst.timeSec) <= 0.025) {
        prevTgt = tg;
      }
      if (!nextTgt && Math.abs((tg.timeSec || 0) - rst.endSec) <= 0.025) {
        nextTgt = tg;
      }
    }
    rst.prevTgt = prevTgt;
    rst.nextTgt = nextTgt;
    rst.isActiveMuteRest = Boolean(prevTgt);
    rst.checked = false;
    rst.ringErrorAtSec = null;
  }
}

/**
 * Returns true if audio/hold activity at `elapsed` inside a rest belongs to an already-matched Early next note.
 */
export function isRestOwnedByEarlyNextNote(rst, elapsed) {
  const nxt = rst && rst.nextTgt;
  return Boolean(nxt && nxt.hit && Number.isFinite(nxt.hitTimeSec) && elapsed >= nxt.hitTimeSec - 0.015);
}

/**
 * Active-mute rest credit: a rest earns `passed = true` ONLY if it immediately follows a note that was actually played
 * (prevents AFK auto-passes, Leading Rest credit inflation, and consecutive rest double-counting).
 */
export function evaluateRestCompletion(rst) {
  if (!rst || rst.error) return false;
  if (!rst.isActiveMuteRest) return false;
  return Boolean(rst.prevTgt && rst.prevTgt.hit);
}

export function formatPlayMods(soundOn, showBeatNums, showCursor, blindGrade, inputMode, gapClick = app.gapClick, fadeBeats = app.fadeBeats) {
  const parts = [inputMode === "AUDIO" ? "AUD" : inputMode];
  if (!soundOn) parts.push("M×");
  else if (gapClick && gapClick !== "OFF") parts.push(`Gap${gapClick}`);
  if (blindGrade) parts.push("Blind");
  if (showBeatNums) parts.push("+B");
  if (showCursor) parts.push("+C");
  if (fadeBeats > 0) parts.push(`Fade${fadeBeats}b`);
  return parts.join(" · ");
}

export function formatPlayModsCompact(h) {
  const inp = h.mode === "AUDIO" ? "AUD" : (h.mode || "KEY");
  const flags = [];
  if (h.soundOn === false) flags.push("M×");
  else if (h.gapClick && h.gapClick !== "OFF") flags.push(`Gap${h.gapClick}`);
  if (h.blindGrade) flags.push("Blind");
  if (h.showBeatNums) flags.push("+B");
  if (h.showCursor) flags.push("+C");
  if (h.fadeBeats > 0) flags.push(`Fade${h.fadeBeats}b`);
  if (h.rushOn) flags.push("Rush");
  return flags.length ? `${inp} · ${flags.join(" · ")}` : inp;
}

// -------------------------------------------------------------------------
// Difficulty-Weighted Precision Scoring Engine (Chart Max + Mod + Groove)
// -------------------------------------------------------------------------
export const METER_SCORE_MULT = {
  "4/4": 1.00, "2/4": 1.05, "3/4": 1.05,
  "6/8": 1.12, "9/8": 1.18, "12/8": 1.15,
  "5/4": 1.22, "6/4": 1.15, "7/4": 1.28,
};

export function getNoteDifficultyWeight(tgt, prevTgt) {
  const slot = tgt.slotInBeat || 0;
  const dur = tgt.durSlots || 12;
  let w = 1.0;
  if (tgt.tuplet === "4t" || dur === 8) {
    w = 1.85;
  } else if (tgt.tuplet === "8t" || dur === 4 || slot === 4 || slot === 8) {
    w = 1.55;
  } else if (slot % 6 !== 0 && slot % 4 !== 0) {
    // 16th-note off-beat ("e" or "a")
    w = 2.00;
  } else if (dur === 3 || dur === 9) {
    // 16th-note on-beat or dotted-8th
    w = 1.65;
  } else if (slot === 6 || tgt.tied || dur === 18) {
    // 8th off-beat / syncopation / cross-beat tie / dotted quarter
    w = 1.45;
  } else if (dur === 6) {
    // Straight on-beat 8th
    w = 1.15;
  } else {
    // Quarter / half / whole on-beat
    w = 1.00;
  }
  if (tgt.art === "staccato") w += 0.25;
  else if (tgt.art === "ghost") w += 0.30;
  if (tgt.slurIn) w += 0.25;
  // Rest-to-note re-entry difficulty bonus
  const hasRestBefore = prevTgt
    ? (tgt.globalSlot > prevTgt.globalSlot + prevTgt.durSlots)
    : (tgt.globalSlot > 0);
  if (hasRestBefore) w += 0.15;
  return w;
}

export function computeChartMaxInfo(phrase = app.phrase, cfg = null) {
  const c = cfg || {
    timeSig: app.timeSig,
    bpm: app.bpm,
    inputMode: app.inputMode,
    soundOn: app.soundOn,
    showBeatNums: app.showBeatNums,
    showCursor: app.showCursor,
    blindGrade: app.blindGrade,
    gapClick: app.gapClick,
    fadeBeats: app.fadeBeats,
  };
  const tgts = (phrase && phrase.targets) ? phrase.targets : [];
  const weights = tgts.map((t, i) => getNoteDifficultyWeight(t, i > 0 ? tgts[i - 1] : null));
  const rawWeightSum = weights.reduce((a, b) => a + b, 0);
  const meterMult = METER_SCORE_MULT[c.timeSig] || 1.0;
  // Logarithmic BPM curve: musical groove focus (no reward for sloppy 180 BPM farming, no penalty for slow 40-60 BPM)
  const bpmMult = 1 + 0.28 * Math.log(Math.max(60, c.bpm || 60) / 60);

  const isKey = (c.inputMode === "KEY");
  const isPad = (c.inputMode === "PAD");
  const isAudio = (c.inputMode === "AUDIO" || c.inputMode === "BOTH");
  const isMidi = (c.inputMode === "MIDI" || Boolean(cfg ? c.midiOn : app.midiOn));
  const hasSustainMode = isKey || isPad || isAudio || isMidi;
  let modMult = 1.0;
  const modTags = [];
  if (c.showBeatNums) { modMult *= 0.94; modTags.push("+B ×0.94"); }
  if (c.showCursor) { modMult *= 0.90; modTags.push("+C ×0.90"); }
  if (c.blindGrade) { modMult *= 1.05; modTags.push("Blind ×1.05"); }
  if (c.soundOn === false) { modMult *= 1.22; modTags.push("M× ×1.22"); }
  else if (c.gapClick === "1+1") { modMult *= 1.08; modTags.push("Gap1+1 ×1.08"); }
  else if (c.gapClick === "2+2") { modMult *= 1.10; modTags.push("Gap2+2 ×1.10"); }
  else if (c.gapClick === "1+3") { modMult *= 1.18; modTags.push("Gap1+3 ×1.18"); }
  if (c.fadeBeats === 1) { modMult *= 1.08; modTags.push("Fade1b ×1.08"); }
  else if (c.fadeBeats === 2) { modMult *= 1.15; modTags.push("Fade2b ×1.15"); }

  const hasPitch = Boolean((cfg ? c.pitchMode : app.pitchMode) && phrase && phrase.pitchMeta);
  const isPitchFree = Boolean(hasPitch && (cfg ? c.pitchFreeMode : app.pitchFreeMode));
  const sustainEligible = tgts.map(t => {
    if (isPitchFree || !hasSustainMode) return false;
    if (t.art === "staccato" || t.art === "ghost") return true;
    if (Number.isFinite(t.durSec) && t.durSec >= 0.30) return true;
    if (t.hasRestAfter && Number.isFinite(t.restEndSec) && (t.restEndSec - t.endSec) >= 0.18) return true;
    return !Number.isFinite(t.durSec) && (t.durSlots || 0) >= 6;
  });
  const pitchEligible = tgts.map(t => Boolean(hasPitch && t.pitch && t.art !== "ghost"));
  const sustainCount = sustainEligible.filter(Boolean).length;
  const pitchCount = pitchEligible.filter(Boolean).length;

  // Calibrated rhythm pool (Engine v2.1.0): anchored to LHL+IOI chart difficulty (purely from phrase.bars)
  // so rests & syncopated ties never cause lower MaxScore than easier straight-note charts.
  const hasBars = Boolean(phrase && Array.isArray(phrase.bars) && phrase.bars.length > 0);
  const evalMetrics = (!isPitchFree && hasBars) ? calcPhraseMetrics(phrase.bars, c.timeSig) : null;
  const evalDiff = evalMetrics ? evalMetrics.phraseDiff : 0;
  let baseMax = 0;
  let noteMax = 0;
  let sustainMax = 0;
  let attackUnitScale = 0;
  let sustainPtsPerNote = 0;

  if (isPitchFree) {
    baseMax = Math.round(pitchCount * 60);
  } else if (rawWeightSum > 0 && hasBars && evalDiff > 0) {
    const numBars = phrase.bars.length;
    const perBarBase = (evalDiff * 12.5) + (evalDiff * evalDiff * 0.045);
    const baseRhythm = perBarBase * numBars * meterMult * bpmMult;
    const sustainModeBoost = hasSustainMode ? 1.22 : 1.0;
    const rhythmPoolMax = Math.round(baseRhythm * modMult * sustainModeBoost);
    baseMax = Math.round(baseRhythm);
    if (hasSustainMode && sustainCount > 0) {
      const sustainShare = Math.min(0.24, 0.06 + 0.18 * (sustainCount / Math.max(1, tgts.length)));
      sustainMax = Math.round(rhythmPoolMax * sustainShare);
      noteMax = Math.max(1, rhythmPoolMax - sustainMax);
      sustainPtsPerNote = sustainMax / sustainCount;
    } else {
      noteMax = rhythmPoolMax;
      sustainMax = 0;
      sustainPtsPerNote = 0;
    }
    attackUnitScale = noteMax / rawWeightSum;
  } else if (rawWeightSum > 0) {
    // Fallback for synthetic phrases without phrase.bars
    attackUnitScale = 100 * meterMult * bpmMult * modMult;
    sustainPtsPerNote = hasSustainMode ? (50 * meterMult * modMult) : 0;
    baseMax = Math.round(rawWeightSum * 100 * meterMult * bpmMult);
    noteMax = Math.round(rawWeightSum * attackUnitScale);
    sustainMax = hasSustainMode ? Math.round(sustainCount * sustainPtsPerNote) : 0;
  }

  const pitchPtsPerNote = hasPitch ? (isPitchFree ? 60 : (60 * meterMult * bpmMult * modMult)) : 0;
  const pitchMax = hasPitch ? Math.round(pitchCount * pitchPtsPerNote) : 0;
  const maxScore = noteMax + sustainMax + pitchMax;
  return {
    weights, rawWeightSum, meterMult, bpmMult, modMult, modTags, isAudio, isMidi, hasSustainMode, hasPitch, isPitchFree,
    attackUnitScale, sustainPtsPerNote, sustainEligible, sustainCount,
    pitchPtsPerNote, pitchEligible, pitchCount,
    evalDiff,
    baseMax, noteMax, sustainMax, pitchMax, maxScore
  };
}

export function computePitchFreeScore(phrase, mistakes = 0) {
  const tgts = (phrase && phrase.targets) ? phrase.targets : [];
  const gradable = tgts.filter((tg) => tg.art !== "ghost" && tg.pitch);
  const pitchCount = gradable.length;
  const ptsPerNote = 60;
  const maxScore = pitchCount * ptsPerNote;
  const firstTryOk = gradable.filter((tg) => tg.pitchOk === true && !tg.hadWrongTry).length;
  const retryOk = gradable.filter((tg) => tg.pitchOk === true && tg.hadWrongTry).length;
  const cleanMistakes = Math.max(0, Math.round(Number(mistakes) || 0));
  const extraMistakes = Math.max(0, cleanMistakes - retryOk);
  const penalty = extraMistakes * 10;
  const rawEarned = firstTryOk * ptsPerNote + retryOk * Math.round(ptsPerNote * 0.5);
  const score = maxScore > 0 ? Math.max(0, Math.min(maxScore, rawEarned - penalty)) : 0;
  const pct = maxScore > 0 ? (score / maxScore) * 100 : 100;
  const firstTryPct = pitchCount > 0 ? (firstTryOk / pitchCount) * 100 : 100;
  return {
    score,
    maxScore,
    pitchEarned: score,
    pitchMax: maxScore,
    firstTryOk,
    retryOk,
    pitchCount,
    mistakes: cleanMistakes,
    penalty,
    pct,
    firstTryPct,
    noteGrades: gradable.map((tg) => (tg.pitchOk === true ? (tg.hadWrongTry ? "ok" : "tight") : "miss")),
  };
}

export function computeSustainQuality(tgt) {
  // Graduated real-instrument sustain & articulation mastery (0..1)
  if (!tgt.sustainStatus) return 1.0;
  const ratio = Number.isFinite(tgt.sustainRatio) ? tgt.sustainRatio : 1.0;
  if (tgt.art === "staccato") {
    if (tgt.sustainStatus === "OK") {
      const dist = Math.abs(ratio - 0.45);
      return dist <= 0.10 ? 1.0 : Math.max(0.85, 1.0 - (dist - 0.10) * 0.9);
    }
    return 0.40;
  }
  if (tgt.art === "ghost") {
    return tgt.sustainStatus === "OK" ? 1.0 : 0.30;
  }
  if (tgt.sustainStatus === "OK") {
    if (ratio >= 0.82) return 1.0;
    return 0.80 + Math.max(0, (ratio - 0.62) / 0.20) * 0.20;
  }
  if (tgt.sustainStatus === "SHORT") {
    return Math.max(0.35, Math.min(0.75, 0.35 + (ratio / 0.62) * 0.40));
  }
  return 0.30;
}

export function getTimingThresholds(bpm = app.bpm) {
  // BPM-adaptive timing windows (blends human absolute floor + musical subdivision spacing):
  // 40..75 BPM: P+<=18ms, TIGHT<=35ms, GOOD<=60ms, OK<=80ms
  // 120 BPM:    P+<=14ms, TIGHT<=28ms, GOOD<=47ms, OK<=63ms
  // 180 BPM:    P+<=12ms, TIGHT<=23ms, GOOD<=39ms, OK<=52ms
  const scale = Math.max(0.64, Math.min(1.0, Math.sqrt(75 / Math.max(60, bpm || 60))));
  const pPlus = Math.max(12, Math.round(18 * scale));
  const tight = Math.max(22, Math.round(35 * scale));
  const good = Math.max(38, Math.round(60 * scale));
  const ok = Math.max(50, Math.round(80 * scale));
  return { pPlus, tight, good, ok, scale };
}

export function computeAttackPrecision(absMs, bpm = app.bpm) {
  const tw = getTimingThresholds(bpm);
  const ae = Math.max(0, Number(absMs) || 0);
  if (ae <= tw.pPlus) return 1.0;
  if (ae <= tw.tight) return 1.0 - ((ae - tw.pPlus) / Math.max(1, tw.tight - tw.pPlus)) * 0.08;
  if (ae <= tw.good) return 0.92 - ((ae - tw.tight) / Math.max(1, tw.good - tw.tight)) * 0.18;
  if (ae <= tw.ok) return 0.74 - ((ae - tw.good) / Math.max(1, tw.ok - tw.good)) * 0.18;
  return Math.max(0.25, 0.56 - ((ae - tw.ok) / Math.max(1, 150 - tw.ok)) * 0.31);
}

export function computeDetailedScore(phrase, hits, total, sd, extraHits, restErrs, keyExtraHits = null, audioExtraHits = null, cfg = null) {
  const info = computeChartMaxInfo(phrase, cfg);
  const bpmRef = (cfg && Number.isFinite(Number(cfg.bpm))) ? Number(cfg.bpm) : app.bpm;
  if (!total || !info.maxScore) {
    return {
      score: 0, maxScore: info.maxScore, noteScore: 0, noteMax: info.noteMax,
      sustainEarned: 0, sustainMax: info.sustainMax,
      pitchEarned: 0, pitchMax: info.pitchMax, pitchHits: 0, pitchCount: info.pitchCount,
      pct: 0, penalty: 0, sdBonus: 0, info,
    };
  }
  let rawAttack = 0;
  let rawSustain = 0;
  let rawPitch = 0;
  let pitchHits = 0;
  for (let i = 0; i < phrase.targets.length; i++) {
    const tgt = phrase.targets[i];
    if (!tgt.hit || tgt.errMs === null) continue;
    let atkRatio = computeAttackPrecision(Math.abs(tgt.errMs), bpmRef);
    if (!info.hasSustainMode) {
      // KEY / PAD: staccato release / ghost key accuracy scales attack note directly
      if (tgt.sustainStatus === "SHORT") atkRatio *= 0.88;
      else if (tgt.sustainStatus === "LONG") atkRatio *= 0.78;
    }
    rawAttack += info.weights[i] * info.attackUnitScale * atkRatio;
    if (info.hasSustainMode && info.sustainEligible[i]) {
      rawSustain += info.sustainPtsPerNote * computeSustainQuality(tgt);
    }
    if (info.hasPitch && info.pitchEligible[i] && tgt.pitchOk === true) {
      rawPitch += info.pitchPtsPerNote;
      pitchHits += 1;
    }
  }
  // Split KEY/PAD extra hits (strict anti-mashing) vs AUDIO extra hits (real-bass string/pickup tolerance)
  const kExt = keyExtraHits !== null ? keyExtraHits : (info.isAudio ? 0 : extraHits);
  const aExt = audioExtraHits !== null ? audioExtraHits : (info.isAudio ? extraHits : 0);
  const restHitErrs = (phrase.rests || []).filter(r => r.error && r.errorKind === "HIT").length;
  const kNonRest = Math.max(0, kExt - Math.min(kExt, restHitErrs));
  const remRestHits = Math.max(0, restHitErrs - Math.min(kExt, restHitErrs));
  const aNonRest = Math.max(0, aExt - remRestHits);
  const avgNotePts = info.noteMax / Math.max(1, total);

  // 1) KEY/PAD strict two-tier anti-mashing penalty
  const kSpamThr = Math.max(3, Math.ceil(total * 0.25));
  const kNormal = Math.min(kNonRest, kSpamThr);
  const kSpam = Math.max(0, kNonRest - kSpamThr);

  // 2) AUDIO gentle real-instrument noise handling (never zeroes out clean 0-rest-error bass playing)
  const aSpamThr = Math.max(6, Math.ceil(total * 0.65));
  const aNormal = Math.min(aNonRest, aSpamThr);
  const aSpam = (restErrs >= 2) ? Math.max(0, aNonRest - aSpamThr) : 0;

  const baseRawPen = restErrs * avgNotePts * 0.15 + kNormal * avgNotePts * 0.08 + aNormal * avgNotePts * 0.05;
  const basePenalty = Math.min(Math.round(rawAttack * 0.20), Math.round(baseRawPen));
  const spamPenalty = Math.round(kSpam * avgNotePts * 0.85 + aSpam * avgNotePts * 0.30);
  const penalty = basePenalty + spamPenalty;
  const kExtraRatio = kExt / Math.max(1, total);
  const sdBonus = (hits >= Math.ceil(total * 0.8) && sd <= 20 && kSpam === 0)
    ? Math.round(((20 - sd) / 20) * 0.02 * info.noteMax)
    : 0;
  const noteScore = Math.max(0, Math.min(info.noteMax, Math.round(rawAttack + sdBonus - penalty)));
  // Only attenuate sustain on clear keyboard mashing or noisy audio with rest errors
  const susSpamMult = (kExtraRatio >= 0.45)
    ? Math.max(0, 1 - (kExtraRatio - 0.45) * 1.6)
    : ((aSpam > 0 && restErrs >= 2) ? Math.max(0.25, 1 - (aSpam / Math.max(1, total)) * 0.6) : 1.0);
  const sustainEarned = Math.max(0, Math.min(info.sustainMax, Math.round(rawSustain * susSpamMult)));
  const pitchEarned = Math.max(0, Math.min(info.pitchMax, Math.round(rawPitch * susSpamMult)));
  const score = noteScore + sustainEarned + pitchEarned;
  const pct = (score / info.maxScore) * 100;
  return {
    score, maxScore: info.maxScore, noteScore, noteMax: info.noteMax,
    sustainEarned, sustainMax: info.sustainMax,
    pitchEarned, pitchMax: info.pitchMax, pitchHits, pitchCount: info.pitchCount,
    pct, penalty, sdBonus, info,
  };
}

export function computeScoreRank(r) {
  if (!r || !r.total || !r.hits) return { grade: "D", cls: "rank-d", color: "#dc2626" };
  const acc = (r.hits / r.total) * 100;
  const restErrs = r.sustainStats ? (r.sustainStats.restErrs || 0) : 0;
  const kExt = Number.isFinite(r.keyExtra) ? r.keyExtra : (r.inputMode === "AUDIO" ? 0 : (Number(r.extra) || 0));
  const aExt = Number.isFinite(r.audioExtra) ? r.audioExtra : (r.inputMode === "AUDIO" ? (Number(r.extra) || 0) : 0);
  const kExtraRatio = kExt / Math.max(1, r.total);
  const aExtraRatio = aExt / Math.max(1, r.total);
  const TIERS = [
    { grade: "S+", cls: "rank-sp", color: "#f59e0b" },
    { grade: "S",  cls: "rank-s",  color: "#22c55e" },
    { grade: "A",  cls: "rank-a",  color: "#3b82f6" },
    { grade: "B",  cls: "rank-b",  color: "#94a3b8" },
    { grade: "C",  cls: "rank-c",  color: "#f97316" },
    { grade: "D",  cls: "rank-d",  color: "#dc2626" },
  ];
  let idx = 5; // D
  // Generous accuracy-led Rank (keeps practice encouraging while Score stays strict for leaderboard)
  if (r.maxScore > 0 && Number.isFinite(r.score)) {
    const scorePct = (r.score / r.maxScore) * 100;
    if (scorePct >= 94 && acc >= 99.9 && restErrs === 0) idx = 0;       // S+: perfect no-miss, 0 rest err, 94%+ score
    else if (acc >= 99.9 || (acc >= 90 && scorePct >= 75)) idx = 1;     // S : no-miss OR 90%+ hits & 75%+ score
    else if (acc >= 85 || (acc >= 80 && scorePct >= 60)) idx = 2;       // A : 85%+ hits OR 80%+ hits & 60%+ score
    else if (acc >= 65 || scorePct >= 45) idx = 3;                      // B : 65%+ hits OR 45%+ score
    else if (acc >= 40 || scorePct >= 25) idx = 4;                      // C : 40%+ hits OR 25%+ score
    else idx = 5;                                                        // D : below C (or 0 hits / 0 score)
  } else {
    // Fallback for legacy persisted Practice Log rows without maxScore
    const tightPct = (r.tight / r.total) * 100;
    if (acc >= 99.9 && tightPct >= 80 && restErrs === 0) idx = 0;
    else if (acc >= 90) idx = 1;
    else if (acc >= 80) idx = 2;
    else if (acc >= 65) idx = 3;
    else if (acc >= 40) idx = 4;
    else idx = 5;
  }
  // Anti-mashing caps only for clear spam (never punish 1–2 accidental extra taps)
  if (kExtraRatio >= 0.75) idx = Math.max(idx, 5);
  else if (kExtraRatio >= 0.50) idx = Math.max(idx, 4);
  else if (kExtraRatio >= 0.35) idx = Math.max(idx, 3);
  else if (kExtraRatio >= 0.25) idx = Math.max(idx, 2);
  if (aExtraRatio >= 0.85 && restErrs >= 2) idx = Math.max(idx, 3);
  return TIERS[idx];
}

