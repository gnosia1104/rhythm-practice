// Custom Rhythm Score Editor & Serverless Seed/URL Loader
import { TIME_SIGS, BAR_OPTIONS, encodeCustomScore, decodeCustomScore, decodeFullSeedCode, buildPhraseFromBars } from "./rhythm.js";
import { app, edState, getTimeSig, currentFullSeedCode } from "./state.js";
import { t } from "./i18n.js";
import { ED_SIMPLE_GROUPS, ED_68_GROUPS, ED_ATOMIC_DURATIONS, getStampLabel, createMiniStampSvg, createSingleNoteSvg } from "./editor-stamps.js";
export { ED_SIMPLE_GROUPS, ED_68_GROUPS, ED_ATOMIC_DURATIONS, createMiniStampSvg, createSingleNoteSvg };
import { ensureAudioCtx, scheduleBassNote, stopScheduledAudio } from "./audio-out.js";
import { spellBassMidi, midiToFreq } from "./pitch-gen.js";
import { stopCalibration } from "./calibration.js";
import { buildShareUrl, copyToClipboard, flashBtnText } from "./share-card.js?v=20261206b";

const edCbs = {
  stopRun: () => {},
  resetTargets: () => {},
  updateMeta: () => {},
  setHitBadge: () => {},
  loadDailyChallenge: () => {},
  newPhrase: () => {},
  syncPitchUi: () => {},
  playDemo: () => {},
  startPlay: () => {},
  applyPitchIfNeeded: () => {},
};

const MAX_ED_UNDO = 30;

export function pushEdUndo() {
  if (!edState.bars || !edState.bars.length) return;
  edState.undoStack.push({
    timeSig: edState.timeSig,
    bars: cloneBars(edState.bars),
    selBar: edState.selBar,
    selBeat: edState.selBeat,
    selTick: edState.selTick || 0,
  });
  if (edState.undoStack.length > MAX_ED_UNDO) {
    edState.undoStack.shift();
  }
}

export function undoEditor() {
  if (!edState.undoStack.length) return false;
  const snap = edState.undoStack.pop();
  edState.timeSig = snap.timeSig;
  edState.bars = cloneBars(snap.bars);
  edState.selBar = snap.selBar;
  edState.selBeat = snap.selBeat;
  edState.selTick = Number.isFinite(snap.selTick) ? snap.selTick : (snap.selBeat * (TIME_SIGS[snap.timeSig]?.beatTicks || 12));
  applyCustomToApp();
  renderEditorUi();
  const msgEl = document.getElementById("edMsg");
  if (msgEl) {
    msgEl.style.color = "var(--muted)";
    msgEl.textContent = t("edUndone");
  }
  return true;
}

export function stepSelectedBeat(delta) {
  stepEditorNoteCursor(delta);
}

export function duplicateSelectedBar() {
  if (!edState.bars.length) return;
  const srcIdx = Math.max(0, Math.min(edState.bars.length - 1, edState.selBar));
  let dstIdx = srcIdx + 1;
  if (dstIdx >= edState.bars.length) {
    if (edState.bars.length >= 8) return;
    pushEdUndo();
    edState.bars.push(cloneBars([edState.bars[srcIdx]])[0]);
  } else {
    pushEdUndo();
    edState.bars[dstIdx] = cloneBars([edState.bars[srcIdx]])[0];
  }
  edState.selBar = dstIdx;
  edState.selBeat = 0;
  edState.selTick = 0;
  applyCustomToApp();
  renderEditorUi();
  const msgEl = document.getElementById("edMsg");
  if (msgEl) {
    msgEl.style.color = "var(--green)";
    msgEl.textContent = t("edDupDone", srcIdx + 1, dstIdx + 1);
  }
}

export function cloneBars(bars) {
  return bars.map(bar => bar.map(beat => beat.map(ev => ({ ...ev }))));
}

export function makeDefaultBeat(ts) {
  return [{ slot: 0, dur: ts.beatTicks, rest: false, tuplet: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null }];
}

export function makeDefaultBar(timeSigKey) {
  const ts = TIME_SIGS[timeSigKey] || TIME_SIGS["4/4"];
  const bar = [];
  for (let bt = 0; bt < ts.beatsPerBar; bt++) bar.push(makeDefaultBeat(ts));
  return bar;
}

export function spanLengthAt(bar, btIdx, ts) {
  const evs = bar[btIdx];
  if (!evs || !evs.length) return 1;
  // Check 2-beat quarter-note triplet ("4t")
  if (evs[0].tuplet === "4t" && evs[0].slot === 0 && btIdx + 1 < bar.length) return 2;
  const total = evs.reduce((s, e) => s + e.dur, 0);
  if (total > ts.beatTicks) {
    return Math.min(bar.length - btIdx, Math.ceil(total / ts.beatTicks));
  }
  return 1;
}

export function findBeatOwner(bar, btIdx, ts) {
  for (let i = btIdx; i >= 0; i--) {
    if (bar[i] && bar[i].length > 0) {
      const sp = spanLengthAt(bar, i, ts);
      if (i + sp > btIdx) return { owner: i, span: sp };
      break;
    }
  }
  return { owner: btIdx, span: 1 };
}

export function sanitizeBarTies(bar, ts) {
  for (let bt = 0; bt < bar.length; bt++) {
    for (const ev of bar[bt]) {
      if (ev.rest) {
        ev.tiedIn = false; ev.tiedOut = false;
        ev.slurIn = false; ev.slurOut = false;
        ev.art = null;
      } else if (ev.art === "ghost") {
        ev.slurIn = false; ev.slurOut = false;
      }
    }
  }
  for (let bt = 1; bt < bar.length; bt++) {
    const curr = bar[bt];
    if (!curr.length) continue;
    const prev = bar[bt - 1];
    const prevEv = prev.length ? prev[prev.length - 1] : null;
    const firstEv = curr[0];
    const valid = prevEv && !prevEv.rest && !firstEv.rest && !prevEv.tuplet && !firstEv.tuplet &&
      (prevEv.slot + prevEv.dur === ts.beatTicks) && firstEv.slot === 0 &&
      (prevEv.tiedOut && firstEv.tiedIn);
    if (!valid) {
      if (prevEv) prevEv.tiedOut = false;
      firstEv.tiedIn = false;
    } else {
      prevEv.art = null;
      firstEv.art = null;
      prevEv.slurOut = false;
      firstEv.slurIn = false;
      if (Number.isFinite(prevEv.midi)) firstEv.midi = prevEv.midi;
    }
  }
}

