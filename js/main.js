// Main Application Entry Point — Playback, Grading, Controls & Boot
import { I18N, getCurLang, setCurLang, t } from "./i18n.js";
import { applyLanguageDom } from "./i18n-dom.js";
import {
  BAR_OPTIONS, LEVEL_TITLES, PRE_DELAY_SEC, DAILY_V2_CUTOVER_DATE,
  decodeFullSeedCode, getDailyChallengeSpec, getDailyStreak, getTodayDateStr, generatePhrase,
} from "./rhythm.js";
import {
  app, audioIn, calState, tourState,
  getTimeSig, tripletsAllowed, isGapBar, hitWindowSec, currentFullSeedCode,
  markCurrentSeedDemoHeard, isCurrentSeedPractice, deriveInputMode, initIntroCursorState,
} from "./state.js";
import {
  formatPlayMods, computeChartMaxInfo, getTimingThresholds, computeScoreRank,
  linkRestNeighbors, evaluateRestCompletion,
} from "./scoring.js";
import { renderScore } from "./engraver.js?v=20261205f";
import {
  getAudioCtx, isAudioCtxRunning, onAudioStateChange, ensureAudioCtx, ensureAudioCtxReady,
  stopScheduledAudio, scheduleClick, scheduleRunAudio,
} from "./audio-out.js";
import {
  registerAudioInCallbacks, populateAudioDevices, populateChannelSelect, startAudioInput, stopAudioInput,
} from "./audio-in.js?v=20261205i";
import { JAZZ_KEYS } from "./pitch-gen.js";
import {
  midiIn, registerMidiCallbacks, startMidiInput, stopMidiInput,
} from "./midi-in.js";
import { clearShareQueryUrl, buildShareUrl } from "./share-card.js?v=20261202a";
import {
  renderEditorUi, toggleEditorBar, applyFullSeedObj, applySeedQueryParams,
  loadCustomFromInput, initEditor, assignPitchToEditorNote,
} from "./editor.js?v=20261205a";
import {
  renderTourStep, syncTourButtonsLanguage, openTour, maybeOpenContextTour,
  closeTour, nextTourStep, prevTourStep, initTour, closeHelpPopover,
} from "./tour.js?v=20261202ab";
import {
  trackCleanPageView, trackPracticeStart, trackPracticeComplete, trackPracticeStop, trackRefVisit,
} from "./analytics.js";
import {
  initRoom, syncRoomLanguage, isRoomActive, isRoomGuest, isRoomSuddenDeath, isRoomPlaying, isRoomCountingDown, getRoomCountdownText,
  refreshRoomAudioBanner, tryStartRoomRoundFromMain, notifyRoomStopped, notifyRoomChartChanged, notifyRoomEndlessProgress,
} from "./room.js?v=20261205b";
import {
  endlessState, isSdEndless, initEndless, setEndlessMode, setEndlessStreamSeed, syncEndlessLanguage, renderEndlessHud,
  buildEndlessPreviewPhrase, startEndlessAudioAndState, stepEndlessFrame,
  onEndlessMiss, onEndlessRestPassed, onEndlessRestError, saveEndlessBest, reloadEndlessBestFromStorage,
} from "./endless.js?v=20261203c";
import {
  achState, initAchievements, syncAchievementsLanguage, reloadAchievementsFromStorage,
  evaluateRoomFinishAchievements, evaluateRoomEventAchievement, evaluateRankedGhostAchievements,
  evaluateSuddenDeathOutAchievements, evaluatePitchFreeAchievements, evaluateMiscAchievement,
  recordSettingTweak, recordHelpExplored,
} from "./achievements.js?v=20261204g";
import {
  syncCloudSaveForAccount, scheduleCloudSavePush, setCloudSyncSignedOut,
} from "./cloud-sync.js?v=20261205c";
import {
  rankedState, initRanked, syncRankedLanguage, renderRankedUi, loadRankedState,
  updateLiveGhostHud, renderGhostHud, onPhraseReplacedExternally, armFriendGhostFromParam, getRankedSummaryForCard,
  isRankedCountdown, getRankedCountdownText, isRankedLocked, cancelRankedCountdown,
  isRankedLobbyReadyForStart, startRankedMatch, toggleRankedBar,
  getDivisionForRp, getDivisionLabel, getActiveLeagueId, getLeagueProfile,
  isOfficialRankedSignedIn, getRankedDisplayNickname, saveRankedNickname,
  handleGoogleSignInClick, handleGoogleSignOutClick,
} from "./ranked.js?v=20261205j";
import {
  initSuddenDeath, resetSuddenDeathRunState, renderSdLivesHud, checkSuddenDeathProgress,
} from "./sudden-death.js?v=20261205f";
import {
  initLeaderboard, syncLeaderboardLanguage, toggleLeaderboardBar,
} from "./leaderboard.js?v=20261205i";
import {
  initJuice, syncJuiceUi, resetJuiceCombo, onJuiceMiss, animateScoreRollup, celebrateRankReveal,
} from "./juice.js?v=20261202u";
import {
  initDiagnostics, syncDiagnosticsLanguage, reloadDiagnosticsFromStorage,
} from "./diagnostics.js?v=20261205c";
import { initFeedback, syncFeedbackLanguage } from "./feedback.js?v=20261129zf";
import {
  initAudioWizard, onAudioBarShown, syncAudioWizardLanguage,
} from "./audio-wizard.js";
import {
  clearFadeOutClasses, syncDrillUi, initDrills,
  isCallResponseActive, buildCallResponseSchedule, getChunkForBar, getCallResponsePhaseAt, isTimelineBarInCall,
} from "./drills.js?v=20261205f";
import {
  stopCalibration, recordCalibrationTap, finishCalibration, syncLatency, syncKeyLatency, initCalibration,
} from "./calibration.js";
import {
  PITCH_KEY_MAP, PITCH_TOP_ROW_SWALLOW,
  applyPitchToCurrentPhrase, getActivePitchKeyId, findNextPitchFreeIdx,
  handlePitchFreeStep, triggerPitchPianoKey, releasePitchPianoKey, clearAllPitchPianoVoices,
  handleMidiNoteOn, setPitchMsg, syncPitchUi, initPitchUi,
} from "./pitch-ui.js?v=20261204d";
import {
  drawDistribution, renderLog, syncResultsCardSummary, initResultsUi,
  showResultCard, hideResultCard, setResultCurriculumBadge,
} from "./results-ui.js?v=20261205h";
import {
  syncAllDropdownBadges, syncToolsMenuBadge, syncClickVol, syncGuideUi, initToolbarMenus,
  isSettingsDrawerOpen, setSettingsDrawerOpen, syncSettingsInputContext,
} from "./toolbar-menus.js?v=20261205f";
import { initKeyboard, syncKeyCheckLanguage, invalidateKbdCache } from "./keyboard.js?v=20261205h";
import { startServerGradingSession, clearServerGradingSession } from "./server-grading.js?v=20261205i";
import {
  initHomeUi, setAppView, renderHomeUi, shouldStartOnHome, getCurriculumStatus,
} from "./home-ui.js?v=20261204g";
import {
  initPlayGrading, handleMidiNoteOff, handleMidiAllNotesOff, updateMidiSustainAndRests,
  closeKeySustain, updateKeySustainAndRests, closeKeyStaccato, pushLiveRoomProgress, handleHit,
} from "./play-grading.js";
import { initRunFinalize, finalizeRun, finalizeEndlessGameOver } from "./run-finalize.js?v=20261205j";
import {
  initPracticeControls, meterPct, setLevel, isNightTheme, syncThemeButton, applyTheme,
  syncTouchDock, syncGain, syncThreshold, syncDrawerMidiStatus, releaseAllTouchPads,
} from "./practice-controls.js?v=20261205h";

function resetTargets(forceDisableCr = false) {
  const ts = getTimeSig(app.phrase ? app.phrase.timeSig : app.timeSig);
  const clickSec = ts.clickSec(app.bpm);
  const tickSec = clickSec / ts.clickTicks;
  const countIn = ts.countInClicks * clickSec;
  const targets = app.phrase.targets;
  const activeBars = (app.phrase && app.phrase.bars ? app.phrase.bars.length : app.numBars);
  const totalSlots = activeBars * ts.barTicks;
  const crActive = !forceDisableCr && isCallResponseActive({
    isRanked: rankedState.isRankedMatch,
    isRoom: isRoomActive(),
  });
  const crSched = crActive ? buildCallResponseSchedule(activeBars, app.callResponseBars, ts, app.bpm) : null;
  app.crSchedule = crSched;
  app.crActivePhase = null;
  app.crActiveChunkIdx = -1;
  app.crRevealedUntilBar = -1;

  for (let i = 0; i < targets.length; i++) {
    const tgt = targets[i];
    const nextTgt = targets[i + 1];
    if (crSched) {
      const chunk = getChunkForBar(crSched, tgt.bar);
      const chunkStartSlot = chunk.startBar * ts.barTicks;
      const chunkEndSlot = (chunk.endBar + 1) * ts.barTicks;
      const relSlot = tgt.globalSlot - chunkStartSlot;
      const nextInChunk = (nextTgt && nextTgt.bar <= chunk.endBar) ? nextTgt : null;
      const gapSlots = nextInChunk
        ? Math.max(0, nextInChunk.globalSlot - (tgt.globalSlot + tgt.durSlots))
        : Math.max(0, chunkEndSlot - (tgt.globalSlot + tgt.durSlots));
      tgt.callTimeSec = chunk.callStartSec + relSlot * tickSec;
      tgt.timeSec = chunk.respStartSec + relSlot * tickSec;
      tgt.durSec = tgt.durSlots * tickSec;
      tgt.endSec = tgt.timeSec + tgt.durSec;
      tgt.hasRestAfter = gapSlots >= 1;
      tgt.restEndSec = tgt.endSec + gapSlots * tickSec;
    } else {
      const gapSlots = nextTgt
        ? Math.max(0, nextTgt.globalSlot - (tgt.globalSlot + tgt.durSlots))
        : Math.max(0, totalSlots - (tgt.globalSlot + tgt.durSlots));
      tgt.callTimeSec = null;
      tgt.timeSec = countIn + tgt.globalSlot * tickSec;
      tgt.durSec = tgt.durSlots * tickSec;
      tgt.endSec = tgt.timeSec + tgt.durSec;
      tgt.hasRestAfter = gapSlots >= 1;
      tgt.restEndSec = tgt.endSec + gapSlots * tickSec;
    }
    tgt.hit = false;
    tgt.missed = false;
    tgt.errMs = null;
    tgt.hitSource = null;
    tgt.hitTimeSec = null;
    tgt.sustainFloor = 0;
    tgt.quietFrames = 0;
    tgt.lastAudibleSec = null;
    tgt.sustainEndSec = null;
    tgt.sustainRatio = null;
    tgt.sustainStatus = null;
    tgt.bleedMs = 0;
    tgt.sustainDone = false;
    tgt.peakLevel = 0;
    tgt.ghostHeldMs = null;
    tgt.ghostWrongKey = false;
    tgt.pitchOk = null;
    tgt.detectedPitch = null;
    tgt.pitchCents = null;
    tgt.hadWrongTry = false;
  }
  audioIn.pendingPitchChecks = [];
  app.runInputSources.clear();
  app.pitchFreeIdx = findNextPitchFreeIdx(0);
  app.pitchFreeMistakes = 0;
  for (const rst of (app.phrase.rests || [])) {
    if (crSched) {
      const chunk = getChunkForBar(crSched, rst.bar);
      const relSlot = rst.globalSlot - chunk.startBar * ts.barTicks;
      rst.timeSec = chunk.respStartSec + relSlot * tickSec;
    } else {
      rst.timeSec = countIn + rst.globalSlot * tickSec;
    }
    rst.endSec = rst.timeSec + rst.durSlots * tickSec;
    rst.error = false;
    rst.passed = false;
    rst.errorKind = null;
    rst.ringFrames = 0;
  }
  linkRestNeighbors(targets, app.phrase.rests || []);
  app.activeSustainTgt = null;
  app.activeKeyStac = null;
  app.activeKeySustain = null;
  app.heldKeyCodes.clear();
  releaseAllTouchPads(false);
  app.activeMidiSustain = null;
  app.runEventLog = [];
  app.extraHits = 0;
  app.keyExtraHits = 0;
  app.audioExtraHits = 0;
  app.dirtyScore = true;
  resetSuddenDeathRunState();
  resetJuiceCombo();
}


