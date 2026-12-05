// AUTO-SYNCED FROM js/rhythm.js — DO NOT EDIT DIRECTLY (run: node scripts/sync-edge-shared.mjs)
// Rhythm Patterns, Procedural Phrase Generator, Codecs & Daily Challenge Spec
import { calcPhraseMetrics } from "./evaluator.js";
export const BAR_OPTIONS = [2, 4, 8, 12, 16, 24, 32];

// -------------------------------------------------------------------------
// 1. Multi-Beat Rhythm Patterns (12 ticks/beat = 48 ticks/bar, supports 16ths & Triplets)
//    Each event: [slotInBeat(0..11), durInTicks, isRest, tupletTag(null|"8t"|"4t")]
// -------------------------------------------------------------------------
export const TICKS_PER_BEAT = 12;
export const TICKS_PER_BAR = 48;

export const TIME_SIG_OPTIONS = ["4/4", "3/4", "2/4", "5/4", "6/4", "7/4", "6/8", "9/8", "12/8"];
export const TIME_SIGS = {
  "4/4":  { num: 4,  den: 4, beatsPerBar: 4, beatTicks: 12, barTicks: 48, clicksPerBar: 4,  clickTicks: 12, countInClicks: 4, subAcc: [],        compound: false, clickSec: (bpm) => 60 / bpm },
  "3/4":  { num: 3,  den: 4, beatsPerBar: 3, beatTicks: 12, barTicks: 36, clicksPerBar: 3,  clickTicks: 12, countInClicks: 3, subAcc: [],        compound: false, clickSec: (bpm) => 60 / bpm },
  "2/4":  { num: 2,  den: 4, beatsPerBar: 2, beatTicks: 12, barTicks: 24, clicksPerBar: 2,  clickTicks: 12, countInClicks: 2, subAcc: [],        compound: false, clickSec: (bpm) => 60 / bpm },
  "5/4":  { num: 5,  den: 4, beatsPerBar: 5, beatTicks: 12, barTicks: 60, clicksPerBar: 5,  clickTicks: 12, countInClicks: 5, subAcc: [3],       compound: false, clickSec: (bpm) => 60 / bpm },
  "6/4":  { num: 6,  den: 4, beatsPerBar: 6, beatTicks: 12, barTicks: 72, clicksPerBar: 6,  clickTicks: 12, countInClicks: 6, subAcc: [3],       compound: false, clickSec: (bpm) => 60 / bpm },
  "7/4":  { num: 7,  den: 4, beatsPerBar: 7, beatTicks: 12, barTicks: 84, clicksPerBar: 7,  clickTicks: 12, countInClicks: 7, subAcc: [4],       compound: false, clickSec: (bpm) => 60 / bpm },
  "6/8":  { num: 6,  den: 8, beatsPerBar: 2, beatTicks: 18, barTicks: 36, clicksPerBar: 6,  clickTicks: 6,  countInClicks: 6, subAcc: [3],       compound: true,  clickSec: (bpm) => (60 / bpm) / 3 },
  "9/8":  { num: 9,  den: 8, beatsPerBar: 3, beatTicks: 18, barTicks: 54, clicksPerBar: 9,  clickTicks: 6,  countInClicks: 6, subAcc: [3, 6],    compound: true,  clickSec: (bpm) => (60 / bpm) / 3 },
  "12/8": { num: 12, den: 8, beatsPerBar: 4, beatTicks: 18, barTicks: 72, clicksPerBar: 12, clickTicks: 6,  countInClicks: 6, subAcc: [3, 6, 9], compound: true,  clickSec: (bpm) => (60 / bpm) / 3 },
};

function scale16thPool(rawPool) {
  return rawPool.map(([cells, weight, starts]) => [
    cells.map(cell => cell.map(([slot, dur, rest]) => [slot * 3, dur * 3, rest, null])),
    weight,
    starts,
  ]);
}

// Lv 1 (T1): Whole, Dotted Half, Half, Quarter — NO rests, NO 8ths, NO 16ths, NO ties
const PATTERNS_LV1 = scale16thPool([
  [[[[0, 16, false]], [], [], []], 1.2, [0]],
  [[[[0, 12, false]], [], []], 1.4, [0, 1]],
  [[[[0, 8, false]], []], 3.8, [0, 2]],
  [[[[0, 4, false]]], 5.4, [0, 1, 2, 3]],
]);

// Lv 2 (T1): Adds Quarter Rest & Half Rest — NO 8ths, NO 16ths, NO ties
const PATTERNS_LV2 = scale16thPool([
  [[[[0, 16, false]], [], [], []], 0.5, [0]],
  [[[[0, 12, false]], [], []], 1.2, [0, 1]],
  [[[[0, 8, false]], []], 2.4, [0, 2]],
  [[[[0, 8, true]], []], 1.3, [0, 2]],
  [[[[0, 4, false]]], 4.4, [0, 1, 2, 3]],
  [[[[0, 4, true]]], 2.6, [0, 1, 2, 3]],
]);

// Lv 3 (T1): Quarter Flow & Off-Beat Half Syncopation (beat-2 half/dotted-half) — NO 8ths, NO 16ths, NO ties
const PATTERNS_LV3 = scale16thPool([
  [[[[0, 16, false]], [], [], []], 0.35, [0]],
  [[[[0, 12, false]], [], []], 1.1, [0]],
  [[[[0, 12, false]], [], []], 1.5, [1]],
  [[[[0, 8, false]], []], 1.8, [0, 2]],
  [[[[0, 8, false]], []], 2.8, [1]],
  [[[[0, 8, true]], []], 1.2, [0, 2]],
  [[[[0, 4, false]]], 3.8, [0, 1, 2, 3]],
  [[[[0, 4, true]]], 2.4, [0, 1, 2, 3]],
]);

// Lv 4 (T2): Straight 8th Pairs (beamed 8-8) — NO dot4+8, NO 8th rests, NO 16ths, NO ties
const PATTERNS_LV4 = scale16thPool([
  [[[[0, 16, false]], [], [], []], 0.15, [0]],
  [[[[0, 12, false]], [], []], 0.45, [0, 1]],
  [[[[0, 8, false]], []], 1.5, [0, 2]],
  [[[[0, 8, true]], []], 0.25, [0, 2]],
  [[[[0, 4, false]]], 3.2, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, false]]], 4.0, [0, 1, 2, 3]],
  [[[[0, 4, true]]], 1.0, [0, 1, 2, 3]],
]);

// Lv 5 (T2): Dotted Quarter + 8th — NO 8th rests, NO 8-4-8, NO 16ths, NO ties
const PATTERNS_LV5 = scale16thPool([
  [[[[0, 16, false]], [], [], []], 0.08, [0]],
  [[[[0, 12, false]], [], []], 0.25, [0, 1]],
  [[[[0, 8, false]], []], 0.8, [0, 2]],
  [[[[0, 8, true]], []], 0.30, [0, 2]],
  [[[[0, 6, false]], [[2, 2, false]]], 4.0, [0, 2]],
  [[[[0, 4, false]]], 2.3, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, false]]], 3.1, [0, 1, 2, 3]],
  [[[[0, 4, true]]], 1.6, [0, 1, 2, 3]],
]);

// Lv 6 (T2): 8th Off-Beat Rests (8r-8, 8-8r) — NO 8-4-8, NO 16ths, NO ties
const PATTERNS_LV6 = scale16thPool([
  [[[[0, 16, false]], [], [], []], 0.15, [0]],
  [[[[0, 12, false]], [], []], 0.35, [0, 1]],
  [[[[0, 8, false]], []], 1.1, [0, 2]],
  [[[[0, 8, true]], []], 0.4, [0, 2]],
  [[[[0, 6, false]], [[2, 2, false]]], 2.4, [0, 2]],
  [[[[0, 4, false]]], 2.2, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, false]]], 3.4, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 2, false]]], 3.0, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, true]]], 2.2, [0, 1, 2, 3]],
  [[[[0, 4, true]]], 0.8, [0, 1, 2, 3]],
]);

// Lv 7 (T3): Beat-Crossing Ties Intro (tieProb=0.38) — NO 8-4-8/8r-dot4, NO 16ths
const PATTERNS_LV7 = scale16thPool([
  [[[[0, 12, false]], [], []], 0.4, [0, 1]],
  [[[[0, 8, false]], []], 1.1, [0, 2]],
  [[[[0, 6, false]], [[2, 2, false]]], 2.4, [0, 2]],
  [[[[0, 4, false]]], 2.2, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, false]]], 4.6, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 2, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, true]]], 1.1, [0, 1, 2, 3]],
  [[[[0, 4, true]]], 0.7, [0, 1, 2, 3]],
]);

// Lv 8 (T3): 8th Syncopation Free (full 8-4-8, dot4r+8, 8r-dot4, ties) — NO 16ths
const PATTERNS_LV8 = scale16thPool([
  [[[[0, 16, false]], [], [], []], 0.2, [0]],
  [[[[0, 12, false]], [], []], 0.5, [0, 1]],
  [[[[0, 8, false]], []], 1.3, [0, 1, 2]],
  [[[[0, 8, true]], []], 0.4, [0, 2]],
  [[[[0, 6, false]], [[2, 2, false]]], 2.2, [0, 1, 2]],
  [[[[0, 2, false], [2, 4, false]], [[2, 2, false]]], 2.5, [0, 2]],
  [[[[0, 6, true]], [[2, 2, false]]], 1.3, [0, 2]],
  [[[[0, 2, true], [2, 6, false]], []], 1.6, [0, 2]],
  [[[[0, 4, false]]], 1.9, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, false]]], 2.9, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 2, false]]], 2.3, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, true]]], 1.3, [0, 1, 2, 3]],
  [[[[0, 4, true]]], 0.7, [0, 1, 2, 3]],
]);

// Lv 9 (T4): 16th Basics On-Beat (16-16-16-16, 16-16-8, 8-16-16) — NO dot8+16, NO 16th rests, NO 16-8-16, NO ties
const PATTERNS_LV9 = scale16thPool([
  [[[[0, 12, false]], [], []], 0.15, [0, 1]],
  [[[[0, 8, false]], []], 0.45, [0, 2]],
  [[[[0, 6, false]], [[2, 2, false]]], 2.0, [0, 2]],
  [[[[0, 4, false]]], 1.1, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, false]]], 1.8, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 2, false]]], 2.8, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, true]]], 1.4, [0, 1, 2, 3]],
  [[[[0, 4, true]]], 0.6, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 1, false], [3, 1, false]]], 2.2, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 2, false]]], 4.6, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 1, false], [3, 1, false]]], 4.6, [0, 1, 2, 3]],
]);

