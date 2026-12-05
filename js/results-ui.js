// Results Visualization (Non-blocking Post-Run Result Card, Timing Distribution SVG, Recent Practice Log & Share/Brag Card UI)
import { IS_MOBILE, app } from "./state.js";
import { t } from "./i18n.js";
import { decodeFullSeedCode, getTodayDateStr } from "./rhythm.js";
import { formatPlayModsCompact, getTimingThresholds, computeScoreRank } from "./scoring.js";
import {
  buildShareUrl, copyToClipboard, flashBtnText,
  buildResultCardText, renderScoreCardPngBlob,
} from "./share-card.js?v=20261202a";
import { trackShare } from "./analytics.js";

let showLogDetails = false;

let cbs = {
  loadDailyChallenge: () => {},
  loadCustomFromInput: () => {},
  applyFullSeedObj: () => {},
  setHitBadge: () => {},
  onOpenLeaderboard: () => {},
  onNextScore: () => {},
  onRetryScore: () => {},
  onZeroRetryKey: () => {},
  onZeroSwitchAudio: () => {},
  onZeroSwitchMidi: () => {},
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function svgEl(tag, attrs = {}, text = null) {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== null) n.textContent = text;
  return n;
}

function buildCoachingInsight({ hits, total, mean, sd, tight, sustainStats, pitchStats, bpm }) {
  if (!total) return "";
  const acc = (hits / total) * 100;
  const restErrs = (sustainStats && sustainStats.restErrs) || 0;
  if (hits === 0 || acc < 40) {
    return { text: t("resInsightLow"), tone: "warn" };
  }
  if (pitchStats && pitchStats.total > 0 && (pitchStats.hits / pitchStats.total) < 0.8) {
    return { text: t("resInsightPitch", pitchStats.hits, pitchStats.total), tone: "warn" };
  }
  if (restErrs >= 2) {
    return { text: t("resInsightRest", restErrs), tone: "warn" };
  }
  if (hits >= 3) {
    if (mean <= -18) {
      return { text: t("resInsightRush", Math.round(Math.abs(mean))), tone: "warn" };
    }
    if (mean >= 18) {
      return { text: t("resInsightDrag", Math.round(mean)), tone: "warn" };
    }
  }
  const tw = getTimingThresholds(bpm || app.bpm);
  if (acc >= 92 && (hits === 0 || (Math.abs(mean) <= tw.tight * 0.65 && sd <= tw.tight * 0.95))) {
    return { text: t("resInsightTight"), tone: "good" };
  }
  return { text: t("resInsightKeep"), tone: "neutral" };
}

export function setResultCurriculumBadge(currResult) {
  const el = document.getElementById("resCurrPill");
  if (!el) return;
  if (!currResult || (!currResult.progressed && !currResult.leveledUpTo)) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  if (currResult.leveledUpTo) {
    el.textContent = t("resCurrLevelUp", currResult.lv, currResult.leveledUpTo);
    el.classList.add("levelup");
  } else {
    el.textContent = t("resCurrStep", currResult.lv, currResult.curCount, currResult.req);
    el.classList.remove("levelup");
  }
  el.classList.remove("hidden");
}

export function setResultPracticeNotice(isPracticeAfterDemo) {
  const el = document.getElementById("resPracticeNote");
  if (!el) return;
  if (!isPracticeAfterDemo) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = t("resPracticeDemoNote");
  el.classList.remove("hidden");
}

export function setResultIntroCursorNotice(introRes) {
  const el = document.getElementById("resIntroCursorNote");
  if (!el) return;
  if (!introRes || (introRes.status !== "active" && introRes.status !== "graduated")) {
    el.classList.add("hidden");
    el.classList.remove("graduated");
    el.textContent = "";
    return;
  }
  if (introRes.status === "graduated") {
    el.textContent = t("introCursorGraduated") || "🎓 적응 완료! 다음 판부터 실전 초견을 위해 가이드 커서가 자동으로 꺼집니다. 원하시면 언제든 단축키 V 또는 ⚙️ 설정에서 다시 켤 수 있어요!";
    el.classList.add("graduated");
  } else {
    el.textContent = t("introCursorRemaining", introRes.remaining) || `👀 입문 가이드 커서 켜짐 — ${introRes.remaining}판 더 완료하면 실전 초견을 위해 자동으로 꺼집니다. 원하시면 언제든 V 또는 ⚙️ 설정에서 다시 켤 수 있어요.`;
    el.classList.remove("graduated");
  }
  el.classList.remove("hidden");
}