function abortActiveRunTracking(reason = "stop") {
  if (!app.runTrackOpen) return;
  const phase = app.state === "COUNTIN" ? "COUNTIN" : "PLAY";
  let elapsed = 0;
  const ctx = getAudioCtx();
  if (ctx && app.state === "PLAY") {
    const tsStop = getTimeSig();
    const playStartT = app.startAudioT + tsStop.countInClicks * tsStop.clickSec(app.bpm);
    elapsed = Math.max(0, ctx.currentTime - playStartT);
  }
  app.runTrackOpen = false;
  trackPracticeStop(app, elapsed, reason, phase, {
    isRanked: rankedState.isRankedMatch,
    isTrialRanked: rankedState.isTrialRankedMatch,
    isRoom: isRoomActive(),
  });
}

function renderFocusDrillBanner() {
  const bar = document.getElementById("focusDrillBanner");
  const txt = document.getElementById("focusDrillText");
  const clr = document.getElementById("btnFocusDrillClear");
  if (!bar) return;
  const active = Boolean(app.focusDrill && !app.dailyDate && !app.customMode && !app.endlessMode);
  bar.classList.toggle("hidden", !active);
  if (active && txt) {
    txt.textContent = t("focusBannerTitle", app.focusDrill.label || "") || `🎯 약점 집중 드릴: ${app.focusDrill.label || ""}`;
  }
  if (clr) {
    clr.textContent = t("focusBannerClear") || "해제 ✕";
  }
}

function clearFocusDrill() {
  if (!app.focusDrill) return;
  app.focusDrill = null;
  renderFocusDrillBanner();
}

function newPhrase(forcedSeed = null, keepDaily = false, keepRanked = false) {
  hideResultCard();
  app.demoPlaysOnPhrase = 0;
  if (app.viewMode === "practice" && forcedSeed === null && !keepDaily && !keepRanked && !isRoomActive()) {
    app.consecutiveNewSkips = (app.consecutiveNewSkips || 0) + 1;
    if (app.consecutiveNewSkips >= 10) evaluateMiscAchievement("chart_shopper");
  } else {
    app.consecutiveNewSkips = 0;
  }
  abortActiveRunTracking("new");
  app.runSeq += 1;
  if (app.state === "CAL") stopCalibration(false);
  stopScheduledAudio();
  if (!keepRanked) onPhraseReplacedExternally();
  app.takeId += 1;
  if (keepDaily && app.endlessMode) {
    app.endlessMode = false;
    renderEndlessHud();
  }
  if (!keepDaily) {
    app.dailyDate = null;
    app.dailyPlus = false;
    app.customMode = false;
    clearShareQueryUrl();
  }
  if (app.endlessMode && !keepDaily && !forcedSeed) {
    buildEndlessPreviewPhrase();
    app.state = "READY";
    setHitBadge(t("endlessReadyBadge"), "tight");
    updateMeta();
    return;
  }
  const activeFocus = (!keepDaily && !keepRanked && !forcedSeed) ? app.focusDrill : null;
  app.phrase = generatePhrase(app.numBars, app.level, app.tripletMode, app.timeSig, forcedSeed, app.staccatoOn, app.ghostOn, app.pitchMode && !keepDaily, activeFocus);
  renderFocusDrillBanner();
  applyPitchToCurrentPhrase(false);
  resetTargets();
  app.state = "READY";
  setHitBadge(t("badgeWait"), "");
  updateMeta();
}

function loadDailyChallenge(dateStr = null, isPlus = false) {
  clearFocusDrill();
  const spec = getDailyChallengeSpec(dateStr, isPlus);
  app.dailyDate = spec.dateStr;
  app.dailyPlus = spec.isPlus;
  app.customMode = false;
  app.timeSig = spec.timeSig;
  app.level = spec.level;
  app.numBars = spec.numBars;
  app.bpm = spec.bpm;
  app.tripletMode = spec.tripletMode;
  app.staccatoOn = spec.staccatoOn;
  app.ghostOn = spec.ghostOn;
  toggleEditorBar(false);
  // Clear any stale ?daily=YYYY-MM-DD / ?seed=... URL query so mobile reloads never bounce back to an old date
  clearShareQueryUrl();
  newPhrase(spec.seed, true);
  const streak = getDailyStreak(spec.isPlus);
  const isLegacyArchive = spec.dateStr < DAILY_V2_CUTOVER_DATE;
  setHitBadge(
    isLegacyArchive ? t("dailyArchiveV2Notice", spec.dateStr) : t("dailyLoaded", spec.dateStr, streak, spec.isPlus),
    isLegacyArchive ? "warn" : "tight"
  );
}


function isPitchFreeActive() {
  return Boolean(app.pitchMode && app.pitchFreeMode && !app.endlessMode && !isRoomActive());
}

async function startRun(demo = false) {
  hideResultCard();
  if (demo) {
    markCurrentSeedDemoHeard();
  } else {
    app.consecutiveNewSkips = 0;
  }
  closeHelpPopover();
  if (document.activeElement && typeof document.activeElement.blur === "function") {
    document.activeElement.blur();
  }
  abortActiveRunTracking("retry");
  const seq = ++app.runSeq;
  ensureAudioCtx(); // Synchronously unlock/resume inside user tap gesture on mobile
  if (app.state === "CAL") stopCalibration(false);
  stopScheduledAudio();
  // Immediately leave PLAY/COUNTIN before awaiting AudioContext so frame() cannot stamp stale misses
  app.state = "READY";
  resetTargets();
  clearFadeOutClasses();
  // In Pitch Free-Tempo mode, Start resets to note #1 with NO metronome / count-in!
  if (!demo && isPitchFreeActive()) {
    setHitBadge(t("badgePitchFree"), "tight");
    setPitchMsg(t("pitchFreeReady"), "var(--green)");
    syncTransportButtons();
    await ensureAudioCtxReady();
    return;
  }
  setHitBadge(t("statusGetReady"), "");
  syncTransportButtons();
  try {
    const ctx = await ensureAudioCtxReady();
    if (seq !== app.runSeq) return;
    if (!ctx || ctx.state !== "running") {
      // Never trap app.state in a frozen COUNTIN when AudioContext refuses to run
      app.state = "READY";
      setHitBadge(t("badgeWait"), "warn");
      syncTransportButtons();
      return;
    }
    app.startAudioT = ctx.currentTime + PRE_DELAY_SEC;
    app.state = demo ? "DEMO" : "COUNTIN";
    setHitBadge(demo ? t("badgeDemo") : t("badgeCountIn"), "");
    if (!demo && rankedState.activeGhost) renderGhostHud(0, 0, "PLAY");
    syncTransportButtons();
    app.runTrackOpen = !demo && !audioIn.debugInjected;
    if (!audioIn.debugInjected) {
      trackPracticeStart(app, demo, {
        isRanked: rankedState.isRankedMatch,
        isTrialRanked: rankedState.isTrialRankedMatch,
        isRoom: isRoomActive(),
      });
    }
    if (app.endlessMode && !demo) {
      clearServerGradingSession();
      startEndlessAudioAndState(app.startAudioT);
    } else {
      resetTargets(demo);
      if (!demo && !audioIn.debugInjected && !isRoomPlaying() && app.dailyDate && app.dailyDate === getTodayDateStr() && !isCurrentSeedPractice() && !rankedState.isRankedMatch) {
        const dailyKind = app.dailyPlus ? "dailyplus" : "daily";
        startServerGradingSession({
          kind: dailyKind,
          chartKey: `${dailyKind}:${app.dailyDate}`,
          bpm: app.bpm,
          inputMode: app.inputMode,
          opts: {
            soundOn: app.soundOn,
            showBeatNums: app.showBeatNums,
            showCursor: app.showCursor,
            blindGrade: app.blindGrade,
            gapClick: app.gapClick,
            fadeBeats: app.fadeBeats,
          },
        });
      } else if (!rankedState.isRankedMatch) {
        clearServerGradingSession();
      }
      const useCr = Boolean(!demo && app.crSchedule);
      scheduleRunAudio(
        app.bpm,
        (app.phrase && app.phrase.bars ? app.phrase.bars.length : app.numBars),
        app.startAudioT,
        demo ? true : app.soundOn,
        (demo || useCr) ? app.phrase.targets : null,
        app.timeSig,
        demo ? "OFF" : app.gapClick,
        useCr ? app.crSchedule : null
      );
    }
    return app.startAudioT;
  } catch (err) {
    console.error("[startRun]", err);
    if (seq === app.runSeq) {
      app.state = "READY";
      setHitBadge(t("badgeStopped"), "warn");
      syncTransportButtons();
    }
  }
}

let rankedForfeitConfirmUntil = 0;
let rankedForfeitConfirmTimer = null;

function isOfficialRankedActiveNow() {
  const running = app.state === "COUNTIN" || app.state === "PLAY" || isRankedCountdown();
  return Boolean(running && rankedState.isRankedMatch && !rankedState.isTrialRankedMatch && isOfficialRankedSignedIn());
}

function clearRankedForfeitConfirm() {
  rankedForfeitConfirmUntil = 0;
  if (rankedForfeitConfirmTimer) {
    window.clearTimeout(rankedForfeitConfirmTimer);
    rankedForfeitConfirmTimer = null;
  }
}

function stopRun(fromRoom = false) {
  clearRankedForfeitConfirm();
  const hadRankedCountdown = isRankedCountdown();
  let rankedForfeited = false;
  if (hadRankedCountdown || rankedState.isRankedMatch) {
    rankedForfeited = Boolean(cancelRankedCountdown(true));
  }
  app.runSeq += 1;
  clearFadeOutClasses();
  if (!fromRoom) notifyRoomStopped();
  if (app.state === "CAL") {
    stopCalibration(true);
    return;
  }
  if (app.state !== "COUNTIN" && app.state !== "PLAY" && app.state !== "DEMO") {
    if (hadRankedCountdown) {
      if (!rankedForfeited) setHitBadge(t("badgeStopped"), "");
      syncTransportButtons();
    }
    return;
  }
  abortActiveRunTracking("stop");
  stopScheduledAudio();
  if (audioIn.debugInjected) stopAudioInput();
  app.activeKeySustain = null;
  app.heldKeyCodes.clear();
  releaseAllTouchPads(false);
  if (app.endlessMode) {
    if (endlessState.survivedBars > 0) saveEndlessBest(endlessState.survivedBars);
    buildEndlessPreviewPhrase();
  } else {
    resetTargets();
  }
  app.state = "READY";
  if (!rankedForfeited) setHitBadge(t("badgeStopped"), "");
  syncTransportButtons();
}