// Lv 10 (T4): Dotted 8th+16th & Basic 16th Rests — NO 16-8-16 syncopation, NO ties
const PATTERNS_LV10 = scale16thPool([
  [[[[0, 12, false]], [], []], 0.35, [0, 1]],
  [[[[0, 8, false]], []], 0.8, [0, 2]],
  [[[[0, 6, false]], [[2, 2, false]]], 1.2, [0, 2]],
  [[[[0, 4, false]]], 1.5, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 2, false]]], 1.2, [0, 1, 2, 3]],
  [[[[0, 4, true]]], 0.6, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 1, false], [3, 1, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 2, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 1, false], [3, 1, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 3, false], [3, 1, false]]], 2.6, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 3, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 1, true], [1, 1, false], [2, 2, false]]], 1.8, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 1, true], [3, 1, false]]], 1.8, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 1, false], [3, 1, false]]], 1.6, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 2, true]]], 1.4, [0, 1, 2, 3]],
]);

// Lv 11 (T5): 16th Syncopation Intro + Light Beat-Crossing Ties (16-8-16, 16r-8-16, tieProb=0.14; NO double-16th offbeat rests)
const PATTERNS_LV11 = scale16thPool([
  [[[[0, 8, false]], []], 0.8, [0, 1, 2]],
  [[[[0, 6, false]], [[2, 2, false]]], 1.3, [0, 1, 2]],
  [[[[0, 4, false]]], 1.4, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 2, false]]], 1.2, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 1, false], [3, 1, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 2, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 1, false], [3, 1, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 3, false], [3, 1, false]]], 2.2, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 3, false]]], 1.7, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 2, false], [3, 1, false]]], 2.2, [0, 1, 2, 3]],
  [[[[0, 1, true], [1, 2, false], [3, 1, false]]], 1.3, [0, 1, 2, 3]],
  [[[[0, 1, true], [1, 1, false], [2, 2, false]]], 1.5, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 1, true], [3, 1, false]]], 1.5, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 1, false], [3, 1, false]]], 1.3, [0, 1, 2, 3]],
]);

// Lv 12 (T5): Full Rhythm Mastery (all 8th/16th syncopations, double-16th offbeat rests, heavy cross-beat ties)
const PATTERNS_LV12 = scale16thPool([
  [[[[0, 8, false]], []], 0.4, [0, 1, 2]],
  [[[[0, 6, false]], [[2, 2, false]]], 1.0, [0, 1, 2]],
  [[[[0, 2, false], [2, 4, false]], [[2, 2, false]]], 1.8, [0, 2]],
  [[[[0, 6, true]], [[2, 2, false]]], 1.0, [0, 2]],
  [[[[0, 2, true], [2, 6, false]], []], 1.4, [0, 2]],
  [[[[0, 4, false]]], 0.6, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 2, false]]], 1.0, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 1, false], [3, 1, false]]], 1.0, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 2, false]]], 1.2, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 1, false], [3, 1, false]]], 1.2, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 2, false]]], 1.2, [0, 1, 2, 3]],
  [[[[0, 3, false], [3, 1, false]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 3, false]]], 1.8, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 2, false], [3, 1, false]]], 2.8, [0, 1, 2, 3]],
  [[[[0, 1, true], [1, 1, false], [2, 2, false]]], 1.6, [0, 1, 2, 3]],
  [[[[0, 2, false], [2, 1, true], [3, 1, false]]], 1.6, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 1, false], [3, 1, false]]], 1.6, [0, 1, 2, 3]],
  [[[[0, 1, false], [1, 1, false], [2, 2, true]]], 1.3, [0, 1, 2, 3]],
  [[[[0, 1, true], [1, 2, false], [3, 1, false]]], 2.2, [0, 1, 2, 3]],
  [[[[0, 1, true], [1, 1, false], [2, 1, true], [3, 1, false]]], 1.8, [0, 1, 2, 3]],
  [[[[0, 2, true], [2, 1, true], [3, 1, false]]], 1.8, [0, 1, 2, 3]],
  [[[[0, 1, true], [1, 1, false], [2, 2, true]]], 1.4, [0, 1, 2, 3]],
]);

// Triplet pattern pools (12 ticks/beat) scaled across 6 levels
const TRIPLETS_BASIC = [
  [[[[0, 4, false, "8t"], [4, 4, false, "8t"], [8, 4, false, "8t"]]], 3.6, [0, 1, 2, 3]], // 3 eighth triplets
  [[[[0, 8, false, "4t"], [8, 8, false, "4t"]], [[4, 8, false, "4t"]]], 1.2, [0, 2]],      // 2-beat quarter-note triplet
];

const TRIPLETS_SHUFFLE = [
  [[[[0, 4, false, "8t"], [4, 4, false, "8t"], [8, 4, false, "8t"]]], 3.2, [0, 1, 2, 3]], // 3 eighth triplets
  [[[[0, 8, false, "8t"], [8, 4, false, "8t"]]], 2.2, [0, 1, 2, 3]],                       // shuffle 2:1 (quarter + eighth)
  [[[[0, 8, false, "4t"], [8, 8, false, "4t"]], [[4, 8, false, "4t"]]], 1.4, [0, 2]],      // 2-beat quarter-note triplet
];

const TRIPLETS_SYNC = [
  [[[[0, 4, false, "8t"], [4, 4, false, "8t"], [8, 4, false, "8t"]]], 2.8, [0, 1, 2, 3]], // 3 eighth triplets
  [[[[0, 8, false, "8t"], [8, 4, false, "8t"]]], 2.2, [0, 1, 2, 3]],                       // shuffle 2:1
  [[[[0, 4, false, "8t"], [4, 8, false, "8t"]]], 1.3, [0, 1, 2, 3]],                       // reverse shuffle 1:2
  [[[[0, 4, true, "8t"], [4, 4, false, "8t"], [8, 4, false, "8t"]]], 1.6, [0, 1, 2, 3]],  // rest + 2 eighths
  [[[[0, 4, false, "8t"], [4, 4, true, "8t"], [8, 4, false, "8t"]]], 1.4, [0, 1, 2, 3]],  // eighth + rest + eighth
  [[[[0, 4, false, "8t"], [4, 4, false, "8t"], [8, 4, true, "8t"]]], 1.2, [0, 1, 2, 3]],  // 2 eighths + rest
  [[[[0, 8, false, "4t"], [8, 8, false, "4t"]], [[4, 8, false, "4t"]]], 1.8, [0, 2]],      // 2-beat quarter-note triplet
];

const TRIPLETS_ADV = [
  [[[[0, 4, false, "8t"], [4, 4, false, "8t"], [8, 4, false, "8t"]]], 2.4, [0, 1, 2, 3]],
  [[[[0, 8, false, "8t"], [8, 4, false, "8t"]]], 2.0, [0, 1, 2, 3]],
  [[[[0, 4, false, "8t"], [4, 8, false, "8t"]]], 1.4, [0, 1, 2, 3]],
  [[[[0, 4, true, "8t"], [4, 4, false, "8t"], [8, 4, false, "8t"]]], 1.6, [0, 1, 2, 3]],
  [[[[0, 4, false, "8t"], [4, 4, true, "8t"], [8, 4, false, "8t"]]], 1.4, [0, 1, 2, 3]],
  [[[[0, 4, false, "8t"], [4, 4, false, "8t"], [8, 4, true, "8t"]]], 1.2, [0, 1, 2, 3]],
  [[[[0, 8, false, "4t"], [8, 8, false, "4t"]], [[4, 8, false, "4t"]]], 1.8, [0, 1, 2]],
];

// Compound 6/8 pattern pools (18 ticks/beat = 1 dotted quarter = 3 eighth notes) across 6 levels
const PATTERNS_68_LV1 = [
  [[[[0, 36, false, null]], []], 1.4, [0]],                                             // dotted half (full bar)
  [[[[0, 18, false, null]]], 4.2, [0, 1]],                                              // dotted quarter
  [[[[0, 18, true, null]]], 1.4, [0, 1]],                                               // dotted quarter rest
  [[[[0, 12, false, null], [12, 6, false, null]]], 3.0, [0, 1]],                        // quarter + eighth
];

const PATTERNS_68_LV2 = [
  [[[[0, 36, false, null]], []], 1.0, [0]],
  [[[[0, 18, false, null]]], 3.0, [0, 1]],
  [[[[0, 18, true, null]]], 1.0, [0, 1]],
  [[[[0, 6, false, null], [6, 6, false, null], [12, 6, false, null]]], 4.6, [0, 1]],    // 3 straight eighths
  [[[[0, 12, false, null], [12, 6, false, null]]], 3.2, [0, 1]],                        // quarter + eighth
];

const PATTERNS_68_LV3 = [
  [[[[0, 36, false, null]], []], 0.9, [0]],
  [[[[0, 18, false, null]]], 2.6, [0, 1]],
  [[[[0, 18, true, null]]], 0.9, [0, 1]],
  [[[[0, 6, false, null], [6, 6, false, null], [12, 6, false, null]]], 4.0, [0, 1]],
  [[[[0, 12, false, null], [12, 6, false, null]]], 3.2, [0, 1]],
  [[[[0, 6, true, null], [6, 6, false, null], [12, 6, false, null]]], 1.6, [0, 1]],
  [[[[0, 12, false, null], [12, 6, true, null]]], 1.4, [0, 1]],
];

const PATTERNS_68_LV4 = [
  [[[[0, 36, false, null]], []], 0.6, [0]],
  [[[[0, 18, false, null]]], 2.0, [0, 1]],
  [[[[0, 18, true, null]]], 0.6, [0, 1]],
  [[[[0, 6, false, null], [6, 6, false, null], [12, 6, false, null]]], 3.0, [0, 1]],
  [[[[0, 12, false, null], [12, 6, false, null]]], 2.8, [0, 1]],
  [[[[0, 6, false, null], [6, 12, false, null]]], 2.2, [0, 1]],                         // eighth + quarter (syncopation)
  [[[[0, 6, true, null], [6, 6, false, null], [12, 6, false, null]]], 2.0, [0, 1]],
  [[[[0, 6, false, null], [6, 6, true, null], [12, 6, false, null]]], 2.0, [0, 1]],     // eighth + rest + eighth
  [[[[0, 6, false, null], [6, 6, false, null], [12, 6, true, null]]], 1.5, [0, 1]],     // 2 eighths + rest
  [[[[0, 6, true, null], [6, 12, false, null]]], 1.5, [0, 1]],                          // 8th rest + quarter
  [[[[0, 12, true, null], [12, 6, false, null]]], 1.3, [0, 1]],                         // quarter rest + eighth
];

