// Real-Time Multiplayer Room Engine (Gartic Phone / Kahoot style)
// Supports Supabase Realtime (Broadcast + Presence) when SUPABASE_URL & SUPABASE_ANON_KEY are set,
// and seamlessly falls back to Local Multi-Tab Mode (BroadcastChannel) for instant zero-config testing!
import { SITE_URL } from "./site-config.js";
import { t } from "./i18n.js";
import { app, currentFullSeedCode, hitWindowSec, tripletsAllowed, getTimeSig } from "./state.js";
import { computeDetailedScore, computeScoreRank, getTimingThresholds } from "./scoring.js";
import { copyToClipboard, flashBtnText } from "./share-card.js?v=20261202a";
import { trackEvent } from "./analytics.js";
import {
  SUPABASE_URL, SUPABASE_ANON_KEY, NICK_STORAGE_KEY,
  isSupabaseConfigured, getSupabaseClient,
} from "./supabase-client.js?v=20261129zf";

export { SUPABASE_URL, SUPABASE_ANON_KEY };

const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Excludes confusing I/O/0/1
export const MAX_ROOM_PLAYERS = 10; // Total room capacity including bots
const CHAT_MUTE_STORAGE_KEY = "rhythm_room_chat_muted_v1";
const HOST_SESSION_PREFIX = "rhythm_room_host_";
const LAST_ROOM_SESSION_KEY = "rhythm_room_last_v1";
const BOT_PROFILES = [
  { name: "ChillRookie", skill: 0.80, restErrProb: 0.12, meanBias: 14,  sd: 44 }, // Easy (C~B) — fun warm-up opponent
  { name: "GrooveCat",   skill: 0.88, restErrProb: 0.07, meanBias: -10, sd: 32 }, // Normal (B~A) — balanced rival
  { name: "PocketFox",   skill: 0.93, restErrProb: 0.03, meanBias: 5,   sd: 22 }, // Hard (A~S) — beatable boss
];

function gaussianRand() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

let cbs = {
  applyRoomChart: () => {},
  setRoomEndlessMode: () => {},
  triggerRoomStart: () => {},
  unlockAudio: () => {},
  isAudioRunning: () => true,
  playCountdownBeep: () => {},
  onRoomWin: () => {},
  onRoomStateChange: () => {},
  stopRun: () => {},
  newPhrase: () => {},
  setHitBadge: () => {},
  updateMeta: () => {},
};

function randomId(len = 10) {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return out;
}

function generateRoomCode() {
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return code;
}

function sanitizeRoomCode(raw) {
  return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

function parseStrictRoomCode(raw) {
  const trimmed = String(raw || "").trim();
  if (!/^#?[A-Za-z0-9]{3,6}$/.test(trimmed)) return "";
  return trimmed.replace(/^#/, "").toUpperCase();
}

function sanitizeNick(raw) {
  const clean = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 16);
  return clean || `Player-${randomId(3)}`;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const roomState = {
  open: false,
  joined: false,
  transportMode: "local", // "supabase" | "local"
  code: "",
  clientId: randomId(10),
  name: "",
  isHost: false,
  hostToken: "",
  hostSince: 0,
  joinedAt: 0,
  rule: "score", // "score" (Score Attack) | "sd3" (Sudden Death: 3 misses) | "endless" (Endless Survival)
  phase: "LOBBY", // "LOBBY" | "COUNTDOWN" | "PLAYING" | "PODIUM"
  roundId: 0,
  endlessSeed: null,
  chart: null, // { seedCode, customCode, bpm, label }
  players: new Map(), // id -> player state
  bots: [], // bot ids owned by host
  transport: null,
  lastProgressSentMs: 0,
  countdownTimerId: null,
  countdownTickTimers: [],
  countdownSec: 0,
  chatLog: [], // { sys, id, name, text }
  chatMuted: false,
  blockedIds: new Set(),
  lastChatBySender: new Map(),
  botTimers: [],
  botIntervals: [],
  hostCheckTimerId: null,
  podiumCheckTimerId: null,
  applyingRemoteChart: false,
  eliminatedInRound: false,
};

function makePlayerRecord(id, name, isHost = false, isBot = false, hostSince = null, joinedAt = null) {
  const hostFlag = Boolean(isHost) && !isBot;
  return {
    id,
    name,
    isHost: hostFlag,
    isBot: Boolean(isBot),
    hostSince: hostFlag ? (Number.isFinite(Number(hostSince)) && Number(hostSince) > 0 ? Number(hostSince) : Date.now()) : Infinity,
    joinedAt: Number.isFinite(Number(joinedAt)) && Number(joinedAt) > 0 ? Number(joinedAt) : Date.now(),
    status: "READY", // READY | PLAYING | DONE | OUT
    score: 0,
    maxScore: 0,
    acc: 0,
    hits: 0,
    total: 0,
    doneNotes: 0,
    misses: 0,
    rank: "",
    rankCls: "",
    mean: 0,
    sd: 0,
    tight: 0,
    hp: 100,
    survivedBars: 0,
    combo: 0,
  };
}

function resetPlayersForRound(totalNotes = 0) {
  for (const p of roomState.players.values()) {
    p.status = "PLAYING";
    p.score = 0;
    p.maxScore = 0;
    p.acc = 0;
    p.hits = 0;
    p.total = totalNotes;
    p.doneNotes = 0;
    p.misses = 0;
    p.rank = "";
    p.rankCls = "";
    p.mean = 0;
    p.sd = 0;
    p.tight = 0;
    p.hp = 100;
    p.survivedBars = 0;
    p.combo = 0;
  }
  roomState.eliminatedInRound = false;
}

function getCurrentChartPayload() {
  const isCustom = Boolean(app.customMode && app.phrase && app.phrase.customCode);
  const seedCode = isCustom ? "" : currentFullSeedCode();
  const customCode = isCustom ? app.phrase.customCode : "";
  const effTri = tripletsAllowed() ? app.tripletMode : 0;
  const tTag = effTri === 2 ? "T2" : (effTri === 1 ? "T1" : "");
  const lvFlags = `${tTag}${app.staccatoOn ? "S" : ""}${app.ghostOn ? "G" : ""}`;
  const pitchKeyLbl = (app.phrase && app.phrase.pitchMeta && app.phrase.pitchMeta.key) || app.pitchKey || "Bb";
  const pitchTag = app.pitchMode ? ` · ${app.pitchClef === "treble" ? "𝄞" : "𝄢"} ${pitchKeyLbl}` : "";

  const opts = {
    soundOn: Boolean(app.soundOn),
    showBeatNums: Boolean(app.showBeatNums),
    showCursor: Boolean(app.showCursor),
    blindGrade: Boolean(app.blindGrade),
    suddenDeath: Boolean(app.suddenDeath),
    gapClick: app.gapClick || "OFF",
    fadeBeats: Number(app.fadeBeats) || 0,
  };
  const optTags = [];
  if (!opts.soundOn) optTags.push("M×");
  else if (opts.gapClick !== "OFF") optTags.push(`Gap${opts.gapClick}`);
  if (opts.fadeBeats > 0) optTags.push(`Fade${opts.fadeBeats}b`);
  if (opts.blindGrade) optTags.push("Blind");
  if (opts.suddenDeath && roomState.rule === "endless") optTags.push("💀3M");
  if (opts.showBeatNums) optTags.push("+B");
  if (opts.showCursor) optTags.push("+C");
  const optStr = optTags.length ? ` · [${optTags.join(" ")}]` : "";

  const label = isCustom
    ? `Custom · ${app.timeSig} · ${app.numBars}B · ${app.bpm} BPM${pitchTag}${optStr}`
    : `Lv${app.level}${lvFlags} · ${app.timeSig} · ${app.numBars}B · ${app.bpm} BPM${pitchTag}${optStr}`;
  const sig = `${seedCode}|${customCode}|${app.bpm}|${label}|${JSON.stringify(opts)}`;
  return {
    seedCode,
    customCode,
    bpm: app.bpm,
    opts,
    label,
    sig,
  };
}

function persistHostSession() {
  if (!roomState.joined || !roomState.code) return;
  try {
    if (roomState.isHost && roomState.hostToken) {
      sessionStorage.setItem(
        HOST_SESSION_PREFIX + roomState.code,
        JSON.stringify({
          clientId: roomState.clientId,
          hostToken: roomState.hostToken,
          hostSince: roomState.hostSince || Date.now(),
          name: roomState.name,
          rule: roomState.rule,
        })
      );
    }
    sessionStorage.setItem(
      LAST_ROOM_SESSION_KEY,
      JSON.stringify({
        code: roomState.code,
        clientId: roomState.clientId,
        name: roomState.name,
        hostToken: roomState.isHost ? roomState.hostToken : "",
      })
    );
  } catch (_) {}
}

function clearLastRoomSession() {
  try { sessionStorage.removeItem(LAST_ROOM_SESSION_KEY); } catch (_) {}
}

function loadHostSession(code) {
  try {
    const raw = sessionStorage.getItem(HOST_SESSION_PREFIX + code);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.hostToken) return parsed;
    }
  } catch (_) {}
  return null;
}

function syncRoomUrlParam(code) {
  try {
    if (location.protocol === "file:") return;
    const qs = new URLSearchParams(location.search);
    if (code) qs.set("room", code);
    else qs.delete("room");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    history.replaceState(null, "", `${location.pathname}${suffix}`);
  } catch (_) {}
}

function buildRoomInviteUrl(code) {
  const base = location.protocol === "file:"
    ? SITE_URL
    : `${location.origin}${location.pathname}`;
  return `${base}?room=${encodeURIComponent(code)}`;
}

// =========================================================================
// Transport Layer: Supabase Realtime OR Local BroadcastChannel
// =========================================================================
function createLocalTransport(code, onMessage) {
  const chName = `rhythm_room_ch_${code}`;
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(chName) : null;
  if (bc) {
    bc.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || msg.senderId === roomState.clientId) return;
      onMessage(msg);
    };
  }
  return {
    mode: "local",
    send(payload) {
      if (!bc) return;
      try {
        bc.postMessage({ ...payload, senderId: roomState.clientId });
      } catch (_) {}
    },
    close() {
      try { if (bc) bc.close(); } catch (_) {}
    },
  };
}

