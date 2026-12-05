// Ghost Replay Codec, Timeline Simulator, AI Ghost Generator & Supabase Ghost RPCs
import { app, hitWindowSec } from "./state.js";
import { computeChartMaxInfo, computeDetailedScore, computeAttackPrecision, computeSustainQuality } from "./scoring.js";
import {
  isSupabaseConfigured, getSupabaseClient, ensureSupabaseAuth, getSignedInAccount,
} from "./supabase-client.js?v=20261129zf";
import {
  RANKED_TIERS, TIER_MAP, ELEM_MAP, strHash32, mulberry32, gaussianRand,
} from "./ranked-tiers.js";

// ---------------------------------------------------------------------------
// Compact Base64URL Per-Note Timing Replay Codec (1 byte per note + 2 header)
// ---------------------------------------------------------------------------
export function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlToBytes(b64) {
  try {
    const clean = String(b64 || "").trim().replace(/-/g, "+").replace(/_/g, "/");
    if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
    const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
    const bin = atob(clean + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch (_) {
    return null;
  }
}

export function encodeGhostReplayBytes(targets, restErrs = 0, extraHits = 0) {
  const tgts = Array.isArray(targets) ? targets : [];
  const bytes = new Uint8Array(2 + tgts.length);
  bytes[0] = Math.max(0, Math.min(250, Math.round(restErrs || 0)));
  bytes[1] = Math.max(0, Math.min(250, Math.round(extraHits || 0)));
  for (let i = 0; i < tgts.length; i++) {
    const tg = tgts[i];
    if (!tg || !tg.hit || tg.errMs === null || !Number.isFinite(tg.errMs)) {
      bytes[2 + i] = 255;
    } else {
      bytes[2 + i] = Math.max(-125, Math.min(125, Math.round(tg.errMs))) + 125;
    }
  }
  return bytesToBase64Url(bytes);
}

export function decodeGhostReplayBytes(b64) {
  const bytes = base64UrlToBytes(b64);
  if (!bytes || bytes.length < 3) return null;
  const noteErrs = [];
  for (let i = 2; i < bytes.length; i++) {
    noteErrs.push(bytes[i] === 255 ? null : (bytes[i] - 125));
  }
  return { restErrs: bytes[0], extraHits: bytes[1], noteErrs };
}

export function buildGhostTimeline(phrase, noteErrs, restErrs = 0, extraHits = 0, overrideFinalScore = null, sustainSim = null) {
  const tgts = (phrase && phrase.targets) || [];
  const maxInfo = computeChartMaxInfo(phrase);
  const total = tgts.length;
  const cumScores = [];
  let hits = 0;
  const hitErrs = [];
  let runningPts = 0;

  const simTargets = tgts.map((tg, i) => {
    const e = i < noteErrs.length ? noteErrs[i] : null;
    const isHit = e !== null && Number.isFinite(e);
    const sus = (sustainSim && i < sustainSim.length) ? sustainSim[i] : null;
    const simTg = {
      ...tg,
      hit: isHit,
      errMs: isHit ? e : null,
      missed: !isHit,
      sustainStatus: (isHit && sus) ? sus.status : null,
      sustainRatio: (isHit && sus) ? sus.ratio : null,
    };
    if (isHit) {
      hits += 1;
      hitErrs.push(e);
      const w = (maxInfo.weights && maxInfo.weights[i]) ? maxInfo.weights[i] : 1;
      runningPts += w * maxInfo.attackUnitScale * computeAttackPrecision(Math.abs(e), app.bpm);
      if (maxInfo.hasSustainMode && maxInfo.sustainEligible && maxInfo.sustainEligible[i]) {
        runningPts += maxInfo.sustainPtsPerNote * computeSustainQuality(simTg);
      }
    }
    cumScores.push(Math.round(runningPts));
    return simTg;
  });

  let sd = 0;
  if (hitErrs.length > 1) {
    const mean = hitErrs.reduce((a, b) => a + b, 0) / hitErrs.length;
    sd = Math.sqrt(hitErrs.reduce((s, v) => s + (v - mean) ** 2, 0) / hitErrs.length);
  }
  const acc = total > 0 ? (hits / total) * 100 : 0;
  // Pass null for keyExtraHits/audioExtraHits so scoring.js applies extraHits penalty properly for active inputMode
  const simFinal = computeDetailedScore({ ...phrase, targets: simTargets }, hits, total, sd, extraHits, restErrs, null, null);
  const finalScore = Number.isFinite(overrideFinalScore) && overrideFinalScore >= 0
    ? Math.min(maxInfo.maxScore, Math.round(overrideFinalScore))
    : simFinal.score;
  const lastRaw = cumScores.length ? cumScores[cumScores.length - 1] : 0;
  const scale = lastRaw > 0 ? (finalScore / lastRaw) : 1;
  const scaledCum = cumScores.map((v, idx) => (
    idx === cumScores.length - 1 ? finalScore : Math.min(finalScore, Math.round(v * scale))
  ));

  return { hits, total, acc, sd, finalScore, maxScore: maxInfo.maxScore, cumScores: scaledCum };
}

export function buildAiGhostForPhrase(phrase, elemOrTierId = "ni", seedSalt = 0) {
  const elem = ELEM_MAP.get(elemOrTierId) || null;
  const tier = elem ? (TIER_MAP.get(elem.poolTierId) || RANKED_TIERS[0]) : (TIER_MAP.get(elemOrTierId) || RANKED_TIERS[0]);
  const aiCfg = elem ? elem.ai : tier.ai;
  const baseRp = elem ? elem.minRp + 100 : tier.minRp + 150;
  const tgts = (phrase && phrase.targets) || [];
  const rand = mulberry32(strHash32(`AI:${elem ? elem.id : tier.id}:${phrase?.seed || 1}:${seedSalt}`));
  const winMs = Math.round(hitWindowSec() * 1000);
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
      // Out-of-window roll counts as a genuine miss, just like a human player
      noteErrs.push(null);
      sustainSim.push(null);
      continue;
    }
    noteErrs.push(Math.max(-125, Math.min(125, rawErr)));

    // Realistic sustain / articulation simulation (eliminates the free 100% sustain bug!)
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
  const tl = buildGhostTimeline(phrase, noteErrs, restErrs, extraHits, null, sustainSim);
  return {
    source: "AI",
    nickname: aiCfg.name,
    tierId: tier.id,
    rating: baseRp,
    score: tl.finalScore,
    maxScore: tl.maxScore,
    acc: tl.acc,
    sd: tl.sd,
    noteErrs,
    restErrs,
    extraHits,
    cumScores: tl.cumScores,
    poolSize: 0,
  };
}

export function parseFriendGhostParam(rawToken) {
  try {
    const s = String(rawToken || "").trim();
    if (!s.startsWith("G1_")) return null;
    const bytes = base64UrlToBytes(s.slice(3));
    if (!bytes) return null;
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (!obj || obj.v !== 1 || typeof obj.b !== "string") return null;
    const decoded = decodeGhostReplayBytes(obj.b);
    if (!decoded || !decoded.noteErrs.length) return null;
    const nick = String(obj.n || "Challenger").trim().replace(/\s+/g, " ").slice(0, 14) || "Challenger";
    return {
      source: "FRIEND",
      nickname: nick,
      tierId: TIER_MAP.has(obj.t) ? obj.t : "bronze",
      rating: Math.max(0, Math.min(5000, Math.round(Number(obj.r) || 500))),
      score: Math.max(0, Math.round(Number(obj.s) || 0)),
      acc: Math.max(0, Math.min(100, Number(obj.a) || 0)),
      sd: Math.max(0, Math.min(500, Number(obj.d) || 0)),
      noteErrs: decoded.noteErrs,
      restErrs: decoded.restErrs,
      extraHits: decoded.extraHits,
      poolSize: 1,
    };
  } catch (_) {
    return null;
  }
}

async function querySupabaseGhostRpc(rpcName, params, requireChartKey = false) {
  if (!isSupabaseConfigured()) return null;
  try {
    const queryPromise = (async () => {
      const sb = await getSupabaseClient();
      if (!sb) return null;
      const { data, error } = await sb.rpc(rpcName, params);
      return (!error && Array.isArray(data) && data.length) ? data[0] : null;
    })();
    const timeoutPromise = new Promise((resolve) => window.setTimeout(() => resolve(null), 3000));
    const row = await Promise.race([queryPromise, timeoutPromise]);
    if (!row || (requireChartKey && !row.chart_key)) return null;
    const decoded = decodeGhostReplayBytes(row.replay_b64);
    if (!decoded || !decoded.noteErrs.length) return null;
    return {
      ...(requireChartKey ? { chartKey: String(row.chart_key) } : {}),
      source: "REAL",
      nickname: String(row.nickname || "Rival").slice(0, 16),
      tierId: TIER_MAP.has(row.tier_id) ? row.tier_id : "bronze",
      rating: Math.max(0, Math.round(Number(row.rating) || 500)),
      score: Math.max(0, Math.round(Number(row.score) || 0)),
      acc: Number(row.acc) || 0,
      sd: Number(row.sd_ms) || 0,
      noteErrs: decoded.noteErrs,
      restErrs: decoded.restErrs,
      extraHits: decoded.extraHits,
      replayB64: String(row.replay_b64 || ""),
      poolSize: Math.max(1, Number(row.pool_size) || 1),
    };
  } catch (_) {
    return null;
  }
}

export function fetchSupabaseGhostOpponent(chartKey, targetScore = 0, leagueId = "all") {
  if (!chartKey) return Promise.resolve(null);
  return querySupabaseGhostRpc("get_ghost_opponent", {
    p_chart_key: chartKey,
    p_target_score: Math.max(0, Math.round(targetScore || 0)),
    p_league: leagueId || "all",
  }, false);
}

export function fetchSupabaseGhostFromPool(chartKeys, targetScore = 0, leagueId = "all") {
  if (!Array.isArray(chartKeys) || !chartKeys.length) return Promise.resolve(null);
  return querySupabaseGhostRpc("get_ghost_from_pool", {
    p_chart_keys: chartKeys.slice(0, 48),
    p_target_score: Math.max(0, Math.round(targetScore || 0)),
    p_league: leagueId || "all",
  }, true);
}

export async function submitGhostReplayOnline({
  chartKey, score, maxScore, acc, sd, bpm, level, inputMode, targets, restErrs, extraHits,
  tierId, rating, nickname, isOfficial,
}) {
  if (!chartKey || !isSupabaseConfigured() || !targets || !targets.length) return;
  if (chartKey.startsWith("ranked:") && !isOfficial) return;
  try {
    const user = chartKey.startsWith("ranked:") ? await getSignedInAccount() : await ensureSupabaseAuth();
    if (!user) return;
    const sb = await getSupabaseClient();
    if (!sb) return;
    await sb.rpc("submit_ghost_replay", {
      p_chart_key: chartKey,
      p_nickname: nickname,
      p_tier_id: tierId,
      p_rating: rating,
      p_score: Math.round(score || 0),
      p_max_score: Math.round(maxScore || 0),
      p_acc: Number((acc || 0).toFixed(1)),
      p_sd_ms: Number((sd || 0).toFixed(1)),
      p_bpm: Math.round(bpm || 80),
      p_level: Math.round(level || 1),
      p_input_mode: String(inputMode || "KEY").toUpperCase(),
      p_replay_b64: encodeGhostReplayBytes(targets, restErrs, extraHits),
      p_note_count: targets.length,
    });
  } catch (_) {}
}
