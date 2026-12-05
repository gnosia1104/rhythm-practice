// Custom Rhythm Score Editor & Serverless Seed/URL Loader
import { TIME_SIGS, BAR_OPTIONS, encodeCustomScore, decodeCustomScore, decodeFullSeedCode, buildPhraseFromBars } from "./rhythm.js";
import { app, edState, getTimeSig, currentFullSeedCode } from "./state.js";
import { t } from "./i18n.js";
import { ED_SIMPLE_GROUPS, ED_68_GROUPS, getStampLabel, createMiniStampSvg } from "./editor-stamps.js";
export { ED_SIMPLE_GROUPS, ED_68_GROUPS, createMiniStampSvg };
import { ensureAudioCtx, scheduleBassNote, stopScheduledAudio } from "./audio-out.js";
import { spellBassMidi, midiToFreq } from "./pitch-gen.js";
import { stopCalibration } from "./calibration.js";
import { buildShareUrl, copyToClipboard, flashBtnText } from "./share-card.js?v=20261202a";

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
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  const totalBeats = edState.bars.length * ts.beatsPerBar;
  if (totalBeats <= 0) return;
  const curFlat = edState.selBar * ts.beatsPerBar + edState.selBeat;
  const nextFlat = Math.max(0, Math.min(totalBeats - 1, curFlat + delta));
  edState.selBar = Math.floor(nextFlat / ts.beatsPerBar);
  edState.selBeat = nextFlat % ts.beatsPerBar;
  app.dirtyScore = true;
  renderEditorUi();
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

