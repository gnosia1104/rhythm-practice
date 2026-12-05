// Global & Local Leaderboard Module
// Tracks Top 20 + Your Rank across 4 boards + 5 input-mode filters:
//   Boards:
//     1. Today's Daily (4/4)          -> daily:YYYY-MM-DD
//     2. Today's Daily+ (Odd Meter)   -> dailyplus:YYYY-MM-DD
//     3. Endless Survival (HP)        -> endless:all
//     4. Endless + Sudden Death (3M)  -> endless_sd3:all
//   Input Filters: ALL | KEY | AUDIO | MIDI | PAD
// Uses Supabase Anonymous Auth (auth.uid()) + hardened RPCs (get_leaderboard / submit_leaderboard_score),
// never exposes user_id/client_id in queries, and gracefully falls back to local personal bests.
import { t } from "./i18n.js";
import { getTodayDateStr } from "./rhythm.js";
import { getEquippedTitleAndBadges, formatLocalizedTitle } from "./achievements.js?v=20261204g";
import { trackEvent } from "./analytics.js";
import {
  isSupabaseConfigured, getSupabaseClient, getExistingSupabaseUser, ensureSupabaseAuth,
  getPersistentClientId, loadSavedNickname, saveNickname,
} from "./supabase-client.js?v=20261129zf";

const LOCAL_LB_KEY = "rhythm_leaderboard_local_v1";
const MIN_ARCHIVE_DATE = "2025-01-01";
const MAX_ROWS = 20;
const VALID_FILTERS = ["ALL", "KEY", "AUDIO", "MIDI"];

export const lbState = {
  open: false,
  tab: "daily",        // "daily" | "dailyplus" | "endless" | "endless_sd3" | "ranked"
  dailyDate: getTodayDateStr(), // YYYY-MM-DD for Daily / Daily+ archive browsing
  todayAtInit: getTodayDateStr(),
  userPickedArchive: false,
  inputFilter: "ALL",  // "ALL" | "KEY" (KEY+PAD) | "AUDIO" | "MIDI"
  rankedLeague: "tap", // "tap" | "inst"
  mode: "local",       // "online" | "local"
  loading: false,
  clientId: getPersistentClientId(), // used only for default fallback nickname suffix
  rowsByCacheKey: new Map(), // `${boardKey}|${inputFilter}` or `ranked:${league}` -> array of rows
  localBestByBoard: {},      // boardKey -> best local entry
  lastSubmittedByBoard: new Map(),
};

let cbs = {
  onUiChange: () => {},
  setHitBadge: () => {},
  getActiveRankedLeague: () => "tap",
  getRankedDivisionInfo: () => ({ icon: "🎸", label: "Ni 3", color: "#0d9488" }),
  getMyRankedSnapshot: () => null,
  onSyncRankedNickname: async () => false,
  onPlayDailyDate: () => {},
  onBeforeOpen: () => {},
};

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isDailyTab(tab = lbState.tab) {
  return tab === "daily" || tab === "dailyplus";
}

export function shiftDateStr(dateStr, deltaDays) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ""));
  if (!m) return getTodayDateStr();
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(deltaDays || 0)));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

export function clampArchiveDate(dateStr) {
  const today = getTodayDateStr();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ""))) return today;
  if (dateStr > today) return today;
  if (dateStr < MIN_ARCHIVE_DATE) return MIN_ARCHIVE_DATE;
  return dateStr;
}

function daysAgoFromToday(dateStr) {
  const today = getTodayDateStr();
  const mt = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  const md = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ""));
  if (!mt || !md) return 0;
  const tUtc = Date.UTC(Number(mt[1]), Number(mt[2]) - 1, Number(mt[3]));
  const dUtc = Date.UTC(Number(md[1]), Number(md[2]) - 1, Number(md[3]));
  return Math.round((tUtc - dUtc) / 86400000);
}

function boardKeyForTab(tab = lbState.tab, dateStr = lbState.dailyDate) {
  const d = clampArchiveDate(dateStr);
  if (tab === "daily") return `daily:${d}`;
  if (tab === "dailyplus") return `dailyplus:${d}`;
  if (tab === "endless_sd3") return "endless_sd3:all";
  return "endless:all";
}

function cacheKeyFor(boardKey, inputFilter = lbState.inputFilter) {
  return `${boardKey}|${inputFilter}`;
}

function isSurvivalTab(tab = lbState.tab) {
  return tab === "endless" || tab === "endless_sd3";
}

