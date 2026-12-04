// Personal Performance Analytics & Local Weakness Diagnostics (PRO·BETA)
// 100% local (localStorage) note-level telemetry:
//   - Subdivision breakdown (Beat 1 / 16th-e / 8th-& / 16th-a / Triplet): rush/drag bias & accuracy
//   - Measure-beat breakdown (Beat 1 / 2 / 3 / 4 / 5): bar-internal weak beat & rush/drag bias
//   - 4-bar phrase breakdown (Bar 1 Entry / Bar 2 / Bar 3 / Bar 4 Turnaround): phrase entry & fill focus
//   - Song-section stamina breakdown (Intro 1-8 / Verse 9-16 / Bridge 17-24 / Outro 25+): long-chart endurance
//   - BPM band breakdown (40-79 / 80-119 / 120-149 / 150-180): attack accuracy vs rest-mute error rate
//   - Recent 20-run Accuracy & Timing SD sparkline SVG
//   - Composite weakness detection + real weighted weakness-focused drill generator
import { t } from "./i18n.js";
import { app } from "./state.js";
import { getTimingThresholds } from "./scoring.js";
import { trackEvent } from "./analytics.js";

const DIAG_STORAGE_KEY = "rhythm_diag_v1";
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
    trend: [], // last 20 runs: { acc, sd, mean, bpm, lv }
  };
}

export const diagState = {
  open: false,
  store: makeEmptyStore(),
};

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
      base.trend = parsed.trend.slice(-20);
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
    acc: Math.round(Math.max(0, Math.min(100, Number(acc) || 0))),
    sd: Number(Math.max(0, Math.min(150, Number(sd) || 0)).toFixed(1)),
    mean: Number((Number(mean) || 0).toFixed(1)),
    bpm: Math.round(Number(bpm) || 60),
    lv: Number(level) || 1,
  });
  if (st.trend.length > 20) st.trend.shift();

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

function renderTrendSparklineSvg(trend) {
  if (!trend || trend.length < 2) {
    return `<div class="diag-empty-sub">${escapeHtml(t("diagTrendNeedMore"))}</div>`;
  }
  const W = 360, H = 74, padX = 10, padY = 10;
  const n = trend.length;
  const xAt = (i) => padX + (i / (n - 1)) * (W - padX * 2);
  const yAcc = (v) => padY + (1 - Math.max(0, Math.min(100, v)) / 100) * (H - padY * 2);
  const ySd = (v) => padY + (1 - Math.max(0, Math.min(100, 100 - v)) / 100) * (H - padY * 2);

  const accPts = trend.map((pt, i) => `${xAt(i).toFixed(1)},${yAcc(pt.acc).toFixed(1)}`).join(" ");
  const sdPts = trend.map((pt, i) => `${xAt(i).toFixed(1)},${ySd(pt.sd).toFixed(1)}`).join(" ");
  const latest = trend[n - 1];
  const first = trend[0];
  const accDelta = latest.acc - first.acc;
  const sdDelta = latest.sd - first.sd;

  return `<svg class="diag-spark-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <line x1="${padX}" y1="${padY}" x2="${W - padX}" y2="${padY}" stroke="#f1f5f9" stroke-width="1" />
    <line x1="${padX}" y1="${H / 2}" x2="${W - padX}" y2="${H / 2}" stroke="#f1f5f9" stroke-width="1" stroke-dasharray="3 3" />
    <line x1="${padX}" y1="${H - padY}" x2="${W - padX}" y2="${H - padY}" stroke="#e2e8f0" stroke-width="1" />
    <polyline fill="none" stroke="#16a34a" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${accPts}" />
    <polyline fill="none" stroke="#6366f1" stroke-width="1.8" stroke-dasharray="4 3" stroke-linecap="round" stroke-linejoin="round" points="${sdPts}" />
    <circle cx="${xAt(n - 1).toFixed(1)}" cy="${yAcc(latest.acc).toFixed(1)}" r="3.4" fill="#16a34a" />
    <circle cx="${xAt(n - 1).toFixed(1)}" cy="${ySd(latest.sd).toFixed(1)}" r="3" fill="#6366f1" />
  </svg>
  <div class="diag-spark-legend">
    <span><i class="diag-dot acc"></i> ${escapeHtml(t("diagAccLbl"))} ${latest.acc}% (${accDelta >= 0 ? "+" : ""}${accDelta}%)</span>
    <span><i class="diag-dot sd"></i> SD ±${latest.sd.toFixed(0)}ms (${sdDelta >= 0 ? "+" : ""}${sdDelta.toFixed(0)}ms)</span>
  </div>`;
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

  // 7. Recent 20-run Trend Sparkline
  const trendEl = document.getElementById("diagTrendBox");
  if (trendEl) {
    trendEl.innerHTML = renderTrendSparklineSvg(st.trend);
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
  setTxt("lblDiagTrendHead", "diagTrendHead", "최근 20회 정확도 · 타이밍 SD 추이");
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
      persistStore();
      renderDiagnosticsUi();
      cbs.setHitBadge(t("diagResetDone"), "warn");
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
