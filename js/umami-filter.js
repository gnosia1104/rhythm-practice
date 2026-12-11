// Umami tracker data-before-send hook (CSP-safe external script; no inline JS).
// Blocks headless/automated browsers (navigator.webdriver, Playwright, Puppeteer, etc.)
// and strips sensitive query params (OAuth tokens, ghost/custom/room payloads) from auto-tracked URLs.
(function () {
  function isAutomatedBot() {
    try {
      if (typeof navigator !== "undefined") {
        if (navigator.webdriver === true) return true;
        var ua = String(navigator.userAgent || "");
        if (/HeadlessChrome|PhantomJS|Playwright|Puppeteer|Selenium|WebDriver/i.test(ua)) return true;
      }
      if (typeof window !== "undefined") {
        if (window.__playwright || window.__pw_manual || window.__puppeteer_evaluation_script__ || window.callPhantom || window._phantom) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function sanitizeUrlString(rawUrl) {
    try {
      if (!rawUrl || typeof rawUrl !== "string") return rawUrl;
      var base = (typeof window !== "undefined" && window.location && window.location.origin) ? window.location.origin : "http://localhost";
      var u = new URL(rawUrl, base);
      var safeQs = new URLSearchParams();
      var lang = u.searchParams.get("lang");
      if (lang && /^(ko|en|ja|es)$/i.test(lang)) safeQs.set("lang", lang.toLowerCase());
      var tab = u.searchParams.get("tab");
      if (tab && /^(leaderboard|analytics|achievements)$/i.test(tab)) safeQs.set("tab", tab.toLowerCase());
      var qs = safeQs.toString();
      return u.pathname + (qs ? "?" + qs : "");
    } catch (_) {
      return rawUrl;
    }
  }

  window.__rsrIsAutomatedBot = isAutomatedBot;
  window.umamiBeforeSend = function (_type, payload) {
    if (isAutomatedBot()) return false;
    if (payload && typeof payload === "object" && typeof payload.url === "string") {
      payload.url = sanitizeUrlString(payload.url);
    }
    return payload;
  };
})();