function matchesInputFilter(entryMode, filter = lbState.inputFilter) {
  const f = String(filter || "ALL").toUpperCase();
  if (f === "ALL") return true;
  const m = String(entryMode || "KEY").toUpperCase();
  if (f === "KEY") return m === "KEY" || m === "PAD";
  if (f === "AUDIO") return m === "AUDIO" || m === "BOTH";
  return m === f;
}

function loadLocalBests() {
  try {
    const raw = localStorage.getItem(LOCAL_LB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        lbState.localBestByBoard = parsed;
      }
    }
  } catch (_) {}
}

function persistLocalBests() {
  try {
    const keys = Object.keys(lbState.localBestByBoard);
    if (keys.length > 20) {
      keys.sort().slice(0, keys.length - 20).forEach((k) => {
        if (!k.endsWith(":all")) delete lbState.localBestByBoard[k];
      });
    }
    localStorage.setItem(LOCAL_LB_KEY, JSON.stringify(lbState.localBestByBoard));
  } catch (_) {}
}

function isBetterEntry(next, prev, survival) {
  if (!prev) return true;
  if (survival) {
    if ((next.bars || 0) !== (prev.bars || 0)) return (next.bars || 0) > (prev.bars || 0);
    if ((next.acc || 0) !== (prev.acc || 0)) return (next.acc || 0) > (prev.acc || 0);
    return (next.bpm || 0) > (prev.bpm || 0);
  }
  if ((next.score || 0) !== (prev.score || 0)) return (next.score || 0) > (prev.score || 0);
  if ((next.sd_ms || 0) !== (prev.sd_ms || 0)) return (next.sd_ms || 999) < (prev.sd_ms || 999);
  return (next.acc || 0) > (prev.acc || 0);
}

export function getEffectiveLeaderboardNickname() {
  const inp = document.getElementById("lbNickInput");
  const fromInput = inp ? inp.value.trim() : "";
  if (fromInput) return saveNickname(fromInput);
  const saved = loadSavedNickname();
  if (saved) return saved;
  return `Player-${lbState.clientId.slice(-4)}`;
}

function getEffectiveNickname() {
  return getEffectiveLeaderboardNickname();
}

function setLbMsg(text, color = "var(--muted)") {
  const el = document.getElementById("lbMsg");
  if (!el) return;
  el.style.color = color;
  el.textContent = text;
}

export async function fetchLeaderboardTab(tab = lbState.tab, inputFilter = lbState.inputFilter) {
  if (tab === "ranked") {
    const lg = lbState.rankedLeague === "inst" ? "inst" : "tap";
    const cKey = `ranked:${lg}`;
    lbState.loading = true;
    renderLeaderboardUi();

    if (isSupabaseConfigured()) {
      try {
        const sb = await getSupabaseClient();
        await getExistingSupabaseUser();
        const { data, error } = await sb.rpc("get_ranked_leaderboard", {
          p_league: lg,
          p_limit: 50,
        });
        if (!error && Array.isArray(data)) {
          lbState.mode = "online";
          lbState.rowsByCacheKey.set(cKey, data);
          lbState.loading = false;
          setLbMsg(t("lbRankedHint"), "var(--muted)");
          renderLeaderboardUi();
          return data;
        }
        lbState.mode = "local";
      } catch (_) {
        lbState.mode = "local";
      }
    } else {
      lbState.mode = "local";
    }

    const snap = cbs.getMyRankedSnapshot(lg);
    const localRows = snap ? [{ ...snap, is_me: true }] : [];
    lbState.rowsByCacheKey.set(cKey, localRows);
    lbState.loading = false;
    setLbMsg(t("lbLocalHint"), "var(--muted)");
    renderLeaderboardUi();
    return localRows;
  }

  const boardKey = boardKeyForTab(tab);
  const filter = VALID_FILTERS.includes(inputFilter) ? inputFilter : "ALL";
  const cKey = cacheKeyFor(boardKey, filter);
  lbState.loading = true;
  renderLeaderboardUi();

  if (isSupabaseConfigured()) {
    try {
      const sb = await getSupabaseClient();
      // Read-only session check (NEVER creates a new anonymous user on passive browsing — saves Supabase MAU)
      await getExistingSupabaseUser();
      const { data, error } = await sb.rpc("get_leaderboard", {
        p_board_key: boardKey,
        p_input_mode: filter,
        p_limit: MAX_ROWS,
      });
      if (!error && Array.isArray(data)) {
        lbState.mode = "online";
        lbState.rowsByCacheKey.set(cKey, data);
        lbState.loading = false;
        setLbMsg(t("lbOnlineHint"), "var(--muted)");
        renderLeaderboardUi();
        return data;
      }
      lbState.mode = "local";
    } catch (_) {
      lbState.mode = "local";
    }
  } else {
    lbState.mode = "local";
  }

  // Graceful local fallback: show user's own saved best on this board if it matches filter
  const mine = lbState.localBestByBoard[boardKey];
  const localRows = (mine && matchesInputFilter(mine.input_mode, filter))
    ? [{ ...mine, is_me: true }]
    : [];
  lbState.rowsByCacheKey.set(cKey, localRows);
  lbState.loading = false;
  setLbMsg(t("lbLocalHint"), "var(--muted)");
  renderLeaderboardUi();
  return localRows;
}

