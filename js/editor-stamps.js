// Custom Editor Stamp Palette Data & Mini SVG Renderer (Extracted from editor.js)
import { getCurLang } from "./i18n.js";
import { SVG_NS, el, drawRest, drawNotehead, drawTuplet, drawFlag } from "./engraver.js?v=20261205a";

const STAMP_LABELS = {
  "4박":      { ko: "4박",      en: "4 Beats",  ja: "全音符",     es: "4 tiempos" },
  "3박":      { ko: "3박",      en: "3 Beats",  ja: "付点2分",    es: "3 tiempos" },
  "2박":      { ko: "2박",      en: "2 Beats",  ja: "2分音符",    es: "2 tiempos" },
  "2박쉼":    { ko: "2박쉼",    en: "2B Rest",  ja: "2分休符",    es: "Sil. 2t" },
  "1박":      { ko: "1박",      en: "1 Beat",   ja: "4分音符",    es: "1 tiempo" },
  "1박쉼":    { ko: "1박쉼",    en: "1B Rest",  ja: "4分休符",    es: "Sil. 1t" },
  "쉼-8":     { ko: "쉼-8",     en: "Rest-8",   ja: "休-8",      es: "Sil-8" },
  "8-쉼":     { ko: "8-쉼",     en: "8-Rest",   ja: "8-休",      es: "8-Sil" },
  "점4+8":    { ko: "점4+8",    en: "Dot4+8",   ja: "付4+8",     es: "4.+8" },
  "점8+16":   { ko: "점8+16",   en: "Dot8+16",  ja: "付8+16",    es: "8.+16" },
  "쉼-16×3":  { ko: "쉼-16×3",  en: "R-16×3",   ja: "休-16×3",   es: "S-16×3" },
  "8분 3연":  { ko: "8분 3연",  en: "8th Trip", ja: "8分3連",    es: "Tres. 8" },
  "셔플 2:1": { ko: "셔플 2:1", en: "Shuffle",  ja: "シャッフル", es: "Shuffle" },
  "쉼-8-8":   { ko: "쉼-8-8",   en: "R-8-8",    ja: "休-8-8",    es: "S-8-8" },
  "2박 3연":  { ko: "2박 3연",  en: "2B Trip",  ja: "2拍3連",    es: "Tres. 2t" },
  "2박(점2)": { ko: "2박(점2)", en: "Dot Half", ja: "付点2分",    es: "Blanca." },
  "점4분":    { ko: "점4분",    en: "Dot Qtr",  ja: "付点4分",    es: "Negra." },
  "점4쉼":    { ko: "점4쉼",    en: "Dot Rest", ja: "付点4休",    es: "Sil. 4." },
  "8-쉼-8":   { ko: "8-쉼-8",   en: "8-R-8",    ja: "8-休-8",    es: "8-S-8" },
  "점8-16-8": { ko: "점8-16-8", en: "8.-16-8",  ja: "付8-16-8",  es: "8.-16-8" },
  "whole":    { ko: "온음표",   en: "Whole",    ja: "全音符",    es: "Redonda" },
  "half":     { ko: "2분",      en: "Half",     ja: "2分",       es: "Blanca" },
  "dotHalf":  { ko: "점2분",    en: "Dot Half", ja: "付2分",     es: "Blanca." },
  "quarter":  { ko: "4분",      en: "Quarter",  ja: "4分",       es: "Negra" },
  "dotQtr":   { ko: "점4분",    en: "Dot Qtr",  ja: "付4分",     es: "Negra." },
  "qtrTri":   { ko: "4분 3연",  en: "4th Trip", ja: "4分3連",    es: "Tres. 4" },
  "eighth":   { ko: "8분",      en: "8th",      ja: "8分",       es: "Corchea" },
  "dot8th":   { ko: "점8분",    en: "Dot 8th",  ja: "付8分",     es: "Corchea." },
  "ethTri":   { ko: "8분 3연",  en: "8th Trip", ja: "8分3連",    es: "Tres. 8" },
  "sixteenth":{ ko: "16분",     en: "16th",     ja: "16分",      es: "Semicorch." },
};

// Atomic 12-tick note durations (5 core values + Dot/Rest/Triplet modifiers replace 20+ fragmented combination stamps)
export const ED_ATOMIC_DURATIONS = [
  { id: "whole",     baseDur: 48, dotDur: null, triDur: null, triTag: null, lbl: "whole",     dotLbl: null,      triLbl: null },
  { id: "half",      baseDur: 24, dotDur: 36,   triDur: null, triTag: null, lbl: "half",      dotLbl: "dotHalf", triLbl: null },
  { id: "quarter",   baseDur: 12, dotDur: 18,   triDur: 8,    triTag: "4t", lbl: "quarter",   dotLbl: "dotQtr",  triLbl: "qtrTri" },
  { id: "eighth",    baseDur: 6,  dotDur: 9,    triDur: 4,    triTag: "8t", lbl: "eighth",    dotLbl: "dot8th",  triLbl: "ethTri" },
  { id: "sixteenth", baseDur: 3,  dotDur: null, triDur: null, triTag: null, lbl: "sixteenth", dotLbl: null,      triLbl: null },
];

