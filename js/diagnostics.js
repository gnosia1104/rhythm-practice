// Personal Performance Analytics & Local Weakness Diagnostics (PRO·BETA)
// 100% local (localStorage) note-level telemetry:
//   - Subdivision breakdown (Beat 1 / 16th-e / 8th-& / 16th-a / Triplet): rush/drag bias & accuracy
//   - Measure-beat breakdown (Beat 1 / 2 / 3 / 4 / 5): bar-internal weak beat & rush/drag bias
//   - 4-bar phrase breakdown (Bar 1 Entry / Bar 2 / Bar 3 / Bar 4 Turnaround): phrase entry & fill focus
//   - Song-section stamina breakdown (Intro 1-8 / Verse 9-16 / Bridge 17-24 / Outro 25+): long-chart endurance
//   - BPM band breakdown (40-79 / 80-119 / 120-149 / 150-180): attack accuracy vs rest-mute error rate
//   - Recent 60-run & Daily Performance Trend Dashboard (Accuracy %, Mean Bias ms, Timing SD ms)
//   - Composite weakness detection + real weighted weakness-focused drill generator
import { t } from "./i18n.js";
import { app } from "./state.js";
import { getTimingThresholds } from "./scoring.js";
import { trackEvent } from "./analytics.js";

const DIAG_STORAGE_KEY = "rhythm_diag_v1";
export const MAX_TREND_POINTS = 60;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SUB_KEYS = ["beat", "e", "and", "a", "tri"];
const BEAT_KEYS = ["b1", "b2", "b3", "b4", "b5"];
const BAR4_KEYS = ["m1", "m2", "m3", "m4"];
const SECTION_KEYS = ["intro", "verse", "bridge", "outro"];
const BPM_BANDS = [
  { id: "slow", min: 40,  max: 79,  mid: 65,  label: "40–79" },
  { id: "mid",  min: 80,  max: 119, mid: 95,  label: "80–119" },
  { id: "fast", min: 120, max: 149, mid: 130, label: "120–149" },
  { id: "max",  min: 150, max: 180, mid: 155, label: "150–180" },
];

function makeBucket() {
  return { hits: 0, misses: 0, tight: 0, sumErr: 0, sumSq: 0, restTotal: 0, restErrs: 0 };
}

function makeEmptyStore() {
  const subs = {};
  for (const k of SUB_KEYS) subs[k] = makeBucket();
  const beats = {};
  for (const k of BEAT_KEYS) beats[k] = makeBucket();
  const bar4 = {};
  for (const k of BAR4_KEYS) bar4[k] = makeBucket();
  const sections = {};
  for (const k of SECTION_KEYS) sections[k] = makeBucket();
  const bands = {};
  for (const b of BPM_BANDS) bands[b.id] = makeBucket();
  return {
    runs: 0,
    totalNotes: 0,
    subs,
    beats,
    bar4,
    sections,
    bands,
    trend: [], // last 60 runs: { acc, sd, mean, bpm, lv, date? }
  };
}

export const diagState = {
  open: false,
  store: makeEmptyStore(),
  trendRange: "recent20", // "recent20" | "all60" | "daily"
  trendMetric: "all",     // "all" | "acc" | "mean" | "sd"
  trendSelectedIdx: null, // null = latest point in current series
};

let lastRenderedTrendSeries = [];

