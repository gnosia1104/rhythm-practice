#!/usr/bin/env node
// Phase 3-0 Safety-Net Verification Suite (Pure Node ESM, zero dependencies)
// Usage:
//   node tests/safety-net.mjs                  # run all assertions + verify seed snapshot
//   node tests/safety-net.mjs --update-snapshot # regenerate tests/seed-snapshot-v1.json

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  app,
  markCurrentSeedDemoHeard,
  isCurrentSeedPractice,
  initIntroCursorState,
  advanceIntroCursorOnValidTake,
  markIntroCursorManualOverride,
} from "../js/state.js";
import {
  TIME_SIGS,
  generatePhrase,
  buildPhraseFromBars,
  encodeCustomScore,
  decodeCustomScore,
  encodeFullSeedCode,
  decodeFullSeedCode,
  getDailyChallengeSpec,
} from "../js/rhythm.js";
import { sanitizeAllEditorTies, insertNoteAtTick, makeDefaultBar } from "../js/editor.js?v=20261205a";
import { detectSlurPitchTransition } from "../js/audio-in.js?v=20261205i";
import { migrateCurriculumState, CURR_REQ_PER_LEVEL } from "../js/home-ui.js";
import {
  ELEMENT_RANKS,
  buildRankedChartSpecForKey,
  buildSlidingRankedPool,
  formatElementModPoolTag,
  computeRankedRpDelta,
} from "../js/ranked-tiers.js";
import { computeRankedRpDelta as computeEdgeRankedRpDelta } from "../supabase/functions/grade-run/_shared/ranked-tiers.js";
import { buildGhostTimeline, buildAiGhostForPhrase, decodeGhostReplayBytes } from "../js/ranked-ghost.js?v=20261205i";
import {
  buildServerChallengeChart,
  regradeRunFromEvents,
  buildServerAiGhost,
} from "../js/replay-grader.js";
import {
  buildServerChallengeChart as buildEdgeChallengeChart,
  regradeRunFromEvents as regradeEdgeRunFromEvents,
} from "../supabase/functions/grade-run/_shared/replay-grader.js";
import {
  MAX_TREND_POINTS,
  computeMovingAverage,
  buildTrendSeries,
  computeCumulativeStoreStats,
  computeTrendSummary,
} from "../js/diagnostics.js?v=20261205c";
import { sanitizeDiagData } from "../js/cloud-sync.js?v=20261205c";
import {
  isCallResponseActive,
  buildCallResponseSchedule,
  getChunkForBar,
  getCallResponsePhaseAt,
  isCallInputBlockedAt,
  isTimelineBarInCall,
  applyCallResponseMode,
} from "../js/drills.js?v=20261205f";
import {
  GRADING_ENGINE_VERSION,
  getRestMuteGraceSec,
  linkRestNeighbors,
  isRestOwnedByEarlyNextNote,
  evaluateRestCompletion,
  getTimingThresholds,
  computeAttackPrecision,
  computeChartMaxInfo,
  computeDetailedScore,
  computeScoreRank,
} from "../js/scoring.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.join(__dirname, "seed-snapshot-v2.json");
const UPDATE_SNAPSHOT = process.argv.includes("--update-snapshot");

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error("   ", err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

// -------------------------------------------------------------------------
// 1. Seed Reproducibility Matrix & Snapshot
// -------------------------------------------------------------------------
const SEED_CASES = [
  { id: "44_lv1_basic",    numBars: 4, level: 1,  tri: 0, ts: "4/4", seed: 0x1A2B, stac: false, ghost: false, motific: false },
  { id: "44_lv2_rests",    numBars: 4, level: 2,  tri: 0, ts: "4/4", seed: 0x2B3C, stac: false, ghost: false, motific: false },
  { id: "44_lv4_8ths",     numBars: 4, level: 4,  tri: 0, ts: "4/4", seed: 0x3C4D, stac: false, ghost: false, motific: false },
  { id: "44_lv6_tri1",     numBars: 4, level: 6,  tri: 1, ts: "4/4", seed: 0x4D5E, stac: false, ghost: false, motific: false },
  { id: "44_lv7_ties",     numBars: 4, level: 7,  tri: 0, ts: "4/4", seed: 0x5E6F, stac: false, ghost: false, motific: false },
  { id: "44_lv8_tri2_sg",  numBars: 8, level: 8,  tri: 2, ts: "4/4", seed: 0x6F7A, stac: true,  ghost: true,  motific: false },
  { id: "44_lv9_16basic",  numBars: 4, level: 9,  tri: 0, ts: "4/4", seed: 0x7A8B, stac: true,  ghost: false, motific: false },
  { id: "44_lv10_dot8",    numBars: 4, level: 10, tri: 0, ts: "4/4", seed: 0x8B9C, stac: false, ghost: false, motific: false },
  { id: "44_lv12_full",    numBars: 8, level: 12, tri: 1, ts: "4/4", seed: 0x9CAD, stac: true,  ghost: true,  motific: false },
  { id: "44_lv8_motific8", numBars: 8, level: 8,  tri: 0, ts: "4/4", seed: 0xADBE, stac: false, ghost: false, motific: true  },
  { id: "34_lv6_basic",    numBars: 4, level: 6,  tri: 0, ts: "3/4", seed: 0xBECF, stac: false, ghost: false, motific: false },
  { id: "24_lv8_tri1",     numBars: 4, level: 8,  tri: 1, ts: "2/4", seed: 0xCFD0, stac: true,  ghost: false, motific: false },
  { id: "54_lv9_ghost",    numBars: 4, level: 9,  tri: 0, ts: "5/4", seed: 0xD0E1, stac: false, ghost: true,  motific: false },
  { id: "68_lv1_basic",    numBars: 4, level: 1,  tri: 0, ts: "6/8", seed: 0xE1F2, stac: false, ghost: false, motific: false },
  { id: "68_lv8_stac",     numBars: 4, level: 8,  tri: 0, ts: "6/8", seed: 0xF213, stac: true,  ghost: false, motific: false },
  { id: "68_lv12_full",    numBars: 8, level: 12, tri: 0, ts: "6/8", seed: 0x1324, stac: true,  ghost: true,  motific: false },
];

function summarizePhrase(p) {
  const canonical = {
    seed: p.seed,
    timeSig: p.timeSig,
    numBars: p.numBars,
    targets: p.targets.map((t) => [t.globalSlot, t.durSlots, t.slotInBeat, t.tuplet || null, t.art || null, Boolean(t.tied)]),
    rests: p.rests.map((r) => [r.globalSlot, r.durSlots]),
  };
  const json = JSON.stringify(canonical);
  const sha256 = crypto.createHash("sha256").update(json).digest("hex").slice(0, 16);
  return {
    sha256,
    targetCount: canonical.targets.length,
    restCount: canonical.rests.length,
    firstTargets: canonical.targets.slice(0, 4),
  };
}

function buildSnapshotObject() {
  const cases = {};
  for (const c of SEED_CASES) {
    const p1 = generatePhrase(c.numBars, c.level, c.tri, c.ts, c.seed, c.stac, c.ghost, c.motific);
    const p2 = generatePhrase(c.numBars, c.level, c.tri, c.ts, c.seed, c.stac, c.ghost, c.motific);
    assert.deepEqual(summarizePhrase(p1), summarizePhrase(p2), `Non-deterministic generation for ${c.id}`);
    cases[c.id] = summarizePhrase(p1);
  }
  return {
    schemaVersion: 2,
    gradingEngineVersion: GRADING_ENGINE_VERSION,
    cases,
  };
}

if (UPDATE_SNAPSHOT) {
  const snap = buildSnapshotObject();
  fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snap, null, 2) + "\n", "utf8");
  console.log(`Updated snapshot: ${SNAPSHOT_PATH} (${Object.keys(snap.cases).length} cases)`);
  process.exit(0);
}

console.log("1. Seed Reproducibility & Codec Tests");
test("Same-seed phrase generation matches v2 12-level snapshot 100%", () => {
  assert.ok(fs.existsSync(SNAPSHOT_PATH), `Missing snapshot file: ${SNAPSHOT_PATH}`);
  const expected = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf8"));
  const actual = buildSnapshotObject();
  assert.deepEqual(actual.cases, expected.cases);
});

