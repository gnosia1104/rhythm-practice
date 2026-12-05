// Live Hit Matching, Unified KEY/MIDI Sustain & Rest-Mute Grading, and Room Progress Push
import { app, audioIn, getTimeSig, hitWindowSec } from "./state.js";
import { getTimingThresholds, computeDetailedScore, isRestOwnedByEarlyNextNote } from "./scoring.js";
import { getAudioCtx } from "./audio-out.js";
import { closeSustainTarget, schedulePitchCheck } from "./audio-in.js?v=20261205i";
import { getRelativeDegreeName } from "./pitch-gen.js";
import { comparePitchClass } from "./pitch-detect.js?v=20261202v";
import { midiIn } from "./midi-in.js";
import { isRoomPlaying, notifyRoomLiveProgress } from "./room.js?v=20261205b";
import { isCallInputBlockedAt } from "./drills.js?v=20261205f";
import { onEndlessHit, onEndlessRestError, onEndlessExtraHit } from "./endless.js?v=20261203c";
import { checkSuddenDeathProgress } from "./sudden-death.js?v=20261205f";
import { onJuiceHit, onJuiceExtraHit } from "./juice.js?v=20261202u";
import { getActivePitchKeyId, releaseMidiPolyNote, clearAllPitchPianoVoices } from "./pitch-ui.js?v=20261204d";

let cbs = {
  setHitBadge: () => {},
};

export function initPlayGrading(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };
}

function closeHeldSustain(prop, releaseElapsed, stillHeld = false) {
  const active = app[prop];
  if (!active) return;
  const { tgt } = active;
  app[prop] = null;
  if (!tgt || tgt.sustainDone) return;
  if (tgt.hasRestAfter && releaseElapsed > tgt.endSec) {
    tgt.bleedMs = Math.max(tgt.bleedMs || 0, (releaseElapsed - tgt.endSec) * 1000);
  }
  closeSustainTarget(tgt, releaseElapsed, stillHeld);
}

function updateHeldSustainAndRests(elapsed, { enabled, prop, idKey, heldSet, tag }) {
  if (app.state !== "PLAY" || !enabled) return;
  const active = app[prop];
  if (active && !active.tgt.sustainDone) {
    const { tgt } = active;
    const isHeld = heldSet.has(active[idKey]);
    const restDurSec = Math.max(0, tgt.restEndSec - tgt.endSec);
    const monitorEndSec = tgt.art === "ghost"
      ? Math.min(tgt.endSec + 0.06, tgt.hitTimeSec + 0.24)
      : (tgt.hasRestAfter
        ? Math.min(tgt.restEndSec - 0.02, tgt.endSec + Math.min(0.32, Math.max(0.18, restDurSec * 0.8)))
        : tgt.endSec + 0.04);
    if (!isHeld) closeHeldSustain(prop, elapsed, false);
    else if (elapsed >= monitorEndSec) closeHeldSustain(prop, elapsed, true);
  }
  if (heldSet.size > 0) {
    for (const rst of (app.phrase.rests || [])) {
      if (rst.error) continue;
      if (isRestOwnedByEarlyNextNote(rst, elapsed)) continue;
      const restDur = rst.endSec - rst.timeSec;
      if (restDur < 0.14) continue;
      const graceStart = rst.timeSec + Math.min(0.10, restDur * 0.30);
      if (elapsed >= graceStart && elapsed <= rst.endSec) {
        rst.error = true;
        rst.passed = false;
        rst.errorKind = "RING";
        rst.ringErrorAtSec = elapsed;
        if (!app.blindGrade) {
          cbs.setHitBadge(`[${tag}] REST ERR !`, "err");
          app.dirtyScore = true;
        }
      }
    }
  }
}

export function closeMidiSustain(releaseElapsed, stillHeld = false) {
  closeHeldSustain("activeMidiSustain", releaseElapsed, stillHeld);
}

export function handleMidiNoteOff(midiNote) {
  releaseMidiPolyNote(midiNote);
  const ctx = getAudioCtx();
  if (!ctx || (app.state !== "COUNTIN" && app.state !== "PLAY")) return;
  if (app.activeMidiSustain && app.activeMidiSustain.note === midiNote) {
    closeMidiSustain(ctx.currentTime - app.startAudioT, false);
  }
}

export function handleMidiAllNotesOff() {
  clearAllPitchPianoVoices();
  const ctx = getAudioCtx();
  if (!ctx || (app.state !== "COUNTIN" && app.state !== "PLAY")) return;
  if (app.activeMidiSustain) {
    closeMidiSustain(ctx.currentTime - app.startAudioT, false);
  }
}