export function getLocalDateStr(d = new Date()) {
  const dt = d instanceof Date ? d : new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function normalizeTrendPoint(pt) {
  if (!pt || typeof pt !== "object") return null;
  const acc = Number(Math.max(0, Math.min(100, Number(pt.acc) || 0)).toFixed(1));
  const sd = Number(Math.max(0, Math.min(250, Number(pt.sd) || 0)).toFixed(1));
  const mean = Number(Math.max(-250, Math.min(250, Number(pt.mean) || 0)).toFixed(1));
  const bpm = Math.max(40, Math.min(240, Math.round(Number(pt.bpm) || 60)));
  const lv = Math.max(1, Math.min(12, Math.floor(Number(pt.lv) || 1)));
  const rawDate = String(pt.date || "").trim();
  const row = { acc, sd, mean, bpm, lv };
  if (DATE_RE.test(rawDate)) row.date = rawDate;
  return row;
}

let cbs = {
  onUiChange: () => {},
  onApplyWeaknessDrill: () => {},
  setHitBadge: () => {},
};

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function loadStore() {
  try {
    const raw = localStorage.getItem(DIAG_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    const base = makeEmptyStore();
    base.runs = Number(parsed.runs) || 0;
    base.totalNotes = Number(parsed.totalNotes) || 0;
    const copyBuckets = (src, dst, keys) => {
      if (!src || typeof src !== "object") return;
      for (const k of keys) {
        if (src[k]) dst[k] = { ...makeBucket(), ...src[k] };
      }
    };
    copyBuckets(parsed.subs, base.subs, SUB_KEYS);
    copyBuckets(parsed.beats, base.beats, BEAT_KEYS);
    copyBuckets(parsed.bar4, base.bar4, BAR4_KEYS);
    copyBuckets(parsed.sections, base.sections, SECTION_KEYS);
    copyBuckets(parsed.bands, base.bands, BPM_BANDS.map((b) => b.id));
    if (Array.isArray(parsed.trend)) {
      base.trend = parsed.trend
        .slice(-MAX_TREND_POINTS)
        .map(normalizeTrendPoint)
        .filter(Boolean);
    }
    diagState.store = base;
  } catch (_) {}
}

export function reloadDiagnosticsFromStorage() {
  diagState.store = makeEmptyStore();
  loadStore();
  renderDiagnosticsUi();
}

function persistStore() {
  try {
    localStorage.setItem(DIAG_STORAGE_KEY, JSON.stringify(diagState.store));
  } catch (_) {}
}

function classifySubdivision(tgt) {
  if (tgt.tuplet) return "tri";
  const s = ((Number(tgt.slotInBeat) || 0) % 12 + 12) % 12;
  if (s === 0) return "beat";
  if (s === 6) return "and";
  if (s === 3) return "e";
  if (s === 9) return "a";
  if (s === 4 || s === 8) return "tri";
  return "beat";
}

function classifyBeatInBar(tgt) {
  const b = Math.max(0, Math.min(4, Math.floor(Number(tgt.beat) || 0)));
  return BEAT_KEYS[b];
}

function classifyBar4(barIdx) {
  const m = ((Math.floor(Number(barIdx) || 0) % 4) + 4) % 4;
  return BAR4_KEYS[m];
}

function classifySection(barIdx) {
  const b = Math.max(0, Math.floor(Number(barIdx) || 0));
  if (b < 8) return "intro";
  if (b < 16) return "verse";
  if (b < 24) return "bridge";
  return "outro";
}

function classifyBpmBand(bpm) {
  const b = Number(bpm) || 60;
  for (const band of BPM_BANDS) {
    if (b >= band.min && b <= band.max) return band.id;
  }
  return b < 80 ? "slow" : "max";
}

function addTargetToBucket(bucket, tgt, tightMs) {
  if (tgt.hit) {
    bucket.hits += 1;
    if (Number.isFinite(tgt.errMs)) {
      bucket.sumErr += tgt.errMs;
      bucket.sumSq += tgt.errMs * tgt.errMs;
      if (Math.abs(tgt.errMs) <= tightMs) {
        bucket.tight += 1;
      }
    }
  } else {
    bucket.misses += 1;
  }
}

export function recordDiagnosticsRun({ phrase, bpm, level, acc, sd, mean }) {
  if (!phrase || !Array.isArray(phrase.targets) || !phrase.targets.length) return;
  const st = diagState.store;
  const bandId = classifyBpmBand(bpm);
  const bandB = st.bands[bandId] || makeBucket();
  const tw = getTimingThresholds(bpm || 60);

  let countedNotes = 0;
  for (const tgt of phrase.targets) {
    if (!tgt.hit && !tgt.missed) continue;
    countedNotes += 1;

    const subKey = classifySubdivision(tgt);
    const beatKey = classifyBeatInBar(tgt);
    const bar4Key = classifyBar4(tgt.bar);
    const secKey = classifySection(tgt.bar);

    const subB = st.subs[subKey] || makeBucket();
    const beatB = st.beats[beatKey] || makeBucket();
    const bar4B = st.bar4[bar4Key] || makeBucket();
    const secB = st.sections[secKey] || makeBucket();

    addTargetToBucket(subB, tgt, tw.tight);
    addTargetToBucket(beatB, tgt, tw.tight);
    addTargetToBucket(bar4B, tgt, tw.tight);
    addTargetToBucket(secB, tgt, tw.tight);
    addTargetToBucket(bandB, tgt, tw.tight);

    st.subs[subKey] = subB;
    st.beats[beatKey] = beatB;
    st.bar4[bar4Key] = bar4B;
    st.sections[secKey] = secB;
  }

  for (const rst of (phrase.rests || [])) {
    if (!rst.passed && !rst.error) continue;
    bandB.restTotal += 1;
    if (rst.error) bandB.restErrs += 1;
    const bar4Key = classifyBar4(rst.bar);
    const secKey = classifySection(rst.bar);
    if (st.bar4[bar4Key]) {
      st.bar4[bar4Key].restTotal += 1;
      if (rst.error) st.bar4[bar4Key].restErrs += 1;
    }
    if (st.sections[secKey]) {
      st.sections[secKey].restTotal += 1;
      if (rst.error) st.sections[secKey].restErrs += 1;
    }
  }
  st.bands[bandId] = bandB;

  if (countedNotes === 0) return;
  st.runs += 1;
  st.totalNotes += countedNotes;
  st.trend.push({
    acc: Number(Math.max(0, Math.min(100, Number(acc) || 0)).toFixed(1)),
    sd: Number(Math.max(0, Math.min(250, Number(sd) || 0)).toFixed(1)),
    mean: Number(Math.max(-250, Math.min(250, Number(mean) || 0)).toFixed(1)),
    bpm: Math.round(Number(bpm) || 60),
    lv: Math.max(1, Math.min(12, Math.floor(Number(level) || 1))),
    date: getLocalDateStr(),
  });
  if (st.trend.length > MAX_TREND_POINTS) st.trend.splice(0, st.trend.length - MAX_TREND_POINTS);
  diagState.trendSelectedIdx = null;

  persistStore();
  if (diagState.open) renderDiagnosticsUi();
}

function bucketStats(b) {
  if (!b) return { total: 0, hits: 0, misses: 0, acc: null, mean: 0, sd: 0, restTotal: 0, restErrs: 0, restFailRate: null };
  const total = (b.hits || 0) + (b.misses || 0);
  const acc = total > 0 ? (b.hits / total) * 100 : null;
  const mean = b.hits > 0 ? (b.sumErr / b.hits) : 0;
  const variance = b.hits > 1 ? Math.max(0, (b.sumSq / b.hits) - mean * mean) : 0;
  const sd = Math.sqrt(variance);
  const restFailRate = b.restTotal > 0 ? (b.restErrs / b.restTotal) * 100 : null;
  return { total, hits: b.hits || 0, misses: b.misses || 0, acc, mean, sd, restTotal: b.restTotal || 0, restErrs: b.restErrs || 0, restFailRate };
}

function analyzeBeatInBar(st) {
  const labels = t("diagBeatLabels") || { b1: "1박", b2: "2박", b3: "3박", b4: "4박", b5: "5박" };
  const rows = [];
  for (let i = 0; i < BEAT_KEYS.length; i++) {
    const k = BEAT_KEYS[i];
    const s = bucketStats(st.beats[k]);
    if (s.total >= 4 && s.acc !== null) {
      rows.push({ idx: i, key: k, label: labels[k] || `${i + 1}`, ...s });
    }
  }
  if (rows.length < 2) return null;
  const avgAcc = rows.reduce((sum, r) => sum + r.acc, 0) / rows.length;
  let worst = null;
  for (const r of rows) {
    const penalty = (100 - r.acc) * 1.3 + Math.min(30, Math.abs(r.mean) * 0.55 + r.sd * 0.3);
    const dropFromAvg = avgAcc - r.acc;
    if (!worst || penalty > worst.penalty) {
      worst = { ...r, penalty, avgAcc, dropFromAvg };
    }
  }
  if (!worst) return null;
  const notable = worst.dropFromAvg >= 5 || worst.acc < 84 || Math.abs(worst.mean) >= 14;
  return { ...worst, notable };
}

function analyzeBar4Phrase(st) {
  const labels = t("diagBar4Labels") || { m1: "1마디 (진입)", m2: "2마디", m3: "3마디", m4: "4마디 (전환)" };
  const rows = BAR4_KEYS.map((k, idx) => ({ idx, key: k, label: labels[k] || `M${idx + 1}`, ...bucketStats(st.bar4[k]) }));
  const valid = rows.filter((r) => r.total >= 4 && r.acc !== null);
  if (valid.length < 2) return null;

  const avgAcc = valid.reduce((s, r) => s + r.acc, 0) / valid.length;
  let worst = valid[0];
  for (const r of valid) {
    if (r.acc < worst.acc) worst = r;
  }
  const others = valid.filter((r) => r.key !== worst.key);
  const othersAvg = others.reduce((s, r) => s + r.acc, 0) / Math.max(1, others.length);
  const drop = othersAvg - worst.acc;

  if (drop >= 5) {
    const role = worst.idx === 0 ? "entry" : (worst.idx === 3 ? "turnaround" : "mid");
    return { kind: role, ...worst, othersAvg, drop, notable: true };
  }
  return { kind: "balanced", ...worst, avgAcc, drop: Math.max(0, drop), notable: false };
}

function analyzeSectionEndurance(st) {
  const labels = t("diagSectionLabels") || {
    intro: "도입 1–8",
    verse: "벌스 9–16",
    bridge: "브리지 17–24",
    outro: "후반 25+",
  };
  const intro = bucketStats(st.sections.intro);
  const laterKeys = ["verse", "bridge", "outro"];
  const laterValid = laterKeys
    .map((k) => ({ key: k, label: labels[k] || k, ...bucketStats(st.sections[k]) }))
    .filter((r) => r.total >= 4 && r.acc !== null);

  if (intro.total < 4 || intro.acc === null || laterValid.length === 0) {
    return { kind: "needLong", notable: false };
  }

  let worstLater = laterValid[0];
  for (const r of laterValid) {
    if (r.acc < worstLater.acc) worstLater = r;
  }
  const drop = intro.acc - worstLater.acc;
  if (drop >= 6) {
    const recBars = worstLater.key === "verse" ? 16 : (worstLater.key === "bridge" ? 24 : 32);
    return { kind: "fatigue", ...worstLater, introAcc: intro.acc, drop, recBars, notable: true };
  }
  if (drop <= -6) {
    return { kind: "coldStart", ...worstLater, introAcc: intro.acc, gain: -drop, recBars: 16, notable: true };
  }
  return { kind: "steady", ...worstLater, introAcc: intro.acc, drop, notable: false };
}

function analyzeWeakBpmBand(st) {
  let worst = null;
  for (const b of BPM_BANDS) {
    const s = bucketStats(st.bands[b.id]);
    if (s.total < 8 || s.acc === null) continue;
    if (!worst || s.acc < worst.acc) {
      worst = { ...b, ...s };
    }
  }
  if (worst && worst.acc < 84) return worst;
  return null;
}

export function getDiagnosticsGrowthSnapshot() {
  const st = diagState.store;
  const weakBeatKeys = [];
  const beatAccMap = {};
  for (const k of BEAT_KEYS) {
    const s = bucketStats(st.beats[k]);
    if (s.total >= 4 && s.acc !== null) {
      beatAccMap[k] = { total: s.total, acc: s.acc };
      if (s.acc < 85) weakBeatKeys.push(k);
    }
  }
  for (const k of SUB_KEYS) {
    const s = bucketStats(st.subs[k]);
    const key = `sub:${k}`;
    if (s.total >= 4 && s.acc !== null) {
      beatAccMap[key] = { total: s.total, acc: s.acc };
      if (s.acc < 85) weakBeatKeys.push(key);
    }
  }
  let maxPriorBiasMs = 0;
  if (Array.isArray(st.trend)) {
    for (const pt of st.trend) {
      if (pt && Number.isFinite(Number(pt.mean))) {
        const absM = Math.abs(Number(pt.mean));
        if (absM >= 16 && absM > maxPriorBiasMs) maxPriorBiasMs = Number(absM.toFixed(1));
      }
    }
  }
  return {
    weakBeatKeys,
    beatAccMap,
    maxPriorBiasMs,
    totalNotes: Number(st.totalNotes) || 0,
  };
}

export function detectWeakness() {
  const st = diagState.store;
  if (st.totalNotes < 5) return null;

  let worst = null;
  const subLabels = t("diagSubLabels") || {};

  // 1. Check subdivision weaknesses (minimum 3 notes in bucket)
  for (const k of SUB_KEYS) {
    const s = bucketStats(st.subs[k]);
    if (s.total < 3 || s.acc === null) continue;
    const penalty = (100 - s.acc) * 1.4 + Math.min(40, Math.abs(s.mean) * 0.6 + s.sd * 0.35);
    if (!worst || penalty > worst.penalty) {
      const drillCfg = k === "e" || k === "a"
        ? { level: 10, tripletMode: 0, focusTarget: k }
        : (k === "tri"
          ? { level: Math.max(4, Math.min(8, app.level || 5)), tripletMode: 1, focusTarget: "tri" }
          : (k === "and"
            ? { level: 6, tripletMode: 0, focusTarget: "and" }
            : { level: 2, tripletMode: 0, focusTarget: "beat" }));
      worst = {
        kind: "sub",
        key: k,
        label: subLabels[k] || k,
        acc: s.acc,
        mean: s.mean,
        sd: s.sd,
        penalty,
        drill: drillCfg,
      };
    }
  }

  // 2. Check overall rest-mute failure rate across BPM bands
  let restTot = 0, restErr = 0;
  for (const b of BPM_BANDS) {
    restTot += (st.bands[b.id] && st.bands[b.id].restTotal) || 0;
    restErr += (st.bands[b.id] && st.bands[b.id].restErrs) || 0;
  }
  if (restTot >= 4) {
    const failPct = (restErr / restTot) * 100;
    const restPenalty = failPct * 1.6;
    if (failPct >= 15 && (!worst || restPenalty > worst.penalty)) {
      worst = {
        kind: "rest",
        key: "rest",
        label: t("diagRestLabel"),
        acc: 100 - failPct,
        failPct,
        mean: 0,
        sd: 0,
        penalty: restPenalty,
        drill: { level: 6, tripletMode: 0, focusTarget: "rest" },
      };
    }
  }

  // 3. Check structural weaknesses (Beat-in-Bar, 4-Bar Phrase Position, Long-Chart Stamina)
  const beatWeak = analyzeBeatInBar(st);
  const bar4Weak = analyzeBar4Phrase(st);
  const secWeak = analyzeSectionEndurance(st);
  const bpmWeak = analyzeWeakBpmBand(st);

  if (beatWeak && beatWeak.notable && beatWeak.dropFromAvg >= 8) {
    const beatPenalty = (100 - beatWeak.acc) * 1.35 + beatWeak.dropFromAvg * 1.2 + Math.min(25, Math.abs(beatWeak.mean) * 0.5);
    if (!worst || beatPenalty > worst.penalty) {
      worst = {
        kind: "beat",
        key: beatWeak.key,
        label: beatWeak.label,
        acc: beatWeak.acc,
        mean: beatWeak.mean,
        sd: beatWeak.sd,
        dropPct: beatWeak.dropFromAvg,
        penalty: beatPenalty,
        drill: {
          level: Math.max(4, Math.min(10, app.level || 6)),
          tripletMode: 0,
          focusTarget: (worst && worst.drill && worst.drill.focusTarget) || "and",
          focusBeat: beatWeak.idx,
        },
      };
    }
  }

  if (secWeak && secWeak.kind === "fatigue" && secWeak.drop >= 9) {
    const fatPenalty = secWeak.drop * 2.4 + (100 - secWeak.acc) * 0.8;
    if (!worst || fatPenalty > worst.penalty) {
      worst = {
        kind: "fatigue",
        key: secWeak.key,
        label: secWeak.label,
        acc: secWeak.acc,
        dropPct: secWeak.drop,
        mean: 0,
        sd: 0,
        penalty: fatPenalty,
        drill: {
          level: Math.max(4, Math.min(10, app.level || 6)),
          tripletMode: 0,
          focusTarget: (worst && worst.drill && worst.drill.focusTarget) || "and",
          focusBars: secWeak.recBars,
        },
      };
    }
  }

  if (!worst) return null;

  // Enrich the #1 drill with any notable secondary structural targets!
  const drill = {
    level: worst.drill.level || 3,
    tripletMode: worst.drill.tripletMode || 0,
    focusTarget: worst.drill.focusTarget || null,
    focusBeat: Number.isInteger(worst.drill.focusBeat) ? worst.drill.focusBeat : (beatWeak && beatWeak.notable && beatWeak.idx < 4 ? beatWeak.idx : null),
    focusBar4: Number.isInteger(worst.drill.focusBar4) ? worst.drill.focusBar4 : (bar4Weak && bar4Weak.notable ? bar4Weak.idx : null),
    focusBars: worst.drill.focusBars || (secWeak && secWeak.kind === "fatigue" ? secWeak.recBars : (bar4Weak && bar4Weak.notable ? 8 : 4)),
    focusBpm: bpmWeak ? bpmWeak.mid : null,
  };

  // Ensure the selected level actually includes the targeted rhythmic cells (12-level scale)!
  if ((drill.focusTarget === "e" || drill.focusTarget === "a") && drill.level < 9) {
    drill.level = 10;
  } else if ((drill.focusTarget === "and" || drill.focusTarget === "rest") && drill.level < 6) {
    drill.level = 6;
  } else if (drill.focusTarget === "tri") {
    drill.level = Math.max(4, drill.level);
    drill.tripletMode = Math.max(1, drill.tripletMode);
  }

  // Build concise human-readable drill recipe tags
  const tags = [];
  if (drill.focusTarget) {
    const tName = drill.focusTarget === "rest" ? (t("diagRestLabel") || "쉼표") : (subLabels[drill.focusTarget] || drill.focusTarget);
    tags.push(t("diagTagTarget", tName) || `${tName} 집중`);
  }
  if (drill.focusBeat !== null) {
    const bLabels = t("diagBeatLabels") || {};
    const bName = bLabels[BEAT_KEYS[drill.focusBeat]] || `${drill.focusBeat + 1}박`;
    tags.push(t("diagTagBeat", bName) || `${bName} 강화`);
  }
  if (drill.focusBar4 !== null) {
    const mLabels = t("diagBar4Labels") || {};
    const mName = mLabels[BAR4_KEYS[drill.focusBar4]] || `M${drill.focusBar4 + 1}`;
    tags.push(mName);
  }
  if (drill.focusBars >= 8) {
    tags.push(t("diagTagBars", drill.focusBars) || `${drill.focusBars}마디 지구력`);
  }
  if (drill.focusBpm) {
    tags.push(`${drill.focusBpm} BPM`);
  }
  drill.tags = tags;

  return { ...worst, drill, beatWeak, bar4Weak, secWeak, bpmWeak };
}

// -------------------------------------------------------------------------
// Pure Local Performance Trend Analytics Helpers (Exported for Unit Tests)
// -------------------------------------------------------------------------
export function computeMovingAverage(values, windowSize = 5) {
  if (!Array.isArray(values) || !values.length) return [];
  const w = Math.max(1, Math.min(windowSize, values.length));
  const out = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = Number(values[i]) || 0;
    sum += v;
    if (i >= w) sum -= (Number(values[i - w]) || 0);
    const denom = Math.min(i + 1, w);
    out.push(Number((sum / denom).toFixed(1)));
  }
  return out;
}

export function computeCumulativeStoreStats(store) {
  if (!store || typeof store !== "object" || !store.subs) {
    return { total: 0, hits: 0, misses: 0, acc: null, mean: null, sd: null };
  }
  let hits = 0, misses = 0, sumErr = 0, sumSq = 0;
  for (const k of SUB_KEYS) {
    const b = store.subs[k];
    if (!b) continue;
    hits += Number(b.hits) || 0;
    misses += Number(b.misses) || 0;
    sumErr += Number(b.sumErr) || 0;
    sumSq += Number(b.sumSq) || 0;
  }
  const total = hits + misses;
  if (total <= 0) return { total: 0, hits: 0, misses: 0, acc: null, mean: null, sd: null };
  const acc = Number(((hits / total) * 100).toFixed(1));
  const mean = hits > 0 ? Number((sumErr / hits).toFixed(1)) : null;
  const variance = hits > 1 ? Math.max(0, (sumSq / hits) - (mean * mean)) : 0;
  const sd = hits > 1 ? Number(Math.sqrt(variance).toFixed(1)) : null;
  return { total, hits, misses, acc, mean, sd };
}

export function buildTrendSeries(rawTrend, rangeMode = "recent20", totalRecordedRuns = 0) {
  const clean = Array.isArray(rawTrend) ? rawTrend.map(normalizeTrendPoint).filter(Boolean) : [];
  const mode = (rangeMode === "all60" || rangeMode === "daily") ? rangeMode : "recent20";
  const hasUndatedLegacy = clean.some((pt) => !pt.date);

  if (mode === "daily") {
    const byDate = new Map();
    for (const pt of clean) {
      if (!pt.date) continue;
      let grp = byDate.get(pt.date);
      if (!grp) {
        grp = { date: pt.date, count: 0, accSum: 0, meanSum: 0, sdSum: 0, bpmSum: 0, lvSum: 0 };
        byDate.set(pt.date, grp);
      }
      grp.count += 1;
      grp.accSum += pt.acc;
      grp.meanSum += pt.mean;
      grp.sdSum += pt.sd;
      grp.bpmSum += pt.bpm;
      grp.lvSum += pt.lv;
    }
    const sortedDates = [...byDate.keys()].sort();
    const points = sortedDates.map((d, i) => {
      const g = byDate.get(d);
      return {
        idx: i,
        runNo: i + 1,
        label: d.slice(5), // MM-DD
        date: d,
        count: g.count,
        acc: Number((g.accSum / g.count).toFixed(1)),
        mean: Number((g.meanSum / g.count).toFixed(1)),
        sd: Number((g.sdSum / g.count).toFixed(1)),
        bpm: Math.round(g.bpmSum / g.count),
        lv: Math.max(1, Math.min(12, Math.round(g.lvSum / g.count))),
        isDaily: true,
      };
    });
    return { points, rangeMode: mode, totalStored: clean.length, datedDays: points.length, hasUndatedLegacy };
  }

  const slice = mode === "all60" ? clean.slice(-MAX_TREND_POINTS) : clean.slice(-20);
  const baseRunOffset = Math.max(0, (Number(totalRecordedRuns) || clean.length) - slice.length);
  const points = slice.map((pt, i) => ({
    idx: i,
    runNo: baseRunOffset + i + 1,
    label: `#${baseRunOffset + i + 1}`,
    date: pt.date || "",
    count: 1,
    acc: pt.acc,
    mean: pt.mean,
    sd: pt.sd,
    bpm: pt.bpm,
    lv: pt.lv,
    isDaily: false,
  }));
  const datedDays = new Set(clean.filter((p) => p.date).map((p) => p.date)).size;
  return { points, rangeMode: mode, totalStored: clean.length, datedDays, hasUndatedLegacy };
}

export function computeTrendSummary(series, store = null) {
  const cumulative = computeCumulativeStoreStats(store);
  if (!Array.isArray(series) || series.length === 0) {
    return {
      count: 0,
      windowK: 0,
      latest: null,
      avgAcc: null,
      avgMean: null,
      avgAbsMean: null,
      avgSd: null,
      recentAcc: null,
      recentMean: null,
      recentAbsMean: null,
      recentSd: null,
      accDelta: null,
      meanDelta: null,
      meanAbsDelta: null,
      sdDelta: null,
      bestAcc: null,
      bestSd: null,
      cumulative,
    };
  }
  const n = series.length;
  const avgOf = (arr, fn) => arr.reduce((s, x) => s + fn(x), 0) / arr.length;
  const avgAcc = Number(avgOf(series, (p) => p.acc).toFixed(1));
  const avgMean = Number(avgOf(series, (p) => p.mean).toFixed(1));
  const avgAbsMean = Number(avgOf(series, (p) => Math.abs(p.mean)).toFixed(1));
  const avgSd = Number(avgOf(series, (p) => p.sd).toFixed(1));
  const bestAcc = Number(Math.max(...series.map((p) => p.acc)).toFixed(1));
  const bestSd = Number(Math.min(...series.map((p) => p.sd)).toFixed(1));
  const latest = series[n - 1];

  let windowK = 0;
  let recentAcc = latest.acc;
  let recentMean = latest.mean;
  let recentAbsMean = Number(Math.abs(latest.mean).toFixed(1));
  let recentSd = latest.sd;
  let accDelta = null;
  let meanDelta = null;
  let meanAbsDelta = null;
  let sdDelta = null;

  if (n >= 2) {
    windowK = n >= 4 ? Math.max(2, Math.min(5, Math.floor(n / 2))) : 1;
    const baseSlice = series.slice(0, windowK);
    const recSlice = series.slice(-windowK);
    const baseAcc = avgOf(baseSlice, (p) => p.acc);
    const recAcc = avgOf(recSlice, (p) => p.acc);
    const baseMean = avgOf(baseSlice, (p) => p.mean);
    const recMean = avgOf(recSlice, (p) => p.mean);
    const baseAbsMean = avgOf(baseSlice, (p) => Math.abs(p.mean));
    const recAbsMean = avgOf(recSlice, (p) => Math.abs(p.mean));
    const baseSd = avgOf(baseSlice, (p) => p.sd);
    const recSd = avgOf(recSlice, (p) => p.sd);

    recentAcc = Number(recAcc.toFixed(1));
    recentMean = Number(recMean.toFixed(1));
    recentAbsMean = Number(recAbsMean.toFixed(1));
    recentSd = Number(recSd.toFixed(1));
    accDelta = Number((recAcc - baseAcc).toFixed(1));
    meanDelta = Number((recMean - baseMean).toFixed(1));
    meanAbsDelta = Number((recAbsMean - baseAbsMean).toFixed(1));
    sdDelta = Number((recSd - baseSd).toFixed(1));
  }

  return {
    count: n,
    windowK,
    latest,
    avgAcc,
    avgMean,
    avgAbsMean,
    avgSd,
    recentAcc,
    recentMean,
    recentAbsMean,
    recentSd,
    accDelta,
    meanDelta,
    meanAbsDelta,
    sdDelta,
    bestAcc,
    bestSd,
    cumulative,
  };
}

function formatSignedMs(v, decimals = 1) {
  const num = Number(v) || 0;
  if (Math.abs(num) < 0.05) return "0ms";
  return `${num > 0 ? "+" : ""}${num.toFixed(decimals)}ms`;
}

function getBiasClass(mean) {
  if (Math.abs(mean) < 8) return "center";
  return mean < 0 ? "rush" : "drag";
}

function getBiasTagText(mean) {
  if (Math.abs(mean) < 8) return t("diagTrendBiasCenter") || "정박 중심";
  return mean < 0
    ? (t("diagTrendBiasRush") || "러시(빠름)")
    : (t("diagTrendBiasDrag") || "드래그(느림)");
}

function formatTrendInspectorHtml(pt) {
  if (!pt) return escapeHtml(t("diagTrendHintSelect") || "그래프 점을 클릭/터치하면 해당 회차 상세 수치를 확인할 수 있습니다.");
  const headLbl = pt.isDaily
    ? `📅 ${pt.date} (${t("diagTrendDailyRuns", pt.count) || `${pt.count}회 평균`})`
    : `${pt.label}${pt.date ? ` · ${pt.date}` : ""}`;
  const biasCls = getBiasClass(pt.mean);
  const accStr = `${pt.acc.toFixed(1)}%`;
  const meanStr = formatSignedMs(pt.mean, 1);
  const sdStr = `±${pt.sd.toFixed(1)}ms`;
  return `<span class="diag-insp-head">${escapeHtml(headLbl)}</span>
    <span class="diag-insp-meta">Lv${pt.lv} · ${pt.bpm} BPM</span>
    <span class="diag-insp-pill acc">${escapeHtml(t("diagAccLbl") || "정확도")} <b>${accStr}</b></span>
    <span class="diag-insp-pill mean ${biasCls}">${escapeHtml(t("diagTrendViewMean") || "평균 ms")} <b>${meanStr}</b></span>
    <span class="diag-insp-pill sd">SD <b>${sdStr}</b></span>`;
}

function renderSingleMetricChartSvg(series, metric, selectedIdx, expanded = false) {
  const n = series.length;
  const W = expanded ? 680 : 320;
  const H = expanded ? 186 : 132;
  const padL = expanded ? 44 : 36;
  const padR = expanded ? 14 : 10;
  const padT = expanded ? 16 : 14;
  const padB = expanded ? 26 : 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = series.map((p) => (metric === "acc" ? p.acc : (metric === "mean" ? p.mean : p.sd)));
  const maWin = n >= 12 ? 5 : (n >= 6 ? 3 : 2);
  const maVals = computeMovingAverage(vals, maWin);

  let yMin = 0, yMax = 100, ticks = [];
  if (metric === "acc") {
    const lo = Math.min(...vals);
    yMin = lo >= 75 ? 60 : (lo >= 50 ? 40 : 0);
    yMax = 100;
    ticks = [
      { v: yMax, lbl: `${yMax}%` },
      { v: (yMax + yMin) / 2, lbl: `${Math.round((yMax + yMin) / 2)}%` },
      { v: yMin, lbl: `${yMin}%` },
    ];
  } else if (metric === "mean") {
    const maxAbs = Math.max(20, ...vals.map((v) => Math.abs(v)));
    const bound = Math.min(250, Math.ceil(maxAbs / 15) * 15);
    yMin = -bound;
    yMax = bound;
    ticks = [
      { v: bound, lbl: `+${bound}` },
      { v: 0, lbl: "0ms" },
      { v: -bound, lbl: `-${bound}` },
    ];
  } else {
    const maxSd = Math.max(30, ...vals);
    yMax = Math.min(250, Math.ceil(maxSd / 10) * 10);
    yMin = 0;
    ticks = [
      { v: yMax, lbl: `${yMax}` },
      { v: Math.round(yMax / 2), lbl: `${Math.round(yMax / 2)}` },
      { v: 0, lbl: "0ms" },
    ];
  }

  const xAt = (i) => (n <= 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const yAt = (v) => {
    const clamped = Math.max(yMin, Math.min(yMax, v));
    const ratio = (clamped - yMin) / Math.max(1e-6, yMax - yMin);
    return padT + (1 - ratio) * plotH;
  };

  // Optional pocket/reference shading
  let zoneSvg = "";
  if (metric === "mean") {
    const yTop = yAt(8);
    const yBot = yAt(-8);
    zoneSvg = `<rect class="diag-chart-zone-good" x="${padL}" y="${yTop.toFixed(1)}" width="${plotW}" height="${Math.max(2, yBot - yTop).toFixed(1)}" rx="2" />`;
  } else if (metric === "sd") {
    const yTop = yAt(Math.min(20, yMax));
    const yBot = yAt(0);
    zoneSvg = `<rect class="diag-chart-zone-good" x="${padL}" y="${yTop.toFixed(1)}" width="${plotW}" height="${Math.max(2, yBot - yTop).toFixed(1)}" rx="2" />`;
  }

  const gridSvg = ticks.map((tk) => {
    const y = yAt(tk.v);
    const isZero = metric === "mean" && tk.v === 0;
    return `<line class="${isZero ? "diag-chart-zero" : "diag-chart-grid"}" x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" />
      <text class="diag-chart-axis-lbl${isZero ? " is-zero" : ""}" x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end">${escapeHtml(tk.lbl)}</text>`;
  }).join("");

  const ptsArr = vals.map((v, i) => ({ x: xAt(i), y: yAt(v), v, i }));
  const linePts = ptsArr.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const maPts = maVals.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(" ");

  let areaSvg = "";
  if (metric === "acc" && ptsArr.length >= 2) {
    const baseY = yAt(yMin).toFixed(1);
    const firstX = ptsArr[0].x.toFixed(1);
    const lastX = ptsArr[ptsArr.length - 1].x.toFixed(1);
    areaSvg = `<polygon class="diag-chart-area acc" points="${firstX},${baseY} ${linePts} ${lastX},${baseY}" />`;
  }

  // X-axis labels (first, middle, last)
  const xLabels = [];
  if (n >= 1) xLabels.push({ idx: 0, anchor: "start" });
  if (n >= 5) xLabels.push({ idx: Math.floor((n - 1) / 2), anchor: "middle" });
  if (n >= 2) xLabels.push({ idx: n - 1, anchor: "end" });
  const xAxisSvg = xLabels.map(({ idx, anchor }) => {
    const pt = series[idx];
    return `<text class="diag-chart-axis-lbl" x="${xAt(idx).toFixed(1)}" y="${H - 5}" text-anchor="${anchor}">${escapeHtml(pt.label)}</text>`;
  }).join("");

  const dotR = expanded ? (n > 35 ? 2.8 : 3.8) : (n > 35 ? 2.1 : 2.9);
  const hitR = expanded ? 10 : 8;
  const dotsSvg = ptsArr.map((p) => {
    const item = series[p.i];
    const sel = p.i === selectedIdx ? " is-selected" : "";
    const extraCls = metric === "mean" ? ` ${getBiasClass(p.v)}` : "";
    const titleVal = metric === "acc"
      ? `${item.acc.toFixed(1)}%`
      : (metric === "mean" ? formatSignedMs(item.mean, 1) : `±${item.sd.toFixed(1)}ms`);
    const tip = `${item.isDaily ? item.date : item.label} · Lv${item.lv} · ${item.bpm}BPM · ${titleVal}`;
    return `<circle class="diag-chart-pt ${metric}${extraCls}${sel}" data-trend-pt="${p.i}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${sel ? (dotR + 1.5).toFixed(1) : dotR.toFixed(1)}" />
      <circle class="diag-pt-hit" data-trend-idx="${p.i}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${hitR}"><title>${escapeHtml(tip)}</title></circle>`;
  }).join("");

  const maSvg = n >= 3
    ? `<polyline class="diag-chart-ma ${metric}" points="${maPts}" />`
    : "";

  return `<svg class="diag-trend-svg${expanded ? " expanded" : ""}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeHtml(metric)} trend chart">
    ${zoneSvg}
    ${gridSvg}
    ${areaSvg}
    <polyline class="diag-chart-line ${metric}" points="${linePts}" />
    ${maSvg}
    ${xAxisSvg}
    ${dotsSvg}
  </svg>`;
}

function renderDeltaBadge(delta, unit, lowerIsBetter = false) {
  if (delta === null || !Number.isFinite(delta)) return "";
  const abs = Math.abs(delta);
  const eps = unit === "%p" ? 0.4 : 0.6;
  if (abs < eps) {
    return `<span class="diag-kpi-delta flat">— ${escapeHtml(t("diagTrendSteady") || "유지")}</span>`;
  }
  const improved = lowerIsBetter ? delta < 0 : delta > 0;
  const cls = improved ? "good" : "bad";
  const arrow = delta > 0 ? "▲" : "▼";
  const sign = delta > 0 ? "+" : "";
  const suffix = improved ? ` ${t("diagTrendImproved") || "개선"}` : "";
  return `<span class="diag-kpi-delta ${cls}">${arrow} ${sign}${delta.toFixed(1)}${unit}${escapeHtml(suffix)}</span>`;
}

function renderTrendDashboard(st) {
  const rawTrend = Array.isArray(st.trend) ? st.trend : [];
  const range = diagState.trendRange || "recent20";
  const metric = diagState.trendMetric || "all";
  const built = buildTrendSeries(rawTrend, range, st.runs);
  const series = built.points;
  lastRenderedTrendSeries = series;

  const rangeBtns = [
    { id: "recent20", lbl: t("diagTrendRange20") || "최근 20회" },
    { id: "all60", lbl: t("diagTrendRange60") || "전체 60회" },
    { id: "daily", lbl: t("diagTrendRangeDaily") || "일별 추이" },
  ];
  const metricBtns = [
    { id: "all", lbl: t("diagTrendViewAll") || "종합" },
    { id: "acc", lbl: t("diagTrendViewAcc") || "정확도" },
    { id: "mean", lbl: t("diagTrendViewMean") || "평균 ms" },
    { id: "sd", lbl: t("diagTrendViewSd") || "SD ms" },
  ];

  const controlsHtml = `<div class="diag-trend-controls">
    <div class="diag-seg-group" role="group" aria-label="Trend range">
      ${rangeBtns.map((b) => `<button type="button" class="diag-seg-btn${range === b.id ? " active" : ""}" data-trend-range="${b.id}">${escapeHtml(b.lbl)}</button>`).join("")}
    </div>
    <div class="diag-seg-group" role="group" aria-label="Trend metric">
      ${metricBtns.map((b) => `<button type="button" class="diag-seg-btn${metric === b.id ? " active" : ""}" data-trend-metric="${b.id}">${escapeHtml(b.lbl)}</button>`).join("")}
    </div>
  </div>`;

  if (rawTrend.length === 0) {
    return `${controlsHtml}<div class="diag-empty-sub">${escapeHtml(t("diagTrendNeedMore"))}</div>`;
  }

  if (range === "daily" && series.length < 2) {
    const cumSummary = computeTrendSummary(buildTrendSeries(rawTrend, "recent20", st.runs).points, st);
    return `${controlsHtml}${renderTrendKpiStrip(cumSummary)}<div class="diag-empty-sub">${escapeHtml(t("diagTrendDailyNeedMore") || "날짜 기록이 2일 이상 쌓이면 일별 추이가 표시됩니다. (오늘 연주부터 자동 기록)")}</div>`;
  }

  const summary = computeTrendSummary(series, st);
  const kpiHtml = renderTrendKpiStrip(summary);

  if (series.length < 2) {
    return `${controlsHtml}${kpiHtml}<div class="diag-empty-sub">${escapeHtml(t("diagTrendNeedOneMore") || "1회 더 완주하면 추이 그래프가 표시됩니다.")}</div>`;
  }

  const selIdx = (diagState.trendSelectedIdx !== null && diagState.trendSelectedIdx >= 0 && diagState.trendSelectedIdx < series.length)
    ? diagState.trendSelectedIdx
    : (series.length - 1);

  const panelsMeta = {
    acc: {
      title: `${t("diagTrendViewAcc") || "정확도"} (%)`,
      dotCls: "acc",
      hint: t("diagTrendMaLbl") || "이동평균",
      latestStr: `${summary.latest.acc.toFixed(1)}%`,
    },
    mean: {
      title: `${t("diagTrendViewMean") || "평균 편차"} (ms)`,
      dotCls: "mean",
      hint: t("diagTrendZeroLbl") || "0ms 기준",
      latestStr: formatSignedMs(summary.latest.mean, 1),
    },
    sd: {
      title: `${t("diagTrendViewSd") || "타이밍 SD"} (ms)`,
      dotCls: "sd",
      hint: t("diagTrendPocketLbl") || "≤20ms 안정권",
      latestStr: `±${summary.latest.sd.toFixed(1)}ms`,
    },
  };

  let chartsHtml = "";
  if (metric === "all") {
    chartsHtml = `<div class="diag-trend-grid-3">
      ${["acc", "mean", "sd"].map((m) => {
        const meta = panelsMeta[m];
        return `<div class="diag-trend-panel" data-panel-metric="${m}">
          <div class="diag-trend-panel-head">
            <span class="diag-trend-panel-title"><i class="diag-dot ${meta.dotCls}"></i>${escapeHtml(meta.title)}</span>
            <span class="diag-trend-panel-val">${escapeHtml(meta.latestStr)}</span>
          </div>
          ${renderSingleMetricChartSvg(series, m, selIdx, false)}
          <div class="diag-trend-panel-foot">
            <span><i class="diag-dash-line ${meta.dotCls}"></i>${escapeHtml(t("diagTrendMaLbl") || "이동평균")}</span>
            <span>${escapeHtml(meta.hint)}</span>
          </div>
        </div>`;
      }).join("")}
    </div>`;
  } else {
    const meta = panelsMeta[metric] || panelsMeta.acc;
    chartsHtml = `<div class="diag-trend-panel expanded">
      <div class="diag-trend-panel-head">
        <span class="diag-trend-panel-title"><i class="diag-dot ${meta.dotCls}"></i>${escapeHtml(meta.title)}</span>
        <span class="diag-trend-panel-val">${escapeHtml(meta.latestStr)}</span>
      </div>
      ${renderSingleMetricChartSvg(series, metric, selIdx, true)}
      <div class="diag-trend-panel-foot">
        <span><i class="diag-dash-line ${meta.dotCls}"></i>${escapeHtml(t("diagTrendMaLbl") || "이동평균")}</span>
        <span>${escapeHtml(meta.hint)}${summary.windowK > 0 ? ` · ${escapeHtml(t("diagTrendDeltaVs", summary.windowK) || `초반 ${summary.windowK} vs 최근 ${summary.windowK}`)}` : ""}</span>
      </div>
    </div>`;
  }

  const inspectorHtml = `<div id="diagTrendInspector" class="diag-trend-inspector">${formatTrendInspectorHtml(series[selIdx])}</div>`;
  return `${controlsHtml}${kpiHtml}${chartsHtml}${inspectorHtml}`;
}

function renderTrendKpiStrip(summary) {
  if (!summary || !summary.latest) return "";
  const cum = summary.cumulative || {};
  const accMain = `${summary.recentAcc.toFixed(1)}%`;
  const accSub = cum.acc !== null
    ? (t("diagTrendCumLbl", `${cum.acc.toFixed(1)}%`) || `누적 ${cum.acc.toFixed(1)}%`)
    : `AVG ${summary.avgAcc.toFixed(1)}%`;

  const meanMain = formatSignedMs(summary.recentMean, 1);
  const meanCls = getBiasClass(summary.recentMean);
  const meanTag = getBiasTagText(summary.recentMean);
  const meanSub = cum.mean !== null
    ? (t("diagTrendCumLbl", formatSignedMs(cum.mean, 1)) || `누적 ${formatSignedMs(cum.mean, 1)}`)
    : `AVG ${formatSignedMs(summary.avgMean, 1)}`;

  const sdMain = `±${summary.recentSd.toFixed(1)}ms`;
  const sdSub = cum.sd !== null
    ? (t("diagTrendCumLbl", `±${cum.sd.toFixed(1)}ms`) || `누적 ±${cum.sd.toFixed(1)}ms`)
    : `AVG ±${summary.avgSd.toFixed(1)}ms`;

  return `<div class="diag-kpi-strip">
    <div class="diag-kpi-card">
      <div class="diag-kpi-lbl"><i class="diag-dot acc"></i>${escapeHtml(t("diagTrendKpiAcc") || "최근 정확도")}</div>
      <div class="diag-kpi-val-row">
        <strong class="diag-kpi-val acc">${accMain}</strong>
        ${renderDeltaBadge(summary.accDelta, "%p", false)}
      </div>
      <div class="diag-kpi-sub">${escapeHtml(accSub)}</div>
    </div>
    <div class="diag-kpi-card">
      <div class="diag-kpi-lbl"><i class="diag-dot mean"></i>${escapeHtml(t("diagTrendKpiMean") || "평균 타이밍 편차")}</div>
      <div class="diag-kpi-val-row">
        <strong class="diag-kpi-val ${meanCls}">${meanMain}</strong>
        <span class="diag-kpi-tag ${meanCls}">${escapeHtml(meanTag)}</span>
        ${renderDeltaBadge(summary.meanAbsDelta, "ms", true)}
      </div>
      <div class="diag-kpi-sub">${escapeHtml(meanSub)}</div>
    </div>
    <div class="diag-kpi-card">
      <div class="diag-kpi-lbl"><i class="diag-dot sd"></i>${escapeHtml(t("diagTrendKpiSd") || "타이밍 안정도 (SD)")}</div>
      <div class="diag-kpi-val-row">
        <strong class="diag-kpi-val sd">${sdMain}</strong>
        ${renderDeltaBadge(summary.sdDelta, "ms", true)}
      </div>
      <div class="diag-kpi-sub">${escapeHtml(sdSub)}</div>
    </div>
  </div>`;
}

function updateTrendSelectedPointDom(idx) {
  if (!Number.isInteger(idx) || idx < 0 || idx >= lastRenderedTrendSeries.length) return;
  diagState.trendSelectedIdx = idx;
  const box = document.getElementById("diagTrendBox");
  if (!box) return;
  const insp = document.getElementById("diagTrendInspector");
  if (insp) insp.innerHTML = formatTrendInspectorHtml(lastRenderedTrendSeries[idx]);
  const n = lastRenderedTrendSeries.length;
  const expanded = diagState.trendMetric !== "all";
  const baseR = expanded ? (n > 35 ? 2.8 : 3.8) : (n > 35 ? 2.1 : 2.9);
  box.querySelectorAll("circle[data-trend-pt]").forEach((c) => {
    const isSel = Number(c.getAttribute("data-trend-pt")) === idx;
    c.classList.toggle("is-selected", isSel);
    c.setAttribute("r", (isSel ? baseR + 1.5 : baseR).toFixed(1));
  });
}

function renderStandardMetricRow(label, s, rightMode = "bias") {
  const accStr = s.acc !== null ? `${s.acc.toFixed(0)}%` : "—";
  const fillW = s.acc !== null ? Math.round(s.acc) : 0;
  const cls = s.acc === null ? "" : (s.acc >= 88 ? "good" : (s.acc >= 72 ? "warn" : "bad"));
  let rightStr = "—";
  let rightCls = "";
  if (rightMode === "bias") {
    rightStr = s.hits === 0
      ? "—"
      : (Math.abs(s.mean) < 5 ? "0ms" : `${s.mean > 0 ? "+" : ""}${s.mean.toFixed(0)}ms`);
    rightCls = s.hits === 0 ? "" : (s.mean <= -10 ? "rush" : (s.mean >= 10 ? "drag" : "center"));
  } else if (rightMode === "rest") {
    rightStr = s.restFailRate !== null ? `🔇${s.restFailRate.toFixed(0)}%` : "—";
  } else if (rightMode === "count") {
    rightStr = s.total > 0 ? `${s.total}N` : "—";
  }
  return `<div class="diag-row">
    <span class="diag-lbl" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
    <div class="diag-track"><div class="diag-fill ${cls}" style="width:${fillW}%"></div></div>
    <span class="diag-val">${accStr}</span>
    <span class="diag-bias ${rightCls}">${rightStr}</span>
  </div>`;
}

export function renderDiagnosticsUi() {
  const bar = document.getElementById("diagBar");
  const btn = document.getElementById("btnDiagnostics");
  if (btn) btn.classList.toggle("active", diagState.open);
  if (!bar) return;

  const st = diagState.store;
  const sumEl = document.getElementById("diagSummaryStats");
  if (sumEl) sumEl.textContent = t("diagSummary", st.runs, st.totalNotes);

  // 1. Weakness Diagnosis Banner + Weighted Drill Recipe
  const weak = detectWeakness();
  const weakCard = document.getElementById("diagWeaknessBox");
  const weakText = document.getElementById("diagWeaknessText");
  const weakTagsEl = document.getElementById("diagWeakTags");
  const drillBtn = document.getElementById("btnDiagFocusDrill");
  if (weakCard && weakText && drillBtn) {
    if (!weak) {
      weakCard.classList.remove("has-weak");
      weakText.textContent = t("diagNeedData");
      if (weakTagsEl) { weakTagsEl.innerHTML = ""; weakTagsEl.classList.add("hidden"); }
      drillBtn.classList.add("hidden");
    } else {
      weakCard.classList.add("has-weak");
      if (weak.kind === "rest") {
        weakText.textContent = t("diagWeakRest", weak.failPct.toFixed(0));
      } else if (weak.kind === "fatigue") {
        weakText.textContent = t("diagWeakFatigue", weak.label, weak.dropPct.toFixed(0), weak.acc.toFixed(0))
          || `집중력 저하 감지: ${weak.label}에서 -${weak.dropPct.toFixed(0)}%p 하락 (${weak.acc.toFixed(0)}%)`;
      } else if (weak.kind === "beat") {
        const biasTxt = Math.abs(weak.mean) < 6
          ? t("diagBiasCenter")
          : (weak.mean < 0 ? t("diagBiasRush", Math.abs(weak.mean).toFixed(0)) : t("diagBiasDrag", weak.mean.toFixed(0)));
        weakText.textContent = t("diagWeakBeat", weak.label, weak.acc.toFixed(0), biasTxt)
          || `마디 내 약점 박: ${weak.label} 정확도 ${weak.acc.toFixed(0)}% (${biasTxt})`;
      } else {
        const biasTxt = Math.abs(weak.mean) < 6
          ? t("diagBiasCenter")
          : (weak.mean < 0 ? t("diagBiasRush", Math.abs(weak.mean).toFixed(0)) : t("diagBiasDrag", weak.mean.toFixed(0)));
        weakText.textContent = t("diagWeakSub", weak.label, weak.acc.toFixed(0), biasTxt);
      }
      if (weakTagsEl && weak.drill && Array.isArray(weak.drill.tags) && weak.drill.tags.length) {
        weakTagsEl.innerHTML = weak.drill.tags.map((tg) => `<span class="diag-recipe-chip">${escapeHtml(tg)}</span>`).join("");
        weakTagsEl.classList.remove("hidden");
      } else if (weakTagsEl) {
        weakTagsEl.innerHTML = "";
        weakTagsEl.classList.add("hidden");
      }
      drillBtn.textContent = t("diagFocusDrillBtn");
      drillBtn.classList.remove("hidden");
    }
  }

  // 2. Subdivision Breakdown (1 / e / & / a / Triplet)
  const subEl = document.getElementById("diagSubGrid");
  if (subEl) {
    const labels = t("diagSubLabels") || {};
    subEl.innerHTML = SUB_KEYS.map((k) => renderStandardMetricRow(labels[k] || k, bucketStats(st.subs[k]), "bias")).join("");
  }

  // 3. Measure Beat Breakdown (Beat 1 / 2 / 3 / 4 / optional 5)
  const beatEl = document.getElementById("diagBeatGrid");
  const beatInsEl = document.getElementById("diagBeatInsight");
  if (beatEl) {
    const labels = t("diagBeatLabels") || { b1: "1박", b2: "2박", b3: "3박", b4: "4박", b5: "5박" };
    const showKeys = BEAT_KEYS.filter((k) => k !== "b5" || (st.beats.b5 && (st.beats.b5.hits + st.beats.b5.misses) > 0));
    beatEl.innerHTML = showKeys.map((k) => renderStandardMetricRow(labels[k] || k, bucketStats(st.beats[k]), "bias")).join("");
  }
  if (beatInsEl) {
    const bw = analyzeBeatInBar(st);
    if (!bw) {
      beatInsEl.textContent = t("diagBeatNeedMore") || "각 박별 데이터가 쌓이면 약한 박(1~4박)을 자동 진단합니다.";
      beatInsEl.className = "diag-insight";
    } else if (bw.notable) {
      const biasTxt = Math.abs(bw.mean) < 6
        ? t("diagBiasCenter")
        : (bw.mean < 0 ? t("diagBiasRush", Math.abs(bw.mean).toFixed(0)) : t("diagBiasDrag", bw.mean.toFixed(0)));
      beatInsEl.textContent = t("diagBeatWarn", bw.label, bw.acc.toFixed(0), biasTxt) || `${bw.label} 약세 (${bw.acc.toFixed(0)}% · ${biasTxt})`;
      beatInsEl.className = "diag-insight warn";
    } else {
      beatInsEl.textContent = t("diagBeatBalanced") || "1~4박 전 구간 타이밍 균형이 안정적입니다.";
      beatInsEl.className = "diag-insight good";
    }
  }

  // 4. 4-Bar Phrase Position Breakdown (Bar 1 Entry / Bar 2 / Bar 3 / Bar 4 Turnaround)
  const bar4El = document.getElementById("diagBar4Grid");
  const bar4InsEl = document.getElementById("diagBar4Insight");
  if (bar4El) {
    const labels = t("diagBar4Labels") || { m1: "1마디 · 진입", m2: "2마디", m3: "3마디", m4: "4마디 · 전환" };
    bar4El.innerHTML = BAR4_KEYS.map((k) => renderStandardMetricRow(labels[k] || k, bucketStats(st.bar4[k]), "bias")).join("");
  }
  if (bar4InsEl) {
    const b4 = analyzeBar4Phrase(st);
    if (!b4) {
      bar4InsEl.textContent = t("diagBar4NeedMore") || "4마디 이상 연주하면 진입(1마디)·전환(4마디) 약점을 진단합니다.";
      bar4InsEl.className = "diag-insight";
    } else if (b4.kind === "entry") {
      bar4InsEl.textContent = t("diagBar4EntryWarn", b4.drop.toFixed(0)) || `1마디 진입 불안: 카운트인 직후 -${b4.drop.toFixed(0)}%p 하락`;
      bar4InsEl.className = "diag-insight warn";
    } else if (b4.kind === "turnaround") {
      bar4InsEl.textContent = t("diagBar4TurnWarn", b4.drop.toFixed(0)) || `4마디 전환(필인) 약세: 프레이즈 마감에서 -${b4.drop.toFixed(0)}%p 하락`;
      bar4InsEl.className = "diag-insight warn";
    } else if (b4.kind === "mid") {
      bar4InsEl.textContent = t("diagBar4MidWarn", b4.label, b4.drop.toFixed(0)) || `${b4.label} 구간에서 -${b4.drop.toFixed(0)}%p 하락`;
      bar4InsEl.className = "diag-insight warn";
    } else {
      bar4InsEl.textContent = t("diagBar4Balanced") || "4마디 프레이즈 진입부터 전환까지 안정적입니다.";
      bar4InsEl.className = "diag-insight good";
    }
  }

  // 5. Song Section / Endurance Breakdown (Intro 1-8 / Verse 9-16 / Bridge 17-24 / Outro 25+)
  const secEl = document.getElementById("diagSectionGrid");
  const secInsEl = document.getElementById("diagSectionInsight");
  if (secEl) {
    const labels = t("diagSectionLabels") || {
      intro: "도입 1–8",
      verse: "벌스 9–16",
      bridge: "브리지 17–24",
      outro: "후반 25+",
    };
    secEl.innerHTML = SECTION_KEYS.map((k) => renderStandardMetricRow(labels[k] || k, bucketStats(st.sections[k]), "count")).join("");
  }
  if (secInsEl) {
    const sw = analyzeSectionEndurance(st);
    if (sw.kind === "fatigue") {
      secInsEl.textContent = t("diagSecFatigue", sw.label, sw.drop.toFixed(0)) || `집중력 저하: ${sw.label}에서 도입 대비 -${sw.drop.toFixed(0)}%p 하락`;
      secInsEl.className = "diag-insight warn";
    } else if (sw.kind === "coldStart") {
      secInsEl.textContent = t("diagSecColdStart", sw.gain.toFixed(0)) || `초반 워밍업 지연: 9마디 이후 +${sw.gain.toFixed(0)}%p 안정화`;
      secInsEl.className = "diag-insight warn";
    } else if (sw.kind === "steady") {
      secInsEl.textContent = t("diagSecSteady") || "12마디 이상 긴 악보에서도 후반 집중력이 안정적입니다.";
      secInsEl.className = "diag-insight good";
    } else {
      secInsEl.textContent = t("diagSecNeedLong") || "12마디 이상 긴 악보를 연주하면 8마디 구간별 후반 집중력 저하를 분석합니다.";
      secInsEl.className = "diag-insight";
    }
  }

  // 6. BPM Band Breakdown (Attack Acc vs Rest Mute Fail Rate)
  const bpmEl = document.getElementById("diagBpmGrid");
  if (bpmEl) {
    bpmEl.innerHTML = BPM_BANDS.map((b) => renderStandardMetricRow(b.label, bucketStats(st.bands[b.id]), "rest")).join("");
  }

  // 7. Local Performance Trend Dashboard (Accuracy · Mean Timing Bias · Timing SD)
  const trendEl = document.getElementById("diagTrendBox");
  if (trendEl) {
    trendEl.innerHTML = renderTrendDashboard(st);
  }
}

export function syncDiagnosticsLanguage() {
  const setTxt = (id, key, fallback) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key) || fallback || "";
  };
  setTxt("btnDiagText", "btnDiagnostics", "📊 연주 분석");
  setTxt("lblDiagTitle", "diagTitle", "📊 개인 연주 애널리틱스");
  setTxt("lblDiagSubHead", "diagSubHead", "세분박 위치별 정확도 · 러시/드래그");
  setTxt("lblDiagBeatHead", "diagBeatHead", "마디 내 박(1·2·3·4)별 정확도");
  setTxt("lblDiagBar4Head", "diagBar4Head", "4마디 프레이즈 구간별 집중력");
  setTxt("lblDiagSectionHead", "diagSectionHead", "긴 악보 구간별 지구력 (도입→벌스→후반)");
  setTxt("lblDiagBpmHead", "diagBpmHead", "BPM 구간별 정확도 · 쉼표 실패율");
  setTxt("lblDiagTrendHead", "diagTrendHead", "연주 성장 추이 (정확도 · 평균 편차 · SD)");
  setTxt("btnDiagReset", "diagReset", "초기화");
  renderDiagnosticsUi();
}

