// Contextual Spotlight Mini-Tour Engine + Inline '?' Help Popovers
import { app, tourState } from "./state.js";
import { t, getCurLang } from "./i18n.js";

export const TOUR_STORAGE_KEY = "rhythm_practice_tour_v2";
const LEGACY_TOUR_KEY = "rhythm_practice_tour_v1";

const DECK_KEYS = {
  tour: "tourSteps",
  guide: "guideTourSteps",
  grading: "gradingTourSteps",
  shortcuts: "shortcutTourSteps",
  ctx_results: "ctxTourResults",
  ctx_pitch: "ctxTourPitch",
  ctx_audio_midi: "ctxTourAudioMidi",
  ctx_ranked: "ctxTourRanked",
};

const CTX_TO_DECK = {
  main: "tour",
  results: "ctx_results",
  pitch: "ctx_pitch",
  audio_midi: "ctx_audio_midi",
  ranked: "ctx_ranked",
};

const DECK_TO_CTX = {
  tour: "main",
  ctx_results: "results",
  ctx_pitch: "pitch",
  ctx_audio_midi: "audio_midi",
  ctx_ranked: "ranked",
};

const tourCbs = {
  stopRun: () => {},
  applyLanguage: () => {},
  isBusy: () => false,
  getTimingThresholds: null,
  onHelpPopoverChange: () => {},
  onHelpExplored: () => {},
};

let tourRepositionTimers = [];
let activePopoverKey = null;
let activePopoverAnchor = null;

function clearRepositionTimers() {
  for (const id of tourRepositionTimers) window.clearTimeout(id);
  tourRepositionTimers = [];
}

function loadTourSeenMap() {
  const map = {};
  try {
    const raw = localStorage.getItem(TOUR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") Object.assign(map, parsed);
    }
    if (!map.main && localStorage.getItem(LEGACY_TOUR_KEY) === "1") {
      map.main = 1;
    }
  } catch (_) {}
  return map;
}

function saveTourSeenMap(map) {
  try { localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify(map)); } catch (_) {}
}

export function markTourSeen(ctx = "main") {
  const map = loadTourSeenMap();
  map[ctx || "main"] = 1;
  saveTourSeenMap(map);
}

export function hasSeenTour(ctx = "main") {
  const map = loadTourSeenMap();
  return Boolean(map[ctx || "main"]);
}

function isContextualMode(mode = tourState.mode) {
  return String(mode || "").startsWith("ctx_");
}

function resolveVisibleTarget(selector) {
  if (!selector) return null;
  const parts = String(selector).split(",").map((s) => s.trim()).filter(Boolean);
  for (const sel of parts) {
    let el = document.querySelector(sel);
    if (!el) continue;
    // If target lives inside a collapsed <details> body (outside its <summary>), highlight the <details> container itself
    const closedDetails = el.closest("details:not([open])");
    if (closedDetails && !el.closest("summary")) {
      el = closedDetails;
    }
    const r = el.getBoundingClientRect();
    if (r.width >= 2 && r.height >= 2) return el;
  }
  return null;
}

function getActiveSteps(mode = tourState.mode) {
  const key = DECK_KEYS[mode] || "tourSteps";
  return t(key) || t("tourSteps") || [];
}