const PATTERNS_68_LV5 = [
  ...PATTERNS_68_LV3.map(([c, w, s]) => [c, w * 0.7, s]),
  [[[[0, 3, false, null], [3, 3, false, null], [6, 6, false, null], [12, 6, false, null]]], 2.8, [0, 1]],
  [[[[0, 6, false, null], [6, 3, false, null], [9, 3, false, null], [12, 6, false, null]]], 2.6, [0, 1]],
  [[[[0, 6, false, null], [6, 6, false, null], [12, 3, false, null], [15, 3, false, null]]], 2.8, [0, 1]],
  [[[[0, 12, false, null], [12, 3, false, null], [15, 3, false, null]]], 2.4, [0, 1]],  // quarter + two 16ths
];

const PATTERNS_68_LV6 = [
  ...PATTERNS_68_LV4.map(([c, w, s]) => [c, w * 0.65, s]),
  [[[[0, 3, false, null], [3, 3, false, null], [6, 6, false, null], [12, 6, false, null]]], 2.2, [0, 1]],
  [[[[0, 6, false, null], [6, 3, false, null], [9, 3, false, null], [12, 6, false, null]]], 2.0, [0, 1]],
  [[[[0, 6, false, null], [6, 6, false, null], [12, 3, false, null], [15, 3, false, null]]], 2.2, [0, 1]],
  [[[[0, 9, false, null], [9, 3, false, null], [12, 6, false, null]]], 2.2, [0, 1]],    // dot8 + 16th + 8th
  [[[[0, 12, false, null], [12, 3, false, null], [15, 3, false, null]]], 2.0, [0, 1]],  // quarter + two 16ths
  [[[[0, 3, false, null], [3, 3, false, null], [6, 3, false, null], [9, 3, false, null], [12, 6, false, null]]], 1.5, [0, 1]],
  [[[[0, 6, true, null], [6, 3, false, null], [9, 3, false, null], [12, 6, false, null]]], 1.4, [0, 1]],
];

const COMPOUND68_POOLS = {
  1: PATTERNS_68_LV1, 2: PATTERNS_68_LV2, 3: PATTERNS_68_LV3,
  4: PATTERNS_68_LV4, 5: PATTERNS_68_LV5, 6: PATTERNS_68_LV6,
};

// Single Data-Driven Curriculum Table (5 Tiers × 12 Levels; expandable to 20 levels by appending entries)
export const MAX_LEVEL = 12;
export const MIN_TRIPLET_LEVEL = 4;

// Weighted 4-bar musical phrase-form mixes (seeded per 4-bar section so motif placement feels organic, never rigid)
const TPL_INTRO = [
  ["AA'BC", 0.28], ["ABAC", 0.24], ["ABA'C", 0.20], ["AA'BB'", 0.14], ["ABCA'", 0.14],
];
const TPL_GROOVE = [
  ["AA'BC", 0.20], ["ABAC", 0.18], ["ABA'C", 0.20], ["ABAB'", 0.16], ["ABBC'", 0.12], ["ABCA'", 0.14],
];
const TPL_PERIOD = [
  ["ABAB'", 0.22], ["ABA'C", 0.22], ["AA'BC", 0.16], ["ABBC'", 0.14], ["ABCA'", 0.14], ["ABCD", 0.12],
];
const TPL_CELL = [
  ["AA'BB'", 0.22], ["AA'BC", 0.20], ["ABA'C", 0.18], ["ABAB'", 0.16], ["ABBC'", 0.12], ["ABCA'", 0.12],
];
const TPL_FREE = [
  ["ABCD", 0.48], ["ABA'C", 0.18], ["ABBC'", 0.12], ["ABCA'", 0.12], ["AA'BC", 0.10],
];

export const LEVELS = [
  {
    id: 1, tier: "T1", title: "Lv1 · Half & Quarter Notes",
    patternPool: PATTERNS_LV1, tripletPool: TRIPLETS_BASIC, compound68Level: 1,
    tieProb: 0.0, phraseTemplate: "MIX", phraseTemplates: TPL_INTRO,
    diffBand: [17.5, 27.5],
    transitionRules: { afterRestBlankWeight: 0.45, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.75, maxOff8RestRatio: null },
  },
  {
    id: 2, tier: "T1", title: "Lv2 · Quarter Rests",
    patternPool: PATTERNS_LV2, tripletPool: TRIPLETS_BASIC, compound68Level: 1,
    tieProb: 0.0, phraseTemplate: "MIX", phraseTemplates: TPL_INTRO,
    diffBand: [22.0, 32.0],
    transitionRules: { afterRestBlankWeight: 0.40, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.75, maxOff8RestRatio: null },
  },
  {
    id: 3, tier: "T1", title: "Lv3 · Quarter Flow",
    patternPool: PATTERNS_LV3, tripletPool: TRIPLETS_BASIC, compound68Level: 2,
    tieProb: 0.0, phraseTemplate: "FREE", phraseTemplates: TPL_FREE,
    diffBand: [26.4, 35.6],
    transitionRules: { afterRestBlankWeight: 0.42, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.75, maxOff8RestRatio: null },
  },
  {
    id: 4, tier: "T2", title: "Lv4 · Straight 8ths",
    patternPool: PATTERNS_LV4, tripletPool: TRIPLETS_BASIC, compound68Level: 2,
    tieProb: 0.0, phraseTemplate: "MIX", phraseTemplates: TPL_INTRO,
    diffBand: [31.6, 40.4],
    transitionRules: { afterRestBlankWeight: 0.40, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.50, maxOff8RestRatio: null },
  },
  {
    id: 5, tier: "T2", title: "Lv5 · Dotted Quarter & 8th",
    patternPool: PATTERNS_LV5, tripletPool: TRIPLETS_SHUFFLE, compound68Level: 3,
    tieProb: 0.0, phraseTemplate: "MIX", phraseTemplates: TPL_GROOVE,
    diffBand: [35.8, 44.8],
    transitionRules: { afterRestBlankWeight: 0.40, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.75, maxOff8RestRatio: null },
  },
  {
    id: 6, tier: "T2", title: "Lv6 · 8th Off-Beat Rests",
    patternPool: PATTERNS_LV6, tripletPool: TRIPLETS_SHUFFLE, compound68Level: 3,
    tieProb: 0.0, phraseTemplate: "MIX", phraseTemplates: TPL_PERIOD,
    diffBand: [39.6, 48.8],
    transitionRules: { afterRestBlankWeight: 0.42, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.75, maxOff8RestRatio: 0.50 },
  },
  {
    id: 7, tier: "T3", title: "Lv7 · Beat-Crossing Ties Intro",
    patternPool: PATTERNS_LV7, tripletPool: TRIPLETS_SYNC, compound68Level: 4,
    tieProb: 0.36, phraseTemplate: "MIX", phraseTemplates: TPL_GROOVE,
    diffBand: [43.6, 53.0],
    transitionRules: { afterRestBlankWeight: 0.38, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.75, maxOff8RestRatio: 0.50 },
  },
  {
    id: 8, tier: "T3", title: "Lv8 · 8th Syncopation Free",
    patternPool: PATTERNS_LV8, tripletPool: TRIPLETS_SYNC, compound68Level: 4,
    tieProb: 0.28, phraseTemplate: "FREE", phraseTemplates: TPL_FREE,
    diffBand: [47.8, 57.2],
    transitionRules: { afterRestBlankWeight: 0.42, maxConsecRestRatio: 0.25, maxHeteroRatio: 1.00, maxOff8RestRatio: null },
  },
  {
    id: 9, tier: "T4", title: "Lv9 · 16th Basics",
    patternPool: PATTERNS_LV9, tripletPool: TRIPLETS_ADV, compound68Level: 5,
    tieProb: 0.0, phraseTemplate: "MIX", phraseTemplates: TPL_PERIOD,
    diffBand: [52.4, 62.6],
    transitionRules: { afterRestBlankWeight: 0.38, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.75, maxOff8RestRatio: null },
  },
  {
    id: 10, tier: "T4", title: "Lv10 · Dotted 8th & 16th Rests",
    patternPool: PATTERNS_LV10, tripletPool: TRIPLETS_ADV, compound68Level: 5,
    tieProb: 0.0, phraseTemplate: "MIX", phraseTemplates: TPL_PERIOD,
    diffBand: [56.8, 70.2],
    transitionRules: { afterRestBlankWeight: 0.40, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.75, maxOff8RestRatio: null },
  },
  {
    id: 11, tier: "T5", title: "Lv11 · 16th Syncopation & Ties",
    patternPool: PATTERNS_LV11, tripletPool: TRIPLETS_ADV, compound68Level: 6,
    tieProb: 0.14, phraseTemplate: "MIX", phraseTemplates: TPL_PERIOD,
    diffBand: [63.0, 78.0],
    transitionRules: { afterRestBlankWeight: 0.42, maxConsecRestRatio: 0.25, maxHeteroRatio: 0.75, maxOff8RestRatio: null },
  },
  {
    id: 12, tier: "T5", title: "Lv12 · Full Rhythm Mastery",
    patternPool: PATTERNS_LV12, tripletPool: TRIPLETS_ADV, compound68Level: 6,
    tieProb: 0.25, phraseTemplate: "FREE", phraseTemplates: TPL_FREE,
    diffBand: [69.5, 86.0],
    transitionRules: { afterRestBlankWeight: 0.45, maxConsecRestRatio: 0.25, maxHeteroRatio: 1.00, maxOff8RestRatio: null },
  },
];

const LEVEL_MAP = new Map(LEVELS.map((lv) => [lv.id, lv]));

export function getLevelSpec(level) {
  const id = Math.max(1, Math.min(MAX_LEVEL, Math.round(Number(level) || 1)));
  return LEVEL_MAP.get(id) || LEVELS[0];
}

export const LEVEL_TITLES = Object.fromEntries(LEVELS.map((lv) => [lv.id, lv.title]));
export const TIE_PROBS = Object.fromEntries(LEVELS.map((lv) => [lv.id, lv.tieProb]));
export const PRE_DELAY_SEC = 0.5;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function patternIsAllRest(cells) {
  return cells.every(c => c.every(ev => ev[2]));
}