async function submitEntryToSupabase(entry) {
  if (!isSupabaseConfigured()) return { ok: false, reason: "unconfigured" };
  try {
    const sb = await getSupabaseClient();
    const user = await ensureSupabaseAuth();
    if (!user || !user.id) {
      return { ok: false, reason: "auth_required" };
    }
    const payload = {
      p_board_key: entry.board_key,
      p_nickname: entry.nickname,
      p_title: entry.title || "",
      p_score: Math.max(0, Math.round(entry.score || 0)),
      p_max_score: Math.max(0, Math.round(entry.max_score || 0)),
      p_bars: Math.max(0, Math.round(entry.bars || 0)),
      p_acc: Number((entry.acc || 0).toFixed(1)),
      p_sd_ms: Number((entry.sd_ms || 0).toFixed(1)),
      p_rank_grade: ["S+", "S", "A", "B", "C", "D"].includes(entry.rank_grade) ? entry.rank_grade : "D",
      p_bpm: Math.max(40, Math.min(180, Math.round(entry.bpm || 60))),
      p_level: Math.max(1, Math.min(12, Math.round(entry.level || 1))),
      p_input_mode: ["KEY", "AUDIO", "MIDI", "PAD", "BOTH"].includes(entry.input_mode) ? entry.input_mode : "KEY",
      p_engine_ver: String(entry.engine_ver || "unknown").slice(0, 16),
    };
    let { data, error } = await sb.rpc("submit_leaderboard_score", payload);
    // Backward-compatible fallback if live Supabase RPC hasn't added p_engine_ver yet
    if (error && (String(error.code || "") === "PGRST202" || String(error.message || "").includes("p_engine_ver") || String(error.message || "").includes("Could not find the function"))) {
      const legacyPayload = { ...payload };
      delete legacyPayload.p_engine_ver;
      ({ data, error } = await sb.rpc("submit_leaderboard_score", legacyPayload));
      if (error && legacyPayload.p_rank_grade === "D" && (String(error.message || "").includes("invalid_rank_grade") || String(error.message || "").includes("chk_lb_rank"))) {
        ({ data, error } = await sb.rpc("submit_leaderboard_score", { ...legacyPayload, p_rank_grade: "C" }));
      }
    } else if (error && payload.p_rank_grade === "D" && (String(error.message || "").includes("invalid_rank_grade") || String(error.message || "").includes("chk_lb_rank"))) {
      // Backward-compatible fallback if live Supabase DB constraint hasn't been migrated to allow 'D' yet
      ({ data, error } = await sb.rpc("submit_leaderboard_score", { ...payload, p_rank_grade: "C" }));
    }
    if (!error) {
      lbState.mode = "online";
      lbState.lastSubmittedByBoard.set(entry.board_key, Date.now());
      trackEvent("leaderboard_submit", { board: entry.board_key.split(":")[0], mode: entry.input_mode });
      const sanitized = Boolean(data && data.nickname_sanitized);
      const savedNick = (data && data.nickname) || entry.nickname;
      return { ok: true, reason: null, nicknameSanitized: sanitized, savedNick };
    }
    const msg = String(error.message || "");
    if (msg.includes("rate_limited")) return { ok: false, reason: "rate_limited" };
    if (msg.includes("auth_required")) return { ok: false, reason: "auth_required" };
    return { ok: false, reason: msg || "rpc_error" };
  } catch (_) {
    return { ok: false, reason: "network_error" };
  }
}