function syncTransportButtons() {
  const running = app.state === "COUNTIN" || app.state === "PLAY" || app.state === "DEMO" || app.state === "CAL" || isRankedCountdown();
  const guestInRoom = isRoomGuest();
  const roomBusy = isRoomPlaying();
  const rankedBusy = isRankedLocked();
  const rankedStartReady = !guestInRoom && !roomBusy && !rankedBusy && isRankedLobbyReadyForStart();
  const btnStart = document.getElementById("btnStart");
  const btnDockStart = document.getElementById("btnDockStart");
  const btnStop = document.getElementById("btnStop");
  const btnDockStop = document.getElementById("btnDockStop");
  const btnNew = document.getElementById("btnNew");
  const btnDockNew = document.getElementById("btnDockNew");
  const btnDemo = document.getElementById("btnDemo");

  if (btnStart) {
    btnStart.disabled = guestInRoom || roomBusy || rankedBusy;
    btnStart.classList.toggle("ranked-start-mode", rankedStartReady);
    if (rankedStartReady) {
      const official = isOfficialRankedSignedIn();
      btnStart.textContent = official
        ? (rankedState.lastMatchWasRanked ? t("btnStartRankedNext") : t("btnStartRanked"))
        : (rankedState.lastMatchWasRanked ? t("btnStartTrialNext") : t("btnStartTrial"));
    } else {
      btnStart.textContent = t("btnStart");
    }
    btnStart.title = rankedBusy
      ? t("rankedLockedMsg")
      : (roomBusy ? t("roomLockedPlaying") : (guestInRoom ? t("roomHostOnlyStart") : (rankedStartReady ? t("btnStartRankedTip") : "Enter / A")));
  }
  if (btnDockStart) {
    btnDockStart.disabled = guestInRoom || roomBusy || rankedBusy;
    btnDockStart.classList.toggle("ranked-start-mode", rankedStartReady);
    btnDockStart.textContent = rankedStartReady
      ? (isOfficialRankedSignedIn() ? t("btnDockStartRanked") : t("btnDockStartTrial"))
      : t("btnDockStart");
    btnDockStart.title = rankedBusy ? t("rankedLockedMsg") : (roomBusy ? t("roomLockedPlaying") : (guestInRoom ? t("roomHostOnlyStart") : "Enter / A"));
  }
  const playLocked = app.state === "COUNTIN" || app.state === "PLAY" || app.state === "CAL" || isRankedCountdown();
  if (btnNew) {
    btnNew.disabled = guestInRoom || roomBusy || rankedBusy || playLocked;
    btnNew.title = rankedBusy ? t("rankedLockedMsg") : (roomBusy ? t("roomLockedPlaying") : (guestInRoom ? t("roomHostOnlyStart") : "n"));
  }
  if (btnDockNew) {
    btnDockNew.disabled = guestInRoom || roomBusy || rankedBusy || playLocked;
  }
  const canStop = running && !roomBusy && !guestInRoom;
  const officialRankedActive = isOfficialRankedActiveNow();
  if (!officialRankedActive && rankedForfeitConfirmUntil > 0) {
    clearRankedForfeitConfirm();
  }
  const confirmArmed = officialRankedActive && Date.now() < rankedForfeitConfirmUntil;
  const stopLabel = officialRankedActive
    ? (confirmArmed ? t("btnForfeitConfirm") : t("btnForfeit"))
    : t("btnStop");
  if (btnStart) {
    btnStart.classList.toggle("hidden", canStop);
  }
  btnStop.disabled = !canStop;
  btnStop.classList.toggle("hidden", !canStop);
  btnStop.classList.toggle("danger", canStop);
  btnStop.textContent = stopLabel;
  btnStop.title = roomBusy ? t("roomLockedPlaying") : (officialRankedActive ? t("rankedForfeitConfirmBadge") : "Esc");
  if (btnDockStop) {
    btnDockStop.disabled = !canStop;
    btnDockStop.classList.toggle("danger", canStop);
    btnDockStop.textContent = stopLabel;
  }
  btnDemo.disabled = guestInRoom || roomBusy || rankedBusy;
  btnDemo.classList.toggle("active", app.state === "DEMO");
}

function setHitBadge(text, cls) {
  const b = document.getElementById("hitBadge");
  b.textContent = text;
  b.className = "hit-badge" + (cls ? " " + cls : "");
}

function syncBpmInputs(skipFocused = false) {
  for (const id of ["bpmVal", "drawerBpmVal"]) {
    const inp = document.getElementById(id);
    if (inp && (!skipFocused || document.activeElement !== inp)) {
      inp.value = String(app.bpm);
    }
  }
}

function renderFirstRunInputStrip() {
  const strip = document.getElementById("firstRunInputStrip");
  if (!strip) return;
  const hasAnyValidTake = app.history.some((h) => h && (Number(h.hits) || 0) > 0);
  const show = !app.firstRunStripDismissed && !hasAnyValidTake && !app.dailyDate && !app.customMode && !app.endlessMode
    && !isRoomActive() && !rankedState.open;
  strip.classList.toggle("hidden", !show);
  if (!show) return;
  const setTxt = (id, txt) => { const n = document.getElementById(id); if (n) n.textContent = txt; };
  setTxt("lblFirstRunAsk", t("firstRunAsk") || "어떻게 연주하시나요?");
  setTxt("btnFirstInKey", app.showTouchDock ? (t("firstRunPad") || "👆 터치 패드") : (t("firstRunKey") || "⌨️ 키보드 (Space/J/K)"));
  setTxt("btnFirstInAudio", t("firstRunAudio") || "🎤 악기 / 마이크");
  setTxt("btnFirstInMidi", t("firstRunMidi") || "🎹 MIDI");
  document.getElementById("btnFirstInKey")?.classList.toggle("active", app.inputMode === "KEY");
  document.getElementById("btnFirstInAudio")?.classList.toggle("active", app.inputMode === "AUDIO");
  document.getElementById("btnFirstInMidi")?.classList.toggle("active", app.inputMode === "MIDI");
  const curTip = document.getElementById("firstRunCursorTip");
  if (curTip) {
    const showTip = Boolean(app.introCursorActive && app.showCursor);
    curTip.classList.toggle("hidden", !showTip);
    if (showTip) {
      curTip.textContent = t("firstRunCursorTip") || "💡 첫 2판은 가이드 커서가 켜져 있고, 이후 실전 초견을 위해 자동으로 꺼집니다 (언제든 V 또는 ⚙️ 설정에서 ON/OFF)";
    }
  }
}

function updateMeta() {
  app.inputMode = deriveInputMode();
  const ts = getTimeSig();
  syncBpmInputs(true);
  document.getElementById("metaTempo").textContent = ts.compound ? `♩. = ${app.bpm}` : `♩ = ${app.bpm}`;
  const allowTri = tripletsAllowed(app.level, ts);
  const effTri = allowTri ? app.tripletMode : 0;
  const tTag = effTri === 2 ? "T2" : (effTri === 1 ? "T1" : "");
  const lvFlags = `${tTag}${app.staccatoOn ? "S" : ""}${app.ghostOn ? "G" : ""}`;
  const playMods = formatPlayMods(app.soundOn, app.showBeatNums, app.showCursor, app.blindGrade, app.inputMode);
  const baseTitle = LEVEL_TITLES[app.level].replace(/^Lv\d+/, `Lv${app.level}${lvFlags}`);
  const clefIcon = app.pitchClef === "treble" ? "𝄞" : "𝄢";
  const resolvedPitchKey = getActivePitchKeyId();
  const rndPrefix = String(app.pitchKey || "").startsWith("RND") ? "🎲 " : "";
  const relSuffix = app.pitchRelative ? " · 123" : "";
  const pitchTag = app.pitchMode ? ` · ${clefIcon} ${rndPrefix}${(JAZZ_KEYS[resolvedPitchKey] || JAZZ_KEYS.Bb).label}${relSuffix}` : "";
  const crTag = isCallResponseActive({ isRanked: rankedState.isRankedMatch, isRoom: isRoomActive() })
    ? (app.callResponseMode === "ear" ? ` · 👂 Ear ${app.callResponseBars}B` : ` · 🔁 C&R ${app.callResponseBars}B`)
    : "";
  if (app.endlessMode) {
    const isSd = isSdEndless();
    document.getElementById("metaLevel").textContent = `${isSd ? "💀 Sudden Death" : "♾️ Endless"} · ${app.timeSig} · ${baseTitle}${pitchTag} · [${playMods}]`;
    document.getElementById("metaSeed").textContent = `${isSd ? "💀" : "♾️"} Best ${isSd ? endlessState.sdBestBars : endlessState.bestBars}B`;
  } else if (app.customMode) {
    document.getElementById("metaLevel").textContent = `✏️ Custom · ${app.timeSig} · ${app.numBars} bars${pitchTag}${crTag} · [${playMods}]`;
    document.getElementById("metaSeed").textContent = app.phrase.customCode ? app.phrase.customCode.slice(0, 14) + "…" : "Custom";
  } else if (app.dailyDate) {
    const dTag = app.dailyPlus ? "🔥 Daily+" : "🏆 Daily";
    document.getElementById("metaLevel").textContent = `${dTag} ${app.dailyDate} · ${app.timeSig} · ${baseTitle}${pitchTag} · [${playMods}]`;
    document.getElementById("metaSeed").textContent = `#${currentFullSeedCode()}`;
  } else {
    document.getElementById("metaLevel").textContent = `${app.timeSig} · ${baseTitle}${pitchTag}${crTag} · [${playMods}]`;
    document.getElementById("metaSeed").textContent = `#${currentFullSeedCode()}`;
  }
  const chartMax = computeChartMaxInfo(app.phrase);
  const maxEl = document.getElementById("metaMaxScore");
  if (app.endlessMode) {
    maxEl.textContent = isSdEndless() ? "💀 3-Miss Survival" : "♾️ Survival";
  } else if (chartMax.isPitchFree) {
    maxEl.textContent = `🎼 Pitch Max ${chartMax.pitchMax.toLocaleString()}`;
  } else if (chartMax.sustainMax > 0 || chartMax.pitchMax > 0) {
    const parts = [`Max ${chartMax.noteMax.toLocaleString()}`];
    if (chartMax.sustainMax > 0) parts.push(`Sus ${chartMax.sustainMax.toLocaleString()}`);
    if (chartMax.pitchMax > 0) parts.push(`Pitch ${chartMax.pitchMax.toLocaleString()}`);
    maxEl.textContent = parts.join(" + ");
  } else {
    maxEl.textContent = `Max ${chartMax.maxScore.toLocaleString()}`;
  }
  if (chartMax.isPitchFree) {
    maxEl.title = `Pitch-Only Free Tempo Max: ${chartMax.pitchMax.toLocaleString()} pts (${chartMax.pitchCount} notes × 60 pts · no rhythm timing score)`;
  } else {
    const modDesc = chartMax.modTags.length ? ` · ${chartMax.modTags.join(", ")}` : "";
    const susDesc = chartMax.sustainMax > 0 ? ` · Note ${chartMax.noteMax.toLocaleString()} + Sus ${chartMax.sustainMax.toLocaleString()} (${chartMax.sustainCount} notes)` : "";
    const pitchDesc = chartMax.pitchMax > 0 ? ` · Pitch ${chartMax.pitchMax.toLocaleString()} (${chartMax.pitchCount} notes)` : "";
    maxEl.title = `Chart Max: ${chartMax.maxScore.toLocaleString()} pts (Meter ×${chartMax.meterMult.toFixed(2)} · Log BPM ×${chartMax.bpmMult.toFixed(2)}${modDesc}${susDesc}${pitchDesc})`;
  }
  const twMeta = getTimingThresholds(app.bpm);
  const legendLineEl = document.getElementById("legendLine");
  if (legendLineEl) {
    legendLineEl.innerHTML = t("legendHtml")
      .replace(/35ms/g, `${twMeta.tight}ms`)
      .replace(/80ms/g, `${twMeta.ok}ms`);
  }
  document.getElementById("btnDaily").classList.toggle("active", Boolean(app.dailyDate && !app.dailyPlus));
  document.getElementById("btnDailyPlus").classList.toggle("active", Boolean(app.dailyDate && app.dailyPlus));
  document.getElementById("levelSelect").value = String(app.level);
  const drawerLevelSel = document.getElementById("drawerLevelSelect");
  if (drawerLevelSel) drawerLevelSel.value = String(app.level);
  document.getElementById("timeSigSelect").value = app.timeSig;
  const barsSel = document.getElementById("barsSelect");
  if ([...barsSel.options].some(o => Number(o.value) === app.numBars)) {
    barsSel.value = String(app.numBars);
  }
  const btnTriplets = document.getElementById("btnTriplets");
  btnTriplets.disabled = !allowTri;
  btnTriplets.textContent = t(["tripletsOff", "triplets8", "triplets2b"][effTri] || "tripletsOff");
  btnTriplets.classList.toggle("active", effTri > 0);

  for (const [id, active, onKey, offKey] of [
    ["btnStaccato", app.staccatoOn, "staccatoOn", "staccatoOff"],
    ["btnGhost", app.ghostOn, "ghostOn", "ghostOff"],
    ["btnSound", app.soundOn, "metroOn", "metroOff"],
    ["btnBeatNums", app.showBeatNums, "beatsOn", "beatsOff"],
    ["btnCursor", app.showCursor, "cursorOn", "cursorOff"],
    ["btnBlindGrade", app.blindGrade, "gradeEnd", "gradeLive"],
  ]) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.textContent = t(active ? onKey : offKey);
    el.classList.toggle("active", Boolean(active));
  }
  document.getElementById("padGhost").classList.toggle("hidden", !app.ghostOn);
  document.getElementById("dockPads").classList.toggle("with-ghost", app.ghostOn);
  const statusSubEl = document.getElementById("statusSub");
  if (statusSubEl) statusSubEl.textContent = t("statusSub", app.showCursor);

  const btnSd = document.getElementById("btnSuddenDeath");
  if (btnSd) {
    const sdOn = Boolean(app.suddenDeath);
    const sdTarget = document.getElementById("btnSuddenDeathText") || btnSd;
    sdTarget.textContent = t(sdOn ? "sdOn" : "sdOff");
    btnSd.classList.toggle("active", sdOn);
  }
  if (typeof syncAllDropdownBadges === "function") syncAllDropdownBadges();
  renderSdLivesHud(false);
  if (app.endlessMode) renderEndlessHud();

  for (const [id, on] of [
    ["btnInKey", app.keyOn],
    ["btnInAudio", app.audioOn],
    ["btnInMidi", app.midiOn],
  ]) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.classList.toggle("active", Boolean(on));
    el.setAttribute("aria-checked", on ? "true" : "false");
  }
  document.getElementById("audioBar").classList.toggle("hidden", !app.audioOn);

  syncJuiceUi();
  syncTransportButtons();
  renderRankedUi();
  notifyRoomChartChanged();
  renderFirstRunInputStrip();
}

