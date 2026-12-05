// Ranked Panel & 1v1 Live Ghost HUD DOM Renderer
import { t } from "./i18n.js";
import { TIER_MAP, ELEMENT_RANKS, ELEM_MAP, getElementName, formatElementModPoolTag } from "./ranked-tiers.js";

const byId = (id) => document.getElementById(id);
const setTxt = (id, txt) => { const el = byId(id); if (el) el.textContent = txt; };
const setHidden = (id, hide) => { const el = byId(id); if (el) el.classList.toggle("hidden", Boolean(hide)); };

const RANKED_TXT_BINDINGS = [
  ["btnRankedText", "btnRanked"],
  ["lblRankedTitle", "rankedTitle"],
  ["btnRankedOpenLb", "btnRankedOpenLb"],
  ["btnRankedPracticeSpec", "btnRankedPracticeSpec"],
  ["btnRankedDailyGhost", "rankedDailyGhostBtn"],
  ["btnRankedDailyPlusGhost", "rankedDailyPlusGhostBtn"],
  ["btnGhostClear", "ghostClearBtn"],
  ["btnShareGhost", "ghostShareBtn"],
];

const GHOST_SRC_KEY = { REAL: "ghostSrcReal", FRIEND: "ghostSrcFriend", PB: "ghostSrcPb" };

export function setRankedMsg(text, color = "var(--muted)") {
  const el = byId("rankedMsg");
  if (!el) return;
  const trimmed = String(text || "").trim();
  el.classList.toggle("hidden", !trimmed);
  el.style.color = color;
  el.textContent = trimmed;
}

export function renderGhostHudView({
  activeGhost: g, isRankedMatch, isTrialRankedMatch, getDivisionShortTag,
  myScore = 0, ghostScore = 0, mode = "READY", resultInfo = null,
}) {
  const hud = byId("ghostHud");
  if (!hud) return;
  if (!g || mode === "HIDDEN") {
    hud.classList.add("hidden");
    return;
  }
  hud.classList.remove("hidden");

  const maxScore = Math.max(1, g.maxScore || 1000);
  const myPct = Math.max(0, Math.min(100, (myScore / maxScore) * 100));
  const ghShownScore = mode === "READY" ? g.score : ghostScore;
  const ghPct = Math.max(0, Math.min(100, (ghShownScore / maxScore) * 100));
  const oppRp = g.rating ?? (TIER_MAP.get(g.tierId)?.minRp ?? 500);

  setTxt("ghostHudMyScore", mode === "READY" ? t("ghostReadyYou") : `${Math.round(myScore).toLocaleString()} pts`);
  setTxt("ghostHudOppName", `👻 ${g.nickname} (${getDivisionShortTag(oppRp)})`);
  setTxt("ghostHudOppScore", `${Math.round(ghShownScore).toLocaleString()} pts`);

  const srcEl = byId("ghostHudSrc");
  if (srcEl) {
    srcEl.textContent = t(GHOST_SRC_KEY[g.source] || "ghostSrcAi");
    srcEl.className = `ghost-src-pill src-${g.source.toLowerCase()}`;
  }
  const myBar = byId("ghostHudMyBar");
  if (myBar) myBar.style.width = `${myPct.toFixed(1)}%`;
  const oppBar = byId("ghostHudOppBar");
  if (oppBar) oppBar.style.width = `${ghPct.toFixed(1)}%`;

  const deltaEl = byId("ghostHudDelta");
  if (!deltaEl) return;
  if (mode === "DONE" && resultInfo) {
    const rpTxt = resultInfo.isTrial
      ? ` (${t("ghostTrialTagShort")})`
      : (resultInfo.rpDelta !== null ? ` (${resultInfo.rpDelta >= 0 ? "+" : ""}${resultInfo.rpDelta} RP)` : "");
    deltaEl.textContent = `${resultInfo.outcomeLabel}${rpTxt}`;
    deltaEl.className = `ghost-delta-pill ${resultInfo.outcome === "WIN" ? "win" : (resultInfo.outcome === "LOSE" ? "lose" : "draw")}`;
  } else if (mode === "READY") {
    deltaEl.textContent = isRankedMatch ? (isTrialRankedMatch ? t("ghostTrialTag") : t("ghostRankedTag")) : "VS";
    deltaEl.className = "ghost-delta-pill ready";
  } else {
    const diff = Math.round(myScore - ghostScore);
    deltaEl.textContent = diff === 0 ? "EVEN" : `${diff > 0 ? "+" : ""}${diff.toLocaleString()}`;
    deltaEl.className = `ghost-delta-pill ${diff > 0 ? "win" : (diff < 0 ? "lose" : "draw")}`;
  }
}