export async function recordLeaderboardRun({
  tab, // "daily" | "dailyplus" | "endless" | "endless_sd3"
  dateStr = null,
  score = 0,
  maxScore = 0,
  bars = 0,
  acc = 0,
  sd = 0,
  rank = "D",
  bpm = 60,
  level = 1,
  inputMode = "KEY",
  engineVer = "unknown",
  skipRemote = false,
  serverRes = null,
}) {
  if (!tab) return;
  const survival = isSurvivalTab(tab);
  if (survival && bars <= 0) return;
  if (!survival && score <= 0) return;
  if (!survival && maxScore > 0 && score > maxScore) return;

  const targetDate = dateStr ? clampArchiveDate(dateStr) : getTodayDateStr();
  // Past Daily / Daily+ boards (yesterday and earlier) are immutable Hall-of-Fame archives: never mutate or submit
  if (!survival && targetDate !== getTodayDateStr()) {
    return;
  }
  const boardKey = survival
    ? boardKeyForTab(tab)
    : `${tab}:${targetDate}`;
  const { titleId } = getEquippedTitleAndBadges();
  const cleanMode = ["KEY", "AUDIO", "MIDI", "PAD", "BOTH"].includes(String(inputMode || "").toUpperCase())
    ? String(inputMode).toUpperCase()
    : "KEY";
  const cleanRank = ["S+", "S", "A", "B", "C", "D"].includes(String(rank || "").toUpperCase())
    ? String(rank).toUpperCase()
    : "D";

  const entry = {
    board_key: boardKey,
    nickname: (serverRes && serverRes.nickname) || getEffectiveNickname(),
    title: titleId ? String(titleId).slice(0, 24) : "",
    score: Math.max(0, Math.round(score)),
    max_score: Math.max(0, Math.round(maxScore)),
    bars: Math.max(0, Math.round(bars)),
    acc: Math.max(0, Math.min(100, Number(acc) || 0)),
    sd_ms: Math.max(0, Math.min(500, Number(sd) || 0)),
    rank_grade: cleanRank,
    bpm: Math.max(40, Math.min(180, Math.round(bpm || 60))),
    level: Math.max(1, Math.min(12, Math.round(level || 1))),
    input_mode: cleanMode,
    engine_ver: String(engineVer || "unknown").slice(0, 16),
    updated_at: new Date().toISOString(),
  };

  const prev = lbState.localBestByBoard[boardKey];
  if (isBetterEntry(entry, prev, survival)) {
    lbState.localBestByBoard[boardKey] = entry;
    persistLocalBests();
  } else if (!skipRemote) {
    return;
  }

  if (skipRemote) {
    if (serverRes && serverRes.ok) {
      lbState.mode = "online";
      lbState.lastSubmittedByBoard.set(boardKey, Date.now());
      trackEvent("leaderboard_submit", { board: boardKey.split(":")[0], mode: entry.input_mode, verified: true });
      if (serverRes.nicknameSanitized) {
        setLbMsg(t("lbNickSanitized", serverRes.nickname), "var(--amber)");
      }
      if (lbState.open) {
        await fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
        if (serverRes.nicknameSanitized) setLbMsg(t("lbNickSanitized", serverRes.nickname), "var(--amber)");
      }
    }
    return;
  }

  const res = await submitEntryToSupabase(entry);
  if (res.ok && res.nicknameSanitized) {
    setLbMsg(t("lbNickSanitized", res.savedNick), "var(--amber)");
  }
  if (lbState.open) {
    if (res.ok) {
      await fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
      if (res.nicknameSanitized) setLbMsg(t("lbNickSanitized", res.savedNick), "var(--amber)");
    } else if (!res.reason || res.reason === "unconfigured" || res.reason === "network_error") {
      const cKey = cacheKeyFor(boardKey, lbState.inputFilter);
      const localRows = matchesInputFilter(entry.input_mode, lbState.inputFilter)
        ? [{ ...entry, is_me: true }]
        : [];
      lbState.rowsByCacheKey.set(cKey, localRows);
      renderLeaderboardUi();
    }
  }
}