function beatStartAllowed(cells, starts, bt, beatsPerBar, isCompound) {
  if (isCompound) {
    if (beatsPerBar === 2) return starts.includes(bt); // preserves 6/8 exact behavior
    if (cells.length === 1) return true;
    if (beatsPerBar === 3 && cells.length === 2) return bt === 0 || bt === 1;
    if (beatsPerBar === 4 && cells.length === 2) return bt === 0 || bt === 2;
    return starts.includes(bt);
  }
  if (cells.length === 1) return true; // any 1-beat pattern allowed on any beat
  if (starts.includes(bt)) return true;
  // Grouping-aware multi-beat placement for 5/4 (3+2), 6/4 (3+3), and 7/4 (4+3)
  if (beatsPerBar === 5 && cells.length === 2 && bt === 3) return true;
  if (beatsPerBar === 5 && cells.length === 3 && bt === 2) return true;
  if (beatsPerBar === 6 && cells.length === 2 && (bt === 3 || bt === 4)) return true;
  if (beatsPerBar === 6 && cells.length === 3 && bt === 3) return true;
  if (beatsPerBar === 7 && cells.length === 2 && (bt === 4 || bt === 5)) return true;
  if (beatsPerBar === 7 && cells.length === 3 && bt === 4) return true;
  return false;
}

export function buildPhraseFromBars(bars, timeSigKey, seed = 0, isCustom = false, customCode = "") {
  const ts = TIME_SIGS[timeSigKey] || TIME_SIGS["4/4"];
  const targets = [];
  const rests = [];
  bars.forEach((beats, bIdx) => {
    beats.forEach((events, btIdx) => {
      events.forEach(ev => {
        const globalSlot = bIdx * ts.barTicks + btIdx * ts.beatTicks + ev.slot;
        if (ev.rest) {
          rests.push({
            bar: bIdx,
            beat: btIdx,
            slotInBeat: ev.slot,
            globalSlot,
            durSlots: ev.dur,
            timeSec: 0,
            endSec: 0,
            error: false,
            errorKind: null,
            ringFrames: 0,
          });
          return;
        }
        if (ev.tiedIn && targets.length) {
          targets[targets.length - 1].durSlots += ev.dur;
          targets[targets.length - 1].tied = true;
          if (ev.slurOut) targets[targets.length - 1].slurOut = true;
        } else if (!ev.tiedIn) {
          targets.push({
            bar: bIdx,
            beat: btIdx,
            slotInBeat: ev.slot,
            globalSlot,
            durSlots: ev.dur,
            art: ev.art || null,
            tuplet: ev.tuplet || null,
            tied: Boolean(ev.tiedOut),
            slurIn: Boolean(ev.slurIn),
            slurOut: Boolean(ev.slurOut),
            customMidi: Number.isFinite(ev.midi) ? ev.midi : null,
            timeSec: 0,
            hit: false,
            missed: false,
            errMs: null,
          });
        }
      });
    });
  });
  return { seed, timeSig: timeSigKey, numBars: bars.length, bars, targets, rests, isCustom, customCode };
}

// Serverless Compact Custom Score Serializer (v1, URL-safe Base64 prefixed with "C1_")
export const DUR_TO_CH = { 3: "3", 4: "4", 6: "6", 8: "8", 9: "9", 12: "c", 18: "i", 24: "o", 36: "w", 48: "Z" };
export const CH_TO_DUR = { "3": 3, "4": 4, "6": 6, "8": 8, "9": 9, "c": 12, "i": 18, "o": 24, "w": 36, "Z": 48 };
export const TS_TO_CODE = {
  "4/4": "44", "3/4": "34", "2/4": "24", "5/4": "54", "6/4": "64", "7/4": "74",
  "6/8": "68", "9/8": "98", "12/8": "128",
};
export const CODE_TO_TS = {
  "44": "4/4", "34": "3/4", "24": "2/4", "54": "5/4", "64": "6/4", "74": "7/4",
  "68": "6/8", "98": "9/8", "128": "12/8",
};

export function encodeCustomScore(timeSigKey, bars, pitchCfg = null) {
  const tsCode = TS_TO_CODE[timeSigKey] || "44";
  let hasAnyPitch = false;
  const barStrs = bars.map(beats =>
    beats.map(events =>
      events.map(ev => {
        const sCh = ev.slot.toString(36);
        const dCh = DUR_TO_CH[ev.dur] || "c";
        let fl = "";
        if (ev.rest) fl += "r";
        if (ev.art === "staccato") fl += "s";
        else if (ev.art === "ghost") fl += "g";
        if (ev.tuplet === "8t") fl += "t";
        else if (ev.tuplet === "4t") fl += "q";
        if (ev.tiedIn) fl += "i";
        if (ev.tiedOut) fl += "o";
        if (ev.slurIn) fl += "u";
        if (ev.slurOut) fl += "v";
        if (!ev.rest && Number.isFinite(ev.midi) && ev.midi >= 23 && ev.midi <= 96) {
          fl += "p" + Math.round(ev.midi).toString(36);
          hasAnyPitch = true;
        }
        return sCh + dCh + fl;
      }).join(".")
    ).join(",")
  );
  let raw = `1:${tsCode}:${barStrs.join("|")}`;
  if (hasAnyPitch || (pitchCfg && pitchCfg.enabled)) {
    const clefCh = (pitchCfg && pitchCfg.clef === "treble") ? "t" : "b";
    const keySafe = String((pitchCfg && pitchCfg.key) || "C").replace(/[^A-Za-z0-9_]/g, "").slice(0, 8) || "C";
    raw += `:p:${clefCh}:${keySafe}`;
  }
  const b64 = btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return "C1_" + b64;
}

export function decodeCustomScore(input) {
  if (!input || typeof input !== "string") return null;
  let code = input.trim();
  let parsedBpm = null;
  if (code.includes("custom=")) {
    try {
      const u = new URL(code.startsWith("http") ? code : "https://x.local/?" + code.replace(/^\?/, ""));
      const c = u.searchParams.get("custom");
      const b = u.searchParams.get("bpm");
      if (c) code = c.trim();
      if (b && Number.isFinite(Number(b))) parsedBpm = Math.max(40, Math.min(180, Math.round(Number(b))));
    } catch (_) {}
  }
  if (!code.startsWith("C1_")) return null;
  try {
    let b64 = code.slice(3).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const raw = atob(b64);
    const parts = raw.split(":");
    const hasPitchMeta = parts.length === 6 && parts[3] === "p";
    if ((parts.length !== 3 && !hasPitchMeta) || parts[0] !== "1") return null;
    const timeSig = CODE_TO_TS[parts[1]];
    if (!timeSig) return null;
    const ts = TIME_SIGS[timeSig];
    const barStrs = parts[2].split("|");
    if (barStrs.length < 1 || barStrs.length > 16) return null;

    let anyNoteMidi = false;
    const bars = [];
    for (const bs of barStrs) {
      const beatStrs = bs.split(",");
      if (beatStrs.length !== ts.beatsPerBar) return null;
      const beats = [];
      let barDur = 0;
      for (const evListStr of beatStrs) {
        if (!evListStr) {
          beats.push([]);
          continue;
        }
        const evs = [];
        let prevEnd = 0;
        for (const tok of evListStr.split(".")) {
          if (tok.length < 2) return null;
          const slot = parseInt(tok[0], 36);
          const dur = CH_TO_DUR[tok[1]];
          if (!Number.isFinite(slot) || slot < 0 || slot >= ts.beatTicks || !dur) return null;
          if (slot < prevEnd) return null;
          const rawFl = tok.slice(2);
          const pIdx = rawFl.indexOf("p");
          const fl = pIdx >= 0 ? rawFl.slice(0, pIdx) : rawFl;
          const parsedMidi = pIdx >= 0 ? parseInt(rawFl.slice(pIdx + 1), 36) : NaN;
          const rest = fl.includes("r");
          const midi = (!rest && Number.isFinite(parsedMidi) && parsedMidi >= 23 && parsedMidi <= 96) ? parsedMidi : null;
          if (midi !== null) anyNoteMidi = true;
          const art = rest ? null : (fl.includes("s") ? "staccato" : (fl.includes("g") ? "ghost" : null));
          const tuplet = fl.includes("t") ? "8t" : (fl.includes("q") ? "4t" : null);
          const tiedIn = !rest && fl.includes("i");
          const tiedOut = !rest && fl.includes("o");
          const slurIn = !rest && !tiedIn && fl.includes("u");
          const slurOut = !rest && !tiedOut && fl.includes("v");
          const evObj = { slot, dur, rest, tuplet, tiedIn, tiedOut, slurIn, slurOut, art };
          if (midi !== null) evObj.midi = midi;
          evs.push(evObj);
          barDur += dur;
          prevEnd = slot + dur;
        }
        beats.push(evs);
      }
      if (barDur !== ts.barTicks) return null;
      bars.push(beats);
    }
    return {
      timeSig,
      bars,
      bpm: parsedBpm,
      code,
      pitchMode: hasPitchMeta || anyNoteMidi,
      pitchClef: (hasPitchMeta && parts[4] === "t") ? "treble" : "bass",
      pitchKey: (hasPitchMeta && parts[5]) ? parts[5] : "C",
    };
  } catch (_) {
    return null;
  }
}

// Self-contained Full Seed Code (v2 — 12-level curriculum generator):
// - Rhythm only: "V2-44-L8T1SG-8B-80-A1B2"
// - Pitch BETA:  "V2-44-L6-4B-90-A1B2-PB-BB-25" (Clef B/T · Resolved Key · Prog AU/25/TT/BD/16/BL/MO)
// - Legacy v1 codes (without "V2-" prefix) are recognized and flagged { legacyV1: true } so UI shows a friendly notice.
export const SEED_SCHEMA_VERSION = 2;
export const DAILY_V2_CUTOVER_DATE = "2026-12-04";

const PROG_TO_CODE = {
  "auto": "AU", "ii-V-I": "25", "tritone": "TT", "backdoor": "BD",
  "I-vi-ii-V": "16", "blues": "BL", "modal": "MO",
};
const CODE_TO_PROG = Object.fromEntries(Object.entries(PROG_TO_CODE).map(([k, v]) => [v, k]));
const CODE_TO_KEY = {
  C: "C", F: "F", BB: "Bb", EB: "Eb", AB: "Ab", DB: "Db", GB: "Gb", CB: "Cb",
  G: "G", D: "D", A: "A", E: "E", B: "B", FS: "Fs", CS: "Cs",
  DM: "Dm", GM: "Gm", CM: "Cm", FM: "Fm", BBM: "Bbm", EBM: "Ebm", ABM: "Abm",
  AM: "Am", EM: "Em", BM: "Bm", FSM: "Fsm", CSM: "Csm", GSM: "Gsm", DSM: "Dsm", ASM: "Asm",
  RND: "RND",
};

