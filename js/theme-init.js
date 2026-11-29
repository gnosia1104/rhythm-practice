// Apply persisted Studio Night Mode before first paint (CSP 'self' safe)
try {
  if (localStorage.getItem("rhythm_practice_theme_v1") === "night") {
    document.documentElement.dataset.theme = "night";
  }
} catch (_) {}
