#!/usr/bin/env node
// Phase 3-2 12-Level Curriculum Generator Verification Suite (1,000 trials per level)
// Usage: node tests/verify-12lv.mjs

import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { LEVELS, TIME_SIGS, generatePhrase } from "../js/rhythm.js";

const TRIALS_44 = 1000;

function barSig(bar) {
  return bar.map((bt) => bt.map((ev) => `${ev.slot}:${ev.dur}:${ev.rest ? "r" : "n"}:${ev.tuplet || ""}:${ev.tiedIn ? "i" : ""}${ev.tiedOut ? "o" : ""}`).join(",")).join("/");
}

function phraseSig(phrase) {
  return phrase.bars.map(barSig).join(" || ");
}

function inspectBarForbidden(lvId, bar, ts) {
  const errs = [];
  if (bar.length !== ts.beatsPerBar) {
    errs.push(`bar beat length ${bar.length} != ${ts.beatsPerBar}`);
    return errs;
  }
  // Never allow barline tie into beat 0 or out of last beat
  if (bar[0].length && bar[0][0].tiedIn) errs.push("barline tiedIn on beat 0");
  const lastBt = bar[bar.length - 1];
  if (lastBt.length && lastBt[lastBt.length - 1].tiedOut) errs.push("barline tiedOut on last beat");

  let off8RestCount = 0;
  let allRestBar = true;

  for (let btIdx = 0; btIdx < bar.length; btIdx++) {
    const bt = bar[btIdx];
    for (const ev of bt) {
      if (!ev.rest) allRestBar = false;
      const is16th = !ev.tuplet && (ev.dur === 3 || ev.dur === 9 || ev.slot === 3 || ev.slot === 9);
      const is8thOrDot4 = !ev.tuplet && (ev.dur === 6 || ev.dur === 18 || ev.slot === 6);
      const isTie = Boolean(ev.tiedIn || ev.tiedOut);

      if (lvId === 1 && ev.rest) errs.push("Lv1 rest forbidden");
      if (lvId <= 3 && (is8thOrDot4 || is16th)) errs.push(`Lv${lvId} 8th/16th forbidden`);
      if (lvId <= 6 && isTie) errs.push(`Lv${lvId} tie forbidden`);
      if (lvId === 4 && (ev.dur === 18 || (ev.rest && ev.dur === 6))) errs.push("Lv4 dot4 or 8th rest forbidden");
      if (lvId === 5 && ev.rest && ev.dur === 6) errs.push("Lv5 8th rest forbidden");
      if (lvId <= 8 && is16th) errs.push(`Lv${lvId} 16th forbidden`);
      if (lvId === 9 && (ev.dur === 9 || (ev.rest && (ev.dur === 3 || ev.dur === 9)) || isTie)) {
        errs.push("Lv9 dot8/16th-rest/tie forbidden");
      }
      if (lvId === 10 && isTie) errs.push("Lv10 tie forbidden");
    }

    // Beat-level pattern checks
    if (!ts.compound) {
      // Detect 8-4-8 (quarter starting on slot 6)
      const hasOffBeatQuarter = bt.some((ev) => !ev.rest && !ev.tuplet && ev.slot === 6 && ev.dur === 12);
      const has8rDot4 = bt.some((ev) => !ev.rest && !ev.tuplet && ev.slot === 6 && ev.dur === 18);
      if ((lvId <= 7) && (hasOffBeatQuarter || has8rDot4)) {
        errs.push(`Lv${lvId} 8-4-8 / 8r-dot4 forbidden`);
      }
      // Detect 8r-8 or 8-8r
      if (bt.length === 2 && bt[0].slot === 0 && bt[0].dur === 6 && bt[1].slot === 6 && bt[1].dur === 6 && !bt[0].tuplet && bt[0].rest !== bt[1].rest) {
        off8RestCount += 1;
      }
      // Detect 16-8-16 or 16r-8-16 (8th note on slot 3) or 16r-16-16r-16
      const hasMid8OnE = bt.some((ev) => !ev.rest && !ev.tuplet && ev.slot === 3 && ev.dur === 6);
      const hasDouble16Rest = bt.filter((ev) => ev.rest && ev.dur === 3).length >= 2;
      if (lvId === 9 && (hasMid8OnE || hasDouble16Rest)) {
        errs.push("Lv9 16th syncopation forbidden");
      }
      if (lvId === 10 && (hasMid8OnE || hasDouble16Rest)) {
        errs.push("Lv10 16-8-16 / double-16th-rest forbidden");
      }
    }
  }

  if (allRestBar) errs.push("100% silent bar generated");
  if (!ts.compound && lvId === 6) {
    const cap = Math.max(1, Math.round(ts.beatsPerBar * 0.5));
    if (off8RestCount > cap) errs.push(`Lv6 off8RestCount ${off8RestCount} > ${cap}`);
  }
  return errs;
}

