#!/usr/bin/env node
// Phase 3-5 Offline Difficulty Evaluator Analysis (Calibration vs Held-Out Validation Split)
// Strictly read-only analysis — evaluator.js is NOT connected to generator, scoring, or ranked.
// Usage: node tests/eval-12lv.mjs

import { app } from "../js/state.js";
import { TIME_SIGS, LEVELS, generatePhrase } from "../js/rhythm.js";
import { computeChartMaxInfo } from "../js/scoring.js";
import { calcPhraseMetrics } from "../js/evaluator.js";

const N_PER_LV = 300;
const CAL_SEED_BASE = 0x1000;
const VAL_SEED_BASE = 0x9000; // strictly disjoint held-out validation seeds

app.bpm = 80;
app.timeSig = "4/4";
app.inputMode = "KEY";
app.keyOn = true; app.audioOn = false; app.midiOn = false;
app.soundOn = true; app.showBeatNums = false; app.showCursor = false; app.blindGrade = false;
app.gapClick = "OFF"; app.fadeBeats = 0; app.pitchMode = false; app.pitchFreeMode = false;

const ts = TIME_SIGS["4/4"];
const tickSec = ts.clickSec(80) / ts.clickTicks;
const countIn = ts.countInClicks * ts.clickSec(80);

function evalDataset(seedBase) {
  const byLv = {};
  for (const lv of LEVELS) {
    const rows = [];
    for (let i = 0; i < N_PER_LV; i++) {
      const seed = seedBase + ((lv.id * 997 + i * 29) % 0x6FFF);
      const p = generatePhrase(4, lv.id, 0, "4/4", seed, false, false, false);
      const totalSlots = p.numBars * ts.barTicks;
      p.targets.forEach((tgt, idx) => {
        const next = p.targets[idx + 1];
        const gapSlots = next
          ? Math.max(0, next.globalSlot - (tgt.globalSlot + tgt.durSlots))
          : Math.max(0, totalSlots - (tgt.globalSlot + tgt.durSlots));
        tgt.timeSec = countIn + tgt.globalSlot * tickSec;
        tgt.durSec = tgt.durSlots * tickSec;
        tgt.endSec = tgt.timeSec + tgt.durSec;
        tgt.hasRestAfter = gapSlots >= 1;
        tgt.restEndSec = tgt.endSec + gapSlots * tickSec;
      });
      const maxInfo = computeChartMaxInfo(p);
      const ev = calcPhraseMetrics(p.bars, "4/4");
      rows.push({
        lv: lv.id,
        seed,
        maxScore: maxInfo.maxScore,
        notes: p.targets.length,
        ...ev,
      });
    }
    byLv[lv.id] = rows;
  }
  return byLv;
}