export function encodeFullSeedCode(cfg) {
  const tsCode = TS_TO_CODE[cfg.timeSig] || "44";
  const ts = TIME_SIGS[cfg.timeSig] || TIME_SIGS["4/4"];
  const lvId = Math.max(1, Math.min(MAX_LEVEL, Math.round(Number(cfg.level) || 1)));
  const effTri = (!ts.compound && lvId >= MIN_TRIPLET_LEVEL) ? (Number(cfg.tripletMode) || 0) : 0;
  const tTag = effTri === 2 ? "T2" : (effTri === 1 ? "T1" : "");
  const flags = `${tTag}${cfg.staccatoOn ? "S" : ""}${cfg.ghostOn ? "G" : ""}`;
  const hex = (Number(cfg.seed) >>> 0).toString(16).toUpperCase().padStart(4, "0");
  let out = `V2-${tsCode}-L${lvId}${flags}-${cfg.numBars}B-${Math.round(cfg.bpm)}-${hex}`;
  if (cfg.pitchMode) {
    const clefCode = cfg.pitchClef === "treble" ? "T" : "B";
    const keyCode = String(cfg.pitchKey || "Bb").toUpperCase();
    const progCode = PROG_TO_CODE[cfg.pitchProg] || "AU";
    out += `-P${clefCode}-${keyCode}-${progCode}`;
  }
  return out;
}