console.log("=== Phase 3-2 Verification: Lv 1~12 × 1,000 Trials (4/4, 4 bars) ===");
console.log("Lv  Tier Tpl   | Forbidden | Seed100% | UniqBars | AvgDup/Run | 10-WinDup | Fallback% | Time(ms)");
console.log("---------------+-----------+----------+----------+------------+-----------+-----------+---------");

let overallFailures = 0;

for (const lv of LEVELS) {
  const t0 = performance.now();
  const uniqueBars = new Set();
  const phraseSigs = [];
  let forbiddenCount = 0;
  let seedMismatch = 0;
  let dupBarsInRunSum = 0;
  let totalFallbacks = 0;
  let totalBeatPicks = 0;
  let tiesSeen = 0;
  let off8RestSeen = 0;

  for (let i = 0; i < TRIALS_44; i++) {
    const seed = 0x1000 + ((lv.id * 4099 + i * 17) % 0xEFFF);
    const p = generatePhrase(4, lv.id, 0, "4/4", seed, false, false, false);
    totalFallbacks += (p.genStats && p.genStats.fallbacks) || 0;
    totalBeatPicks += (p.genStats && p.genStats.beatPicks) || 0;

    // Seed reproducibility check (100% deterministic)
    if (i < 100) {
      const p2 = generatePhrase(4, lv.id, 0, "4/4", seed, false, false, false);
      if (phraseSig(p) !== phraseSig(p2)) seedMismatch += 1;
    }

    const runBarSigs = [];
    for (const bar of p.bars) {
      const errs = inspectBarForbidden(lv.id, bar, TIME_SIGS["4/4"]);
      if (errs.length) {
        forbiddenCount += 1;
        if (forbiddenCount <= 3) console.error(`  [ERR Lv${lv.id} seed=${seed}]`, errs.join("; "));
      }
      const bs = barSig(bar);
      uniqueBars.add(bs);
      runBarSigs.push(bs);
      if (bar.some((bt) => bt.some((ev) => ev.tiedIn || ev.tiedOut))) tiesSeen += 1;
      if (bar.some((bt) => bt.length === 2 && bt[0].dur === 6 && bt[1].dur === 6 && bt[0].rest !== bt[1].rest)) off8RestSeen += 1;
    }
    const distinctInRun = new Set(runBarSigs).size;
    dupBarsInRunSum += (runBarSigs.length - distinctInRun);
    phraseSigs.push(phraseSig(p));
  }

  // Sliding 10-run window duplicate phrase check (991 windows across 1,000 trials)
  let tenWinDup = 0;
  for (let i = 0; i <= phraseSigs.length - 10; i++) {
    const win = new Set(phraseSigs.slice(i, i + 10));
    if (win.size < 10) tenWinDup += 1;
  }
  const tenWinDupPct = (tenWinDup / Math.max(1, phraseSigs.length - 9)) * 100;

  const elapsedMs = performance.now() - t0;
  const fbPct = totalBeatPicks > 0 ? (totalFallbacks / totalBeatPicks) * 100 : 0;
  const avgDup = dupBarsInRunSum / TRIALS_44;

  console.log(
    `Lv${String(lv.id).padStart(2)} ${lv.tier.padEnd(4)} ${lv.phraseTemplate.padEnd(5)} | ` +
    `${String(forbiddenCount).padStart(9)} | ` +
    `${(seedMismatch === 0 ? "100%" : `ERR(${seedMismatch})`).padStart(8)} | ` +
    `${String(uniqueBars.size).padStart(8)} | ` +
    `${avgDup.toFixed(2).padStart(10)} | ` +
    `${String(tenWinDup).padStart(9)} | ` +
    `${(fbPct.toFixed(3) + "%").padStart(9)} | ` +
    `${elapsedMs.toFixed(1).padStart(7)}`
  );

  if (seedMismatch !== 0) { console.error(`FAIL Lv${lv.id}: seed reproducibility failed`); overallFailures++; }
  if (forbiddenCount !== 0) { console.error(`FAIL Lv${lv.id}: forbidden patterns found (${forbiddenCount})`); overallFailures++; }
  if (fbPct >= 1.0) { console.error(`FAIL Lv${lv.id}: fallback rate ${fbPct.toFixed(3)}% >= 1%`); overallFailures++; }
  // All levels Lv 4..12 must hit strict 0 duplicates across all 991 sliding 10-run windows!
  if (lv.id >= 4 && tenWinDup > 0) { console.error(`FAIL Lv${lv.id}: 10-run window duplicate phrases (${tenWinDup})`); overallFailures++; }
  if (lv.tieProb > 0 && tiesSeen === 0) { console.error(`FAIL Lv${lv.id}: expected ties with tieProb=${lv.tieProb}`); overallFailures++; }
  if (lv.id === 6 && off8RestSeen === 0) { console.error("FAIL Lv6: expected 8th off-beat rests"); overallFailures++; }
}