export function renderLeaderboardUi() {
  const bar = document.getElementById("lbBar");
  const btn = document.getElementById("btnLeaderboard");
  if (btn) btn.classList.toggle("active", lbState.open);
  if (!bar) return;

  const badge = document.getElementById("lbModeBadge");
  if (badge) {
    badge.textContent = lbState.mode === "online" ? t("lbBadgeOnline") : t("lbBadgeLocal");
    badge.className = `room-mode-pill ${lbState.mode === "online" ? "online" : "local"}`;
  }

  document.querySelectorAll(".lb-tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.lbTab === lbState.tab);
  });
  const isRankedTab = lbState.tab === "ranked";
  const dailyTab = isDailyTab(lbState.tab);
  const dateRow = document.getElementById("lbDateRow");
  if (dateRow) {
    dateRow.classList.toggle("hidden", !dailyTab);
    if (dailyTab) {
      const today = getTodayDateStr();
      const activeDate = clampArchiveDate(lbState.dailyDate);
      lbState.dailyDate = activeDate;
      const ago = daysAgoFromToday(activeDate);
      const dateIn = document.getElementById("lbDateInput");
      if (dateIn) {
        dateIn.min = MIN_ARCHIVE_DATE;
        dateIn.max = today;
        dateIn.value = activeDate;
      }
      const nextBtn = document.getElementById("btnLbNextDay");
      if (nextBtn) nextBtn.disabled = activeDate >= today;
      const prevBtn = document.getElementById("btnLbPrevDay");
      if (prevBtn) prevBtn.disabled = activeDate <= MIN_ARCHIVE_DATE;
      const todayBtn = document.getElementById("btnLbToday");
      if (todayBtn) todayBtn.classList.toggle("hidden", activeDate === today);
      const badgeEl = document.getElementById("lbDateBadge");
      if (badgeEl) {
        badgeEl.textContent = ago === 0 ? t("lbDateToday") : t("lbDateArchive");
        badgeEl.classList.toggle("archive", ago >= 1);
      }
    }
  }
  const filterRow = document.getElementById("lbFilterRow");
  const leagueRow = document.getElementById("lbLeagueRow");
  const nickPair = document.getElementById("lbNickPair");
  if (filterRow) filterRow.classList.toggle("hidden", isRankedTab);
  if (leagueRow) leagueRow.classList.toggle("hidden", !isRankedTab);
  if (nickPair) nickPair.classList.toggle("hidden", isRankedTab);

  document.querySelectorAll(".lb-filter-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.lbFilter === lbState.inputFilter);
  });
  document.querySelectorAll(".lb-league-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.lbLeague === lbState.rankedLeague);
  });

  const listEl = document.getElementById("lbList");
  if (!listEl) return;

  if (lbState.loading) {
    listEl.innerHTML = `<div class="lb-empty">${escapeHtml(t("lbLoading"))}</div>`;
    return;
  }

  if (isRankedTab) {
    const lg = lbState.rankedLeague === "inst" ? "inst" : "tap";
    const rows = lbState.rowsByCacheKey.get(`ranked:${lg}`) || [];
    const myRankEl = document.getElementById("lbMyRank");
    if (myRankEl) {
      const myIdx = rows.findIndex((r) => Boolean(r.is_me));
      if (myIdx >= 0) {
        const r = rows[myIdx];
        myRankEl.textContent = t("lbMyRankFmt", myIdx + 1, `${Number(r.rp || 0).toLocaleString()} RP`);
        myRankEl.classList.remove("hidden");
      } else {
        myRankEl.classList.add("hidden");
      }
    }
    if (!rows.length) {
      listEl.innerHTML = `<div class="lb-empty">${escapeHtml(t("lbRankedEmpty"))}</div>`;
      return;
    }
    listEl.innerHTML = rows.map((r, idx) => {
      const isMe = Boolean(r.is_me);
      const medal = idx === 0 ? "🥇" : (idx === 1 ? "🥈" : (idx === 2 ? "🥉" : `#${idx + 1}`));
      const rpVal = Math.max(0, Math.round(Number(r.rp) || 0));
      const peakVal = Math.max(rpVal, Math.round(Number(r.peak_rp) || rpVal));
      const wins = Math.max(0, Number(r.wins) || 0);
      const losses = Math.max(0, Number(r.losses) || 0);
      const draws = Math.max(0, Number(r.draws) || 0);
      const total = wins + losses + draws;
      const wr = total > 0 ? Math.round((wins / total) * 100) : 0;
      const divInfo = cbs.getRankedDivisionInfo(rpVal);
      const tierPill = `<span class="lb-tier-pill" style="border-color:${escapeHtml(divInfo.color)};color:${escapeHtml(divInfo.color)}">${escapeHtml(divInfo.icon)} ${escapeHtml(divInfo.label)}</span>`;
      const meTag = isMe ? `<span class="room-me-tag">YOU</span>` : "";
      const subTxt = t("lbRankedStats", wins, losses, draws, wr, peakVal);
      return `<div class="lb-row${isMe ? " is-me" : ""}${idx < 3 ? " is-top" : ""}">
        <span class="lb-rank">${medal}</span>
        <div class="lb-player">
          <div class="lb-name-line">
            <span class="lb-name">${escapeHtml(r.nickname || "Player")}</span>
            ${tierPill}${meTag}
          </div>
          <div class="lb-sub">${escapeHtml(subTxt)}</div>
        </div>
        <div class="lb-score-col">
          <strong>${escapeHtml(rpVal.toLocaleString())} RP</strong>
        </div>
      </div>`;
    }).join("");
    return;
  }

  const boardKey = boardKeyForTab(lbState.tab);
  const survival = isSurvivalTab(lbState.tab);
  const rows = lbState.rowsByCacheKey.get(cacheKeyFor(boardKey, lbState.inputFilter)) || [];
  const myRankEl = document.getElementById("lbMyRank");
  if (myRankEl) {
    const myIdx = rows.findIndex((r) => Boolean(r.is_me));
    if (myIdx >= 0) {
      const r = rows[myIdx];
      const val = survival ? `${r.bars}B` : Number(r.score || 0).toLocaleString();
      myRankEl.textContent = t("lbMyRankFmt", myIdx + 1, val);
      myRankEl.classList.remove("hidden");
    } else {
      myRankEl.classList.add("hidden");
    }
  }
  if (!rows.length) {
    const emptyMsg = (dailyTab && daysAgoFromToday(lbState.dailyDate) >= 1)
      ? t("lbArchiveEmpty", lbState.dailyDate)
      : t("lbEmpty");
    listEl.innerHTML = `<div class="lb-empty">${escapeHtml(emptyMsg)}</div>`;
    return;
  }

  listEl.innerHTML = rows.map((r, idx) => {
    const isMe = Boolean(r.is_me);
    const medal = idx === 0 ? "🥇" : (idx === 1 ? "🥈" : (idx === 2 ? "🥉" : `#${idx + 1}`));
    const localizedTitle = formatLocalizedTitle(r.title);
    const titlePill = localizedTitle ? `<span class="lb-title-pill">${escapeHtml(localizedTitle)}</span>` : "";
    const meTag = isMe ? `<span class="room-me-tag">YOU</span>` : "";
    const mainVal = survival
      ? `${r.bars}B`
      : `${Number(r.score || 0).toLocaleString()}`;
    const metaVal = survival
      ? `Lv${r.level || 1} · ${r.bpm || 60}BPM · ${Number(r.acc || 0).toFixed(0)}%`
      : `${r.rank_grade || "—"} · ${Number(r.acc || 0).toFixed(0)}% · ±${Number(r.sd_ms || 0).toFixed(0)}ms`;
    return `<div class="lb-row${isMe ? " is-me" : ""}${idx < 3 ? " is-top" : ""}">
      <span class="lb-rank">${medal}</span>
      <div class="lb-player">
        <div class="lb-name-line">
          <span class="lb-name">${escapeHtml(r.nickname || "Player")}</span>
          ${titlePill}${meTag}
        </div>
        <div class="lb-sub">${escapeHtml(metaVal)} · ${escapeHtml(r.input_mode || "KEY")}</div>
      </div>
      <div class="lb-score-col">
        <strong>${escapeHtml(mainVal)}</strong>
      </div>
    </div>`;
  }).join("");
}