export function setResultZeroInputNotice(isZeroInput) {
  const box = document.getElementById("resZeroInputBox");
  if (!box) return;
  const show = Boolean(isZeroInput);
  box.classList.toggle("hidden", !show);
  if (!show) return;
  const setTxt = (id, txt) => { const n = document.getElementById(id); if (n) n.textContent = txt; };
  setTxt("resZeroInputTitle", t("zeroInputTitle") || "🤔 입력이 전혀 감지되지 않았습니다");
  setTxt("resZeroInputDesc", t("zeroInputDesc") || "키보드는 Space / J / K로 치고, 베이스·기타·드럼 등 실물 악기나 MIDI는 입력 모드를 전환해 주세요.");
  setTxt("btnZeroRetryKey", t("zeroInputBtnKey") || "⌨️ Space/J/K로 다시 시작 (커서 ON)");
  setTxt("btnZeroSwitchAudio", t("zeroInputBtnAudio") || "🎤 악기 / 마이크 연결");
  setTxt("btnZeroSwitchMidi", t("zeroInputBtnMidi") || "🎹 MIDI 연결");
}

export function hideResultCard() {
  const card = document.getElementById("resultsCard");
  if (!card) return;
  card.classList.add("hidden");
  card.classList.remove("log-only-mode");
}

export function showResultCard(logOnly = false) {
  const card = document.getElementById("resultsCard");
  if (!card) return;
  card.classList.toggle("log-only-mode", Boolean(logOnly));
  card.classList.remove("hidden");
  const logCard = document.getElementById("logCard");
  if (logCard && logOnly) {
    logCard.open = true;
  }
  syncResultsCardSummary(false);
}

export function drawDistribution(errs, hits, total, mean, sd, tight, sustainStats = null, extraHits = app.extraHits, distBpm = app.bpm) {
  const svg = document.getElementById("distSvg");
  if (svg) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const W = 380, cy = 30, pad = 28;
    const mapX = (ms) => pad + ((Math.max(-150, Math.min(150, ms)) + 150) / 300) * (W - pad * 2);
    const tw = getTimingThresholds(distBpm);

    svg.appendChild(svgEl("rect", {
      x: mapX(-tw.tight), y: 12, width: mapX(tw.tight) - mapX(-tw.tight), height: 36,
      fill: "#dcfce7", rx: 4,
    }));
    svg.appendChild(svgEl("line", { x1: pad, y1: cy, x2: W - pad, y2: cy, stroke: "#cbd5e1", "stroke-width": 1.5 }));
    for (const ms of [-150, -80, 0, 80, 150]) {
      const x = mapX(ms);
      svg.appendChild(svgEl("line", {
        x1: x, y1: ms === 0 ? 8 : 22, x2: x, y2: ms === 0 ? 52 : 38,
        stroke: ms === 0 ? "#16a34a" : "#94a3b8", "stroke-width": ms === 0 ? 2 : 1,
      }));
      svg.appendChild(svgEl("text", {
        x, y: 61, "text-anchor": "middle", "font-size": 10, fill: "#64748b",
        "font-family": "ui-monospace, monospace",
      }, ms === 0 ? "0" : (ms > 0 ? `+${ms}` : `${ms}`)));
    }
    for (const e of errs) {
      const ae = Math.abs(e);
      const fill = ae <= tw.tight ? "#16a34a" : (ae <= tw.ok ? "#d97706" : "#dc2626");
      svg.appendChild(svgEl("circle", { cx: mapX(e), cy, r: 5, fill, opacity: 0.85 }));
    }
  }

  // Update clean KPI chips & 1-line coaching insight inside the Result Card
  const accEl = document.getElementById("resAccVal");
  const meanEl = document.getElementById("resMeanVal");
  const sdEl = document.getElementById("resSdVal");
  const insightEl = document.getElementById("resInsightLine");

  if (accEl) {
    accEl.textContent = total > 0 ? `${Math.round((hits / total) * 100)}%` : "—";
  }
  if (meanEl) {
    meanEl.textContent = errs.length > 0 ? `${mean >= 0 ? "+" : ""}${mean.toFixed(0)}ms` : "—";
  }
  if (sdEl) {
    sdEl.textContent = errs.length > 1 ? `±${sd.toFixed(0)}ms` : "—";
  }
  if (insightEl) {
    const isZeroInput = total > 0 && hits === 0 && (Number(extraHits) || 0) === 0;
    const pitchStats = app.lastResult ? app.lastResult.pitchStats : null;
    const ins = isZeroInput ? null : buildCoachingInsight({ hits, total, mean, sd, tight, sustainStats, pitchStats, bpm: distBpm });
    if (ins && ins.text) {
      insightEl.textContent = ins.text;
      insightEl.className = `res-insight ${ins.tone}`;
      insightEl.classList.remove("hidden");
    } else {
      insightEl.textContent = "";
      insightEl.classList.add("hidden");
    }
    setResultZeroInputNotice(isZeroInput);
  }

  const summary = document.getElementById("summaryLine");
  if (summary) {
    if (total === 0) {
      summary.textContent = t("summaryIdle");
      summary.classList.remove("hidden");
    } else {
      summary.textContent = "";
      summary.classList.add("hidden");
    }
  }
}

