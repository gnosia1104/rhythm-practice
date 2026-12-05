// Post-Run Finalization (Standard, Daily, Ranked, Room & Endless Game-Over)
import { t } from "./i18n.js";
import { getDailyStreak, getTodayDateStr, saveDailyBest, generatePhrase } from "./rhythm.js";
import { app, audioIn, getTimeSig, tripletsAllowed, isGapBar, currentFullSeedCode, isCurrentSeedPractice, advanceIntroCursorOnValidTake } from "./state.js";
import { GRADING_ENGINE_VERSION, formatPlayMods, getTimingThresholds, computeDetailedScore, computeScoreRank, evaluateRestCompletion } from "./scoring.js";
import { getAudioCtx, stopScheduledAudio } from "./audio-out.js";
import { closeSustainTarget } from "./audio-in.js?v=20261205i";
import { midiIn } from "./midi-in.js";
import { buildShareUrl } from "./share-card.js?v=20261206c";
import { maybeOpenContextTour } from "./tour.js?v=20261202ab";
import { trackPracticeComplete } from "./analytics.js";
import { isRoomActive, isRoomPlaying, notifyRoomFinish, notifyRoomEndlessOut } from "./room.js?v=20261205b";
import { evaluateStandardRunAchievements, evaluateEndlessAchievements, getEquippedTitleAndBadges } from "./achievements.js?v=20261206a";
import { scheduleCloudSavePush } from "./cloud-sync.js?v=20261206a";
import {
  rankedState, handleRankedAndGhostFinish, getRankedSummaryForCard, getActiveLeagueId,
  isOfficialRankedSignedIn, getTierForRp, getLeagueProfile, getRankedDisplayNickname,
} from "./ranked.js?v=20261205k";
import { submitGhostReplayOnline } from "./ranked-ghost.js?v=20261205i";
import { renderSdLivesHud, playSuddenDeathFailSfx } from "./sudden-death.js?v=20261205f";
import { recordLeaderboardRun, getEffectiveLeaderboardNickname } from "./leaderboard.js?v=20261205i";
import { submitServerGradingSession } from "./server-grading.js?v=20261205i";
import { resetJuiceCombo, animateScoreRollup, celebrateRankReveal } from "./juice.js?v=20261202u";
import { recordDiagnosticsRun, getDiagnosticsGrowthSnapshot } from "./diagnostics.js?v=20261205c";
import { clearFadeOutClasses } from "./drills.js?v=20261205f";
import { setPitchMsg } from "./pitch-ui.js?v=20261204d";
import { drawDistribution, renderLog, showResultCard, setResultCurriculumBadge, setResultPracticeNotice, setResultIntroCursorNotice } from "./results-ui.js?v=20261205h";
import { recordCurriculumRun } from "./home-ui.js?v=20261204g";
import { closeMidiSustain, closeKeySustain, closeKeyStaccato } from "./play-grading.js";
import { maybeHintBluetoothLagAfterRun, releaseAllTouchPads } from "./practice-controls.js?v=20261205h";

let cbs = {
  setHitBadge: () => {},
  syncTransportButtons: () => {},
  resetTargets: () => {},
  updateMeta: () => {},
  startRun: () => {},
  onDebugRunFinalized: () => {},
};

export function initRunFinalize(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };
}

function calcMeanSd(errs) {
  if (!errs.length) return { mean: 0, sd: 0 };
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  const sd = Math.sqrt(errs.reduce((s, e) => s + (e - mean) ** 2, 0) / errs.length);
  return { mean, sd };
}

function pushHistoryRecord(rec) {
  app.history.unshift(rec);
  if (app.history.length > 12) app.history.pop();
  try { localStorage.setItem("rhythm_practice_history_v1", JSON.stringify(app.history)); } catch (_) {}
}

function revealRankBadge(rank) {
  resetJuiceCombo();
  const rankEl = document.getElementById("rankBadge");
  if (!rankEl) return;
  rankEl.textContent = rank.grade;
  rankEl.className = `rank-pill ${rank.cls}`;
  celebrateRankReveal(rankEl, rank.grade);
}

