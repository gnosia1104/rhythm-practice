// AUTO-SYNCED FROM js/replay-grader.js — DO NOT EDIT DIRECTLY (run: node scripts/sync-edge-shared.mjs)
// Pure Server/Client Shared Replay Re-Grading Engine (ZERO DOM, ZERO state.js)
// Reconstructs the exact deterministic phrase timeline and grades raw note/release events
// identically in Browser, Node tests, and Supabase Deno Edge Functions!
import { TIME_SIGS, MIN_TRIPLET_LEVEL, generatePhrase, getDailyChallengeSpec } from "./rhythm.js";
import {
  GRADING_ENGINE_VERSION,
  getRestMuteGraceSec,
  linkRestNeighbors,
  isRestOwnedByEarlyNextNote,
  evaluateRestCompletion,
  getTimingThresholds,
  computeDetailedScore,
  computeScoreRank,
} from "./scoring.js";
import { buildRankedChartSpecForKey, ELEM_MAP, RANKED_TIERS, TIER_MAP, strHash32, mulberry32, gaussianRand } from "./ranked-tiers.js";

export function calcHitWindowSec({ bpm = 60, level = 1, timeSig = "4/4", tripletMode = 0 } = {}) {
  const ts = TIME_SIGS[timeSig] || TIME_SIGS["4/4"];
  const beatSec = 60 / Math.max(40, Math.min(240, Number(bpm) || 60));
  if (ts.compound) {
    return level >= 9 ? Math.min(0.115, (beatSec / 6) * 0.48) : Math.min(0.135, (beatSec / 3) * 0.46);
  }
  if (level >= 9) return Math.min(0.120, (beatSec / 4) * 0.48);
  const allowTri = !ts.compound && level >= MIN_TRIPLET_LEVEL;
  if (tripletMode > 0 && allowTri) return Math.min(0.135, (beatSec / 3) * 0.46);
  if (level <= 4) return Math.min(0.165, (beatSec / 2) * 0.46);
  return Math.min(0.150, (beatSec / 2) * 0.45);
}

export function preparePhraseTimeline(phrase, bpm) {
  const ts = TIME_SIGS[phrase.timeSig] || TIME_SIGS["4/4"];
  const clickSec = ts.clickSec(bpm);
  const tickSec = clickSec / ts.clickTicks;
  const countIn = ts.countInClicks * clickSec;
  const totalSlots = phrase.numBars * ts.barTicks;
  const targets = phrase.targets || [];
  const rests = phrase.rests || [];

  for (let i = 0; i < targets.length; i++) {
    const tgt = targets[i];
    const nextTgt = targets[i + 1];
    const gapSlots = nextTgt
      ? Math.max(0, nextTgt.globalSlot - (tgt.globalSlot + tgt.durSlots))
      : Math.max(0, totalSlots - (tgt.globalSlot + tgt.durSlots));
    tgt.timeSec = countIn + tgt.globalSlot * tickSec;
    tgt.durSec = tgt.durSlots * tickSec;
    tgt.endSec = tgt.timeSec + tgt.durSec;
    tgt.hasRestAfter = gapSlots >= 1;
    tgt.restEndSec = tgt.endSec + gapSlots * tickSec;
    tgt.hit = false;
    tgt.missed = false;
    tgt.errMs = null;
    tgt.hitTimeSec = null;
    tgt.sustainStatus = null;
    tgt.sustainRatio = null;
    tgt.bleedMs = 0;
    tgt.sustainDone = false;
  }
  for (const rst of rests) {
    rst.timeSec = countIn + rst.globalSlot * tickSec;
    rst.endSec = rst.timeSec + rst.durSlots * tickSec;
    rst.error = false;
    rst.passed = false;
    rst.errorKind = null;
  }
  linkRestNeighbors(targets, rests);
  const playDurationSec = countIn + totalSlots * tickSec;
  return { ts, clickSec, tickSec, countIn, playDurationSec };
}