test("Full seed code v2 encode/decode round-trip (Lv1–12) & v1 legacy detection", () => {
  const samples = [
    { timeSig: "4/4", level: 8,  tripletMode: 1, staccatoOn: true,  ghostOn: true,  numBars: 8,  bpm: 95,  seed: 0xA1B2, pitchMode: false },
    { timeSig: "6/8", level: 12, tripletMode: 0, staccatoOn: false, ghostOn: true,  numBars: 4,  bpm: 60,  seed: 0x45F0, pitchMode: false },
    { timeSig: "4/4", level: 6,  tripletMode: 0, staccatoOn: false, ghostOn: false, numBars: 4,  bpm: 80,  seed: 0x33C1, pitchMode: true, pitchClef: "bass", pitchKey: "Bb", pitchProg: "ii-V-I" },
    { timeSig: "5/4", level: 10, tripletMode: 2, staccatoOn: true,  ghostOn: false, numBars: 12, bpm: 110, seed: 0x99E2, pitchMode: true, pitchClef: "treble", pitchKey: "Fsm", pitchProg: "blues" },
  ];
  for (const cfg of samples) {
    const code = encodeFullSeedCode(cfg);
    assert.ok(code.startsWith("V2-"), `Expected V2- prefix on ${code}`);
    const decoded = decodeFullSeedCode(code);
    assert.ok(decoded && !decoded.legacyV1, `Failed to decode v2 ${code}`);
    assert.equal(decoded.version, 2);
    assert.equal(decoded.timeSig, cfg.timeSig);
    assert.equal(decoded.level, cfg.level);
    assert.equal(decoded.tripletMode, cfg.tripletMode);
    assert.equal(decoded.staccatoOn, cfg.staccatoOn);
    assert.equal(decoded.ghostOn, cfg.ghostOn);
    assert.equal(decoded.numBars, cfg.numBars);
    assert.equal(decoded.bpm, cfg.bpm);
    assert.equal(decoded.seed, cfg.seed);
    assert.equal(decoded.pitchMode, cfg.pitchMode);
    if (cfg.pitchMode) {
      assert.equal(decoded.pitchClef, cfg.pitchClef);
      assert.equal(decoded.pitchKey, cfg.pitchKey);
      assert.equal(decoded.pitchProg, cfg.pitchProg);
    }
  }
  const legacy = decodeFullSeedCode("44-L4T1SG-8B-80-A1B2");
  assert.ok(legacy && legacy.legacyV1 === true && legacy.version === 1, "Legacy v1 seed must be flagged legacyV1: true");
});

test("Daily & Daily+ challenge specs are deterministic per date", () => {
  const d1 = getDailyChallengeSpec("2026-12-04", false);
  const d2 = getDailyChallengeSpec("2026-12-04", false);
  const dp = getDailyChallengeSpec("2026-12-04", true);
  assert.deepEqual(d1, d2);
  assert.notEqual(d1.seed, dp.seed);
  assert.equal(d1.timeSig, "4/4");
  assert.notEqual(dp.timeSig, "4/4");
});

// -------------------------------------------------------------------------
// 2. Scoring & Timing Invariants
// -------------------------------------------------------------------------
console.log("\n2. Scoring, Timing Window & Rest Violation Tests");

function prepareTimedPhrase(level = 3, bpm = 80, timeSig = "4/4", seed = 0x4242) {
  app.bpm = bpm;
  app.timeSig = timeSig;
  app.inputMode = "KEY";
  app.keyOn = true;
  app.audioOn = false;
  app.midiOn = false;
  app.soundOn = true;
  app.showBeatNums = false;
  app.showCursor = false;
  app.blindGrade = false;
  app.gapClick = "OFF";
  app.fadeBeats = 0;
  app.pitchMode = false;
  app.pitchFreeMode = false;

  const ts = TIME_SIGS[timeSig];
  const clickSec = ts.clickSec(bpm);
  const tickSec = clickSec / ts.clickTicks;
  const countIn = ts.countInClicks * clickSec;
  const phrase = generatePhrase(4, level, 0, timeSig, seed, false, false, false);
  const totalSlots = phrase.numBars * ts.barTicks;

  phrase.targets.forEach((tgt, i) => {
    const next = phrase.targets[i + 1];
    const gapSlots = next
      ? Math.max(0, next.globalSlot - (tgt.globalSlot + tgt.durSlots))
      : Math.max(0, totalSlots - (tgt.globalSlot + tgt.durSlots));
    tgt.timeSec = countIn + tgt.globalSlot * tickSec;
    tgt.durSec = tgt.durSlots * tickSec;
    tgt.endSec = tgt.timeSec + tgt.durSec;
    tgt.hasRestAfter = gapSlots >= 1;
    tgt.restEndSec = tgt.endSec + gapSlots * tickSec;
    tgt.hit = false;
    tgt.errMs = null;
    tgt.sustainDone = false;
    tgt.sustainStatus = null;
    tgt.sustainRatio = null;
    tgt.bleedMs = 0;
  });
  for (const rst of phrase.rests) {
    rst.timeSec = countIn + rst.globalSlot * tickSec;
    rst.durSec = rst.durSlots * tickSec;
    rst.endSec = rst.timeSec + rst.durSec;
    rst.error = false;
    rst.errorKind = null;
    rst.passed = false;
  }
  linkRestNeighbors(phrase.targets, phrase.rests);
  return phrase;
}

test("Exact 0ms hits + clean sustain achieve Max Score and S+ rank", () => {
  const phrase = prepareTimedPhrase(4, 90, "4/4", 0x5151);
  for (const tgt of phrase.targets) {
    tgt.hit = true;
    tgt.errMs = 0;
    tgt.sustainDone = true;
    tgt.sustainStatus = "OK";
    tgt.sustainRatio = 0.95;
  }
  const det = computeDetailedScore(phrase, phrase.targets.length, phrase.targets.length, 0, 0, 0, 0, 0);
  assert.equal(det.noteScore, det.noteMax);
  assert.equal(det.sustainEarned, det.sustainMax);
  assert.equal(det.score, det.maxScore);
  const rank = computeScoreRank({
    hits: phrase.targets.length,
    total: phrase.targets.length,
    score: det.score,
    maxScore: det.maxScore,
    sustainStats: { restErrs: 0 },
    keyExtra: 0,
    audioExtra: 0,
    inputMode: "KEY",
  });
  assert.equal(rank.grade, "S+");
});

test("Attack precision & total score are monotonically non-increasing as error grows", () => {
  const errors = [0, 5, 10, 14, 18, 23, 28, 35, 45, 55, 65, 80, 100, 130, 150];
  for (const bpm of [60, 90, 120, 180]) {
    let prevP = 1.01;
    for (const ms of errors) {
      const p = computeAttackPrecision(ms, bpm);
      assert.ok(p <= prevP + 1e-12, `Precision increased at ${bpm}BPM: ${ms}ms (${p} > ${prevP})`);
      prevP = p;
    }
  }

  let prevScore = Infinity;
  for (const errMs of [0, 8, 16, 28, 42, 60, 85, 120]) {
    const phrase = prepareTimedPhrase(4, 100, "4/4", 0x6262);
    for (const tgt of phrase.targets) {
      tgt.hit = true;
      tgt.errMs = errMs;
      tgt.sustainDone = true;
      tgt.sustainStatus = "OK";
      tgt.sustainRatio = 0.9;
    }
    const det = computeDetailedScore(phrase, phrase.targets.length, phrase.targets.length, 0, 0, 0, 0, 0);
    assert.ok(det.score <= prevScore, `Score increased when error grew to ${errMs}ms (${det.score} > ${prevScore})`);
    prevScore = det.score;
  }
});

test("BPM-adaptive timing windows tighten with BPM and respect ordering & floors", () => {
  const bpms = [40, 60, 75, 90, 120, 150, 180];
  let prev = null;
  for (const bpm of bpms) {
    const tw = getTimingThresholds(bpm);
    assert.ok(tw.pPlus < tw.tight && tw.tight < tw.good && tw.good < tw.ok, `Bad threshold ordering at ${bpm}BPM`);
    assert.ok(tw.pPlus >= 12 && tw.tight >= 22 && tw.good >= 38 && tw.ok >= 50, `Floor violated at ${bpm}BPM`);
    if (prev) {
      assert.ok(tw.pPlus <= prev.pPlus && tw.tight <= prev.tight && tw.good <= prev.good && tw.ok <= prev.ok,
        `Window widened from ${prev.bpm} to ${bpm}BPM`);
    }
    prev = { ...tw, bpm };
  }
  const slow = getTimingThresholds(60);
  const fast = getTimingThresholds(180);
  assert.ok(fast.tight < slow.tight && fast.ok < slow.ok, "180 BPM must be strictly tighter than 60 BPM");
});