// 2. Non-4/4 Time Signatures (2/4, 3/4, 5/4, 6/8) across all 12 levels
console.log("\n=== Meter Coverage (2/4, 3/4, 5/4, 6/8 × Lv 1~12 × 100 trials) ===");
for (const tsKey of ["2/4", "3/4", "5/4", "6/8"]) {
  const ts = TIME_SIGS[tsKey];
  let fb = 0, picks = 0, bad = 0;
  for (const lv of LEVELS) {
    for (let i = 0; i < 100; i++) {
      const seed = 0x2000 + lv.id * 997 + i * 13;
      const p = generatePhrase(4, lv.id, 0, tsKey, seed, false, false, false);
      fb += (p.genStats && p.genStats.fallbacks) || 0;
      picks += (p.genStats && p.genStats.beatPicks) || 0;
      for (const bar of p.bars) {
        if (bar.length !== ts.beatsPerBar) bad++;
        if (bar[0].length && bar[0][0].tiedIn) bad++;
        const lastBt = bar[bar.length - 1];
        if (lastBt.length && lastBt[lastBt.length - 1].tiedOut) bad++;
        if (bar.every((bt) => bt.every((ev) => ev.rest))) bad++;
      }
      if (p.targets.length < 1) bad++;
    }
  }
  const fbPct = picks > 0 ? (fb / picks) * 100 : 0;
  console.log(`  ${tsKey}: bad=${bad}, fallback=${fbPct.toFixed(3)}% (${fb}/${picks})`);
  if (bad > 0 || fbPct >= 1.0) overallFailures++;
}