export function toggleDiagnosticsBar(forceOpen = null) {
  const bar = document.getElementById("diagBar");
  if (!bar) return;
  const open = forceOpen !== null ? forceOpen : bar.classList.contains("hidden");
  diagState.open = open;
  bar.classList.toggle("hidden", !open);
  cbs.onUiChange();
  if (open) {
    trackEvent("diagnostics_open");
    renderDiagnosticsUi();
  } else {
    renderDiagnosticsUi();
  }
}

export function initDiagnostics(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };
  loadStore();

  const bar = document.getElementById("diagBar");
  const btnOpen = document.getElementById("btnDiagnostics");
  if (bar && btnOpen) {
    btnOpen.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleDiagnosticsBar();
    });
  }
  const btnClose = document.getElementById("btnDiagClose");
  if (btnClose) {
    btnClose.addEventListener("click", () => toggleDiagnosticsBar(false));
  }
  const btnReset = document.getElementById("btnDiagReset");
  if (btnReset) {
    btnReset.addEventListener("click", (e) => {
      e.currentTarget.blur();
      diagState.store = makeEmptyStore();
      diagState.trendSelectedIdx = null;
      persistStore();
      renderDiagnosticsUi();
      cbs.setHitBadge(t("diagResetDone"), "warn");
    });
  }
  const trendBox = document.getElementById("diagTrendBox");
  if (trendBox) {
    trendBox.addEventListener("click", (e) => {
      const rangeBtn = e.target.closest("button[data-trend-range]");
      if (rangeBtn) {
        rangeBtn.blur();
        const nextRange = rangeBtn.getAttribute("data-trend-range");
        if (nextRange && nextRange !== diagState.trendRange) {
          diagState.trendRange = nextRange;
          diagState.trendSelectedIdx = null;
          renderDiagnosticsUi();
        }
        return;
      }
      const metricBtn = e.target.closest("button[data-trend-metric]");
      if (metricBtn) {
        metricBtn.blur();
        const nextMetric = metricBtn.getAttribute("data-trend-metric");
        if (nextMetric && nextMetric !== diagState.trendMetric) {
          diagState.trendMetric = nextMetric;
          renderDiagnosticsUi();
        }
        return;
      }
      const hit = e.target.closest("[data-trend-idx]");
      if (hit) {
        const idx = Number(hit.getAttribute("data-trend-idx"));
        if (Number.isInteger(idx)) updateTrendSelectedPointDom(idx);
      }
    });
    trendBox.addEventListener("pointerover", (e) => {
      if (e.pointerType === "touch") return;
      const hit = e.target.closest("[data-trend-idx]");
      if (!hit) return;
      const idx = Number(hit.getAttribute("data-trend-idx"));
      if (Number.isInteger(idx)) updateTrendSelectedPointDom(idx);
    });
  }
  const btnDrill = document.getElementById("btnDiagFocusDrill");
  if (btnDrill) {
    btnDrill.addEventListener("click", (e) => {
      e.currentTarget.blur();
      const weak = detectWeakness();
      if (!weak || !weak.drill) return;
      trackEvent("diagnostics_drill", { key: weak.key, target: weak.drill.focusTarget || "", bars: weak.drill.focusBars || 4 });
      cbs.onApplyWeaknessDrill(weak);
    });
  }

  syncDiagnosticsLanguage();
}