export function sanitizeAllEditorTies(bars, ts) {
  if (!Array.isArray(bars) || !bars.length) return;
  for (let b = 0; b < bars.length; b++) {
    const bar = bars[b];
    if (!bar || !bar.length) continue;
    // Validate cross-barline tie into beat 0 of bar b
    const firstBeat = bar[0];
    if (firstBeat && firstBeat.length) {
      const firstEv = firstBeat[0];
      if (b === 0) {
        firstEv.tiedIn = false;
      } else {
        const prevBar = bars[b - 1];
        const prevBeat = prevBar && prevBar.length ? prevBar[prevBar.length - 1] : null;
        const prevEv = prevBeat && prevBeat.length ? prevBeat[prevBeat.length - 1] : null;
        const valid = prevEv && !prevEv.rest && !firstEv.rest && !prevEv.tuplet && !firstEv.tuplet &&
          (prevEv.slot + prevEv.dur === ts.beatTicks) && firstEv.slot === 0 &&
          (prevEv.tiedOut && firstEv.tiedIn);
        if (!valid) {
          if (prevEv) prevEv.tiedOut = false;
          firstEv.tiedIn = false;
        } else {
          prevEv.art = null;
          firstEv.art = null;
          prevEv.slurOut = false;
          firstEv.slurIn = false;
          if (Number.isFinite(prevEv.midi)) firstEv.midi = prevEv.midi;
        }
      }
    }
    sanitizeBarTies(bar, ts);
  }
  const lastBar = bars[bars.length - 1];
  const lastBeat = lastBar && lastBar.length ? lastBar[lastBar.length - 1] : null;
  if (lastBeat && lastBeat.length) lastBeat[lastBeat.length - 1].tiedOut = false;

  // Validate all intra-beat, cross-beat, and cross-barline slurs (distinct pitches, zero gap, non-rest, non-ghost, non-tied)
  const flat = [];
  for (let b = 0; b < bars.length; b++) {
    const bar = bars[b] || [];
    for (let bt = 0; bt < bar.length; bt++) {
      for (const ev of (bar[bt] || [])) {
        const gStart = b * ts.barTicks + bt * ts.beatTicks + (ev.slot || 0);
        flat.push({ ev, gStart, gEnd: gStart + (ev.dur || ts.beatTicks) });
      }
    }
  }
  if (!flat.length) return;
  flat[0].ev.slurIn = false;
  flat[flat.length - 1].ev.slurOut = false;
  for (let i = 1; i < flat.length; i++) {
    const prev = flat[i - 1];
    const curr = flat[i];
    const pEv = prev.ev;
    const cEv = curr.ev;
    const diffPitch = !(Number.isFinite(pEv.midi) && Number.isFinite(cEv.midi)) || (pEv.midi !== cEv.midi);
    const validSlur = Boolean(
      !pEv.rest && !cEv.rest &&
      pEv.art !== "ghost" && cEv.art !== "ghost" &&
      !cEv.tiedIn && !(pEv.tiedOut && cEv.tiedIn) &&
      prev.gEnd === curr.gStart &&
      pEv.slurOut && cEv.slurIn &&
      diffPitch
    );
    if (!validSlur) {
      pEv.slurOut = false;
      cEv.slurIn = false;
    }
  }
}

const VALID_TICK_DURS = new Set([3, 4, 6, 8, 9, 12, 18, 24, 36, 48]);

function flattenBarSpans(bar, ts) {
  const spans = [];
  for (let bt = 0; bt < bar.length; bt++) {
    for (const ev of (bar[bt] || [])) {
      const start = bt * ts.beatTicks + (ev.slot || 0);
      const dur = ev.dur || ts.beatTicks;
      spans.push({ ...ev, start, end: start + dur, dur });
    }
  }
  spans.sort((a, b) => a.start - b.start);
  return spans;
}

function decomposeBeatChunk(start, end, ts, isTriplet = false) {
  const out = [];
  let pos = start;
  const choices = isTriplet ? [8, 4] : (ts.compound ? [18, 12, 9, 6, 3] : [12, 9, 6, 3]);
  while (pos < end) {
    const rem = end - pos;
    let pick = choices[choices.length - 1];
    for (const d of choices) {
      if (d <= rem) { pick = d; break; }
    }
    if (pick > rem) pick = rem;
    out.push({ start: pos, end: pos + pick, dur: pick });
    pos += pick;
  }
  return out;
}

function fillRestRange(start, end, ts, tuplet = null) {
  const out = [];
  if (end <= start) return out;
  if (tuplet === "8t" || tuplet === "4t") {
    const unit = tuplet === "4t" ? 8 : 4;
    for (let pos = start; pos < end; pos += unit) {
      const d = Math.min(unit, end - pos);
      out.push({ start: pos, end: pos + d, dur: d, rest: true, tuplet, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null });
    }
    return out;
  }
  let pos = start;
  while (pos < end) {
    const bt = Math.floor(pos / ts.beatTicks);
    const beatStart = bt * ts.beatTicks;
    const beatEnd = Math.min(end, beatStart + ts.beatTicks);
    // Use clean half-rest (24) on beat 0 or beat 2 in simple meter when 2 full beats are empty
    if (!ts.compound && pos === beatStart && (bt === 0 || bt === 2) && end - pos >= 24 && beatStart + 24 <= ts.barTicks) {
      out.push({ start: pos, end: pos + 24, dur: 24, rest: true, tuplet: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null });
      pos += 24;
      continue;
    }
    for (const ch of decomposeBeatChunk(pos, beatEnd, ts, false)) {
      out.push({ start: ch.start, end: ch.end, dur: ch.dur, rest: true, tuplet: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null });
    }
    pos = beatEnd;
  }
  return out;
}

function packFlatToBar(spans, ts) {
  const beats = Array.from({ length: ts.beatsPerBar }, () => []);
  const sorted = [...spans].sort((a, b) => a.start - b.start);

  const pushEv = (bt, slot, dur, proto, flags = {}) => {
    const ev = {
      slot,
      dur,
      rest: Boolean(proto.rest),
      tuplet: proto.tuplet || null,
      tiedIn: Boolean(flags.tiedIn ?? proto.tiedIn),
      tiedOut: Boolean(flags.tiedOut ?? proto.tiedOut),
      slurIn: Boolean(flags.slurIn ?? proto.slurIn),
      slurOut: Boolean(flags.slurOut ?? proto.slurOut),
      art: proto.rest ? null : (flags.art !== undefined ? flags.art : (proto.art || null)),
    };
    if (!ev.rest && Number.isFinite(proto.midi)) ev.midi = proto.midi;
    beats[bt].push(ev);
  };

  for (const sp of sorted) {
    if (sp.dur <= 0 || sp.start < 0 || sp.start >= ts.barTicks) continue;
    const bt = Math.floor(sp.start / ts.beatTicks);
    const slot = sp.start % ts.beatTicks;
    const end = Math.min(ts.barTicks, sp.start + sp.dur);
    const dur = end - sp.start;

    const fitsInBeat = (slot + dur <= ts.beatTicks) && VALID_TICK_DURS.has(dur);
    const isNativeMultiBeat = (
      slot === 0 && !sp.tuplet && (
        dur === 48 ||
        dur === 36 ||
        (dur === 24 && !ts.compound) ||
        (dur === 18 && !ts.compound && bt + 1 < ts.beatsPerBar)
      )
    );
    const isQuarterTriplet = (sp.tuplet === "4t" && dur === 8);

    if (fitsInBeat || isNativeMultiBeat || isQuarterTriplet) {
      pushEv(bt, slot, dur, sp);
      continue;
    }

    // Split across beat boundaries (and decompose non-standard durations) with automatic ties for notes
    const pieces = [];
    let pos = sp.start;
    while (pos < end) {
      const pBt = Math.floor(pos / ts.beatTicks);
      const bEnd = Math.min(end, (pBt + 1) * ts.beatTicks);
      const sub = decomposeBeatChunk(pos, bEnd, ts, Boolean(sp.tuplet));
      for (const ch of sub) pieces.push({ bt: pBt, slot: ch.start % ts.beatTicks, dur: ch.dur });
      pos = bEnd;
    }
    for (let pi = 0; pi < pieces.length; pi++) {
      const pc = pieces[pi];
      const isFirst = (pi === 0);
      const isLast = (pi === pieces.length - 1);
      if (sp.rest) {
        pushEv(pc.bt, pc.slot, pc.dur, sp, { tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null });
      } else {
        pushEv(pc.bt, pc.slot, pc.dur, sp, {
          tiedIn: isFirst ? Boolean(sp.tiedIn) : true,
          tiedOut: isLast ? Boolean(sp.tiedOut) : true,
          slurIn: isFirst ? Boolean(sp.slurIn) : false,
          slurOut: isLast ? Boolean(sp.slurOut) : false,
          art: pieces.length > 1 ? null : (sp.art || null),
        });
      }
    }
  }
  return beats;
}

