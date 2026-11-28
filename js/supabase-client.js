// Shared Supabase Client & Persistent Player Identity Utility
// Reused by both Real-Time Multiplayer Rooms (room.js) and Global Leaderboard (leaderboard.js).

export const SUPABASE_URL = "https://fdpnrxkohvfrcesoxpwo.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_ifPAkMXSsD1C_2xEToofNg_GtDLtkVB";

export const NICK_STORAGE_KEY = "rhythm_room_nick_v1";
const CLIENT_ID_STORAGE_KEY = "rhythm_player_uid_v1";
const ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

let supabaseClientPromise = null;
let supabaseAuthPromise = null;

export function randomCode(len = 10) {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
  }
  return out;
}

export function getPersistentClientId() {
  try {
    const saved = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (saved && /^[A-Z0-9_-]{8,32}$/.test(saved)) return saved;
    const fresh = `P_${randomCode(12)}`;
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, fresh);
    return fresh;
  } catch (_) {
    return `P_${randomCode(12)}`;
  }
}

export function loadSavedNickname() {
  try {
    return String(localStorage.getItem(NICK_STORAGE_KEY) || "").trim().slice(0, 16);
  } catch (_) {
    return "";
  }
}

export function saveNickname(raw) {
  const clean = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 16);
  try {
    if (clean) localStorage.setItem(NICK_STORAGE_KEY, clean);
  } catch (_) {}
  return clean;
}

export function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_URL.trim() && SUPABASE_ANON_KEY && SUPABASE_ANON_KEY.trim());
}

export async function getSupabaseClient() {
  if (!isSupabaseConfigured()) return null;
  if (!supabaseClientPromise) {
    supabaseClientPromise = import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm")
      .then((mod) => mod.createClient(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim(), {
        auth: {
          flowType: "pkce",
          detectSessionInUrl: true,
          persistSession: true,
          autoRefreshToken: true,
        },
        realtime: { params: { eventsPerSecond: 10 } },
      }));
  }
  return supabaseClientPromise;
}

// Checks for an existing Supabase Auth session WITHOUT creating a new anonymous account.
// Used when merely browsing the leaderboard so lurkers do not consume Free Plan MAU.
export async function getExistingSupabaseUser() {
  if (!isSupabaseConfigured()) return null;
  try {
    const sb = await getSupabaseClient();
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return (data && data.session && data.session.user && data.session.user.id)
      ? data.session.user
      : null;
  } catch (_) {
    return null;
  }
}

export function isRealSignedInUser(user) {
  if (!user || !user.id) return false;
  if (user.is_anonymous === true) return false;
  const prov = String((user.app_metadata && user.app_metadata.provider) || "").toLowerCase();
  if (prov === "anonymous") return false;
  if (Array.isArray(user.identities) && user.identities.length > 0) {
    return user.identities.some((id) => id && id.provider && id.provider !== "anonymous");
  }
  return Boolean(user.email || (prov && prov !== "anonymous"));
}

export function extractAccountInfo(user) {
  if (!isRealSignedInUser(user)) return null;
  const meta = user.user_metadata || {};
  const rawName = meta.full_name || meta.name || meta.user_name || (user.email ? user.email.split("@")[0] : "") || "Player";
  const displayName = String(rawName).trim().replace(/\s+/g, " ").slice(0, 16) || "Player";
  return {
    id: user.id,
    email: user.email || "",
    name: displayName,
    provider: String((user.app_metadata && user.app_metadata.provider) || "google"),
  };
}

export function hasStoredSupabaseAuthHint() {
  try {
    if (typeof window === "undefined") return false;
    const h = window.location.hash || "";
    const s = window.location.search || "";
    if (h.includes("access_token=") || s.includes("code=") || s.includes("error_description=")) return true;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("sb-") && k.endsWith("-auth-token")) return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

export async function getSignedInAccount() {
  const user = await getExistingSupabaseUser();
  return extractAccountInfo(user);
}

export async function signInWithGoogleForRanked() {
  if (!isSupabaseConfigured()) return { ok: false, error: "Supabase not configured" };
  try {
    const sb = await getSupabaseClient();
    if (!sb) return { ok: false, error: "Supabase client unavailable" };
    try {
      sessionStorage.setItem("rhythm_reopen_ranked", "1");
    } catch (_) {}
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    const { data, error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
        queryParams: { prompt: "select_account" },
      },
    });
    if (error) return { ok: false, error: error.message || String(error) };
    return { ok: true, url: data && data.url ? data.url : "" };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

export async function signOutAccount() {
  if (!isSupabaseConfigured()) return true;
  try {
    const sb = await getSupabaseClient();
    if (sb) await sb.auth.signOut();
  } catch (_) {}
  supabaseAuthPromise = null;
  return true;
}

export async function subscribeSupabaseAuth(onChange) {
  if (!isSupabaseConfigured() || typeof onChange !== "function") return null;
  try {
    const sb = await getSupabaseClient();
    if (!sb) return null;
    const { data } = sb.auth.onAuthStateChange((_event, session) => {
      const user = session && session.user ? session.user : null;
      onChange(extractAccountInfo(user));
    });
    return data && data.subscription ? data.subscription : null;
  } catch (_) {
    return null;
  }
}

// Ensures a persistent cryptographic Supabase Anonymous Auth session (auth.uid())
// Called ONLY when actually submitting a score (never on passive page views).
export async function ensureSupabaseAuth() {
  if (!isSupabaseConfigured()) return null;
  if (supabaseAuthPromise) return supabaseAuthPromise;
  supabaseAuthPromise = (async () => {
    try {
      const sb = await getSupabaseClient();
      if (!sb) return null;
      const { data: sessData } = await sb.auth.getSession();
      if (sessData && sessData.session && sessData.session.user && sessData.session.user.id) {
        return sessData.session.user;
      }
      const { data, error } = await sb.auth.signInAnonymously();
      if (error || !data || !data.user) {
        supabaseAuthPromise = null;
        return null;
      }
      return data.user;
    } catch (_) {
      supabaseAuthPromise = null;
      return null;
    }
  })();
  return supabaseAuthPromise;
}