export function positionTourElements() {
  if (!tourState.open) return;
  const steps = getActiveSteps();
  const step = steps[tourState.idx];
  const backdrop = document.getElementById("tourBackdrop");
  const spot = document.getElementById("tourSpotlight");
  const card = document.getElementById("tourCard");
  if (!step) return;

  const targetEl = resolveVisibleTarget(step.target);
  if (!targetEl) {
    backdrop.classList.remove("hidden");
    spot.classList.add("hidden");
    card.classList.add("centered");
    card.style.top = "";
    card.style.left = "";
    return;
  }

  backdrop.classList.add("hidden");
  spot.classList.remove("hidden");
  card.classList.remove("centered");

  const rect = targetEl.getBoundingClientRect();
  const pad = 6;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const sx = Math.max(4, rect.left - pad);
  const sy = Math.max(4, rect.top - pad);
  const ex = Math.min(vw - 4, rect.right + pad);
  const ey = Math.min(vh - 4, rect.bottom + pad);
  const sw = Math.max(24, ex - sx);
  const sh = Math.max(24, ey - sy);
  spot.style.left = `${sx}px`;
  spot.style.top = `${sy}px`;
  spot.style.width = `${sw}px`;
  spot.style.height = `${sh}px`;

  const cardRect = card.getBoundingClientRect();
  const cw = cardRect.width || Math.min(430, vw - 24);
  const ch = cardRect.height || 230;
  const gap = 14;
  let cx = sx + sw / 2 - cw / 2;
  cx = Math.max(12, Math.min(vw - cw - 12, cx));

  let cy;
  const spaceBelow = vh - (sy + sh) - gap;
  const spaceAbove = sy - gap;
  if (spaceBelow >= ch + 12) {
    cy = sy + sh + gap;
  } else if (spaceAbove >= ch + 12) {
    cy = sy - ch - gap;
  } else {
    const spotCenterY = sy + sh / 2;
    cy = spotCenterY > vh * 0.55 ? 12 : Math.max(12, vh - ch - 12);
  }
  cy = Math.max(12, Math.min(vh - ch - 12, cy));
  card.style.left = `${cx}px`;
  card.style.top = `${cy}px`;
}

export function syncTourButtonsLanguage() {
  const setTxt = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  };
  setTxt("btnFooterShortcutTour", "btnFooterShortcutTour");
  setTxt("btnTopGuide", "btnTopGuide");
  setTxt("btnSheetGuide", "btnTopGuide");
  const lnkTourLearn = document.getElementById("lnkTourLearn");
  if (lnkTourLearn) lnkTourLearn.textContent = `${t("lnkPitchLearn")} ↗`;
  const modeLabels = {
    tour: "tourModeTour",
    guide: "tourModeGuide",
    grading: "tourModeGrading",
    shortcuts: "tourModeShortcuts",
  };
  document.querySelectorAll(".tour-mode-tab").forEach((b) => {
    const k = modeLabels[b.dataset.tourMode];
    if (k) b.textContent = t(k);
  });
  const popMap = t("helpPopovers") || {};
  document.querySelectorAll(".help-q-btn[data-help-pop]").forEach((btn) => {
    const item = popMap[btn.dataset.helpPop];
    if (item && item.title) {
      btn.title = item.title;
      btn.setAttribute("aria-label", item.title);
    }
  });
  refreshHelpPopover();
}