/**
 * Pure 12-tick note/rest insertion engine.
 * Inserts a single atomic duration (regular, dotted, or triplet) at `tick` inside `bar`,
 * automatically splitting cross-beat syncopations with ties and maintaining exact `barTicks` integrity.
 */
export function insertNoteAtTick(bar, tick, dur, rest = false, tuplet = null, ts = TIME_SIGS["4/4"], defMidi = null) {
  if (!bar || !ts || !VALID_TICK_DURS.has(dur)) return null;
  const flat = flattenBarSpans(bar, ts);
  const clampedTick = Math.max(0, Math.min(ts.barTicks - 1, Math.floor(tick || 0)));

  // Helper: find any existing span covering tick to inherit pitch smoothly if defMidi not forced
  const curSpan = flat.find((sp) => clampedTick >= sp.start && clampedTick < sp.end) || null;
  const noteMidi = rest ? null : (Number.isFinite(defMidi) ? defMidi : (curSpan && Number.isFinite(curSpan.midi) ? curSpan.midi : null));

  // Helper: clear a tick window [cStart, cEnd) from flat spans, expanding if any overlapping triplet beat is touched
  const buildClearedSpans = (cStart, cEnd) => {
    let lo = cStart;
    let hi = cEnd;
    let changed = true;
    while (changed) {
      changed = false;
      for (const sp of flat) {
        if (sp.end <= lo || sp.start >= hi) continue;
        if (sp.tuplet === "8t") {
          const bLo = Math.floor(sp.start / ts.beatTicks) * ts.beatTicks;
          const bHi = bLo + ts.beatTicks;
          if (bLo < lo) { lo = bLo; changed = true; }
          if (bHi > hi) { hi = bHi; changed = true; }
        } else if (sp.tuplet === "4t") {
          // Find full 2-beat 4t group bounds
          const gSpans = flat.filter((x) => x.tuplet === "4t" && Math.abs(x.start - sp.start) < 24);
          const bLo = Math.floor(Math.min(...gSpans.map((x) => x.start)) / ts.beatTicks) * ts.beatTicks;
          const bHi = Math.min(ts.barTicks, bLo + 24);
          if (bLo < lo) { lo = bLo; changed = true; }
          if (bHi > hi) { hi = bHi; changed = true; }
        }
      }
    }
    const kept = [];
    for (const sp of flat) {
      if (sp.end <= lo || sp.start >= hi) {
        kept.push(sp);
      } else {
        if (sp.start < lo) {
          kept.push({ ...sp, end: lo, dur: lo - sp.start, tiedOut: false, slurOut: false });
        }
        if (sp.end > hi) {
          kept.push(...fillRestRange(hi, sp.end, ts, sp.tuplet || null));
        }
      }
    }
    return { kept, lo, hi };
  };

  if (tuplet === "8t") {
    if (ts.compound || dur !== 4) return null;
    const bt = Math.floor(clampedTick / ts.beatTicks);
    const bStart = bt * ts.beatTicks;
    const bEnd = bStart + ts.beatTicks;
    const existing8t = flat.filter((sp) => sp.tuplet === "8t" && sp.start >= bStart && sp.end <= bEnd);
    const s = existing8t.length ? (bStart + Math.min(8, Math.floor((clampedTick - bStart) / 4) * 4)) : bStart;
    const e = s + 4;
    if (existing8t.length) {
      const out = flat.filter((sp) => sp.end <= bStart || sp.start >= bEnd);
      for (const sp of existing8t) {
        if (sp.end <= s || sp.start >= e) {
          out.push(sp);
        } else {
          if (sp.start < s) out.push({ ...sp, end: s, dur: s - sp.start, tiedOut: false, slurOut: false });
          if (sp.end > e) out.push(...fillRestRange(e, sp.end, ts, "8t"));
        }
      }
      out.push({ start: s, end: e, dur: 4, rest: Boolean(rest), tuplet: "8t", midi: noteMidi, art: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false });
      return { bar: packFlatToBar(out, ts), nextTick: e };
    }
    const { kept, lo, hi } = buildClearedSpans(bStart, bEnd);
    const out = [
      ...kept,
      ...fillRestRange(lo, bStart, ts, null),
      { start: bStart, end: bStart + 4, dur: 4, rest: Boolean(rest), tuplet: "8t", midi: noteMidi, art: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false },
      ...fillRestRange(bStart + 4, bEnd, ts, "8t"),
      ...fillRestRange(bEnd, hi, ts, null),
    ];
    return { bar: packFlatToBar(out, ts), nextTick: bStart + 4 };
  }

  if (tuplet === "4t") {
    if (ts.compound || dur !== 8 || ts.beatsPerBar < 2) return null;
    // Check if cursor already sits inside an existing 2-beat 4t span
    const existing4t = flat.filter((sp) => sp.tuplet === "4t");
    let groupStart = -1;
    for (const sp of existing4t) {
      const gLo = Math.floor(sp.start / ts.beatTicks) * ts.beatTicks;
      if (clampedTick >= gLo && clampedTick < gLo + 24 && existing4t.some((x) => x.start === gLo)) {
        groupStart = gLo;
        break;
      }
    }
    if (groupStart >= 0) {
      const gEnd = groupStart + 24;
      const s = groupStart + Math.min(16, Math.floor((clampedTick - groupStart) / 8) * 8);
      const e = s + 8;
      const out = flat.filter((sp) => sp.end <= groupStart || sp.start >= gEnd);
      for (const sp of flat) {
        if (sp.start < groupStart || sp.end > gEnd) continue;
        if (sp.end <= s || sp.start >= e) out.push(sp);
      }
      out.push({ start: s, end: e, dur: 8, rest: Boolean(rest), tuplet: "4t", midi: noteMidi, art: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false });
      return { bar: packFlatToBar(out, ts), nextTick: e };
    }
    const bt = Math.min(ts.beatsPerBar - 2, Math.floor(clampedTick / ts.beatTicks));
    const gStart = bt * ts.beatTicks;
    const gEnd = gStart + 24;
    if (gEnd > ts.barTicks) return null;
    const { kept, lo, hi } = buildClearedSpans(gStart, gEnd);
    const out = [
      ...kept,
      ...fillRestRange(lo, gStart, ts, null),
      { start: gStart, end: gStart + 8, dur: 8, rest: Boolean(rest), tuplet: "4t", midi: noteMidi, art: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false },
      ...fillRestRange(gStart + 8, gEnd, ts, "4t"),
      ...fillRestRange(gEnd, hi, ts, null),
    ];
    return { bar: packFlatToBar(out, ts), nextTick: gStart + 8 };
  }

  // Regular 12-tick duration (3, 6, 9, 12, 18, 24, 36, 48)
  const s = (clampedTick % 3 === 0) ? clampedTick : Math.floor(clampedTick / ts.beatTicks) * ts.beatTicks;
  const e = s + dur;
  if (e > ts.barTicks) return null;

  const { kept, lo, hi } = buildClearedSpans(s, e);
  const out = [
    ...kept,
    ...fillRestRange(lo, s, ts, null),
    { start: s, end: e, dur, rest: Boolean(rest), tuplet: null, midi: noteMidi, art: null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false },
    ...fillRestRange(e, hi, ts, null),
  ];
  return { bar: packFlatToBar(out, ts), nextTick: e };
}

function getAllEditorEvents(ts) {
  const list = [];
  for (let b = 0; b < edState.bars.length; b++) {
    const bar = edState.bars[b] || [];
    for (let bt = 0; bt < bar.length; bt++) {
      for (const ev of (bar[bt] || [])) {
        const tick = bt * ts.beatTicks + (ev.slot || 0);
        const dur = ev.dur || ts.beatTicks;
        list.push({
          b, bt, tick, endTick: tick + dur, dur,
          gStart: b * ts.barTicks + tick,
          gEnd: b * ts.barTicks + tick + dur,
          ev,
        });
      }
    }
  }
  return list;
}