function applyLanguage(lang) {
  if (!I18N[lang]) return;
  setCurLang(lang);
  try { localStorage.setItem("rhythm_practice_lang", lang); } catch (_) {}

  applyLanguageDom(lang);
  syncThemeButton();
  syncDrawerMidiStatus(midiIn.devices);
  syncSettingsInputContext();
  if (typeof syncDrillUi === "function") syncDrillUi();
  setPitchMsg("");
  syncTouchDock();
  if (typeof renderEditorUi === "function" && !document.getElementById("editorBar")?.classList.contains("hidden")) {
    renderEditorUi();
  }
  if (typeof tourState !== "undefined" && tourState.open) renderTourStep(false);
  if (audioIn.active) {
    populateChannelSelect(audioIn.channelCount);
    populateAudioDevices(audioIn.deviceId);
  }
  syncKeyCheckLanguage();
  if (app.state === "READY") setHitBadge(t("badgeWait"), "");

  if (app.lastResult) {
    const r = app.lastResult;
    drawDistribution(r.errs, r.hits, r.total, r.mean, r.sd, r.tight, r.sustainStats, r.extra);
  } else {
    const sumEl = document.getElementById("summaryLine");
    if (sumEl) {
      sumEl.textContent = t("summaryIdle");
      sumEl.classList.remove("hidden");
    }
  }

  for (const syncFn of [
    renderLog, syncGuideUi, () => syncResultsCardSummary(false), syncTourButtonsLanguage,
    syncRoomLanguage, syncEndlessLanguage, syncAchievementsLanguage, syncLeaderboardLanguage,
    syncDiagnosticsLanguage, syncFeedbackLanguage, syncAudioWizardLanguage, syncRankedLanguage,
    renderHomeUi, renderFocusDrillBanner, updateMeta,
  ]) {
    syncFn();
  }
  app.dirtyScore = true;
}


async function selectInputMode(mode) {
  const prevAudio = app.audioOn;
  const normalized = mode === "PAD" ? "KEY" : mode;
  if (mode === "PAD") app.showTouchDock = true;
  if (normalized === "MIDI") {
    if (app.midiOn && !app.keyOn && !app.audioOn) return true;
    const res = await startMidiInput();
    if (!res.ok) {
      setHitBadge(res.reason === "unsupported" ? t("midiUnsupported") : `MIDI: ${res.reason}`, "err");
      updateMeta();
      return false;
    }
    setHitBadge(res.devices.length ? t("midiConnected", res.devices[0]) : t("midiNoDevice"), res.devices.length ? "tight" : "warn");
    app.keyOn = false;
    app.audioOn = false;
    syncTouchDock();
    if (prevAudio) {
      stopAudioInput();
      onAudioBarShown();
    }
    app.inputMode = deriveInputMode();
    updateMeta();
    window.setTimeout(() => maybeOpenContextTour("audio_midi"), 320);
    return true;
  }

  if (app.midiOn) stopMidiInput();
  app.keyOn = (normalized === "KEY");
  app.audioOn = (normalized === "AUDIO");
  syncTouchDock();
  app.inputMode = deriveInputMode();
  updateMeta();
  if (app.audioOn && !prevAudio) {
    onAudioBarShown();
    await startAudioInput();
    window.setTimeout(() => maybeOpenContextTour("audio_midi"), 380);
  } else if (!app.audioOn && prevAudio) {
    stopAudioInput();
    onAudioBarShown();
  }
  return true;
}

const INPUT_MODE_ORDER = ["KEY", "AUDIO", "MIDI"];

async function cycleInputMode() {
  // Keyboard shortcut '/' cycles all 3 exclusive input modes: KEY(Key+Pad) -> AUDIO -> MIDI -> KEY
  const startIdx = Math.max(0, INPUT_MODE_ORDER.indexOf(app.inputMode));
  for (let step = 1; step <= INPUT_MODE_ORDER.length; step++) {
    const next = INPUT_MODE_ORDER[(startIdx + step) % INPUT_MODE_ORDER.length];
    if (await selectInputMode(next)) return;
  }
}

function setBpm(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) {
    syncBpmInputs(false);
    return;
  }
  abortActiveRunTracking("bpm");
  if (app.state === "CAL") stopCalibration(true);
  app.bpm = Math.max(40, Math.min(180, n));
  stopScheduledAudio();
  resetTargets();
  if (app.state === "COUNTIN" || app.state === "PLAY" || app.state === "DEMO") {
    app.state = "READY";
  }
  updateMeta();
  syncBpmInputs(false);
}


// -------------------------------------------------------------------------
// 6. Main Animation Loop (60 FPS UI + Fixed Metronome LED)
// -------------------------------------------------------------------------
const ledCore = document.getElementById("ledCore");
const statusMain = document.getElementById("statusMain");
const meterFill = document.getElementById("meterFill");
const meterTrack = document.getElementById("meterTrack");
const audioLevelText = document.getElementById("audioLevelText");
const scoreSvg = document.getElementById("scoreSvg");
const countinHintEl = document.getElementById("countinHint");

function resolveCountinHintText(showRoomCd, showRankedCd, showPlayNowNudge) {
  if (showRoomCd) return getRoomCountdownText();
  if (showRankedCd) return getRankedCountdownText();
  if (showPlayNowNudge) return t("countinHintPlayNow");
  if (app.pitchMode) return t("countinHintPitch");
  if (app.midiOn) return t("countinHintMidi");
  if (app.audioOn) return t("countinHintAudio");
  if (app.showTouchDock) return t("countinHintPad");
  return t("countinHintKey");
}

function frame() {
  try {
    frameBody();
  } catch (err) {
    console.error("[frame]", err);
  }
  requestAnimationFrame(frame);
}