export function encodeReplayBytesServer(targets, restErrs = 0, extraHits = 0) {
  const n = Math.min(240, (targets || []).length);
  const bytes = new Uint8Array(2 + n);
  bytes[0] = Math.min(250, Math.max(0, Math.round(restErrs || 0)));
  bytes[1] = Math.min(250, Math.max(0, Math.round(extraHits || 0)));
  for (let i = 0; i < n; i++) {
    const tgt = targets[i];
    if (!tgt || !tgt.hit || tgt.errMs === null || !Number.isFinite(tgt.errMs)) {
      bytes[2 + i] = 255;
    } else {
      bytes[2 + i] = Math.max(-125, Math.min(125, Math.round(tgt.errMs))) + 125;
    }
  }
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function buildServerPhraseForSpec(spec, seed) {
  const phrase = generatePhrase(
    spec.numBars,
    spec.level,
    spec.tripletMode || 0,
    spec.timeSig || "4/4",
    seed,
    Boolean(spec.staccatoOn),
    Boolean(spec.ghostOn),
    false,
    null
  );
  const tl = preparePhraseTimeline(phrase, spec.bpm);
  return { phrase, ...tl };
}

export function buildServerChallengeChart({ kind, boardOrChartKey, elemId = null, requestedBpm = null }) {
  if (kind === "daily" || kind === "dailyplus") {
    const isPlus = kind === "dailyplus";
    const dateStr = String(boardOrChartKey || "").split(":")[1] || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      throw new Error("invalid_daily_date");
    }
    const baseSpec = getDailyChallengeSpec(dateStr, isPlus);
    // Daily allows players to voluntarily bump BPM UP from base BPM for bonus challenge (never lower!)
    const effBpm = (Number.isFinite(Number(requestedBpm)) && Number(requestedBpm) >= baseSpec.bpm)
      ? Math.min(180, Math.round(Number(requestedBpm)))
      : baseSpec.bpm;
    const spec = {
      timeSig: baseSpec.timeSig,
      level: baseSpec.level,
      numBars: baseSpec.numBars,
      bpm: effBpm,
      tripletMode: baseSpec.tripletMode,
      staccatoOn: baseSpec.staccatoOn,
      ghostOn: baseSpec.ghostOn,
    };
    const built = buildServerPhraseForSpec(spec, baseSpec.seed);
    return { spec, seed: baseSpec.seed, ...built };
  }

  if (kind === "ranked") {
    const parts = String(boardOrChartKey || "").split(":");
    // Format: ranked:{tap|inst}:{elemId}:{YYYY-MM-DD}:{slot}
    const parsedElem = elemId || parts[2] || "ni";
    const entry = buildRankedChartSpecForKey(parsedElem, boardOrChartKey);
    const built = buildServerPhraseForSpec(entry.spec, entry.seed);
    return { spec: entry.spec, seed: entry.seed, elemId: entry.elemId || parsedElem, ...built };
  }

  throw new Error("unsupported_challenge_kind");
}

function markServerRestsInRange(rests, startSec, endSec, kind = "RING") {
  for (const rst of (rests || [])) {
    if (endSec > rst.timeSec + 0.01 && startSec < rst.endSec - 0.01) {
      if (!rst.error || (kind === "HIT" && rst.errorKind !== "HIT")) {
        rst.error = true;
        rst.passed = false;
        rst.errorKind = kind;
      }
    }
  }
}