export function syncLeaderboardLanguage() {
  const setTxt = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  };
  setTxt("btnLbText", "btnLeaderboard");
  setTxt("lblLbTitle", "lbTitle");
  setTxt("btnLbRefresh", "lbRefresh");
  setTxt("btnLbSaveNick", "lbSaveNick");
  setTxt("btnOpenLbFromResult", "btnOpenLb");
  setTxt("btnLbToday", "lbTodayBtn");
  setTxt("btnLbPlayDate", "lbPlayDateBtn");
  const prevBtn = document.getElementById("btnLbPrevDay");
  if (prevBtn) prevBtn.title = t("lbPrevDayTip");
  const nextBtn = document.getElementById("btnLbNextDay");
  if (nextBtn) nextBtn.title = t("lbNextDayTip");

  const nickIn = document.getElementById("lbNickInput");
  if (nickIn) nickIn.placeholder = t("roomNickPlaceholder");

  const tabMap = {
    daily: "lbTabDaily",
    dailyplus: "lbTabDailyPlus",
    endless: "lbTabEndless",
    endless_sd3: "lbTabEndlessSd",
    ranked: "lbTabRanked",
  };
  document.querySelectorAll(".lb-tab-btn").forEach((b) => {
    const key = tabMap[b.dataset.lbTab];
    if (key) b.textContent = t(key);
  });

  const filterMap = {
    ALL: "lbFilterAll",
    KEY: "lbFilterKey",
    AUDIO: "lbFilterAudio",
    MIDI: "lbFilterMidi",
  };
  document.querySelectorAll(".lb-filter-btn").forEach((b) => {
    const key = filterMap[b.dataset.lbFilter];
    if (key) b.textContent = t(key);
  });

  const leagueMap = {
    tap: "lbLeagueTap",
    inst: "lbLeagueInst",
  };
  document.querySelectorAll(".lb-league-btn").forEach((b) => {
    const key = leagueMap[b.dataset.lbLeague];
    if (key) b.textContent = t(key);
  });

  setLbMsg(lbState.mode === "online" ? (lbState.tab === "ranked" ? t("lbRankedHint") : t("lbOnlineHint")) : t("lbLocalHint"));
  renderLeaderboardUi();
}