export function renderRankedTierGuide(activeElemId = "ni", guideOpen = false) {
  const box = byId("rankedGuideBox");
  if (!box) return;
  box.classList.toggle("hidden", !guideOpen);
  if (!guideOpen) return;

  setTxt("lblRankedGuideTitle", t("rankedGuideTitle"));
  setTxt("rankedGuideSub", t("rankedGuideSub"));

  const grid = byId("rankedLadderGrid");
  if (grid) {
    grid.innerHTML = ELEMENT_RANKS.map((el) => {
      const isCur = el.id === activeElemId;
      const nm = getElementName(el);
      const sp = el.spec;
      const poolTag = formatElementModPoolTag(el);
      const rpRange = el.apex ? `${el.minRp.toLocaleString()}+ RP` : `${el.minRp.toLocaleString()}–${(el.minRp + 199).toLocaleString()} RP`;
      const symLabel = el.apex ? `${el.icon} ${nm}` : `${el.icon} ${nm}(${el.sym})`;
      const curTag = isCur ? `<span class="rl-cur-tag">${t("rankedGuideCurTag")}</span>` : "";
      return `<div class="rl-card${isCur ? " is-cur" : ""}${el.apex ? " is-apex" : ""}" style="--el-c:${el.color}">
        <div class="rl-top"><span class="rl-name">${symLabel}</span>${curTag}</div>
        <div class="rl-rp">${rpRange}</div>
        <div class="rl-spec">Lv${sp.level} · ${sp.bpm} BPM · ${sp.numBars}B${poolTag ? ` · ${poolTag}` : ""}</div>
      </div>`;
    }).join("");
  }

  const rulesEl = byId("rankedGuideRules");
  if (rulesEl) rulesEl.innerHTML = (t("rankedGuideRules") || []).map((line) => `<li>${line}</li>`).join("");
}