export function applyStampAt(bIdx, btIdx, cells) {
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  const bar = edState.bars[bIdx];
  if (!bar || btIdx + cells.length > ts.beatsPerBar) return;
  pushEdUndo();

  // 1. If btIdx is inside a multi-beat span owned by an earlier beat, split that span cleanly first
  const { owner, span } = findBeatOwner(bar, btIdx, ts);
  if (owner < btIdx) {
    for (let k = owner; k < owner + span; k++) bar[k] = makeDefaultBeat(ts);
  }

  // 2. Determine full range of existing spans touched by [btIdx .. btIdx + cells.length - 1]
  let clearEnd = btIdx + cells.length;
  for (let k = btIdx; k < btIdx + cells.length; k++) {
    if (bar[k] && bar[k].length) {
      const sp = spanLengthAt(bar, k, ts);
      clearEnd = Math.max(clearEnd, k + sp);
    }
  }
  clearEnd = Math.min(ts.beatsPerBar, clearEnd);

  // 3. Write new cells (inherit default pitch when Pitch Mode is ON)
  const defMidi = app.pitchMode ? getEditorPitchRange().center : null;
  for (let i = 0; i < cells.length; i++) {
    bar[btIdx + i] = cells[i].map(([slot, dur, rest, tuplet]) => {
      const ev = { slot, dur, rest, tuplet: tuplet || null, tiedIn: false, tiedOut: false, slurIn: false, slurOut: false, art: null };
      if (!rest && defMidi !== null) ev.midi = defMidi;
      return ev;
    });
  }
  // 4. Fill any leftover beats from a previously longer span
  for (let k = btIdx + cells.length; k < clearEnd; k++) {
    bar[k] = makeDefaultBeat(ts);
  }

  sanitizeAllEditorTies(edState.bars, ts);
  applyCustomToApp();
  // Auto-advance selection to next editable beat for rapid entry
  const nextBt = btIdx + cells.length;
  if (nextBt < ts.beatsPerBar) {
    edState.selBeat = nextBt;
  } else if (bIdx + 1 < edState.bars.length) {
    edState.selBar = bIdx + 1;
    edState.selBeat = 0;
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
  const curBar = edState.bars[edState.selBar];
  if (!curBar) return false;
  const curEvs = curBar[edState.selBeat] || [];
  const playable = curEvs.filter((ev) => !ev.rest && !ev.tiedIn);
  if (!playable.length) return false;
  const { min, max, center } = getEditorPitchRange();
  const idx = Math.max(0, Math.min(playable.length - 1, edState.selNoteIdx || 0));
  const ev = playable[idx];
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
  const curBar = edState.bars[edState.selBar];
  const curEvs = (curBar && curBar[edState.selBeat]) || [];
  const playable = curEvs.filter((ev) => !ev.rest && !ev.tiedIn);
  if (app.pitchMode && playable.length > 1) {
    const nextIdx = (edState.selNoteIdx || 0) + delta;
    if (nextIdx >= 0 && nextIdx < playable.length) {
      edState.selNoteIdx = nextIdx;
      const { center } = getEditorPitchRange();
      const m = Number.isFinite(playable[nextIdx].midi) ? playable[nextIdx].midi : center;
      previewEditorMidi(m);
      renderEditorUi();
      return;
    }
  }
  stepEditorBeat(delta);
  const newBar = edState.bars[edState.selBar];
  const newEvs = (newBar && newBar[edState.selBeat]) || [];
  const newPlayable = newEvs.filter((ev) => !ev.rest && !ev.tiedIn);
  edState.selNoteIdx = delta < 0 ? Math.max(0, newPlayable.length - 1) : 0;
  renderEditorUi();
}

export function assignPitchToEditorNote(midi) {
  if (!edState.open || !edState.bars.length || !Number.isFinite(midi)) return false;
  const { min, max } = getEditorPitchRange();
  const clamped = Math.max(min, Math.min(max, Math.round(midi)));
  const ts = TIME_SIGS[edState.timeSig] || TIME_SIGS["4/4"];
  const curBar = edState.bars[edState.selBar];
  if (!curBar) return false;
  const curEvs = curBar[edState.selBeat] || [];
  const playable = curEvs.filter((ev) => !ev.rest && !ev.tiedIn);
  if (!playable.length) return false;

  const idx = Math.max(0, Math.min(playable.length - 1, edState.selNoteIdx || 0));
  pushEdUndo();
  playable[idx].midi = clamped;
  applyCustomToApp();

  // Auto-advance to the next playable note (within beat, or next beat/bar) for smooth melody entry!
  if (idx + 1 < playable.length) {
    edState.selNoteIdx = idx + 1;
  } else {
    edState.selNoteIdx = 0;
    let b = edState.selBar;
    let bt = edState.selBeat + 1;
    let found = false;
    while (b < edState.bars.length && !found) {
      while (bt < ts.beatsPerBar) {
        const evs = edState.bars[b][bt] || [];
        if (evs.some((ev) => !ev.rest && !ev.tiedIn)) {
          edState.selBar = b;
          edState.selBeat = bt;
          found = true;
          break;
        }
        bt++;
      }
      if (!found) { b++; bt = 0; }
    }
  }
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
  edState.selBar = Math.max(0, Math.min(edState.bars.length - 1, edState.selBar));
  edState.selBeat = Math.max(0, Math.min(ts.beatsPerBar - 1, edState.selBeat));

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
  if (posBadge) posBadge.textContent = t("edBeatPos", edState.selBar + 1, edState.selBeat + 1);
  const pitchBtn = document.getElementById("btnEdPitchToggle");
  if (pitchBtn) {
    pitchBtn.classList.toggle("active", Boolean(app.pitchMode));
    pitchBtn.textContent = app.pitchMode ? t("btnEdPitchOn") : t("btnEdPitchOff");
  }
  const prevBtn = document.getElementById("btnEdPrevBeat");
  if (prevBtn) prevBtn.disabled = (edState.selBar === 0 && edState.selBeat === 0);
  const nextBtn = document.getElementById("btnEdNextBeat");
  if (nextBtn) nextBtn.disabled = (edState.selBar === edState.bars.length - 1 && edState.selBeat === ts.beatsPerBar - 1);

  // 1. Beat strip (horizontal swipeable rail on mobile, auto-centered on active beat)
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

  // 2. Categorized SVG notation stamp palette (+ mobile segmented category tabs)
  const groups = ts.compound ? ED_68_GROUPS : ED_SIMPLE_GROUPS;
  const catLabels = t("edCats");
  if (!groups.some((g) => g.cat === edState.activeCat)) {
    edState.activeCat = groups[0].cat;
  }
  const tabsWrap = document.getElementById("edCatTabs");
  if (tabsWrap) {
    tabsWrap.innerHTML = "";
    for (const grp of groups) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.role = "tab";
      const isActive = grp.cat === edState.activeCat;
      tab.className = "ed-cat-tab" + (isActive ? " active" : "");
      tab.setAttribute("aria-selected", isActive ? "true" : "false");
      tab.textContent = catLabels[grp.cat] || grp.cat;
      tab.addEventListener("click", (e) => {
        e.currentTarget.blur();
        edState.activeCat = grp.cat;
        renderEditorUi();
      });
      tabsWrap.appendChild(tab);
    }
  }

  const pal = document.getElementById("edPalette");
  pal.innerHTML = "";
  const remBeats = ts.beatsPerBar - edState.selBeat;
  for (const grp of groups) {
    const row = document.createElement("div");
    row.className = "ed-cat-row" + (grp.cat === edState.activeCat ? " cat-active" : "");
    const lbl = document.createElement("span");
    lbl.className = "ed-cat-lbl";
    lbl.textContent = catLabels[grp.cat] || grp.cat;
    row.appendChild(lbl);
    for (const st of grp.items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ed-stamp";
      btn.disabled = st.cells.length > remBeats;
      btn.appendChild(createMiniStampSvg(st.cells, ts.beatTicks));
      const cap = document.createElement("span");
      cap.className = "ed-stamp-lbl";
      cap.textContent = getStampLabel(st.lbl);
      btn.appendChild(cap);
      btn.addEventListener("click", (e) => {
        e.currentTarget.blur();
        applyStampAt(edState.selBar, edState.selBeat, st.cells);
      });
      row.appendChild(btn);
    }
    pal.appendChild(row);
  }

  // 3. Per-note articulation & cross-beat tie controls for selected beat
  const tools = document.getElementById("edNoteTools");
  tools.innerHTML = "";
  const curBar = edState.bars[edState.selBar];
  const curEvs = curBar[edState.selBeat] || [];
  if (!curEvs.length) {
    const span = document.createElement("span");
    span.className = "ed-msg";
    span.textContent = t("edContBeat");
    tools.appendChild(span);
  } else {
    const notes = curEvs.filter(ev => !ev.rest);
    if (!notes.length) {
      const span = document.createElement("span");
      span.className = "ed-msg";
      span.textContent = t("edRestOnly");
      tools.appendChild(span);
    } else {
      const hint = document.createElement("span");
      hint.className = "label";
      hint.textContent = t("edNoteHint");
      tools.appendChild(hint);

      let noteNum = 0;
      let playableIdx = 0;
      const playableCount = curEvs.filter((e) => !e.rest && !e.tiedIn).length;
      if (edState.selNoteIdx >= playableCount) edState.selNoteIdx = 0;
      const { min: pMin, max: pMax, center: pCenter } = getEditorPitchRange();
      const keyId = getResolvedEditorKey();

      curEvs.forEach((ev) => {
        if (ev.rest) return;
        noteNum++;
        const chip = document.createElement("button");
        chip.type = "button";
        const artCls = ev.art === "staccato" ? " art-stac" : (ev.art === "ghost" ? " art-ghost" : "");
        chip.className = "ed-note-chip" + artCls;
        const artTxt = ev.art === "staccato" ? t("edArtStac") : (ev.art === "ghost" ? t("edArtGhost") : t("edArtNormal"));
        chip.textContent = `#${noteNum} ${artTxt}`;
        chip.disabled = Boolean(ev.tiedIn || ev.tiedOut);
        chip.addEventListener("click", (e) => {
          e.currentTarget.blur();
          pushEdUndo();
          ev.art = ev.art === null ? "staccato" : (ev.art === "staccato" ? "ghost" : null);
          applyCustomToApp();
          renderEditorUi();
        });
        tools.appendChild(chip);

        if (app.pitchMode && !ev.tiedIn) {
          const myIdx = playableIdx++;
          const curMidi = Number.isFinite(ev.midi) ? ev.midi : pCenter;
          const sp = spellBassMidi(curMidi, keyId, app.pitchClef);
          const pill = document.createElement("span");
          pill.className = "ed-pitch-pill" + (myIdx === edState.selNoteIdx ? " is-sel" : "");

          const dnBtn = document.createElement("button");
          dnBtn.type = "button";
          dnBtn.className = "ed-pitch-step";
          dnBtn.textContent = "▼";
          dnBtn.disabled = curMidi <= pMin;
          dnBtn.addEventListener("click", (e) => {
            e.currentTarget.blur();
            pushEdUndo();
            edState.selNoteIdx = myIdx;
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
            edState.selNoteIdx = myIdx;
            previewEditorMidi(curMidi);
            renderEditorUi();
          });

          const upBtn = document.createElement("button");
          upBtn.type = "button";
          upBtn.className = "ed-pitch-step";
          upBtn.textContent = "▲";
          upBtn.disabled = curMidi >= pMax;
          upBtn.addEventListener("click", (e) => {
            e.currentTarget.blur();
            pushEdUndo();
            edState.selNoteIdx = myIdx;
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
      });
    }

    // Tie toggle from previous beat (always shown when beat has notes; disabled on M1·B1 or after rest/tuplet)
    if (notes.length) {
      const hasPrevBeat = (edState.selBeat > 0 || edState.selBar > 0);
      const prev = !hasPrevBeat
        ? null
        : (edState.selBeat > 0
          ? curBar[edState.selBeat - 1]
          : (edState.bars[edState.selBar - 1] ? edState.bars[edState.selBar - 1][ts.beatsPerBar - 1] : null));
      const prevEv = prev && prev.length ? prev[prev.length - 1] : null;
      const firstEv = curEvs[0];
      const canTie = Boolean(
        prevEv && firstEv && !prevEv.rest && !firstEv.rest && !prevEv.tuplet && !firstEv.tuplet &&
        (prevEv.slot + prevEv.dur === ts.beatTicks) && firstEv.slot === 0
      );
      const tieBtn = document.createElement("button");
      tieBtn.type = "button";
      tieBtn.className = "ed-note-chip" + (canTie && firstEv.tiedIn ? " active" : "");
      tieBtn.textContent = t("edTiePrev");
      tieBtn.disabled = !canTie;
      tieBtn.addEventListener("click", (e) => {
        if (!canTie) return;
        e.currentTarget.blur();
        pushEdUndo();
        const next = !firstEv.tiedIn;
        prevEv.tiedOut = next;
        firstEv.tiedIn = next;
        if (next) {
          prevEv.art = null;
          firstEv.art = null;
          prevEv.slurOut = false;
          firstEv.slurIn = false;
          if (Number.isFinite(prevEv.midi)) firstEv.midi = prevEv.midi;
        }
        sanitizeAllEditorTies(edState.bars, ts);
        applyCustomToApp();
        renderEditorUi();
      });
      tools.appendChild(tieBtn);

      // Slur (Hammer-On / Pull-Off) toggle: always visible so users discover it; enabled in Pitch Mode when a contiguous prior note exists
      const playableList = curEvs.filter((e) => !e.rest && !e.tiedIn);
      const selIdx = Math.max(0, Math.min(playableList.length - 1, edState.selNoteIdx || 0));
      const selEv = playableList[selIdx] || null;
      let prevItem = null;
      let currItem = null;
      if (selEv && selEv.art !== "ghost") {
        const flat = [];
        let selFlatIdx = -1;
        for (let b = 0; b < edState.bars.length; b++) {
          for (let bt = 0; bt < (edState.bars[b] || []).length; bt++) {
            for (const ev of (edState.bars[b][bt] || [])) {
              const gStart = b * ts.barTicks + bt * ts.beatTicks + (ev.slot || 0);
              if (ev === selEv) selFlatIdx = flat.length;
              flat.push({ ev, gStart, gEnd: gStart + (ev.dur || ts.beatTicks) });
            }
          }
        }
        prevItem = selFlatIdx > 0 ? flat[selFlatIdx - 1] : null;
        currItem = selFlatIdx >= 0 ? flat[selFlatIdx] : null;
      }
      const canSlur = Boolean(
        app.pitchMode && selEv && prevItem && currItem &&
        !prevItem.ev.rest && prevItem.ev.art !== "ghost" &&
        prevItem.gEnd === currItem.gStart
      );
      const slurBtn = document.createElement("button");
      slurBtn.type = "button";
      slurBtn.className = "ed-note-chip" + (canSlur && selEv.slurIn ? " active" : "");
      slurBtn.textContent = t("edSlurPrev");
      slurBtn.disabled = !canSlur;
      slurBtn.addEventListener("click", (e) => {
        if (!canSlur) return;
        e.currentTarget.blur();
        pushEdUndo();
        const next = !selEv.slurIn;
        const pEv = prevItem.ev;
        pEv.slurOut = next;
        selEv.slurIn = next;
        if (next) {
          pEv.tiedOut = false;
          selEv.tiedIn = false;
          const { min: pMin, max: pMax, center: pCenter } = getEditorPitchRange();
          const prevMidi = Number.isFinite(pEv.midi) ? pEv.midi : pCenter;
          const currMidi = Number.isFinite(selEv.midi) ? selEv.midi : prevMidi;
          if (currMidi === prevMidi) {
            selEv.midi = (prevMidi + 2 <= pMax) ? (prevMidi + 2) : Math.max(pMin, prevMidi - 2);
          }
          previewEditorMidi(selEv.midi);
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
      const relTick = ((sx - (lay.barX0 + lay.innerPadL)) / Math.max(1, lay.innerW)) * lay.barTicks;
      const bt = Math.max(0, Math.min(lay.beatsPerBar - 1, Math.floor(relTick / lay.beatTicks)));
      edState.selBar = bIdx;
      edState.selBeat = bt;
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