export function syncResultsCardSummary(autoOpen = false) {
  const card = document.getElementById("resultsCard");
  if (!card) return;
  if (autoOpen) {
    card.classList.remove("hidden");
    card.classList.remove("log-only-mode");
  }

  const setTxt = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  setTxt("resAccLbl", t("resAccLbl"));
  setTxt("resMeanLbl", t("resMeanLbl"));
  setTxt("resSdLbl", t("resSdLbl"));
  setTxt("btnResNext", t("resBtnNext"));
  setTxt("btnResRetry", t("resBtnRetry"));
  setResultPracticeNotice(Boolean(app.lastResult && app.lastResult.practiceAfterDemo));
  setResultIntroCursorNotice(app.lastResult ? app.lastResult.introCursorResult : null);
  setResultZeroInputNotice(Boolean(app.lastResult && app.lastResult.zeroInput));

  const logCard = document.getElementById("logCard");
  const logOpen = Boolean(logCard && logCard.open);
  setTxt("logSummaryTitle", t("logSummaryTitle"));

  const logCountEl = document.getElementById("logCountPill");
  if (logCountEl) {
    const cnt = app.history.length;
    if (cnt > 0) {
      logCountEl.textContent = t("logCountFmt", cnt);
      logCountEl.classList.remove("hidden");
    } else {
      logCountEl.classList.add("hidden");
    }
  }

  const logHintEl = document.getElementById("logToggleHint");
  if (logHintEl) logHintEl.textContent = logOpen ? t("resultsToggleClose") : t("resultsToggleOpen");

  const detBtn = document.getElementById("btnLogDetailsToggle");
  if (detBtn) {
    detBtn.textContent = showLogDetails ? t("logDetailsOn") : t("logDetailsOff");
    detBtn.classList.toggle("active", showLogDetails);
    detBtn.classList.toggle("hidden", !logOpen || app.history.length === 0);
  }
  const logBox = document.getElementById("logContainer");
  if (logBox) logBox.classList.toggle("show-details", showLogDetails);
}