async function createSupabaseTransport(code, onMessage, onPresenceSync) {
  const sb = await getSupabaseClient();
  const channel = sb.channel(`rhythm-room-${code}`, {
    config: {
      broadcast: { self: false },
      presence: { key: roomState.clientId },
    },
  });

  channel.on("broadcast", { event: "room_msg" }, ({ payload }) => {
    if (!payload || payload.senderId === roomState.clientId) return;
    onMessage(payload);
  });

  channel.on("presence", { event: "sync" }, () => {
    const state = channel.presenceState();
    onPresenceSync(state);
  });

  await new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) { settled = true; reject(new Error("Supabase Realtime timeout")); }
    }, 8000);
    channel.subscribe(async (status) => {
      if (status === "SUBSCRIBED" && !settled) {
        settled = true;
        window.clearTimeout(timer);
        try {
          await channel.track({
            id: roomState.clientId,
            name: roomState.name,
            isHost: roomState.isHost,
            hostSince: roomState.isHost ? (roomState.hostSince || Date.now()) : 0,
            joinedAt: roomState.joinedAt || Date.now(),
          });
        } catch (_) {}
        resolve();
      } else if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && !settled) {
        settled = true;
        window.clearTimeout(timer);
        reject(new Error(`Realtime ${status}`));
      }
    });
  });

  return {
    mode: "supabase",
    send(payload) {
      try {
        return channel.send({
          type: "broadcast",
          event: "room_msg",
          payload: { ...payload, senderId: roomState.clientId },
        });
      } catch (_) {}
    },
    updatePresence() {
      try {
        return channel.track({
          id: roomState.clientId,
          name: roomState.name,
          isHost: roomState.isHost,
          hostSince: roomState.isHost ? (roomState.hostSince || Date.now()) : 0,
          joinedAt: roomState.joinedAt || Date.now(),
        });
      } catch (_) {}
    },
    async close() {
      try { await channel.untrack(); } catch (_) {}
      try { await sb.removeChannel(channel); } catch (_) {}
    },
  };
}

function sendMsg(payload) {
  if (roomState.transport) {
    roomState.transport.send(payload);
  }
}

function syncPresenceMeta() {
  if (roomState.transport && typeof roomState.transport.updatePresence === "function") {
    roomState.transport.updatePresence();
  }
}

function clearBotTimers() {
  for (const id of roomState.botTimers) window.clearTimeout(id);
  roomState.botTimers = [];
  for (const id of roomState.botIntervals) window.clearInterval(id);
  roomState.botIntervals = [];
}

function clearRoundTimers() {
  if (roomState.countdownTimerId) {
    window.clearTimeout(roomState.countdownTimerId);
    roomState.countdownTimerId = null;
  }
  for (const id of roomState.countdownTickTimers) window.clearTimeout(id);
  roomState.countdownTickTimers = [];
  roomState.countdownSec = 0;
  if (roomState.podiumCheckTimerId) {
    window.clearTimeout(roomState.podiumCheckTimerId);
    roomState.podiumCheckTimerId = null;
  }
  clearBotTimers();
}

const CHAT_URL_SCAM_RE = /(?:https?:\/\/\S+|www\.\S+|(?:bit\.ly|tinyurl\.com|t\.me|discord\.gg|open\.kakao\.com|line\.me|youtu\.be)\/\S+|\b[a-z0-9-]{2,}\.(?:com|net|org|kr|jp|io|gg|xyz|co|me|tv|app|top|click|ru|cn)(?:\/\S*)?)/gi;

function sanitizeChatText(raw, isSys = false) {
  let s = String(raw || "").trim().slice(0, 120);
  if (!s || isSys) return s;
  s = s.replace(CHAT_URL_SCAM_RE, "[link blocked]");
  return s;
}

function appendChatMessage({ sys = false, id = "", name = "", text = "" }) {
  const cleanText = sanitizeChatText(text, sys);
  if (!cleanText) return;
  roomState.chatLog.push({ sys, id, name, text: cleanText });
  if (roomState.chatLog.length > 40) roomState.chatLog.shift();
  renderChatLog();
}

function renderChatLog() {
  const logEl = document.getElementById("roomChatLog");
  if (!logEl) return;
  const blockTip = escapeHtml(t("roomBlockTip"));
  const visible = roomState.chatLog.filter((m) => m.sys || !roomState.blockedIds.has(m.id));
  logEl.innerHTML = visible.map((m) => {
    if (m.sys) {
      return `<div class="room-chat-msg is-sys">${escapeHtml(m.text)}</div>`;
    }
    const isMe = m.id === roomState.clientId;
    const blockBtn = !isMe && m.id
      ? `<button type="button" class="chat-block-btn" data-block-id="${escapeHtml(m.id)}" data-block-name="${escapeHtml(m.name)}" title="${blockTip}">🚫</button>`
      : "";
    return `<div class="room-chat-msg${isMe ? " is-me" : ""}"><span class="chat-author">${escapeHtml(m.name)}:</span><span>${escapeHtml(m.text)}</span>${blockBtn}</div>`;
  }).join("");
  logEl.scrollTop = logEl.scrollHeight;

  const unblockBtn = document.getElementById("btnRoomUnblockAll");
  if (unblockBtn) {
    const cnt = roomState.blockedIds.size;
    unblockBtn.classList.toggle("hidden", cnt === 0);
    if (cnt > 0) unblockBtn.textContent = t("roomUnblockAll", cnt);
  }
}

function sendChatMessage(rawText) {
  if (!roomState.joined) return;
  const clean = String(rawText || "").trim().slice(0, 120);
  if (!clean) return;
  const now = performance.now();
  const prev = roomState.lastChatBySender.get(roomState.clientId) || 0;
  if (now - prev < 500) return;
  roomState.lastChatBySender.set(roomState.clientId, now);
  appendChatMessage({ sys: false, id: roomState.clientId, name: roomState.name, text: clean });
  sendMsg({
    type: "chat",
    id: roomState.clientId,
    name: roomState.name,
    text: clean,
  });
}

function syncChatMuteUi() {
  const btn = document.getElementById("btnRoomMuteChat");
  const panel = document.getElementById("roomChatPanel");
  const split = document.getElementById("roomSplit");
  if (btn) {
    btn.textContent = roomState.chatMuted ? t("roomChatOffBtn") : t("roomChatOnBtn");
    btn.classList.toggle("danger", roomState.chatMuted);
  }
  if (panel) panel.classList.toggle("hidden", roomState.chatMuted);
  if (split) split.classList.toggle("chat-muted", roomState.chatMuted);
}

// =========================================================================
// Message Protocol Handler
// =========================================================================
function buildHostSyncPayload() {
  reconcileSingleHost();
  const playersArr = [];
  for (const p of roomState.players.values()) {
    playersArr.push({ ...p, hostSince: p.isHost && Number.isFinite(p.hostSince) ? p.hostSince : 0 });
  }
  return {
    type: "room_state",
    roundId: roomState.roundId,
    phase: roomState.phase,
    rule: roomState.rule,
    chart: roomState.chart || getCurrentChartPayload(),
    players: playersArr,
  };
}

// Enforces the strict single-host invariant across all peers (prevents dual-host split-brain).
// Every peer deterministically picks the exact same single host: earliest valid hostSince, tie-break by id.
function reconcileSingleHost() {
  if (!roomState.joined) return;
  const humans = [...roomState.players.values()].filter((p) => !p.isBot);
  const hosts = humans.filter((p) => p.isHost);
  if (hosts.length > 0 && roomState.hostCheckTimerId) {
    window.clearTimeout(roomState.hostCheckTimerId);
    roomState.hostCheckTimerId = null;
  }
  if (hosts.length <= 1) {
    const soloHost = hosts[0] || null;
    if (soloHost) {
      const shouldBeHost = soloHost.id === roomState.clientId;
      if (roomState.isHost !== shouldBeHost) {
        roomState.isHost = shouldBeHost;
        if (!shouldBeHost) {
          roomState.hostToken = "";
          roomState.hostSince = 0;
        }
        syncPresenceMeta();
        cbs.onRoomStateChange();
      }
    }
    return;
  }

  hosts.sort((a, b) => {
    const ha = (Number.isFinite(a.hostSince) && a.hostSince > 0) ? a.hostSince : Number.MAX_SAFE_INTEGER;
    const hb = (Number.isFinite(b.hostSince) && b.hostSince > 0) ? b.hostSince : Number.MAX_SAFE_INTEGER;
    if (ha !== hb) return ha - hb;
    return String(a.id).localeCompare(String(b.id));
  });
  const winner = hosts[0];
  const wasHost = roomState.isHost;
  for (const p of roomState.players.values()) {
    const isWin = !p.isBot && p.id === winner.id;
    p.isHost = isWin;
    if (!isWin) p.hostSince = Infinity;
  }
  roomState.isHost = (winner.id === roomState.clientId);
  if (wasHost && !roomState.isHost) {
    roomState.hostToken = "";
    roomState.hostSince = 0;
    syncPresenceMeta();
    cbs.onRoomStateChange();
  } else if (!wasHost && roomState.isHost) {
    if (!roomState.hostToken) roomState.hostToken = randomId(16);
    roomState.hostSince = Number.isFinite(winner.hostSince) ? winner.hostSince : Date.now();
    persistHostSession();
    syncPresenceMeta();
    cbs.onRoomStateChange();
  }
}

function ensureRoomHasHost() {
  if (!roomState.joined) return;
  reconcileSingleHost();
  const humans = [...roomState.players.values()].filter((p) => !p.isBot);
  if (!humans.length) return;
  if (humans.some((p) => p.isHost)) return;
  // Elect earliest-joined human (tie-break by id) so a host-left or empty room elects exactly ONE host.
  humans.sort((a, b) => (a.joinedAt - b.joinedAt) || String(a.id).localeCompare(String(b.id)));
  const elected = humans[0];
  if (elected.id === roomState.clientId) {
    const nowTs = Date.now();
    roomState.isHost = true;
    roomState.hostSince = nowTs;
    if (!roomState.hostToken) roomState.hostToken = randomId(16);
    for (const p of roomState.players.values()) {
      p.isHost = (p.id === roomState.clientId);
      p.hostSince = p.isHost ? nowTs : Infinity;
    }
    persistHostSession();
    syncPresenceMeta();
    sendMsg({
      type: "host_reclaim",
      id: roomState.clientId,
      name: roomState.name,
      isHost: true,
      hostSince: nowTs,
      joinedAt: roomState.joinedAt,
    });
    sendMsg(buildHostSyncPayload());
    cbs.onRoomStateChange();
    renderRoomUi();
  }
}