function frameBody() {
  // Update live audio meter
  if (audioIn.active) {
    const pct = meterPct(audioIn.level);
    meterFill.style.width = `${pct.toFixed(1)}%`;
    meterFill.classList.toggle("hot", audioIn.level >= audioIn.threshold);
    meterTrack.classList.toggle("triggered", (performance.now() - audioIn.lastTriggerMs) < 120);
    if (audioIn.rawPeak > 0.0003) {
      const db = Math.max(-72, Math.round(20 * Math.log10(audioIn.rawPeak)));
      audioLevelText.textContent = `${db}dB (Ch${audioIn.hotChannel + 1})`;
    } else {
      audioLevelText.textContent = t("levelSilent");
    }
    if (isSettingsDrawerOpen()) {
      const srcPitch = document.getElementById("audioPitchReadout");
      const dstPitch = document.getElementById("drawerAudioPitch");
      if (srcPitch && dstPitch && dstPitch.textContent !== srcPitch.textContent) {
        dstPitch.textContent = srcPitch.textContent;
        dstPitch.classList.toggle("has-pitch", srcPitch.classList.contains("has-pitch"));
      }
    }
  } else {
    meterFill.style.width = "0%";
    meterFill.classList.remove("hot");
    meterTrack.classList.remove("triggered");
    audioLevelText.textContent = t("levelOff");
  }

  // Update run timing & LED
  let ledClass = "led-core";
  let endlessFrameInfo = null;
  if (app.state === "CAL" && getAudioCtx()) {
    const elapsed = getAudioCtx().currentTime - calState.startAudioT;
    const endT = (calState.totalClicks - 1) * calState.beatSec + 0.34;
    const dots = document.querySelectorAll("#calDots .cal-dot");
    if (elapsed < 0) {
      statusMain.textContent = t("statusGetReady");
    } else {
      const clickIdx = Math.floor(elapsed / calState.beatSec);
      const phase = elapsed - clickIdx * calState.beatSec;
      const flashDur = Math.min(0.13, calState.beatSec * 0.30);
      const curBeat = Math.min(calState.totalClicks, clickIdx + 1);
      statusMain.textContent = t("calStatus", curBeat, calState.totalClicks);
      dots.forEach((d, i) => d.classList.toggle("active", i === clickIdx));
      if (clickIdx >= 0 && clickIdx < calState.totalClicks && phase < flashDur) {
        ledClass = clickIdx % 4 === 0 ? "led-core beat1" : "led-core beatn";
      }
    }
    if (elapsed >= endT) {
      finishCalibration();
    }
  } else if ((app.state === "COUNTIN" || app.state === "PLAY" || app.state === "DEMO") && getAudioCtx()) {
    const now = getAudioCtx().currentTime;
    const elapsed = now - app.startAudioT;
    const ts = getTimeSig();
    const isEndlessRun = Boolean(app.endlessMode && app.state !== "DEMO");
    const refBpm = isEndlessRun ? (endlessState.baseBpm || app.bpm) : app.bpm;
    const clickSec = ts.clickSec(refBpm);
    const tickSec = clickSec / ts.clickTicks;
    const countIn = ts.countInClicks * clickSec;
    const win = hitWindowSec();
    const activeNumBars = (app.phrase && app.phrase.bars ? app.phrase.bars.length : app.numBars);
    const crSched = (!isEndlessRun && app.state !== "DEMO" && app.crSchedule) ? app.crSchedule : null;
    const totalClicks = ts.countInClicks + (crSched ? crSched.totalTimelineBars : activeNumBars) * ts.clicksPerBar;
    const endT = crSched
      ? (crSched.totalPlaySec + win)
      : (countIn + (activeNumBars * ts.barTicks) * tickSec + win);

    if (app.state === "COUNTIN" && elapsed >= countIn) {
      app.state = "PLAY";
      if (app.blindGrade && !crSched) setHitBadge(t("badgeBlindPlay"), "");
    }

    let crFrameInfo = null;
    if (crSched && (app.state === "COUNTIN" || app.state === "PLAY")) {
      crFrameInfo = getCallResponsePhaseAt(crSched, elapsed);
      let crChanged = false;
      for (const ch of crSched.chunks) {
        if (elapsed >= ch.respEndSec && ch.endBar > app.crRevealedUntilBar) {
          app.crRevealedUntilBar = ch.endBar;
          crChanged = true;
        }
      }
      if (crFrameInfo.phase !== app.crActivePhase || crFrameInfo.chunkIdx !== app.crActiveChunkIdx) {
        app.crActivePhase = crFrameInfo.phase;
        app.crActiveChunkIdx = crFrameInfo.chunkIdx;
        crChanged = true;
        const totCh = crSched.chunks.length;
        if (crFrameInfo.phase === "CALL") {
          setHitBadge(t("crBadgeListen", crFrameInfo.chunkIdx + 1, totCh) || `🎧 듣기 (${crFrameInfo.chunkIdx + 1}/${totCh})`, "cr-listen");
        } else if (crFrameInfo.phase === "RESPONSE") {
          setHitBadge(t("crBadgePlay", crFrameInfo.chunkIdx + 1, totCh) || `🎸 따라 치기 (${crFrameInfo.chunkIdx + 1}/${totCh})`, "cr-play");
        }
      }
      if (crChanged) app.dirtyScore = true;
    }

    if (isEndlessRun && app.state === "PLAY") {
      endlessFrameInfo = stepEndlessFrame(elapsed);
    }

    if (app.state === "COUNTIN" || app.state === "PLAY") {
      let changed = false;
      for (const tgt of app.phrase.targets) {
        if (!tgt.hit && !tgt.missed && elapsed > tgt.timeSec + win) {
          tgt.missed = true;
          changed = true;
          onJuiceMiss();
          onEndlessMiss();
        }
      }
      for (const rst of (app.phrase.rests || [])) {
        if (app.endlessMode && rst.error && !rst.hpCounted) {
          rst.hpCounted = true;
          onEndlessRestError();
        }
        if (!rst.error && !rst.checked && elapsed >= rst.endSec) {
          rst.checked = true;
          if (evaluateRestCompletion(rst)) {
            rst.passed = true;
            changed = true;
            onEndlessRestPassed();
          }
        }
      }
      if (changed) {
        if (!app.blindGrade) app.dirtyScore = true;
        pushLiveRoomProgress();
      }
      if (app.state === "PLAY" && app.midiOn) {
        updateMidiSustainAndRests(elapsed);
      }
      if (app.state === "PLAY" && (app.keyOn || app.showTouchDock)) {
        updateKeySustainAndRests(elapsed);
      }
      if (app.state === "PLAY" && rankedState.activeGhost) {
        updateLiveGhostHud(elapsed);
      }
      checkSuddenDeathProgress();
    }

    const clickIdxNow = elapsed >= 0 ? Math.floor(elapsed / clickSec) : -1;
    const tlBarNow = clickIdxNow >= ts.countInClicks ? Math.floor((clickIdxNow - ts.countInClicks) / ts.clicksPerBar) : -1;
    const inGapMuteNow = endlessFrameInfo
      ? endlessFrameInfo.inGapMute
      : ((app.state === "PLAY" && app.gapClick !== "OFF" && tlBarNow >= 0)
        && (!crSched || !isTimelineBarInCall(crSched, tlBarNow))
        && isGapBar(tlBarNow, app.gapClick));

    if (elapsed < 0) {
      statusMain.textContent = t("statusGetReady");
    } else if (elapsed < countIn) {
      const ciBeat = Math.min(ts.countInClicks, Math.floor(elapsed / clickSec) + 1);
      statusMain.textContent = t("statusCountIn", ciBeat, ts.countInClicks);
    } else if (app.state === "DEMO") {
      statusMain.textContent = t("statusDemo");
    } else if (crFrameInfo && crFrameInfo.phase === "CALL") {
      statusMain.textContent = t("crStatusListen", crFrameInfo.chunkIdx + 1, crSched.chunks.length) || `🎧 듣기 · Call ${crFrameInfo.chunkIdx + 1}/${crSched.chunks.length}`;
    } else if (crFrameInfo && crFrameInfo.phase === "RESPONSE") {
      statusMain.textContent = t("crStatusPlay", crFrameInfo.chunkIdx + 1, crSched.chunks.length) || `🎸 따라 치기 · Response ${crFrameInfo.chunkIdx + 1}/${crSched.chunks.length}`;
    } else if (inGapMuteNow) {
      statusMain.textContent = t("statusGapMute");
    } else {
      statusMain.textContent = t("statusPlay");
    }

    if (elapsed >= 0) {
      if (endlessFrameInfo) {
        const flashDur = Math.min(0.13, endlessFrameInfo.clickSec * 0.32);
        if (app.soundOn && !endlessFrameInfo.inGapMute && endlessFrameInfo.phase < flashDur) {
          ledClass = endlessFrameInfo.clickInBar === 0 ? "led-core beat1" : "led-core beatn";
        }
      } else {
        const clickIdx = clickIdxNow;
        const phase = elapsed - clickIdx * clickSec;
        const flashDur = Math.min(0.13, clickSec * 0.32);
        const ledLimit = (app.soundOn || app.state === "DEMO" || Boolean(crSched)) ? totalClicks : ts.countInClicks;
        const crPlaySilentLed = Boolean(crSched && !app.soundOn && tlBarNow >= 0 && !isTimelineBarInCall(crSched, tlBarNow));
        if (clickIdx >= 0 && clickIdx < ledLimit && phase < flashDur && !inGapMuteNow && !crPlaySilentLed) {
          const pos = clickIdx < ts.countInClicks ? clickIdx : (clickIdx - ts.countInClicks) % ts.clicksPerBar;
          ledClass = pos === 0 ? "led-core beat1" : "led-core beatn";
        }
      }
    }

    if (!isEndlessRun && elapsed >= endT) {
      if (app.state === "DEMO") {
        stopScheduledAudio();
        app.state = "READY";
        setHitBadge(t("badgeWait"), "");
        syncTransportButtons();
      } else {
        finalizeRun();
      }
    }
  } else if (isRoomCountingDown()) {
    statusMain.textContent = getRoomCountdownText();
  } else if (isRankedCountdown()) {
    statusMain.textContent = getRankedCountdownText();
  } else if (app.state === "READY") {
    statusMain.textContent = isPitchFreeActive() ? t("statusPitchFree") : t("statusReady");
  } else if (app.state === "DONE") {
    statusMain.textContent = app.suddenDeathOut ? t("sdStatusOut") : t("statusDone");
  }

  if (ledCore.className !== ledClass) ledCore.className = ledClass;

  if (countinHintEl) {
    const showRoomCd = isRoomCountingDown();
    const showRankedCd = isRankedCountdown();
    const tsHint = getTimeSig();
    const countInSecHint = tsHint.countInClicks * tsHint.clickSec(app.bpm);
    const playElapsedHint = (app.state === "PLAY" && getAudioCtx())
      ? (getAudioCtx().currentTime - app.startAudioT - countInSecHint)
      : -1;
    const anyHitYet = Boolean(app.phrase && app.phrase.targets && app.phrase.targets.some(tg => tg.hit));
    const showPlayNowNudge = app.state === "PLAY" && !app.showCursor && !anyHitYet && !isPitchFreeActive()
      && !app.crSchedule
      && playElapsedHint >= 0 && playElapsedHint < tsHint.clickSec(app.bpm) * 2.2;
    const showHint = showRoomCd || showRankedCd || app.state === "COUNTIN" || showPlayNowNudge;
    if (showHint) {
      const hintTxt = resolveCountinHintText(showRoomCd, showRankedCd, showPlayNowNudge);
      if (countinHintEl.textContent !== hintTxt) countinHintEl.textContent = hintTxt;
      countinHintEl.classList.toggle("play-now", showPlayNowNudge);
      if (countinHintEl.classList.contains("hidden")) countinHintEl.classList.remove("hidden");
    } else if (!countinHintEl.classList.contains("hidden")) {
      countinHintEl.classList.add("hidden");
      countinHintEl.classList.remove("play-now");
    }
  }

  if (app.dirtyScore) {
    renderScore(scoreSvg, app.phrase);
    app.dirtyScore = false;
  }

  // Optional beginner guide cursor (60 FPS lightweight SVG attribute update, default OFF)
  const cursorEl = document.getElementById("scoreCursor");
  if (cursorEl) {
    let showNow = false;
    if (app.showCursor && (app.state === "PLAY" || app.state === "DEMO") && getAudioCtx() && app.scoreLayout) {
      let bIdx = -1, tickInBar = 0;
      if (endlessFrameInfo) {
        bIdx = endlessFrameInfo.localBar;
        tickInBar = endlessFrameInfo.tickInBar;
      } else if (app.crSchedule && app.state === "PLAY") {
        const crCur = getCallResponsePhaseAt(app.crSchedule, getAudioCtx().currentTime - app.startAudioT);
        if ((crCur.phase === "CALL" || crCur.phase === "RESPONSE") && crCur.barIdx >= 0) {
          bIdx = crCur.barIdx;
          tickInBar = crCur.tickInBar;
        }
      } else {
        const ts = getTimeSig();
        const clickSec = ts.clickSec(app.bpm);
        const tickSec = clickSec / ts.clickTicks;
        const countIn = ts.countInClicks * clickSec;
        const playElapsed = (getAudioCtx().currentTime - app.startAudioT) - countIn;
        const totalTicks = (app.phrase && app.phrase.bars ? app.phrase.bars.length : app.numBars) * ts.barTicks;
        const curTick = playElapsed / tickSec;
        if (curTick >= 0 && curTick < totalTicks) {
          bIdx = Math.floor(curTick / ts.barTicks);
          tickInBar = curTick - bIdx * ts.barTicks;
        }
      }
      if (bIdx >= 0) {
        const lay = app.scoreLayout.barLayouts[bIdx];
        if (lay) {
          const cx = lay.tickX ? lay.tickX(tickInBar) : (lay.barX0 + lay.innerPadL + (tickInBar / lay.barTicks) * lay.innerW);
          cursorEl.setAttribute("x1", cx.toFixed(1));
          cursorEl.setAttribute("x2", cx.toFixed(1));
          cursorEl.setAttribute("y1", String(lay.staffTop - 22));
          cursorEl.setAttribute("y2", String(lay.staffTop + 48));
          cursorEl.setAttribute("visibility", "visible");
          showNow = true;
        }
      }
    }
    if (!showNow && cursorEl.getAttribute("visibility") !== "hidden") {
      cursorEl.setAttribute("visibility", "hidden");
    }
  }

  // Special Training BETA: Look-ahead Fade-out (60 FPS lightweight SVG opacity toggle)
  if (!app.crSchedule && app.fadeBeats > 0 && (app.state === "COUNTIN" || app.state === "PLAY") && getAudioCtx()) {
    const ts = getTimeSig();
    const clickSec = ts.clickSec(app.bpm);
    const tickSec = clickSec / ts.clickTicks;
    const countIn = ts.countInClicks * clickSec;
    const playElapsed = (getAudioCtx().currentTime - app.startAudioT) - countIn;
    const curTick = playElapsed / tickSec;
    const fadeThresholdTick = curTick + app.fadeBeats * ts.clickTicks;
    const nodes = scoreSvg.querySelectorAll(".beat-fade");
    for (const n of nodes) {
      const fTick = Number(n.dataset.fadeTick);
      if (fTick <= fadeThresholdTick) {
        if (!n.classList.contains("faded")) n.classList.add("faded");
      } else if (n.classList.contains("faded")) {
        n.classList.remove("faded");
      }
    }
  } else if (scoreSvg.querySelector(".beat-fade.faded")) {
    clearFadeOutClasses();
  }
}

// -------------------------------------------------------------------------
// 7. Wire Controls & Keyboard Shortcuts
// -------------------------------------------------------------------------
function handleMainStartAction() {
  if (tryStartRoomRoundFromMain()) return;
  if (isRankedLocked()) {
    setHitBadge(t("rankedLockedMsg"), "warn");
    return;
  }
  // Hands-free Ranked Match start: when Ranked drawer is open (ready or after a Ranked match),
  // Enter / A / Start button launches the next Ranked Match directly without needing the mouse!
  // Close the Ranked drawer (✕ or 🎵 일반 연습) or press N anytime to return to normal unrated practice.
  if (isRankedLobbyReadyForStart()) {
    startRankedMatch();
    return;
  }
  startRun(false);
}
function handleMainStopAction() {
  if (isRoomPlaying()) {
    setHitBadge(t("roomLockedPlaying"), "warn");
    return;
  }
  if (isRoomGuest()) {
    setHitBadge(t("roomHostOnlyStart"), "warn");
    return;
  }
  if (isOfficialRankedActiveNow()) {
    const now = Date.now();
    if (now >= rankedForfeitConfirmUntil) {
      rankedForfeitConfirmUntil = now + 3000;
      if (rankedForfeitConfirmTimer) window.clearTimeout(rankedForfeitConfirmTimer);
      rankedForfeitConfirmTimer = window.setTimeout(() => {
        clearRankedForfeitConfirm();
        syncTransportButtons();
      }, 3050);
      setHitBadge(t("rankedForfeitConfirmBadge"), "warn");
      syncTransportButtons();
      return;
    }
    clearRankedForfeitConfirm();
  }
  stopRun();
}
function handleMainNewAction() {
  if (isRoomGuest()) {
    setHitBadge(t("roomHostOnlyStart"), "warn");
    return;
  }
  if (isRoomPlaying() || isRankedLocked()) return;
  // Pressing N / New Score smoothly exits the Ranked lobby into normal unrated practice (keeps Google login!)
  if (rankedState.open) toggleRankedBar(false);
  newPhrase();
}
function handleMainDemoAction() {
  if (isRoomGuest()) {
    setHitBadge(t("roomHostOnlyStart"), "warn");
    return;
  }
  if (isRoomPlaying() || isRankedLocked()) {
    if (isRankedLocked()) setHitBadge(t("rankedLockedMsg"), "warn");
    return;
  }
  startRun(true);
}
function bootInitialScore() {
  const params = new URLSearchParams(location.search || "");
  if (applySeedQueryParams(params)) return;
  app.phrase = generatePhrase(app.numBars, app.level, app.tripletMode, app.timeSig, null, app.staccatoOn, app.ghostOn);
  applyPitchToCurrentPhrase();
  resetTargets();
}