// 3. Phrase length templates (2-bar front half, 8-bar repeat/vary, motific 8-bar preservation)
console.log("\n=== Phrase Length & Motific Checks ===");
{
  const p2 = generatePhrase(2, 4, 0, "4/4", 0x3333, false, false, false); // Lv4 AA'BB' -> [A, A'] (distinct tail)
  assert.equal(p2.bars.length, 2);
  assert.notEqual(barSig(p2.bars[0]), barSig(p2.bars[1]), "2-bar AA'BB' front half should vary A into A'");

  const p4abac = generatePhrase(4, 5, 0, "4/4", 0x3535, false, false, false); // Lv5 ABAC -> bar0 === bar2, bar1 !== bar0
  assert.equal(barSig(p4abac.bars[0]), barSig(p4abac.bars[2]), "4-bar ABAC should return bar 0 on bar 2");
  assert.notEqual(barSig(p4abac.bars[0]), barSig(p4abac.bars[1]), "4-bar ABAC should vary bar 1 from bar 0");

  const p4ab = generatePhrase(4, 6, 0, "4/4", 0x4444, false, false, false); // Lv6 ABAB' -> bar0 === bar2
  assert.equal(barSig(p4ab.bars[0]), barSig(p4ab.bars[2]), "4-bar ABAB' should repeat bar 0 on bar 2");

  const p4aa = generatePhrase(4, 10, 0, "4/4", 0x5555, false, false, false); // Lv10 AA'AB -> bar0 === bar2
  assert.equal(barSig(p4aa.bars[0]), barSig(p4aa.bars[2]), "4-bar AA'AB should repeat bar 0 on bar 2");

  const p8 = generatePhrase(8, 5, 0, "4/4", 0x6666, false, false, false); // Lv5 ABAC in 2 4-bar units
  assert.equal(p8.bars.length, 8);
  assert.equal(barSig(p8.bars[0]), barSig(p8.bars[2]), "8-bar ABAC section 1 repeats bar 0 on bar 2");
  assert.equal(barSig(p8.bars[4]), barSig(p8.bars[6]), "8-bar ABAC section 2 repeats bar 4 on bar 6");

  const pm8 = generatePhrase(8, 8, 0, "4/4", 0x7777, false, false, true);
  assert.equal(pm8.bars.length, 8);
  assert.ok(Array.isArray(pm8.motifMap) && pm8.motifMap[4]?.role === "M1_REP", "Motific 8-bar Real Book form preserved");
  console.log("  ✓ 2-bar, 4-bar, 8-bar templates & motific 8-bar song form OK");
}

// 4. Weakness Focus Drill (`focusSpec`) Compatibility
console.log("\n=== Weakness Focus Drill Compatibility ===");
{
  const focusTests = [
    { name: "and (Lv6)", lv: 6, tri: 0, spec: { target: "and" }, count: (p) => p.targets.filter((t) => !t.tuplet && t.slotInBeat === 6).length },
    { name: "e (Lv9)",   lv: 9, tri: 0, spec: { target: "e" },   count: (p) => p.targets.filter((t) => !t.tuplet && t.slotInBeat === 3).length },
    { name: "a (Lv10)",  lv: 10, tri: 0, spec: { target: "a" },  count: (p) => p.targets.filter((t) => !t.tuplet && t.slotInBeat === 9).length },
    { name: "rest (Lv6)",lv: 6, tri: 0, spec: { target: "rest" },count: (p) => p.rests.length },
    { name: "tri (Lv5)", lv: 5, tri: 1, spec: { target: "tri" }, count: (p) => p.targets.filter((t) => Boolean(t.tuplet)).length },
  ];
  for (const ft of focusTests) {
    let baseSum = 0, focSum = 0;
    for (let i = 0; i < 40; i++) {
      const seed = 0x8000 + i * 31;
      baseSum += ft.count(generatePhrase(4, ft.lv, ft.tri, "4/4", seed, false, false, false, null));
      focSum += ft.count(generatePhrase(4, ft.lv, ft.tri, "4/4", seed, false, false, false, ft.spec));
    }
    const baseAvg = baseSum / 40;
    const focAvg = focSum / 40;
    console.log(`  ✓ focus ${ft.name}: baseline ${baseAvg.toFixed(1)} → focused ${focAvg.toFixed(1)}`);
    if (focAvg <= baseAvg) {
      console.error(`  FAIL focus ${ft.name}: focused avg (${focAvg}) did not exceed baseline (${baseAvg})`);
      overallFailures++;
    }
  }
}

if (overallFailures > 0) {
  console.error(`\nFAILED with ${overallFailures} issue(s).`);
  process.exit(1);
}
console.log("\nALL Phase 3-2 12-level verification checks PASSED!");
