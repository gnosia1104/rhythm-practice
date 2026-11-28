// Privacy-friendly cookieless analytics wrapper (Umami Cloud)
// Fires strictly anonymous aggregate practice events; NEVER sends OAuth hashes (#access_token),
// PKCE codes (?code=), ghost payloads, or any personal data in URLs.

let sessionCompletedTakes = 0;
let refTracked = false;
let pageViewTracked = false;

export function getSanitizedAnalyticsUrl(rawHref = null) {
  try {
    const href = rawHref || (typeof window !== "undefined" && window.location ? window.location.href : "");
    if (!href) return "/";
    const u = new URL(href, "https://gnosia1104.github.io");
    // Allowlist ONLY safe non-PII query params (never code, access_token, refresh_token, ghost, custom, room)
    const safeQs = new URLSearchParams();
    const lang = u.searchParams.get("lang");
    if (lang && /^(ko|en|ja)$/i.test(lang)) safeQs.set("lang", lang.toLowerCase());
    const qsStr = safeQs.toString();
    return `${u.pathname}${qsStr ? `?${qsStr}` : ""}`;
  } catch (_) {
    return (typeof window !== "undefined" && window.location && window.location.pathname)
      ? window.location.pathname
      : "/";
  }
}

export function trackCleanPageView() {
  if (pageViewTracked) return true;
  const send = () => {
    try {
      if (typeof window !== "undefined" && window.umami && typeof window.umami.track === "function") {
        pageViewTracked = true;
        const cleanUrl = getSanitizedAnalyticsUrl();
        window.umami.track((props) => ({ ...props, url: cleanUrl }));
        return true;
      }
    } catch (_) {}
    return false;
  };
  if (send()) return true;
  // Umami script loads with defer; retry briefly until window.umami attaches
  let attempts = 0;
  const retry = () => {
    attempts += 1;
    if (send() || attempts >= 10) return;
    window.setTimeout(retry, 350);
  };
  if (typeof window !== "undefined") window.setTimeout(retry, 300);
  return false;
}

export function trackEvent(name, data) {
  try {
    if (typeof window !== "undefined" && window.umami && typeof window.umami.track === "function") {
      const cleanUrl = getSanitizedAnalyticsUrl();
      if (data && typeof data === "object") {
        window.umami.track((props) => ({ ...props, url: cleanUrl, name, data }));
      } else {
        window.umami.track((props) => ({ ...props, url: cleanUrl, name }));
      }
      return true;
    }
  } catch (_) {}
  return false;
}

export function getPracticeModeTag(st) {
  if (st.dailyDate) return st.dailyPlus ? "daily+" : "daily";
  if (st.customMode) return "custom";
  if (st.endlessMode) return "endless";
  if (st.rushOn) return "rush";
  if (st.gapClick && st.gapClick !== "OFF") return "gap";
  if (st.fadeBeats > 0) return "fade";
  if (st.pitchMode) return "pitch";
  return "free";
}

export function trackPracticeStart(st, isDemo = false) {
  if (isDemo) {
    trackEvent("demo_play", { level: st.level, bpm: st.bpm, meter: st.timeSig });
    return;
  }
  trackEvent("practice_start", {
    level: st.level,
    meter: st.timeSig,
    bars: st.numBars,
    bpm: st.bpm,
    input: st.inputMode,
    mode: getPracticeModeTag(st),
  });
}

export function trackPracticeComplete(st, { rank, acc, durationSec }) {
  sessionCompletedTakes += 1;
  trackEvent("practice_complete", {
    level: st.level,
    meter: st.timeSig,
    bars: st.numBars,
    bpm: st.bpm,
    input: st.inputMode,
    mode: getPracticeModeTag(st),
    rank,
    acc: Math.round(acc),
    duration_sec: Math.max(1, Math.round(durationSec)),
    take_num: sessionCompletedTakes,
  });
}

export function trackPracticeStop(st, elapsedSec, reason = "stop", phase = "PLAY") {
  trackEvent("practice_stop", {
    level: st.level,
    input: st.inputMode,
    mode: getPracticeModeTag(st),
    reason,
    phase,
    elapsed_sec: Math.max(0, Math.round(elapsedSec)),
  });
}

export function trackRefVisit(rawRef) {
  if (refTracked || !rawRef) return;
  const clean = String(rawRef).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
  if (!clean) return;
  refTracked = true;
  if (trackEvent("ref_visit", { ref: clean })) return;
  // Umami script is loaded with defer; retry briefly until window.umami attaches
  let attempts = 0;
  const retry = () => {
    attempts += 1;
    if (trackEvent("ref_visit", { ref: clean }) || attempts >= 8) return;
    window.setTimeout(retry, 400);
  };
  window.setTimeout(retry, 350);
}

export function trackShare(type, st) {
  trackEvent("share_click", {
    type,
    mode: getPracticeModeTag(st),
  });
}
