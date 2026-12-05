// AUTO-SYNCED FROM js/ranked-tiers.js — DO NOT EDIT DIRECTLY (run: node scripts/sync-edge-shared.mjs)
// Ranked Tier, Periodic-Table Element Ranks, Divisions & Sliding Chart Pool (Pure Data & Math)
export const SLIDING_POOL_DAYS = 8;
export const SLIDING_SLOTS_PER_DAY = 2;
export const SLIDING_SLOT_OFFSET = 2; // Slots 2..3 (cleanly separated from legacy fixed-mod slots 0..1, valid against SQL [0-9])

// 5 Progressive Musical Tiers with anti-abuse minimum difficulty floors
export const RANKED_TIERS = [
  {
    id: "bronze",
    icon: "🥉",
    color: "#b45309",
    minRp: 0,
    nextRp: 1000,
    name: { ko: "브론즈", en: "Bronze", ja: "ブロンズ", es: "Bronce" },
    spec: { timeSig: "4/4", level: 3, numBars: 4, bpm: 80, tripletMode: 0, staccatoOn: false, ghostOn: false },
    modPool: { t1: 0, t2: 0, stac: 0, ghost: 0 },
    ai: { name: "BronzeBot", sdMs: 42, biasMs: 9, hitRate: 0.80, restErrProb: 0.22, sustainErrProb: 0.42, extraHitProb: 0.07 },
  },
  {
    id: "silver",
    icon: "🥈",
    color: "#475569",
    minRp: 1000,
    nextRp: 1400,
    name: { ko: "실버", en: "Silver", ja: "シルバー", es: "Plata" },
    spec: { timeSig: "4/4", level: 6, numBars: 8, bpm: 90, tripletMode: 1, staccatoOn: false, ghostOn: false },
    modPool: { t1: 0.35, t2: 0, stac: 0, ghost: 0 },
    ai: { name: "SilverGroove", sdMs: 32, biasMs: -6, hitRate: 0.87, restErrProb: 0.14, sustainErrProb: 0.30, extraHitProb: 0.045 },
  },
  {
    id: "gold",
    icon: "🥇",
    color: "#d97706",
    minRp: 1400,
    nextRp: 1800,
    name: { ko: "골드", en: "Gold", ja: "ゴールド", es: "Oro" },
    spec: { timeSig: "4/4", level: 8, numBars: 8, bpm: 100, tripletMode: 1, staccatoOn: true, ghostOn: false },
    modPool: { t1: 0.55, t2: 0, stac: 0.50, ghost: 0 },
    ai: { name: "GoldPocket", sdMs: 25, biasMs: 4, hitRate: 0.91, restErrProb: 0.09, sustainErrProb: 0.22, extraHitProb: 0.03 },
  },
  {
    id: "platinum",
    icon: "💎",
    color: "#0284c7",
    minRp: 1800,
    nextRp: 2200,
    name: { ko: "플래티넘", en: "Platinum", ja: "プラチナ", es: "Platino" },
    spec: { timeSig: "4/4", level: 10, numBars: 8, bpm: 110, tripletMode: 1, staccatoOn: true, ghostOn: true },
    modPool: { t1: 0.65, t2: 0, stac: 0.60, ghost: 0.45 },
    ai: { name: "PlatSync", sdMs: 20, biasMs: -3, hitRate: 0.94, restErrProb: 0.05, sustainErrProb: 0.15, extraHitProb: 0.02 },
  },
  {
    id: "master",
    icon: "👑",
    color: "#7c3aed",
    minRp: 2200,
    nextRp: null,
    name: { ko: "포켓 마스터", en: "Pocket Master", ja: "ポケットマスター", es: "Pocket Master" },
    spec: { timeSig: "4/4", level: 12, numBars: 8, bpm: 120, tripletMode: 2, staccatoOn: true, ghostOn: true },
    modPool: { t1: 0.45, t2: 0.40, stac: 0.80, ghost: 0.75 },
    ai: { name: "PocketMaster", sdMs: 15, biasMs: 0, hitRate: 0.965, restErrProb: 0.03, sustainErrProb: 0.09, extraHitProb: 0.01 },
  },
];

export const TIER_MAP = new Map(RANKED_TIERS.map((tr) => [tr.id, tr]));