export function updateMidiSustainAndRests(elapsed) {
  updateHeldSustainAndRests(elapsed, {
    enabled: app.midiOn,
    prop: "activeMidiSustain",
    idKey: "note",
    heldSet: midiIn.heldNotes,
    tag: "MIDI",
  });
}

export function closeKeySustain(releaseElapsed, stillHeld = false) {
  closeHeldSustain("activeKeySustain", releaseElapsed, stillHeld);
}

export function updateKeySustainAndRests(elapsed) {
  const activeCode = app.activeKeySustain ? String(app.activeKeySustain.code || "") : "";
  updateHeldSustainAndRests(elapsed, {
    enabled: app.keyOn,
    prop: "activeKeySustain",
    idKey: "code",
    heldSet: app.heldKeyCodes,
    tag: activeCode.startsWith("TouchPad:") ? "PAD" : "KEY",
  });
}

export function closeKeyStaccato(releaseElapsed) {
  if (!app.activeKeyStac) return;
  const { tgt } = app.activeKeyStac;
  app.activeKeyStac = null;
  if (!tgt || tgt.sustainDone) return;
  const heldSec = Math.max(0, releaseElapsed - tgt.hitTimeSec);
  const ratio = tgt.durSec > 0 ? heldSec / tgt.durSec : 0;
  tgt.sustainRatio = ratio;
  tgt.sustainStatus = (ratio > 0.58 && heldSec > 0.14)
    ? "LONG"
    : ((tgt.durSec >= 0.50 && ratio < 0.22) ? "SHORT" : "OK");
  tgt.sustainDone = true;
  if (tgt._logEv) {
    tgt._logEv.rel = Number(releaseElapsed.toFixed(4));
    tgt._logEv.stillHeld = false;
    tgt._logEv.susStatus = tgt.sustainStatus;
    tgt._logEv.susRatio = Number(ratio.toFixed(3));
  }
  app.dirtyScore = true;
}

export function pushLiveRoomProgress() {
  if (!isRoomPlaying() || !app.phrase) return;
  const tgts = app.phrase.targets || [];
  const total = tgts.length;
  let hits = 0, missedNotes = 0, tight = 0;
  const tw = getTimingThresholds(app.bpm);
  const errs = [];
  for (const tg of tgts) {
    if (tg.hit) {
      hits += 1;
      if (tg.errMs !== null) {
        errs.push(tg.errMs);
        if (Math.abs(tg.errMs) <= tw.tight) tight += 1;
      }
    } else if (tg.missed) {
      missedNotes += 1;
    }
  }
  const restErrs = (app.phrase.rests || []).filter((r) => r.error).length;
  const doneNotes = hits + missedNotes;
  let sd = 0;
  if (errs.length > 1) {
    const m = errs.reduce((a, b) => a + b, 0) / errs.length;
    sd = Math.sqrt(errs.reduce((s, e) => s + (e - m) ** 2, 0) / errs.length);
  }
  const det = computeDetailedScore(app.phrase, hits, total, sd, app.extraHits, restErrs, app.keyExtraHits, app.audioExtraHits);
  notifyRoomLiveProgress({
    score: det.score,
    maxScore: det.maxScore,
    hits,
    total,
    doneNotes,
    misses: missedNotes + restErrs,
    acc: doneNotes > 0 ? (hits / doneNotes) * 100 : 100,
    tight,
  });
}

function gradeImmediatePitch(best, playedMidi, source, src) {
  if (!app.pitchMode || !best.pitch || !Number.isFinite(playedMidi) || best.art === "ghost") return null;
  const useRel = Boolean(app.pitchRelative && source !== "AUDIO");
  const cmp = comparePitchClass(playedMidi, best.pitch.midi, 45);
  const tgtLbl = useRel ? getRelativeDegreeName(best.pitch.midi, getActivePitchKeyId()) : best.pitch.name;
  const detLbl = useRel ? getRelativeDegreeName(Math.round(playedMidi), getActivePitchKeyId()) : cmp.detectedName;
  best.pitchOk = cmp.ok;
  best.detectedPitch = detLbl;
  best.pitchCents = 0;
  if (cmp.ok) return null;
  const signP = best.errMs >= 0 ? "+" : "";
  return { text: `[${src}] ${tgtLbl} ≠ ${detLbl} · ${signP}${best.errMs.toFixed(1)}ms`, cls: "err" };
}

function needsSustainMonitor(tgt) {
  return tgt.art === "staccato" || tgt.art === "ghost" || tgt.durSec >= 0.30
    || (tgt.hasRestAfter && (tgt.restEndSec - tgt.endSec) >= 0.18);
}

