// Data-Driven DOM Language Synchronization (Extracted from main.js)
import { app, audioIn } from "./state.js";
import { t } from "./i18n.js";

// [elementId, i18nKey] — applied via a single loop with null-safe lookup
const TEXT_BINDINGS = [
  ["btnStart", "btnStart"],
  ["btnDockStart", "btnDockStart"],
  ["btnStop", "btnStop"],
  ["btnDockStop", "btnStop"],
  ["btnNew", "btnNew"],
  ["btnDockNew", "btnDockNew"],
  ["btnDemo", "btnDemo"],
  ["lblLevel", "lblLevel"],
  ["btnInKey", "btnInKey"],
  ["btnInAudio", "btnInAudio"],
  ["btnInMidi", "btnInMidi"],
  ["inputMenuPrefix", "inputMenuPrefix"],
  ["lblInputSec", "inputSecLbl"],
  ["lblClickVol", "lblClickVol"],
  ["btnPrint", "btnPrint"],
  ["btnSyncCal", "btnSyncCal"],
  ["btnDaily", "btnDaily"],
  ["btnDailyPlus", "btnDailyPlus"],
  ["proDrawerNote", "proDrawerNote"],
  ["btnBackHome", "btnBackHome"],
  ["btnSettingsText", "btnSettings"],
  ["lblSettingsTitle", "settingsTitle"],
  ["lblSettingsSecCore", "settingsSecCore"],
  ["lblSettingsFoldAdv", "settingsFoldAdv"],
  ["lblSettingsSecScore", "settingsSecScore"],
  ["lblSettingsSecInput", "settingsSecInput"],
  ["lblSettingsSecPractice", "settingsSecPractice"],
  ["lblSettingsSecModes", "settingsSecModes"],
  ["lblSettingsFoldModes", "settingsFoldModes"],
  ["lblDrawerAudioTitle", "drawerAudioTitle"],
  ["btnDrawerAudioWizard", "drawerAudioWizShort"],
  ["btnDrawerNoiseCal", "drawerNoiseShort"],
  ["btnDrawerAudioReconnect", "btnReconnect"],
  ["btnDrawerMidiReconnect", "btnReconnect"],
  ["lblDrawerGain", "lblGain"],
  ["lblDrawerThr", "lblThr"],
  ["lblDrawerLat", "lblLat"],
  ["btnSettingsOpenLog", "btnSettingsLog"],
  ["btnLearnPage", "btnLearnPage"],
  ["btnPrivacyPage", "btnPrivacy"],
  ["lnkPitchLearn", "lnkPitchLearn"],
  ["btnDrillText", "btnDrill"],
  ["lblDrillTitle", "drillTitle"],
  ["lblGapClick", "drillGapLbl"],
  ["lblFadeOut", "drillFadeLbl"],
  ["lblCallResp", "crLbl"],
  ["lblEarCopy", "earLbl"],
  ["btnDrillReset", "drillReset"],
  ["btnPitchText", "btnPitch"],
  ["lblPitchTitle", "pitchTitle"],
  ["lblPitchKey", "pitchKeyLbl"],
  ["lblPitchRange", "pitchRangeLbl"],
  ["lblPitchProg", "pitchProgLbl"],
  ["btnShareUrl", "btnShareUrl"],
  ["btnShareResult", "btnShareResult"],
  ["btnBragCard", "btnBragCard"],
  ["lblEdTitle", "edTitle"],
  ["btnEdDemo", "edDemo"],
  ["btnEdPlay", "edPlay"],
  ["btnEdUndo", "edUndo"],
  ["btnEdDupBar", "edDupBar"],
  ["btnEdImportCur", "edImportCur"],
  ["btnEdClear", "edClear"],
  ["btnEdCopyUrl", "edCopyUrl"],
  ["btnEdLoadCode", "edLoadCode"],
  ["edMsg", "edDefaultMsg"],
  ["btnTour", "btnTour"],
  ["btnGuide", "btnGuide"],
  ["lblCalTitle", "calTitle"],
  ["btnCalReset", "calResetBtn"],
  ["lblAudioTitle", "audioTitle"],
  ["btnAudioReconnect", "btnReconnect"],
  ["lblGain", "lblGain"],
  ["lblThr", "lblThr"],
  ["lblLat", "lblLat"],
  ["brandTagline", "brandTagline"],
  ["btnFooterHelpShortcuts", "footerHelpShortcuts"],
  ["btnFooterHelpGrading", "footerHelpGrading"],
  ["padGhostSub", "padGhostSub"],
  ["padLeftSub", "padLeftSub"],
  ["padRightSub", "padRightSub"],
];