// 11 Periodic-Table Element Ranks (200 RP each = 4 divisions × 50 RP) + Apex Pocket Master (2,200+ RP)
// Progressive modifier pool (modPool): T1/T2, Staccato (S), Ghost (G) unlock smoothly across ranks
// and roll deterministically per chartKey so every tier's 16-chart pool has organic musical variety!
export const ELEMENT_RANKS = [
  {
    id: "cu", sym: "Cu", icon: "🟠", color: "#b45309", minRp: 0, poolTierId: "bronze",
    name: { ko: "구리", en: "Copper", ja: "銅", es: "Cobre" },
    spec: { timeSig: "4/4", level: 1, numBars: 4, bpm: 70, tripletMode: 0, staccatoOn: false, ghostOn: false },
    modPool: { t1: 0, t2: 0, stac: 0, ghost: 0 },
    ai: { name: "CopperBot", sdMs: 48, biasMs: 12, hitRate: 0.74, restErrProb: 0.26, sustainErrProb: 0.48, extraHitProb: 0.08 },
  },
  {
    id: "fe", sym: "Fe", icon: "⚙️", color: "#64748b", minRp: 200, poolTierId: "bronze",
    name: { ko: "철", en: "Iron", ja: "鉄", es: "Hierro" },
    spec: { timeSig: "4/4", level: 2, numBars: 4, bpm: 75, tripletMode: 0, staccatoOn: false, ghostOn: false },
    modPool: { t1: 0, t2: 0, stac: 0, ghost: 0 },
    ai: { name: "IronPulse", sdMs: 43, biasMs: 9, hitRate: 0.805, restErrProb: 0.20, sustainErrProb: 0.42, extraHitProb: 0.065 },
  },
  {
    id: "ni", sym: "Ni", icon: "🎸", color: "#0d9488", minRp: 400, poolTierId: "bronze",
    name: { ko: "니켈", en: "Nickel", ja: "ニッケル", es: "Níquel" },
    spec: { timeSig: "4/4", level: 3, numBars: 4, bpm: 80, tripletMode: 0, staccatoOn: false, ghostOn: false },
    modPool: { t1: 0, t2: 0, stac: 0, ghost: 0 },
    ai: { name: "NickelGroove", sdMs: 41, biasMs: -8, hitRate: 0.81, restErrProb: 0.19, sustainErrProb: 0.39, extraHitProb: 0.06 },
  },
  {
    id: "co", sym: "Co", icon: "🔵", color: "#2563eb", minRp: 600, poolTierId: "bronze",
    name: { ko: "코발트", en: "Cobalt", ja: "コバルト", es: "Cobalto" },
    spec: { timeSig: "4/4", level: 4, numBars: 4, bpm: 85, tripletMode: 0, staccatoOn: false, ghostOn: false },
    modPool: { t1: 0, t2: 0, stac: 0, ghost: 0 },
    ai: { name: "CobaltBeat", sdMs: 38, biasMs: 7, hitRate: 0.84, restErrProb: 0.16, sustainErrProb: 0.35, extraHitProb: 0.055 },
  },
  {
    id: "ti", sym: "Ti", icon: "🛡️", color: "#475569", minRp: 800, poolTierId: "bronze",
    name: { ko: "티타늄", en: "Titanium", ja: "チタン", es: "Titanio" },
    spec: { timeSig: "4/4", level: 5, numBars: 8, bpm: 90, tripletMode: 0, staccatoOn: false, ghostOn: false },
    modPool: { t1: 0, t2: 0, stac: 0, ghost: 0 },
    ai: { name: "TitanLock", sdMs: 35, biasMs: -6, hitRate: 0.86, restErrProb: 0.14, sustainErrProb: 0.31, extraHitProb: 0.05 },
  },
  {
    id: "ag", sym: "Ag", icon: "🥈", color: "#64748b", minRp: 1000, poolTierId: "silver",
    name: { ko: "은", en: "Silver", ja: "銀", es: "Plata" },
    spec: { timeSig: "4/4", level: 6, numBars: 8, bpm: 95, tripletMode: 1, staccatoOn: false, ghostOn: false },
    modPool: { t1: 0.35, t2: 0, stac: 0, ghost: 0 },
    ai: { name: "SilverSwing", sdMs: 31, biasMs: 5, hitRate: 0.885, restErrProb: 0.12, sustainErrProb: 0.27, extraHitProb: 0.045 },
  },
  {
    id: "pd", sym: "Pd", icon: "✨", color: "#0891b2", minRp: 1200, poolTierId: "silver",
    name: { ko: "팔라듐", en: "Palladium", ja: "パラジウム", es: "Paladio" },
    spec: { timeSig: "4/4", level: 7, numBars: 8, bpm: 100, tripletMode: 1, staccatoOn: true, ghostOn: false },
    modPool: { t1: 0.45, t2: 0, stac: 0.35, ghost: 0 },
    ai: { name: "PalladiumQ", sdMs: 28, biasMs: -4, hitRate: 0.90, restErrProb: 0.10, sustainErrProb: 0.24, extraHitProb: 0.04 },
  },
  {
    id: "au", sym: "Au", icon: "🥇", color: "#d97706", minRp: 1400, poolTierId: "gold",
    name: { ko: "금", en: "Gold", ja: "金", es: "Oro" },
    spec: { timeSig: "4/4", level: 8, numBars: 8, bpm: 105, tripletMode: 1, staccatoOn: true, ghostOn: false },
    modPool: { t1: 0.55, t2: 0, stac: 0.50, ghost: 0 },
    ai: { name: "GoldPocket", sdMs: 25, biasMs: 4, hitRate: 0.915, restErrProb: 0.08, sustainErrProb: 0.20, extraHitProb: 0.032 },
  },
  {
    id: "pt", sym: "Pt", icon: "💎", color: "#0284c7", minRp: 1600, poolTierId: "gold",
    name: { ko: "백금", en: "Platinum", ja: "白金", es: "Platino" },
    spec: { timeSig: "4/4", level: 9, numBars: 8, bpm: 110, tripletMode: 1, staccatoOn: true, ghostOn: true },
    modPool: { t1: 0.55, t2: 0, stac: 0.50, ghost: 0.30 },
    ai: { name: "PlatSync", sdMs: 22, biasMs: -3, hitRate: 0.93, restErrProb: 0.06, sustainErrProb: 0.17, extraHitProb: 0.025 },
  },
  {
    id: "ir", sym: "Ir", icon: "🔮", color: "#7c3aed", minRp: 1800, poolTierId: "platinum",
    name: { ko: "이리듐", en: "Iridium", ja: "イリジウム", es: "Iridio" },
    spec: { timeSig: "4/4", level: 10, numBars: 8, bpm: 115, tripletMode: 1, staccatoOn: true, ghostOn: true },
    modPool: { t1: 0.65, t2: 0, stac: 0.60, ghost: 0.45 },
    ai: { name: "IridiumGrid", sdMs: 19, biasMs: 2, hitRate: 0.945, restErrProb: 0.05, sustainErrProb: 0.14, extraHitProb: 0.018 },
  },
  {
    id: "os", sym: "Os", icon: "⚡", color: "#4338ca", minRp: 2000, poolTierId: "platinum",
    name: { ko: "오스뮴", en: "Osmium", ja: "オスミウム", es: "Osmio" },
    spec: { timeSig: "4/4", level: 11, numBars: 8, bpm: 120, tripletMode: 2, staccatoOn: true, ghostOn: true },
    modPool: { t1: 0.55, t2: 0.25, stac: 0.70, ghost: 0.60 },
    ai: { name: "OsmiumCore", sdMs: 17, biasMs: -2, hitRate: 0.958, restErrProb: 0.04, sustainErrProb: 0.11, extraHitProb: 0.014 },
  },
  {
    id: "master", sym: "PM", icon: "👑", color: "#9333ea", minRp: 2200, poolTierId: "master", apex: true,
    name: { ko: "포켓 마스터", en: "Pocket Master", ja: "ポケットマスター", es: "Pocket Master" },
    spec: { timeSig: "4/4", level: 12, numBars: 8, bpm: 125, tripletMode: 2, staccatoOn: true, ghostOn: true },
    modPool: { t1: 0.45, t2: 0.40, stac: 0.80, ghost: 0.75 },
    ai: { name: "PocketMaster", sdMs: 14, biasMs: 0, hitRate: 0.97, restErrProb: 0.03, sustainErrProb: 0.08, extraHitProb: 0.01 },
  },
];