function resolveSelectedEvent(ts) {
  const all = getAllEditorEvents(ts);
  if (!all.length) return { all, idx: -1, item: null };
  edState.selBar = Math.max(0, Math.min(edState.bars.length - 1, edState.selBar || 0));
  const rawTick = Number.isFinite(edState.selTick) ? edState.selTick : ((edState.selBeat || 0) * ts.beatTicks);
  const clampedTick = Math.max(0, Math.min(ts.barTicks - 1, rawTick));
  let idx = all.findIndex((it) => it.b === edState.selBar && clampedTick >= it.tick && clampedTick < it.endTick);
  if (idx < 0) idx = all.findIndex((it) => it.b === edState.selBar);
  if (idx < 0) idx = 0;
  const item = all[idx];
  edState.selBar = item.b;
  edState.selTick = item.tick;
  edState.selBeat = item.bt;
  const beatPlayable = (edState.bars[item.b][item.bt] || []).filter((e) => !e.rest && !e.tiedIn);
  const pIdx = beatPlayable.indexOf(item.ev);
  edState.selNoteIdx = pIdx >= 0 ? pIdx : 0;
  return { all, idx, item };
}

export function applyAtomicNote(dur, rest = false, tuplet = null) {
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  const { item } = resolveSelectedEvent(ts);
  if (!item) return;
  const defMidi = app.pitchMode
    ? (Number.isFinite(item.ev.midi) ? item.ev.midi : getEditorPitchRange().center)
    : null;
  const res = insertNoteAtTick(edState.bars[item.b], item.tick, dur, rest, tuplet, ts, defMidi);
  if (!res) return;
  pushEdUndo();
  edState.bars[item.b] = res.bar;
  sanitizeAllEditorTies(edState.bars, ts);
  applyCustomToApp();

  // Auto-advance tick cursor for rapid MuseScore-style step entry
  if (res.nextTick < ts.barTicks) {
    edState.selBar = item.b;
    edState.selTick = res.nextTick;
    edState.selBeat = Math.floor(res.nextTick / ts.beatTicks);
  } else if (item.b + 1 < edState.bars.length) {
    edState.selBar = item.b + 1;
    edState.selTick = 0;
    edState.selBeat = 0;
  } else {
    // Stay on the newly inserted final event
    edState.selBar = item.b;
    edState.selTick = item.tick;
    edState.selBeat = Math.floor(item.tick / ts.beatTicks);
  }
  resolveSelectedEvent(ts);
  app.dirtyScore = true;
  renderEditorUi();
}

export function applyStampAt(bIdx, btIdx, cells) {
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  const bar = edState.bars[bIdx];
  if (!bar || btIdx + cells.length > ts.beatsPerBar) return;
  pushEdUndo();

  const { owner, span } = findBeatOwner(bar, btIdx, ts);
  if (owner < btIdx) {
    for (let k = owner; k < owner + span; k++) bar[k] = makeDefaultBeat(ts);
  }
  let clearEnd = btIdx + cells.length;
  for (let k = btIdx; k < btIdx + cells.length; k++) {
    if (bar[k] && bar[k].length) {
      const sp = spanLengthAt(bar, k, ts);
      clearEnd = Math.max(clearEnd, k + sp);
    }
  }
  clearEnd = Math.min(ts.beatsPerBar, clearEnd);

  const defMidi = app.pitchMode ? getEditorPitchRange().center : null;
  for (let i = 0; i < cells.length; i++) {
    bar[btIdx + i] = cells[i].map(([slot, dur, rest, tuplet]) => {
      const ev = { slot, dur, rest, tuplet: tuplet || null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null };
      if (!rest && defMidi !== null) ev.midi = defMidi;
      return ev;
    });
  }
  for (let k = btIdx + cells.length; k < clearEnd; k++) {
    bar[k] = makeDefaultBeat(ts);
  }

  sanitizeAllEditorTies(edState.bars, ts);
  applyCustomToApp();
  const nextBt = btIdx + cells.length;
  if (nextBt < ts.beatsPerBar) {
    edState.selBeat = nextBt;
    edState.selTick = nextBt * ts.beatTicks;
  } else if (bIdx + 1 < edState.bars.length) {
    edState.selBar = bIdx + 1;
    edState.selBeat = 0;
    edState.selTick = 0;
  }
  renderEditorUi();
}

function getEditorPitchRange() {
  return app.pitchClef === "treble" ? { min: 55, max: 84, center: 71 } : { min: 28, max: 55, center: 38 };
}

function getResolvedEditorKey() {
  const k = String(app.pitchKey || "C");
  return k.startsWith("RND") ? "C" : k;
}

function ensureEditorPitches() {
  const { center } = getEditorPitchRange();
  let lastMidi = center;
  for (let b = 0; b < edState.bars.length; b++) {
    for (let bt = 0; bt < edState.bars[b].length; bt++) {
      for (const ev of edState.bars[b][bt]) {
        if (ev.rest) continue;
        if (ev.tiedIn) {
          ev.midi = lastMidi;
        } else if (Number.isFinite(ev.midi)) {
          lastMidi = ev.midi;
        } else {
          ev.midi = lastMidi;
        }
      }
    }
  }
}

function previewEditorMidi(midi) {
  const ctx = ensureAudioCtx();
  if (!ctx || !Number.isFinite(midi)) return;
  scheduleBassNote(ctx, ctx.currentTime, 0.22, midiToFreq(midi));
}

function stepEditorSelectedNotePitch(semitones) {
  if (!edState.open || !app.pitchMode || !edState.bars.length) return false;
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  const { item } = resolveSelectedEvent(ts);
  if (!item || item.ev.rest || item.ev.tiedIn) return false;
  const { min, max, center } = getEditorPitchRange();
  const ev = item.ev;
  const curMidi = Number.isFinite(ev.midi) ? ev.midi : center;
  const nextMidi = Math.max(min, Math.min(max, curMidi + semitones));
  if (nextMidi === curMidi) return false;
  pushEdUndo();
  ev.midi = nextMidi;
  previewEditorMidi(nextMidi);
  applyCustomToApp();
  renderEditorUi();
  return true;
}

function stepEditorNoteCursor(delta) {
  if (!edState.open || !edState.bars.length) return;
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  const { all, idx } = resolveSelectedEvent(ts);
  if (!all.length || idx < 0) return;
  const nextIdx = Math.max(0, Math.min(all.length - 1, idx + delta));
  const next = all[nextIdx];
  edState.selBar = next.b;
  edState.selTick = next.tick;
  edState.selBeat = next.bt;
  resolveSelectedEvent(ts);
  if (app.pitchMode && !next.ev.rest && !next.ev.tiedIn && Number.isFinite(next.ev.midi)) {
    previewEditorMidi(next.ev.midi);
  }
  app.dirtyScore = true;
  renderEditorUi();
}

export function assignPitchToEditorNote(midi) {
  if (!edState.open || !edState.bars.length || !Number.isFinite(midi)) return false;
  const { min, max } = getEditorPitchRange();
  const clamped = Math.max(min, Math.min(max, Math.round(midi)));
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  const { all, idx, item } = resolveSelectedEvent(ts);
  if (!item || item.ev.rest || item.ev.tiedIn) return false;

  pushEdUndo();
  item.ev.midi = clamped;
  applyCustomToApp();

  // Auto-advance to next playable note across the score
  for (let ni = idx + 1; ni < all.length; ni++) {
    if (!all[ni].ev.rest && !all[ni].ev.tiedIn) {
      edState.selBar = all[ni].b;
      edState.selTick = all[ni].tick;
      edState.selBeat = all[ni].bt;
      break;
    }
  }
  resolveSelectedEvent(ts);
  app.dirtyScore = true;
  renderEditorUi();
  return true;
}