export function renderTourStep(shouldScroll = true) {
  const steps = getActiveSteps();
  if (!steps.length) return;
  tourState.idx = Math.max(0, Math.min(steps.length - 1, tourState.idx));
  const step = steps[tourState.idx];

  syncTourButtonsLanguage();
  const modeTabs = document.getElementById("tourModeTabs");
  if (modeTabs) {
    modeTabs.classList.toggle("hidden", isContextualMode(tourState.mode));
  }
  document.querySelectorAll(".tour-mode-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tourMode === tourState.mode);
  });

  document.getElementById("tourStepBadge").textContent = `${tourState.idx + 1} / ${steps.length}`;
  document.getElementById("tourTitle").textContent = step.title;
  document.getElementById("tourBody").textContent = step.body;

  const chipsEl = document.getElementById("tourChips");
  const chips = Array.isArray(step.chips)
    ? step.chips
    : (tourState.mode === "tour" && tourState.idx === 0 ? (t("tourWelcomeChips") || []) : []);
  if (chips.length) {
    chipsEl.innerHTML = chips.map((ch) => `<span class="tour-chip">${ch}</span>`).join("");
    chipsEl.classList.remove("hidden");
  } else {
    chipsEl.innerHTML = "";
    chipsEl.classList.add("hidden");
  }

  const isBasicsCheck = step.kind === "basicsCheck";
  const choicesEl = document.getElementById("tourChoices");
  if (choicesEl) {
    choicesEl.classList.toggle("hidden", !isBasicsCheck);
    if (isBasicsCheck) {
      const goBtn = document.getElementById("btnTourGoLearn");
      const knowBtn = document.getElementById("btnTourKnowBasics");
      if (goBtn) goBtn.textContent = t("tourChoiceGoLearn");
      if (knowBtn) knowBtn.textContent = t("tourChoiceKnowBasics");
    }
  }

  const dotsEl = document.getElementById("tourDots");
  dotsEl.innerHTML = steps.map((_, i) => `<span class="tour-dot${i === tourState.idx ? " active" : ""}"></span>`).join("");

  document.querySelectorAll(".tour-lang-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tourLang === getCurLang());
  });

  const btnSkip = document.getElementById("btnTourSkip");
  const btnPrev = document.getElementById("btnTourPrev");
  const btnNext = document.getElementById("btnTourNext");
  btnSkip.textContent = t("tourSkip");
  btnPrev.textContent = t("tourPrev");
  btnNext.textContent = tourState.idx === steps.length - 1 ? t("tourDone") : t("tourNext");
  btnSkip.classList.toggle("hidden", tourState.idx === steps.length - 1);
  btnPrev.classList.toggle("hidden", tourState.idx === 0);
  btnNext.classList.toggle("hidden", isBasicsCheck);

  clearRepositionTimers();
  if (shouldScroll && step.target) {
    const targetEl = resolveVisibleTarget(step.target);
    if (targetEl) {
      const r = targetEl.getBoundingClientRect();
      if (r.top < 56 || r.bottom > window.innerHeight - 56) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }
  requestAnimationFrame(() => {
    positionTourElements();
    tourRepositionTimers.push(window.setTimeout(positionTourElements, 220));
    tourRepositionTimers.push(window.setTimeout(positionTourElements, 480));
  });
}

export function openTour(startIdx = 0, mode = "tour", isAuto = false) {
  closeHelpPopover();
  if (app.state === "COUNTIN" || app.state === "PLAY" || app.state === "DEMO") {
    tourCbs.stopRun();
  }
  tourState.mode = DECK_KEYS[mode] ? mode : "tour";
  tourState.open = true;
  tourState.idx = startIdx;
  document.getElementById("tourOverlay").classList.remove("hidden");
  renderTourStep(true);
  if (!isAuto) tourCbs.onHelpExplored("guide");
}

export function maybeOpenContextTour(ctx) {
  const deck = CTX_TO_DECK[ctx];
  if (!deck) return false;
  if (hasSeenTour(ctx)) return false;
  if (tourState.open) return false;
  if (app.state === "COUNTIN" || app.state === "PLAY" || app.state === "DEMO" || app.state === "CAL") return false;
  if (app.viewMode === "home") return false;
  if (tourCbs.isBusy && tourCbs.isBusy()) return false;
  const steps = getActiveSteps(deck);
  if (!steps.length) return false;
  // Require first step's target (if specified) to be visibly mounted before showing contextual mini-tour
  if (steps[0].target && !resolveVisibleTarget(steps[0].target)) return false;
  openTour(0, deck, true);
  return true;
}

export function closeTour(persist = true) {
  const ctx = DECK_TO_CTX[tourState.mode];
  tourState.open = false;
  document.getElementById("tourOverlay").classList.add("hidden");
  if (persist) markTourSeen(ctx || "main");
}

export function nextTourStep() {
  const steps = getActiveSteps();
  if (tourState.idx >= steps.length - 1) {
    closeTour(true);
  } else {
    tourState.idx++;
    renderTourStep(true);
  }
}

export function prevTourStep() {
  if (tourState.idx > 0) {
    tourState.idx--;
    renderTourStep(true);
  }
}