function handleRemotePresenceSync(presenceState) {
  const presentIds = new Set();
  for (const key of Object.keys(presenceState || {})) {
    const metas = presenceState[key] || [];
    for (const m of metas) {
      if (!m || !m.id) continue;
      presentIds.add(m.id);
      if (m.id === roomState.clientId) continue;
      if (!roomState.players.has(m.id)) {
        if (roomState.players.size >= MAX_ROOM_PLAYERS) continue;
        roomState.players.set(
          m.id,
          makePlayerRecord(m.id, m.name || "Player", Boolean(m.isHost), false, m.hostSince, m.joinedAt)
        );
      } else {
        const cur = roomState.players.get(m.id);
        if (m.name) cur.name = m.name;
        cur.isHost = Boolean(m.isHost);
        cur.hostSince = cur.isHost
          ? (Number.isFinite(Number(m.hostSince)) && Number(m.hostSince) > 0 ? Number(m.hostSince) : (Number.isFinite(cur.hostSince) ? cur.hostSince : Date.now()))
          : Infinity;
        if (Number.isFinite(Number(m.joinedAt)) && Number(m.joinedAt) > 0) cur.joinedAt = Number(m.joinedAt);
      }
    }
  }
  // Remove disconnected non-bot players who aren't ourselves
  let removedAny = false;
  let removedHost = false;
  for (const [id, p] of roomState.players.entries()) {
    if (id !== roomState.clientId && !p.isBot && !presentIds.has(id)) {
      if (p.isHost) removedHost = true;
      roomState.players.delete(id);
      removedAny = true;
    }
  }
  reconcileSingleHost();
  // Only run immediate host election when a host actually disconnected!
  // On initial join sync, wait for the discovery timer so a joining guest never self-promotes before seeing the real host.
  if (removedHost) {
    ensureRoomHasHost();
  }
  if (removedAny) checkRoundCompletion();
  if (roomState.isHost) {
    sendMsg(buildHostSyncPayload());
  } else if (![...roomState.players.values()].some((p) => !p.isBot && p.isHost)) {
    if (!roomState.hostCheckTimerId) {
      roomState.hostCheckTimerId = window.setTimeout(() => {
        roomState.hostCheckTimerId = null;
        ensureRoomHasHost();
      }, 1800);
    }
  }
  renderRoomUi();
}

function handleIncomingMessage(msg) {
  if (!roomState.joined || !msg || !msg.type) return;

  if (msg.type === "hello") {
    const isNew = !roomState.players.has(msg.id);
    if (isNew && roomState.players.size >= MAX_ROOM_PLAYERS) {
      if (roomState.isHost) {
        sendMsg({ type: "room_full", targetId: msg.id, max: MAX_ROOM_PLAYERS });
      }
      return;
    }
    const p = roomState.players.get(msg.id)
      || makePlayerRecord(msg.id, msg.name, Boolean(msg.isHost), false, msg.hostSince, msg.joinedAt);
    p.name = msg.name || p.name;
    p.isHost = Boolean(msg.isHost);
    p.hostSince = p.isHost
      ? (Number.isFinite(Number(msg.hostSince)) && Number(msg.hostSince) > 0 ? Number(msg.hostSince) : Date.now())
      : Infinity;
    if (Number.isFinite(Number(msg.joinedAt)) && Number(msg.joinedAt) > 0) p.joinedAt = Number(msg.joinedAt);
    roomState.players.set(msg.id, p);
    reconcileSingleHost();
    if (isNew) appendChatMessage({ sys: true, text: t("roomSysJoin", p.name) });
    // Reply with our own presence (so local multi-tab discovery works instantaneously!)
    sendMsg({
      type: "hello_ack",
      id: roomState.clientId,
      name: roomState.name,
      isHost: roomState.isHost,
      hostSince: roomState.isHost ? roomState.hostSince : 0,
      joinedAt: roomState.joinedAt,
    });
    if (roomState.isHost) {
      sendMsg(buildHostSyncPayload());
    }
    renderRoomUi();
    return;
  }

  if (msg.type === "room_full") {
    if (msg.targetId === roomState.clientId && !roomState.isHost) {
      const maxN = Number(msg.max) || MAX_ROOM_PLAYERS;
      leaveRoom(false).then(() => {
        setRoomStatusMsg(t("roomFullMsg", maxN), "var(--red)");
      });
    }
    return;
  }

  if (msg.type === "hello_ack") {
    if (!roomState.players.has(msg.id) && roomState.players.size >= MAX_ROOM_PLAYERS) return;
    const p = roomState.players.get(msg.id)
      || makePlayerRecord(msg.id, msg.name, Boolean(msg.isHost), false, msg.hostSince, msg.joinedAt);
    p.name = msg.name || p.name;
    p.isHost = Boolean(msg.isHost);
    p.hostSince = p.isHost
      ? (Number.isFinite(Number(msg.hostSince)) && Number(msg.hostSince) > 0 ? Number(msg.hostSince) : Date.now())
      : Infinity;
    if (Number.isFinite(Number(msg.joinedAt)) && Number(msg.joinedAt) > 0) p.joinedAt = Number(msg.joinedAt);
    roomState.players.set(msg.id, p);
    reconcileSingleHost();
    renderRoomUi();
    return;
  }

  if (msg.type === "leave") {
    const left = roomState.players.get(msg.id);
    roomState.players.delete(msg.id);
    if (left) appendChatMessage({ sys: true, text: t("roomSysLeave", left.name) });
    ensureRoomHasHost();
    checkRoundCompletion();
    renderRoomUi();
    return;
  }

  if (msg.type === "chat") {
    if (roomState.chatMuted || roomState.blockedIds.has(msg.id)) return;
    const now = performance.now();
    const prev = roomState.lastChatBySender.get(msg.id) || 0;
    if (now - prev < 500) return; // basic per-sender flood protection
    roomState.lastChatBySender.set(msg.id, now);
    appendChatMessage({ sys: false, id: msg.id, name: msg.name || "Player", text: msg.text });
    return;
  }

  if (msg.type === "host_reclaim") {
    const hostP = roomState.players.get(msg.id)
      || makePlayerRecord(msg.id, msg.name, true, false, msg.hostSince, msg.joinedAt);
    hostP.name = msg.name || hostP.name;
    hostP.isHost = true;
    hostP.hostSince = (Number.isFinite(Number(msg.hostSince)) && Number(msg.hostSince) > 0)
      ? Number(msg.hostSince)
      : Date.now();
    roomState.players.set(msg.id, hostP);
    reconcileSingleHost();
    renderRoomUi();
    return;
  }

  if (msg.type === "room_state") {
    if (!roomState.isHost) {
      roomState.rule = msg.rule || "score";
      if (msg.chart) {
        const changed = !roomState.chart
          || roomState.chart.sig !== msg.chart.sig
          || roomState.chart.seedCode !== msg.chart.seedCode
          || roomState.chart.customCode !== msg.chart.customCode
          || roomState.chart.bpm !== msg.chart.bpm;
        roomState.chart = msg.chart;
        if (changed && roomState.phase !== "PLAYING") {
          applyChartQuietly(msg.chart);
        }
      }
      if (Array.isArray(msg.players)) {
        const seen = new Set();
        for (const rp of msg.players) {
          seen.add(rp.id);
          if (rp.id === roomState.clientId) {
            const me = roomState.players.get(roomState.clientId);
            if (me) me.isHost = Boolean(rp.isHost);
          } else {
            roomState.players.set(rp.id, { ...makePlayerRecord(rp.id, rp.name, rp.isHost, rp.isBot, rp.hostSince, rp.joinedAt), ...rp });
          }
        }
        // Keep self even if host hasn't added us yet; remove bots deleted by host
        for (const [id, p] of roomState.players.entries()) {
          if (p.isBot && !seen.has(id)) roomState.players.delete(id);
        }
      }
      if (msg.phase === "LOBBY" && roomState.phase === "PODIUM") {
        roomState.phase = "LOBBY";
      }
    }
    reconcileSingleHost();
    renderRoomUi();
    return;
  }

  if (msg.type === "chart_sync") {
    roomState.rule = msg.rule || roomState.rule;
    roomState.chart = msg.chart;
    if (roomState.phase !== "PLAYING") {
      roomState.phase = "LOBBY";
      applyChartQuietly(msg.chart);
    }
    renderRoomUi();
    return;
  }

  if (msg.type === "round_start") {
    beginSyncedRound(msg);
    return;
  }

  if (msg.type === "round_abort") {
    clearRoundTimers();
    cbs.stopRun();
    roomState.phase = "LOBBY";
    for (const p of roomState.players.values()) p.status = "READY";
    renderRoomUi();
    return;
  }

  if (msg.type === "progress" || msg.type === "finish") {
    if (msg.roundId && msg.roundId !== roomState.roundId) return;
    const p = roomState.players.get(msg.id) || makePlayerRecord(msg.id, msg.name || "Player", false, Boolean(msg.isBot));
    p.score = Number(msg.score) || 0;
    p.maxScore = Number(msg.maxScore) || p.maxScore;
    p.acc = Number(msg.acc) || 0;
    p.hits = Number(msg.hits) || 0;
    p.total = Number(msg.total) || p.total;
    p.doneNotes = Number(msg.doneNotes) || 0;
    p.misses = Number(msg.misses) || 0;
    if (msg.rank) {
      const rStr = String(msg.rank).trim();
      p.rank = (/^(S\+|S|A|B|C|\d{1,4}B)$/.test(rStr)) ? rStr : "";
    }
    if (msg.rankCls) {
      const cStr = String(msg.rankCls).trim();
      p.rankCls = ["rank-sp", "rank-s", "rank-a", "rank-b", "rank-c", "rank-d"].includes(cStr) ? cStr : "";
    }
    if (Number.isFinite(msg.mean)) p.mean = msg.mean;
    if (Number.isFinite(msg.sd)) p.sd = msg.sd;
    if (Number.isFinite(msg.tight)) p.tight = msg.tight;
    if (Number.isFinite(msg.hp)) p.hp = msg.hp;
    if (Number.isFinite(msg.survivedBars)) p.survivedBars = msg.survivedBars;
    if (Number.isFinite(msg.combo)) p.combo = msg.combo;
    p.status = msg.eliminated ? "OUT" : (msg.type === "finish" ? "DONE" : "PLAYING");
    roomState.players.set(msg.id, p);
    checkRoundCompletion();
    renderRoomUi();
    return;
  }

  if (msg.type === "podium_show") {
    if (msg.roundId && msg.roundId !== roomState.roundId) return;
    roomState.phase = "PODIUM";
    renderRoomUi();
  }
}