// [selectId, i18nArrayKey] — syncs <option> labels by index
const SELECT_ARRAY_BINDINGS = [
  ["gapClickSelect", "drillGapOpts"],
  ["fadeOutSelect", "drillFadeOpts"],
  ["callRespSelect", "crOpts"],
  ["earCopySelect", "earOpts"],
  ["pitchClefSelect", "pitchClefOpts"],
  ["pitchProgSelect", "pitchProgOpts"],
];

// [selector, i18nKey] — syncs specific <option> elements
const SELECTOR_TEXT_BINDINGS = [
  ['#pitchKeySelect option[value="RND"]', "pitchKeyRnd"],
  ['#pitchKeySelect option[value="RND_FLAT"]', "pitchKeyRndFlat"],
  ['#pitchKeySelect option[value="RND_SHARP"]', "pitchKeyRndSharp"],
];

export function applyLanguageDom(lang) {
  document.documentElement.lang = lang;
  const langSel = document.getElementById("langSelect");
  if (langSel) langSel.value = lang;

  for (const [id, key] of TEXT_BINDINGS) {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  }

  const lvMap = t("lvBtns");
  document.querySelectorAll("#levelSelect option, #drawerLevelSelect option").forEach((opt) => {
    opt.textContent = lvMap[Number(opt.value)];
  });

  const barsMap = t("barsLabels");
  document.querySelectorAll("#barsSelect option").forEach((opt) => {
    opt.textContent = barsMap[Number(opt.value)];
  });

  const edTextEl = document.getElementById("btnEditorText") || document.getElementById("btnEditor");
  if (edTextEl) edTextEl.textContent = t("btnEditor");

  document.querySelectorAll(".pro-preview-pill").forEach((el) => {
    el.textContent = t("proFreePreviewPill");
  });

  for (const [selId, key] of SELECT_ARRAY_BINDINGS) {
    const sel = document.getElementById(selId);
    const opts = t(key) || [];
    if (!sel) continue;
    for (let i = 0; i < sel.options.length && i < opts.length; i++) {
      sel.options[i].textContent = opts[i];
    }
  }

  for (const [selector, key] of SELECTOR_TEXT_BINDINGS) {
    const el = document.querySelector(selector);
    if (el) el.textContent = t(key);
  }

  const drillMsg = document.getElementById("drillMsg");
  if (drillMsg) {
    drillMsg.style.color = "var(--muted)";
    drillMsg.textContent = t("drillIdleMsg");
  }

  const edCodeInput = document.getElementById("edCodeInput");
  if (edCodeInput) edCodeInput.placeholder = t("edCodePlaceholder");
  const metaSeed = document.getElementById("metaSeed");
  if (metaSeed) metaSeed.title = t("seedTooltip");

  const btnCalRun = document.getElementById("btnCalRun");
  if (btnCalRun) btnCalRun.textContent = app.state === "CAL" ? t("calStopBtn") : t("calStartBtn");
  if (app.state !== "CAL") {
    const calMsg = document.getElementById("calMsg");
    if (calMsg) {
      calMsg.style.color = "var(--muted)";
      calMsg.textContent = t("calIdleMsg");
    }
  }

  const statusSubEl = document.getElementById("statusSub");
  if (statusSubEl) statusSubEl.textContent = t("statusSub", app.showCursor);

  if (!audioIn.calibrating) {
    const noiseBtn = document.getElementById("btnNoiseCal");
    if (noiseBtn) noiseBtn.textContent = t("btnNoiseCal");
  }
  if (!audioIn.active) {
    const msgEl = document.getElementById("audioMsg");
    if (msgEl) {
      msgEl.style.color = "var(--muted)";
      msgEl.textContent = t("audioDefaultMsg");
    }
  }

  const briefEl = document.getElementById("tapHintBrief");
  if (briefEl) briefEl.innerHTML = t("tapHintBriefHtml");
}