function gradeHeldSustainServer(tgt, releaseSec, stillHeld, rests) {
  const heldSec = Math.max(0, releaseSec - tgt.hitTimeSec);
  const expectedSec = tgt.durSec;
  const ratio = expectedSec > 0 ? (heldSec / expectedSec) : 1;
  tgt.sustainRatio = Number(Math.max(0, Math.min(2.5, ratio)).toFixed(3));
  tgt.sustainDone = true;

  const restDurSec = Math.max(0, tgt.restEndSec - tgt.endSec);
  const muteGraceSec = getRestMuteGraceSec(restDurSec, tgt, null);
  const checkHold = expectedSec >= 0.30;
  const checkBleed = tgt.hasRestAfter && restDurSec >= 0.18;

  if (tgt.hasRestAfter && releaseSec > tgt.endSec) {
    tgt.bleedMs = Math.max(tgt.bleedMs || 0, (releaseSec - tgt.endSec) * 1000);
  }

  if (tgt.art === "ghost") {
    const maxGhostSec = Math.min(0.17, Math.max(0.115, expectedSec * 0.65));
    tgt.sustainStatus = (!stillHeld && heldSec <= maxGhostSec) ? "OK" : "LONG";
    return;
  }

  if (tgt.art === "staccato") {
    const stacBleed = checkBleed && (tgt.bleedMs > muteGraceSec * 1000 || (stillHeld && (releaseSec - tgt.endSec) > muteGraceSec));
    if (stacBleed || stillHeld || (ratio > 0.58 && heldSec > 0.14)) {
      tgt.sustainStatus = "LONG";
      if (stacBleed) {
        tgt.bleedMs = Math.max(tgt.bleedMs, (releaseSec - tgt.endSec) * 1000);
        markServerRestsInRange(rests, tgt.endSec, Math.max(releaseSec, tgt.endSec + tgt.bleedMs / 1000), "RING");
      }
    } else if (expectedSec >= 0.50 && ratio < 0.25) {
      tgt.sustainStatus = "SHORT";
    } else {
      tgt.sustainStatus = "OK";
    }
    return;
  }

  if (checkBleed && (tgt.bleedMs > muteGraceSec * 1000 || (stillHeld && (releaseSec - tgt.endSec) > muteGraceSec))) {
    tgt.sustainStatus = "LONG";
    tgt.bleedMs = Math.max(tgt.bleedMs, (releaseSec - tgt.endSec) * 1000);
    markServerRestsInRange(rests, tgt.endSec, Math.max(releaseSec, tgt.endSec + tgt.bleedMs / 1000), "RING");
  } else if (checkHold && ratio < 0.62) {
    tgt.sustainStatus = "SHORT";
  } else if (checkHold || checkBleed) {
    tgt.sustainStatus = "OK";
  }
}

function needsSustainMonitorServer(tgt) {
  return tgt.art === "staccato" || tgt.art === "ghost" || tgt.durSec >= 0.30
    || (tgt.hasRestAfter && (tgt.restEndSec - tgt.endSec) >= 0.18);
}

/**
 * Authoritative pure re-grading from raw note/release events.
 * Works identically for KEY/PAD/MIDI (full raw down/up timestamp grading) and AUDIO (extracted onset/sustain events).
 */