export function applyCustomToApp() {
  app.runSeq += 1;
  if (app.state === "CAL") stopCalibration(false);
  stopScheduledAudio();
  app.dailyDate = null;
  app.customMode = true;
  app.timeSig = edState.timeSig;
  app.numBars = edState.bars.length;
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  sanitizeAllEditorTies(edState.bars, ts);
  const pitchCfg = app.pitchMode ? { enabled: true, clef: app.pitchClef, key: getResolvedEditorKey() } : null;
  const code = encodeCustomScore(edState.timeSig, edState.bars, pitchCfg);
  app.phrase = buildPhraseFromBars(cloneBars(edState.bars), edState.timeSig, 0, true, code);
  edCbs.applyPitchIfNeeded();
  edCbs.resetTargets();
  app.state = "READY";
  edCbs.setHitBadge(t("badgeWait"), "");
  edCbs.updateMeta();
  const tsMain = document.getElementById("timeSigSelect");
  if (tsMain && tsMain.value !== edState.timeSig) tsMain.value = edState.timeSig;
  const inp = document.getElementById("edCodeInput");
  if (inp) inp.value = code;
}

export function renderEditorUi() {
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  if (!edState.bars.length) {
    edState.bars = [makeDefaultBar(edState.timeSig), makeDefaultBar(edState.timeSig)];
  }
  if (ts.compound && edState.tripletOn) edState.tripletOn = false;
  const { all, idx: selFlatIdx, item: selItem } = resolveSelectedEvent(ts);

  const edTsSel = document.getElementById("edTimeSigSelect");
  if (edTsSel && edTsSel.value !== edState.timeSig) edTsSel.value = edState.timeSig;
  document.getElementById("edBarsVal").textContent = t("edBarsLbl", edState.bars.length);
  document.getElementById("btnEdBarMinus").disabled = edState.bars.length <= 1;
  document.getElementById("btnEdBarPlus").disabled = edState.bars.length >= 8;
  const undoBtn = document.getElementById("btnEdUndo");
  if (undoBtn) undoBtn.disabled = edState.undoStack.length === 0;
  const dupBtn = document.getElementById("btnEdDupBar");
  if (dupBtn) dupBtn.disabled = (edState.selBar >= 7 && edState.bars.length >= 8);
  const posBadge = document.getElementById("edCurPosBadge");
  if (posBadge) {
    const slotInBeat = selItem ? (selItem.tick % ts.beatTicks) : 0;
    const baseTxt = t("edBeatPos", edState.selBar + 1, edState.selBeat + 1);
    posBadge.textContent = slotInBeat > 0 ? `${baseTxt} +${slotInBeat}/${ts.beatTicks}` : baseTxt;
  }
  const pitchBtn = document.getElementById("btnEdPitchToggle");
  if (pitchBtn) {
    pitchBtn.classList.toggle("active", Boolean(app.pitchMode));
    pitchBtn.textContent = app.pitchMode ? t("btnEdPitchOn") : t("btnEdPitchOff");
  }
  const prevBtn = document.getElementById("btnEdPrevBeat");
  if (prevBtn) prevBtn.disabled = (selFlatIdx <= 0);
  const nextBtn = document.getElementById("btnEdNextBeat");
  if (nextBtn) nextBtn.disabled = (selFlatIdx < 0 || selFlatIdx >= all.length - 1);

  // 1. Beat strip (compact bar/beat jump rail)
  const strip = document.getElementById("edBeatStrip");
  strip.innerHTML = "";
  let selectedBeatBtn = null;
  edState.bars.forEach((bar, bIdx) => {
    const grp = document.createElement("div");
    grp.className = "ed-bar-group" + (bIdx === edState.selBar ? " active-bar" : "");
    const lbl = document.createElement("span");
    lbl.className = "ed-bar-lbl";
    lbl.textContent = `M${bIdx + 1}`;
    grp.appendChild(lbl);
    for (let bt = 0; bt < ts.beatsPerBar; bt++) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isCont = !bar[bt] || bar[bt].length === 0;
      const isSel = bIdx === edState.selBar && bt === edState.selBeat;
      btn.className = "ed-beat-btn" + (isSel ? " selected" : "") + (isCont ? " cont" : "");
      btn.textContent = isCont ? "→" : String(bt + 1);
      if (isSel) selectedBeatBtn = btn;
      btn.addEventListener("click", (e) => {
        e.currentTarget.blur();
        edState.selBar = bIdx;
        edState.selBeat = bt;
        edState.selTick = bt * ts.beatTicks;
        resolveSelectedEvent(ts);
        app.dirtyScore = true;
        renderEditorUi();
      });
      grp.appendChild(btn);
    }
    strip.appendChild(grp);
  });
  if (selectedBeatBtn && strip.scrollWidth > strip.clientWidth + 4) {
    const targetLeft = Math.max(0, selectedBeatBtn.offsetLeft - strip.clientWidth / 2 + selectedBeatBtn.offsetWidth / 2);
    strip.scrollTo({ left: targetLeft, behavior: "smooth" });
  }

  // 2. Unified 12-Tick Atomic Note Palette (5 core durations + 3 modifiers — zero combination button fragmentation!)
  const tabsWrap = document.getElementById("edCatTabs");
  if (tabsWrap) {
    tabsWrap.innerHTML = "";
    tabsWrap.style.display = "none";
  }

  const pal = document.getElementById("edPalette");
  pal.innerHTML = "";
  const curTick = selItem ? selItem.tick : 0;
  const effStartTick = (edState.tripletOn || curTick % 3 === 0)
    ? curTick
    : Math.floor(curTick / ts.beatTicks) * ts.beatTicks;
  const remTicks = ts.barTicks - effStartTick;

  const atomicRow = document.createElement("div");
  atomicRow.className = "ed-atomic-row";

  for (const spec of ED_ATOMIC_DURATIONS) {
    let effDur = spec.baseDur;
    let effLbl = spec.lbl;
    let effTuplet = null;
    let supported = true;
    if (edState.tripletOn) {
      if (spec.triDur && !ts.compound) {
        effDur = spec.triDur;
        effLbl = spec.triLbl;
        effTuplet = spec.triTag;
      } else {
        supported = false;
      }
    } else if (edState.dotOn) {
      if (spec.dotDur) {
        effDur = spec.dotDur;
        effLbl = spec.dotLbl;
      } else {
        supported = false;
      }
    }
    let canFit = supported;
    if (canFit) {
      if (effTuplet === "8t") canFit = !ts.compound;
      else if (effTuplet === "4t") canFit = !ts.compound && ts.beatsPerBar >= 2;
      else canFit = (effDur <= remTicks);
    }

    const btn = document.createElement("button");
    btn.type = "button";
    const isCurMatch = Boolean(
      selItem && canFit &&
      selItem.ev.dur === effDur &&
      Boolean(selItem.ev.rest) === Boolean(edState.restOn) &&
      (selItem.ev.tuplet || null) === effTuplet
    );
    btn.className = "ed-stamp ed-atomic-btn" + (isCurMatch ? " active" : "");
    btn.disabled = !canFit;
    btn.appendChild(createSingleNoteSvg(effDur, Boolean(edState.restOn), effTuplet));
    const cap = document.createElement("span");
    cap.className = "ed-stamp-lbl";
    cap.textContent = getStampLabel(effLbl);
    btn.appendChild(cap);
    btn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      if (!canFit) return;
      applyAtomicNote(effDur, Boolean(edState.restOn), effTuplet);
    });
    atomicRow.appendChild(btn);
  }

  const modSep = document.createElement("span");
  modSep.className = "ed-mod-sep";
  atomicRow.appendChild(modSep);

  const modWrap = document.createElement("div");
  modWrap.className = "ed-mod-group";

  const mkMod = (txt, active, disabled, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ed-mod-btn" + (active ? " active" : "");
    b.textContent = txt;
    b.disabled = Boolean(disabled);
    b.addEventListener("click", (e) => {
      e.currentTarget.blur();
      onClick();
    });
    return b;
  };
  modWrap.appendChild(mkMod(t("edModDot"), edState.dotOn, false, () => {
    edState.dotOn = !edState.dotOn;
    if (edState.dotOn) edState.tripletOn = false;
    renderEditorUi();
  }));
  modWrap.appendChild(mkMod(t("edModRest"), edState.restOn, false, () => {
    edState.restOn = !edState.restOn;
    renderEditorUi();
  }));
  modWrap.appendChild(mkMod(t("edModTriplet"), edState.tripletOn, ts.compound, () => {
    edState.tripletOn = !edState.tripletOn;
    if (edState.tripletOn) edState.dotOn = false;
    renderEditorUi();
  }));

  atomicRow.appendChild(modWrap);
  pal.appendChild(atomicRow);

  // 3. Selected-event inspector (single focused event: Rest/Articulation + Pitch + Tie + Slur)
  const tools = document.getElementById("edNoteTools");
  tools.innerHTML = "";
  if (selItem) {
    const ev = selItem.ev;
    const hint = document.createElement("span");
    hint.className = "label";
    hint.textContent = t("edSelNoteLbl");
    tools.appendChild(hint);

    if (ev.rest) {
      const restChip = document.createElement("button");
      restChip.type = "button";
      restChip.className = "ed-note-chip";
      restChip.textContent = `𝄽 ${t("edRestNote")}`;
      restChip.addEventListener("click", (e) => {
        e.currentTarget.blur();
        pushEdUndo();
        ev.rest = false;
        if (app.pitchMode && !Number.isFinite(ev.midi)) ev.midi = getEditorPitchRange().center;
        sanitizeAllEditorTies(edState.bars, ts);
        applyCustomToApp();
        renderEditorUi();
      });
      tools.appendChild(restChip);
    } else {
      const chip = document.createElement("button");
      chip.type = "button";
      const artCls = ev.art === "staccato" ? " art-stac" : (ev.art === "ghost" ? " art-ghost" : "");
      chip.className = "ed-note-chip" + artCls;
      const artTxt = ev.art === "staccato" ? t("edArtStac") : (ev.art === "ghost" ? t("edArtGhost") : t("edArtNormal"));
      chip.textContent = artTxt;
      chip.disabled = Boolean(ev.tiedIn || ev.tiedOut);
      chip.addEventListener("click", (e) => {
        e.currentTarget.blur();
        pushEdUndo();
        ev.art = ev.art === null ? "staccato" : (ev.art === "staccato" ? "ghost" : null);
        sanitizeAllEditorTies(edState.bars, ts);
        applyCustomToApp();
        renderEditorUi();
      });
      tools.appendChild(chip);

      if (app.pitchMode && !ev.tiedIn) {
        const { min: pMin, max: pMax, center: pCenter } = getEditorPitchRange();
        const keyId = getResolvedEditorKey();
        const curMidi = Number.isFinite(ev.midi) ? ev.midi : pCenter;
        const sp = spellBassMidi(curMidi, keyId, app.pitchClef);
        const pill = document.createElement("span");
        pill.className = "ed-pitch-pill is-sel";

        const dnBtn = document.createElement("button");
        dnBtn.type = "button";
        dnBtn.className = "ed-pitch-step";
        dnBtn.textContent = "▼";
        dnBtn.disabled = curMidi <= pMin;
        dnBtn.addEventListener("click", (e) => {
          e.currentTarget.blur();
          pushEdUndo();
          ev.midi = Math.max(pMin, curMidi - 1);
          previewEditorMidi(ev.midi);
          applyCustomToApp();
          renderEditorUi();
        });

        const lblBtn = document.createElement("button");
        lblBtn.type = "button";
        lblBtn.className = "ed-pitch-val";
        lblBtn.textContent = `${sp.name}${sp.soundingOct}`;
        lblBtn.addEventListener("click", (e) => {
          e.currentTarget.blur();
          previewEditorMidi(curMidi);
        });

        const upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.className = "ed-pitch-step";
        upBtn.textContent = "▲";
        upBtn.disabled = curMidi >= pMax;
        upBtn.addEventListener("click", (e) => {
          e.currentTarget.blur();
          pushEdUndo();
          ev.midi = Math.min(pMax, curMidi + 1);
          previewEditorMidi(ev.midi);
          applyCustomToApp();
          renderEditorUi();
        });

        pill.appendChild(dnBtn);
        pill.appendChild(lblBtn);
        pill.appendChild(upBtn);
        tools.appendChild(pill);
      }

      // Tie toggle (beat/barline boundary) — always visible
      const prevItem = selFlatIdx > 0 ? all[selFlatIdx - 1] : null;
      const canTie = Boolean(
        prevItem && !prevItem.ev.rest && !ev.rest &&
        !prevItem.ev.tuplet && !ev.tuplet &&
        (ev.slot === 0) &&
        (prevItem.gEnd === selItem.gStart) &&
        (prevItem.b !== selItem.b || prevItem.bt !== selItem.bt)
      );
      const tieBtn = document.createElement("button");
      tieBtn.type = "button";
      tieBtn.className = "ed-note-chip" + (canTie && ev.tiedIn ? " active" : "");
      tieBtn.textContent = t("edTiePrev");
      tieBtn.disabled = !canTie;
      tieBtn.addEventListener("click", (e) => {
        if (!canTie) return;
        e.currentTarget.blur();
        pushEdUndo();
        const next = !ev.tiedIn;
        prevItem.ev.tiedOut = next;
        ev.tiedIn = next;
        if (next) {
          prevItem.ev.art = null;
          ev.art = null;
          prevItem.ev.slurOut = false;
          ev.slurIn = false;
          if (Number.isFinite(prevItem.ev.midi)) ev.midi = prevItem.ev.midi;
        }
        sanitizeAllEditorTies(edState.bars, ts);
        applyCustomToApp();
        renderEditorUi();
      });
      tools.appendChild(tieBtn);

      // Slur (Hammer-On / Pull-Off) toggle — always visible; enabled in Pitch Mode on any contiguous prior note
      const canSlur = Boolean(
        app.pitchMode && prevItem && !ev.tiedIn &&
        !prevItem.ev.rest && prevItem.ev.art !== "ghost" && ev.art !== "ghost" &&
        prevItem.gEnd === selItem.gStart
      );
      const slurBtn = document.createElement("button");
      slurBtn.type = "button";
      slurBtn.className = "ed-note-chip" + (canSlur && ev.slurIn ? " active" : "");
      slurBtn.textContent = t("edSlurPrev");
      slurBtn.disabled = !canSlur;
      slurBtn.addEventListener("click", (e) => {
        if (!canSlur) return;
        e.currentTarget.blur();
        pushEdUndo();
        const next = !ev.slurIn;
        prevItem.ev.slurOut = next;
        ev.slurIn = next;
        if (next) {
          prevItem.ev.tiedOut = false;
          ev.tiedIn = false;
          const { min: pMin, max: pMax, center: pCenter } = getEditorPitchRange();
          const prevMidi = Number.isFinite(prevItem.ev.midi) ? prevItem.ev.midi : pCenter;
          const currMidi = Number.isFinite(ev.midi) ? ev.midi : prevMidi;
          if (currMidi === prevMidi) {
            ev.midi = (prevMidi + 2 <= pMax) ? (prevMidi + 2) : Math.max(pMin, prevMidi - 2);
          }
          previewEditorMidi(ev.midi);
        }
        sanitizeAllEditorTies(edState.bars, ts);
        applyCustomToApp();
        renderEditorUi();
      });
      tools.appendChild(slurBtn);
    }
  }

  const inp = document.getElementById("edCodeInput");
  if (inp && document.activeElement !== inp) {
    const pitchCfg = app.pitchMode ? { enabled: true, clef: app.pitchClef, key: getResolvedEditorKey() } : null;
    inp.value = encodeCustomScore(edState.timeSig, edState.bars, pitchCfg);
  }
}

