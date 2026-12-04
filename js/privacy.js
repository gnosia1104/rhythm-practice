// Privacy & Data Notice Page Controller (KO / EN / JA / ES)
const LANG_STORAGE_KEY = "rhythm_practice_lang";
const THEME_STORAGE_KEY = "rhythm_practice_theme_v1";

const COPY = {
  ko: {
    docTitle: "개인정보 및 데이터 안내 — Rhythm Sight-Reader",
    back: "← 홈으로",
    title: "🔒 개인정보 및 데이터 처리 안내",
    updated: "최종 갱신: 2026-12-04 · Rhythm Sight-Reader",
    pill: "🎙️ 마이크·오디오 입력은 100% 브라우저 로컬 처리 (서버 녹음·전송 없음)",
    sections: [
      {
        h: "1. 로그인 및 계정 데이터 (선택 사항)",
        items: [
          "대부분의 연습 기능은 로그인 없이 게스트로 바로 사용할 수 있습니다.",
          "공식 1v1 랭크전 및 기기 간 클라우드 세이브를 위해 Google 로그인(Google Identity Services)을 선택적으로 제공합니다.",
          "로그인 시 인증 식별자(Supabase Auth UUID)와 사용자가 직접 정한 공개 닉네임만 서비스에 사용되며, 실명이나 이메일 주소는 다른 사용자에게 절대 공개되지 않습니다.",
        ],
      },
      {
        h: "2. 마이크 · 오디오 인터페이스 · USB MIDI 입력",
        items: [
          "마이크 및 오디오 인터페이스 입력은 브라우저 내부 Web Audio API로 실시간 음량·음정 분석에만 사용됩니다.",
          "원본 오디오 파형은 어떠한 경우에도 녹음되거나 외부 서버로 전송·저장되지 않습니다.",
          "USB MIDI 입력 역시 브라우저 Web MIDI API로 로컬에서만 처리됩니다.",
        ],
      },
      {
        h: "3. 방문 및 사용 통계 (Umami Cloud)",
        items: [
          "서비스 개선을 위해 쿠키를 사용하지 않는 익명 웹 분석(Umami Cloud)을 사용합니다.",
          "광고 추적, 크로스사이트 쿠키, 개인 식별 정보는 수집하지 않으며, 페이지 조회 및 익명 완주 지표(모드·언어·등급 등)만 집계합니다.",
          "초대 코드·인증 토큰 등 민감 쿼리 파라미터(code, access_token, room, ghost, custom)는 전송 전 클라이언트에서 자동 제거됩니다.",
        ],
      },
      {
        h: "4. 리더보드 · 고스트 리플레이 · 실시간 방 대결 (Supabase)",
        items: [
          "데일리/엔드리스 리더보드 및 1v1 랭크전에 참여하면 공개 닉네임, 장착 칭호, 점수·정확도·표준편차(ms), 엔진 버전 등이 Supabase 데이터베이스에 저장됩니다.",
          "1v1 고스트 매칭을 위해 각 음표의 타이밍 오차(ms)만 양자화한 경량 고스트 리플레이 데이터가 저장될 수 있으며, 오디오나 개인정보는 포함되지 않습니다.",
          "실시간 멀티플레이어 방은 Supabase Realtime 채널을 통해 진행 상태와 채팅을 중계합니다.",
        ],
      },
      {
        h: "5. 브라우저 로컬 저장소 및 데이터 삭제",
        items: [
          "연습 기록, 레이턴시 보정값, 커리큘럼 진도, 개인 연주 분석(Diagnostics), 테마·언어 설정은 브라우저 localStorage에 저장되며 브라우저 데이터 삭제로 언제든 초기화할 수 있습니다.",
          "Google 로그인 사용자는 설정 창에서 언제든 로그아웃할 수 있으며, 저장된 계정·리더보드 기록 삭제 요청은 앱 내 '💬 피드백' 창을 통해 접수할 수 있습니다.",
        ],
      },
    ],
  },
  en: {
    docTitle: "Privacy & Data Notice — Rhythm Sight-Reader",
    back: "← Home",
    title: "🔒 Privacy & Data Notice",
    updated: "Last updated: 2026-12-04 · Rhythm Sight-Reader",
    pill: "🎙️ Microphone & audio input are processed 100% locally in your browser (never recorded or uploaded)",
    sections: [
      {
        h: "1. Optional Sign-In & Account Data",
        items: [
          "Most practice features work immediately as a guest with no sign-in required.",
          "Optional Google Sign-In (Google Identity Services) is used only for official 1v1 Ranked RP tracking and cross-device cloud save.",
          "Only your auth identifier (Supabase Auth UUID) and chosen public nickname are used in-app. Your real name and email address are never displayed publicly.",
        ],
      },
      {
        h: "2. Microphone, Audio Interface & USB MIDI Input",
        items: [
          "Audio input is analyzed strictly in real time inside your browser via the Web Audio API for onset and pitch detection.",
          "Raw audio is never recorded, stored, or transmitted to any server.",
          "USB MIDI input is also processed purely locally via the Web MIDI API.",
        ],
      },
      {
        h: "3. Anonymous Visit Analytics (Umami Cloud)",
        items: [
          "We use cookieless, privacy-friendly Umami Cloud analytics to understand usage and improve the app.",
          "No advertising trackers, cross-site cookies, or personal identifiers are collected—only aggregated visits and anonymous practice completion metrics.",
          "Sensitive query parameters (code, access_token, room, ghost, custom) are automatically stripped before any analytics event is sent.",
        ],
      },
      {
        h: "4. Leaderboards, Ghost Replays & Live Rooms (Supabase)",
        items: [
          "When you submit Daily/Endless scores or play 1v1 Ranked, your public nickname, equipped title, score/accuracy/SD metrics, and grading engine version are stored in Supabase.",
          "For 1v1 Ghost matchmaking, compact quantized timing-offset replay bytes (no audio or personal data) may be stored.",
          "Live multiplayer rooms relay real-time progress and chat through Supabase Realtime channels.",
        ],
      },
      {
        h: "5. Local Storage & Data Control",
        items: [
          "Practice logs, latency calibration, curriculum progress, local diagnostics, theme, and language preferences are stored in your browser's localStorage and can be cleared anytime.",
          "Signed-in users can sign out anytime from Settings or request deletion of cloud/leaderboard records via the in-app Feedback form.",
        ],
      },
    ],
  },
  ja: {
    docTitle: "プライバシーとデータ案内 — Rhythm Sight-Reader",
    back: "← ホームへ",
    title: "🔒 プライバシーとデータ取り扱い案内",
    updated: "最終更新: 2026-12-04 · Rhythm Sight-Reader",
    pill: "🎙️ マイク・オーディオ入力は100%ブラウザ内でローカル処理（録音・送信なし）",
    sections: [
      {
        h: "1. ログインとアカウント情報（任意）",
        items: [
          "ほとんどの練習機能はログイン不要のゲストのまま利用できます。",
          "公式1v1ランク戦や端末間クラウドセーブのために、任意のGoogleログイン（Google Identity Services）を提供しています。",
          "アプリ内で公開されるのはご自身で設定したニックネームのみで、本名やメールアドレスが他のユーザーに表示されることはありません。",
        ],
      },
      {
        h: "2. マイク・オーディオインターフェース・USB MIDI入力",
        items: [
          "音声入力はブラウザ内のWeb Audio APIでリアルタイムにタイミング・音程判定を行う目的のみに使用されます。",
          "音声データが録音されたり外部サーバーへ送信・保存されることは一切ありません。",
          "USB MIDI入力もブラウザ内のWeb MIDI APIでローカル処理されます。",
        ],
      },
      {
        h: "3. アクセス解析（Umami Cloud）",
        items: [
          "サービス改善のため、Cookieを使用しない匿名解析（Umami Cloud）を利用しています。",
          "広告トラッカーや個人識別情報は収集せず、匿名化された閲覧数や練習完了指標のみを集計します。",
          "招待コードや認証トークン等の機密クエリ（code, access_token, room, ghost, custom）は送信前に自動除去されます。",
        ],
      },
      {
        h: "4. リーダーボード・ゴースト・対戦ルーム（Supabase）",
        items: [
          "リーダーボードや1v1ランク戦に参加すると、公開ニックネーム・称号・スコア・精度・標準偏差(ms)・エンジンバージョンがSupabaseに保存されます。",
          "1v1ゴースト対戦では、各音符のタイミング誤差(ms)のみを圧縮したリプレイデータが保存される場合があります（音声・個人情報は含まれません）。",
        ],
      },
      {
        h: "5. ローカル保存とデータ削除",
        items: [
          "練習履歴・遅延補正・カリキュラム進捗・診断データ・言語/テーマはブラウザのlocalStorageに保存され、いつでも削除できます。",
          "ログイン中のユーザーは設定画面からいつでもログアウトでき、クラウドデータの削除依頼はアプリ内の「💬 フィードバック」から受け付けています。",
        ],
      },
    ],
  },
  es: {
    docTitle: "Privacidad y Datos — Rhythm Sight-Reader",
    back: "← Inicio",
    title: "🔒 Aviso de Privacidad y Datos",
    updated: "Última actualización: 2026-12-04 · Rhythm Sight-Reader",
    pill: "🎙️ El micrófono y la interfaz de audio se procesan 100% en tu navegador (sin grabar ni subir audio)",
    sections: [
      {
        h: "1. Inicio de sesión opcional y cuenta",
        items: [
          "La mayoría de las funciones de práctica funcionan al instante sin iniciar sesión.",
          "El inicio de sesión con Google (Google Identity Services) es opcional y se usa solo para el modo Ranked 1v1 oficial y el guardado en la nube.",
          "Solo se muestra públicamente el apodo que elijas; tu nombre real y correo electrónico nunca se hacen públicos.",
        ],
      },
      {
        h: "2. Entrada de micrófono, interfaz de audio y USB MIDI",
        items: [
          "El audio se analiza estrictamente en tiempo real dentro del navegador mediante la Web Audio API para detectar ataques y afinación.",
          "El audio sin procesar nunca se graba, guarda ni transmite a ningún servidor.",
          "La entrada USB MIDI también se procesa exclusivamente de forma local mediante la Web MIDI API.",
        ],
      },
      {
        h: "3. Estadísticas anónimas de visitas (Umami Cloud)",
        items: [
          "Utilizamos Umami Cloud sin cookies para medir visitas y métricas anónimas de práctica y mejorar la aplicación.",
          "No usamos rastreadores publicitarios ni cookies de terceros, y los parámetros sensibles (code, access_token, room, ghost, custom) se eliminan antes de enviarse.",
        ],
      },
      {
        h: "4. Clasificaciones, fantasmas y salas en vivo (Supabase)",
        items: [
          "Al enviar puntuaciones diarias/infinitas o jugar Ranked 1v1, se guardan en Supabase tu apodo público, título, puntuación, precisión, desviación (ms) y versión del motor.",
          "Para los duelos Fantasma 1v1 se guardan únicamente los desfases de tiempo cuantizados (sin audio ni datos personales).",
        ],
      },
      {
        h: "5. Almacenamiento local y control de datos",
        items: [
          "El historial local, la calibración de latencia, el progreso del currículo, el diagnóstico y las preferencias se guardan en localStorage y puedes borrarlos cuando quieras.",
          "Puedes cerrar sesión en cualquier momento desde Ajustes o solicitar la eliminación de datos en la nube mediante el formulario de Comentarios dentro de la app.",
        ],
      },
    ],
  },
};