function syncDailyDateRollover(forceTodayIfNotArchive = false) {
  const realToday = getTodayDateStr();
  if (realToday !== lbState.todayAtInit) {
    if (!lbState.userPickedArchive || lbState.dailyDate === lbState.todayAtInit) {
      lbState.dailyDate = realToday;
      lbState.userPickedArchive = false;
    }
    lbState.todayAtInit = realToday;
  } else if (forceTodayIfNotArchive && !lbState.userPickedArchive) {
    lbState.dailyDate = realToday;
  }
}

function clearStatsDateQueryIfToday() {
  if (location.protocol === "file:") return;
  try {
    const url = new URL(location.href);
    if (url.searchParams.has("date") && lbState.dailyDate === getTodayDateStr()) {
      url.searchParams.delete("date");
      history.replaceState(null, "", url.pathname + url.search);
    }
  } catch (_) {}
}

export function toggleLeaderboardBar(forceOpen = null, targetTab = null, targetLeague = null, targetDate = null) {
  const bar = document.getElementById("lbBar");
  if (!bar) return;
  if (targetTab) lbState.tab = targetTab;
  if (targetDate) {
    const clamped = clampArchiveDate(targetDate);
    lbState.dailyDate = clamped;
    lbState.userPickedArchive = clamped !== getTodayDateStr();
  } else {
    syncDailyDateRollover(true);
  }
  if (targetLeague === "tap" || targetLeague === "inst") {
    lbState.rankedLeague = targetLeague;
  } else if (targetTab === "ranked") {
    lbState.rankedLeague = cbs.getActiveRankedLeague();
  }
  const open = forceOpen !== null ? forceOpen : bar.classList.contains("hidden");
  if (open) cbs.onBeforeOpen();
  lbState.open = open;
  bar.classList.toggle("hidden", !open);
  cbs.onUiChange();
  if (open) {
    const nickIn = document.getElementById("lbNickInput");
    if (nickIn && !nickIn.value) nickIn.value = loadSavedNickname();
    fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
  } else {
    renderLeaderboardUi();
  }
}