// -------------------------------------------------------------------------
// Inline '?' Context Help Popovers (Grading / Audio / Ranked / Shortcuts)
// -------------------------------------------------------------------------
function positionHelpPopover() {
  const pop = document.getElementById("helpPopover");
  if (!pop || pop.classList.contains("hidden") || !activePopoverAnchor) return;
  const rect = activePopoverAnchor.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pw = pop.offsetWidth || Math.min(340, vw - 24);
  const ph = pop.offsetHeight || 200;
  const gap = 8;

  let left = rect.right - pw;
  if (left < 12) left = rect.left;
  left = Math.max(12, Math.min(vw - pw - 12, left));

  let top = rect.bottom + gap;
  if (top + ph > vh - 12 && rect.top - ph - gap >= 12) {
    top = rect.top - ph - gap;
  } else {
    top = Math.max(12, Math.min(vh - ph - 12, top));
  }
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function applyDynamicMs(str) {
  if (typeof tourCbs.getTimingThresholds !== "function") return str;
  const tw = tourCbs.getTimingThresholds(app.bpm);
  return String(str).replace(/35ms/g, `${tw.tight}ms`).replace(/80ms/g, `${tw.ok}ms`);
}

function renderHelpPopoverBody(key) {
  const pop = document.getElementById("helpPopover");
  const titleEl = document.getElementById("helpPopTitle");
  const bodyEl = document.getElementById("helpPopBody");
  const footEl = document.getElementById("helpPopFoot");
  if (!pop || !titleEl || !bodyEl) return false;

  const map = t("helpPopovers") || {};
  const data = map[key];
  if (!data) return false;

  titleEl.textContent = data.title || "";
  pop.classList.toggle("help-pop-wide", Boolean(data.groups));

  let html = "";
  if (Array.isArray(data.groups)) {
    html = `<div class="help-sc-groups">${data.groups.map((grp) => `
      <div class="help-sc-group">
        <div class="help-sc-cat">${grp.label}</div>
        <div class="help-sc-chips">${grp.chips.map((ch) => `<span class="help-sc-chip">${ch}</span>`).join("")}</div>
      </div>`).join("")}</div>`;
  } else if (Array.isArray(data.rows)) {
    html = `<div class="help-kv-list">${data.rows.map((row) => {
      const tone = row.tone ? ` tone-${row.tone}` : "";
      const txt = key === "grading" ? applyDynamicMs(row.text) : row.text;
      return `<div class="help-kv-row"><span class="help-kv-badge${tone}">${row.badge}</span><span class="help-kv-text">${txt}</span></div>`;
    }).join("")}</div>`;
  } else if (Array.isArray(data.items)) {
    const items = key === "grading" ? data.items.map(applyDynamicMs) : data.items;
    html = `<ul class="help-pop-list">${items.map((line) => `<li>${line}</li>`).join("")}</ul>`;
  }
  bodyEl.innerHTML = html;
  tourCbs.onHelpPopoverChange();

  if (footEl) {
    if (data.tourMode && data.cta) {
      footEl.innerHTML = `<button type="button" class="help-pop-cta" data-open-tour="${data.tourMode}">${data.cta}</button>`;
      footEl.classList.remove("hidden");
    } else {
      footEl.innerHTML = "";
      footEl.classList.add("hidden");
    }
  }
  return true;
}

export function closeHelpPopover() {
  const pop = document.getElementById("helpPopover");
  if (pop) pop.classList.add("hidden");
  if (activePopoverAnchor) {
    activePopoverAnchor.setAttribute("aria-expanded", "false");
    activePopoverAnchor.classList.remove("active");
  }
  activePopoverKey = null;
  activePopoverAnchor = null;
  tourCbs.onHelpPopoverChange();
}

export function refreshHelpPopover() {
  if (!activePopoverKey || !activePopoverAnchor) return;
  if (renderHelpPopoverBody(activePopoverKey)) {
    requestAnimationFrame(positionHelpPopover);
  }
}

export function openHelpPopover(key, anchorEl) {
  if (activePopoverKey === key && activePopoverAnchor === anchorEl) {
    closeHelpPopover();
    return;
  }
  closeHelpPopover();
  const pop = document.getElementById("helpPopover");
  if (!pop || !anchorEl) return;
  if (!renderHelpPopoverBody(key)) return;
  activePopoverKey = key;
  activePopoverAnchor = anchorEl;
  anchorEl.setAttribute("aria-expanded", "true");
  anchorEl.classList.add("active");
  pop.classList.remove("hidden");
  requestAnimationFrame(positionHelpPopover);
  tourCbs.onHelpExplored(key);
}

export function initHelpPopovers() {
  document.addEventListener("click", (e) => {
    const qBtn = e.target.closest(".help-q-btn[data-help-pop]");
    if (qBtn) {
      e.preventDefault();
      e.stopPropagation();
      qBtn.blur();
      openHelpPopover(qBtn.dataset.helpPop, qBtn);
      return;
    }
    const cta = e.target.closest(".help-pop-cta[data-open-tour]");
    if (cta) {
      e.preventDefault();
      e.stopPropagation();
      const mode = cta.dataset.openTour;
      closeHelpPopover();
      openTour(0, mode);
      return;
    }
    const closeBtn = e.target.closest("#btnHelpPopClose");
    if (closeBtn) {
      e.preventDefault();
      closeHelpPopover();
      return;
    }
    const pop = document.getElementById("helpPopover");
    if (pop && !pop.classList.contains("hidden") && !e.target.closest("#helpPopover")) {
      closeHelpPopover();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.code === "Escape" && activePopoverKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeHelpPopover();
    }
  }, true);

  window.addEventListener("resize", positionHelpPopover);
  window.addEventListener("scroll", positionHelpPopover, { passive: true });
}

export function initTour(cbs) {
  Object.assign(tourCbs, cbs);
  initHelpPopovers();
  for (const [id, mode] of [
    ["btnTour", "tour"],
    ["btnGuide", "guide"],
    ["btnTopGuide", "guide"],
    ["btnSheetGuide", "guide"],
    ["btnFooterShortcutTour", "shortcuts"],
  ]) {
    document.getElementById(id)?.addEventListener("click", (e) => {
      e.currentTarget.blur();
      openTour(0, mode);
    });
  }

  document.querySelectorAll(".tour-mode-tab").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      const nextMode = btn.dataset.tourMode;
      if (!nextMode || !DECK_KEYS[nextMode]) return;
      tourState.mode = nextMode;
      tourState.idx = 0;
      renderTourStep(true);
      tourCbs.onHelpExplored("guide");
    });
  });

  document.getElementById("btnTourClose").addEventListener("click", () => closeTour(true));
  document.getElementById("btnTourSkip").addEventListener("click", () => closeTour(true));
  document.getElementById("btnTourPrev").addEventListener("click", () => prevTourStep());
  document.getElementById("btnTourNext").addEventListener("click", () => nextTourStep());
  const goLearnBtn = document.getElementById("btnTourGoLearn");
  if (goLearnBtn) {
    goLearnBtn.addEventListener("click", () => {
      const curLang = getCurLang();
      try { localStorage.setItem("rhythm_practice_lang", curLang); } catch (_) {}
      markTourSeen("main");
      window.location.href = `learn.html?lang=${encodeURIComponent(curLang)}`;
    });
  }
  const knowBasicsBtn = document.getElementById("btnTourKnowBasics");
  if (knowBasicsBtn) {
    knowBasicsBtn.addEventListener("click", () => nextTourStep());
  }
  document.querySelectorAll(".tour-lang-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      tourCbs.applyLanguage(btn.dataset.tourLang);
    });
  });
  window.addEventListener("resize", () => { if (tourState.open) positionTourElements(); });
  window.addEventListener("scroll", () => { if (tourState.open) positionTourElements(); }, { passive: true });
  window.addEventListener("scrollend", () => { if (tourState.open) positionTourElements(); }, { passive: true });
  syncTourButtonsLanguage();
}