export function handleHit(hitAudioT, source, hitKind = "NORMAL", keyCode = null, playedMidi = null) {
  if (app.state !== "COUNTIN" && app.state !== "PLAY") return;
  const ts = getTimeSig();
  const countIn = ts.countInClicks * ts.clickSec(app.bpm);
  const elapsed = hitAudioT - app.startAudioT;
  const win = hitWindowSec();
  if (elapsed < countIn - win) return;
  if (app.crSchedule && isCallInputBlockedAt(app.crSchedule, elapsed, win)) return;

  const evEntry = {
    t: Number(elapsed.toFixed(4)),
    rel: null,
    stillHeld: false,
    kind: hitKind === "GHOST" ? "GHOST" : (hitKind === "SLUR" ? "SLUR" : "NORMAL"),
    src: source || "KEY",
  };
  if (Array.isArray(app.runEventLog) && app.runEventLog.length < 600) {
    app.runEventLog.push(evEntry);
  }

  let best = null;
  let bestAbs = 999;
  const slurOnly = (hitKind === "SLUR");
  for (const tgt of app.phrase.targets) {
    if (tgt.hit || tgt.missed) continue;
    if (slurOnly && !tgt.slurIn) continue;
    const diff = Math.abs(elapsed - tgt.timeSec);
    if (diff <= win && diff < bestAbs) {
      bestAbs = diff;
      best = tgt;
    }
  }

  const src = source === "AUDIO" ? "AUD" : (source === "MIDI" ? "MIDI" : (source === "PAD" ? "PAD" : "KEY"));
  if (source && app.runInputSources) app.runInputSources.add(source);
  if (best) {
    const isLegatoFromPrev = Boolean(best.slurIn);
    if (app.activeSustainTgt && !app.activeSustainTgt.sustainDone) {
      closeSustainTarget(app.activeSustainTgt, elapsed, false, isLegatoFromPrev && app.activeSustainTgt.slurOut);
    }
    if (app.activeMidiSustain && !app.activeMidiSustain.tgt.sustainDone) {
      if (isLegatoFromPrev && app.activeMidiSustain.tgt.slurOut && app.activeMidiSustain.tgt.art !== "staccato") {
        app.activeMidiSustain.tgt.sustainStatus = "OK";
        app.activeMidiSustain.tgt.sustainRatio = 1;
        app.activeMidiSustain.tgt.sustainDone = true;
        app.activeMidiSustain = null;
      } else {
        closeMidiSustain(elapsed, false);
      }
    }
    if (app.activeKeySustain && !app.activeKeySustain.tgt.sustainDone) {
      if (isLegatoFromPrev && app.activeKeySustain.tgt.slurOut && app.activeKeySustain.tgt.art !== "staccato") {
        app.activeKeySustain.tgt.sustainStatus = "OK";
        app.activeKeySustain.tgt.sustainRatio = 1;
        app.activeKeySustain.tgt.sustainDone = true;
        app.activeKeySustain = null;
      } else {
        closeKeySustain(elapsed, false);
      }
    }
    if (app.activeKeyStac) closeKeyStaccato(elapsed);

    best.hit = true;
    best.hitSource = source;
    best.hitTimeSec = elapsed;
    best.errMs = (elapsed - best.timeSec) * 1000;
    best._logEv = evEntry;
    if (hitKind === "SLUR") best.slurTriggered = true;

    // Prevent double-penalizing an Early note right after a rest: if an immediately preceding rest
    // was prematurely flagged RING inside this note's legal early hit window, clear that RING alarm.
    if (elapsed < best.timeSec) {
      for (const rst of (app.phrase.rests || [])) {
        if (rst.nextTgt === best && rst.error && rst.errorKind === "RING") {
          const flaggedAt = Number.isFinite(rst.ringErrorAtSec) ? rst.ringErrorAtSec : elapsed;
          if (flaggedAt >= best.timeSec - win - 0.02) {
            rst.error = false;
            rst.errorKind = null;
            rst.ringFrames = 0;
            rst.ringErrorAtSec = null;
          }
        }
      }
    }

    let artBadgeOverride = null;
    if (source === "AUDIO") {
      if (hitKind === "SLUR" && app.pitchMode && best.pitch) {
        best.pitchOk = true;
        best.detectedPitch = best.pitch.name;
        best.pitchCents = 0;
      } else if (app.pitchMode) {
        schedulePitchCheck(best, hitAudioT);
      }
      if (needsSustainMonitor(best)) {
        best.sustainFloor = Math.max(audioIn.threshold * 0.28, 0.005);
        best.peakLevel = audioIn.level;
        best.quietFrames = 0;
        best.lastAudibleSec = elapsed;
        app.activeSustainTgt = best;
      }
    } else if (source === "MIDI") {
      if (needsSustainMonitor(best)) app.activeMidiSustain = { tgt: best, note: keyCode };
      artBadgeOverride = gradeImmediatePitch(best, playedMidi, source, src);
    } else {
      if (best.art === "ghost") {
        const isGhostHit = hitKind === "GHOST";
        best.sustainStatus = isGhostHit ? "OK" : "LONG";
        best.sustainRatio = isGhostHit ? 0.25 : 1.0;
        best.sustainDone = true;
        if (!isGhostHit) artBadgeOverride = { text: "[KEY] GHOST ERR (F/D)", cls: "err" };
      } else if (hitKind === "GHOST") {
        best.ghostWrongKey = true;
        best.sustainStatus = "LONG";
        best.sustainRatio = 1.0;
        best.sustainDone = true;
        artBadgeOverride = { text: "[KEY] NOT GHOST !", cls: "err" };
      } else if (best.art === "staccato") {
        if (keyCode && app.heldKeyCodes.has(keyCode)) app.activeKeySustain = { tgt: best, code: keyCode };
        else if (keyCode) app.activeKeyStac = { tgt: best, code: keyCode };
        else { best.sustainStatus = "OK"; best.sustainRatio = 0.32; best.sustainDone = true; }
      } else if ((source === "KEY" || source === "PAD") && keyCode && app.heldKeyCodes.has(keyCode)) {
        if (best.durSec >= 0.30 || (best.hasRestAfter && (best.restEndSec - best.endSec) >= 0.18)) {
          app.activeKeySustain = { tgt: best, code: keyCode };
        }
      }
      const pitchOverride = gradeImmediatePitch(best, playedMidi, source, src);
      if (pitchOverride && !artBadgeOverride) artBadgeOverride = pitchOverride;
    }

    const tw = getTimingThresholds(app.bpm);
    const ae = Math.abs(best.errMs || 0);
    if (!app.blindGrade) {
      if (artBadgeOverride) {
        cbs.setHitBadge(artBadgeOverride.text, artBadgeOverride.cls);
      } else {
        const sign = best.errMs >= 0 ? "+" : "";
        const tag = ae <= tw.tight ? "TIGHT" : (best.errMs > 0 ? "LATE" : "EARLY");
        const cls = ae <= tw.tight ? "tight" : (ae <= tw.ok ? "warn" : "err");
        const gPrefix = (best.art === "ghost" && hitKind === "GHOST") ? "× " : "";
        let slurPrefix = "";
        if (hitKind === "SLUR" && best.pitch) {
          const bIdx = app.phrase.targets.indexOf(best);
          const prevT = bIdx > 0 ? app.phrase.targets[bIdx - 1] : null;
          const pMidi = (prevT && prevT.pitch) ? prevT.pitch.midi : null;
          slurPrefix = (pMidi !== null && best.pitch.midi !== pMidi) ? (best.pitch.midi > pMidi ? "H · " : "P · ") : "⌒ · ";
        }
        const useRelBadge = Boolean(app.pitchRelative && source !== "AUDIO");
        const okLbl = best.pitch ? (useRelBadge ? getRelativeDegreeName(best.pitch.midi, getActivePitchKeyId()) : best.pitch.name) : "";
        const pPrefix = (app.pitchMode && best.pitch && best.pitchOk === true && !slurPrefix) ? `${okLbl} · ` : "";
        cbs.setHitBadge(`[${src}] ${gPrefix}${slurPrefix}${pPrefix}${sign}${best.errMs.toFixed(1)}ms ${tag}`, cls);
      }
      app.dirtyScore = true;
    }
    onJuiceHit({
      tier: ae <= tw.tight ? "tight" : (ae <= tw.ok ? "ok" : "bad"),
      isGhost: best.art === "ghost" && hitKind === "GHOST",
      pitchBad: best.pitchOk === false,
      source,
    });
    onEndlessHit(best);
  } else {
    app.extraHits += 1;
    if (source === "AUDIO") app.audioExtraHits += 1;
    else app.keyExtraHits += 1;
    onJuiceExtraHit(source);
    const hitRest = (app.phrase.rests || []).find((rst) => elapsed >= rst.timeSec && elapsed <= rst.endSec) || null;
    if (hitRest) {
      hitRest.error = true;
      hitRest.passed = false;
      hitRest.errorKind = "HIT";
      if (!hitRest.hpCounted) {
        hitRest.hpCounted = true;
        onEndlessRestError();
      }
      if (!app.blindGrade) app.dirtyScore = true;
      pushLiveRoomProgress();
      checkSuddenDeathProgress();
    } else {
      onEndlessExtraHit();
    }
    if (!app.blindGrade) cbs.setHitBadge(hitRest ? `[${src}] REST ERR !` : `[${src}] EXTRA !`, "err");
  }
  pushLiveRoomProgress();
}