export function initLeaderboard(callbacks = {}) {
  cbs = { ...cbs, ...callbacks };
  loadLocalBests();

  const nickIn = document.getElementById("lbNickInput");
  if (nickIn) nickIn.value = loadSavedNickname();

  const bar = document.getElementById("lbBar");
  const btnOpen = document.getElementById("btnLeaderboard");
  if (bar && btnOpen) {
    btnOpen.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleLeaderboardBar();
    });
  }
  const btnClose = document.getElementById("btnLbClose");
  if (btnClose) {
    btnClose.addEventListener("click", () => toggleLeaderboardBar(false));
  }
  const btnRefresh = document.getElementById("btnLbRefresh");
  if (btnRefresh) {
    btnRefresh.addEventListener("click", (e) => {
      e.currentTarget.blur();
      fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
    });
  }
  const btnSaveNick = document.getElementById("btnLbSaveNick");
  const applyNickAndSync = async () => {
    if (!nickIn) return;
    const saved = saveNickname(nickIn.value);
    if (!saved) return;
    const roomNick = document.getElementById("roomNickInput");
    if (roomNick && !roomNick.value) roomNick.value = saved;
    await cbs.onSyncRankedNickname(saved);
    if (lbState.tab === "ranked") {
      setLbMsg(t("lbNickSaved", saved), "var(--green)");
      await fetchLeaderboardTab("ranked", lbState.inputFilter);
      return;
    }
    const boardKey = boardKeyForTab(lbState.tab);
    const mine = lbState.localBestByBoard[boardKey];
    const canSyncCurrentBoard = !isDailyTab(lbState.tab) || daysAgoFromToday(lbState.dailyDate) === 0;
    if (mine && canSyncCurrentBoard) {
      const { titleId } = getEquippedTitleAndBadges();
      mine.nickname = saved;
      mine.title = titleId ? String(titleId).slice(0, 24) : "";
      const res = await submitEntryToSupabase(mine);
      if (res.reason === "rate_limited") {
        setLbMsg(t("lbRateLimited"), "var(--amber)");
        return;
      }
      if (res.reason === "auth_required") {
        persistLocalBests();
        setLbMsg(t("lbAuthNeeded"), "var(--amber)");
        return;
      }
      if (res.ok && res.nicknameSanitized) {
        mine.nickname = res.savedNick;
        persistLocalBests();
        await fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
        setLbMsg(t("lbNickSanitized", res.savedNick), "var(--amber)");
        return;
      }
      persistLocalBests();
    }
    setLbMsg(t("lbNickSaved", saved), "var(--green)");
    await fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
  };
  if (btnSaveNick) {
    btnSaveNick.addEventListener("click", (e) => {
      e.currentTarget.blur();
      applyNickAndSync();
    });
  }
  if (nickIn) {
    nickIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        applyNickAndSync();
      }
    });
  }

  document.querySelectorAll(".lb-tab-btn").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.currentTarget.blur();
      const nextTab = b.dataset.lbTab;
      if (!nextTab) return;
      lbState.tab = nextTab;
      if (isDailyTab(nextTab)) {
        syncDailyDateRollover(true);
      }
      if (nextTab === "ranked" && !lbState.rankedLeague) {
        lbState.rankedLeague = cbs.getActiveRankedLeague();
      }
      fetchLeaderboardTab(nextTab, lbState.inputFilter);
    });
  });

  document.querySelectorAll(".lb-filter-btn").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.currentTarget.blur();
      const nextFilter = b.dataset.lbFilter;
      if (!nextFilter || !VALID_FILTERS.includes(nextFilter)) return;
      lbState.inputFilter = nextFilter;
      fetchLeaderboardTab(lbState.tab, nextFilter);
    });
  });

  document.querySelectorAll(".lb-league-btn").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.currentTarget.blur();
      const nextLg = b.dataset.lbLeague === "inst" ? "inst" : "tap";
      lbState.rankedLeague = nextLg;
      fetchLeaderboardTab("ranked", lbState.inputFilter);
    });
  });

  const btnPrevDay = document.getElementById("btnLbPrevDay");
  if (btnPrevDay) {
    btnPrevDay.addEventListener("click", (e) => {
      e.currentTarget.blur();
      lbState.dailyDate = clampArchiveDate(shiftDateStr(lbState.dailyDate, -1));
      lbState.userPickedArchive = lbState.dailyDate !== getTodayDateStr();
      fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
    });
  }
  const btnNextDay = document.getElementById("btnLbNextDay");
  if (btnNextDay) {
    btnNextDay.addEventListener("click", (e) => {
      e.currentTarget.blur();
      lbState.dailyDate = clampArchiveDate(shiftDateStr(lbState.dailyDate, 1));
      lbState.userPickedArchive = lbState.dailyDate !== getTodayDateStr();
      clearStatsDateQueryIfToday();
      fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
    });
  }
  const btnToday = document.getElementById("btnLbToday");
  if (btnToday) {
    btnToday.addEventListener("click", (e) => {
      e.currentTarget.blur();
      lbState.dailyDate = getTodayDateStr();
      lbState.todayAtInit = lbState.dailyDate;
      lbState.userPickedArchive = false;
      clearStatsDateQueryIfToday();
      fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
    });
  }
  const dateIn = document.getElementById("lbDateInput");
  if (dateIn) {
    dateIn.addEventListener("change", (e) => {
      lbState.dailyDate = clampArchiveDate(e.target.value);
      lbState.userPickedArchive = lbState.dailyDate !== getTodayDateStr();
      clearStatsDateQueryIfToday();
      e.target.blur();
      fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
    });
  }
  const btnPlayDate = document.getElementById("btnLbPlayDate");
  if (btnPlayDate) {
    btnPlayDate.addEventListener("click", (e) => {
      e.currentTarget.blur();
      syncDailyDateRollover(false);
      const dateStr = clampArchiveDate(lbState.dailyDate);
      const isPlus = lbState.tab === "dailyplus";
      toggleLeaderboardBar(false);
      cbs.onPlayDailyDate(dateStr, isPlus);
    });
  }

  const refreshOnResume = () => {
    const before = lbState.dailyDate;
    syncDailyDateRollover(false);
    if (lbState.open && lbState.dailyDate !== before && isDailyTab(lbState.tab)) {
      fetchLeaderboardTab(lbState.tab, lbState.inputFilter);
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshOnResume();
  });
  window.addEventListener("pageshow", () => refreshOnResume());

  syncLeaderboardLanguage();
}