function applyChartQuietly(chart) {
  if (!chart) return;
  roomState.applyingRemoteChart = true;
  try {
    cbs.applyRoomChart(chart);
  } finally {
    roomState.applyingRemoteChart = false;
  }
}

function isInfiniteRule(rule = roomState.rule) {
  return rule === "endless";
}

function beginSyncedRound(msg) {
  clearRoundTimers();
  roomState.roundId = msg.roundId;
  roomState.rule = msg.rule || "score";
  roomState.endlessSeed = Number.isFinite(Number(msg.endlessSeed)) ? Number(msg.endlessSeed) : null;
  roomState.chart = msg.chart;
  roomState.applyingRemoteChart = true;
  try {
    if (isInfiniteRule(roomState.rule)) {
      cbs.applyRoomChart(msg.chart);
      cbs.setRoomEndlessMode(true, roomState.endlessSeed);
    } else {
      cbs.setRoomEndlessMode(false, null);
      cbs.applyRoomChart(msg.chart);
    }
  } finally {
    roomState.applyingRemoteChart = false;
  }
  const totalNotes = (app.phrase && app.phrase.targets) ? app.phrase.targets.length : 0;
  resetPlayersForRound(totalNotes);
  roomState.phase = "COUNTDOWN";
  const totalSec = Math.max(1, Math.min(5, Math.round((Number(msg.startDelayMs) || 3000) / 1000)));
  roomState.countdownSec = totalSec;
  appendChatMessage({ sys: true, text: t("roomSysStart", msg.roundId) });
  cbs.playCountdownBeep(totalSec);
  cbs.setHitBadge(t("roomCountdownBanner", totalSec), "warn");
  renderRoomUi();

  for (let s = totalSec - 1; s >= 1; s--) {
    const waitMs = (totalSec - s) * 1000;
    const tid = window.setTimeout(() => {
      if (!roomState.joined || roomState.roundId !== msg.roundId || roomState.phase !== "COUNTDOWN") return;
      roomState.countdownSec = s;
      cbs.playCountdownBeep(s);
      cbs.setHitBadge(t("roomCountdownBanner", s), "warn");
      renderRoomUi();
    }, waitMs);
    roomState.countdownTickTimers.push(tid);
  }

  roomState.countdownTimerId = window.setTimeout(() => {
    roomState.countdownTimerId = null;
    roomState.countdownSec = 0;
    if (!roomState.joined || roomState.roundId !== msg.roundId) return;
    roomState.phase = "PLAYING";
    renderRoomUi();
    cbs.triggerRoomStart(isInfiniteRule(roomState.rule) ? roomState.endlessSeed : null);
    if (roomState.isHost && roomState.bots.length) {
      if (isInfiniteRule(roomState.rule)) startEndlessBotSimulations(msg.roundId, Boolean(app.suddenDeath));
      else startBotSimulations(msg.roundId);
    }
  }, totalSec * 1000);
}

function startEndlessBotSimulations(roundId, isSd3 = false) {
  clearBotTimers();
  const ts = getTimeSig();
  const clickSec = ts.clickSec(app.bpm);
  const countInMs = Math.round((ts.countInClicks * clickSec + 0.45) * 1000);
  const barMs = Math.max(600, Math.round(ts.clicksPerBar * clickSec * 1000));
  const notesPerBar = Math.max(3, Math.min(8, app.level + 2));

  for (const botId of roomState.bots) {
    const p = roomState.players.get(botId);
    if (!p) continue;
    const prof = BOT_PROFILES[p.botProfileIdx % BOT_PROFILES.length];
    let hp = 100;
    let lives = 3;
    let survivedBars = 0;
    let combo = 0;
    let hits = 0;
    let total = 0;
    let eliminated = false;

    const startTid = window.setTimeout(() => {
      if (!roomState.joined || roomState.roundId !== roundId || roomState.phase !== "PLAYING") return;
      const ivId = window.setInterval(() => {
        if (!roomState.joined || roomState.roundId !== roundId || roomState.phase !== "PLAYING" || eliminated) {
          window.clearInterval(ivId);
          return;
        }
        // Simulate 1 bar of notes + occasional rest error
        const barDifficultyPenalty = Math.min(0.10, survivedBars * 0.0025);
        const effSkill = Math.max(0.55, prof.skill - barDifficultyPenalty);
        for (let k = 0; k < notesPerBar; k++) {
          total += 1;
          if (Math.random() < effSkill) {
            hits += 1;
            const ae = Math.abs(prof.meanBias + gaussianRand() * prof.sd);
            if (isSd3) {
              if (ae <= 80) combo += 1;
              else combo = 0;
            } else {
              if (ae <= 35) { combo += 1; hp = Math.min(100, hp + 3.5); }
              else if (ae <= 80) { combo += 1; hp = Math.min(100, hp + 1.5); }
              else { combo = 0; hp = Math.max(0, hp - 3); }
            }
          } else {
            combo = 0;
            if (isSd3) {
              lives = Math.max(0, lives - 1);
              hp = Math.round((lives / 3) * 100);
            } else {
              hp = Math.max(0, hp - 14);
            }
          }
          if (hp <= 0) break;
        }
        if (hp > 0 && Math.random() < prof.restErrProb) {
          combo = 0;
          if (isSd3) {
            lives = Math.max(0, lives - 1);
            hp = Math.round((lives / 3) * 100);
          } else {
            hp = Math.max(0, hp - 10);
          }
        }

        if (hp <= 0) {
          eliminated = true;
          window.clearInterval(ivId);
          p.hp = 0;
          p.survivedBars = survivedBars;
          p.combo = 0;
          p.hits = hits;
          p.total = total;
          p.acc = total ? (hits / total) * 100 : 0;
          p.score = survivedBars * 100 + hits * 5;
          p.status = "OUT";
          p.rank = `${survivedBars}B`;
          p.rankCls = "rank-c";
        } else {
          survivedBars += 1;
          p.hp = Math.round(hp);
          p.survivedBars = survivedBars;
          p.combo = combo;
          p.hits = hits;
          p.total = total;
          p.acc = total ? (hits / total) * 100 : 100;
          p.score = survivedBars * 100 + combo * 5;
          p.status = "PLAYING";
        }

        sendMsg({
          type: eliminated ? "finish" : "progress",
          roundId,
          id: p.id,
          name: p.name,
          isBot: true,
          hp: p.hp,
          survivedBars: p.survivedBars,
          combo: p.combo,
          score: p.score,
          acc: p.acc,
          hits: p.hits,
          total: p.total,
          rank: p.rank,
          rankCls: p.rankCls,
          eliminated,
        });
        if (eliminated) checkRoundCompletion();
        renderRoomUi();
      }, barMs);
      roomState.botIntervals.push(ivId);
    }, countInMs);
    roomState.botTimers.push(startTid);
  }
}

