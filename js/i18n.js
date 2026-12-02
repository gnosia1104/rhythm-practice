// -------------------------------------------------------------------------
// 0. Internationalization Facade (KO / EN / JA / ES)
// -------------------------------------------------------------------------
import { ko } from "./i18n/ko.js";
import { en } from "./i18n/en.js";
import { ja } from "./i18n/ja.js";
import { es } from "./i18n/es.js";

export const I18N = { ko, en, ja, es };
const SUPPORTED_LANGS = ["ko", "ja", "es", "en"];

export function detectDefaultLang() {
  const langs = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || "en"];
  for (const raw of langs) {
    const lc = String(raw || "").toLowerCase();
    const match = SUPPORTED_LANGS.find((code) => lc.startsWith(code));
    if (match) return match;
  }
  return "en";
}

let curLang = detectDefaultLang();
export function getCurLang() { return curLang; }
export function setCurLang(lang) {
  curLang = I18N[lang] ? lang : "en";
  return curLang;
}
try {
  const saved = localStorage.getItem("rhythm_practice_lang");
  if (saved && I18N[saved]) curLang = saved;
} catch (_) {}
try {
  const qLang = new URLSearchParams(location.search || "").get("lang");
  if (qLang && I18N[qLang]) {
    curLang = qLang;
    localStorage.setItem("rhythm_practice_lang", qLang);
  }
} catch (_) {}

export function t(key, ...args) {
  const entry = (I18N[curLang] && I18N[curLang][key]) ?? I18N.ko[key];
  return typeof entry === "function" ? entry(...args) : entry;
}