export function decodeFullSeedCode(raw) {
  if (!raw || typeof raw !== "string") return null;
  const s = raw.trim().replace(/^seed\s*/i, "").replace(/^#/, "").toUpperCase();
  const m = s.match(/^(V2-)?(44|34|24|54|64|74|68|98|128)-L(1[0-2]|[1-9])(T[12])?(S)?(G)?-(\d{1,2})B-(\d{2,3})-([0-9A-F]{1,8})(?:-P([BT])-([A-Z]{1,3})-([A-Z0-9]{2}))?$/);
  if (!m) return null;
  const isV2 = m[1] === "V2-";
  const timeSig = CODE_TO_TS[m[2]];
  const level = Number(m[3]);
  const tripletMode = m[4] === "T2" ? 2 : (m[4] === "T1" ? 1 : 0);
  const staccatoOn = Boolean(m[5]);
  const ghostOn = Boolean(m[6]);
  const numBars = Number(m[7]);
  const bpm = Number(m[8]);
  const seed = parseInt(m[9], 16);
  if (!timeSig || !BAR_OPTIONS.includes(numBars) || bpm < 40 || bpm > 180 || !Number.isFinite(seed) || seed <= 0) {
    return null;
  }
  if (!isV2) {
    // Legacy v1 (6-level generator) seed code — no longer reproducible identically under v2 12-level engine
    return { legacyV1: true, version: 1, raw: s, timeSig, level, numBars, bpm, seed };
  }
  const pitchMode = Boolean(m[10]);
  const pitchClef = m[10] === "T" ? "treble" : "bass";
  const pitchKey = m[11] ? (CODE_TO_KEY[m[11]] || "Bb") : null;
  const pitchProg = m[12] ? (CODE_TO_PROG[m[12]] || "auto") : null;
  return {
    version: 2,
    legacyV1: false,
    timeSig, level, tripletMode, staccatoOn, ghostOn, numBars, bpm, seed,
    pitchMode, pitchClef, pitchKey, pitchProg,
  };
}

// Deterministic Daily Challenge (same 8-bar score worldwide per calendar date YYYY-MM-DD)
export function getTodayDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function hashDateSeed(dateStr, isPlus = false) {
  let h = 2166136261 >>> 0;
  const s = (isPlus ? "RSR-DAILY-PLUS-" : "RSR-DAILY-") + dateStr;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return 0x1000 + (h % 0xEFFF);
}

export function getDailyChallengeSpec(dateStr = null, isPlus = false) {
  const ds = (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) ? dateStr : getTodayDateStr();
  const [y, m, d] = ds.split("-").map(Number);
  const dow = new Date(y, m - 1, d).getDay(); // 0=Sun..6=Sat
  // Preserve 2026-12-05 (and earlier) schedule so existing leaderboard records stay 100% fair;
  // new separated schedule (Daily Lv4–8 / Daily+ Lv7–11) activates cleanly from 2026-12-06.
  if (ds <= "2026-12-05") {
    const legacyStd = [
      { timeSig: "4/4", level: 7,  bpm: 70, tripletMode: 0, staccatoOn: true,  ghostOn: false }, // Sun
      { timeSig: "4/4", level: 5,  bpm: 75, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Mon
      { timeSig: "4/4", level: 6,  bpm: 75, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Tue
      { timeSig: "4/4", level: 7,  bpm: 70, tripletMode: 0, staccatoOn: true,  ghostOn: false }, // Wed
      { timeSig: "4/4", level: 8,  bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Thu
      { timeSig: "4/4", level: 9,  bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: true  }, // Fri
      { timeSig: "4/4", level: 10, bpm: 65, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Sat
    ];
    const legacyPlus = [
      { timeSig: "3/4", level: 7,  bpm: 70, tripletMode: 0, staccatoOn: true,  ghostOn: false }, // Sun
      { timeSig: "2/4", level: 7,  bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Mon
      { timeSig: "6/8", level: 7,  bpm: 60, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Tue
      { timeSig: "5/4", level: 8,  bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Wed
      { timeSig: "3/4", level: 9,  bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Thu
      { timeSig: "6/8", level: 9,  bpm: 60, tripletMode: 0, staccatoOn: true,  ghostOn: false }, // Fri
      { timeSig: "5/4", level: 10, bpm: 65, tripletMode: 0, staccatoOn: false, ghostOn: true  }, // Sat
    ];
    return {
      dateStr: ds,
      isPlus: Boolean(isPlus),
      numBars: 8,
      seed: hashDateSeed(ds, isPlus),
      ...(isPlus ? legacyPlus : legacyStd)[dow],
    };
  }
  // Standard Daily (2026-12-06+): approachable 4/4 everyday warm-up (Lv4–8, no 16ths/triplets; raise BPM for bonus)
  const stdSchedule = [
    { timeSig: "4/4", level: 6, bpm: 70, tripletMode: 0, staccatoOn: true,  ghostOn: false }, // Sun
    { timeSig: "4/4", level: 4, bpm: 75, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Mon
    { timeSig: "4/4", level: 5, bpm: 75, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Tue
    { timeSig: "4/4", level: 6, bpm: 70, tripletMode: 0, staccatoOn: true,  ghostOn: false }, // Wed
    { timeSig: "4/4", level: 7, bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Thu
    { timeSig: "4/4", level: 8, bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: true  }, // Fri
    { timeSig: "4/4", level: 8, bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Sat
  ];
  // Daily+ (v2 12-level): advanced odd/compound-meter challenge (Lv7–11 across 3/4, 2/4, 5/4, 6/8)
  const plusSchedule = [
    { timeSig: "3/4", level: 8,  bpm: 70, tripletMode: 0, staccatoOn: true,  ghostOn: false }, // Sun
    { timeSig: "2/4", level: 7,  bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Mon
    { timeSig: "6/8", level: 7,  bpm: 60, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Tue
    { timeSig: "5/4", level: 8,  bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Wed
    { timeSig: "3/4", level: 9,  bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false }, // Thu
    { timeSig: "6/8", level: 10, bpm: 60, tripletMode: 0, staccatoOn: true,  ghostOn: false }, // Fri
    { timeSig: "5/4", level: 11, bpm: 65, tripletMode: 0, staccatoOn: false, ghostOn: true  }, // Sat
  ];
  const picked = (isPlus ? plusSchedule : stdSchedule)[dow];
  return {
    dateStr: ds,
    isPlus: Boolean(isPlus),
    numBars: 8,
    seed: hashDateSeed(ds, isPlus),
    ...picked,
  };
}

function focusCellMultiplier(cells, bt, barIdx, focusSpec, isCompound) {
  if (!focusSpec) return 1;
  const flat = cells.flat();
  const target = focusSpec.target || null;
  let mul = 1;

  if (target && !isCompound) {
    const hasE = flat.some((ev) => !ev[2] && ev[0] === 3);
    const hasA = flat.some((ev) => !ev[2] && ev[0] === 9);
    const hasAnd = flat.some((ev) => !ev[2] && ev[0] === 6);
    const hasOffAnd = cells.some((c) => {
      const hasHitAnd = c.some((ev) => !ev[2] && ev[0] === 6);
      const startsRestOrEmpty = c.length === 0 || (c[0][0] === 0 && c[0][2]) || c[0][0] > 0;
      return hasHitAnd && startsRestOrEmpty;
    });
    const hasTri = flat.some((ev) => Boolean(ev[3]));
    const hasRest = flat.some((ev) => ev[2]);
    const hasNote = flat.some((ev) => !ev[2]);
    const hasMixedRest = hasRest && hasNote;
    const hasBeatOnly = hasNote && flat.every((ev) => ev[2] || ev[0] === 0);

    if (target === "e") mul *= hasE ? 5.2 : 0.30;
    else if (target === "a") mul *= hasA ? 5.2 : 0.30;
    else if (target === "and") mul *= hasOffAnd ? 6.0 : (hasAnd ? 3.8 : 0.30);
    else if (target === "tri") mul *= hasTri ? 5.8 : 0.28;
    else if (target === "rest") mul *= hasMixedRest ? 5.5 : (hasRest ? 3.4 : 0.32);
    else if (target === "beat") mul *= hasBeatOnly ? 3.2 : 0.45;
  } else if (target === "rest") {
    const hasRest = flat.some((ev) => ev[2]);
    mul *= hasRest ? 4.2 : 0.35;
  }

  // Reinforce a specific beat inside the bar (0..3)
  if (Number.isInteger(focusSpec.beat) && focusSpec.beat >= 0) {
    const fBt = focusSpec.beat;
    if (bt === fBt) {
      const hasActive = flat.some((ev) => !ev[2]);
      const isBusy = flat.length >= 2;
      mul *= (hasActive ? (isBusy ? 3.4 : 2.0) : 0.35);
    } else if (bt < fBt && bt + cells.length > fBt) {
      // Avoid multi-beat holds that completely skip attacking the weak beat
      const covered = cells[fBt - bt];
      if (!covered || covered.length === 0) mul *= 0.15;
    }
  }

  // Reinforce a specific bar position in every 4-bar phrase (0=Entry, 3=Turnaround)
  if (Number.isInteger(focusSpec.bar4) && focusSpec.bar4 >= 0) {
    const isTargetBar = (((barIdx % 4) + 4) % 4) === focusSpec.bar4;
    if (isTargetBar) {
      const isActivePattern = flat.length >= 2 || flat.some((ev) => ev[2]);
      mul *= isActivePattern ? 2.2 : 0.55;
    }
  }

  return mul;
}

function countFocusHits(built, focusSpec) {
  if (!focusSpec || !focusSpec.target) return 999;
  const tgt = focusSpec.target;
  if (tgt === "rest") return (built.rests || []).length;
  let n = 0;
  for (const t of (built.targets || [])) {
    if (tgt === "tri" && t.tuplet) n++;
    else if (tgt === "e" && !t.tuplet && t.slotInBeat === 3) n++;
    else if (tgt === "a" && !t.tuplet && t.slotInBeat === 9) n++;
    else if (tgt === "and" && !t.tuplet && t.slotInBeat === 6) n++;
    else if (tgt === "beat" && !t.tuplet && t.slotInBeat === 0) n++;
  }
  return n;
}

function cellPatternKey(cells) {
  return cells.map((c) => c.map((ev) => `${ev[0]}:${ev[1]}:${ev[2] ? "r" : "n"}:${ev[3] || ""}`).join(",")).join("|");
}

function isPlainBasicCell(cells) {
  if (patternIsAllRest(cells)) return true;
  if (cells.length === 1 && cells[0].length === 1 && cells[0][0][0] === 0 && !cells[0][0][3]) return true;
  if (cells.length >= 2 && cells[0].length === 1 && cells[0][0][0] === 0 && cells.slice(1).every((c) => c.length === 0)) return true;
  return false;
}

function isOff8RestPattern(cells) {
  if (cells.length !== 1 || cells[0].length !== 2) return false;
  const [a, b] = cells[0];
  return a[0] === 0 && a[1] === 6 && b[0] === 6 && b[1] === 6 && !a[3] && !b[3] && (a[2] !== b[2]);
}

function patternStartsWithRest(cells) {
  return Boolean(cells.length > 0 && cells[0].length > 0 && cells[0][0][2]);
}

function patternEndState(cells) {
  if (!cells.length) return "hit";
  const lastBeat = cells[cells.length - 1];
  if (!lastBeat.length) return "tie"; // multi-beat sustain carry
  const lastEv = lastBeat[lastBeat.length - 1];
  return lastEv[2] ? "rest" : "hit";
}

function barSignature(bar) {
  return bar.map((bt) => bt.map((ev) => `${ev.slot}:${ev.dur}:${ev.rest ? "r" : "n"}:${ev.tuplet || ""}:${ev.tiedIn ? "i" : ""}${ev.tiedOut ? "o" : ""}`).join(",")).join("/");
}

function countBarOff8Rests(bar) {
  let n = 0;
  for (const bt of bar) {
    if (bt.length === 2 && bt[0].slot === 0 && bt[0].dur === 6 && bt[1].slot === 6 && bt[1].dur === 6 && !bt[0].tuplet && !bt[1].tuplet && bt[0].rest !== bt[1].rest) {
      n += 1;
    }
  }
  return n;
}

export function generatePhrase(numBars, level, tripletMode = 0, timeSigKey = "4/4", forcedSeed = null, staccatoOn = false, ghostOn = false, motific = false, focusSpec = null) {
  const ts = TIME_SIGS[timeSigKey] || TIME_SIGS["4/4"];
  const lvSpec = getLevelSpec(level);
  const lvId = lvSpec.id;
  const rules = lvSpec.transitionRules || {};
  const tMode = (typeof tripletMode === "boolean") ? (tripletMode ? 2 : 0) : (Number(tripletMode) || 0);
  const activeTriMode = (!ts.compound && lvId >= MIN_TRIPLET_LEVEL) ? tMode : 0;
  const seed = forcedSeed ?? (0x1000 + Math.floor(Math.random() * 0xEFFF));
  const rand = mulberry32(seed);

  let triPool = [];
  if (activeTriMode === 1) {
    // 8th-note triplets only (exclude 2-beat quarter-note triplets "4t")
    triPool = lvSpec.tripletPool.filter(([cells]) => !cells.some(c => c.some(ev => ev[3] === "4t")));
  } else if (activeTriMode === 2) {
    // 8th-note triplets + 2-beat quarter-note triplets ("4t", slightly boosted weight so they appear reliably)
    triPool = lvSpec.tripletPool.map(([cells, w, starts]) => {
      const is4t = cells.some(c => c.some(ev => ev[3] === "4t"));
      return [cells, is4t ? Math.max(w, 2.3) : w, starts];
    });
  }
  const basePool = ts.compound
    ? (COMPOUND68_POOLS[lvSpec.compound68Level] || COMPOUND68_POOLS[1])
    : lvSpec.patternPool;
  const pool = (!ts.compound && activeTriMode > 0) ? [...basePool, ...triPool] : basePool;
  const tieProb = lvSpec.tieProb || 0;

  // Proportional transition limits scaled to beatsPerBar (prevents over-pruning in 2/4 or 3/4)
  const maxConsecFullRests = Math.max(1, Math.round(ts.beatsPerBar * (rules.maxConsecRestRatio ?? 0.25)));
  const maxHeteroCells = Math.max(1, Math.round(ts.beatsPerBar * (rules.maxHeteroRatio ?? 0.75)));
  const maxOff8RestsPerBar = (!ts.compound && Number.isFinite(rules.maxOff8RestRatio))
    ? Math.max(1, Math.round(ts.beatsPerBar * rules.maxOff8RestRatio))
    : null;
  const afterRestBlankWeight = Number.isFinite(rules.afterRestBlankWeight) ? rules.afterRestBlankWeight : 0.42;

  let bestBars = [];
  let bestTargets = [];
  let bestRests = [];
  let bestMotifMap = null;
  let bestFocusScore = -1;
  let bestBandErr = Infinity;
  let bestCenterErr = Infinity;
  let validBandCount = 0;
  let totalFallbacks = 0;
  let totalBeatPicks = 0;

  // Meter-adjusted target difficulty band (keeps adjacent level inversion ~10–15% while preserving full in-band variety)
  const meterOffset = ts.compound
    ? null
    : (timeSigKey === "3/4" ? -2.0
      : (timeSigKey === "2/4" ? (lvId <= 3 ? -7.0 : -3.5)
        : (timeSigKey === "5/4" ? 1.5
          : (timeSigKey === "6/4" ? 2.0
            : (timeSigKey === "7/4" ? 3.0 : 0)))));
  const useDiffBand = Boolean(
    meterOffset !== null && !focusSpec && activeTriMode === 0 && !staccatoOn && !ghostOn &&
    numBars >= 4 && Array.isArray(lvSpec.diffBand)
  );
  const bandMin = useDiffBand ? (lvSpec.diffBand[0] + meterOffset) : 0;
  const bandMax = useDiffBand ? (lvSpec.diffBand[1] + meterOffset) : 100;
  const bandMid = (bandMin + bandMax) * 0.5;
  const MAX_BAND_CANDS = 6;

  // Lightweight level-signature presence check (ensures e.g. Lv2 has rests, Lv5 has dot4+8, Lv7 has ties)
  const hasLevelSignature = (phraseBars) => {
    let hasRest = false, hasDot4 = false, hasOff8Rest = false, hasTie = false, has16 = false;
    for (const bar of phraseBars) {
      for (const bt of bar) {
        for (const ev of bt) {
          if (ev.rest) {
            hasRest = true;
            if (ev.dur === 6) hasOff8Rest = true;
          } else {
            if (ev.dur === 18) hasDot4 = true;
            if (ev.tiedIn) hasTie = true;
            if (ev.dur === 3 || (ev.slot % 6 !== 0)) has16 = true;
          }
        }
      }
    }
    if (lvId === 2) return hasRest;
    if (lvId === 5) return hasDot4;
    if (lvId === 6) return hasOff8Rest;
    if (lvId === 7) return hasTie;
    if (lvId >= 9) return has16;
    return true;
  };

  const cloneBar = (bar) => bar.map(beat => beat.map(ev => ({ ...ev })));

  const applyWithinBarTies = (beats, startBt = 1) => {
    if (tieProb <= 0) return;
    for (let bt = Math.max(1, startBt); bt < ts.beatsPerBar; bt++) {
      if (focusSpec && Number.isInteger(focusSpec.beat) && bt === focusSpec.beat) continue;
      if (!beats[bt - 1].length || !beats[bt].length) continue;
      const prevEv = beats[bt - 1][beats[bt - 1].length - 1];
      const currEv = beats[bt][0];
      if (
        !prevEv.rest && !currEv.rest && !prevEv.tiedIn &&
        !prevEv.tuplet && !currEv.tuplet &&
        prevEv.slot + prevEv.dur === ts.beatTicks && currEv.slot === 0 &&
        rand() < tieProb
      ) {
        prevEv.tiedOut = true;
        currEv.tiedIn = true;
      }
    }
  };

  // Pick a cell using the 3 transition rules + soft blank weights + graceful fallback tracking
  const pickNextCell = (state, bt, rem, preferCadence, barIdx) => {
    totalBeatPicks += 1;
    const baseCands = pool.filter(([cells, _w, starts]) =>
      cells.length <= rem &&
      beatStartAllowed(cells, starts, bt, ts.beatsPerBar, ts.compound)
    );
    const filtered = baseCands.filter(([cells]) => {
      const isAllRest = patternIsAllRest(cells);
      // Rule 2: proportional consecutive full-beat rest limit + no 100%-silent bar
      if (isAllRest) {
        if (state.consecFullRests >= maxConsecFullRests) return false;
        if (state.allRestSoFar && cells.length === rem) return false;
      }
      // Rule 3a: proportional Lv6/Lv7 off-beat 8th-rest cap per bar
      if (maxOff8RestsPerBar !== null && isOff8RestPattern(cells) && state.off8RestCount >= maxOff8RestsPerBar) {
        return false;
      }
      // Rule 3b: proportional distinct heterogeneous cell cap per bar
      if (!isPlainBasicCell(cells)) {
        const key = cellPatternKey(cells);
        if (!state.usedHeteroKeys.has(key) && state.usedHeteroKeys.size >= maxHeteroCells) {
          return false;
        }
      }
      return true;
    });

    let cands = filtered;
    if (!cands.length) {
      totalFallbacks += 1;
      // Graceful fallback: relax hetero cap first while preserving length & off8Rest cap if possible
      const relaxed = baseCands.filter(([cells]) =>
        !(patternIsAllRest(cells) && state.allRestSoFar && cells.length === rem) &&
        !(maxOff8RestsPerBar !== null && isOff8RestPattern(cells) && state.off8RestCount >= maxOff8RestsPerBar)
      );
      cands = relaxed.length ? relaxed : baseCands;
    }

    const weights = cands.map(([cells, w]) => {
      let ww = w;
      // Rule 1: prev beat end state (soft weighting on blanks/re-entries instead of hard bans)
      if (state.prevEndState === "rest") {
        if (patternStartsWithRest(cells)) ww *= afterRestBlankWeight;
        else ww *= 1.15;
      } else if (state.prevEndState === "tie") {
        if (patternStartsWithRest(cells)) ww *= 0.80;
        else ww *= 1.08;
      }
      if (preferCadence && bt >= Math.floor(ts.beatsPerBar / 2)) {
        // Cadence bar ending: favor longer breathing notes (quarter/half) over busy 16ths
        const maxDur = Math.max(...cells.flat().map(ev => ev[1]));
        if (maxDur >= 12) ww *= 2.4;
        else if (maxDur <= 3) ww *= 0.35;
      }
      if (focusSpec) {
        ww *= focusCellMultiplier(cells, bt, barIdx, focusSpec, ts.compound);
      }
      return Math.max(0.01, ww);
    });

    const totalW = weights.reduce((s, w) => s + w, 0);
    let r = rand() * totalW;
    let chosen = cands[0][0];
    for (let ci = 0; ci < cands.length; ci++) {
      r -= weights[ci];
      if (r <= 0) { chosen = cands[ci][0]; break; }
    }
    return chosen;
  };

  // Build one random rhythm bar (optionally preferring cadential longer-note endings or weakness focus)
  const buildRandomBar = (preferCadence, flagsRef, barIdx = 0) => {
    const beats = [];
    const state = {
      prevEndState: "hit",
      consecFullRests: 0,
      allRestSoFar: true,
      usedHeteroKeys: new Set(),
      off8RestCount: 0,
    };
    while (beats.length < ts.beatsPerBar) {
      const bt = beats.length;
      const rem = ts.beatsPerBar - bt;
      const chosen = pickNextCell(state, bt, rem, preferCadence, barIdx);
      for (const cell of chosen) {
        beats.push(cell.map(([slot, dur, rest, tuplet]) => {
          if (tuplet) flagsRef.hasTriplet = true;
          if (tuplet === "4t") flagsRef.hasQuarterTriplet = true;
          return { slot, dur, rest, tuplet: tuplet || null, tiedIn: false, tiedOut: false, art: null };
        }));
      }
      const isAllRest = patternIsAllRest(chosen);
      state.prevEndState = patternEndState(chosen);
      state.consecFullRests = isAllRest ? (state.consecFullRests + chosen.length) : 0;
      if (!isAllRest) state.allRestSoFar = false;
      if (!isPlainBasicCell(chosen)) state.usedHeteroKeys.add(cellPatternKey(chosen));
      if (isOff8RestPattern(chosen)) state.off8RestCount += 1;
    }
    applyWithinBarTies(beats, 1);
    return beats;
  };

  // Build a fresh bar preferring a different signature from avoidSig (prevents A===B in AABB/ABAB')
  const buildDistinctBar = (preferCadence, flagsRef, barIdx, avoidSig) => {
    let bar = buildRandomBar(preferCadence, flagsRef, barIdx);
    if (!avoidSig) return bar;
    for (let tries = 0; tries < 5 && barSignature(bar) === avoidSig; tries++) {
      bar = buildRandomBar(preferCadence, flagsRef, barIdx);
    }
    return bar;
  };

  // Motific / Template Tail Variation: keep the bar's opening head verbatim, vary only the tail beats!
  const varyBarTail = (baseBar, flagsRef, preferCadence = false, barIdx = 0) => {
    const out = cloneBar(baseBar);
    const minSplit = Math.max(1, Math.floor(ts.beatsPerBar / 2));
    let splitBt = -1;
    for (let bt = minSplit; bt < ts.beatsPerBar; bt++) {
      if (out[bt].length > 0 && !out[bt][0].tiedIn) {
        splitBt = bt;
        break;
      }
    }
    if (splitBt === -1) return buildRandomBar(preferCadence, flagsRef, barIdx);
    // Clean any tie leading into the replaced tail
    if (splitBt > 0 && out[splitBt - 1].length) {
      out[splitBt - 1][out[splitBt - 1].length - 1].tiedOut = false;
    }
    out.length = splitBt;

    // Seed transition state from the preserved head beats (correctly handling empty sustain/rest carry beats!)
    const headIsAllRest = out.every((bt) => bt.every((e) => e.rest));
    let lastNonEmpty = null;
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].length > 0) { lastNonEmpty = out[i]; break; }
    }
    const headLast = splitBt > 0 ? out[splitBt - 1] : [];
    const headEndState = !headLast.length
      ? (lastNonEmpty && lastNonEmpty[lastNonEmpty.length - 1].rest ? "rest" : "tie")
      : (headLast[headLast.length - 1].rest ? "rest" : "hit");
    let consecR = 0;
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].length > 0) {
        if (out[i].every((e) => e.rest)) consecR += 1;
        else break;
      } else if (lastNonEmpty && lastNonEmpty.every((e) => e.rest)) {
        consecR += 1;
      } else {
        break;
      }
    }
    const state = {
      prevEndState: headEndState,
      consecFullRests: consecR,
      allRestSoFar: headIsAllRest,
      usedHeteroKeys: new Set(),
      off8RestCount: countBarOff8Rests(out),
    };
    while (out.length < ts.beatsPerBar) {
      const bt = out.length;
      const rem = ts.beatsPerBar - bt;
      const chosen = pickNextCell(state, bt, rem, preferCadence, barIdx);
      for (const cell of chosen) {
        out.push(cell.map(([slot, dur, rest, tuplet]) => {
          if (tuplet) flagsRef.hasTriplet = true;
          if (tuplet === "4t") flagsRef.hasQuarterTriplet = true;
          return { slot, dur, rest, tuplet: tuplet || null, tiedIn: false, tiedOut: false, art: null };
        }));
      }
      const isAllRest = patternIsAllRest(chosen);
      state.prevEndState = patternEndState(chosen);
      state.consecFullRests = isAllRest ? (state.consecFullRests + chosen.length) : 0;
      if (!isAllRest) state.allRestSoFar = false;
      if (!isPlainBasicCell(chosen)) state.usedHeteroKeys.add(cellPatternKey(chosen));
      if (isOff8RestPattern(chosen)) state.off8RestCount += 1;
    }
    applyWithinBarTies(out, splitBt);
    return out;
  };

  // Vary tail while strongly preferring an actual change from baseBar (avoids back-to-back photocopies)
  const varyBarTailDistinct = (baseBar, flagsRef, preferCadence = false, barIdx = 0) => {
    const baseSig = barSignature(baseBar);
    let out = varyBarTail(baseBar, flagsRef, preferCadence, barIdx);
    for (let tries = 0; tries < 5 && barSignature(out) === baseSig; tries++) {
      out = varyBarTail(baseBar, flagsRef, preferCadence, barIdx);
    }
    if (barSignature(out) === baseSig) {
      out = buildDistinctBar(preferCadence, flagsRef, barIdx, baseSig);
    }
    return out;
  };

  const tplPool = Array.isArray(lvSpec.phraseTemplates) && lvSpec.phraseTemplates.length
    ? lvSpec.phraseTemplates
    : [[lvSpec.phraseTemplate || "ABCD", 1]];

  const pickSectionTemplate = () => {
    const sum = tplPool.reduce((s, [, w]) => s + w, 0);
    let r = rand() * sum;
    for (const [name, w] of tplPool) {
      r -= w;
      if (r <= 0) return name;
    }
    return tplPool[0][0];
  };

  for (let attempt = 0; attempt < 40; attempt++) {
    const bars = [];
    const motifMap = [];
    const flagsRef = { hasTriplet: false, hasQuarterTriplet: false };
    let hasStaccato = false;
    let hasGhost = false;
    const useMotific = Boolean(motific && numBars >= 4 && !focusSpec);
    let secTpl = "ABCD";

    for (let b = 0; b < numBars; b++) {
      let beats;
      let mInfo = null;
      const secStart = Math.floor(b / 4) * 4;
      const off = b - secStart;
      if (off === 0 && !useMotific && !focusSpec) {
        secTpl = pickSectionTemplate();
      }
      if (useMotific) {
        // Pitch Sight-Reading 8-bar Real Book song form architecture (preserved as-is):
        // [0: M1] [1: M2] [2: M1' tail-var] [3: Half-Cadence]
        // [4: M1 exact return!] [5: M2/M2' return!] [6: M1'' var] [7: Full-Cadence]
        const mSecStart = Math.floor(b / 8) * 8;
        const mOff = b - mSecStart;
        if (mOff === 0 || mOff === 1) {
          beats = buildRandomBar(false, flagsRef, b);
          mInfo = { role: mOff === 0 ? "M1" : "M2", srcBar: b, exact: true };
        } else if (mOff === 2) {
          beats = varyBarTail(bars[mSecStart], flagsRef, false, b);
          mInfo = { role: "M1_VAR", srcBar: mSecStart, exact: false };
        } else if (mOff === 3) {
          beats = buildRandomBar(true, flagsRef, b);
          mInfo = { role: "CADENCE", srcBar: null, exact: false };
        } else if (mOff === 4) {
          beats = cloneBar(bars[mSecStart]);
          mInfo = { role: "M1_REP", srcBar: mSecStart, exact: true };
        } else if (mOff === 5) {
          const exactM2 = rand() < 0.55;
          beats = exactM2 ? cloneBar(bars[mSecStart + 1]) : varyBarTail(bars[mSecStart + 1], flagsRef, false, b);
          mInfo = { role: exactM2 ? "M2_REP" : "M2_VAR", srcBar: mSecStart + 1, exact: exactM2 };
        } else if (mOff === 6) {
          beats = varyBarTail(bars[mSecStart], flagsRef, false, b);
          mInfo = { role: "M1_VAR2", srcBar: mSecStart, exact: false };
        } else {
          beats = buildRandomBar(true, flagsRef, b);
          mInfo = { role: "CADENCE_END", srcBar: null, exact: false };
        }
      } else if (focusSpec || secTpl === "ABCD") {
        // Free ABCD (or Weakness Focus Drill): each bar freshly drawn, cadence breath on 4th bar
        const isCadence = (off === 3);
        const prevSig = b > 0 ? barSignature(bars[b - 1]) : null;
        beats = buildDistinctBar(isCadence, flagsRef, b, prevSig);
      } else {
        // Organic 4-bar phrase forms: each 4-bar section picks a musical form (AA'BC, ABAC, ABA'C, ABAB', AA'BB', ABBC', ABCA', AA'AB)
        if (secTpl === "AA'BC") {
          if (off === 0) {
            const prevSecSig = secStart > 0 ? barSignature(bars[secStart - 4]) : null;
            beats = buildDistinctBar(false, flagsRef, b, prevSecSig);
          } else if (off === 1) {
            beats = varyBarTailDistinct(bars[secStart], flagsRef, false, b);
          } else if (off === 2) {
            beats = buildDistinctBar(false, flagsRef, b, barSignature(bars[secStart + 1]));
          } else {
            beats = buildDistinctBar(true, flagsRef, b, barSignature(bars[secStart + 2]));
          }
        } else if (secTpl === "AA'BB'") {
          if (off === 0) {
            const prevSecSig = secStart > 0 ? barSignature(bars[secStart - 4]) : null;
            beats = buildDistinctBar(false, flagsRef, b, prevSecSig);
          } else if (off === 1) {
            beats = varyBarTailDistinct(bars[secStart], flagsRef, false, b);
          } else if (off === 2) {
            beats = buildDistinctBar(false, flagsRef, b, barSignature(bars[secStart + 1]));
          } else {
            beats = varyBarTailDistinct(bars[secStart + 2], flagsRef, false, b);
          }
        } else if (secTpl === "ABAC") {
          if (off === 0) {
            const prevSecSig = secStart > 0 ? barSignature(bars[secStart - 4]) : null;
            beats = buildDistinctBar(false, flagsRef, b, prevSecSig);
          } else if (off === 1) {
            beats = buildDistinctBar(false, flagsRef, b, barSignature(bars[secStart]));
          } else if (off === 2) {
            beats = cloneBar(bars[secStart]);
          } else {
            beats = buildDistinctBar(true, flagsRef, b, barSignature(bars[secStart + 1]));
          }
        } else if (secTpl === "ABA'C") {
          if (off === 0) {
            const prevSecSig = secStart > 0 ? barSignature(bars[secStart - 4]) : null;
            beats = buildDistinctBar(false, flagsRef, b, prevSecSig);
          } else if (off === 1) {
            beats = buildDistinctBar(false, flagsRef, b, barSignature(bars[secStart]));
          } else if (off === 2) {
            beats = varyBarTailDistinct(bars[secStart], flagsRef, false, b);
          } else {
            beats = buildDistinctBar(true, flagsRef, b, barSignature(bars[secStart + 2]));
          }
        } else if (secTpl === "ABBC'") {
          if (off === 0) {
            const prevSecSig = secStart > 0 ? barSignature(bars[secStart - 4]) : null;
            beats = buildDistinctBar(false, flagsRef, b, prevSecSig);
          } else if (off === 1) {
            beats = buildDistinctBar(false, flagsRef, b, barSignature(bars[secStart]));
          } else if (off === 2) {
            beats = varyBarTailDistinct(bars[secStart + 1], flagsRef, false, b);
          } else {
            beats = buildDistinctBar(true, flagsRef, b, barSignature(bars[secStart + 2]));
          }
        } else if (secTpl === "ABCA'") {
          if (off === 0) {
            const prevSecSig = secStart > 0 ? barSignature(bars[secStart - 4]) : null;
            beats = buildDistinctBar(false, flagsRef, b, prevSecSig);
          } else if (off === 1) {
            beats = buildDistinctBar(false, flagsRef, b, barSignature(bars[secStart]));
          } else if (off === 2) {
            beats = buildDistinctBar(false, flagsRef, b, barSignature(bars[secStart + 1]));
          } else {
            beats = varyBarTailDistinct(bars[secStart], flagsRef, true, b);
          }
        } else if (secTpl === "ABAB'") {
          if (off === 0) {
            const prevSecSig = secStart > 0 ? barSignature(bars[secStart - 4]) : null;
            beats = buildDistinctBar(false, flagsRef, b, prevSecSig);
          } else if (off === 1) {
            beats = buildDistinctBar(false, flagsRef, b, barSignature(bars[secStart]));
          } else if (off === 2) {
            beats = cloneBar(bars[secStart]);
          } else {
            beats = varyBarTailDistinct(bars[secStart + 1], flagsRef, true, b);
          }
        } else if (secTpl === "AA'AB") {
          if (off === 0) {
            const prevSecSig = secStart > 0 ? barSignature(bars[secStart - 4]) : null;
            beats = buildDistinctBar(false, flagsRef, b, prevSecSig);
          } else if (off === 1) {
            beats = varyBarTailDistinct(bars[secStart], flagsRef, false, b);
          } else if (off === 2) {
            beats = cloneBar(bars[secStart]);
          } else {
            beats = buildDistinctBar(true, flagsRef, b, barSignature(bars[secStart]));
          }
        } else {
          beats = buildRandomBar(off === 3, flagsRef, b);
        }
      }
      motifMap.push(mInfo);

      // Assign optional bass articulations (ghost dead-notes & staccato) on untied notes
      if (staccatoOn || ghostOn) {
        let consecGhost = 0;
        for (let bt = 0; bt < beats.length; bt++) {
          for (const ev of beats[bt]) {
            if (ev.rest || ev.tiedIn || ev.tiedOut) {
              consecGhost = 0;
              continue;
            }
            let assigned = null;
            const isBarDownbeat = (bt === 0 && ev.slot === 0);
            if (ghostOn && !isBarDownbeat && consecGhost < 2) {
              const ghostMaxDur = (lvId <= 3 && !ts.compound) ? 12 : 6;
              if (ev.dur <= ghostMaxDur) {
                const pGhost = ev.dur === 3 ? 0.28 : (ev.slot > 0 ? 0.24 : (lvId <= 3 ? 0.22 : 0.12));
                if (rand() < pGhost) {
                  assigned = "ghost";
                  hasGhost = true;
                  consecGhost += 1;
                }
              }
            }
            if (!assigned) consecGhost = 0;
            if (!assigned && staccatoOn) {
              if (ev.dur === 12 || ev.dur === 18 || ev.dur === 6 || ev.dur === 4) {
                const pStac = (ev.dur === 12 || ev.dur === 18) ? 0.30 : 0.16;
                if (rand() < pStac) {
                  assigned = "staccato";
                  hasStaccato = true;
                }
              }
            }
            ev.art = assigned;
          }
        }
      }

      bars.push(beats);
    }

    const built = buildPhraseFromBars(bars, timeSigKey, seed, false, "");
    const targets = built.targets;
    const rests = built.rests;

    const minTargets = Math.max(2, lvId <= 3 ? numBars : numBars * Math.min(2, ts.beatsPerBar));
    const triOk = activeTriMode === 0
      ? true
      : (activeTriMode === 2 ? flagsRef.hasQuarterTriplet : flagsRef.hasTriplet);
    const focusHits = focusSpec ? countFocusHits(built, focusSpec) : 999;
    const minFocusHits = focusSpec && focusSpec.target ? Math.max(3, Math.ceil(numBars * 1.15)) : 0;
    const focusOk = !focusSpec || focusHits >= minFocusHits;

    const baseValid = (
      targets.length >= minTargets &&
      triOk &&
      focusOk &&
      (!staccatoOn || hasStaccato) &&
      (!ghostOn || hasGhost)
    );

    if (useDiffBand) {
      if (baseValid || bestBars.length === 0) {
        const diff = calcPhraseMetrics(bars, ts).phraseDiff;
        const sigOk = hasLevelSignature(bars);
        const outErr = diff < bandMin ? (bandMin - diff) : (diff > bandMax ? (diff - bandMax) : 0);
        const bandErr = outErr + (sigOk ? 0 : 1.5);
        const centerErr = Math.abs(diff - bandMid);
        if (
          bestBars.length === 0 ||
          bandErr < bestBandErr ||
          (bandErr === bestBandErr && outErr > 0 && centerErr < bestCenterErr)
        ) {
          bestBars = bars;
          bestTargets = targets;
          bestRests = rests;
          bestMotifMap = useMotific ? motifMap : null;
          bestBandErr = bandErr;
          bestCenterErr = centerErr;
        }
        if (baseValid) {
          validBandCount += 1;
          if (bandErr === 0 || validBandCount >= MAX_BAND_CANDS) break;
        }
      }
    } else {
      if (!focusSpec || focusHits > bestFocusScore || bestBars.length === 0) {
        bestBars = bars;
        bestTargets = targets;
        bestRests = rests;
        bestMotifMap = useMotific ? motifMap : null;
        bestFocusScore = focusHits;
      }
      if (baseValid) break;
    }
  }

  return {
    seed,
    timeSig: timeSigKey,
    numBars: bestBars.length,
    bars: bestBars,
    targets: bestTargets,
    rests: bestRests,
    motifMap: bestMotifMap,
    isCustom: false,
    customCode: "",
    genStats: { fallbacks: totalFallbacks, beatPicks: totalBeatPicks },
  };
}


export function getDailyStreak(isPlus = false) {
  try {
    const prefix = isPlus ? "rhythm_practice_dailyplus_" : "rhythm_practice_daily_";
    let streak = 0;
    const d = new Date();
    for (let i = 0; i < 365; i++) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      const key = `${prefix}${y}-${m}-${day}`;
      if (localStorage.getItem(key)) {
        streak++;
      } else if (i > 0) {
        break;
      }
      d.setDate(d.getDate() - 1);
    }
    return streak;
  } catch (_) {
    return 0;
  }
}

export function saveDailyBest(dateStr, acc, tight, isPlus = false) {
  try {
    const prefix = isPlus ? "rhythm_practice_dailyplus_" : "rhythm_practice_daily_";
    const key = `${prefix}${dateStr}`;
    const prev = JSON.parse(localStorage.getItem(key) || "null");
    if (!prev || acc > prev.acc || (acc === prev.acc && tight > prev.tight)) {
      localStorage.setItem(key, JSON.stringify({ acc: Math.round(acc), tight }));
    }
  } catch (_) {}
}