// =========================================================================
// Bot Simulation (Host-driven, lets anyone test live race + podium solo!)
// =========================================================================
function startBotSimulations(roundId) {
  clearBotTimers();
  if (!app.phrase || !app.phrase.targets || !app.phrase.targets.length) return;
  const srcTargets = app.phrase.targets;
  const srcRests = app.phrase.rests || [];
  const total = srcTargets.length;
  const tw = getTimingThresholds(app.bpm);
  const winMs = hitWindowSec() * 1000;

  for (const botId of roomState.bots) {
    const p = roomState.players.get(botId);
    if (!p) continue;
    const prof = BOT_PROFILES[p.botProfileIdx % BOT_PROFILES.length];

    // Give each bot its own virtual phrase clone graded by the EXACT same engine as humans!
    const botPhrase = {
      ...app.phrase,
      targets: srcTargets.map((tgt) => ({
        ...tgt,
        hit: false,
        missed: false,
        errMs: null,
        sustainStatus: null,
        sustainRatio: null,
      })),
      rests: srcRests.map((rst) => ({
        ...rst,
        error: false,
        errorKind: null,
      })),
    };

    let hits = 0;
    let missedNotes = 0;
    let extraHits = 0;
    let tight = 0;
    let doneNotes = 0;
    let eliminated = false;
    const errs = [];

    const recalcAndBroadcast = (isFinal = false) => {
      const restErrs = botPhrase.rests.filter((r) => r.error).length;
      const misses = missedNotes + restErrs;
      let mean = 0, sd = 0;
      if (errs.length > 0) {
        mean = errs.reduce((a, b) => a + b, 0) / errs.length;
        sd = Math.sqrt(errs.reduce((s, e) => s + (e - mean) ** 2, 0) / errs.length);
      }
      const detail = computeDetailedScore(botPhrase, hits, total, sd, extraHits, restErrs, extraHits, 0);
      const susTargets = botPhrase.targets.filter((tg) => tg.hit && tg.sustainStatus);
      const sustainStats = {
        total: susTargets.length,
        ok: susTargets.filter((tg) => tg.sustainStatus === "OK").length,
        short: susTargets.filter((tg) => tg.sustainStatus === "SHORT").length,
        long: susTargets.filter((tg) => tg.sustainStatus === "LONG").length,
        restErrs,
      };
      const rankObj = computeScoreRank({
        hits, total, tight, extra: extraHits,
        keyExtra: extraHits, audioExtra: 0, inputMode: app.inputMode,
        sustainStats, score: detail.score, maxScore: detail.maxScore,
      });

      p.score = detail.score;
      p.maxScore = detail.maxScore;
      p.hits = hits;
      p.total = total;
      p.doneNotes = doneNotes;
      p.misses = misses;
      p.acc = doneNotes > 0 ? (hits / doneNotes) * 100 : 100;
      p.tight = tight;
      p.mean = mean;
      p.sd = sd;

      if (roomState.rule === "sd3" && misses >= 3) {
        eliminated = true;
        p.status = "OUT";
        p.rank = "OUT";
        p.rankCls = "rank-c";
      } else if (isFinal) {
        p.status = "DONE";
        p.rank = rankObj.grade;
        p.rankCls = rankObj.cls;
      } else {
        p.status = "PLAYING";
      }

      sendMsg({
        type: (isFinal || eliminated) ? "finish" : "progress",
        roundId,
        id: p.id,
        name: p.name,
        isBot: true,
        score: p.score,
        maxScore: p.maxScore,
        acc: p.acc,
        hits: p.hits,
        total: p.total,
        doneNotes: p.doneNotes,
        misses: p.misses,
        tight: p.tight,
        mean: p.mean,
        sd: p.sd,
        rank: p.rank,
        rankCls: p.rankCls,
        eliminated,
      });
      if (isFinal || eliminated) checkRoundCompletion();
      renderRoomUi();
    };

    // Schedule probabilistic rest mistakes on real rest timestamps (aligned with PRE_DELAY_SEC 0.35s)
    botPhrase.rests.forEach((botRst) => {
      const fireMs = Math.max(250, Math.round((botRst.timeSec + 0.45) * 1000));
      const tid = window.setTimeout(() => {
        if (!roomState.joined || roomState.roundId !== roundId || roomState.phase !== "PLAYING" || eliminated) return;
        if (Math.random() < prof.restErrProb) {
          botRst.error = true;
          botRst.errorKind = "HIT";
          extraHits += 1;
          recalcAndBroadcast(false);
        }
      }, fireMs);
      roomState.botTimers.push(tid);
    });

    // Schedule realistic note-by-note execution (aligned with PRE_DELAY_SEC 0.35s)
    botPhrase.targets.forEach((botTgt, idx) => {
      const fireMs = Math.max(250, Math.round((botTgt.timeSec + 0.48) * 1000));
      const tid = window.setTimeout(() => {
        if (!roomState.joined || roomState.roundId !== roundId || roomState.phase !== "PLAYING" || eliminated) return;
        // Harder subdivisions/articulations slightly lower bot hit probability just like human players
        const offbeat = (botTgt.globalSlot % 12) !== 0;
        const hardArt = botTgt.art === "staccato" || botTgt.art === "ghost";
        const effSkill = Math.max(0.55, prof.skill - (offbeat ? 0.04 : 0) - (hardArt ? 0.04 : 0));

        if (Math.random() < effSkill) {
          const e = prof.meanBias + gaussianRand() * prof.sd;
          if (Math.abs(e) <= winMs) {
            botTgt.hit = true;
            botTgt.errMs = e;
            errs.push(e);
            hits += 1;
            if (Math.abs(e) <= tw.tight) tight += 1;
            // Realistic articulation & sustain simulation
            if (botTgt.art === "staccato") {
              const r = Math.random();
              botTgt.sustainStatus = r < prof.skill ? "OK" : (r < 0.94 ? "LONG" : "SHORT");
              botTgt.sustainRatio = botTgt.sustainStatus === "OK" ? 0.46 : (botTgt.sustainStatus === "SHORT" ? 0.18 : 0.72);
            } else if (botTgt.art === "ghost") {
              botTgt.sustainStatus = Math.random() < prof.skill ? "OK" : "LONG";
              botTgt.sustainRatio = botTgt.sustainStatus === "OK" ? 0.22 : 0.85;
            } else if (app.audioOn && botTgt.durSec >= 0.30) {
              const r = Math.random();
              botTgt.sustainStatus = r < prof.skill ? "OK" : "SHORT";
              botTgt.sustainRatio = botTgt.sustainStatus === "OK" ? (0.80 + Math.random() * 0.18) : (0.42 + Math.random() * 0.18);
            }
          } else {
            // Way off timing -> real miss
            botTgt.missed = true;
            missedNotes += 1;
          }
        } else {
          botTgt.missed = true;
          missedNotes += 1;
        }

        doneNotes = idx + 1;
        recalcAndBroadcast(doneNotes === total);
      }, fireMs);
      roomState.botTimers.push(tid);
    });
  }
}

function checkRoundCompletion() {
  if (roomState.phase !== "PLAYING") return;
  const all = [...roomState.players.values()];
  if (!all.length) return;
  if (isInfiniteRule()) {
    const alive = all.filter((p) => p.status !== "OUT");
    const shouldEnd = (all.length >= 2 && alive.length <= 1) || alive.length === 0;
    if (shouldEnd) {
      clearBotTimers();
      if (alive.length === 1) {
        alive[0].status = "DONE";
        alive[0].rank = "👑 WIN";
        alive[0].rankCls = "rank-sp";
      }
      roomState.phase = "PODIUM";
      cbs.stopRun();
      const winner = sortedPlayers()[0];
      if (winner) {
        appendChatMessage({ sys: true, text: t("roomSysSurvivor", winner.name, winner.survivedBars || 0) });
        if (winner.id === roomState.clientId) cbs.onRoomWin(all.length);
      }
      if (roomState.isHost) {
        sendMsg({ type: "podium_show", roundId: roomState.roundId });
      }
      renderRoomUi();
    }
    return;
  }
  const allFinished = all.every((p) => p.status === "DONE" || p.status === "OUT");
  if (allFinished) {
    roomState.phase = "PODIUM";
    const winner = sortedPlayers()[0];
    if (winner) {
      appendChatMessage({ sys: true, text: t("roomSysWinner", winner.name, winner.score) });
      if (winner.id === roomState.clientId) cbs.onRoomWin(all.length);
    }
    if (roomState.isHost) {
      sendMsg({ type: "podium_show", roundId: roomState.roundId });
    }
    renderRoomUi();
  }
}

// =========================================================================
// Public Lifecycle & Main-App Integration Hooks
// =========================================================================
export function isRoomActive() {
  return roomState.joined;
}

export function isRoomGuest() {
  return roomState.joined && !roomState.isHost;
}

export function isRoomSuddenDeath() {
  return roomState.joined && roomState.rule === "sd3";
}

export function isRoomPlaying() {
  return roomState.joined && (roomState.phase === "PLAYING" || roomState.phase === "COUNTDOWN");
}

export function isRoomCountingDown() {
  return roomState.joined && roomState.phase === "COUNTDOWN";
}

export function getRoomCountdownText() {
  if (!isRoomCountingDown() || roomState.countdownSec <= 0) return "";
  return t("roomCountdownBanner", roomState.countdownSec);
}

export function refreshRoomAudioBanner() {
  const btn = document.getElementById("btnRoomAudioUnlock");
  if (!btn) return;
  const needUnlock = roomState.joined && !cbs.isAudioRunning();
  btn.classList.toggle("hidden", !needUnlock);
  if (needUnlock) btn.textContent = t("roomAudioUnlockBtn");
}

export function tryStartRoomRoundFromMain() {
  if (!roomState.joined) return false;
  cbs.unlockAudio();
  refreshRoomAudioBanner();
  if (roomState.phase === "COUNTDOWN" || roomState.phase === "PLAYING") {
    cbs.setHitBadge(t("roomLockedPlaying"), "warn");
    return true; // Never allow mid-round restart in competitive rooms!
  }
  if (!roomState.isHost) {
    cbs.setHitBadge(t("roomHostOnlyStart"), "warn");
    return true; // Block guest solo start while inside a room!
  }
  hostStartRound();
  return true;
}

export function notifyRoomStopped() {
  // Competitive room rounds cannot be aborted mid-match; players can only finish or leave the room.
}

export function notifyRoomChartChanged() {
  if (!roomState.joined || !roomState.isHost || roomState.applyingRemoteChart) return;
  if (roomState.phase === "PLAYING" || roomState.phase === "COUNTDOWN") return;
  const next = getCurrentChartPayload();
  if (roomState.chart && roomState.chart.sig === next.sig) {
    return;
  }
  roomState.chart = next;
  sendMsg({
    type: "chart_sync",
    rule: roomState.rule,
    chart: roomState.chart,
  });
  renderRoomUi();
}

function getAdaptiveProgressIntervalMs() {
  const n = Math.max(1, roomState.players.size);
  if (n <= 6) return 250;
  if (n <= 12) return 650;
  if (n <= 25) return 1500;
  return Infinity; // 26+ players: final score broadcast only (protects Supabase 100 msg/s quota)
}

function sendFinishWithCrowdJitter(payload) {
  const n = roomState.players.size;
  if (n >= 20 && roomState.transportMode === "supabase") {
    const jitter = Math.floor(Math.random() * Math.min(1200, n * 15));
    window.setTimeout(() => {
      if (roomState.joined) sendMsg(payload);
    }, jitter);
  } else {
    sendMsg(payload);
  }
}

export function notifyRoomEndlessProgress({ survivedBars, hp, combo, hits, total, acc, tight }) {
  if (!roomState.joined || roomState.phase !== "PLAYING" || !isInfiniteRule() || roomState.eliminatedInRound) return;
  const me = roomState.players.get(roomState.clientId);
  if (!me) return;
  me.hp = Math.round(hp || 0);
  me.survivedBars = Math.max(0, Math.floor(survivedBars || 0));
  me.combo = combo || 0;
  me.hits = hits || 0;
  me.total = total || 0;
  me.acc = Number.isFinite(acc) ? acc : 100;
  me.tight = tight || 0;
  me.score = me.survivedBars * 100 + me.combo * 5;
  renderRoomUi();

  const minInterval = getAdaptiveProgressIntervalMs();
  if (!Number.isFinite(minInterval)) return;
  const now = performance.now();
  if (now - roomState.lastProgressSentMs < minInterval) return;
  roomState.lastProgressSentMs = now;
  sendMsg({
    type: "progress",
    roundId: roomState.roundId,
    id: me.id,
    name: me.name,
    hp: me.hp,
    survivedBars: me.survivedBars,
    combo: me.combo,
    score: me.score,
    acc: me.acc,
    hits: me.hits,
    total: me.total,
    tight: me.tight,
    eliminated: false,
  });
}