export function finalizeRun() {
  const ctx = getAudioCtx();
  if (ctx) {
    if (app.activeSustainTgt && !app.activeSustainTgt.sustainDone) {
      closeSustainTarget(app.activeSustainTgt, (ctx.currentTime - audioIn.latencyMs / 1000) - app.startAudioT, audioIn.level >= app.activeSustainTgt.sustainFloor);
    }
    if (app.activeMidiSustain && !app.activeMidiSustain.tgt.sustainDone) {
      closeMidiSustain(ctx.currentTime - app.startAudioT, midiIn.heldNotes.has(app.activeMidiSustain.note));
    }
    if (app.activeKeySustain && !app.activeKeySustain.tgt.sustainDone) {
      closeKeySustain((ctx.currentTime - app.keyLatencyMs / 1000) - app.startAudioT, app.heldKeyCodes.has(app.activeKeySustain.code));
    }
    if (app.activeKeyStac) {
      closeKeyStaccato((ctx.currentTime - app.keyLatencyMs / 1000) - app.startAudioT);
    }
  }
  app.heldKeyCodes.clear();
  releaseAllTouchPads(false);
  for (const rst of (app.phrase.rests || [])) {
    rst.checked = true;
    rst.passed = evaluateRestCompletion(rst);
  }
  stopScheduledAudio();
  app.state = "DONE";
  if (app.crSchedule) {
    app.crActivePhase = "DONE";
    app.crRevealedUntilBar = 999;
    app.dirtyScore = true;
  }

  const errs = app.phrase.targets.filter((tg) => tg.hit && tg.errMs !== null).map((tg) => tg.errMs);
  const total = app.phrase.targets.length;
  const hits = errs.length;
  const acc = total ? (hits / total) * 100 : 0;
  const twFin = getTimingThresholds(app.bpm);
  const { mean, sd } = calcMeanSd(errs);
  const tight = errs.filter((e) => Math.abs(e) <= twFin.tight).length;

  const susTargets = app.phrase.targets.filter((tg) => tg.hit && tg.sustainStatus);
  const susTotal = susTargets.length;
  const susOk = susTargets.filter((tg) => tg.sustainStatus === "OK").length;
  const susShort = susTargets.filter((tg) => tg.sustainStatus === "SHORT").length;
  const susLong = susTargets.filter((tg) => tg.sustainStatus === "LONG").length;
  const restErrs = (app.phrase.rests || []).filter((r) => r.error).length;
  const sustainStats = { total: susTotal, ok: susOk, short: susShort, long: susLong, restErrs };

  const scoreDetail = computeDetailedScore(app.phrase, hits, total, sd, app.extraHits, restErrs, app.keyExtraHits, app.audioExtraHits);
  const rankNow = computeScoreRank({
    hits, total, tight, extra: app.extraHits,
    keyExtra: app.keyExtraHits, audioExtra: app.audioExtraHits, inputMode: app.inputMode,
    sustainStats, score: scoreDetail.score, maxScore: scoreDetail.maxScore,
  });

  const isDebugRun = Boolean(audioIn.debugInjected);
  const isZeroInput = total > 0 && hits === 0 && app.extraHits === 0;
  const introCursorResult = (!isDebugRun && !isRoomPlaying()) ? advanceIntroCursorOnValidTake(hits) : null;
  if (introCursorResult && introCursorResult.status === "graduated") {
    cbs.updateMeta();
  }
  const isPracticeAfterDemo = isCurrentSeedPractice();
  const curFullSeed = app.customMode ? (app.phrase.customCode || "Custom") : currentFullSeedCode();
  const prevSameSeed = (!isDebugRun && curFullSeed)
    ? app.history.find((h) => h && !h.endless && h.fullSeed === curFullSeed && Number.isFinite(h.score))
    : null;
  const isComeback = Boolean(prevSameSeed && scoreDetail.score > prevSameSeed.score && hits >= 1);

  if (!isDebugRun) {
    pushHistoryRecord({
      take: app.takeId,
      tsIso: new Date().toISOString(),
      engineVer: GRADING_ENGINE_VERSION,
      seed: app.phrase.seed.toString(16).toUpperCase().padStart(4, "0"),
      fullSeed: curFullSeed,
      bpm: app.bpm,
      bars: app.numBars,
      lv: app.level,
      tripletMode: tripletsAllowed() ? app.tripletMode : 0,
      staccato: app.staccatoOn,
      ghost: app.ghostOn,
      daily: Boolean(app.dailyDate),
      dailyPlus: Boolean(app.dailyDate && app.dailyPlus),
      dailyDate: app.dailyDate || null,
      custom: app.customMode,
      ts: app.timeSig,
      mode: app.inputMode,
      soundOn: app.soundOn,
      showBeatNums: app.showBeatNums,
      showCursor: app.showCursor,
      blindGrade: app.blindGrade,
      gapClick: app.gapClick,
      fadeBeats: app.fadeBeats,
      callResponse: app.crSchedule ? app.callResponseBars : 0,
      callResponseMode: app.crSchedule ? app.callResponseMode : "off",
      rank: rankNow.grade,
      rankCls: rankNow.cls,
      score: scoreDetail.score,
      maxScore: scoreDetail.maxScore,
      ptsPerBar: Math.round(scoreDetail.score / Math.max(1, app.numBars)),
      hits, total, acc, tight, mean, sd, extra: app.extraHits, restErrs,
      susTotal, susOk,
      practiceAfterDemo: isPracticeAfterDemo,
    });
    if (app.dailyDate) saveDailyBest(app.dailyDate, acc, tight, app.dailyPlus);
  }

  const effTriSnap = tripletsAllowed() ? app.tripletMode : 0;
  const lvFlagsSnap = `${effTriSnap === 2 ? "T2" : (effTriSnap === 1 ? "T1" : "")}${app.staccatoOn ? "S" : ""}${app.ghostOn ? "G" : ""}`;
  app.lastResult = {
    engineVer: GRADING_ENGINE_VERSION,
    debugInjected: isDebugRun,
    practiceAfterDemo: isPracticeAfterDemo,
    zeroInput: isZeroInput,
    introCursorResult,
    errs, hits, total, mean, sd, tight,
    extra: app.extraHits,
    keyExtra: app.keyExtraHits,
    audioExtra: app.audioExtraHits,
    inputMode: app.inputMode,
    sustainStats,
    pitchStats: scoreDetail.pitchMax > 0 ? {
      hits: scoreDetail.pitchHits,
      total: scoreDetail.pitchCount,
      earned: scoreDetail.pitchEarned,
      max: scoreDetail.pitchMax,
    } : null,
    score: scoreDetail.score,
    maxScore: scoreDetail.maxScore,
    noteGrades: app.phrase.targets.map((tgt) => {
      if (!tgt.hit || tgt.errMs === null) return "miss";
      const ae = Math.abs(tgt.errMs);
      return ae <= twFin.tight ? "tight" : (ae <= twFin.ok ? "ok" : "miss");
    }),
    snap: {
      timeSig: app.timeSig,
      numBars: app.numBars,
      bpm: app.bpm,
      level: app.level,
      lvFlags: lvFlagsSnap,
      mods: formatPlayMods(app.soundOn, app.showBeatNums, app.showCursor, app.blindGrade, app.inputMode),
      dailyDate: app.dailyDate,
      dailyPlus: app.dailyPlus,
      customMode: app.customMode,
      customCode: (app.customMode && app.phrase && app.phrase.customCode) ? app.phrase.customCode : "",
      seedCode: currentFullSeedCode(),
      shareUrl: buildShareUrl(),
      streak: app.dailyDate ? getDailyStreak(app.dailyPlus) : 0,
      rankedTier: getRankedSummaryForCard(),
    },
  };
  drawDistribution(errs, hits, total, mean, sd, tight, sustainStats, app.extraHits);
  const rank = computeScoreRank(app.lastResult);
  const tsTrack = getTimeSig();
  app.runTrackOpen = false;
  let rankedFinishRes = null;
  if (!isDebugRun) {
    trackPracticeComplete(app, {
      rank: rank.grade,
      acc,
      durationSec: app.numBars * tsTrack.clicksPerBar * tsTrack.clickSec(app.bpm),
      auth: isOfficialRankedSignedIn() ? "user" : "guest",
      isRanked: rankedState.isRankedMatch,
      isTrialRanked: rankedState.isTrialRankedMatch,
      isRoom: isRoomActive(),
      zeroInput: isZeroInput,
    });
    const activeMuteRests = (app.phrase.rests || []).filter((r) => r.isActiveMuteRest && r.prevTgt && r.prevTgt.hit).length;
    const resolvedPitchKey = (app.phrase && app.phrase.pitchMeta && app.phrase.pitchMeta.key) || app.pitchKey || "";
    const pitchWrong = scoreDetail.pitchCount > 0 ? Math.max(0, scoreDetail.pitchCount - scoreDetail.pitchHits) : 0;
    const isFocusDrill = Boolean(app.focusDrill && !app.dailyDate && !app.customMode && !app.endlessMode);
    const focusDrillSnap = isFocusDrill ? { ...app.focusDrill } : null;
    const preDiagSnap = getDiagnosticsGrowthSnapshot();
    recordDiagnosticsRun({ phrase: app.phrase, bpm: app.bpm, level: app.level, acc, sd, mean });
    const postDiagSnap = getDiagnosticsGrowthSnapshot();
    evaluateStandardRunAchievements({
      hits, total, acc, mean, sd, bpm: app.bpm, level: app.level, rank: rank.grade,
      restCount: activeMuteRests, totalRests: (app.phrase.rests || []).length, restErrs,
      extraHits: app.extraHits,
      soundOn: app.soundOn,
      showCursor: app.showCursor,
      blindGrade: app.blindGrade,
      customMode: app.customMode,
      isComeback,
      isFocusDrill,
      focusDrill: focusDrillSnap,
      preDiagSnap,
      postDiagSnap,
      isDaily: Boolean(app.dailyDate),
      timeSig: app.timeSig,
      ghostOn: app.ghostOn,
      clickVol: app.clickVol,
      demoPlays: app.demoPlaysOnPhrase || 0,
      pitchMode: app.pitchMode,
      pitchKey: resolvedPitchKey,
      pitchWrong,
      isNightTheme: document.documentElement.dataset.theme === "night",
      targets: app.phrase.targets,
      inputMode: app.inputMode,
      usedSources: [...app.runInputSources],
    });

    const runEvents = Array.isArray(app.runEventLog) ? app.runEventLog.slice(0, 600) : [];
    const restErrIndices = [];
    const curRests = app.phrase.rests || [];
    for (let ri = 0; ri < curRests.length; ri++) {
      if (curRests[ri] && curRests[ri].error) restErrIndices.push(ri);
    }

    const isTodayDaily = Boolean(app.dailyDate && app.dailyDate === getTodayDateStr() && !isRoomPlaying() && !isPracticeAfterDemo && !rankedState.isRankedMatch);
    if (isTodayDaily) {
      const dailyTab = app.dailyPlus ? "dailyplus" : "daily";
      const dailyChartKey = `${dailyTab}:${app.dailyDate}`;
      const dailySnap = {
        tab: dailyTab,
        dateStr: app.dailyDate,
        score: scoreDetail.score,
        maxScore: scoreDetail.maxScore,
        bars: app.numBars,
        acc, sd, rank: rank.grade, bpm: app.bpm, level: app.level, inputMode: app.inputMode,
        engineVer: GRADING_ENGINE_VERSION,
        targets: app.phrase.targets.map((tg) => ({ hit: tg.hit, errMs: tg.errMs })),
        restErrs,
        extraHits: app.extraHits,
      };
      const { titleId } = getEquippedTitleAndBadges();
      submitServerGradingSession({
        expectedKind: dailyTab,
        expectedChartKey: dailyChartKey,
        events: runEvents,
        restErrIndices,
        nickname: getEffectiveLeaderboardNickname(),
        title: titleId ? String(titleId).slice(0, 32) : "",
      }).then((srvRes) => {
        if (srvRes && srvRes.ok && srvRes.verified && srvRes.graded) {
          recordLeaderboardRun({
            ...dailySnap,
            score: srvRes.graded.score,
            maxScore: srvRes.graded.maxScore,
            acc: srvRes.graded.acc,
            sd: srvRes.graded.sd,
            rank: srvRes.graded.rank,
            skipRemote: true,
            serverRes: srvRes,
          });
        } else if (srvRes && srvRes.fallback) {
          recordLeaderboardRun(dailySnap);
          const lgProf = getLeagueProfile(getActiveLeagueId());
          submitGhostReplayOnline({
            chartKey: dailyChartKey,
            score: dailySnap.score,
            maxScore: dailySnap.maxScore,
            acc: dailySnap.acc,
            sd: dailySnap.sd,
            bpm: dailySnap.bpm,
            level: dailySnap.level,
            inputMode: dailySnap.inputMode,
            targets: dailySnap.targets,
            restErrs: dailySnap.restErrs,
            extraHits: dailySnap.extraHits,
            tierId: getTierForRp(lgProf.rp).id,
            rating: lgProf.rp,
            nickname: getRankedDisplayNickname(),
            isOfficial: isOfficialRankedSignedIn(),
          });
        }
        // If srvRes.rejected === true -> active anti-cheat block; do NOT fall back to legacy RPC!
      });
    }

    if (!isRoomPlaying()) {
      rankedFinishRes = handleRankedAndGhostFinish({
        score: scoreDetail.score,
        maxScore: scoreDetail.maxScore,
        acc, sd, bpm: app.bpm, level: app.level, inputMode: app.inputMode,
        targets: app.phrase.targets, restErrs, extraHits: app.extraHits,
        engineVer: GRADING_ENGINE_VERSION,
        isPractice: isPracticeAfterDemo,
        runEvents,
        restErrIndices,
        skipDailyGhostRemote: isTodayDaily,
      });
      if (rankedFinishRes && (rankedFinishRes.rpDelta !== null || rankedFinishRes.isTrial) && app.lastResult) {
        app.lastResult.rankedLeague = rankedFinishRes.leagueId || getActiveLeagueId();
      }
    }
    notifyRoomFinish({
      score: scoreDetail.score, maxScore: scoreDetail.maxScore, acc, hits, total,
      misses: (total - hits) + restErrs, tight, mean, sd, rank: rank.grade, rankCls: rank.cls,
    });
  }

  revealRankBadge(rank);
  const scoreEl = document.getElementById("scoreBadge");
  if (scoreDetail.sustainMax > 0 || scoreDetail.pitchMax > 0) {
    const parts = [scoreDetail.noteScore.toLocaleString()];
    if (scoreDetail.sustainMax > 0) parts.push(`Sus ${scoreDetail.sustainEarned.toLocaleString()}`);
    if (scoreDetail.pitchMax > 0) parts.push(`Pitch ${scoreDetail.pitchEarned.toLocaleString()}`);
    const prefix = parts.join(" + ");
    animateScoreRollup(scoreEl, scoreDetail.score, (val) => `${prefix} = ${val.toLocaleString()} / ${scoreDetail.maxScore.toLocaleString()}`);
  } else {
    animateScoreRollup(scoreEl, scoreDetail.score, (val) => `${val.toLocaleString()} / ${scoreDetail.maxScore.toLocaleString()}`);
  }
  const tipParts = [
    `Meter ×${scoreDetail.info.meterMult.toFixed(2)}`,
    `BPM ×${scoreDetail.info.bpmMult.toFixed(2)}`,
    scoreDetail.info.modTags.length ? scoreDetail.info.modTags.join(", ") : "",
    scoreDetail.sustainMax > 0 ? `Note ${scoreDetail.noteScore}/${scoreDetail.noteMax} + Sus ${scoreDetail.sustainEarned}/${scoreDetail.sustainMax}` : "",
    scoreDetail.pitchMax > 0 ? `Pitch ${scoreDetail.pitchEarned}/${scoreDetail.pitchMax} (${scoreDetail.pitchHits}/${scoreDetail.pitchCount})` : "",
    scoreDetail.sdBonus > 0 ? `SD +${scoreDetail.sdBonus}` : "",
    scoreDetail.penalty > 0 ? `Pen -${scoreDetail.penalty}` : "",
  ].filter(Boolean);
  scoreEl.title = `Score ${scoreDetail.pct.toFixed(1)}% · Engine v${GRADING_ENGINE_VERSION} (${tipParts.join(" · ")})`;
  scoreEl.classList.remove("hidden");

  const showOpenLb = Boolean(!isDebugRun && (app.dailyDate || (rankedFinishRes && (rankedFinishRes.rpDelta !== null || rankedFinishRes.isTrial))));
  document.getElementById("btnOpenLbFromResult")?.classList.toggle("hidden", !showOpenLb);
  document.getElementById("btnShareResult")?.classList.remove("hidden");
  document.getElementById("btnBragCard")?.classList.remove("hidden");

  setResultCurriculumBadge((!isDebugRun && !app.customMode && !isRoomPlaying()) ? recordCurriculumRun(app.level, rank.grade) : null);
  setResultPracticeNotice(isPracticeAfterDemo);
  setResultIntroCursorNotice(introCursorResult);
  if (hits > 0 && !app.firstRunStripDismissed) {
    app.firstRunStripDismissed = true;
    document.getElementById("firstRunInputStrip")?.classList.add("hidden");
  }
  if (introCursorResult && introCursorResult.status === "graduated") {
    cbs.setHitBadge(t("introCursorGradBadge") || "🎓 적응 완료 · 다음 판부터 커서 OFF (V로 켜기)", "tight");
  }
  renderLog();
  showResultCard(false);
  if (!isDebugRun && !rankedFinishRes && !isRoomActive()) {
    window.setTimeout(() => maybeOpenContextTour("results"), 420);
  }
  if (!isDebugRun) {
    maybeHintBluetoothLagAfterRun({ mean, sd, hits, inputMode: app.inputMode, soundOn: app.soundOn });
  }
  clearFadeOutClasses();
  if (!isDebugRun) scheduleCloudSavePush(1400);
  if (typeof cbs.onDebugRunFinalized === "function") cbs.onDebugRunFinalized();

  if (app.pitchMode) {
    const pitchedTgts = app.phrase.targets.filter((tg) => tg.hit && tg.pitchOk !== null);
    if (pitchedTgts.length) {
      const pOk = pitchedTgts.filter((tg) => tg.pitchOk === true).length;
      const pPct = (pOk / pitchedTgts.length) * 100;
      setPitchMsg(t("pitchResult", pOk, pitchedTgts.length, pPct), pPct >= 85 ? "var(--green)" : (pPct >= 65 ? "var(--amber)" : "var(--red)"));
    }
  }

  const drillMsgEl = document.getElementById("drillMsg");
  if (app.gapClick !== "OFF") {
    const gapTgts = app.phrase.targets.filter((tg) => isGapBar(Math.floor(tg.globalSlot / tsTrack.barTicks), app.gapClick));
    if (gapTgts.length) {
      const gapHits = gapTgts.filter((tg) => tg.hit && tg.errMs !== null);
      const gAcc = (gapHits.length / gapTgts.length) * 100;
      const gMean = gapHits.length ? gapHits.reduce((s, tg) => s + tg.errMs, 0) / gapHits.length : 0;
      drillMsgEl.style.color = gAcc >= 85 ? "var(--green)" : "var(--amber)";
      drillMsgEl.textContent = t("drillGapResult", gAcc, gapHits.length, gapTgts.length, gMean);
    }
  }

  if (app.suddenDeath && !app.endlessMode && !isRoomPlaying() && !app.suddenDeathOut) {
    const left = Math.max(1, (app.suddenDeathMax || 3) - ((total - hits) + restErrs));
    cbs.setHitBadge(t("sdClearBadge", left), "tight");
  } else if (app.blindGrade) {
    cbs.setHitBadge(t("badgeDone", hits, total), acc >= 90 ? "tight" : (acc >= 70 ? "warn" : "err"));
  }
  renderSdLivesHud(false);
  cbs.syncTransportButtons();
  app.dirtyScore = true;
}