// Wire cross-module callbacks cleanly before Boot
initPlayGrading({ setHitBadge });
let debugRunFinalizedHook = () => {};
initRunFinalize({
  setHitBadge,
  syncTransportButtons,
  resetTargets,
  updateMeta,
  startRun,
  onDebugRunFinalized: () => debugRunFinalizedHook(),
});
initPracticeControls({
  handleMainStartAction,
  handleMainStopAction,
  handleMainNewAction,
  handleMainDemoAction,
  setBpm,
  newPhrase,
  updateMeta,
  setHitBadge,
  selectInputMode,
  applyLanguage,
  loadDailyChallenge,
});
initToolbarMenus();
initDrills({
  updateMeta,
  newPhrase,
  onUiChange: () => syncToolsMenuBadge(),
  onResetTargets: () => { if (app.state === "READY" || app.state === "DONE") resetTargets(); },
});
initCalibration({
  abortActiveRunTracking,
  resetTargets,
  setHitBadge,
  syncTransportButtons,
  onUiChange: () => syncToolsMenuBadge(),
});
initPitchUi({
  resetTargets,
  stopRun,
  updateMeta,
  setHitBadge,
  handleHit,
  closeKeySustain,
  closeKeyStaccato,
  recordCalibrationTap,
  onEditorPitchKey: assignPitchToEditorNote,
  onPitchFreeEnabled: () => {
    if (app.endlessMode) setEndlessMode(false);
  },
  onPitchFreeComplete: (pitchRes) => {
    if (!pitchRes || !pitchRes.pitchCount) return;
    const allowTri = tripletsAllowed(app.level, getTimeSig());
    const effTri = allowTri ? app.tripletMode : 0;
    const lvFlagsSnap = `${effTri === 2 ? "T2" : (effTri === 1 ? "T1" : "")}${app.staccatoOn ? "S" : ""}${app.ghostOn ? "G" : ""}`;
    app.lastResult = {
      hits: pitchRes.firstTryOk,
      total: pitchRes.pitchCount,
      tight: pitchRes.firstTryOk,
      mean: 0,
      sd: 0,
      extra: pitchRes.mistakes,
      keyExtra: 0,
      audioExtra: 0,
      inputMode: app.inputMode,
      errs: [],
      sustainStats: { total: 0, ok: 0, short: 0, long: 0, restErrs: 0 },
      pitchStats: {
        hits: pitchRes.firstTryOk,
        total: pitchRes.pitchCount,
        earned: pitchRes.score,
        max: pitchRes.maxScore,
      },
      pitchFreeOnly: true,
      score: pitchRes.score,
      maxScore: pitchRes.maxScore,
      noteGrades: pitchRes.noteGrades,
      snap: {
        timeSig: app.timeSig,
        numBars: app.numBars,
        bpm: app.bpm,
        level: app.level,
        lvFlags: lvFlagsSnap,
        mods: `${app.inputMode === "AUDIO" ? "AUD" : app.inputMode} · Pitch Free`,
        dailyDate: null,
        dailyPlus: false,
        customMode: app.customMode,
        seedCode: currentFullSeedCode(),
        shareUrl: buildShareUrl(),
        streak: 0,
        rankedTier: getRankedSummaryForCard(),
      },
    };
    const rank = computeScoreRank(app.lastResult);
    app.runTrackOpen = false;
    trackPracticeComplete(app, {
      rank: rank.grade,
      acc: pitchRes.firstTryPct,
      durationSec: Math.max(1, app.numBars * 4),
      mode: "pitch_free",
      auth: isOfficialRankedSignedIn() ? "user" : "guest",
    });
    evaluatePitchFreeAchievements({
      hits: pitchRes.firstTryOk,
      total: pitchRes.pitchCount,
      wrongCount: pitchRes.mistakes,
      pitchKey: (app.phrase && app.phrase.pitchMeta && app.phrase.pitchMeta.key) || app.pitchKey || "",
      inputMode: app.inputMode,
      usedSources: [...app.runInputSources],
      timeSig: app.timeSig,
      isNightTheme: document.documentElement.dataset.theme === "night",
      customMode: app.customMode,
      demoPlays: app.demoPlaysOnPhrase || 0,
    });
    app.history.unshift({
      take: app.takeId++,
      lv: app.level,
      ts: app.timeSig,
      bars: app.numBars,
      triplets: effTri > 0,
      tripletMode: effTri,
      staccato: app.staccatoOn,
      ghost: app.ghostOn,
      bpm: app.bpm,
      mode: app.inputMode,
      soundOn: false,
      showBeatNums: app.showBeatNums,
      showCursor: false,
      blindGrade: false,
      gapClick: "OFF",
      fadeBeats: 0,
      daily: false,
      dailyPlus: false,
      dailyDate: null,
      custom: app.customMode,
      pitchFree: true,
      fullSeed: app.customMode ? (app.phrase.customCode || "") : currentFullSeedCode(),
      rank: rank.grade,
      rankCls: rank.cls,
      score: pitchRes.score,
      maxScore: pitchRes.maxScore,
      ptsPerBar: Math.round(pitchRes.score / Math.max(1, app.numBars)),
      hits: pitchRes.firstTryOk,
      total: pitchRes.pitchCount,
      acc: pitchRes.firstTryPct,
      tight: pitchRes.firstTryOk,
      mean: 0,
      sd: 0,
      extra: pitchRes.mistakes,
      restErrs: 0,
      susTotal: 0,
      susOk: 0,
    });
    if (app.history.length > 12) app.history.pop();
    try { localStorage.setItem("rhythm_practice_history_v1", JSON.stringify(app.history)); } catch (_) {}

    resetJuiceCombo();
    drawDistribution([], pitchRes.firstTryOk, pitchRes.pitchCount, 0, 0, pitchRes.firstTryOk, null, pitchRes.mistakes);
    const rankEl = document.getElementById("rankBadge");
    rankEl.textContent = rank.grade;
    rankEl.className = `rank-pill ${rank.cls}`;
    celebrateRankReveal(rankEl, rank.grade);
    const scoreEl = document.getElementById("scoreBadge");
    animateScoreRollup(scoreEl, pitchRes.score, (val) => `🎼 ${val.toLocaleString()} / ${pitchRes.maxScore.toLocaleString()}`);
    scoreEl.title = `Pitch-Only Free Tempo (${pitchRes.pct.toFixed(1)}%) · First-try ${pitchRes.firstTryOk}/${pitchRes.pitchCount} · Mistakes ${pitchRes.mistakes}`;
    scoreEl.classList.remove("hidden");
    const openLbBtn = document.getElementById("btnOpenLbFromResult");
    if (openLbBtn) openLbBtn.classList.add("hidden");
    const ghostBtn = document.getElementById("btnShareGhost");
    if (ghostBtn) ghostBtn.classList.add("hidden");
    document.getElementById("btnShareResult").classList.remove("hidden");
    document.getElementById("btnBragCard").classList.remove("hidden");
    setResultCurriculumBadge(null);
    renderLog();
    showResultCard(false);
    scheduleCloudSavePush(1400);
  },
  onUiChange: () => syncToolsMenuBadge(),
});
initResultsUi({
  loadDailyChallenge,
  loadCustomFromInput,
  applyFullSeedObj,
  setHitBadge,
  onNextScore: handleMainNewAction,
  onRetryScore: handleMainStartAction,
  onZeroRetryKey: async () => {
    hideResultCard();
    app.showCursor = true;
    await selectInputMode("KEY");
    updateMeta();
    handleMainStartAction();
  },
  onZeroSwitchAudio: async () => {
    hideResultCard();
    await selectInputMode("AUDIO");
  },
  onZeroSwitchMidi: async () => {
    hideResultCard();
    await selectInputMode("MIDI");
  },
  onOpenLeaderboard: () => {
    const qs = new URLSearchParams({ tab: "leaderboard" });
    if (app.lastResult && app.lastResult.rankedLeague) {
      qs.set("sub", "ranked");
      qs.set("league", app.lastResult.rankedLeague);
    } else {
      const targetTab = app.endlessMode
        ? (app.suddenDeath ? "endless_sd3" : "endless")
        : (app.dailyDate ? (app.dailyPlus ? "dailyplus" : "daily") : "daily");
      qs.set("sub", targetTab);
      if (app.dailyDate) qs.set("date", app.dailyDate);
    }
    location.href = `stats.html?${qs.toString()}`;
  },
});
initKeyboard({
  PITCH_KEY_MAP,
  PITCH_TOP_ROW_SWALLOW,
  triggerPitchPianoKey,
  releasePitchPianoKey,
  clearAllPitchPianoVoices,
  closeTour,
  nextTourStep,
  prevTourStep,
  recordCalibrationTap,
  handleHit,
  closeKeySustain,
  closeKeyStaccato,
  isRoomCountingDown,
  isRankedCountdown,
  handleMainStartAction,
  handleMainStopAction,
  handleMainNewAction,
  handleMainDemoAction,
  setBpm,
  setLevel,
  updateMeta,
  newPhrase,
  setHitBadge,
  cycleInputMode,
  syncThreshold,
  syncLatency,
  isSettingsOpen: isSettingsDrawerOpen,
  closeSettings: () => setSettingsDrawerOpen(false),
  hideResultCard,
  onHomeEnter: () => {
    const cur = getCurriculumStatus();
    setAppView("practice");
    enterContinuePractice(cur.activeLv);
  },
});

registerAudioInCallbacks({ handleHit, handlePitchFreeStep, recordCalibrationTap, setHitBadge });
registerMidiCallbacks({
  onNoteOn: handleMidiNoteOn,
  onNoteOff: handleMidiNoteOff,
  onAllNotesOff: handleMidiAllNotesOff,
  onStatusChange: (devices) => {
    const btn = document.getElementById("btnInMidi");
    if (btn) {
      btn.title = devices.length
        ? `MIDI: ${devices.join(", ")}`
        : (midiIn.supported ? "USB MIDI (Web MIDI)" : t("midiUnsupported"));
    }
    syncDrawerMidiStatus(devices);
  },
});
initEditor({
  stopRun,
  resetTargets,
  updateMeta,
  setHitBadge,
  loadDailyChallenge,
  newPhrase,
  syncPitchUi,
  playDemo: () => startRun(true),
  startPlay: () => startRun(false),
  applyPitchIfNeeded: () => {
    if (app.pitchMode) applyPitchToCurrentPhrase(false);
  },
});
initTour({
  stopRun,
  applyLanguage,
  getTimingThresholds,
  onHelpPopoverChange: invalidateKbdCache,
  onHelpExplored: (key) => recordHelpExplored(key),
  isBusy: () => {
    if (isSettingsDrawerOpen()) return true;
    if (isRoomActive() || isRoomPlaying()) return true;
    if (isRankedLocked() || isOfficialRankedActiveNow() || rankedState.active) return true;
    const aw = document.getElementById("audioWizard");
    if (aw && !aw.classList.contains("hidden")) return true;
    return false;
  },
});
document.getElementById("btnPitchBeta")?.addEventListener("click", () => {
  window.setTimeout(() => {
    const pBar = document.getElementById("pitchBar");
    if (pBar && !pBar.classList.contains("hidden")) maybeOpenContextTour("pitch");
  }, 260);
});
document.getElementById("btnRanked")?.addEventListener("click", () => {
  window.setTimeout(() => {
    const rBar = document.getElementById("rankedBar");
    if (rBar && !rBar.classList.contains("hidden")) maybeOpenContextTour("ranked");
  }, 260);
});

// Boot
if (location.protocol !== "file:" && location.href.endsWith("#") && !location.hash) {
  try { history.replaceState(null, "", `${location.pathname}${location.search}`); } catch (_) {}
}
trackCleanPageView();
const bootParams = new URLSearchParams(location.search || "");
const enableAudioDebug = bootParams.get("debugAudio") === "1"
  || ["localhost", "127.0.0.1", ""].includes(location.hostname);