export function notifyRoomEndlessOut({ survivedBars, maxCombo, hits, total, acc, tight }) {
  if (!roomState.joined || roomState.phase !== "PLAYING" || !isInfiniteRule() || roomState.eliminatedInRound) return;
  const me = roomState.players.get(roomState.clientId);
  if (!me) return;
  roomState.eliminatedInRound = true;
  me.hp = 0;
  me.survivedBars = Math.max(0, Math.floor(survivedBars || 0));
  me.combo = maxCombo || 0;
  me.hits = hits || 0;
  me.total = total || 0;
  me.acc = Number.isFinite(acc) ? acc : 0;
  me.tight = tight || 0;
  me.score = me.survivedBars * 100 + me.hits * 5;
  me.status = "OUT";
  me.rank = `${me.survivedBars}B`;
  me.rankCls = "rank-c";

  sendFinishWithCrowdJitter({
    type: "finish",
    roundId: roomState.roundId,
    id: me.id,
    name: me.name,
    hp: 0,
    survivedBars: me.survivedBars,
    combo: me.combo,
    score: me.score,
    acc: me.acc,
    hits: me.hits,
    total: me.total,
    tight: me.tight,
    rank: me.rank,
    rankCls: me.rankCls,
    eliminated: true,
  });
  checkRoundCompletion();
  renderRoomUi();
}

export function notifyRoomLiveProgress({ score, maxScore, hits, total, doneNotes, misses, acc, tight }) {
  if (!roomState.joined || roomState.phase !== "PLAYING" || isInfiniteRule() || roomState.eliminatedInRound) return;
  const me = roomState.players.get(roomState.clientId);
  if (!me) return;

  me.score = Math.round(score || 0);
  me.maxScore = Math.round(maxScore || 0);
  me.hits = hits || 0;
  me.total = total || 0;
  me.doneNotes = doneNotes || 0;
  me.misses = misses || 0;
  me.acc = Number.isFinite(acc) ? acc : 0;
  me.tight = tight || 0;

  // Sudden Death (3 misses out) check
  if (roomState.rule === "sd3" && me.misses >= 3) {
    roomState.eliminatedInRound = true;
    me.status = "OUT";
    me.rank = "OUT";
    me.rankCls = "rank-c";
    cbs.stopRun();
    cbs.setHitBadge(t("roomEliminatedBadge"), "err");
    sendFinishWithCrowdJitter({
      type: "finish",
      roundId: roomState.roundId,
      id: me.id,
      name: me.name,
      score: me.score,
      maxScore: me.maxScore,
      acc: me.acc,
      hits: me.hits,
      total: me.total,
      doneNotes: me.doneNotes,
      misses: me.misses,
      tight: me.tight,
      rank: "OUT",
      rankCls: "rank-c",
      eliminated: true,
    });
    checkRoundCompletion();
    renderRoomUi();
    return;
  }

  // Always update own local UI immediately; adapt network broadcast rate to room size
  renderRoomUi();
  const minInterval = getAdaptiveProgressIntervalMs();
  if (!Number.isFinite(minInterval)) return;
  const now = performance.now();
  if (now - roomState.lastProgressSentMs < minInterval) return;
  roomState.lastProgressSentMs = now;
  sendMsg({
    type: "progress",
    roundId: roomState.roundId,
    id: me.id,
    name: me.name,
    score: me.score,
    maxScore: me.maxScore,
    acc: me.acc,
    hits: me.hits,
    total: me.total,
    doneNotes: me.doneNotes,
    misses: me.misses,
    tight: me.tight,
    eliminated: false,
  });
}

export function notifyRoomFinish({ score, maxScore, acc, hits, total, misses, tight, mean, sd, rank, rankCls }) {
  if (!roomState.joined || roomState.phase !== "PLAYING" || roomState.eliminatedInRound) return;
  const me = roomState.players.get(roomState.clientId);
  if (!me) return;
  me.score = Math.round(score || 0);
  me.maxScore = Math.round(maxScore || 0);
  me.acc = Number.isFinite(acc) ? acc : 0;
  me.hits = hits || 0;
  me.total = total || 0;
  me.doneNotes = total || 0;
  me.misses = misses || 0;
  me.tight = tight || 0;
  me.mean = Number.isFinite(mean) ? mean : 0;
  me.sd = Number.isFinite(sd) ? sd : 0;
  me.rank = rank || "";
  me.rankCls = rankCls || "rank-b";
  me.status = "DONE";

  sendFinishWithCrowdJitter({
    type: "finish",
    roundId: roomState.roundId,
    id: me.id,
    name: me.name,
    score: me.score,
    maxScore: me.maxScore,
    acc: me.acc,
    hits: me.hits,
    total: me.total,
    doneNotes: me.doneNotes,
    misses: me.misses,
    tight: me.tight,
    mean: me.mean,
    sd: me.sd,
    rank: me.rank,
    rankCls: me.rankCls,
    eliminated: false,
  });
  checkRoundCompletion();
  renderRoomUi();
}

// =========================================================================
// Join / Create / Leave / Host Actions
// =========================================================================
async function connectRoom({ code, name, createAsHost = false, restoreHost = null }) {
  if (roomState.joined) await leaveRoom(false);

  const cleanCode = sanitizeRoomCode(code) || generateRoomCode();
  const cleanNick = sanitizeNick(name);
  try { localStorage.setItem(NICK_STORAGE_KEY, cleanNick); } catch (_) {}

  roomState.code = cleanCode;
  roomState.name = cleanNick;
  roomState.bots = [];
  roomState.chatLog = [];
  roomState.players.clear();
  roomState.phase = "LOBBY";

  const nowTs = Date.now();
  roomState.joinedAt = nowTs;
  const savedHost = restoreHost || loadHostSession(cleanCode);
  if (createAsHost) {
    roomState.isHost = true;
    roomState.hostToken = randomId(16);
    roomState.hostSince = nowTs;
  } else if (savedHost && savedHost.hostToken) {
    roomState.isHost = true;
    roomState.clientId = savedHost.clientId || roomState.clientId;
    roomState.hostToken = savedHost.hostToken;
    roomState.hostSince = Number.isFinite(Number(savedHost.hostSince)) && Number(savedHost.hostSince) > 0
      ? Number(savedHost.hostSince)
      : (nowTs - 1000);
    roomState.rule = savedHost.rule || "score";
  } else {
    roomState.isHost = false;
    roomState.hostToken = "";
    roomState.hostSince = 0;
  }

  roomState.chart = getCurrentChartPayload();
  roomState.players.set(
    roomState.clientId,
    makePlayerRecord(roomState.clientId, roomState.name, roomState.isHost, false, roomState.hostSince, roomState.joinedAt)
  );

  setRoomStatusMsg(t("roomConnecting"), "var(--accent)");
  let transport = null;
  if (isSupabaseConfigured()) {
    try {
      transport = await createSupabaseTransport(cleanCode, handleIncomingMessage, handleRemotePresenceSync);
    } catch (err) {
      setRoomStatusMsg(t("roomFallbackLocal", err.message || "network"), "var(--amber)");
      transport = createLocalTransport(cleanCode, handleIncomingMessage);
    }
  } else {
    transport = createLocalTransport(cleanCode, handleIncomingMessage);
  }

  roomState.transport = transport;
  roomState.transportMode = transport.mode;
  roomState.joined = true;
  persistHostSession();
  syncRoomUrlParam(cleanCode);

  sendMsg({
    type: roomState.isHost && savedHost ? "host_reclaim" : "hello",
    id: roomState.clientId,
    name: roomState.name,
    isHost: roomState.isHost,
    hostSince: roomState.isHost ? roomState.hostSince : 0,
    joinedAt: roomState.joinedAt,
  });
  if (roomState.isHost) {
    sendMsg(buildHostSyncPayload());
  } else {
    // If joining an empty/hostless room, auto-promote to host after brief discovery window
    if (roomState.hostCheckTimerId) window.clearTimeout(roomState.hostCheckTimerId);
    roomState.hostCheckTimerId = window.setTimeout(() => {
      roomState.hostCheckTimerId = null;
      ensureRoomHasHost();
    }, 1800);
  }

  trackEvent(createAsHost ? "room_create" : "room_join", {
    transport: roomState.transportMode,
  });

  setRoomStatusMsg(
    roomState.transportMode === "supabase" ? t("roomConnectedOnline") : t("roomConnectedLocal"),
    "var(--muted)"
  );
  appendChatMessage({ sys: true, text: t("roomSysJoin", roomState.name) });
  renderRoomUi();
}

export async function leaveRoom(clearUrl = true) {
  const wasActiveRound = roomState.joined && (roomState.phase === "COUNTDOWN" || roomState.phase === "PLAYING");
  clearRoundTimers();
  if (roomState.hostCheckTimerId) {
    window.clearTimeout(roomState.hostCheckTimerId);
    roomState.hostCheckTimerId = null;
  }
  if (roomState.joined) {
    try { await roomState.transport?.send({ type: "leave", id: roomState.clientId }); } catch (_) {}
    if (roomState.transport) {
      await roomState.transport.close();
      roomState.transport = null;
    }
  }
  roomState.joined = false;
  roomState.code = "";
  roomState.isHost = false;
  roomState.hostToken = "";
  roomState.hostSince = 0;
  roomState.phase = "LOBBY";
  roomState.players.clear();
  roomState.bots = [];
  clearLastRoomSession();
  if (clearUrl) syncRoomUrlParam("");
  if (wasActiveRound) cbs.stopRun();
  renderRoomUi();
}

function hostStartRound() {
  if (!roomState.joined || !roomState.isHost) return;
  if (roomState.phase === "COUNTDOWN" || roomState.phase === "PLAYING") return;
  cbs.unlockAudio(); // Synchronously unlock Web Audio on user gesture before countdown setTimeout!
  const chart = getCurrentChartPayload();
  roomState.chart = chart;
  const nextRoundId = roomState.roundId + 1;
  const payload = {
    type: "round_start",
    roundId: nextRoundId,
    rule: roomState.rule,
    endlessSeed: isInfiniteRule(roomState.rule) ? ((Math.floor(Math.random() * 0xEFFF) + 0x1000) & 0xFFFF) : null,
    chart,
    startDelayMs: 3000,
  };
  sendMsg(payload);
  beginSyncedRound(payload);
}