export function renderRankedUiView({
  state, official, leagueId, otherId, prof, otherProf, shownRp, divInfo,
  locked, countdown, nickname, getDivisionLabel, getDivisionShortTag,
}) {
  const tier = divInfo.tier;
  const nextRp = divInfo.nextRp;
  const pct = nextRp
    ? Math.max(0, Math.min(100, ((shownRp - divInfo.minRp) / Math.max(1, nextRp - divInfo.minRp)) * 100))
    : 100;

  const authBadge = byId("rankedAuthBadge");
  if (authBadge) {
    authBadge.classList.toggle("hidden", !official);
    authBadge.textContent = official ? t("rankedAccountSignedIn", nickname) : "";
    if (official) authBadge.className = "ranked-auth-badge signed-in";
  }
  const btnEditNick = byId("btnRankedEditNick");
  if (btnEditNick) {
    btnEditNick.classList.toggle("hidden", !official || state.editingNick);
    btnEditNick.disabled = locked;
    btnEditNick.textContent = t("rankedEditNickBtn");
  }
  setHidden("rankedNickEditor", !official || !state.editingNick);
  const nickInput = byId("rankedNickInput");
  if (nickInput) nickInput.placeholder = t("rankedNickPlaceholder");
  setTxt("btnRankedSaveNick", t("rankedSaveNickBtn"));
  setTxt("btnRankedCancelNick", t("rankedCancelNickBtn"));

  const btnSignIn = byId("btnRankedGoogleSignIn");
  if (btnSignIn) {
    btnSignIn.classList.toggle("hidden", official);
    btnSignIn.disabled = state.authBusy;
    btnSignIn.textContent = state.authBusy ? t("rankedSigningInBtn") : t("rankedGoogleSignInBtn");
  }
  const btnSignOut = byId("btnRankedSignOut");
  if (btnSignOut) {
    btnSignOut.classList.toggle("hidden", !official);
    btnSignOut.disabled = state.authBusy || locked;
    btnSignOut.textContent = t("rankedSignOutBtn");
  }

  const leaguePill = byId("rankedLeaguePill");
  if (leaguePill) {
    leaguePill.textContent = leagueId === "inst" ? t("rankedLeagueInst") : t("rankedLeagueTap");
    leaguePill.className = `ranked-league-pill league-${leagueId}`;
  }
  const otherEl = byId("rankedOtherLeague");
  if (otherEl) {
    otherEl.classList.toggle("hidden", !official);
    if (official) {
      const otherShort = otherId === "inst" ? t("rankedLeagueInstShort") : t("rankedLeagueTapShort");
      otherEl.textContent = `${otherShort} ${getDivisionShortTag(otherProf.rp)} (${otherProf.rp})`;
    }
  }

  const pill = byId("rankedTierPill");
  if (pill) {
    pill.textContent = `${divInfo.icon} ${getDivisionLabel(shownRp)} · ${official ? `${shownRp} RP` : t("ghostTrialTagShort")}`;
    pill.style.borderColor = divInfo.color;
  }
  setTxt("rankedMenuBadge", official
    ? `${leagueId === "inst" ? "🎸" : "⌨️"}${getDivisionShortTag(shownRp)} ${shownRp}`
    : `🧪 ${t("ghostTrialTagShort")}`);

  setHidden("rankedProgressRow", !official);
  const fill = byId("rankedProgressFill");
  if (fill) {
    fill.style.width = `${pct.toFixed(1)}%`;
    fill.style.background = official ? divInfo.color : "#94a3b8";
  }

  if (!official) {
    setTxt("rankedNextLbl", t("rankedTrialNextHint"));
  } else {
    const nd = divInfo.nextDiv;
    const nextDivName = nd ? (nd.div ? `${getElementName(nd)}(${nd.sym}) ${nd.div}` : getElementName(nd)) : "";
    setTxt("rankedNextLbl", (nextRp && nd) ? t("rankedNextTier", nextRp - shownRp, nextDivName) : t("rankedTopTier"));
  }

  setTxt("rankedStatsText", official
    ? t("rankedRecordStats", prof.wins, prof.losses, prof.draws, prof.bestStreak, state.ghostWins)
    : t("rankedTrialNextHint"));

  const curElem = ELEM_MAP.get(divInfo.elemId) || tier;
  const sp = curElem.spec;
  const poolTag = formatElementModPoolTag(curElem);
  setTxt("rankedSpecText", `Lv${sp.level} · ${sp.bpm} BPM · ${sp.numBars}B${poolTag ? ` · ${poolTag}` : ""}`);

  const matchBtn = byId("btnRankedMatch");
  if (matchBtn) {
    matchBtn.disabled = state.matching || countdown;
    matchBtn.textContent = state.matching
      ? t("rankedMatchingBtn")
      : (countdown ? `⏳ ${state.countdownSec}s...` : (official ? t("rankedMatchBtn") : t("rankedTrialMatchBtn")));
  }
  const pracSpecBtn = byId("btnRankedPracticeSpec");
  if (pracSpecBtn) {
    pracSpecBtn.disabled = locked;
    pracSpecBtn.textContent = t("btnRankedPracticeSpec") || "🎯 티어 연습";
  }
  setHidden("btnGhostClear", !state.activeGhost);

  const guideBtn = byId("btnRankedTierGuide");
  if (guideBtn) {
    guideBtn.classList.toggle("active", state.guideOpen);
    guideBtn.textContent = t("btnRankedTierGuide");
  }
  const exitBtn = byId("btnRankedExitPractice");
  if (exitBtn) {
    exitBtn.disabled = locked;
    exitBtn.textContent = t("btnRankedExitPractice");
  }
  renderRankedTierGuide(divInfo.elemId, state.guideOpen);
}

export function syncRankedStaticTexts() {
  for (const [id, key] of RANKED_TXT_BINDINGS) setTxt(id, t(key));
}