export function getStampLabel(rawLbl) {
  const entry = STAMP_LABELS[rawLbl];
  if (!entry) return rawLbl;
  const lang = getCurLang();
  return entry[lang] || entry.en || rawLbl;
}

export const ED_SIMPLE_GROUPS = [
  {
    cat: "basic",
    items: [
      { lbl: "4박",   cells: [[[0, 48, false, null]], [], [], []] },
      { lbl: "3박",   cells: [[[0, 36, false, null]], [], []] },
      { lbl: "2박",   cells: [[[0, 24, false, null]], []] },
      { lbl: "2박쉼", cells: [[[0, 24, true, null]], []] },
      { lbl: "1박",   cells: [[[0, 12, false, null]]] },
      { lbl: "1박쉼", cells: [[[0, 12, true, null]]] },
    ],
  },
  {
    cat: "eighth",
    items: [
      { lbl: "8-8",   cells: [[[0, 6, false, null], [6, 6, false, null]]] },
      { lbl: "쉼-8",  cells: [[[0, 6, true, null], [6, 6, false, null]]] },
      { lbl: "8-쉼",  cells: [[[0, 6, false, null], [6, 6, true, null]]] },
      { lbl: "점4+8", cells: [[[0, 18, false, null]], [[6, 6, false, null]]] },
    ],
  },
  {
    cat: "sixteenth",
    items: [
      { lbl: "16×4",    cells: [[[0, 3, false, null], [3, 3, false, null], [6, 3, false, null], [9, 3, false, null]]] },
      { lbl: "8-16-16", cells: [[[0, 6, false, null], [6, 3, false, null], [9, 3, false, null]]] },
      { lbl: "16-16-8", cells: [[[0, 3, false, null], [3, 3, false, null], [6, 6, false, null]]] },
      { lbl: "16-8-16", cells: [[[0, 3, false, null], [3, 6, false, null], [9, 3, false, null]]] },
      { lbl: "점8+16",  cells: [[[0, 9, false, null], [9, 3, false, null]]] },
      { lbl: "쉼-16×3", cells: [[[0, 3, true, null], [3, 3, false, null], [6, 3, false, null], [9, 3, false, null]]] },
    ],
  },
  {
    cat: "triplet",
    items: [
      { lbl: "8분 3연",  cells: [[[0, 4, false, "8t"], [4, 4, false, "8t"], [8, 4, false, "8t"]]] },
      { lbl: "셔플 2:1", cells: [[[0, 8, false, "8t"], [8, 4, false, "8t"]]] },
      { lbl: "쉼-8-8",   cells: [[[0, 4, true, "8t"], [4, 4, false, "8t"], [8, 4, false, "8t"]]] },
      { lbl: "2박 3연",  cells: [[[0, 8, false, "4t"], [8, 8, false, "4t"]], [[4, 8, false, "4t"]]] },
    ],
  },
];

export const ED_68_GROUPS = [
  {
    cat: "c68",
    items: [
      { lbl: "2박(점2)", cells: [[[0, 36, false, null]], []] },
      { lbl: "점4분",    cells: [[[0, 18, false, null]]] },
      { lbl: "점4쉼",    cells: [[[0, 18, true, null]]] },
      { lbl: "8-8-8",    cells: [[[0, 6, false, null], [6, 6, false, null], [12, 6, false, null]]] },
      { lbl: "4-8",      cells: [[[0, 12, false, null], [12, 6, false, null]]] },
      { lbl: "8-4",      cells: [[[0, 6, false, null], [6, 12, false, null]]] },
      { lbl: "쉼-8-8",   cells: [[[0, 6, true, null], [6, 6, false, null], [12, 6, false, null]]] },
      { lbl: "8-쉼-8",   cells: [[[0, 6, false, null], [6, 6, true, null], [12, 6, false, null]]] },
    ],
  },
  {
    cat: "c68_16",
    items: [
      { lbl: "16-16-8-8", cells: [[[0, 3, false, null], [3, 3, false, null], [6, 6, false, null], [12, 6, false, null]]] },
      { lbl: "8-8-16-16", cells: [[[0, 6, false, null], [6, 6, false, null], [12, 3, false, null], [15, 3, false, null]]] },
      { lbl: "점8-16-8",  cells: [[[0, 9, false, null], [9, 3, false, null], [12, 6, false, null]]] },
    ],
  },
];

