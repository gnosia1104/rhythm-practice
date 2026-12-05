// Multiplayer Room Utilities & Transport Layer (Supabase Realtime + Local BroadcastChannel)
import { SITE_URL } from "./site-config.js";
import { getSupabaseClient } from "./supabase-client.js?v=20261129zf";

export const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Excludes confusing I/O/0/1
export const BOT_PROFILES = [
  { name: "ChillRookie", skill: 0.74, restErrProb: 0.18, meanBias: 16,  sd: 48 }, // Easy (C~B)
  { name: "GrooveCat",   skill: 0.83, restErrProb: 0.11, meanBias: -11, sd: 36 }, // Normal (B~A)
  { name: "PocketFox",   skill: 0.90, restErrProb: 0.06, meanBias: 6,   sd: 25 }, // Hard (A~S)
];

export function gaussianRand() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

export function randomId(len = 10) {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return out;
}

export function generateRoomCode() {
  return randomId(4);
}

export function sanitizeRoomCode(raw) {
  return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

export function parseStrictRoomCode(raw) {
  const trimmed = String(raw || "").trim();
  if (!/^#?[A-Za-z0-9]{3,6}$/.test(trimmed)) return "";
  return trimmed.replace(/^#/, "").toUpperCase();
}

export function sanitizeNick(raw) {
  const clean = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 16);
  return clean || `Player-${randomId(3)}`;
}

export function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildRoomInviteUrl(code) {
  const base = location.protocol === "file:"
    ? SITE_URL
    : `${location.origin}${location.pathname}`;
  return `${base}?room=${encodeURIComponent(code)}`;
}

export function createLocalTransport(code, clientId, onMessage) {
  const chName = `rhythm_room_ch_${code}`;
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(chName) : null;
  if (bc) {
    bc.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || msg.senderId === clientId) return;
      onMessage(msg);
    };
  }
  return {
    mode: "local",
    send(payload) {
      if (!bc) return;
      try { bc.postMessage({ ...payload, senderId: clientId }); } catch (_) {}
    },
    close() {
      try { if (bc) bc.close(); } catch (_) {}
    },
  };
}

export async function createSupabaseTransport(code, clientId, getPresenceMeta, onMessage, onPresenceSync) {
  const sb = await getSupabaseClient();
  const channel = sb.channel(`rhythm-room-${code}`, {
    config: {
      broadcast: { self: false },
      presence: { key: clientId },
    },
  });

  channel.on("broadcast", { event: "room_msg" }, ({ payload }) => {
    if (!payload || payload.senderId === clientId) return;
    onMessage(payload);
  });

  channel.on("presence", { event: "sync" }, () => {
    onPresenceSync(channel.presenceState());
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
        try { await channel.track(getPresenceMeta()); } catch (_) {}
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
          payload: { ...payload, senderId: clientId },
        });
      } catch (_) {}
    },
    updatePresence() {
      try { return channel.track(getPresenceMeta()); } catch (_) {}
    },
    async close() {
      try { await channel.untrack(); } catch (_) {}
      try { await sb.removeChannel(channel); } catch (_) {}
    },
  };
}