if (enableAudioDebug) {
  import("./audio-debug.js?v=20261204h").then((mod) => {
    debugRunFinalizedHook = mod.onDebugRunFinalized;
    mod.initAudioDebug({
      prepareAudioModeForDebug: () => {
        if (app.midiOn) stopMidiInput();
        app.keyOn = false;
        app.audioOn = true;
        syncTouchDock();
        app.inputMode = deriveInputMode();
        updateMeta();
      },
      startRunForDebug: async () => startRun(false),
      stopRun: () => stopRun(false),
      syncLatency,
      setHitBadge,
    });
  }).catch(() => {});
}
const arrivedViaSharedLink = ["seed", "daily", "dailyplus", "custom", "room", "ghost", "focus_lv"].some(k => bootParams.has(k));
if (bootParams.has("ref")) {
  trackRefVisit(bootParams.get("ref"));
}
window.addEventListener("pagehide", () => abortActiveRunTracking("unload"));
bootInitialScore();
syncGain(2);
syncThreshold(16);
let savedKeyLat = 0, savedAudLat = 25, savedClickVol = 100;
try {
  const k = localStorage.getItem("rhythm_practice_key_lat");
  const a = localStorage.getItem("rhythm_practice_aud_lat");
  const cv = localStorage.getItem("rhythm_practice_click_vol");
  if (k !== null && Number.isFinite(Number(k))) savedKeyLat = Number(k);
  if (a !== null && Number.isFinite(Number(a))) savedAudLat = Number(a);
  if (cv !== null && Number.isFinite(Number(cv))) savedClickVol = Number(cv);
} catch (_) {}
syncKeyLatency(savedKeyLat);
syncLatency(savedAudLat);
syncClickVol(savedClickVol, false);
// Restore persisted recent practice log (leaderboard-ready history)
try {
  const rawHist = localStorage.getItem("rhythm_practice_history_v1");
  if (rawHist) {
    const parsed = JSON.parse(rawHist);
    if (Array.isArray(parsed) && parsed.length) {
      app.history = parsed.slice(0, 12);
      const maxTake = app.history.reduce((m, h) => Math.max(m, Number(h.take) || 0), 0);
      if (maxTake >= app.takeId) app.takeId = maxTake + 1;
    }
  }
} catch (_) {}
initIntroCursorState(app.history.length);
document.getElementById("btnFirstInKey")?.addEventListener("click", async (e) => {
  e.currentTarget.blur();
  await selectInputMode("KEY");
  setHitBadge(t("readyKeyTestBadge") || "✓ 키 입력 OK! Enter 또는 ▶ 시작을 누르세요", "tight");
});
document.getElementById("btnFirstInAudio")?.addEventListener("click", async (e) => {
  e.currentTarget.blur();
  await selectInputMode("AUDIO");
});
document.getElementById("btnFirstInMidi")?.addEventListener("click", async (e) => {
  e.currentTarget.blur();
  await selectInputMode("MIDI");
});
document.getElementById("btnFirstStripClose")?.addEventListener("click", (e) => {
  e.currentTarget.blur();
  app.firstRunStripDismissed = true;
  renderFirstRunInputStrip();
});
syncTouchDock();
drawDistribution([], 0, 0, 0, 0, 0);
applyLanguage(getCurLang());
initRoom({
  applyRoomChart: (chart) => {
    if (!chart) return;
    if (chart.opts && typeof chart.opts === "object") {
      if (typeof chart.opts.soundOn === "boolean") app.soundOn = chart.opts.soundOn;
      if (typeof chart.opts.showBeatNums === "boolean") app.showBeatNums = chart.opts.showBeatNums;
      if (typeof chart.opts.showCursor === "boolean") app.showCursor = chart.opts.showCursor;
      if (typeof chart.opts.blindGrade === "boolean") app.blindGrade = chart.opts.blindGrade;
      if (typeof chart.opts.suddenDeath === "boolean") app.suddenDeath = chart.opts.suddenDeath;
      if (typeof chart.opts.gapClick === "string") app.gapClick = chart.opts.gapClick;
      if (Number.isFinite(Number(chart.opts.fadeBeats))) app.fadeBeats = Number(chart.opts.fadeBeats);
    }
    if (chart.customCode) {
      if (Number.isFinite(Number(chart.bpm))) {
        app.bpm = Math.max(40, Math.min(180, Math.round(Number(chart.bpm))));
      }
      loadCustomFromInput(chart.customCode);
    } else if (chart.seedCode) {
      const cfg = decodeFullSeedCode(chart.seedCode);
      if (cfg) applyFullSeedObj(cfg);
    }
    app.dirtyScore = true;
    syncDrillUi();
    updateMeta();
  },
  setRoomEndlessMode: (enabled, streamSeed) => {
    setEndlessStreamSeed(streamSeed);
    if (Boolean(enabled) !== app.endlessMode) {
      setEndlessMode(Boolean(enabled));
    } else if (enabled) {
      buildEndlessPreviewPhrase();
    }
    renderSdLivesHud(false);
  },
  triggerRoomStart: (endlessSeed = null) => {
    setEndlessStreamSeed(endlessSeed);
    startRun(false);
  },
  unlockAudio: () => ensureAudioCtx(),
  isAudioRunning: () => isAudioCtxRunning(),
  playCountdownBeep: (sec) => {
    const ctx = ensureAudioCtx();
    if (ctx && app.clickVol > 0) {
      scheduleClick(ctx, ctx.currentTime + 0.01, sec === 1 ? 1046.5 : 659.25, 0.18);
    }
  },
  onRoomFinish: (info) => evaluateRoomFinishAchievements(info),
  onRoomEvent: (ev) => evaluateRoomEventAchievement(ev),
  onRoomStateChange: () => {
    syncTransportButtons();
    renderSdLivesHud(false);
  },
  stopRun: () => stopRun(true),
  newPhrase,
  setHitBadge,
  updateMeta,
});

// Automatically unlock Web Audio on ANY first user click/tap/keypress so room guests always hear countdown & metronome
const unlockAudioOnFirstGesture = () => {
  if (!isAudioCtxRunning()) {
    ensureAudioCtx();
    refreshRoomAudioBanner();
  }
};
window.addEventListener("pointerdown", unlockAudioOnFirstGesture, { capture: true, passive: true });
window.addEventListener("touchstart", unlockAudioOnFirstGesture, { capture: true, passive: true });
window.addEventListener("touchend", unlockAudioOnFirstGesture, { capture: true, passive: true });
window.addEventListener("click", unlockAudioOnFirstGesture, { capture: true, passive: true });
window.addEventListener("keydown", unlockAudioOnFirstGesture, { capture: true, passive: true });
onAudioStateChange(() => refreshRoomAudioBanner());
initEndless({
  onGameOver: finalizeEndlessGameOver,
  onHudUpdate: (es) => {
    const tot = es.totalHits + es.totalMissed;
    notifyRoomEndlessProgress({
      survivedBars: es.survivedBars,
      hp: es.hp,
      combo: es.combo,
      hits: es.totalHits,
      total: tot,
      acc: tot ? (es.totalHits / tot) * 100 : 100,
      tight: es.totalTight,
    });
  },
  setHitBadge,
  updateMeta,
  stopRun,
  newPhrase,
});
function reloadAllProgressAfterRestore() {
  try {
    const rawHist = localStorage.getItem("rhythm_practice_history_v1");
    if (rawHist) {
      const parsed = JSON.parse(rawHist);
      if (Array.isArray(parsed)) app.history = parsed.slice(0, 20);
    } else {
      app.history = [];
    }
  } catch (_) {}
  reloadAchievementsFromStorage();
  reloadDiagnosticsFromStorage();
  reloadEndlessBestFromStorage();
  syncDrillUi();
  renderLog();
  loadRankedState();
  renderRankedUi();
  updateMeta();
}