export function finalizeEndlessGameOver(stats) {
  stopScheduledAudio();
  app.state = "DONE";
  if (app.crSchedule) {
    app.crActivePhase = "DONE";
    app.crRevealedUntilBar = 999;
    app.dirtyScore = true;
  }
  app.runTrackOpen = false;
  app.heldKeyCodes.clear();
  releaseAllTouchPads(false);
  clearFadeOutClasses();

  const isSd = stats.variant === "sd3";
  if (isSd) {
    app.suddenDeathOut = true;
    playSuddenDeathFailSfx();
    renderSdLivesHud(true);
  }

  const total = stats.hits + stats.missed;
  const acc = total ? (stats.hits / total) * 100 : 0;
  const { mean, sd } = calcMeanSd(stats.errs);
  const bars = stats.survivedBars;
  const ENDLESS_RANKS = [
    [50, "S+", "rank-sp"],
    [30, "S", "rank-s"],
    [16, "A", "rank-a"],
    [8, "B", "rank-b"],
    [4, isSd ? "💀 OUT" : "C", "rank-c"],
    [0, isSd ? "💀 OUT" : "D", "rank-d"],
  ];
  const [, rkGrade, rkCls] = ENDLESS_RANKS.find(([minB]) => bars >= minB);
  const rk = { grade: rkGrade, cls: rkCls };
  const endlessScore = bars * 100 + stats.maxCombo * 10;

  pushHistoryRecord({
    take: app.takeId++,
    tsIso: new Date().toISOString(),
    seed: isSd ? "SD3" : "ENDL",
    fullSeed: "",
    bpm: stats.peakBpm || app.bpm,
    bars,
    lv: app.level,
    tripletMode: tripletsAllowed() ? app.tripletMode : 0,
    staccato: app.staccatoOn,
    ghost: app.ghostOn,
    endless: true,
    daily: false,
    dailyPlus: false,
    custom: false,
    ts: app.timeSig,
    mode: app.inputMode,
    soundOn: app.soundOn,
    showBeatNums: app.showBeatNums,
    showCursor: app.showCursor,
    blindGrade: app.blindGrade,
    gapClick: app.gapClick,
    fadeBeats: app.fadeBeats,
    rank: rk.grade,
    rankCls: rk.cls,
    score: endlessScore,
    maxScore: endlessScore,
    hits: stats.hits,
    total,
    acc,
    tight: stats.tight,
    mean,
    sd,
    extra: stats.extra,
    restErrs: stats.restErrs,
    susTotal: 0,
    susOk: 0,
  });

  drawDistribution(stats.errs, stats.hits, total, mean, sd, stats.tight, { total: 0, ok: 0, short: 0, long: 0, restErrs: stats.restErrs }, stats.extra, stats.peakBpm || app.bpm);
  revealRankBadge(rk);
  const scoreEl = document.getElementById("scoreBadge");
  animateScoreRollup(scoreEl, bars, (v) => `${isSd ? "💀" : "♾️"} ${v}B · Max ${stats.maxCombo}C`);
  scoreEl.classList.remove("hidden");
  document.getElementById("btnOpenLbFromResult")?.classList.remove("hidden");
  setResultCurriculumBadge(null);
  renderLog();
  showResultCard(false);
  if (!isRoomActive()) window.setTimeout(() => maybeOpenContextTour("results"), 420);

  const msgEl = document.getElementById("endlessMsg");
  if (msgEl) {
    msgEl.style.color = stats.isNewBest ? "var(--green)" : "var(--red)";
    msgEl.textContent = t(isSd ? "sdGameOver" : "endlessGameOver", bars, stats.bestBars, stats.isNewBest, stats.maxCombo, stats.peakBpm || app.bpm);
  }
  cbs.setHitBadge(
    `${isSd ? "💀 OUT · " : "💀 "}${bars}B${stats.isNewBest ? " 🏆 NEW BEST!" : ""}`,
    stats.isNewBest ? "tight" : "err",
  );
  notifyRoomEndlessOut({ survivedBars: bars, maxCombo: stats.maxCombo, hits: stats.hits, total, acc, tight: stats.tight });

  const tsTrack = getTimeSig();
  trackPracticeComplete(app, {
    rank: rk.grade,
    acc,
    durationSec: Math.max(1, bars * tsTrack.clicksPerBar * tsTrack.clickSec(app.bpm)),
    auth: isOfficialRankedSignedIn() ? "user" : "guest",
    isRoom: isRoomActive(),
  });
  evaluateEndlessAchievements({
    survivedBars: bars, hits: stats.hits, extraHits: stats.extra, isSd, mean, sd,
    inputMode: app.inputMode, usedSources: [...app.runInputSources], timeSig: app.timeSig,
    isNightTheme: document.documentElement.dataset.theme === "night",
  });
  if (bars > 0) {
    recordLeaderboardRun({
      tab: isSd ? "endless_sd3" : "endless",
      score: endlessScore,
      maxScore: endlessScore,
      bars, acc, sd, rank: rk.grade,
      bpm: stats.peakBpm || app.bpm,
      level: app.level,
      inputMode: app.inputMode,
      engineVer: GRADING_ENGINE_VERSION,
    });
  }
  cbs.syncTransportButtons();
  app.dirtyScore = true;
}