test("Rest violations strictly penalize score and block S+ rank", () => {
  const cleanPhrase = prepareTimedPhrase(3, 80, "4/4", 0x7373);
  const dirtyPhrase = prepareTimedPhrase(3, 80, "4/4", 0x7373);
  for (const p of [cleanPhrase, dirtyPhrase]) {
    for (const tgt of p.targets) {
      tgt.hit = true;
      tgt.errMs = 24;
      tgt.sustainDone = true;
      tgt.sustainStatus = "OK";
      tgt.sustainRatio = 0.92;
    }
  }
  assert.ok(dirtyPhrase.rests.length >= 1, "Test phrase should include at least 1 rest");
  dirtyPhrase.rests[0].error = true;
  dirtyPhrase.rests[0].errorKind = "HIT";

  const cleanDet = computeDetailedScore(cleanPhrase, cleanPhrase.targets.length, cleanPhrase.targets.length, 10, 0, 0, 0, 0);
  const dirtyDet = computeDetailedScore(dirtyPhrase, dirtyPhrase.targets.length, dirtyPhrase.targets.length, 10, 1, 1, 1, 0);
  assert.ok(dirtyDet.penalty > cleanDet.penalty, `Rest violation must add penalty (${dirtyDet.penalty} vs ${cleanDet.penalty})`);
  assert.ok(dirtyDet.score < cleanDet.score, `Rest violation must lower score (${dirtyDet.score} vs ${cleanDet.score})`);

  const dirtyRank = computeScoreRank({
    hits: dirtyPhrase.targets.length,
    total: dirtyPhrase.targets.length,
    score: dirtyDet.maxScore, // even at 100% score, rest error must block S+
    maxScore: dirtyDet.maxScore,
    sustainStats: { restErrs: 1 },
    keyExtra: 1,
    audioExtra: 0,
    inputMode: "KEY",
  });
  assert.notEqual(dirtyRank.grade, "S+", "Rest error must block S+ rank");
});

test("Active-mute rest evaluation, AFK guard, Early-next-note guard & bass register grace", () => {
  const n1 = { timeSec: 2.0, endSec: 2.5, hit: true, hitTimeSec: 2.01, pitch: { midi: 23 } }; // Low B0
  const n2 = { timeSec: 3.0, endSec: 3.5, hit: false, hitTimeSec: null, pitch: { midi: 55 } };
  const leadingRest = { timeSec: 1.0, endSec: 2.0, error: false };
  const activeRest = { timeSec: 2.5, endSec: 3.0, error: false };
  const afterMissRest = { timeSec: 3.5, endSec: 4.0, error: false };
  linkRestNeighbors([n1, n2], [leadingRest, activeRest, afterMissRest]);

  assert.equal(leadingRest.isActiveMuteRest, false);
  assert.equal(evaluateRestCompletion(leadingRest), false, "Leading rest must not grant pass credit");

  assert.equal(activeRest.isActiveMuteRest, true);
  assert.equal(evaluateRestCompletion(activeRest), true, "Clean mute after hit note should pass");
  activeRest.error = true;
  assert.equal(evaluateRestCompletion(activeRest), false, "Errored rest must not pass");
  activeRest.error = false;

  assert.equal(afterMissRest.isActiveMuteRest, true);
  assert.equal(evaluateRestCompletion(afterMissRest), false, "Rest after missed note (AFK) must not pass");

  // Early next-note ownership prevents double penalty
  n2.hit = true;
  n2.hitTimeSec = 2.94; // 60ms early
  assert.equal(isRestOwnedByEarlyNextNote(activeRest, 2.95), true);
  assert.equal(isRestOwnedByEarlyNextNote(activeRest, 2.80), false);

  // 5-string low B0 gets more decay bleed grace than upper bass/treble
  const lowGrace = getRestMuteGraceSec(0.5, n1);
  const highGrace = getRestMuteGraceSec(0.5, n2);
  assert.ok(lowGrace > highGrace, `Low B0 grace (${lowGrace}) must exceed upper note grace (${highGrace})`);
});

test("Zero hits yield D rank (never C) and anti-mashing caps rank", () => {
  const phrase = prepareTimedPhrase(2, 80, "4/4", 0x8484);
  const info = computeChartMaxInfo(phrase);
  const zeroRank = computeScoreRank({
    hits: 0, total: phrase.targets.length, score: 0, maxScore: info.maxScore,
    sustainStats: { restErrs: 0 }, keyExtra: 0, audioExtra: 0, inputMode: "KEY",
  });
  assert.equal(zeroRank.grade, "D");

  const spamRank = computeScoreRank({
    hits: phrase.targets.length, total: phrase.targets.length,
    score: info.maxScore, maxScore: info.maxScore,
    sustainStats: { restErrs: 0 },
    keyExtra: phrase.targets.length, audioExtra: 0, inputMode: "KEY",
  });
  assert.equal(spamRank.grade, "D", "Extreme key mashing must cap rank to D");
});

// -------------------------------------------------------------------------
// 3. Phase 3-1 Demo Practice Isolation & Ranked Demo-Lock Regression
// -------------------------------------------------------------------------
console.log("\n3. Demo Practice Flag & Ranked Lock Tests");

test("Demo preview (including partial playback) marks same seed as practice, resets on new seed", () => {
  app.demoPlaysOnPhrase = 0;
  app.demoHeardSeeds.clear();
  app.customMode = false;
  app.timeSig = "4/4";
  app.level = 3;
  app.numBars = 4;
  app.bpm = 80;
  app.tripletMode = 0;
  app.staccatoOn = false;
  app.ghostOn = false;
  app.pitchMode = false;

  app.phrase = generatePhrase(4, 3, 0, "4/4", 0xABCD, false, false, false);
  assert.equal(isCurrentSeedPractice(), false, "Fresh phrase must not be flagged practice");

  // User starts demo (even if stopped immediately after 50ms)
  markCurrentSeedDemoHeard();
  assert.equal(isCurrentSeedPractice(), true, "Demo start must immediately flag practice");

  // Reloading the exact same seed in the same session still stays practice
  app.demoPlaysOnPhrase = 0;
  app.phrase = generatePhrase(4, 3, 0, "4/4", 0xABCD, false, false, false);
  assert.equal(isCurrentSeedPractice(), true, "Reloading same heard seed must stay practice");

  // Switching to a brand new seed clears practice status
  app.demoPlaysOnPhrase = 0;
  app.phrase = generatePhrase(4, 3, 0, "4/4", 0xBCDE, false, false, false);
  assert.equal(isCurrentSeedPractice(), false, "New unseen seed must be eligible again");
});