initAchievements({
  onUiChange: () => syncToolsMenuBadge(),
  playUnlockChime: () => {
    const ctx = ensureAudioCtx();
    if (ctx && app.clickVol > 0) {
      const t0 = ctx.currentTime + 0.02;
      scheduleClick(ctx, t0, 880, 0.18);
      scheduleClick(ctx, t0 + 0.11, 1318.51, 0.22);
    }
  },
  onProgressChanged: () => scheduleCloudSavePush(1800),
});
// Track real user setting/audio/calibration adjustments for the hidden 'setting_tweaker' mission
for (const panelId of ["settingsDrawer", "audioBar", "calBar"]) {
  const panel = document.getElementById(panelId);
  if (!panel) continue;
  panel.addEventListener("change", (e) => {
    if (e.isTrusted) recordSettingTweak();
  });
  panel.addEventListener("click", (e) => {
    if (!e.isTrusted) return;
    const btn = e.target.closest("button");
    if (!btn || btn.id === "btnSettingsClose" || btn.classList.contains("help-q-btn")) return;
    if (panelId === "settingsDrawer" && !btn.classList.contains("toggle-btn") && !btn.classList.contains("pill-toggle") && !btn.id.startsWith("btnBpm")) return;
    recordSettingTweak();
  });
}
initSuddenDeath({
  isSdEndless,
  getEndlessLives: () => ({ lives: endlessState.lives, maxLives: endlessState.maxLives }),
  isRoomActive,
  isRoomSuddenDeath,
  isRoomPlaying,
  clearFadeOutClasses,
  abortActiveRunTracking,
  drawDistribution,
  renderLog,
  setHitBadge,
  syncTransportButtons,
  onSuddenDeathOut: ({ survivedBars, hits, extraHits }) => {
    if (!audioIn.debugInjected) {
      evaluateSuddenDeathOutAchievements({ survivedBars, hits, extraHits });
      scheduleCloudSavePush(1400);
    }
  },
});
initLeaderboard({
  onUiChange: () => syncToolsMenuBadge(),
  setHitBadge,
  getActiveRankedLeague: () => getActiveLeagueId(),
  getRankedDivisionInfo: (rp) => {
    const d = getDivisionForRp(rp);
    return { icon: d.icon, label: getDivisionLabel(rp), color: d.color };
  },
  getMyRankedSnapshot: (lg) => {
    if (!isOfficialRankedSignedIn()) return null;
    const p = getLeagueProfile(lg);
    if ((p.wins + p.losses + p.draws) <= 0) return null;
    return {
      nickname: getRankedDisplayNickname(),
      rp: p.rp,
      peak_rp: p.peakRp,
      wins: p.wins,
      losses: p.losses,
      draws: p.draws,
      best_streak: p.bestStreak,
    };
  },
  onSyncRankedNickname: async (nick) => {
    if (!isOfficialRankedSignedIn()) return false;
    return saveRankedNickname(nick);
  },
  onPlayDailyDate: (dateStr, isPlus) => {
    if (isRoomPlaying() || isRoomGuest()) return;
    loadDailyChallenge(dateStr, Boolean(isPlus));
    document.querySelector(".sheet-paper")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  },
  onBeforeOpen: () => {
    if (!isRankedLocked() && rankedState.open) toggleRankedBar(false);
  },
});
initJuice({
  updateMeta,
});
initDiagnostics({
  onUiChange: () => syncToolsMenuBadge(),
  onApplyWeaknessDrill: (weak) => {
    if (isRoomPlaying() || isRoomGuest()) return;
    if (app.endlessMode) setEndlessMode(false);
    app.dailyDate = null;
    app.dailyPlus = false;
    app.customMode = false;
    app.level = Math.max(1, Math.min(12, weak.drill.level || app.level));
    app.tripletMode = weak.drill.tripletMode || 0;
    if (weak.drill.focusBars && BAR_OPTIONS.includes(weak.drill.focusBars)) {
      app.numBars = weak.drill.focusBars;
    }
    if (weak.drill.focusBpm && weak.drill.focusBpm >= 40 && weak.drill.focusBpm <= 180) {
      app.bpm = Math.round(weak.drill.focusBpm);
    }
    app.focusDrill = {
      target: weak.drill.focusTarget || null,
      beat: Number.isInteger(weak.drill.focusBeat) ? weak.drill.focusBeat : null,
      bar4: Number.isInteger(weak.drill.focusBar4) ? weak.drill.focusBar4 : null,
      label: (Array.isArray(weak.drill.tags) && weak.drill.tags.length) ? weak.drill.tags.join(" · ") : (weak.label || `Lv${app.level}`),
    };
    renderFocusDrillBanner();
    newPhrase();
    setHitBadge(t("diagDrillApplied", weak.label, app.level), "tight");
  },
  setHitBadge,
});
initFeedback({
  onUiChange: () => syncToolsMenuBadge(),
  setHitBadge,
});
initAudioWizard({
  startAudioInput,
  triggerNoiseCal: () => document.getElementById("btnNoiseCal")?.click(),
  syncGain,
  setHitBadge,
});
initRanked({
  applyRankedChartSpec: (spec) => {
    if (isRoomPlaying() || isRoomGuest()) return;
    if (app.endlessMode) setEndlessMode(false);
    if (app.pitchMode) { app.pitchMode = false; syncPitchUi(); }
    toggleEditorBar(false);
    app.dailyDate = null;
    app.dailyPlus = false;
    app.customMode = false;
    app.timeSig = spec.timeSig || "4/4";
    app.level = spec.level || 2;
    app.numBars = spec.numBars || 4;
    app.bpm = spec.bpm || 80;
    app.tripletMode = spec.tripletMode || 0;
    app.staccatoOn = Boolean(spec.staccatoOn);
    app.ghostOn = Boolean(spec.ghostOn);
    newPhrase(spec.seed || null, false, true);
  },
  applyPracticeTierSpec: (spec) => {
    if (isRoomPlaying() || isRoomGuest()) return;
    if (app.endlessMode) setEndlessMode(false);
    if (app.pitchMode) { app.pitchMode = false; syncPitchUi(); }
    toggleEditorBar(false);
    app.dailyDate = null;
    app.dailyPlus = false;
    app.customMode = false;
    app.timeSig = spec.timeSig || "4/4";
    app.level = spec.level || 2;
    app.numBars = spec.numBars || 4;
    app.bpm = spec.bpm || 80;
    app.tripletMode = spec.tripletMode || 0;
    app.staccatoOn = Boolean(spec.staccatoOn);
    app.ghostOn = Boolean(spec.ghostOn);
    newPhrase(null, false, false);
  },
  loadDailyChallenge,
  unlockAudio: () => ensureAudioCtx(),
  playCountdownBeep: (sec) => {
    const ctx = ensureAudioCtx();
    if (ctx && app.clickVol > 0) {
      scheduleClick(ctx, ctx.currentTime + 0.01, sec === 1 ? 1046.5 : 659.25, 0.18);
    }
  },
  startRankedRun: () => startRun(false),
  setHitBadge,
  onUiChange: () => syncToolsMenuBadge(),
  onRankedAchievements: (info) => evaluateRankedGhostAchievements(info),
  onRankedPromoted: () => {
    const pill = document.getElementById("rankedTierPill");
    if (pill) celebrateRankReveal(pill, "S+");
  },
  onOpenRankedLeaderboard: (leagueId) => {
    const qs = new URLSearchParams({ tab: "leaderboard", sub: "ranked" });
    if (leagueId) qs.set("league", leagueId);
    location.href = `stats.html?${qs.toString()}`;
  },
  onBeforeOpen: () => {
    toggleLeaderboardBar(false);
  },
  onAccountChanged: (accountId) => {
    if (accountId) {
      syncCloudSaveForAccount(accountId, () => reloadAllProgressAfterRestore());
    } else {
      setCloudSyncSignedOut();
    }
    renderHomeUi();
  },
  onStateChange: () => syncTransportButtons(),
});
const bootGhostParam = bootParams.get("ghost");
if (bootGhostParam) {
  armFriendGhostFromParam(bootGhostParam);
}
const VALID_FOCUS_TARGETS = new Set(["beat", "e", "and", "a", "tri", "rest"]);
const bootFocusLv = Number(bootParams.get("focus_lv"));
if (bootFocusLv >= 1 && bootFocusLv <= 12) {
  app.dailyDate = null;
  app.dailyPlus = false;
  app.customMode = false;
  app.level = bootFocusLv;
  const fTri = Number(bootParams.get("focus_tri"));
  app.tripletMode = (fTri === 1 || fTri === 2) ? fTri : 0;
  const fBars = Number(bootParams.get("focus_bars"));
  if (BAR_OPTIONS.includes(fBars)) app.numBars = fBars;
  const fBpm = Number(bootParams.get("focus_bpm"));
  if (Number.isFinite(fBpm) && fBpm >= 40 && fBpm <= 180) app.bpm = Math.round(fBpm);
  const fTargetRaw = bootParams.get("focus_target") || "";
  const fTarget = VALID_FOCUS_TARGETS.has(fTargetRaw) ? fTargetRaw : null;
  const fBeatRaw = bootParams.get("focus_beat");
  const fBeat = (fBeatRaw !== null && fBeatRaw !== "" && Number.isInteger(Number(fBeatRaw)) && Number(fBeatRaw) >= 0 && Number(fBeatRaw) <= 3)
    ? Number(fBeatRaw)
    : null;
  const fBar4Raw = bootParams.get("focus_bar4");
  const fBar4 = (fBar4Raw !== null && fBar4Raw !== "" && Number.isInteger(Number(fBar4Raw)) && Number(fBar4Raw) >= 0 && Number(fBar4Raw) <= 3)
    ? Number(fBar4Raw)
    : null;
  const fLbl = bootParams.get("focus_lbl") || `Lv${bootFocusLv}`;
  const fTags = bootParams.get("focus_tags") || fLbl;
  app.focusDrill = { target: fTarget, beat: fBeat, bar4: fBar4, label: fTags };
  renderFocusDrillBanner();
  newPhrase();
  setHitBadge(t("diagDrillApplied", fLbl, app.level), "tight");
}
document.getElementById("btnFocusDrillClear")?.addEventListener("click", (e) => {
  e.currentTarget.blur();
  clearFocusDrill();
  newPhrase();
});

function closePracticeOverlaysForModeSwitch() {
  setSettingsDrawerOpen(false);
  hideResultCard();
  clearFocusDrill();
  if (!isRankedLocked() && rankedState.open) toggleRankedBar(false);
  toggleLeaderboardBar(false);
  toggleEditorBar(false);
  ["drillBar", "diagBar", "achBar", "feedbackBar", "calBar"].forEach((id) => {
    document.getElementById(id)?.classList.add("hidden");
  });
}

function enterContinuePractice(targetLv) {
  closePracticeOverlaysForModeSwitch();
  if (app.endlessMode) setEndlessMode(false);
  if (app.pitchMode) {
    app.pitchMode = false;
    document.getElementById("pitchBar")?.classList.add("hidden");
    syncPitchUi();
  }
  app.dailyDate = null;
  app.dailyPlus = false;
  app.customMode = false;
  app.level = Math.max(1, Math.min(12, Number(targetLv) || 1));
  newPhrase();
  syncToolsMenuBadge();
}

initHomeUi({
  onBeforeLeavePractice: () => {
    if (isRoomPlaying()) {
      setHitBadge(t("roomLockedPlaying"), "warn");
      return false;
    }
    if (isOfficialRankedActiveNow()) {
      handleMainStopAction();
      return false;
    }
    setSettingsDrawerOpen(false);
    closeHelpPopover();
    stopRun();
    clearShareQueryUrl();
    return true;
  },
  onStartContinue: (activeLv) => {
    enterContinuePractice(activeLv);
    window.setTimeout(() => maybeOpenContextTour("main"), 280);
  },
  onStartDaily: () => {
    closePracticeOverlaysForModeSwitch();
    loadDailyChallenge(null, false);
    syncToolsMenuBadge();
  },
  onStartDailyPlus: () => {
    closePracticeOverlaysForModeSwitch();
    loadDailyChallenge(null, true);
    syncToolsMenuBadge();
  },
  onStartRanked: () => {
    closePracticeOverlaysForModeSwitch();
    toggleRankedBar(true);
    syncToolsMenuBadge();
    window.setTimeout(() => maybeOpenContextTour("ranked"), 300);
  },
  onStartRoom: () => {
    closePracticeOverlaysForModeSwitch();
    document.getElementById("btnRoom")?.click();
    syncToolsMenuBadge();
  },
  onStartFree: () => {
    closePracticeOverlaysForModeSwitch();
    syncToolsMenuBadge();
    window.setTimeout(() => maybeOpenContextTour("main"), 280);
  },
  onStartPitch: () => {
    closePracticeOverlaysForModeSwitch();
    const pBar = document.getElementById("pitchBar");
    if (pBar && pBar.classList.contains("hidden")) {
      document.getElementById("btnPitchBeta")?.click();
    }
    if (!app.pitchMode) {
      document.getElementById("btnPitchToggle")?.click();
    }
    syncToolsMenuBadge();
    window.setTimeout(() => maybeOpenContextTour("pitch"), 300);
  },
  onStartEditor: () => {
    closePracticeOverlaysForModeSwitch();
    toggleEditorBar(true);
    syncToolsMenuBadge();
  },
  onStartEndless: () => {
    closePracticeOverlaysForModeSwitch();
    if (!app.endlessMode) setEndlessMode(true);
    syncToolsMenuBadge();
  },
  onStartDrill: () => {
    closePracticeOverlaysForModeSwitch();
    const dBar = document.getElementById("drillBar");
    if (dBar && dBar.classList.contains("hidden")) {
      document.getElementById("btnDrill")?.click();
    }
    syncToolsMenuBadge();
  },
  onOpenLeaderboard: () => {
    closePracticeOverlaysForModeSwitch();
    toggleLeaderboardBar(true);
    syncToolsMenuBadge();
  },
  onOpenDiagnostics: () => {
    closePracticeOverlaysForModeSwitch();
    document.getElementById("btnDiagnostics")?.click();
    syncToolsMenuBadge();
  },
  onOpenAchievements: () => {
    closePracticeOverlaysForModeSwitch();
    document.getElementById("btnAchievements")?.click();
    syncToolsMenuBadge();
  },
  onOpenGuide: () => openTour(0, "guide"),
  onHomeAuthClick: () => {
    handleGoogleSignInClick();
  },
  onHomeSignIn: () => {
    setSettingsDrawerOpen(false);
    handleGoogleSignInClick();
  },
  onHomeSignOut: async () => {
    await handleGoogleSignOutClick();
  },
  onHomeOpenProfile: () => {
    setAppView("practice");
    closePracticeOverlaysForModeSwitch();
    toggleRankedBar(true);
    syncToolsMenuBadge();
  },
  getProfileSnapshot: () => {
    const buildLg = (lgId) => {
      const p = getLeagueProfile(lgId);
      const d = getDivisionForRp(p.rp);
      return {
        icon: d.icon,
        label: getDivisionLabel(p.rp),
        color: d.color,
        rp: p.rp,
        wins: p.wins,
        losses: p.losses,
        draws: p.draws,
      };
    };
    return {
      nickname: getRankedDisplayNickname(),
      tap: buildLg("tap"),
      inst: buildLg("inst"),
    };
  },
  onSaveNickname: async (nick) => saveRankedNickname(nick),
  getAuthStatus: () => ({
    signedIn: isOfficialRankedSignedIn(),
    nickname: isOfficialRankedSignedIn() ? getRankedDisplayNickname() : "",
  }),
  getPracticeSummary: () => ({
    totalHits: achState.totalHits,
    totalTakes: achState.totalTakes,
    streak: achState.streak,
  }),
  onToggleTheme: () => applyTheme(!isNightTheme(), true),
  onChangeLang: (lang) => applyLanguage(lang),
  getRankedCardSummary: () => {
    const pill = document.getElementById("rankedTierPill");
    if (pill && pill.textContent) return pill.textContent.trim();
    return t("rankedAccountGuest") || "🧪 Trial Mode";
  },
  getAchCountSummary: () => {
    const b = document.getElementById("achCountBadge");
    return (b && b.textContent) ? b.textContent.trim() : "0/68";
  },
  isNightTheme,
  getCurLang,
});

syncToolsMenuBadge();
renderLog();
hideResultCard();
const startOnHome = shouldStartOnHome(arrivedViaSharedLink);
setAppView(startOnHome ? "home" : "practice");
requestAnimationFrame(frame);
if (!startOnHome && !arrivedViaSharedLink) {
  window.setTimeout(() => maybeOpenContextTour("main"), 260);
}