function detectLang() {
  const q = new URLSearchParams(location.search || "").get("lang");
  if (q && COPY[q]) return q;
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved && COPY[saved]) return saved;
  } catch (_) {}
  const nav = (navigator.language || "en").toLowerCase();
  if (nav.startsWith("ko")) return "ko";
  if (nav.startsWith("ja")) return "ja";
  if (nav.startsWith("es")) return "es";
  return "en";
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function render(lang) {
  const c = COPY[lang] || COPY.en;
  document.documentElement.lang = lang;
  document.title = c.docTitle;
  const back = document.getElementById("lnkPrivacyBack");
  if (back) back.textContent = c.back;
  const sel = document.getElementById("privacyLangSelect");
  if (sel) sel.value = lang;
  const main = document.getElementById("privacyContent");
  if (main) {
    main.innerHTML = `
      <div class="privacy-head">
        <h2>${escapeHtml(c.title)}</h2>
        <div class="privacy-meta">${escapeHtml(c.updated)}</div>
        <div class="privacy-pill">${escapeHtml(c.pill)}</div>
      </div>
      ${c.sections.map((sec) => `
        <section class="privacy-sec">
          <h3>${escapeHtml(sec.h)}</h3>
          <ul>${sec.items.map((it) => `<li>${escapeHtml(it)}</li>`).join("")}</ul>
        </section>
      `).join("")}
    `;
  }
}

function syncThemeBtn() {
  const night = document.documentElement.dataset.theme === "night";
  const btn = document.getElementById("btnPrivacyTheme");
  if (btn) btn.textContent = night ? "☀️" : "🌙";
}

const initialLang = detectLang();
render(initialLang);
syncThemeBtn();

document.getElementById("privacyLangSelect")?.addEventListener("change", (e) => {
  const next = e.target.value;
  if (!COPY[next]) return;
  try { localStorage.setItem(LANG_STORAGE_KEY, next); } catch (_) {}
  render(next);
});

document.getElementById("btnPrivacyTheme")?.addEventListener("click", () => {
  const nextNight = document.documentElement.dataset.theme !== "night";
  document.documentElement.dataset.theme = nextNight ? "night" : "light";
  try { localStorage.setItem(THEME_STORAGE_KEY, nextNight ? "night" : "light"); } catch (_) {}
  syncThemeBtn();
});