export function renderLog() {
  const box = document.getElementById("logContainer");
  if (!box) return;
  if (!app.history.length) {
    box.className = "log-empty";
    box.textContent = t("logEmpty");
    syncResultsCardSummary(false);
    return;
  }
  box.className = "";
  const rows = app.history.map((h, idx) => {
    const mStr = h.hits ? `${h.mean >= 0 ? "+" : ""}${h.mean.toFixed(1)}ms` : "—";
    const sStr = h.hits ? `${h.sd.toFixed(1)}ms` : "—";
    const susStr = h.susTotal ? `${Math.round((h.susOk / h.susTotal) * 100)}%` : "—";
    const tTag = h.tripletMode === 2 ? "T2" : (h.tripletMode === 1 ? "T1" : (h.triplets ? "T" : ""));
    const lvFlags = `${tTag}${h.staccato ? "S" : ""}${h.ghost ? "G" : ""}`;
    const barsTag = h.bars ? `${h.bars}B` : "";
    const modePrefix = h.pitchFree ? "🎼" : (h.endless ? "♾️" : (h.custom ? "✏️" : (h.dailyPlus ? "🔥" : (h.daily ? "🏆" : ""))));
    const lvCore = h.custom ? "Custom" : `Lv${h.lv}${lvFlags}`;
    const lvLabel = `${modePrefix}${modePrefix ? " " : ""}${lvCore} · ${h.ts || "4/4"}${barsTag ? ` · ${barsTag}` : ""}`;
    const decodedSeed = h.fullSeed ? decodeFullSeedCode(h.fullSeed) : null;
    const canReplay = Boolean(h.daily || h.dailyPlus || (h.fullSeed && (h.fullSeed.startsWith("C1_") || (decodedSeed && !decodedSeed.legacyV1))));
    const replayHint = canReplay ? " · Click to replay" : "";
    const lvTip = `${h.fullSeed ? `#${h.fullSeed} · ` : ""}${lvCore} (${h.ts || "4/4"}${barsTag ? ` ${barsTag}` : ""})${replayHint}`;
    const modStr = formatPlayModsCompact(h) + (h.practiceAfterDemo ? " · 🎧" : "");
    const metroTxt = (h.gapClick && h.gapClick !== "OFF") ? `Gap ${h.gapClick}` : (h.soundOn === false ? "OFF" : "ON");
    const modTip = `Input:${h.mode || "KEY"} | Metro:${metroTxt} | Beats:${h.showBeatNums ? "ON" : "OFF"} | Cursor:${h.showCursor ? "ON" : "OFF"} | Grade:${h.blindGrade ? "End" : "Live"} | Fade:${h.fadeBeats ? `${h.fadeBeats}b` : "OFF"} | Rush:${h.rushOn ? "ON" : "OFF"}`;
    const rk = h.rank
      ? { grade: h.rank, cls: h.rankCls || "rank-b" }
      : computeScoreRank({ hits: h.hits, total: h.total, tight: h.tight, extra: h.extra || 0, sustainStats: { total: h.susTotal || 0, ok: h.susOk || 0, restErrs: h.restErrs || 0 } });
    const extStr = (h.restErrs && h.restErrs > 0) ? `${h.extra}/${h.restErrs}r` : `${h.extra}`;
    const scoreCell = Number.isFinite(h.score)
      ? `<td class="log-score" title="${h.score.toLocaleString()} / ${(h.maxScore || 0).toLocaleString()} pts">${h.score.toLocaleString()}</td>`
      : `<td class="log-score">—</td>`;
    const safeRankCls = ["rank-sp", "rank-s", "rank-a", "rank-b", "rank-c", "rank-d"].includes(rk.cls) ? rk.cls : "rank-b";
    const timingStr = h.hits ? `${mStr} (±${sStr})` : "—";
    const rowDetailTip = `Opt:${modStr} | Tight:${Number(h.tight) || 0} | Sus:${susStr} | Timing:${timingStr} | Ext:${extStr}`;
    return `<tr title="${escapeHtml(rowDetailTip)}">
      <td>#${Number(h.take) || 0}</td>
      <td><span class="log-rank ${safeRankCls}">${escapeHtml(rk.grade)}</span></td>
      ${scoreCell}
      <td class="log-lv${canReplay ? " replayable" : ""}"${canReplay ? ` data-replay-idx="${idx}"` : ""} title="${escapeHtml(lvTip)}">${escapeHtml(lvLabel)}</td>
      <td>${h.pitchFree ? "Free" : (Number(h.bpm) || 0)}</td>
      <td><strong>${Number(h.hits) || 0}/${Number(h.total) || 0}</strong> (${(Number(h.acc) || 0).toFixed(0)}%)</td>
      <td class="log-col-extra" title="${escapeHtml(modTip)}">${escapeHtml(modStr)}</td>
      <td class="log-col-extra">${Number(h.tight) || 0}</td>
      <td class="log-col-extra">${escapeHtml(susStr)}</td>
      <td class="log-col-extra log-timing">${escapeHtml(timingStr)}</td>
      <td class="log-col-extra">${escapeHtml(extStr)}</td>
    </tr>`;
  }).join("");
  box.innerHTML = `<table class="log-table">
    <thead><tr><th>#</th><th>Rank</th><th>Score</th><th>Chart</th><th>BPM</th><th>Accuracy</th><th class="log-col-extra">Opt</th><th class="log-col-extra">Tight</th><th class="log-col-extra">Sus</th><th class="log-col-extra">Timing</th><th class="log-col-extra">Ext</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
  syncResultsCardSummary(false);
}

export function initResultsUi(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };

  const logCard = document.getElementById("logCard");
  if (logCard) {
    logCard.addEventListener("toggle", () => syncResultsCardSummary(false));
  }
  const detBtn = document.getElementById("btnLogDetailsToggle");
  if (detBtn) {
    detBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur();
      showLogDetails = !showLogDetails;
      syncResultsCardSummary(false);
    });
  }

  const btnResClose = document.getElementById("btnResultClose");
  if (btnResClose) {
    btnResClose.addEventListener("click", (e) => {
      e.currentTarget.blur();
      hideResultCard();
    });
  }

  const btnResNext = document.getElementById("btnResNext");
  if (btnResNext) {
    btnResNext.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cbs.onNextScore();
    });
  }

  const btnResRetry = document.getElementById("btnResRetry");
  if (btnResRetry) {
    btnResRetry.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cbs.onRetryScore();
    });
  }
  const btnZeroKey = document.getElementById("btnZeroRetryKey");
  if (btnZeroKey) {
    btnZeroKey.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cbs.onZeroRetryKey();
    });
  }
  const btnZeroAudio = document.getElementById("btnZeroSwitchAudio");
  if (btnZeroAudio) {
    btnZeroAudio.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cbs.onZeroSwitchAudio();
    });
  }
  const btnZeroMidi = document.getElementById("btnZeroSwitchMidi");
  if (btnZeroMidi) {
    btnZeroMidi.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cbs.onZeroSwitchMidi();
    });
  }

  syncResultsCardSummary(false);

  const logBox = document.getElementById("logContainer");
  if (logBox) {
    logBox.addEventListener("click", (e) => {
      const cell = e.target.closest("[data-replay-idx]");
      if (!cell) return;
      const h = app.history[Number(cell.dataset.replayIdx)];
      if (!h) return;
      if (h.daily || h.dailyPlus) {
        cbs.loadDailyChallenge(h.dailyDate || null, Boolean(h.dailyPlus));
      } else if (h.fullSeed && h.fullSeed.startsWith("C1_")) {
        if (Number.isFinite(Number(h.bpm))) app.bpm = Math.max(40, Math.min(180, Math.round(Number(h.bpm))));
        cbs.loadCustomFromInput(h.fullSeed);
      } else if (h.fullSeed) {
        const cfg = decodeFullSeedCode(h.fullSeed);
        if (cfg && cfg.legacyV1) {
          cbs.setHitBadge(t("seedLegacyV1Notice"), "warn");
        } else if (cfg) {
          cbs.applyFullSeedObj(cfg);
        }
      }
      document.querySelector(".sheet-paper")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  const btnShareUrl = document.getElementById("btnShareUrl");
  if (btnShareUrl) {
    btnShareUrl.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.blur();
      const url = buildShareUrl();
      await copyToClipboard(url);
      trackShare("url", app);
      flashBtnText(btn, t("btnShareCopied"), () => t("btnShareUrl"));
      cbs.setHitBadge(app.customMode ? t("edUrlCopied") : t("edSeedCopied"), "tight");
    });
  }

  const btnShareResult = document.getElementById("btnShareResult");
  if (btnShareResult) {
    btnShareResult.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.blur();
      const text = buildResultCardText();
      if (!text) return;
      await copyToClipboard(text);
      trackShare("text", app);
      flashBtnText(btn, t("resultCopied"), () => t("btnShareResult"));
    });
  }

  const btnBragCard = document.getElementById("btnBragCard");
  if (btnBragCard) {
    btnBragCard.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.blur();
      const blob = await renderScoreCardPngBlob();
      if (!blob) return;
      trackShare("card", app);
      const snap = (app.lastResult && app.lastResult.snap) || {};
      const dDate = snap.dailyDate !== undefined ? snap.dailyDate : app.dailyDate;
      const dPlus = snap.dailyPlus !== undefined ? snap.dailyPlus : app.dailyPlus;
      const tag = dDate
        ? `${dPlus ? "daily-plus" : "daily"}-${dDate}`
        : `score-${getTodayDateStr()}`;
      const filename = `rhythm-sight-reader-${tag}.png`;
      try {
        const file = new File([blob], filename, { type: "image/png" });
        if (IS_MOBILE && navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: "Rhythm Sight-Reader",
            text: buildResultCardText(),
            files: [file],
          });
          flashBtnText(btn, t("bragSaved"), () => t("btnBragCard"));
          return;
        }
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
      try {
        if (navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        }
      } catch (_) {}
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      flashBtnText(btn, t("bragSaved"), () => t("btnBragCard"));
    });
  }

  const btnOpenLbFromRes = document.getElementById("btnOpenLbFromResult");
  if (btnOpenLbFromRes) {
    btnOpenLbFromRes.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cbs.onOpenLeaderboard();
    });
  }
}