export function regradeRunFromEvents({ phrase, spec, events = [], restErrIndices = [], inputMode = "KEY", opts = {} }) {
  const mode = ["KEY", "AUDIO", "MIDI", "PAD", "BOTH"].includes(String(inputMode || "").toUpperCase())
    ? String(inputMode).toUpperCase()
    : "KEY";
  const isAudio = mode === "AUDIO" || mode === "BOTH";
  const tl = preparePhraseTimeline(phrase, spec.bpm);
  const win = calcHitWindowSec(spec);
  const targets = phrase.targets || [];
  const rests = phrase.rests || [];
  const cleanEvents = Array.isArray(events)
    ? events
      .slice(0, 600)
      .filter((e) => e && Number.isFinite(Number(e.t)) && Number(e.t) >= -0.5 && Number(e.t) <= tl.playDurationSec + 2.0)
      .map((e) => ({
        t: Number(e.t),
        rel: (e.rel !== null && e.rel !== undefined && Number.isFinite(Number(e.rel))) ? Number(e.rel) : null,
        stillHeld: Boolean(e.stillHeld),
        kind: e.kind === "GHOST" ? "GHOST" : (e.kind === "SLUR" ? "SLUR" : "NORMAL"),
        susStatus: ["OK", "SHORT", "LONG"].includes(e.susStatus) ? e.susStatus : null,
        susRatio: Number.isFinite(Number(e.susRatio)) ? Math.max(0, Math.min(2.5, Number(e.susRatio))) : null,
        bleedMs: Number.isFinite(Number(e.bleedMs)) ? Math.max(0, Math.min(2000, Number(e.bleedMs))) : 0,
      }))
      .sort((a, b) => a.t - b.t)
    : [];

  let extraHits = 0;
  let keyExtraHits = 0;
  let audioExtraHits = 0;
  let activeHeld = null; // { tgt, rel, stillHeld }

  const finalizeHeld = (untilSec, forcedStillHeld = null) => {
    if (!activeHeld || activeHeld.tgt.sustainDone) {
      activeHeld = null;
      return;
    }
    const relT = activeHeld.rel !== null ? Math.min(activeHeld.rel, untilSec) : untilSec;
    const stillHeld = forcedStillHeld !== null ? forcedStillHeld : activeHeld.stillHeld;
    gradeHeldSustainServer(activeHeld.tgt, Math.max(activeHeld.tgt.hitTimeSec, relT), stillHeld, rests);
    activeHeld = null;
  };

  for (const ev of cleanEvents) {
    if (ev.t < tl.countIn - win) continue;

    // Close any prior held note whose release happened before this event
    if (activeHeld && activeHeld.rel !== null && activeHeld.rel <= ev.t) {
      finalizeHeld(activeHeld.rel);
    }

    let best = null;
    let bestAbs = 999;
    const slurOnly = ev.kind === "SLUR";
    for (const tgt of targets) {
      if (tgt.hit || tgt.missed) continue;
      if (slurOnly && !tgt.slurIn) continue;
      const diff = Math.abs(ev.t - tgt.timeSec);
      if (diff <= win && diff < bestAbs) {
        bestAbs = diff;
        best = tgt;
      }
    }

    if (best) {
      if (activeHeld && !activeHeld.tgt.sustainDone) {
        finalizeHeld(ev.t, false);
      }
      best.hit = true;
      best.hitTimeSec = ev.t;
      best.errMs = (ev.t - best.timeSec) * 1000;

      if (!isAudio && mode !== "MIDI" && best.art === "ghost") {
        const isGhostHit = ev.kind === "GHOST";
        best.sustainStatus = isGhostHit ? "OK" : "LONG";
        best.sustainRatio = isGhostHit ? 0.25 : 1.0;
        best.sustainDone = true;
      } else if (!isAudio && mode !== "MIDI" && ev.kind === "GHOST") {
        best.ghostWrongKey = true;
        best.sustainStatus = "LONG";
        best.sustainRatio = 1.0;
        best.sustainDone = true;
      } else if (isAudio) {
        if (needsSustainMonitorServer(best)) {
          if (ev.rel !== null && ev.rel >= ev.t) {
            best.bleedMs = ev.bleedMs || 0;
            gradeHeldSustainServer(best, ev.rel, ev.stillHeld, rests);
          } else if (ev.susStatus) {
            best.sustainStatus = ev.susStatus;
            best.sustainRatio = ev.susRatio !== null ? ev.susRatio : (ev.susStatus === "OK" ? 0.9 : 0.45);
            best.bleedMs = ev.bleedMs || 0;
            best.sustainDone = true;
          } else {
            best.sustainStatus = "OK";
            best.sustainRatio = 0.88;
            best.sustainDone = true;
          }
        }
      } else if (needsSustainMonitorServer(best)) {
        if (ev.rel !== null && ev.rel >= ev.t) {
          activeHeld = { tgt: best, rel: ev.rel, stillHeld: ev.stillHeld };
        } else {
          // Missing release (e.g. instant tap without hold monitor or held past run end)
          const fallbackRel = best.art === "staccato" ? (ev.t + best.durSec * 0.32) : best.endSec;
          activeHeld = { tgt: best, rel: fallbackRel, stillHeld: false };
        }
      }
    } else {
      // Unmatched event: check rest HIT violation & count extra hit
      let hitRest = false;
      for (const rst of rests) {
        if (ev.t >= rst.timeSec && ev.t <= rst.endSec) {
          if (!isRestOwnedByEarlyNextNote(rst, ev.t, win)) {
            rst.error = true;
            rst.errorKind = "HIT";
            hitRest = true;
          }
          break;
        }
      }
      extraHits += 1;
      if (isAudio) audioExtraHits += 1;
      else keyExtraHits += 1;
      if (hitRest && activeHeld && !activeHeld.tgt.sustainDone) {
        finalizeHeld(ev.t, false);
      }
    }
  }

  if (activeHeld && !activeHeld.tgt.sustainDone) {
    finalizeHeld(activeHeld.rel !== null ? activeHeld.rel : tl.playDurationSec);
  }

  // Apply reported AUDIO ring/bleed rest violations (monotonic — client can only add rest errors, never remove!)
  if (Array.isArray(restErrIndices)) {
    for (const idx of restErrIndices) {
      const i = Math.floor(Number(idx));
      if (i >= 0 && i < rests.length && !rests[i].error) {
        rests[i].error = true;
        rests[i].errorKind = "RING";
      }
    }
  }

  for (const tgt of targets) {
    if (!tgt.hit) tgt.missed = true;
  }
  for (const rst of rests) {
    rst.checked = true;
    rst.passed = evaluateRestCompletion(rst);
  }

  const errs = targets.filter((tg) => tg.hit && tg.errMs !== null).map((tg) => tg.errMs);
  const total = targets.length;
  const hits = errs.length;
  const acc = total > 0 ? Number(((hits / total) * 100).toFixed(1)) : 0;
  let mean = 0, sd = 0;
  if (errs.length > 0) {
    mean = errs.reduce((a, b) => a + b, 0) / errs.length;
    sd = Math.sqrt(errs.reduce((s, e) => s + (e - mean) * (e - mean), 0) / errs.length);
  }
  mean = Number(mean.toFixed(1));
  sd = Number(sd.toFixed(1));
  const tw = getTimingThresholds(spec.bpm);
  const tight = errs.filter((e) => Math.abs(e) <= tw.tight).length;

  const susTargets = targets.filter((tg) => tg.hit && tg.sustainStatus);
  const restErrs = rests.filter((r) => r.error).length;
  const sustainStats = {
    total: susTargets.length,
    ok: susTargets.filter((tg) => tg.sustainStatus === "OK").length,
    short: susTargets.filter((tg) => tg.sustainStatus === "SHORT").length,
    long: susTargets.filter((tg) => tg.sustainStatus === "LONG").length,
    restErrs,
  };

  const cfg = {
    timeSig: spec.timeSig || "4/4",
    bpm: spec.bpm,
    inputMode: mode,
    midiOn: mode === "MIDI",
    soundOn: opts.soundOn !== false,
    showBeatNums: Boolean(opts.showBeatNums),
    showCursor: Boolean(opts.showCursor),
    blindGrade: Boolean(opts.blindGrade),
    gapClick: ["OFF", "1+1", "2+2", "1+3"].includes(opts.gapClick) ? opts.gapClick : "OFF",
    fadeBeats: Math.max(0, Math.min(2, Math.floor(Number(opts.fadeBeats) || 0))),
    pitchMode: false,
    pitchFreeMode: false,
  };

  const scoreDetail = computeDetailedScore(phrase, hits, total, sd, extraHits, restErrs, keyExtraHits, audioExtraHits, cfg);
  const rank = computeScoreRank({
    hits, total, tight, extra: extraHits,
    keyExtra: keyExtraHits, audioExtra: audioExtraHits, inputMode: mode,
    sustainStats, score: scoreDetail.score, maxScore: scoreDetail.maxScore,
  });

  // Anti-macro plausibility check: human sight-reading over 16+ notes virtually never hits SD < 1.5ms with |mean| < 0.8ms
  const suspicious = Boolean(hits >= 16 && sd < 1.5 && Math.abs(mean) < 0.8);
  const replayB64 = encodeReplayBytesServer(targets, restErrs, extraHits);

  return {
    engineVer: GRADING_ENGINE_VERSION,
    score: scoreDetail.score,
    maxScore: scoreDetail.maxScore,
    acc,
    mean,
    sd,
    tight,
    hits,
    total,
    restErrs,
    extraHits,
    rank: rank.grade,
    replayB64,
    noteCount: total,
    suspicious,
  };
}