test("Finalize & Ranked paths exclude practice runs from leaderboard/ghost and lock Demo in Ranked", () => {
  const finalizeSrc = fs.readFileSync(path.join(__dirname, "../js/run-finalize.js"), "utf8");
  const rankedSrc = fs.readFileSync(path.join(__dirname, "../js/ranked.js"), "utf8");
  const mainSrc = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");

  assert.match(finalizeSrc, /isTodayDaily\s*=\s*Boolean\([^\n]*app\.dailyDate[^\n]*!isRoomPlaying\(\)[^\n]*!isPracticeAfterDemo/,
    "Daily leaderboard submission must exclude practiceAfterDemo runs");
  assert.match(finalizeSrc, /isPractice:\s*isPracticeAfterDemo/,
    "handleRankedAndGhostFinish must receive isPractice flag");
  assert.match(rankedSrc, /if\s*\(\s*!blockGhostSubmit\s*&&\s*chartKey\s*&&\s*targets/,
    "Ghost replay save/upload must be skipped when isPractice is true");
  assert.match(mainSrc, /function\s+handleMainDemoAction[\s\S]*?isRankedLocked\(\)/,
    "Ranked mode must keep Demo action blocked");
  assert.match(mainSrc, /btnDemo\.disabled\s*=.*rankedBusy/,
    "Ranked mode must keep btnDemo disabled");
});

// -------------------------------------------------------------------------
// 4. Phase 3-3 Curriculum Migration & 12-Element Ranked Mapping Tests
// -------------------------------------------------------------------------
console.log("\n4. Curriculum Migration & Ranked 12-Level Mapping Tests");

test("Legacy 6-level curriculum migrates cleanly (1->3, 2->4, 3->6, 4->8, 5->9, 6->12) and is idempotent", () => {
  const expectedMap = [[1, 3], [2, 4], [3, 6], [4, 8], [5, 9], [6, 12]];
  for (const [oldDone, newReach] of expectedMap) {
    const oldCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
    for (let i = 1; i <= oldDone; i++) oldCounts[i] = 3;
    const res = migrateCurriculumState({ sCounts: oldCounts, totalRuns: 10 });
    assert.equal(res.version, 2);
    assert.equal(res.migrated, true);
    for (let lv = 1; lv <= 12; lv++) {
      assert.equal(res.sCounts[lv], lv <= newReach ? CURR_REQ_PER_LEVEL : 0, `oldLv=${oldDone}, newLv=${lv}`);
    }
    // Idempotency check: re-running on v2 state must keep exact counts with migrated=false
    const res2 = migrateCurriculumState({ version: res.version, sCounts: res.sCounts, totalRuns: res.totalRuns });
    assert.equal(res2.migrated, false);
    assert.deepEqual(res2.sCounts, res.sCounts);
  }
  // Partial progress on next level carries 1 S clear
  const partial = migrateCurriculumState({ sCounts: { 1: 3, 2: 2, 3: 0, 4: 0, 5: 0, 6: 0 }, totalRuns: 5 });
  assert.equal(partial.sCounts[3], CURR_REQ_PER_LEVEL);
  assert.equal(partial.sCounts[4], 1);
  assert.equal(partial.sCounts[5], 0);
});

test("Ranked 12 periodic-table elements map 1:1 to Lv 1..12", () => {
  assert.equal(ELEMENT_RANKS.length, 12);
  ELEMENT_RANKS.forEach((el, idx) => {
    assert.equal(el.spec.level, idx + 1, `${el.id} must map to Lv${idx + 1}`);
  });
});

test("Calibrated MaxScore (v2.2.0) respects Supabase caps and level-mean monotonicity", () => {
  assert.equal(GRADING_ENGINE_VERSION, "2.2.0");
  // Extreme Daily 8-bar Lv 12 + all hardest modifiers must stay under Supabase 45,000 (4/4) / 55,000 (5/4)
  const hard44 = generatePhrase(8, 12, 2, "4/4", 0x9123, true, true, false);
  const hard44Max = computeChartMaxInfo(hard44, {
    timeSig: "4/4", bpm: 180, inputMode: "KEY", soundOn: false,
    showBeatNums: false, showCursor: false, blindGrade: true, gapClick: "OFF", fadeBeats: 2,
  }).maxScore;
  assert.ok(hard44Max >= 400 && hard44Max <= 45000, `4/4 hard Daily maxScore out of cap: ${hard44Max}`);

  const hard54 = generatePhrase(8, 12, 2, "5/4", 0x9124, true, true, false);
  const hard54Max = computeChartMaxInfo(hard54, {
    timeSig: "5/4", bpm: 180, inputMode: "KEY", soundOn: false,
    showBeatNums: false, showCursor: false, blindGrade: true, gapClick: "OFF", fadeBeats: 2,
  }).maxScore;
  assert.ok(hard54Max >= 400 && hard54Max <= 55000, `5/4 hard Daily+ maxScore out of cap: ${hard54Max}`);

  const easy44 = generatePhrase(8, 1, 0, "4/4", 0x9125, false, false, false);
  const easy44Max = computeChartMaxInfo(easy44, {
    timeSig: "4/4", bpm: 60, inputMode: "KEY", soundOn: true,
    showBeatNums: true, showCursor: true, blindGrade: false, gapClick: "OFF", fadeBeats: 0,
  }).maxScore;
  assert.ok(easy44Max >= 400, `Easy Daily maxScore below floor: ${easy44Max}`);

  // Sampled mean MaxScore across Lv 1..12 must be strictly monotonic
  const lvMeans = [];
  for (let lv = 1; lv <= 12; lv++) {
    let sum = 0;
    for (let i = 0; i < 40; i++) {
      const p = generatePhrase(4, lv, 0, "4/4", 0xA000 + lv * 131 + i * 17, false, false, false);
      sum += computeChartMaxInfo(p, {
        timeSig: "4/4", bpm: 80, inputMode: "KEY", soundOn: true,
        showBeatNums: false, showCursor: false, blindGrade: false, gapClick: "OFF", fadeBeats: 0,
      }).maxScore;
    }
    lvMeans.push(sum / 40);
  }
  for (let i = 1; i < lvMeans.length; i++) {
    assert.ok(lvMeans[i] > lvMeans[i - 1], `Lv ${i + 1} mean (${lvMeans[i].toFixed(0)}) must exceed Lv ${i} (${lvMeans[i - 1].toFixed(0)})`);
  }
});

test("Slur (Hammer-On/Pull-Off) C1 codec round-trip, tie/slur sanitization & audio pitch-transition detection", () => {
  const ts = TIME_SIGS["4/4"];
  // Build 2-bar chart with: intra-beat slur (E1->F#1), cross-barline slur (G1->E1), and invalid same-pitch slur
  const bars = [
    [
      [
        { slot: 0, dur: 6, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: true, art: null, midi: 28 },
        { slot: 6, dur: 6, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: true,  slurOut: false, art: null, midi: 30 },
      ],
      [{ slot: 0, dur: 12, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: true, art: null, midi: 31 }],
      // Same pitch as prev -> sanitizer must strip invalid same-pitch slur
      [{ slot: 0, dur: 12, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: true,  slurOut: false, art: null, midi: 31 }],
      [{ slot: 0, dur: 12, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: true, art: null, midi: 31 }],
    ],
    [
      [{ slot: 0, dur: 12, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: true,  slurOut: false, art: null, midi: 28 }],
      [{ slot: 0, dur: 12, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null, midi: 28 }],
      [{ slot: 0, dur: 12, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null, midi: 28 }],
      [{ slot: 0, dur: 12, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null, midi: 28 }],
    ],
  ];
  sanitizeAllEditorTies(bars, ts);
  assert.equal(bars[0][0][0].slurOut, true);
  assert.equal(bars[0][0][1].slurIn, true);
  assert.equal(bars[0][1][0].slurOut, false, "Same-pitch slur must be stripped");
  assert.equal(bars[0][2][0].slurIn, false, "Same-pitch slur must be stripped");
  assert.equal(bars[0][3][0].slurOut, true, "Cross-barline distinct-pitch slur must remain");
  assert.equal(bars[1][0][0].slurIn, true, "Cross-barline distinct-pitch slur must remain");

  // C1_ encode/decode round-trip preserves slurIn/slurOut & midi
  const code = encodeCustomScore("4/4", bars, { enabled: true, clef: "bass", key: "C" });
  const dec = decodeCustomScore(code);
  assert.ok(dec, "C1_ slur score must decode");
  assert.equal(dec.bars[0][0][0].slurOut, true);
  assert.equal(dec.bars[0][0][1].slurIn, true);
  assert.equal(dec.bars[0][3][0].slurOut, true);
  assert.equal(dec.bars[1][0][0].slurIn, true);
  const phr = buildPhraseFromBars(dec.bars, "4/4", 0, true, code);
  assert.equal(phr.targets[0].slurOut, true);
  assert.equal(phr.targets[1].slurIn, true);
  assert.equal(phr.targets[4].slurOut, true);
  assert.equal(phr.targets[5].slurIn, true);

  // Audio pitch-transition detection on synthetic phase-continuous bass waveform (NO pick transient)
  const sr = 48000;
  const makeBassBuf = (midi, durSec = 0.14) => {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const n = Math.floor(sr * durSec);
    const buf = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const w = (2 * Math.PI * freq * i) / sr;
      buf[i] = (Math.sin(w) * 0.65 + Math.sin(2 * w) * 0.25 + Math.sin(3 * w) * 0.10) * 0.30;
    }
    return buf;
  };
  // Hammer-on E1(28) -> F#1(30): before landing (still E1) must NOT match; after landing (F#1) MUST match!
  const beforeBuf = makeBassBuf(28);
  const afterHammerBuf = makeBassBuf(30);
  const wrongFretBuf = makeBassBuf(32); // G#1 wrong note
  assert.equal(detectSlurPitchTransition(beforeBuf, sr, 28, 30).matched, false, "Origin pitch must not trigger slur");
  assert.equal(detectSlurPitchTransition(wrongFretBuf, sr, 28, 30).matched, false, "Wrong pitch must not trigger slur");
  const hRes = detectSlurPitchTransition(afterHammerBuf, sr, 28, 30);
  assert.equal(hRes.matched, true, "Hammer-on E1->F#1 pitch flip must trigger slur");
  assert.ok(hRes.latencyCompSec > 0 && hRes.latencyCompSec < 0.05);

  // Pull-off A2(45) -> G2(43): clean match on descending slur
  const pullOffBuf = makeBassBuf(43);
  const pRes = detectSlurPitchTransition(pullOffBuf, sr, 45, 43);
  assert.equal(pRes.matched, true, "Pull-off A2->G2 pitch flip must trigger slur");
});

test("12-tick atomic note editor handles syncopation auto-ties, 16ths, triplets, 6/8 & C1 round-trip", () => {
  const ts44 = TIME_SIGS["4/4"];
  let bar = makeDefaultBar("4/4");
  // 1) Syncopated 8-4-8 across beat 1 -> beat 2: 6 ticks + 12 ticks (auto-tied!) + 6 ticks
  let r = insertNoteAtTick(bar, 0, 6, false, null, ts44, 38);
  assert.ok(r && r.nextTick === 6);
  bar = r.bar;
  r = insertNoteAtTick(bar, 6, 12, false, null, ts44, 40);
  assert.ok(r && r.nextTick === 18);
  bar = r.bar;
  // Beat 0 slot 6 (dur 6) must auto-tie into Beat 1 slot 0 (dur 6) with identical midi 40
  assert.equal(bar[0][1].tiedOut, true);
  assert.equal(bar[1][0].tiedIn, true);
  assert.equal(bar[1][0].midi, 40);
  r = insertNoteAtTick(bar, 18, 6, false, null, ts44, 43);
  assert.ok(r && r.nextTick === 24);
  bar = r.bar;

  // 2) Arbitrary 16th + rest combination on beat 3 (16 - 16r - 16 - 16)
  bar = insertNoteAtTick(bar, 24, 3, false, null, ts44, 38).bar;
  bar = insertNoteAtTick(bar, 27, 3, true,  null, ts44, null).bar;
  bar = insertNoteAtTick(bar, 30, 3, false, null, ts44, 40).bar;
  bar = insertNoteAtTick(bar, 33, 3, false, null, ts44, 43).bar;

  // 3) 8th triplet on beat 4 (4+4+4 ticks), then encode/decode C1_ round-trip
  bar = insertNoteAtTick(bar, 36, 4, false, "8t", ts44, 45).bar;
  bar = insertNoteAtTick(bar, 40, 4, true,  "8t", ts44, null).bar;
  bar = insertNoteAtTick(bar, 44, 4, false, "8t", ts44, 43).bar;
  const code44 = encodeCustomScore("4/4", [bar], { enabled: true, clef: "bass", key: "C" });
  const dec44 = decodeCustomScore(code44);
  assert.ok(dec44, "12-tick edited 4/4 bar must survive C1_ encode/decode");

  // 4) Overwriting a triplet beat back with a regular quarter note leaves zero orphan ticks
  const overwritten = insertNoteAtTick(bar, 40, 12, false, null, ts44, 38);
  assert.ok(overwritten && overwritten.nextTick === 48);
  assert.ok(decodeCustomScore(encodeCustomScore("4/4", [overwritten.bar])), "Triplet->regular overwrite must remain valid C1_");

  // 5) 2-beat quarter triplet ("4t") & 6/8 compound bar
  let bar4t = makeDefaultBar("4/4");
  bar4t = insertNoteAtTick(bar4t, 0, 8, false, "4t", ts44, 38).bar;
  bar4t = insertNoteAtTick(bar4t, 8, 8, false, "4t", ts44, 40).bar;
  bar4t = insertNoteAtTick(bar4t, 16, 8, false, "4t", ts44, 43).bar;
  assert.ok(decodeCustomScore(encodeCustomScore("4/4", [bar4t])), "4t quarter-triplet bar must remain valid C1_");

  const ts68 = TIME_SIGS["6/8"];
  let bar68 = makeDefaultBar("6/8");
  bar68 = insertNoteAtTick(bar68, 0, 9, false, null, ts68, 38).bar;
  bar68 = insertNoteAtTick(bar68, 9, 3, false, null, ts68, 40).bar;
  bar68 = insertNoteAtTick(bar68, 12, 6, false, null, ts68, 43).bar;
  assert.ok(decodeCustomScore(encodeCustomScore("6/8", [bar68])), "12-tick edited 6/8 bar must remain valid C1_");
});

test("Ranked AI ghost scoring applies extraHits & realistic sustain (no free 100% sustain, human-beatable curve)", () => {
  app.inputMode = "KEY"; app.keyOn = true; app.audioOn = false; app.midiOn = false;
  app.soundOn = true; app.showBeatNums = false; app.showCursor = false; app.blindGrade = false;
  app.gapClick = "OFF"; app.fadeBeats = 0; app.pitchMode = false;

  // 1) buildGhostTimeline must actually penalize extraHits (not pass 0,0)
  app.bpm = 80; app.timeSig = "4/4";
  const p = generatePhrase(4, 4, 0, "4/4", 0x3333, false, false, false);
  const ts = TIME_SIGS["4/4"];
  const tickSec = ts.clickSec(80) / ts.clickTicks;
  const countIn = ts.countInClicks * ts.clickSec(80);
  p.targets.forEach((tg, i) => {
    const next = p.targets[i + 1];
    const gap = next ? Math.max(0, next.globalSlot - (tg.globalSlot + tg.durSlots)) : Math.max(0, p.numBars * ts.barTicks - (tg.globalSlot + tg.durSlots));
    tg.timeSec = countIn + tg.globalSlot * tickSec;
    tg.durSec = tg.durSlots * tickSec;
    tg.endSec = tg.timeSec + tg.durSec;
    tg.hasRestAfter = gap >= 1;
    tg.restEndSec = tg.endSec + gap * tickSec;
  });
  const errs = p.targets.map(() => 18);
  const cleanTl = buildGhostTimeline(p, errs, 0, 0);
  const spamTl = buildGhostTimeline(p, errs, 0, 12);
  assert.ok(spamTl.finalScore < cleanTl.finalScore, `Ghost extraHits must reduce score (${spamTl.finalScore} < ${cleanTl.finalScore})`);

  // 2) AI bot curve across Cu (beginner) vs PM (master) must stay realistic & human-beatable
  let cuPct = 0, pmPct = 0;
  for (let i = 0; i < 20; i++) {
    app.bpm = 70;
    const pCu = generatePhrase(4, 1, 0, "4/4", 0x4100 + i * 19, false, false, false);
    pCu.targets.forEach((tg) => { tg.durSec = tg.durSlots * (ts.clickSec(70) / ts.clickTicks); tg.timeSec = 2 + tg.globalSlot * (ts.clickSec(70) / ts.clickTicks); tg.endSec = tg.timeSec + tg.durSec; });
    const gCu = buildAiGhostForPhrase(pCu, "cu", i);
    cuPct += (gCu.score / gCu.maxScore) * 100;

    app.bpm = 125;
    const pPm = generatePhrase(8, 12, 1, "4/4", 0x4200 + i * 19, true, true, false);
    pPm.targets.forEach((tg) => { tg.durSec = tg.durSlots * (ts.clickSec(125) / ts.clickTicks); tg.timeSec = 2 + tg.globalSlot * (ts.clickSec(125) / ts.clickTicks); tg.endSec = tg.timeSec + tg.durSec; });
    const gPm = buildAiGhostForPhrase(pPm, "master", i);
    pmPct += (gPm.score / gPm.maxScore) * 100;
  }
  cuPct /= 20; pmPct /= 20;
  assert.ok(cuPct >= 52 && cuPct <= 76, `Copper bot pct out of friendly range: ${cuPct.toFixed(1)}%`);
  assert.ok(pmPct >= 85 && pmPct <= 95.5, `PocketMaster bot pct out of human-beatable range: ${pmPct.toFixed(1)}%`);
  assert.ok(pmPct > cuPct + 15, `Master bot (${pmPct.toFixed(1)}%) must clearly exceed Copper (${cuPct.toFixed(1)}%)`);
});

test("Local Performance Trend Analytics (60-run history, daily rollups, deltas & cloud sanitization)", () => {
  assert.equal(MAX_TREND_POINTS, 60);

  // 1) Moving average correctness
  const ma = computeMovingAverage([80, 90, 100, 70], 3);
  assert.deepEqual(ma, [80, 85, 90, 86.7]);

  // 2) Legacy undated + dated mixed 65-run stream -> capped at 60 in all60, 20 in recent20, daily grouped cleanly
  const raw = [];
  for (let i = 0; i < 65; i++) {
    const improved = i >= 35;
    const row = {
      acc: improved ? 92 : 78,
      mean: improved ? -4.0 : -18.0,
      sd: improved ? 14.0 : 28.0,
      bpm: 90 + (i % 20),
      lv: 5 + (i % 4),
    };
    if (i >= 50) {
      const day = 1 + Math.floor((i - 50) / 5); // 3 distinct days: 2026-12-01..03 (5 runs each)
      row.date = `2026-12-0${day}`;
    }
    raw.push(row);
  }

  const s20 = buildTrendSeries(raw, "recent20", 65);
  assert.equal(s20.points.length, 20);
  assert.equal(s20.points[0].runNo, 46);
  assert.equal(s20.points[19].runNo, 65);

  const s60 = buildTrendSeries(raw, "all60", 65);
  assert.equal(s60.points.length, 60);
  assert.equal(s60.points[0].runNo, 6);
  assert.equal(s60.hasUndatedLegacy, true);

  const sDaily = buildTrendSeries(raw, "daily", 65);
  assert.equal(sDaily.datedDays, 3);
  assert.equal(sDaily.points.length, 3);
  assert.equal(sDaily.points[0].date, "2026-12-01");
  assert.equal(sDaily.points[0].count, 5);
  assert.equal(sDaily.points[2].label, "12-03");

  // 3) Summary deltas + all-time cumulative store stats
  const fakeStore = {
    subs: {
      beat: { hits: 90, misses: 10, sumErr: 450, sumSq: 4500 },
      and:  { hits: 80, misses: 20, sumErr: -150, sumSq: 5500 },
    },
  };
  const cum = computeCumulativeStoreStats(fakeStore);
  assert.equal(cum.total, 200);
  assert.equal(cum.acc, 85.0);
  assert.ok(Math.abs(cum.mean - (300 / 170)) < 0.15);
  assert.ok(cum.sd > 0);

  const summary = computeTrendSummary(s60.points, fakeStore);
  assert.equal(summary.count, 60);
  assert.equal(summary.windowK, 5);
  assert.equal(summary.accDelta, 14.0);       // 92 - 78 = +14%p
  assert.equal(summary.meanAbsDelta, -14.0);  // |4| - |18| = -14ms closer to 0ms!
  assert.equal(summary.sdDelta, -14.0);       // 14 - 28 = -14ms tighter!
  assert.equal(summary.cumulative.acc, 85.0);

  // 4) Cloud-sync sanitization retains up to 60 entries & validates YYYY-MM-DD date field
  const cleanDiag = sanitizeDiagData({
    runs: 65,
    totalNotes: 1200,
    trend: [
      ...raw,
      { acc: 99, sd: 10, mean: 1.5, bpm: 100, lv: 6, date: "invalid-xss<>" },
    ],
  });
  assert.equal(cleanDiag.trend.length, 60);
  assert.equal(cleanDiag.trend[58].date, "2026-12-03");
  assert.equal(cleanDiag.trend[59].date, undefined, "Invalid date must be stripped by sanitizer");
});

test("Call & Response (C&R) ear-copy schedule, phase transitions, boundary hit window & mode isolation", () => {
  const ts44 = TIME_SIGS["4/4"];
  const s1 = buildCallResponseSchedule(4, 1, ts44, 120); // 1 beat = 0.5s, 1 bar = 2.0s, countIn = 2.0s
  assert.equal(s1.chunks.length, 4);
  assert.equal(s1.totalTimelineBars, 8);
  assert.ok(Math.abs(s1.totalPlaySec - 18.0) < 1e-6);

  // Chunk 0 (bar 0): CALL [2.0, 4.0), RESPONSE [4.0, 6.0)
  assert.equal(s1.chunks[0].callStartSec, 2.0);
  assert.equal(s1.chunks[0].callEndSec, 4.0);
  assert.equal(s1.chunks[0].respStartSec, 4.0);
  assert.equal(s1.chunks[0].respEndSec, 6.0);
  assert.equal(getChunkForBar(s1, 2).idx, 2);

  // Phase mapping & cursor bar/tick mapping
  assert.equal(getCallResponsePhaseAt(s1, 1.0).phase, "COUNTIN");
  const pCall = getCallResponsePhaseAt(s1, 2.5); // 1 beat into bar 0 CALL
  assert.equal(pCall.phase, "CALL");
  assert.equal(pCall.chunkIdx, 0);
  assert.equal(pCall.barIdx, 0);
  assert.ok(Math.abs(pCall.tickInBar - 12) < 1e-6);
  const pResp = getCallResponsePhaseAt(s1, 4.5); // 1 beat into bar 0 RESPONSE
  assert.equal(pResp.phase, "RESPONSE");
  assert.equal(pResp.barIdx, 0);
  assert.ok(Math.abs(pResp.tickInBar - 12) < 1e-6);
  assert.equal(getCallResponsePhaseAt(s1, 18.5).phase, "DONE");

  // Input blocking: mid-CALL blocked, early Beat-1 anticipation & late tail allowed
  const win = 0.12;
  assert.equal(isCallInputBlockedAt(s1, 3.0, win), true, "Mid-CALL tap/bleed must be ignored");
  assert.equal(isCallInputBlockedAt(s1, 3.92, win), false, "Early Beat-1 entering RESPONSE must be allowed");
  assert.equal(isCallInputBlockedAt(s1, 6.08, win), false, "Slightly late tail hit leaving previous RESPONSE must be allowed");
  assert.equal(isCallInputBlockedAt(s1, 4.5, win), false, "RESPONSE window must accept hits");

  // Timeline bar Call/Response parity (even=CALL, odd=RESPONSE for 1-bar C&R)
  assert.equal(isTimelineBarInCall(s1, 0), true);
  assert.equal(isTimelineBarInCall(s1, 1), false);
  assert.equal(isTimelineBarInCall(s1, 2), true);
  assert.equal(isTimelineBarInCall(s1, 3), false);

  // 2-bar C&R on odd 3-bar phrase + 6/8 meter
  const s2Odd = buildCallResponseSchedule(3, 2, TIME_SIGS["6/8"], 90);
  assert.equal(s2Odd.chunks.length, 2);
  assert.equal(s2Odd.chunks[0].len, 2);
  assert.equal(s2Odd.chunks[1].len, 1);
  assert.equal(s2Odd.totalTimelineBars, 6);
  assert.equal(isTimelineBarInCall(s2Odd, 0), true);
  assert.equal(isTimelineBarInCall(s2Odd, 1), true);
  assert.equal(isTimelineBarInCall(s2Odd, 2), false);
  assert.equal(isTimelineBarInCall(s2Odd, 4), true);

  // Mode isolation & C&R Echo (visible score) vs Ear Copy (hidden score) separation
  const prevCr = app.callResponseBars;
  const prevMode = app.callResponseMode;
  const prevBlind = app.callResponseBlind;
  const prevDaily = app.dailyDate;
  const prevEnd = app.endlessMode;
  const prevPitch = app.pitchMode;
  const prevFree = app.pitchFreeMode;
  try {
    app.dailyDate = null; app.endlessMode = false; app.pitchMode = false; app.pitchFreeMode = false;
    applyCallResponseMode("echo", 1);
    assert.equal(app.callResponseMode, "echo");
    assert.equal(app.callResponseBars, 1);
    assert.equal(app.callResponseBlind, false, "C&R Echo must keep score visible for beginners");
    assert.equal(isCallResponseActive(), true);

    applyCallResponseMode("ear", 2);
    assert.equal(app.callResponseMode, "ear");
    assert.equal(app.callResponseBars, 2);
    assert.equal(app.callResponseBlind, true, "Ear Copy mode must hide score until response completes");
    assert.equal(isCallResponseActive(), true);

    applyCallResponseMode("ear", 0);
    assert.equal(app.callResponseMode, "off");
    assert.equal(app.callResponseBars, 0);
    assert.equal(app.callResponseBlind, false);

    app.callResponseBars = 1; app.callResponseMode = "echo";
    assert.equal(isCallResponseActive({ isRanked: true }), false);
    assert.equal(isCallResponseActive({ isRoom: true }), false);
    assert.equal(isCallResponseActive({ demo: true }), false);
    app.dailyDate = "2026-12-06";
    assert.equal(isCallResponseActive(), false);
    app.dailyDate = null; app.endlessMode = true;
    assert.equal(isCallResponseActive(), false);
    app.endlessMode = false; app.pitchMode = true; app.pitchFreeMode = true;
    assert.equal(isCallResponseActive(), false);
  } finally {
    app.callResponseBars = prevCr;
    app.callResponseMode = prevMode;
    app.callResponseBlind = prevBlind;
    app.dailyDate = prevDaily;
    app.endlessMode = prevEnd;
    app.pitchMode = prevPitch;
    app.pitchFreeMode = prevFree;
  }
});

test("Ranked progressive T/S/G mod pool is monotonic, deterministic, SQL-valid & 6/8-safe", () => {
  const SQL_CHART_KEY_RE = /^ranked:(tap|inst):(cu|fe|ni|co|ti|ag|pd|au|pt|ir|os|bronze|silver|gold|platinum|master):[0-9]{4}-[0-9]{2}-[0-9]{2}:[0-9]$/;

  // 1) Monotonic progression across all 12 elements (no Au->Pt Staccato regression!)
  let prevTriTot = 0, prevStac = 0, prevGhost = 0, prevT2 = 0;
  for (const el of ELEMENT_RANKS) {
    const mp = el.modPool;
    assert.ok(mp, `Missing modPool on ${el.id}`);
    const triTot = mp.t1 + mp.t2;
    assert.ok(triTot >= prevTriTot - 1e-9, `Triplet prob regressed on ${el.id}`);
    assert.ok(mp.t2 >= prevT2 - 1e-9, `T2 prob regressed on ${el.id}`);
    assert.ok(mp.stac >= prevStac - 1e-9, `Staccato prob regressed on ${el.id}`);
    assert.ok(mp.ghost >= prevGhost - 1e-9, `Ghost prob regressed on ${el.id}`);
    prevTriTot = triTot; prevT2 = mp.t2; prevStac = mp.stac; prevGhost = mp.ghost;
  }

  // 2) Sliding pool uses SQL-valid slots 2..3 and is 100% deterministic per chartKey
  const poolPt = buildSlidingRankedPool("pt", "tap");
  assert.equal(poolPt.length, 16);
  for (const item of poolPt) {
    assert.ok(SQL_CHART_KEY_RE.test(item.chartKey), `Invalid SQL chartKey: ${item.chartKey}`);
    assert.ok(item.chartKey.endsWith(":2") || item.chartKey.endsWith(":3"), `Expected slot 2 or 3: ${item.chartKey}`);
    assert.deepEqual(buildRankedChartSpecForKey("pt", item.chartKey), item);
    if (item.spec.timeSig === "6/8") {
      assert.equal(item.spec.tripletMode, 0, "6/8 must never set tripletMode > 0");
    }
  }

  // 3) Statistical check across 80 keys: Cu..Ti pure rhythm; Ag introduces T1; Pd introduces S; Pt introduces G; Os introduces T2
  const sampleStats = (id) => {
    let t1 = 0, t2 = 0, stac = 0, ghost = 0;
    for (let i = 0; i < 80; i++) {
      const sp = buildRankedChartSpecForKey(id, `ranked:tap:${id}:2026-12-${String((i % 28) + 1).padStart(2, "0")}:${2 + (i % 2)}`).spec;
      if (sp.tripletMode === 1) t1++;
      if (sp.tripletMode === 2) t2++;
      if (sp.staccatoOn) stac++;
      if (sp.ghostOn) ghost++;
    }
    return { t1, t2, stac, ghost };
  };
  const cu = sampleStats("cu"), ti = sampleStats("ti"), ag = sampleStats("ag"), pd = sampleStats("pd"), pt = sampleStats("pt"), os = sampleStats("os");
  assert.deepEqual(cu, { t1: 0, t2: 0, stac: 0, ghost: 0 });
  assert.deepEqual(ti, { t1: 0, t2: 0, stac: 0, ghost: 0 });
  assert.ok(ag.t1 > 0 && ag.stac === 0 && ag.ghost === 0, "Ag introduces T1 only");
  assert.ok(pd.t1 > 0 && pd.stac > 0 && pd.ghost === 0, "Pd introduces S alongside T1");
  assert.ok(pt.t1 > 0 && pt.stac > 0 && pt.ghost > 0 && pt.t2 === 0, "Pt introduces G alongside T1 & S");
  assert.ok(os.t2 > 0 && os.stac > 0 && os.ghost > 0, "Os unlocks T2 alongside S & G");
  assert.equal(formatElementModPoolTag(ELEMENT_RANKS[0]), "");
  assert.equal(formatElementModPoolTag(ELEMENT_RANKS[5]), "~T1");
  assert.equal(formatElementModPoolTag(ELEMENT_RANKS[8]), "~T1·S·G");
  assert.equal(formatElementModPoolTag(ELEMENT_RANKS[10]), "~T2·S·G");
});

test("First-visit intro cursor auto-enables for 2 valid takes, ignores 0-hit takes, and graduates cleanly", () => {
  const prevShow = app.showCursor;
  const prevAct = app.introCursorActive;
  const prevDone = app.introCursorDoneTakes;
  try {
    app.showCursor = false;
    app.introCursorActive = false;
    app.introCursorDoneTakes = 0;

    // 1) Brand-new user (0 history) -> auto-enables intro cursor
    assert.equal(initIntroCursorState(0), true);
    assert.equal(app.introCursorActive, true);
    assert.equal(app.showCursor, true);

    // 2) A 0-hit false start must NOT consume intro cursor takes
    const zeroRes = advanceIntroCursorOnValidTake(0);
    assert.equal(zeroRes.status, "waiting");
    assert.equal(app.introCursorDoneTakes, 0);
    assert.equal(app.showCursor, true);

    // 3) 1st valid take -> stays ON, 1 take remaining
    const r1 = advanceIntroCursorOnValidTake(8);
    assert.equal(r1.status, "active");
    assert.equal(r1.remaining, 1);
    assert.equal(app.showCursor, true);

    // 4) 2nd valid take -> graduates & turns cursor OFF automatically!
    const r2 = advanceIntroCursorOnValidTake(12);
    assert.equal(r2.status, "graduated");
    assert.equal(app.introCursorActive, false);
    assert.equal(app.showCursor, false);

    // 5) Manual override immediately cancels intro auto-off
    app.introCursorActive = true;
    app.showCursor = true;
    markIntroCursorManualOverride();
    assert.equal(app.introCursorActive, false);
    assert.equal(advanceIntroCursorOnValidTake(10), null);
  } finally {
    app.showCursor = prevShow;
    app.introCursorActive = prevAct;
    app.introCursorDoneTakes = prevDone;
  }
});

test("Server re-grading engine achieves 100% browser parity, blocks macros, and matches Deno _shared bundle", () => {
  // 1) Daily chart reconstruction + upward-only BPM guard
  const dBase = getDailyChallengeSpec("2026-12-05", false);
  const dChartLow = buildServerChallengeChart({ kind: "daily", boardOrChartKey: "daily:2026-12-05", requestedBpm: 40 });
  assert.equal(dChartLow.spec.bpm, dBase.bpm, "Server must refuse lowering Daily BPM below base spec");
  const dChartHigh = buildServerChallengeChart({ kind: "daily", boardOrChartKey: "daily:2026-12-05", requestedBpm: dBase.bpm + 15 });
  assert.equal(dChartHigh.spec.bpm, dBase.bpm + 15, "Server must allow voluntary higher Daily BPM");

  // 2) Realistic human KEY events -> compare server regradeRunFromEvents vs browser computeDetailedScore
  const dBuilt = buildServerChallengeChart({ kind: "daily", boardOrChartKey: "daily:2026-12-05" });
  const offsetsMs = [-18, 9, -6, 14, -11, 22, -4, 7, 16, -15, 5, -9, 12, -19, 8, -3];
  const humanEvents = dBuilt.phrase.targets.map((tgt, idx) => {
    const errMs = offsetsMs[idx % offsetsMs.length];
    const hitT = tgt.timeSec + errMs / 1000;
    let relT = tgt.endSec;
    if (tgt.art === "staccato") relT = hitT + tgt.durSec * 0.42;
    else if (tgt.art === "ghost") relT = hitT + 0.06;
    return {
      t: Number(hitT.toFixed(4)),
      rel: Number(relT.toFixed(4)),
      stillHeld: false,
      kind: tgt.art === "ghost" ? "GHOST" : "NORMAL",
    };
  });

  const gradedJs = regradeRunFromEvents({
    phrase: dBuilt.phrase,
    spec: dBuilt.spec,
    events: humanEvents,
    restErrIndices: [],
    inputMode: "KEY",
    opts: { soundOn: true, showCursor: false, blindGrade: false, gapClick: "OFF", fadeBeats: 0 },
  });
  const edgeBuilt = buildEdgeChallengeChart({ kind: "daily", boardOrChartKey: "daily:2026-12-05" });
  const gradedEdge = regradeEdgeRunFromEvents({
    phrase: edgeBuilt.phrase,
    spec: edgeBuilt.spec,
    events: humanEvents,
    restErrIndices: [],
    inputMode: "KEY",
    opts: { soundOn: true, showCursor: false, blindGrade: false, gapClick: "OFF", fadeBeats: 0 },
  });
  assert.deepEqual(gradedEdge, gradedJs, "Deno _shared bundle must match js/replay-grader.js bit-for-bit");
  assert.equal(gradedJs.suspicious, false, "Human jitter (~12ms SD) must NOT trigger macro detector");
  assert.equal(gradedJs.hits, dBuilt.phrase.targets.length);
  assert.ok(gradedJs.score > 0 && gradedJs.score <= gradedJs.maxScore);

  // Verify replayB64 round-trip with client decodeGhostReplayBytes
  const decoded = decodeGhostReplayBytes(gradedJs.replayB64);
  assert.ok(decoded && decoded.noteErrs.length === dBuilt.phrase.targets.length);
  for (let i = 0; i < Math.min(8, decoded.noteErrs.length); i++) {
    assert.equal(decoded.noteErrs[i], offsetsMs[i % offsetsMs.length], `Replay byte #${i} must decode to exact 1ms err`);
  }

  // 3) Robotic macro detection: 0.0ms perfect bot across >= 16 notes MUST be flagged suspicious!
  const botBuilt = buildServerChallengeChart({ kind: "daily", boardOrChartKey: "daily:2026-12-05" });
  const botEvents = botBuilt.phrase.targets.map((tgt) => ({
    t: tgt.timeSec,
    rel: tgt.art === "staccato" ? tgt.timeSec + tgt.durSec * 0.40 : tgt.endSec,
    stillHeld: false,
    kind: tgt.art === "ghost" ? "GHOST" : "NORMAL",
  }));
  const gradedBot = regradeRunFromEvents({
    phrase: botBuilt.phrase,
    spec: botBuilt.spec,
    events: botEvents,
    restErrIndices: [],
    inputMode: "KEY",
    opts: { soundOn: true },
  });
  assert.equal(gradedBot.suspicious, true, "Robotic 0.0ms SD timing must be flagged suspicious");

  // 4) Extra-hit spam & rest violations strictly reduce score
  const spamBuilt = buildServerChallengeChart({ kind: "daily", boardOrChartKey: "daily:2026-12-05" });
  const spamEvents = [
    ...humanEvents,
    { t: spamBuilt.countIn + 0.01, rel: null, kind: "NORMAL" },
    { t: spamBuilt.playDurationSec - 0.05, rel: null, kind: "NORMAL" },
  ];
  const gradedSpam = regradeRunFromEvents({
    phrase: spamBuilt.phrase,
    spec: spamBuilt.spec,
    events: spamEvents,
    restErrIndices: [0],
    inputMode: "KEY",
    opts: { soundOn: true },
  });
  assert.ok(gradedSpam.extraHits >= 1, "Unmatched spam hits must be counted");
  assert.ok(gradedSpam.score < gradedJs.score, "Extra hits + rest errors must strictly lower server score");

  // 5) Ranked AI Ghost parity: buildServerAiGhost === client buildAiGhostForPhrase!
  const rkKey = "ranked:tap:pt:2026-12-05:2";
  const rkBuilt = buildServerChallengeChart({ kind: "ranked", boardOrChartKey: rkKey });
  const prevBpm = app.bpm, prevLv = app.level, prevTs = app.timeSig, prevTri = app.tripletMode, prevMode = app.inputMode, prevMidi = app.midiOn;
  const prevSound = app.soundOn, prevBeat = app.showBeatNums, prevCur = app.showCursor, prevBlind = app.blindGrade, prevGap = app.gapClick, prevFade = app.fadeBeats;
  try {
    app.bpm = rkBuilt.spec.bpm;
    app.level = rkBuilt.spec.level;
    app.timeSig = rkBuilt.spec.timeSig;
    app.tripletMode = rkBuilt.spec.tripletMode;
    app.inputMode = "KEY";
    app.midiOn = false;
    app.soundOn = true;
    app.showBeatNums = false;
    app.showCursor = false;
    app.blindGrade = false;
    app.gapClick = "OFF";
    app.fadeBeats = 0;

    const clientAi = buildAiGhostForPhrase(rkBuilt.phrase, rkBuilt.elemId, rkBuilt.seed + 7);
    const serverAi = buildServerAiGhost(rkBuilt.phrase, rkBuilt.spec, rkBuilt.elemId, rkBuilt.seed + 7, "KEY");
    assert.equal(serverAi.score, clientAi.score, "Server AI ghost score must match client HUD AI ghost score 100%");
    assert.equal(serverAi.nickname, clientAi.nickname);
  } finally {
    app.bpm = prevBpm; app.level = prevLv; app.timeSig = prevTs; app.tripletMode = prevTri;
    app.inputMode = prevMode; app.midiOn = prevMidi; app.soundOn = prevSound;
    app.showBeatNums = prevBeat; app.showCursor = prevCur; app.blindGrade = prevBlind;
    app.gapClick = prevGap; app.fadeBeats = prevFade;
  }
});

test("Tiered Ranked Elo formula is gently asymmetric below 1000 RP and symmetric K=36 at 1000+ RP", () => {
  // Entry / Growth band (< 1000 RP): +22 / -12 / +4, streak cap +6
  assert.equal(computeRankedRpDelta(500, "WIN", 500, 0).delta, 22);
  assert.equal(computeRankedRpDelta(500, "WIN", 500, 3).delta, 28, "4th streak win adds +6 cap");
  assert.equal(computeRankedRpDelta(500, "WIN", 500, 10).delta, 28, "Streak bonus stays capped at +6");
  assert.equal(computeRankedRpDelta(500, "DRAW", 500, 2).delta, 4);
  assert.equal(computeRankedRpDelta(500, "LOSE", 500, 4).delta, -12);
  assert.equal(computeRankedRpDelta(500, "LOSE", 500, 4).nextStreak, 0);

  // Competitive band (>= 1000 RP): classic symmetric Elo (K=36 -> even ±18, draw 0, zero streak inflation)
  const w1 = computeRankedRpDelta(1200, "WIN", 1200, 0);
  const w5 = computeRankedRpDelta(1200, "WIN", 1200, 5);
  const d0 = computeRankedRpDelta(1200, "DRAW", 1200, 2);
  const l1 = computeRankedRpDelta(1200, "LOSE", 1200, 3);
  assert.equal(w1.delta, 18);
  assert.equal(w5.delta, 18, "No streak inflation at 1000+ RP");
  assert.equal(d0.delta, 0, "Even draw at 1000+ RP yields 0 RP");
  assert.equal(l1.delta, -18, "Even loss at 1000+ RP is strictly symmetric (-18)");

  // Upset win vs higher opponent pays more; upset loss vs lower opponent costs more
  const upsetWin = computeRankedRpDelta(1200, "WIN", 1450, 0);
  const favWin = computeRankedRpDelta(1200, "WIN", 950, 0);
  assert.ok(upsetWin.delta > 18 && upsetWin.delta <= 26, `Expected upset win 19..26, got ${upsetWin.delta}`);
  assert.ok(favWin.delta >= 10 && favWin.delta < 18, `Expected favored win 10..17, got ${favWin.delta}`);

  // Deno _shared parity
  for (const [rp, out, opp, st] of [[500, "WIN", 572, 2], [999, "LOSE", 950, 0], [1000, "WIN", 1000, 4], [1500, "DRAW", 1700, 1]]) {
    assert.deepEqual(computeEdgeRankedRpDelta(rp, out, opp, st), computeRankedRpDelta(rp, out, opp, st));
  }
});

test("Extended time signatures (6/4, 7/4, 9/8, 12/8) generate valid bar durations, V2 seeds & C1 custom codes", () => {
  const newMeters = ["6/4", "7/4", "9/8", "12/8"];
  for (const m of newMeters) {
    const ts = TIME_SIGS[m];
    assert.ok(ts, `Missing TIME_SIGS entry for ${m}`);
    for (const lv of [1, 4, 8, 12]) {
      const phr = generatePhrase(4, lv, 0, m, 0x3300 + lv * 17, false, false, false);
      assert.equal(phr.bars.length, 4);
      for (const bar of phr.bars) {
        assert.equal(bar.length, ts.beatsPerBar, `${m} Lv${lv} bar beat count mismatch`);
        let sum = 0;
        for (const bt of bar) for (const ev of bt) sum += ev.dur;
        assert.equal(sum, ts.barTicks, `${m} Lv${lv} bar ticks (${sum}) !== ${ts.barTicks}`);
      }
      const maxInfo = computeChartMaxInfo(phr, {
        timeSig: m, bpm: 80, inputMode: "KEY", soundOn: true,
        showBeatNums: false, showCursor: false, blindGrade: false, gapClick: "OFF", fadeBeats: 0,
      });
      assert.ok(maxInfo.maxScore >= 400, `${m} Lv${lv} maxScore must be valid`);
    }

    // V2 Seed round-trip
    const code = encodeFullSeedCode({ timeSig: m, level: 7, tripletMode: 0, staccatoOn: false, ghostOn: false, numBars: 4, bpm: 85, seed: 0x4B21 });
    const dec = decodeFullSeedCode(code);
    assert.ok(dec && dec.timeSig === m && dec.level === 7 && dec.seed === 0x4B21, `V2 seed round-trip failed for ${m}`);

    // C1 Custom Score round-trip
    const samplePhr = generatePhrase(2, 6, 0, m, 0x5151, false, false, false);
    const c1 = encodeCustomScore(m, samplePhr.bars);
    const decC1 = decodeCustomScore(c1);
    assert.ok(decC1 && decC1.timeSig === m && decC1.bars.length === 2, `C1 custom round-trip failed for ${m}`);
  }
});

console.log(`\nPassed ${passed} safety-net checks.`);