export const ELEM_MAP = new Map(ELEMENT_RANKS.map((el) => [el.id, el]));

// 45 total steps: 11 elements × 4 divisions (50 RP each) + single apex Pocket Master (2200+)
export const RANKED_DIVISIONS = [];
for (const el of ELEMENT_RANKS) {
  if (el.apex) {
    RANKED_DIVISIONS.push({
      elemId: el.id, sym: el.sym, icon: el.icon, color: el.color, name: el.name,
      tierId: el.poolTierId, div: null, minRp: el.minRp, nextRp: null,
    });
    continue;
  }
  for (let d = 1; d <= 4; d++) {
    const start = el.minRp + (d - 1) * 50;
    RANKED_DIVISIONS.push({
      elemId: el.id, sym: el.sym, icon: el.icon, color: el.color, name: el.name,
      tierId: el.poolTierId, div: d, minRp: start, nextRp: start + 50,
    });
  }
}

export function strHash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(a) {
  return function () {
    let x = (a += 0x6D2B79F5);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussianRand(rand) {
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function resolveLang(lang) {
  return lang || (typeof document !== "undefined" && document.getElementById("langSelect") ? document.getElementById("langSelect").value : "ko");
}

export function getTierForRpValue(rpVal) {
  const val = Math.max(0, Number(rpVal) || 0);
  let found = RANKED_TIERS[0];
  for (const tr of RANKED_TIERS) {
    if (val >= tr.minRp) found = tr;
  }
  return found;
}

export function getDivisionForRpValue(rpVal) {
  const val = Math.max(0, Number(rpVal) || 0);
  let idx = 0;
  for (let i = 0; i < RANKED_DIVISIONS.length; i++) {
    if (val >= RANKED_DIVISIONS[i].minRp) idx = i;
  }
  const d = RANKED_DIVISIONS[idx];
  const tier = TIER_MAP.get(d.tierId) || RANKED_TIERS[0];
  const nextDiv = idx + 1 < RANKED_DIVISIONS.length ? RANKED_DIVISIONS[idx + 1] : null;
  return { ...d, idx, tier, nextDiv };
}

export function getTierName(tierOrId, lang = null) {
  const tr = typeof tierOrId === "string" ? (TIER_MAP.get(tierOrId) || RANKED_TIERS[0]) : (tierOrId || RANKED_TIERS[0]);
  const l = resolveLang(lang);
  return tr.name[l] || tr.name.en || tr.name.ko;
}

export function getElementName(divObj, lang = null) {
  const l = resolveLang(lang);
  return (divObj && divObj.name && (divObj.name[l] || divObj.name.en || divObj.name.ko)) || "";
}

function formatDateOffset(daysAgo = 0) {
  const d = new Date(Date.now() - daysAgo * 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Meter roll cumulative thresholds by rank group (replaces nested if/else chains)
const METER_PROBS = {
  flat44:   [[1.00, "4/4"]],
  early:    [[0.78, "4/4"], [1.00, "3/4"]],
  mid:      [[0.70, "4/4"], [0.85, "3/4"], [1.00, "6/8"]],
  high:     [[0.62, "4/4"], [0.76, "3/4"], [0.90, "6/8"], [1.00, "5/4"]],
  apex:     [[0.56, "4/4"], [0.72, "6/8"], [0.86, "5/4"], [1.00, "3/4"]],
};

const RANK_METER_BUCKET = {
  cu: "flat44", fe: "flat44",
  ni: "early", co: "early", bronze: "early",
  ti: "mid", ag: "mid", pd: "mid", au: "mid", silver: "mid", gold: "mid",
  pt: "high", ir: "high", os: "high", platinum: "high",
};

function pickRankedMeter(rankId, roll) {
  const table = METER_PROBS[RANK_METER_BUCKET[rankId] || "apex"];
  for (const [cutoff, sig] of table) {
    if (roll < cutoff) return sig;
  }
  return table[table.length - 1][1];
}

export function formatElementModPoolTag(elemOrTier) {
  const mp = elemOrTier && elemOrTier.modPool;
  if (!mp) return "";
  const parts = [];
  if (mp.t2 > 0) parts.push("T2");
  else if (mp.t1 > 0) parts.push("T1");
  if (mp.stac > 0) parts.push("S");
  if (mp.ghost > 0) parts.push("G");
  return parts.length ? `~${parts.join("·")}` : "";
}

export function pickRankedMods(modPool, timeSig, triRoll, stacRoll, ghostRoll) {
  const mp = modPool || { t1: 0, t2: 0, stac: 0, ghost: 0 };
  let tripletMode = 0;
  if (timeSig !== "6/8") {
    if (mp.t2 > 0 && triRoll < mp.t2) tripletMode = 2;
    else if (mp.t1 > 0 && triRoll < (mp.t2 + mp.t1)) tripletMode = 1;
  }
  const staccatoOn = mp.stac > 0 && stacRoll < mp.stac;
  const ghostOn = mp.ghost > 0 && ghostRoll < mp.ghost;
  return { tripletMode, staccatoOn, ghostOn };
}

export function buildRankedChartSpecForKey(elemOrTierId, chartKey) {
  const elem = ELEM_MAP.get(elemOrTierId) || null;
  const fallbackTier = TIER_MAP.get(elemOrTierId) || RANKED_TIERS[0];
  const entry = elem || fallbackTier;
  const base = entry.spec;
  const rankId = entry.id;
  const h = strHash32(chartKey);
  const seed = (h % 0xEFFFFFFF) + 1;
  const r = mulberry32(h ^ 0x9E3779B9);
  const bpmJitter = [-5, 0, +5][Math.floor(r() * 3)];
  const bpm = Math.max(60, Math.min(160, base.bpm + bpmJitter));
  const timeSig = pickRankedMeter(rankId, r());
  const { tripletMode, staccatoOn, ghostOn } = pickRankedMods(entry.modPool, timeSig, r(), r(), r());
  return {
    chartKey,
    elemId: elem ? elem.id : null,
    seed,
    spec: { ...base, timeSig, bpm, tripletMode, staccatoOn, ghostOn },
  };
}

// 16-chart sliding daily pool per (league, element): 8 rolling days × 2 slots (slots 2..3)
export function buildSlidingRankedPool(elemOrTierId, leagueId = "tap") {
  const lg = leagueId === "inst" ? "inst" : "tap";
  const pool = [];
  for (let ago = 0; ago < SLIDING_POOL_DAYS; ago++) {
    const dateStr = formatDateOffset(ago);
    for (let s = 0; s < SLIDING_SLOTS_PER_DAY; s++) {
      const slot = SLIDING_SLOT_OFFSET + s;
      const chartKey = `ranked:${lg}:${elemOrTierId}:${dateStr}:${slot}`;
      pool.push(buildRankedChartSpecForKey(elemOrTierId, chartKey));
    }
  }
  return pool;
}

/**
 * Tiered Elo RP delta calculator (shared verbatim by Browser client, Node tests & Deno Edge Function):
 * - Entry / Growth tiers (< 1,000 RP, Cu..Ti): gentle asymmetric climb (+22 / -12, streak up to +6, draw +4)
 * - Competitive tiers (>= 1,000 RP, Ag..Pocket Master): classic symmetric Elo (K=36 -> even ±18, draw 0, no streak inflation)
 */
export function computeRankedRpDelta(curRp, outcome, oppRating, prevStreak = 0) {
  const rp = Math.max(0, Math.min(5000, Math.round(Number(curRp ?? 500))));
  const out = String(outcome || "LOSE").toUpperCase();
  const opp = Math.max(0, Math.min(5000, Math.round(Number(oppRating ?? rp))));
  const nextStreak = out === "WIN" ? (Math.max(0, Math.floor(Number(prevStreak) || 0)) + 1) : (out === "DRAW" ? Math.max(0, Math.floor(Number(prevStreak) || 0)) : 0);

  let delta = 0;
  if (rp < 1000) {
    const clampedOpp = Math.max(0, Math.min(rp + 250, opp));
    const eloFactor = Math.max(-6, Math.min(8, Math.round((clampedOpp - rp) / 50)));
    if (out === "WIN") {
      const streakBonus = Math.min(6, (nextStreak - 1) * 2);
      delta = Math.max(14, Math.min(34, 22 + eloFactor + streakBonus));
    } else if (out === "DRAW") {
      delta = 4;
    } else {
      delta = -Math.max(7, Math.min(16, 12 - Math.round(eloFactor / 2)));
    }
  } else {
    const clampedOpp = Math.max(Math.max(0, rp - 300), Math.min(rp + 300, opp));
    const expected = 1 / (1 + Math.pow(10, (clampedOpp - rp) / 400));
    const actual = out === "WIN" ? 1 : (out === "DRAW" ? 0.5 : 0);
    const rawDelta = Math.round(36 * (actual - expected));
    if (out === "WIN") {
      delta = Math.max(10, Math.min(26, rawDelta));
    } else if (out === "DRAW") {
      delta = Math.max(-4, Math.min(4, rawDelta));
    } else {
      delta = -Math.max(10, Math.min(26, -rawDelta));
    }
  }

  const newRp = Math.max(0, Math.min(5000, rp + delta));
  return { delta, newRp, nextStreak };
}