function hostNextScore() {
  if (!roomState.joined || !roomState.isHost) return;
  if (roomState.phase === "COUNTDOWN" || roomState.phase === "PLAYING") return;
  clearRoundTimers();
  cbs.newPhrase();
  roomState.phase = "LOBBY";
  for (const p of roomState.players.values()) p.status = "READY";
  roomState.chart = getCurrentChartPayload();
  sendMsg(buildHostSyncPayload());
  renderRoomUi();
}

function hostForcePodium() {
  if (!roomState.joined || !roomState.isHost) return;
  clearBotTimers();
  roomState.phase = "PODIUM";
  sendMsg({ type: "podium_show", roundId: roomState.roundId });
  renderRoomUi();
}

function hostAddBot() {
  if (!roomState.joined || !roomState.isHost) return;
  if (roomState.phase === "COUNTDOWN" || roomState.phase === "PLAYING") return;
  if (roomState.bots.length >= 3) {
    // Cycle: remove all bots when already at 3 so user can toggle cleanly
    for (const id of roomState.bots) roomState.players.delete(id);
    roomState.bots = [];
  } else {
    if (roomState.players.size >= MAX_ROOM_PLAYERS) {
      setRoomStatusMsg(t("roomFullMsg", MAX_ROOM_PLAYERS), "var(--amber)");
      return;
    }
    const idx = roomState.bots.length;
    const prof = BOT_PROFILES[idx % BOT_PROFILES.length];
    const id = `BOT_${idx + 1}_${randomId(4)}`;
    const rec = makePlayerRecord(id, `🤖 ${prof.name}`, false, true);
    rec.botProfileIdx = idx;
    roomState.bots.push(id);
    roomState.players.set(id, rec);
  }
  sendMsg(buildHostSyncPayload());
  renderRoomUi();
}

// =========================================================================
// UI Rendering
// =========================================================================
function setRoomStatusMsg(text, color = "var(--muted)") {
  const el = document.getElementById("roomMsg");
  if (!el) return;
  el.style.color = color;
  el.textContent = text;
}

function sortedPlayers() {
  return [...roomState.players.values()].sort((a, b) => {
    // Eliminated players rank below active/done players
    if ((a.status === "OUT") !== (b.status === "OUT")) return a.status === "OUT" ? 1 : -1;
    if (isInfiniteRule()) {
      if ((b.survivedBars || 0) !== (a.survivedBars || 0)) return (b.survivedBars || 0) - (a.survivedBars || 0);
      if ((b.hp || 0) !== (a.hp || 0)) return (b.hp || 0) - (a.hp || 0);
    }
    if (b.score !== a.score) return b.score - a.score;
    if (b.acc !== a.acc) return b.acc - a.acc;
    return a.joinedAt - b.joinedAt;
  });
}

export function renderRoomUi() {
  const bar = document.getElementById("roomBar");
  const btnRoom = document.getElementById("btnRoom");
  if (!bar) return;

  if (btnRoom) {
    btnRoom.classList.toggle("active", roomState.open || roomState.joined);
    btnRoom.textContent = roomState.joined ? `⚔️ #${roomState.code}` : t("btnRoom");
  }

  const entryEl = document.getElementById("roomEntryView");
  const activeEl = document.getElementById("roomActiveView");
  if (!entryEl || !activeEl) return;

  entryEl.classList.toggle("hidden", roomState.joined);
  activeEl.classList.toggle("hidden", !roomState.joined);
  const leaveBtn = document.getElementById("btnRoomLeave");
  if (leaveBtn) leaveBtn.classList.toggle("hidden", !roomState.joined);
  refreshRoomAudioBanner();
  cbs.onRoomStateChange();

  if (!roomState.joined) return;

  document.getElementById("roomCodeBadge").textContent = `#${roomState.code}`;
  const modeBadge = document.getElementById("roomModeBadge");
  modeBadge.textContent = roomState.transportMode === "supabase" ? t("roomBadgeOnline") : t("roomBadgeLocal");
  modeBadge.className = `room-mode-pill ${roomState.transportMode === "supabase" ? "online" : "local"}`;

  const hostCtrls = document.getElementById("roomHostControls");
  hostCtrls.classList.toggle("hidden", !roomState.isHost);

  const liveLocked = roomState.phase === "COUNTDOWN" || roomState.phase === "PLAYING";

  const ruleSel = document.getElementById("roomRuleSelect");
  if (ruleSel) {
    ruleSel.value = roomState.rule;
    ruleSel.disabled = liveLocked;
  }

  const botBtn = document.getElementById("btnRoomAddBot");
  if (botBtn) {
    const canAddBot = roomState.bots.length >= 3 || roomState.players.size < MAX_ROOM_PLAYERS;
    botBtn.disabled = liveLocked || !canAddBot;
    botBtn.textContent = roomState.bots.length >= 3
      ? t("roomClearBots")
      : t("roomAddBot", roomState.bots.length);
  }

  const newScoreBtn = document.getElementById("btnRoomNewScore");
  if (newScoreBtn) {
    newScoreBtn.disabled = liveLocked;
  }

  const startBtn = document.getElementById("btnRoomStart");
  if (startBtn) {
    startBtn.disabled = liveLocked;
    startBtn.textContent = roomState.phase === "PODIUM"
      ? t("roomRematch")
      : (liveLocked ? t("roomPhasePlaying") : t("roomStartRound"));
  }

  const endNowBtn = document.getElementById("btnRoomEndNow");
  if (endNowBtn) {
    endNowBtn.classList.add("hidden");
  }

  const chartLabel = (roomState.chart && roomState.chart.label) || getCurrentChartPayload().label;
  const ruleTxt = roomState.rule === "endless"
    ? t("roomRuleEndlessShort")
    : (roomState.rule === "sd3" ? t("roomRuleSd3Short") : t("roomRuleScoreShort"));
  const phaseTxt = roomState.phase === "COUNTDOWN"
    ? t("roomPhaseCountdown")
    : (roomState.phase === "PLAYING"
      ? t("roomPhasePlaying")
      : (roomState.phase === "PODIUM" ? t("roomPhasePodium") : t("roomPhaseLobby")));
  document.getElementById("roomChartSummary").textContent = `${phaseTxt} · ${ruleTxt} · ${chartLabel} · ${roomState.players.size}/${MAX_ROOM_PLAYERS}P`;

  const cdBanner = document.getElementById("roomCountdownBanner");
  if (cdBanner) {
    const showCd = roomState.phase === "COUNTDOWN" && roomState.countdownSec > 0;
    cdBanner.classList.toggle("hidden", !showCd);
    if (showCd) cdBanner.textContent = t("roomCountdownBanner", roomState.countdownSec);
  }

  // Render Podium (1st–3rd) when PODIUM
  const podiumEl = document.getElementById("roomPodium");
  const list = sortedPlayers();
  if (roomState.phase === "PODIUM" && list.length > 0) {
    podiumEl.classList.remove("hidden");
    const top3 = [list[1], list[0], list[2]]; // 2nd (left), 1st (center), 3rd (right)
    const medals = [
      { idx: 1, icon: "🥈", cls: "p2", rankNum: "2nd" },
      { idx: 0, icon: "🥇", cls: "p1", rankNum: "1st" },
      { idx: 2, icon: "🥉", cls: "p3", rankNum: "3rd" },
    ];
    podiumEl.innerHTML = medals.map((m, slot) => {
      const p = top3[slot];
      if (!p) return `<div class="podium-slot empty"></div>`;
      const isMe = p.id === roomState.clientId;
      const mainStat = isInfiniteRule() ? `${p.survivedBars || 0}B` : p.score.toLocaleString();
      const isEndlessSd = isInfiniteRule() && Boolean(app.suddenDeath);
      const subStat = isInfiniteRule()
        ? (p.status === "OUT" ? `💀 OUT · ${p.acc.toFixed(0)}%` : (isEndlessSd ? `❤️×${Math.max(1, Math.round((p.hp || 100) / 33.4))} · 👑` : `❤️ ${Math.round(p.hp || 0)}% · 👑`))
        : `${escapeHtml(p.rank || "—")} · ${p.acc.toFixed(0)}%${p.status === "OUT" ? " · 💀" : ""}`;
      return `<div class="podium-slot ${m.cls}${isMe ? " is-me" : ""}">
        <div class="podium-medal">${m.icon}</div>
        <div class="podium-name">${escapeHtml(p.name)}</div>
        <div class="podium-score">${mainStat}</div>
        <div class="podium-meta">${subStat}</div>
      </div>`;
    }).join("");
  } else {
    podiumEl.classList.add("hidden");
    podiumEl.innerHTML = "";
  }

  // Render Live Leaderboard / Participant Rows
  const boardEl = document.getElementById("roomLeaderboard");
  boardEl.innerHTML = list.map((p, idx) => {
    const isMe = p.id === roomState.clientId;
    const isEndlessRule = isInfiniteRule();
    const isSd3Rule = isEndlessRule && Boolean(app.suddenDeath);
    const pct = isEndlessRule
      ? Math.max(0, Math.min(100, Math.round(p.hp ?? 100)))
      : (p.total > 0 ? Math.min(100, Math.round((p.doneNotes / p.total) * 100)) : 0);
    const sdLivesNow = Math.max(0, Math.min(3, Math.round((p.hp ?? 100) / 33.4)));
    const statusBadge = p.status === "OUT"
      ? `<span class="room-st out">💀 ${isEndlessRule ? `${p.survivedBars || 0}B` : "OUT"}</span>`
      : (p.status === "DONE"
        ? `<span class="room-st done">${escapeHtml(p.rank || "DONE")}</span>`
        : (p.status === "PLAYING"
          ? `<span class="room-st play">${isSd3Rule ? `❤️×${sdLivesNow}` : (isEndlessRule ? `❤️ ${Math.round(p.hp ?? 100)}%` : `${p.doneNotes}/${p.total || "?"}`)}</span>`
          : `<span class="room-st ready">READY</span>`));
    const crown = p.isHost ? "👑 " : "";
    const meTag = isMe ? ` <span class="room-me-tag">YOU</span>` : "";
    const scoreStr = isEndlessRule
      ? ((roomState.phase === "LOBBY" && !p.survivedBars) ? "—" : `${p.survivedBars || 0}B`)
      : ((roomState.phase === "LOBBY" && p.score === 0) ? "—" : p.score.toLocaleString());
    const accStr = (roomState.phase === "LOBBY" && p.doneNotes === 0 && !p.survivedBars) ? "" : `${p.acc.toFixed(0)}%`;
    const fillCls = p.status === "OUT" ? " out" : ((p.status === "DONE" || (isEndlessRule && pct > 50)) ? " done" : "");
    return `<div class="room-player-row${isMe ? " is-me" : ""}${p.status === "OUT" ? " is-out" : ""}">
      <span class="room-pos">#${idx + 1}</span>
      <div class="room-player-main">
        <div class="room-player-top">
          <span class="room-player-name">${crown}${escapeHtml(p.name)}${meTag}</span>
          <span class="room-player-stats">${accStr ? `<span>${accStr}</span> · ` : ""}<strong>${scoreStr}</strong></span>
        </div>
        <div class="room-prog-track"><div class="room-prog-fill${fillCls}" style="width:${pct}%"></div></div>
      </div>
      ${statusBadge}
    </div>`;
  }).join("");
}

