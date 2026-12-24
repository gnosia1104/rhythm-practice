// Apply persisted theme (or OS prefers-color-scheme: dark when unset) before first paint (CSP 'self' safe)
try {
  var savedTheme = localStorage.getItem("rhythm_practice_theme_v1");
  if (savedTheme === "night") {
    document.documentElement.dataset.theme = "night";
  } else if (
    savedTheme !== "light" &&
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    document.documentElement.dataset.theme = "night";
  }
} catch (_) {}