export function createMiniStampSvg(cells, beatTicks) {
  // Crisp vector notation icon using our exact engraver primitives (zero font/tofu dependency!)
  const svg = el("svg", { viewBox: "0 0 96 54", xmlns: SVG_NS });
  const g = el("g");
  svg.appendChild(g);
  const midY = 40;
  const stemTopY = 12;
  g.appendChild(el("line", { x1: 6, y1: midY, x2: 90, y2: midY, stroke: "#e2e8f0", "stroke-width": 1.2 }));

  const flat = [];
  const totalSpanTicks = cells.length * beatTicks;
  cells.forEach((cell, cIdx) => {
    cell.forEach(([slot, dur, rest, tuplet]) => {
      flat.push({ pos: cIdx * beatTicks + slot, slot, dur, rest, tuplet });
    });
  });
  const xOf = (pos) => flat.length === 1 ? 46 : (16 + (pos / Math.max(1, totalSpanTicks - 1)) * 66);

  const beamGroups = [];
  let curBeam = [];
  for (const ev of flat) {
    const nx = xOf(ev.pos);
    if (ev.rest) {
      drawRest(g, ev.dur, nx, midY - 4);
      if (curBeam.length) { beamGroups.push(curBeam); curBeam = []; }
    } else {
      drawNotehead(g, ev.dur, nx, midY, null);
      if (ev.dur !== 48) {
        const sx = nx + 4.7;
        g.appendChild(el("line", { x1: sx, y1: midY - 1.5, x2: sx, y2: stemTopY, stroke: "#111", "stroke-width": 1.5 }));
        if (ev.dur <= 9 && ev.dur !== 8) {
          curBeam.push({ ev, nx, sx });
        } else if (curBeam.length) {
          beamGroups.push(curBeam);
          curBeam = [];
        }
      }
    }
  }
  if (curBeam.length) beamGroups.push(curBeam);

  for (const beamable of beamGroups) {
    if (beamable.length === 1) {
      drawFlag(g, beamable[0].sx, stemTopY, beamable[0].ev.dur === 3);
      continue;
    }
    const x1 = beamable[0].sx - 0.7;
    const x2 = beamable[beamable.length - 1].sx + 0.7;
    g.appendChild(el("rect", { x: x1, y: stemTopY, width: x2 - x1, height: 4.5, fill: "#111" }));
    const connected = new Array(beamable.length).fill(false);
    const y2 = stemTopY + 7;
    for (let i = 0; i < beamable.length - 1; i++) {
      const a = beamable[i], b = beamable[i + 1];
      if (a.ev.dur === 3 && b.ev.dur === 3 && a.ev.pos + a.ev.dur === b.ev.pos) {
        g.appendChild(el("rect", { x: a.sx - 0.7, y: y2, width: (b.sx - a.sx) + 1.4, height: 3.8, fill: "#111" }));
        connected[i] = true; connected[i + 1] = true;
      }
    }
    for (let i = 0; i < beamable.length; i++) {
      if (beamable[i].ev.dur === 3 && !connected[i]) {
        const stubW = 9;
        const sx = i < beamable.length - 1 ? beamable[i].sx - 0.7 : beamable[i].sx - stubW + 0.7;
        g.appendChild(el("rect", { x: sx, y: y2, width: stubW, height: 3.8, fill: "#111" }));
      }
    }
  }

  if (flat.some(e => e.tuplet === "8t" || e.tuplet === "4t")) {
    const x1 = xOf(flat[0].pos) + (flat[0].rest ? 0 : 4.7);
    const last = flat[flat.length - 1];
    const x2 = xOf(last.pos) + (last.rest ? 4 : 4.7);
    const is4t = flat.some(e => e.tuplet === "4t");
    const allBeamed3 = !is4t && beamGroups.length === 1 && beamGroups[0].length === 3 && !flat.some(e => e.rest);
    drawTuplet(g, x1, x2, stemTopY + 1, !allBeamed3);
  }
  return svg;
}

/**
 * Clean single-symbol SVG icon for atomic duration buttons (note or rest, with optional dot / triplet "3").
 */
export function createSingleNoteSvg(dur, rest = false, tuplet = null) {
  const svg = el("svg", { viewBox: "0 0 64 46", xmlns: SVG_NS });
  const g = el("g");
  svg.appendChild(g);
  const midY = 34;
  const stemTopY = 9;
  const cx = 31;
  g.appendChild(el("line", { x1: 8, y1: midY, x2: 56, y2: midY, stroke: "#e2e8f0", "stroke-width": 1.2 }));

  if (rest) {
    drawRest(g, dur, cx, midY - 5);
  } else {
    drawNotehead(g, dur, cx, midY, null);
    if (dur !== 48) {
      const sx = cx + 4.7;
      g.appendChild(el("line", { x1: sx, y1: midY - 1.5, x2: sx, y2: stemTopY, stroke: "#111", "stroke-width": 1.5 }));
      if (dur === 6 || dur === 9 || dur === 4) {
        drawFlag(g, sx, stemTopY, false);
      } else if (dur === 3) {
        drawFlag(g, sx, stemTopY, true);
      }
    }
  }
  if (tuplet) {
    g.appendChild(el("text", {
      x: cx + 16, y: 15, fill: "#2563eb",
      "font-size": 12, "font-weight": 800, "text-anchor": "middle",
      "font-family": "ui-sans-serif, system-ui, sans-serif",
    }, "3"));
  }
  return svg;
}