function spearman(xs, ys) {
  const rank = (arr) => {
    const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const out = new Array(arr.length);
    for (let i = 0; i < indexed.length; ) {
      let j = i;
      while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) j++;
      const avgRank = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) out[indexed[k].i] = avgRank;
      i = j + 1;
    }
    return out;
  };
  const rx = rank(xs);
  const ry = rank(ys);
  const n = xs.length;
  const mx = rx.reduce((s, v) => s + v, 0) / n;
  const my = ry.reduce((s, v) => s + v, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mx;
    const b = ry[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return num / Math.sqrt(dx * dy);
}

function printSummary(label, byLv) {
  console.log(`\n=== ${label} (N=${N_PER_LV}/level, 80 BPM, 4/4, KEY) ===`);
  console.log("Lv  | LHL   | IOI   | EvalMed | EvalMean | EvalInv% | CurMaxMean | CurMaxInv%");
  console.log("----+-------+-------+---------+----------+----------+------------+-----------");
  const lvIds = [];
  const evalMeans = [];
  const maxMeans = [];
  const allLvs = [];
  const allEvals = [];
  const allMaxs = [];

  for (const lv of LEVELS) {
    const rows = byLv[lv.id];
    const evals = rows.map((r) => r.phraseDiff).sort((a, b) => a - b);
    const lhlMean = rows.reduce((s, r) => s + r.lhlMean, 0) / rows.length;
    const ioiMean = rows.reduce((s, r) => s + r.ioiMean, 0) / rows.length;
    const evalMean = evals.reduce((s, v) => s + v, 0) / evals.length;
    const maxMean = rows.reduce((s, r) => s + r.maxScore, 0) / rows.length;

    lvIds.push(lv.id);
    evalMeans.push(evalMean);
    maxMeans.push(maxMean);
    for (const r of rows) {
      allLvs.push(lv.id);
      allEvals.push(r.phraseDiff);
      allMaxs.push(r.maxScore);
    }

    let evalInvStr = "   —    ";
    let maxInvStr = "   —    ";
    if (lv.id > 1) {
      const prev = byLv[lv.id - 1];
      let eInv = 0, mInv = 0;
      for (let i = 0; i < N_PER_LV; i++) {
        if (prev[i].phraseDiff > rows[i].phraseDiff) eInv++;
        if (prev[i].maxScore > rows[i].maxScore) mInv++;
      }
      evalInvStr = `${((eInv / N_PER_LV) * 100).toFixed(1)}%`.padStart(8);
      maxInvStr = `${((mInv / N_PER_LV) * 100).toFixed(1)}%`.padStart(8);
    }

    console.log(
      `Lv${String(lv.id).padStart(2)}| ${lhlMean.toFixed(3)} | ${ioiMean.toFixed(3)} | ` +
      `${evals[Math.floor(N_PER_LV / 2)].toFixed(1).padStart(7)} | ` +
      `${evalMean.toFixed(1).padStart(8)} | ${evalInvStr} | ` +
      `${Math.round(maxMean).toString().padStart(10)} | ${maxInvStr}`
    );
  }

  console.log(`\n  Level-Mean Spearman rho (Lv 1..12): EvalDiff = ${spearman(lvIds, evalMeans).toFixed(4)}  vs  Current MaxScore = ${spearman(lvIds, maxMeans).toFixed(4)}`);
  console.log(`  Per-Chart  Spearman rho (N=3,600) : EvalDiff = ${spearman(allLvs, allEvals).toFixed(4)}  vs  Current MaxScore = ${spearman(allLvs, allMaxs).toFixed(4)}`);

  // Count how many adjacent level means are strictly monotonic (mean[lv] > mean[lv-1])
  let evalMono = 0, maxMono = 0;
  for (let i = 1; i < lvIds.length; i++) {
    if (evalMeans[i] > evalMeans[i - 1]) evalMono++;
    if (maxMeans[i] > maxMeans[i - 1]) maxMono++;
  }
  console.log(`  Adjacent Level-Mean Monotonicity  : EvalDiff = ${evalMono}/11  vs  Current MaxScore = ${maxMono}/11`);
}

const cal = evalDataset(CAL_SEED_BASE);
const val = evalDataset(VAL_SEED_BASE);
printSummary("Calibration Set (0x1000..)", cal);
printSummary("Held-Out Validation Set (0x9000..)", val);

// Held-out multi-meter sanity check (2/4, 3/4, 5/4, 6/8; N=100/level)
console.log("\n=== Held-Out Multi-Meter Sanity Check (0x9000.., N=100/level) ===");
for (const tsKey of ["2/4", "3/4", "5/4", "6/8"]) {
  const mTs = TIME_SIGS[tsKey];
  const mTickSec = mTs.clickSec(80) / mTs.clickTicks;
  const mCountIn = mTs.countInClicks * mTs.clickSec(80);
  app.timeSig = tsKey;
  const lvIds = [];
  const evalMeans = [];
  const maxMeans = [];
  for (const lv of LEVELS) {
    let eSum = 0, mSum = 0;
    for (let i = 0; i < 100; i++) {
      const seed = VAL_SEED_BASE + ((lv.id * 997 + i * 29) % 0x6FFF);
      const p = generatePhrase(4, lv.id, 0, tsKey, seed, false, false, false);
      const totalSlots = p.numBars * mTs.barTicks;
      p.targets.forEach((tgt, idx) => {
        const next = p.targets[idx + 1];
        const gapSlots = next
          ? Math.max(0, next.globalSlot - (tgt.globalSlot + tgt.durSlots))
          : Math.max(0, totalSlots - (tgt.globalSlot + tgt.durSlots));
        tgt.timeSec = mCountIn + tgt.globalSlot * mTickSec;
        tgt.durSec = tgt.durSlots * mTickSec;
        tgt.endSec = tgt.timeSec + tgt.durSec;
        tgt.hasRestAfter = gapSlots >= 1;
        tgt.restEndSec = tgt.endSec + gapSlots * mTickSec;
      });
      eSum += calcPhraseMetrics(p.bars, tsKey).phraseDiff;
      mSum += computeChartMaxInfo(p).maxScore;
    }
    lvIds.push(lv.id);
    evalMeans.push(eSum / 100);
    maxMeans.push(mSum / 100);
  }
  let eMono = 0, mMono = 0;
  for (let i = 1; i < lvIds.length; i++) {
    if (evalMeans[i] > evalMeans[i - 1]) eMono++;
    if (maxMeans[i] > maxMeans[i - 1]) mMono++;
  }
  console.log(
    `  ${tsKey} | Level-Mean rho: Eval=${spearman(lvIds, evalMeans).toFixed(4)} vs Max=${spearman(lvIds, maxMeans).toFixed(4)} | ` +
    `Mono: Eval=${eMono}/11 vs Max=${mMono}/11`
  );
}