export function syncRoomLanguage() {
  const setTxt = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  };
  setTxt("lblRoomTitle", "roomTitle");
  setTxt("btnRoomCreate", "roomCreateBtn");
  setTxt("btnRoomJoin", "roomJoinBtn");
  setTxt("btnRoomCopyLink", "roomCopyInvite");
  setTxt("btnRoomLeave", "roomLeaveBtn");
  setTxt("btnRoomNewScore", "roomNextScore");
  setTxt("btnRoomEndNow", "roomEndNow");
  setTxt("btnRoomChatSend", "roomChatSend");
  setTxt("lblRoomChatTitle", "roomChatTitle");
  syncChatMuteUi();
  renderChatLog();

  const nickIn = document.getElementById("roomNickInput");
  if (nickIn) nickIn.placeholder = t("roomNickPlaceholder");
  const codeIn = document.getElementById("roomCodeInput");
  if (codeIn) codeIn.placeholder = t("roomCodePlaceholder");
  const chatIn = document.getElementById("roomChatInput");
  if (chatIn) chatIn.placeholder = t("roomChatPlaceholder");

  const ruleSel = document.getElementById("roomRuleSelect");
  const ruleOpts = t("roomRuleOpts") || [];
  if (ruleSel) {
    for (let i = 0; i < ruleSel.options.length && i < ruleOpts.length; i++) {
      ruleSel.options[i].textContent = ruleOpts[i];
    }
  }

  if (!roomState.joined) {
    setRoomStatusMsg(isSupabaseConfigured() ? t("roomIdleOnline") : t("roomIdleLocal"));
  } else {
    setRoomStatusMsg(roomState.transportMode === "supabase" ? t("roomConnectedOnline") : t("roomConnectedLocal"));
  }
  renderRoomUi();
}

export function toggleRoomBar(forceOpen = null) {
  const bar = document.getElementById("roomBar");
  if (!bar) return;
  const open = forceOpen !== null ? forceOpen : bar.classList.contains("hidden");
  roomState.open = open;
  bar.classList.toggle("hidden", !open);
  renderRoomUi();
}

export function initRoom(callbacks) {
  cbs = { ...cbs, ...callbacks };

  const nickIn = document.getElementById("roomNickInput");
  const codeIn = document.getElementById("roomCodeInput");
  try {
    const savedNick = localStorage.getItem(NICK_STORAGE_KEY);
    if (savedNick && nickIn) nickIn.value = savedNick;
    roomState.chatMuted = localStorage.getItem(CHAT_MUTE_STORAGE_KEY) === "1";
  } catch (_) {}

  document.getElementById("btnRoom").addEventListener("click", (e) => {
    e.currentTarget.blur();
    cbs.unlockAudio();
    toggleRoomBar();
  });
  document.getElementById("btnRoomClose").addEventListener("click", () => toggleRoomBar(false));

  const unlockBtn = document.getElementById("btnRoomAudioUnlock");
  if (unlockBtn) {
    unlockBtn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cbs.unlockAudio();
      cbs.playCountdownBeep(1);
      refreshRoomAudioBanner();
      cbs.setHitBadge(t("roomAudioReady"), "tight");
    });
  }

  document.getElementById("btnRoomCreate").addEventListener("click", async (e) => {
    e.currentTarget.blur();
    cbs.unlockAudio();
    const nick = nickIn ? nickIn.value : "";
    await connectRoom({ code: generateRoomCode(), name: nick, createAsHost: true });
  });

  const doJoin = async () => {
    cbs.unlockAudio();
    const code = parseStrictRoomCode(codeIn ? codeIn.value : "");
    if (!code) {
      setRoomStatusMsg(t("roomCodeInvalid"), "var(--red)");
      if (codeIn) codeIn.focus();
      return;
    }
    if (codeIn) codeIn.value = code;
    const nick = nickIn ? nickIn.value : "";
    await connectRoom({ code, name: nick, createAsHost: false });
  };

  document.getElementById("btnRoomJoin").addEventListener("click", (e) => {
    e.currentTarget.blur();
    doJoin();
  });
  if (codeIn) {
    const cleanCodeInput = () => {
      const cleaned = sanitizeRoomCode(codeIn.value);
      if (codeIn.value !== cleaned) codeIn.value = cleaned;
    };
    codeIn.addEventListener("input", (e) => {
      if (e.isComposing) return;
      cleanCodeInput();
    });
    codeIn.addEventListener("compositionend", cleanCodeInput);
    codeIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); doJoin(); }
    });
  }

  document.getElementById("btnRoomCopyLink").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.blur();
    cbs.unlockAudio();
    if (!roomState.code) return;
    await copyToClipboard(buildRoomInviteUrl(roomState.code));
    flashBtnText(btn, t("btnShareCopied"), () => t("roomCopyInvite"));
  });

  document.getElementById("btnRoomLeave").addEventListener("click", (e) => {
    e.currentTarget.blur();
    leaveRoom(true);
  });

  document.getElementById("roomRuleSelect").addEventListener("change", (e) => {
    e.target.blur();
    if (!roomState.isHost || roomState.phase === "COUNTDOWN" || roomState.phase === "PLAYING") {
      e.target.value = roomState.rule;
      return;
    }
    const v = e.target.value;
    roomState.rule = (v === "sd3" || v === "endless") ? v : "score";
    roomState.applyingRemoteChart = true;
    try {
      cbs.setRoomEndlessMode(isInfiniteRule(roomState.rule), null);
    } finally {
      roomState.applyingRemoteChart = false;
    }
    roomState.chart = getCurrentChartPayload();
    persistHostSession();
    sendMsg(buildHostSyncPayload());
    renderRoomUi();
  });

  document.getElementById("btnRoomAddBot").addEventListener("click", (e) => {
    e.currentTarget.blur();
    hostAddBot();
  });
  document.getElementById("btnRoomNewScore").addEventListener("click", (e) => {
    e.currentTarget.blur();
    hostNextScore();
  });
  document.getElementById("btnRoomStart").addEventListener("click", (e) => {
    e.currentTarget.blur();
    hostStartRound();
  });
  document.getElementById("btnRoomEndNow").addEventListener("click", (e) => {
    e.currentTarget.blur();
    hostForcePodium();
  });

  const chatInput = document.getElementById("roomChatInput");
  const doSendChat = () => {
    cbs.unlockAudio();
    if (!chatInput) return;
    const val = chatInput.value;
    if (!val.trim()) return;
    chatInput.value = "";
    sendChatMessage(val);
  };
  document.getElementById("btnRoomChatSend").addEventListener("click", (e) => {
    e.currentTarget.blur();
    doSendChat();
  });
  if (chatInput) {
    chatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        doSendChat();
      }
    });
  }
  document.getElementById("btnRoomMuteChat").addEventListener("click", (e) => {
    e.currentTarget.blur();
    roomState.chatMuted = !roomState.chatMuted;
    try { localStorage.setItem(CHAT_MUTE_STORAGE_KEY, roomState.chatMuted ? "1" : "0"); } catch (_) {}
    syncChatMuteUi();
  });

  document.getElementById("roomChatLog").addEventListener("click", (e) => {
    const btn = e.target.closest(".chat-block-btn");
    if (!btn) return;
    const bid = btn.dataset.blockId;
    const bname = btn.dataset.blockName || "User";
    if (!bid) return;
    roomState.blockedIds.add(bid);
    appendChatMessage({ sys: true, text: t("roomSysBlocked", bname) });
    renderChatLog();
  });

  document.getElementById("btnRoomUnblockAll").addEventListener("click", (e) => {
    e.currentTarget.blur();
    roomState.blockedIds.clear();
    appendChatMessage({ sys: true, text: t("roomSysUnblocked") });
    renderChatLog();
  });

  document.querySelectorAll(".room-react-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cbs.unlockAudio();
      sendChatMessage(btn.dataset.react || "🔥");
    });
  });

  window.addEventListener("pagehide", () => {
    if (roomState.joined) {
      sendMsg({ type: "leave", id: roomState.clientId });
    }
  });

  // Auto-open or auto-rejoin when URL has ?room=XXXX (supports host refresh recovery!)
  const params = new URLSearchParams(location.search || "");
  const roomParam = parseStrictRoomCode(params.get("room"));
  if (roomParam) {
    toggleRoomBar(true);
    if (codeIn) codeIn.value = roomParam;
    const hostRecovery = loadHostSession(roomParam);
    if (hostRecovery) {
      if (nickIn && hostRecovery.name) nickIn.value = hostRecovery.name;
      connectRoom({ code: roomParam, name: hostRecovery.name, createAsHost: false, restoreHost: hostRecovery });
    }
  }

  syncRoomLanguage();
}
