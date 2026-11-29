// Shared Supabase Client & Persistent Player Identity Utility
// Reused by both Real-Time Multiplayer Rooms (room.js) and Global Leaderboard (leaderboard.js).

export const SUPABASE_URL = "https://fdpnrxkohvfrcesoxpwo.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_ifPAkMXSsD1C_2xEToofNg_GtDLtkVB";
export const GOOGLE_OAUTH_CLIENT_ID = "52554120328-s7vq1urf4oj082ejv0kjlmo22r6oqs48.apps.googleusercontent.com";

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
  // Privacy minimization: NEVER store Google real name or email in client state
  return {
    id: user.id,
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

let gsiScriptPromise = null;

function loadGoogleGsiScript() {
  if (typeof window === "undefined") return Promise.reject(new Error("No window"));
  if (window.google && window.google.accounts && window.google.accounts.id) {
    return Promise.resolve(window.google);
  }
  if (!gsiScriptPromise) {
    gsiScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      if (existing) {
        existing.addEventListener("load", () => resolve(window.google));
        existing.addEventListener("error", () => reject(new Error("GIS load failed")));
        return;
      }
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.defer = true;
      s.onload = () => {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          resolve(window.google);
        } else {
          gsiScriptPromise = null;
          reject(new Error("GIS unavailable"));
        }
      };
      s.onerror = () => {
        gsiScriptPromise = null;
        reject(new Error("GIS script blocked"));
      };
      document.head.appendChild(s);
    });
  }
  return gsiScriptPromise;
}

async function generateNoncePair() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const rawNonce = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const encoded = new TextEncoder().encode(rawNonce);
  const hashBuf = await crypto.subtle.digest("SHA-256", encoded);
  const hashedNonce = Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, "0")).join("");
  return { rawNonce, hashedNonce };
}

function getAuthModalCopy() {
  const lang = (document.documentElement && document.documentElement.lang) || "en";
  if (lang.startsWith("ko")) {
    return {
      title: "Rhythm Sight-Reader 로그인",
      sub: "클라우드 기록 저장 & 공식 1v1 랭크 · 실명·이메일은 비공개입니다.",
      signingIn: "로그인 처리 중...",
      fallbackLink: "팝업이 안 열리나요? 기본 로그인으로 계속",
      closeLbl: "닫기",
    };
  }
  if (lang.startsWith("ja")) {
    return {
      title: "Rhythm Sight-Reader ログイン",
      sub: "クラウド保存＆公式1v1ランク · 本名・メールは公開されません。",
      signingIn: "ログイン中...",
      fallbackLink: "ポップアップが開かない場合（通常ログイン）",
      closeLbl: "閉じる",
    };
  }
  if (lang.startsWith("es")) {
    return {
      title: "Iniciar sesión en Rhythm Sight-Reader",
      sub: "Guardado en la nube y Ranked 1v1 · Tu nombre y correo son privados.",
      signingIn: "Iniciando sesión...",
      fallbackLink: "¿No abre la ventana? Usar inicio alternativo",
      closeLbl: "Cerrar",
    };
  }
  return {
    title: "Sign in to Rhythm Sight-Reader",
    sub: "Cloud sync & Official 1v1 Ranked · Your real name & email stay private.",
    signingIn: "Signing in...",
    fallbackLink: "Popup blocked? Continue with redirect login",
    closeLbl: "Close",
  };
}

export async function signInWithGoogleOAuthFallback() {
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
    return { ok: true, method: "oauth", url: data && data.url ? data.url : "" };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

export async function signInWithGoogleForRanked() {
  if (!isSupabaseConfigured()) return { ok: false, error: "Supabase not configured" };
  const canUseGis = Boolean(
    GOOGLE_OAUTH_CLIENT_ID &&
    typeof window !== "undefined" &&
    window.crypto && window.crypto.subtle &&
    (window.location.protocol === "https:" || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
  );
  if (!canUseGis) {
    return signInWithGoogleOAuthFallback();
  }

  let sb;
  try {
    sb = await getSupabaseClient();
    if (!sb) return { ok: false, error: "Supabase client unavailable" };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }

  let gsi;
  try {
    gsi = await loadGoogleGsiScript();
  } catch (_) {
    return signInWithGoogleOAuthFallback();
  }

  const { rawNonce, hashedNonce } = await generateNoncePair();
  const copy = getAuthModalCopy();
  const isNight = document.documentElement && document.documentElement.dataset.theme === "night";

  return new Promise((resolve) => {
    let settled = false;
    const old = document.getElementById("googleAuthOverlay");
    if (old && old.parentNode) old.parentNode.removeChild(old);

    const overlay = document.createElement("div");
    overlay.id = "googleAuthOverlay";
    overlay.className = "gauth-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.innerHTML = `
      <div class="gauth-card">
        <div class="gauth-head">
          <strong class="gauth-title">${copy.title}</strong>
          <button type="button" class="gauth-close" aria-label="${copy.closeLbl}">✕</button>
        </div>
        <p class="gauth-sub">${copy.sub}</p>
        <div class="gauth-btn-host" id="gauthBtnHost"></div>
        <div class="gauth-status hidden" id="gauthStatus"></div>
        <button type="button" class="gauth-fallback-btn" id="gauthFallbackBtn">${copy.fallbackLink}</button>
      </div>
    `;
    document.body.appendChild(overlay);

    const statusEl = overlay.querySelector("#gauthStatus");
    const btnHost = overlay.querySelector("#gauthBtnHost");
    const closeBtn = overlay.querySelector(".gauth-close");
    const fallbackBtn = overlay.querySelector("#gauthFallbackBtn");

    const cleanup = () => {
      document.removeEventListener("keydown", onKeyDown, true);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    };
    const finish = (res) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };
    const onKeyDown = (e) => {
      if (e.code === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish({ ok: false, cancelled: true });
      }
    };
    document.addEventListener("keydown", onKeyDown, true);

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) finish({ ok: false, cancelled: true });
    });
    closeBtn.addEventListener("click", () => finish({ ok: false, cancelled: true }));
    fallbackBtn.addEventListener("click", async () => {
      fallbackBtn.disabled = true;
      const res = await signInWithGoogleOAuthFallback();
      finish(res);
    });

    try {
      gsi.accounts.id.initialize({
        client_id: GOOGLE_OAUTH_CLIENT_ID,
        nonce: hashedNonce,
        use_fedcm_for_prompt: false,
        callback: async (response) => {
          if (!response || !response.credential) {
            finish({ ok: false, error: "No Google credential returned" });
            return;
          }
          if (statusEl) {
            statusEl.textContent = copy.signingIn;
            statusEl.className = "gauth-status";
          }
          try {
            const { data, error } = await sb.auth.signInWithIdToken({
              provider: "google",
              token: response.credential,
              nonce: rawNonce,
            });
            if (error) {
              if (statusEl) {
                statusEl.textContent = error.message || String(error);
                statusEl.className = "gauth-status err";
              }
              return;
            }
            const account = extractAccountInfo(data && data.user ? data.user : null);
            finish({ ok: true, method: "gis", account });
          } catch (err) {
            if (statusEl) {
              statusEl.textContent = err && err.message ? err.message : String(err);
              statusEl.className = "gauth-status err";
            }
          }
        },
      });
      gsi.accounts.id.renderButton(btnHost, {
        type: "standard",
        theme: isNight ? "filled_black" : "outline",
        size: "large",
        shape: "pill",
        text: "signin_with",
        width: 280,
      });
    } catch (err) {
      cleanup();
      settled = true;
      signInWithGoogleOAuthFallback().then(resolve);
    }
  });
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