/**
 * Deterministic server-side AI ghost generator — 100% bit-for-bit identical to ranked-ghost.js buildAiGhostForPhrase
 * so the server locks the exact same opponent score the player sees in the live ghost HUD!
 */
export function buildServerAiGhost(phrase, spec, elemOrTierId = "ni", seedSalt = 0, inputMode = "KEY") {
  const elem = ELEM_MAP.get(elemOrTierId) || null;
  const tier = elem ? (TIER_MAP.get(elem.poolTierId) || RANKED_TIERS[0]) : (TIER_MAP.get(elemOrTierId) || RANKED_TIERS[0]);
  const aiCfg = elem ? elem.ai : tier.ai;
  const baseRp = elem ? elem.minRp + 100 : tier.minRp + 150;
  const tgts = (phrase && phrase.targets) || [];
  const rand = mulberry32(strHash32(`AI:${elem ? elem.id : tier.id}:${phrase?.seed || 1}:${seedSalt}`));
  const winMs = Math.round(calcHitWindowSec(spec) * 1000);
  const susErrProb = Number.isFinite(aiCfg.sustainErrProb) ? aiCfg.sustainErrProb : 0.28;
  const extraProb = Number.isFinite(aiCfg.extraHitProb) ? aiCfg.extraHitProb : 0.04;

  const noteErrs = [];
  const sustainSim = [];
  let extraHits = 0;

  for (const tg of tgts) {
    const offbeat = ((tg.globalSlot || 0) % 12) !== 0;
    const hardArt = tg.art === "staccato" || tg.art === "ghost";
    const effHitRate = Math.max(0.50, aiCfg.hitRate - (offbeat ? 0.035 : 0) - (hardArt ? 0.04 : 0));
    if (rand() > effHitRate) {
      noteErrs.push(null);
      sustainSim.push(null);
      continue;
    }
    const rawErr = Math.round(aiCfg.biasMs + gaussianRand(rand) * aiCfg.sdMs);
    if (Math.abs(rawErr) > winMs) {
      noteErrs.push(null);
      sustainSim.push(null);
      continue;
    }
    noteErrs.push(Math.max(-125, Math.min(125, rawErr)));

    if (tg.art === "staccato") {
      const ok = rand() > susErrProb;
      sustainSim.push(ok
        ? { status: "OK", ratio: 0.38 + rand() * 0.16 }
        : { status: rand() < 0.75 ? "LONG" : "SHORT", ratio: 0.72 });
    } else if (tg.art === "ghost") {
      const ok = rand() > susErrProb;
      sustainSim.push(ok ? { status: "OK", ratio: 0.24 } : { status: "LONG", ratio: 0.85 });
    } else {
      const ok = rand() > susErrProb;
      sustainSim.push(ok
        ? { status: "OK", ratio: 0.72 + rand() * 0.22 }
        : { status: "SHORT", ratio: 0.38 + rand() * 0.20 });
    }
    if (rand() < extraProb) extraHits += 1;
  }

  const restCount = (phrase && phrase.rests) ? phrase.rests.length : 0;
  let restErrs = 0;
  for (let i = 0; i < restCount; i++) {
    if (rand() < aiCfg.restErrProb) restErrs += 1;
  }

  const mode = ["KEY", "AUDIO", "MIDI", "PAD", "BOTH"].includes(String(inputMode || "").toUpperCase())
    ? String(inputMode).toUpperCase()
    : "KEY";
  let hits = 0;
  const hitErrs = [];
  const simTargets = tgts.map((tg, i) => {
    const e = i < noteErrs.length ? noteErrs[i] : null;
    const isHit = e !== null && Number.isFinite(e);
    const sus = i < sustainSim.length ? sustainSim[i] : null;
    if (isHit) {
      hits += 1;
      hitErrs.push(e);
    }
    return {
      ...tg,
      hit: isHit,
      errMs: isHit ? e : null,
      missed: !isHit,
      sustainStatus: (isHit && sus) ? sus.status : null,
      sustainRatio: (isHit && sus) ? sus.ratio : null,
    };
  });
  let sd = 0;
  if (hitErrs.length > 1) {
    const m = hitErrs.reduce((a, b) => a + b, 0) / hitErrs.length;
    sd = Math.sqrt(hitErrs.reduce((s, v) => s + (v - m) ** 2, 0) / hitErrs.length);
  }
  const acc = tgts.length > 0 ? Number(((hits / tgts.length) * 100).toFixed(1)) : 0;
  const cfg = {
    timeSig: spec.timeSig || "4/4",
    bpm: spec.bpm,
    inputMode: mode,
    midiOn: mode === "MIDI",
    soundOn: true,
    showBeatNums: false,
    showCursor: false,
    blindGrade: false,
    gapClick: "OFF",
    fadeBeats: 0,
    pitchMode: false,
    pitchFreeMode: false,
  };
  const det = computeDetailedScore({ ...phrase, targets: simTargets }, hits, tgts.length, sd, extraHits, restErrs, null, null, cfg);
  return {
    source: "AI",
    nickname: aiCfg.name,
    tierId: tier.id,
    rating: baseRp,
    score: det.score,
    maxScore: det.maxScore,
    acc,
    sd: Number(sd.toFixed(1)),
  };
}