export function importCurrentScoreIntoEditor() {
  edState.timeSig = app.phrase ? (app.phrase.timeSig || app.timeSig) : app.timeSig;
  const srcBars = app.phrase && app.phrase.bars ? app.phrase.bars.slice(0, 8) : [makeDefaultBar(edState.timeSig)];
  edState.bars = cloneBars(srcBars);
  // Preserve existing pitched note MIDIs when importing from a pitched score
  for (const bar of edState.bars) {
    for (const beat of bar) {
      for (const ev of beat) {
        if (!ev.rest && !Number.isFinite(ev.midi) && ev.pitch && Number.isFinite(ev.pitch.midi)) {
          ev.midi = ev.pitch.midi;
        }
      }
    }
  }
  edState.selBar = 0;
  edState.selBeat = 0;
  edState.selTick = 0;
  edState.selNoteIdx = 0;
  applyCustomToApp();
  renderEditorUi();
}

export function toggleEditorBar(forceOpen = null) {
  const bar = document.getElementById("editorBar");
  const btn = document.getElementById("btnEditor");
  const open = forceOpen !== null ? forceOpen : bar.classList.contains("hidden");
  edState.open = open;
  bar.classList.toggle("hidden", !open);
  btn.classList.toggle("active", open);
  document.body.classList.toggle("editing-score", open);
  if (open) {
    if (!app.customMode || edState.timeSig !== app.timeSig || !edState.bars.length) {
      importCurrentScoreIntoEditor();
    } else {
      renderEditorUi();
    }
    if (window.innerWidth <= 780) {
      window.requestAnimationFrame(() => {
        const paper = document.querySelector(".sheet-paper");
        if (paper) paper.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }
  app.dirtyScore = true;
}

// Click/tap directly on any beat in the sheet music SVG to select it when the editor is open!
if (typeof scoreSvg !== "undefined" && scoreSvg) scoreSvg.addEventListener("click", (e) => {
  if (!edState.open || !app.scoreLayout) return;
  const rect = scoreSvg.getBoundingClientRect();
  const vb = scoreSvg.viewBox.baseVal;
  if (!rect.width || !rect.height || !vb.width || !vb.height) return;
  const sx = ((e.clientX - rect.left) / rect.width) * vb.width;
  const sy = ((e.clientY - rect.top) / rect.height) * vb.height;
  const layouts = app.scoreLayout.barLayouts;
  for (let bIdx = 0; bIdx < layouts.length; bIdx++) {
    const lay = layouts[bIdx];
    if (!lay) continue;
    if (sy >= lay.staffTop - 52 && sy <= lay.staffTop + 92 && sx >= lay.barX0 && sx <= lay.barX1) {
      const relTick = Math.max(0, Math.min(lay.barTicks - 1, Math.floor(((sx - (lay.barX0 + lay.innerPadL)) / Math.max(1, lay.innerW)) * lay.barTicks)));
      edState.selBar = bIdx;
      edState.selTick = relTick;
      edState.selBeat = Math.max(0, Math.min(lay.beatsPerBar - 1, Math.floor(relTick / lay.beatTicks)));
      const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
      resolveSelectedEvent(ts);
      app.dirtyScore = true;
      renderEditorUi();
      return;
    }
  }
});

export function applyFullSeedObj(cfg) {
  app.timeSig = cfg.timeSig;
  app.level = cfg.level;
  app.tripletMode = cfg.tripletMode;
  app.staccatoOn = cfg.staccatoOn;
  app.ghostOn = cfg.ghostOn;
  app.numBars = cfg.numBars;
  app.bpm = cfg.bpm;
  if (cfg.pitchMode) {
    app.pitchMode = true;
    app.pitchClef = cfg.pitchClef || "bass";
    if (cfg.pitchKey) app.pitchKey = cfg.pitchKey;
    if (cfg.pitchProg) app.pitchProg = cfg.pitchProg;
    const pBar = document.getElementById("pitchBar");
    if (pBar) pBar.classList.remove("hidden");
  } else {
    app.pitchMode = false;
  }
  toggleEditorBar(false);
  edCbs.newPhrase(cfg.seed, false);
  edCbs.syncPitchUi();
  const full = currentFullSeedCode();
  edCbs.setHitBadge(`#${full}`, "tight");
  return full;
}

export function applySeedQueryParams(params) {
  const customParam = params.get("custom");
  if (customParam) {
    const bpmP = params.get("bpm");
    if (bpmP && Number.isFinite(Number(bpmP))) {
      app.bpm = Math.max(40, Math.min(180, Math.round(Number(bpmP))));
    }
    return loadCustomFromInput(customParam);
  }
  const dailyPlusParam = params.get("dailyplus");
  if (dailyPlusParam) {
    edCbs.loadDailyChallenge(dailyPlusParam === "1" ? null : dailyPlusParam, true);
    return true;
  }
  const dailyParam = params.get("daily");
  if (dailyParam) {
    edCbs.loadDailyChallenge(dailyParam === "1" ? null : dailyParam, false);
    return true;
  }
  const seedParam = params.get("seed");
  if (seedParam) {
    // Support self-contained full seed code: ?seed=V2-44-L8SG-8B-80-A1B2
    const fullCfg = decodeFullSeedCode(seedParam);
    if (fullCfg) {
      if (fullCfg.legacyV1) {
        edCbs.setHitBadge(t("seedLegacyV1Notice"), "warn");
        return false;
      }
      applyFullSeedObj(fullCfg);
      return true;
    }
    // Backward compatibility: legacy ?ts=4/4&lv=4&b=4&bpm=80&seed=A1B2
    const tsP = params.get("ts");
    if (tsP && TIME_SIGS[tsP]) app.timeSig = tsP;
    const lvP = Number(params.get("lv"));
    if (lvP >= 1 && lvP <= 12) app.level = lvP;
    const bP = Number(params.get("b"));
    if (BAR_OPTIONS.includes(bP)) app.numBars = bP;
    const bpmP = Number(params.get("bpm"));
    if (bpmP >= 40 && bpmP <= 180) app.bpm = Math.round(bpmP);
    const tP = Number(params.get("t"));
    app.tripletMode = (tP === 1 || tP === 2) ? tP : 0;
    app.staccatoOn = params.get("s") === "1";
    app.ghostOn = params.get("g") === "1";
    const cleanHex = seedParam.replace(/^#/, "").trim();
    const parsedSeed = parseInt(cleanHex, 16);
    if (/^[0-9a-fA-F]{1,8}$/.test(cleanHex) && Number.isFinite(parsedSeed) && parsedSeed > 0) {
      toggleEditorBar(false);
      edCbs.newPhrase(parsedSeed, false);
      edCbs.setHitBadge(`#${currentFullSeedCode()}`, "tight");
      return true;
    }
  }
  return false;
}

export function loadCustomFromInput(rawInput) {
  const trimmed = String(rawInput || "").trim();
  const msgEl = document.getElementById("edMsg");

  // 1. Try custom code or ?custom= URL
  const decoded = decodeCustomScore(trimmed);
  if (decoded) {
    edState.timeSig = decoded.timeSig;
    edState.bars = cloneBars(decoded.bars);
    edState.selBar = 0;
    edState.selBeat = 0;
    edState.selNoteIdx = 0;
    if (decoded.bpm !== null) app.bpm = decoded.bpm;
    if (decoded.pitchMode) {
      app.pitchMode = true;
      app.pitchClef = decoded.pitchClef || "bass";
      if (decoded.pitchKey) app.pitchKey = decoded.pitchKey;
    } else {
      app.pitchMode = false;
    }
    applyCustomToApp();
    edCbs.syncPitchUi();
    if (edState.open) renderEditorUi();
    if (msgEl) {
      msgEl.style.color = "var(--green)";
      msgEl.textContent = t("edLoadedOk");
    }
    return true;
  }

  // 2. Try self-contained full seed code (e.g. "V2-44-L8T1SG-8B-80-A1B2") — syncs ALL settings!
  const fullCfg = decodeFullSeedCode(trimmed);
  if (fullCfg) {
    if (fullCfg.legacyV1) {
      if (msgEl) {
        msgEl.style.color = "var(--amber)";
        msgEl.textContent = t("seedLegacyV1Notice");
      }
      edCbs.setHitBadge(t("seedLegacyV1Notice"), "warn");
      return true;
    }
    const fullStr = applyFullSeedObj(fullCfg);
    if (msgEl) {
      msgEl.style.color = "var(--green)";
      msgEl.textContent = t("edSeedLoadedOk", "#" + fullStr);
    }
    return true;
  }

  // 3. Try full share URL (?seed=... / ?daily=... / ?dailyplus=...)
  if (trimmed.includes("seed=") || trimmed.includes("daily=") || trimmed.includes("dailyplus=")) {
    try {
      const u = new URL(trimmed.startsWith("http") ? trimmed : "https://x.local/?" + trimmed.replace(/^\?/, ""));
      if (applySeedQueryParams(u.searchParams)) {
        if (msgEl) {
          msgEl.style.color = "var(--green)";
          msgEl.textContent = t("edSeedLoadedOk", "#" + currentFullSeedCode());
        }
        return true;
      }
    } catch (_) {}
  }

  // 4. Try bare hex seed (e.g. "A1B2", "#A1B2") using current settings
  const seedMatch = trimmed.match(/^(?:seed\s*)?#?([0-9a-fA-F]{1,8})$/i);
  if (seedMatch) {
    const parsedSeed = parseInt(seedMatch[1], 16);
    if (Number.isFinite(parsedSeed) && parsedSeed > 0) {
      toggleEditorBar(false);
      edCbs.newPhrase(parsedSeed, false);
      const fullStr = currentFullSeedCode();
      edCbs.setHitBadge(`#${fullStr}`, "tight");
      if (msgEl) {
        msgEl.style.color = "var(--green)";
        msgEl.textContent = t("edSeedLoadedOk", "#" + fullStr);
      }
      return true;
    }
  }

  if (msgEl) {
    msgEl.style.color = "var(--red)";
    msgEl.textContent = t("edLoadFail");
  }
  return false;
}


export function initEditor(cbs) {
  Object.assign(edCbs, cbs);

  

  document.getElementById("metaSeed").addEventListener("click", () => {
    const curVal = app.customMode && app.phrase.customCode
      ? app.phrase.customCode
      : currentFullSeedCode();
    const entered = window.prompt(t("seedPrompt"), curVal);
    if (entered === null || !entered.trim()) return;
    if (!loadCustomFromInput(entered)) {
      edCbs.setHitBadge(t("edLoadFail"), "err");
    }
  });
  
  
  document.getElementById("btnEditor").addEventListener("click", (e) => {
    e.currentTarget.blur();
    toggleEditorBar();
  });
  document.getElementById("btnEdClose").addEventListener("click", () => toggleEditorBar(false));

  const btnEdPitch = document.getElementById("btnEdPitchToggle");
  if (btnEdPitch) {
    btnEdPitch.addEventListener("click", (e) => {
      e.currentTarget.blur();
      app.pitchMode = !app.pitchMode;
      if (app.pitchMode) ensureEditorPitches();
      applyCustomToApp();
      edCbs.syncPitchUi();
      renderEditorUi();
    });
  }

  const btnEdDemo = document.getElementById("btnEdDemo");
  if (btnEdDemo) {
    btnEdDemo.addEventListener("click", (e) => {
      e.currentTarget.blur();
      edCbs.playDemo();
    });
  }
  const clickBindings = [
    ["btnEdPlay", () => { toggleEditorBar(false); edCbs.startPlay(); }],
    ["btnEdUndo", undoEditor],
    ["btnEdDupBar", duplicateSelectedBar],
    ["btnEdPrevBeat", () => stepSelectedBeat(-1)],
    ["btnEdNextBeat", () => stepSelectedBeat(1)],
    ["btnEdBarMinus", () => {
      if (edState.bars.length <= 1) return;
      pushEdUndo();
      edState.bars.pop();
      applyCustomToApp();
      renderEditorUi();
    }],
    ["btnEdBarPlus", () => {
      if (edState.bars.length >= 8) return;
      pushEdUndo();
      edState.bars.push(makeDefaultBar(edState.timeSig));
      applyCustomToApp();
      renderEditorUi();
    }],
    ["btnEdImportCur", () => {
      if (edState.bars.length) pushEdUndo();
      importCurrentScoreIntoEditor();
    }],
    ["btnEdClear", () => {
      pushEdUndo();
      edState.bars = edState.bars.map(() => makeDefaultBar(edState.timeSig));
      edState.selBar = 0;
      edState.selBeat = 0;
      edState.selTick = 0;
      applyCustomToApp();
      renderEditorUi();
    }],
    ["btnEdLoadCode", () => loadCustomFromInput(document.getElementById("edCodeInput").value)],
  ];
  for (const [id, fn] of clickBindings) {
    document.getElementById(id)?.addEventListener("click", (e) => {
      e.currentTarget.blur();
      fn();
    });
  }
  document.getElementById("edTimeSigSelect")?.addEventListener("change", (e) => {
    const nextTs = e.target.value;
    e.target.blur();
    if (!TIME_SIGS[nextTs] || nextTs === edState.timeSig) return;
    pushEdUndo();
    edState.timeSig = nextTs;
    const nBars = Math.max(1, Math.min(8, edState.bars.length || 4));
    edState.bars = Array.from({ length: nBars }, () => makeDefaultBar(nextTs));
    edState.selBar = 0;
    edState.selBeat = 0;
    edState.selTick = 0;
    applyCustomToApp();
    renderEditorUi();
  });
  document.getElementById("btnEdCopyUrl")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.blur();
    const url = buildShareUrl();
    await copyToClipboard(url);
    flashBtnText(btn, t("btnShareCopied"), () => t("edCopyUrl"));
    const msgEl = document.getElementById("edMsg");
    msgEl.style.color = "var(--green)";
    msgEl.textContent = t("edUrlCopied");
  });

  window.addEventListener("keydown", (e) => {
    if (!edState.open) return;
    if (app.state === "COUNTIN" || app.state === "PLAY") return;
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.code === "KeyZ") {
      e.preventDefault();
      undoEditor();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === "ArrowUp" || e.code === "ArrowDown") {
      e.preventDefault();
      if (app.pitchMode) {
        stepEditorSelectedNotePitch((e.code === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 12 : 1));
      }
    } else if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
      e.preventDefault();
      stepEditorNoteCursor(e.code === "ArrowRight" ? 1 : -1);
    }
  });
  
}
