// Achievements, Titles & Steam-Style Unlock Toasts
import { getCurLang, t } from "./i18n.js";
import { getTodayDateStr } from "./rhythm.js";

const ACH_STORAGE_KEY = "rhythm_practice_achievements_v1";

export const ACHIEVEMENTS = [
  // Habit & Cumulative
  {
    id: "first_take", cat: "habit", icon: "🎵",
    name: { ko: "첫 발걸음", en: "First Steps", ja: "最初の一歩", es: "Primeros pasos" },
    desc: { ko: "첫 초견 연주 완주", en: "Complete your first sight-reading take", ja: "初めての初見演奏を完走", es: "Completa tu primera lectura a primera vista" },
    title: { ko: "신입 초견러", en: "Rookie Reader", ja: "初見ビギナー", es: "Lector novato" },
  },
  {
    id: "notes_100", cat: "habit", icon: "🥁",
    name: { ko: "100노트 돌파", en: "Century Club", ja: "100ノート達成", es: "Club de las 100" },
    desc: { ko: "누적 적중 노트 100개 달성", en: "Hit 100 cumulative notes", ja: "累計100ノート的中", es: "Acierta 100 notas acumuladas" },
    title: { ko: "리듬 입문자", en: "Steady Tapper", ja: "リズム入門者", es: "Pulso firme" },
  },
  {
    id: "notes_1000", cat: "habit", icon: "🔥",
    name: { ko: "1,000노트 마스터", en: "Groove Grinder", ja: "1,000ノート突破", es: "Maestro del Groove" },
    desc: { ko: "누적 적중 노트 1,000개 달성", en: "Hit 1,000 cumulative notes", ja: "累計1,000ノート的中", es: "Acierta 1,000 notas acumuladas" },
    title: { ko: "그루브 장인", en: "Groove Grinder", ja: "グルーヴ職人", es: "Artesano del Groove" },
  },
  {
    id: "notes_5000", cat: "habit", requires: "notes_1000", icon: "⚡",
    name: { ko: "5,000노트 돌파", en: "5,000-Note Veteran", ja: "5,000ノート突破", es: "5.000 notas" },
    desc: { ko: "누적 적중 노트 5,000개 달성", en: "Hit 5,000 cumulative notes", ja: "累計5,000ノート的中", es: "Acierta 5.000 notas acumuladas" },
    title: { ko: "리듬 머신", en: "Rhythm Machine", ja: "リズムマシン", es: "Máquina de ritmo" },
  },
  {
    id: "notes_20000", cat: "habit", requires: "notes_5000", icon: "💎",
    name: { ko: "20,000노트 전설", en: "20,000-Note Legend", ja: "20,000ノート伝説", es: "Leyenda de 20.000" },
    desc: { ko: "누적 적중 노트 20,000개 달성", en: "Hit 20,000 cumulative notes", ja: "累計20,000ノート的中", es: "Acierta 20.000 notas acumuladas" },
    title: { ko: "초견의 신", en: "Sight-Reading Legend", ja: "初見のレジェンド", es: "Leyenda de lectura" },
  },
  {
    id: "streak_3", cat: "habit", icon: "📅",
    name: { ko: "3일 연속 출석", en: "3-Day Streak", ja: "3日連続練習", es: "Racha de 3 días" },
    desc: { ko: "3일 연속으로 연습 완료", en: "Practice 3 days in a row", ja: "3日連続で演奏完了", es: "Practica 3 días seguidos" },
    title: { ko: "꾸준한 연주자", en: "Consistent Player", ja: "コツコツ練習家", es: "Músico constante" },
  },
  {
    id: "streak_7", cat: "habit", icon: "🌟",
    name: { ko: "7일 연속 출석", en: "7-Day Streak", ja: "7日連続練習", es: "Racha de 7 días" },
    desc: { ko: "7일 연속으로 연습 완료", en: "Practice 7 days in a row", ja: "7日連続で演奏完了", es: "Practica 7 días seguidos" },
    title: { ko: "매일 초견러", en: "Daily Sight-Reader", ja: "毎日初見マスター", es: "Lector diario" },
  },
  {
    id: "streak_14", cat: "habit", requires: "streak_7", icon: "🗓️",
    name: { ko: "14일 연속 출석", en: "14-Day Streak", ja: "14日連続練習", es: "Racha de 14 días" },
    desc: { ko: "2주(14일) 연속으로 연습 완료", en: "Practice 14 days in a row", ja: "2週間(14日)連続で演奏完了", es: "Practica 14 días seguidos" },
    title: { ko: "성실한 뮤지션", en: "Dedicated Musician", ja: "継続の達人", es: "Músico dedicado" },
  },
  {
    id: "streak_30", cat: "habit", requires: "streak_14", icon: "🏆",
    name: { ko: "30일 연속 출석", en: "30-Day Streak", ja: "30日連続練習", es: "Racha de 30 días" },
    desc: { ko: "한 달(30일) 연속으로 연습 완료", en: "Practice 30 days in a row", ja: "1ヶ月(30日)連続で演奏完了", es: "Practica 30 días seguidos" },
    title: { ko: "불굴의 루틴러", en: "Unbreakable Routine", ja: "鉄のルーティン", es: "Rutina inquebrantable" },
  },
  {
    id: "first_key_take", cat: "habit", icon: "⌨️",
    name: { ko: "키보드 워리어", en: "Keyboard Warrior", ja: "キーボード戦士", es: "Guerrero del teclado" },
    desc: { ko: "키보드(KEY) 입력으로 첫 완주", en: "Complete your first take with Keyboard (KEY) input", ja: "キーボード(KEY)入力で初完走", es: "Completa tu primera toma con teclado (KEY)" },
    title: { ko: "타건 연주자", en: "Key Tapper", ja: "打鍵プレイヤー", es: "Teclista rítmico" },
  },
  {
    id: "first_pad_take", cat: "habit", icon: "📱",
    name: { ko: "손가락 탭퍼", en: "Touch Tapper", ja: "タッチタッパー", es: "Dedos ágiles" },
    desc: { ko: "터치 패드(PAD) 입력으로 첫 완주", en: "Complete your first take with Touch Pad (PAD) input", ja: "タッチパッド(PAD)入力で初完走", es: "Completa tu primera toma con el panel táctil (PAD)" },
    title: { ko: "모바일 탭퍼", en: "Pad Tapper", ja: "モバイルタッパー", es: "Tapper táctil" },
  },
  {
    id: "first_audio_take", cat: "habit", icon: "🎸",
    name: { ko: "앰프에 꽂았다", en: "Plugged In", ja: "アンプに接続！", es: "Enchufado" },
    desc: { ko: "실물 악기·마이크(AUDIO) 입력으로 첫 완주", en: "Complete your first take with real instrument/mic (AUDIO)", ja: "生楽器・マイク(AUDIO)入力で初完走", es: "Completa tu primera toma con instrumento/mic (AUDIO)" },
    title: { ko: "실전 연주자", en: "Live Player", ja: "ライブ奏者", es: "Músico en vivo" },
  },
  {
    id: "first_midi_take", cat: "habit", icon: "🎹",
    name: { ko: "미디 연결 완료", en: "MIDI Connected", ja: "MIDI接続完了", es: "MIDI conectado" },
    desc: { ko: "USB MIDI 컨트롤러 입력으로 첫 완주", en: "Complete your first take with a USB MIDI controller", ja: "USB MIDIコントローラー入力で初完走", es: "Completa tu primera toma con controlador USB MIDI" },
    title: { ko: "미디 프로듀서", en: "MIDI Player", ja: "MIDIプレイヤー", es: "Músico MIDI" },
  },
  {
    id: "daily_first_clear", cat: "habit", icon: "🗓️",
    name: { ko: "오늘의 도전자", en: "Daily Challenger", ja: "デイリー挑戦者", es: "Retador diario" },
    desc: { ko: "오늘의 초견 또는 초견+ 챌린지 첫 완주", en: "Complete your first Daily or Daily+ Challenge", ja: "デイリーまたはデイリー+チャレンジを初完走", es: "Completa tu primer Desafío Diario o Diario+" },
    title: { ko: "매일 초견 도전자", en: "Daily Runner", ja: "デイリーランナー", es: "Retador diario" },
  },
  {
    id: "pitch_first_clear", cat: "habit", icon: "🎼",
    name: { ko: "음정 초견 데뷔", en: "Pitch Sight-Reader", ja: "音程初見デビュー", es: "Lectura de notas" },
    desc: { ko: "음정 초견 모드 첫 완주 (정박·자유템포)", en: "Complete your first Pitch Sight-Reading take", ja: "音程初見モードを初完走（定拍・フリーテンポ）", es: "Completa tu primera toma en Lectura de Notas" },
    title: { ko: "음표 독해자", en: "Note Reader", ja: "譜読みビギナー", es: "Lector melódico" },
  },
  // Growth & Improvement (Weakness Drills & Timing Calibration)
  {
    id: "weak_drill_clear", cat: "growth", icon: "🎯",
    name: { ko: "약점 정면 돌파", en: "Weakness Drill Debut", ja: "弱点ドリル初完走", es: "Primer drill enfocado" },
    desc: { ko: "연주 분석의 약점 집중 드릴 첫 완주", en: "Complete your first Weakness Focus Drill from Analytics", ja: "演奏分析の弱点集中ドリルを初完走", es: "Completa tu primer ejercicio enfocado desde Análisis" },
    title: { ko: "약점 공략가", en: "Drill Seeker", ja: "弱点攻略家", es: "Enfoque total" },
  },
  {
    id: "weak_beat_overcome", cat: "growth", icon: "📈",
    name: { ko: "약점 박 정복", en: "Weak Beat Mastered", ja: "弱点拍を克服", es: "Pulso débil superado" },
    desc: { ko: "약했던 박(<85%)의 정확도를 90% 이상으로 끌어올리기", en: "Raise a previously weak beat/subdivision (<85%) to ≥90% accuracy", ja: "苦手だった拍(<85%)の正確度を90%以上に引き上げる", es: "Sube un pulso o subdivisión débil (<85%) a ≥90% de precisión" },
    title: { ko: "약점 극복자", en: "Beat Transformer", ja: "弱点克服者", es: "Maestro del progreso" },
  },
  {
    id: "bias_halved", cat: "growth", icon: "⚖️",
    name: { ko: "쏠림 반토막", en: "Half the Drift", ja: "ズレ半減", es: "Desfase a la mitad" },
    desc: { ko: "평균 타이밍 쏠림(±ms)을 이전(16ms↑)보다 절반 이하로 줄이기", en: "Cut your average timing bias (|ms|) to half or less of a prior ≥16ms run", ja: "平均タイミングのズレ(±ms)を以前(16ms以上)の半分以下に改善", es: "Reduce tu desfase medio (|ms|) a la mitad o menos frente a una toma previa ≥16ms" },
    title: { ko: "포켓 교정가", en: "Pocket Tuner", ja: "ポケット調律師", es: "Ajustador de pulso" },
  },
  // Skill & Mastery
  {
    id: "clean_rest", cat: "skill", icon: "🤫",
    name: { ko: "쉼표의 미학", en: "Clean Silence", ja: "休符の美学", es: "Silencio limpio" },
    desc: { ko: "쉼표 포함 악보에서 쉼표 에러 0회 + 95%↑", en: "0 rest errors with ≥95% accuracy on a score with rests", ja: "休符あり譜面で休符エラー0回＆95%以上", es: "0 errores en silencios con ≥95% de precisión" },
    title: { ko: "뮤트 장인", en: "Mute Master", ja: "ミュート職人", es: "Maestro del muteo" },
  },
  {
    id: "s_plus", cat: "skill", icon: "⭐",
    name: { ko: "완벽한 테이크", en: "S+ Perfection", ja: "S+ パーフェクト", es: "Perfección S+" },
    desc: { ko: "S+ 랭크 달성", en: "Achieve an S+ rank", ja: "S+ ランクを達成", es: "Alcanza el rango S+" },
    title: { ko: "퍼펙트 포켓", en: "Perfect Pocket", ja: "パーフェクトポケット", es: "Pocket perfecto" },
  },
  {
    id: "human_metro", cat: "skill", icon: "⏱️",
    name: { ko: "휴먼 메트로놈", en: "Human Metronome", ja: "ヒューマンメトロノーム", es: "Metrónomo humano" },
    desc: { ko: "BPM 120 이상에서 100% 적중 + SD ≤ 10ms", en: "100% accuracy & SD ≤ 10ms at 120+ BPM", ja: "BPM120以上で100%的中＆SD 10ms以内", es: "100% de aciertos y SD ≤ 10ms a 120+ BPM" },
    title: { ko: "휴먼 메트로놈", en: "Human Metronome", ja: "ヒューマンメトロノーム", es: "Metrónomo humano" },
  },
  {
    id: "syncopation_16", cat: "skill", icon: "⚡",
    name: { ko: "16분음표 정복", en: "16th-Note Sniper", ja: "16分音符マスター", es: "Francotirador de 16as" },
    desc: { ko: "Lv9~12 (16분음표) 노미스(100%) 클리어", en: "100% no-miss clear on Lv9–12 (16th notes)", ja: "Lv9〜12（16分音符）ノーミス達成", es: "100% sin fallos en Nv9–12 (semicorcheas)" },
    title: { ko: "16분 킬러", en: "16th-Note Sniper", ja: "16分スナイパー", es: "Rey de semicorcheas" },
  },
  {
    id: "endless_20", cat: "skill", icon: "♾️",
    name: { ko: "엔드리스 20마디", en: "Survivor 20", ja: "エンドレス20小節", es: "Superviviente 20" },
    desc: { ko: "엔드리스 모드 20마디 이상 생존", en: "Survive 20+ bars in Endless mode", ja: "エンドレスで20小節以上生存", es: "Sobrevive 20+ compases en modo Infinito" },
    title: { ko: "서바이버", en: "Endless Survivor", ja: "サバイバー", es: "Superviviente" },
  },
  {
    id: "endless_50", cat: "skill", icon: "👑",
    name: { ko: "엔드리스 50마디", en: "Iron Sight-Reader", ja: "エンドレス50小節", es: "Lector de hierro" },
    desc: { ko: "엔드리스 모드 50마디 이상 생존", en: "Survive 50+ bars in Endless mode", ja: "エンドレスで50小節以上生存", es: "Sobrevive 50+ compases en modo Infinito" },
    title: { ko: "철인 초견러", en: "Iron Sight-Reader", ja: "鉄人サイトリーダー", es: "Lector de hierro" },
  },
  {
    id: "room_win", cat: "skill", icon: "⚔️",
    name: { ko: "방 대결 우승", en: "Room Champion", ja: "ルーム対戦優勝", es: "Campeón de sala" },
    desc: { ko: "실시간 방 대결(2인 이상)에서 1등 달성", en: "Win 1st place in a 2+ player live room", ja: "2名以上のリアルタイム対戦で1位獲得", es: "Gana el 1.º puesto en una sala en vivo (2+)" },
    title: { ko: "방 대결 챔피언", en: "Room Champion", ja: "対戦チャンピオン", es: "Campeón de sala" },
  },
  {
    id: "ghost_first_win", cat: "skill", icon: "👻",
    name: { ko: "고스트 버스터", en: "Ghost Buster", ja: "ゴーストバスター", es: "Cazafantasmas" },
    desc: { ko: "고스트 1:1 대결에서 첫 승리 달성", en: "Win your first 1v1 Ghost duel", ja: "ゴースト1v1対戦で初勝利", es: "Gana tu primer duelo Fantasma 1v1" },
    title: { ko: "고스트 헌터", en: "Ghost Hunter", ja: "ゴーストハンター", es: "Cazador fantasma" },
  },
  {
    id: "ghost_real_win", cat: "skill", icon: "🤝",
    name: { ko: "도전장 격파", en: "Rival Slayer", ja: "挑戦状撃破", es: "Vencedor de rivales" },
    desc: { ko: "실제 유저 고스트 또는 친구 도전장 격파", en: "Beat a real-player Ghost or friend challenge link", ja: "実ユーザーゴーストまたは友達の挑戦状に勝利", es: "Vence a un fantasma real o enlace de amigo" },
    title: { ko: "라이벌 킬러", en: "Rival Slayer", ja: "ライバルキラー", es: "Caza rivales" },
  },
  {
    id: "ranked_first_win", cat: "skill", icon: "⚔️",
    name: { ko: "랭크 첫 승", en: "First Ranked Win", ja: "ランク初勝利", es: "Primera victoria Ranked" },
    desc: { ko: "공식 랭크 매치에서 첫 승리 달성", en: "Win your first official Ranked Match", ja: "公式ランクマッチで初勝利を達成", es: "Gana tu primer duelo Ranked oficial" },
    title: { ko: "랭크 도전자", en: "Ranked Challenger", ja: "ランクチャレンジャー", es: "Aspirante Ranked" },
  },
  {
    id: "ranked_streak_3", cat: "skill", icon: "🔥",
    name: { ko: "3연승 돌풍", en: "3-Win Hot Streak", ja: "3連勝の勢い", es: "Racha de 3 victorias" },
    desc: { ko: "공식 랭크 매치 3연승 달성", en: "Achieve a 3-win streak in official Ranked Match", ja: "公式ランクマッチで3連勝を達成", es: "Logra 3 victorias seguidas en Ranked oficial" },
    title: { ko: "연승 스트라이커", en: "Streak Striker", ja: "連勝ストライカー", es: "Racha imparable" },
  },
  {
    id: "ranked_streak_5", cat: "skill", icon: "☄️",
    name: { ko: "5연승 무적", en: "Unstoppable 5", ja: "5連勝無敵", es: "Imparable x5" },
    desc: { ko: "공식 랭크 매치 5연승 달성", en: "Achieve a 5-win streak in official Ranked Match", ja: "公式ランクマッチで5連勝を達成", es: "Logra 5 victorias seguidas en Ranked oficial" },
    title: { ko: "언스토퍼블", en: "Unstoppable", ja: "アンストッパブル", es: "Imparable" },
  },
  {
    id: "ranked_dual_league", cat: "skill", icon: "🎛️",
    name: { ko: "듀얼 리거", en: "Dual-League Ace", ja: "デュアルリーガー", es: "As de doble liga" },
    desc: { ko: "탭(KEY/PAD) & 악기(AUDIO/MIDI) 두 리그 모두 공식 1승", en: "Win at least 1 official match in both Tap and Instrument leagues", ja: "タップ＆楽器の両リーグで公式1勝以上を達成", es: "Gana al menos 1 duelo oficial en ambas ligas" },
    title: { ko: "올라운더", en: "All-Rounder", ja: "オールラウンダー", es: "Todoterreno" },
  },
  {
    id: "tier_cobalt", cat: "skill", icon: "🔵",
    name: { ko: "코발트(Co) 승급", en: "Cobalt (Co)", ja: "コバルト(Co) 昇格", es: "Cobalto (Co)" },
    desc: { ko: "랭크 매치 코발트(Co) 티어(600 RP) 달성", en: "Reach Cobalt (Co) tier (600 RP) in Ranked Match", ja: "ランクマッチでコバルト(Co・600 RP)に到達", es: "Alcanza el rango Cobalto (600 RP) en Ranked" },
    title: { ko: "코발트(Co) 펄스", en: "Cobalt (Co) Pulse", ja: "コバルト(Co)パルス", es: "Pulso Cobalto" },
  },
  {
    id: "tier_silver", cat: "skill", icon: "🥈",
    name: { ko: "은(Ag) 승급", en: "Silver (Ag)", ja: "銀(Ag) 昇格", es: "Plata (Ag)" },
    desc: { ko: "랭크 매치 은(Ag) 티어(1,000 RP) 달성", en: "Reach Silver (Ag) tier (1,000 RP) in Ranked Match", ja: "ランクマッチで銀(Ag・1,000 RP)に到達", es: "Alcanza el rango Plata (1,000 RP) en Ranked" },
    title: { ko: "실버(Ag) 그루브", en: "Silver (Ag) Groove", ja: "銀(Ag)グルーヴ", es: "Groove Plata" },
  },
  {
    id: "tier_gold", cat: "skill", icon: "🥇",
    name: { ko: "금(Au) 승급", en: "Gold (Au)", ja: "金(Au) 昇格", es: "Oro (Au)" },
    desc: { ko: "랭크 매치 금(Au) 티어(1,400 RP) 달성", en: "Reach Gold (Au) tier (1,400 RP) in Ranked Match", ja: "ランクマッチで金(Au・1,400 RP)に到達", es: "Alcanza el rango Oro (1,400 RP) en Ranked" },
    title: { ko: "골드(Au) 포켓", en: "Gold (Au) Pocket", ja: "金(Au)ポケット", es: "Pocket Oro" },
  },
  {
    id: "tier_platinum", cat: "skill", icon: "💎",
    name: { ko: "백금(Pt) 승급", en: "Platinum (Pt)", ja: "白金(Pt) 昇格", es: "Platino (Pt)" },
    desc: { ko: "랭크 매치 백금(Pt) 티어(1,600 RP) 달성", en: "Reach Platinum (Pt) tier (1,600 RP) in Ranked Match", ja: "ランクマッチで白金(Pt・1,600 RP)に到達", es: "Alcanza el rango Platino (1,600 RP) en Ranked" },
    title: { ko: "플래티넘(Pt) 락", en: "Platinum (Pt) Lock", ja: "白金(Pt)ロック", es: "Precisión Platino" },
  },
  {
    id: "tier_osmium", cat: "skill", icon: "⚡",
    name: { ko: "오스뮴(Os) 승급", en: "Osmium (Os)", ja: "オスミウム(Os) 昇格", es: "Osmio (Os)" },
    desc: { ko: "랭크 매치 오스뮴(Os) 티어(2,000 RP) 달성", en: "Reach Osmium (Os) tier (2,000 RP) in Ranked Match", ja: "ランクマッチでオスミウム(Os・2,000 RP)に到達", es: "Alcanza el rango Osmio (2,000 RP) en Ranked" },
    title: { ko: "오스뮴(Os) 코어", en: "Osmium (Os) Core", ja: "オスミウム(Os)コア", es: "Núcleo Osmio" },
  },
  {
    id: "tier_master", cat: "skill", icon: "👑",
    name: { ko: "포켓 마스터", en: "Pocket Master", ja: "ポケットマスター", es: "Pocket Master" },
    desc: { ko: "랭크 매치 최상위 포켓 마스터(2,200 RP) 달성", en: "Reach Pocket Master tier (2,200 RP) in Ranked Match", ja: "ランクマッチ最高位ポケットマスター(2,200 RP)に到達", es: "Alcanza la cima Pocket Master (2,200 RP)" },
    title: { ko: "포켓 마스터", en: "Pocket Master", ja: "ポケットマスター", es: "Pocket Master" },
  },
  // Fun & Casual (Unlockable even on rough takes)
  {
    id: "first_d_rank", cat: "fun", icon: "💀",
    name: { ko: "바닥을 찍다", en: "Rock Bottom", ja: "どん底からスタート", es: "Tocar fondo" },
    desc: { ko: "1노트 이상 치고 첫 D 등급 달성", en: "Finish with a D rank (at least 1 hit)", ja: "1ノート以上叩いてDランク達成", es: "Termina con rango D (al menos 1 acierto)" },
    title: { ko: "성장할 일만 남음", en: "Only Way Is Up", ja: "伸びしろ無限大", es: "Solo queda subir" },
  },
  {
    id: "chronic_rusher", cat: "fun", icon: "🏃",
    name: { ko: "마음이 급해요", en: "Need for Speed", ja: "気持ちが先走る", es: "Demasiada prisa" },
    desc: { ko: "4노트 이상 치고 평균 타이밍 -30ms 이하(빨라짐) 완주", en: "Finish with mean timing ≤ -30ms (rushing, 4+ hits)", ja: "4ノート以上的中＆平均タイミング -30ms以下（走り気味）で完走", es: "Termina con media ≤ -30ms (acelerando, 4+ aciertos)" },
    title: { ko: "급발진 연주자", en: "Chronically Early", ja: "フライング常習犯", es: "Siempre adelantado" },
  },
  {
    id: "chronic_dragger", cat: "fun", icon: "🐢",
    name: { ko: "여유가 넘쳐요", en: "Too Laid-Back", ja: "余裕たっぷり", es: "Pura calma" },
    desc: { ko: "4노트 이상 치고 평균 타이밍 +30ms 이상(밀림) 완주", en: "Finish with mean timing ≥ +30ms (dragging, 4+ hits)", ja: "4ノート以上的中＆平均タイミング +30ms以上（もたり気味）で完走", es: "Termina con media ≥ +30ms (atrasando, 4+ aciertos)" },
    title: { ko: "레이드백 철학자", en: "Laid-Back Philosopher", ja: "レイドバック哲学者", es: "Filósofo del swing" },
  },
  {
    id: "extra_hit_storm", cat: "fun", icon: "💥",
    name: { ko: "손이 먼저 나감", en: "Trigger Happy", ja: "手が先に出た", es: "Gatillo fácil" },
    desc: { ko: "한 판에서 Extra Hit(헛손질) 10회 이상 기록", en: "Rack up 10+ extra hits in a single take", ja: "1テイクで余分な入力(Extra)を10回以上記録", es: "Acumula 10+ golpes extra en una toma" },
    title: { ko: "열정 과다", en: "Overenthusiastic", ja: "情熱過多", es: "Puro entusiasmo" },
  },
  {
    id: "sudden_death_quick", cat: "fun", icon: "🪦",
    name: { ko: "빛의 속도 퇴근", en: "Speedrun Exit", ja: "光速リタイア", es: "Salida exprés" },
    desc: { ko: "서든데스(3미스)에서 2마디 안에 탈락", en: "Get eliminated within 2 bars in Sudden Death", ja: "サドンデス(3ミス)で2小節以内に脱落", es: "Eliminado en 2 compases o menos en Muerte Súbita" },
    title: { ko: "3초 컷", en: "3-Second KO", ja: "3秒カット", es: "KO en 3 segundos" },
  },
  {
    id: "comeback_kid", cat: "growth", icon: "🔁",
    name: { ko: "칠전팔기", en: "Comeback Kid", ja: "七転び八起き", es: "Nunca rendirse" },
    desc: { ko: "같은 악보에 재도전해 이전 기록보다 점수 경신", en: "Replay the same score and beat your previous take", ja: "同じ譜面に再挑戦して前回のスコアを更新", es: "Repite la misma partitura y supera tu toma anterior" },
    title: { ko: "오뚜기", en: "Bounce Back", ja: "不屈のリベンジャー", es: "Incombustible" },
  },
  {
    id: "room_play", cat: "fun", icon: "🎉",
    name: { ko: "같이 쳐야 제맛", en: "Jam Session", ja: "みんなでセッション", es: "Sesión en grupo" },
    desc: { ko: "실시간 방 대결(2인 이상) 첫 완주", en: "Finish a 2+ player live multiplayer room round", ja: "2名以上のリアルタイム対戦を初完走", es: "Completa una ronda multijugador en vivo (2+)" },
    title: { ko: "합주 메이트", en: "Jam Buddy", ja: "セッション仲間", es: "Compañero de jam" },
  },
  {
    id: "room_loss", cat: "fun", icon: "🫡",
    name: { ko: "졌지만 잘 쳤다", en: "Good Game!", ja: "負けてもナイスプレイ", es: "¡Buena partida!" },
    desc: { ko: "실시간 방 대결(2인 이상)에서 1등 외 순위로 완주", en: "Finish a 2+ player live room round without taking 1st", ja: "2名以上のリアルタイム対戦で惜しくも敗北", es: "Termina una ronda en vivo (2+) sin quedar 1.º" },
    title: { ko: "아름다운 패배자", en: "Graceful Rival", ja: "潔きチャレンジャー", es: "Rival honorable" },
  },
  {
    id: "odd_meter_clear", cat: "fun", icon: "🧮",
    name: { ko: "변박 입문", en: "Odd-Meter Explorer", ja: "変拍子デビュー", es: "Compás irregular" },
    desc: { ko: "5/4 또는 6/8 변박 악보 첫 완주", en: "Complete a score in 5/4 or 6/8 time", ja: "5/4または6/8の変拍子譜面を初完走", es: "Completa una partitura en 5/4 o 6/8" },
    title: { ko: "변박 애호가", en: "Prog Explorer", ja: "変拍子好き", es: "Alma prog" },
  },
  {
    id: "funk_ghost_pocket", cat: "fun", icon: "🕺",
    name: { ko: "펑크는 고스트지", en: "Ghost Notes Are Funk", ja: "ファンクはゴースト命", es: "El funk son fantasmas" },
    desc: { ko: "Lv9~12(16분음표) + 고스트 노트 ON으로 완주", en: "Finish a Lv9–12 (16th-note) take with Ghost Notes ON", ja: "Lv9〜12（16分音符）＋ゴーストノートONで完走", es: "Completa Nv9–12 (semicorcheas) con notas fantasma" },
    title: { ko: "펑크 그루브", en: "Funk Pocket", ja: "ファンクグルーヴ", es: "Groove funk" },
  },
  // Hidden Missions (Concealed as ??? until unlocked)
  {
    id: "hidden_433", cat: "hidden", hidden: true, icon: "🕯️",
    name: { ko: "4분 33초", en: "4'33\"", ja: "4分33秒", es: "4'33\"" },
    desc: { ko: "단 한 번도 입력하지 않고 악보 끝까지 완주", en: "Finish a full score without a single input", ja: "一度も入力せず譜面の最後まで完走", es: "Termina toda una partitura sin tocar ni una nota" },
    title: { ko: "존 케이지의 후예", en: "Heir of John Cage", ja: "ジョン・ケージの末裔", es: "Heredero de John Cage" },
  },
  {
    id: "hidden_night_owl", cat: "hidden", hidden: true, icon: "🦉",
    name: { ko: "새벽 감성", en: "Late-Night Woodshed", ja: "深夜の個人練", es: "Sesión de madrugada" },
    desc: { ko: "새벽 2시~5시 사이에 한 판 완주", en: "Complete a take between 2 AM and 5 AM", ja: "深夜2時〜5時の間に1テイク完走", es: "Completa una toma entre las 2 y las 5 AM" },
    title: { ko: "올빼미 뮤지션", en: "Night Owl", ja: "夜更かしミュージシャン", es: "Búho nocturno" },
  },
  {
    id: "hidden_rest_destroyer", cat: "hidden", hidden: true, icon: "😈",
    name: { ko: "침묵은 못 참지", en: "Allergic to Silence", ja: "沈黙は許さない", es: "Alergia al silencio" },
    desc: { ko: "쉼표 4개 이상 악보에서 모든 쉼표를 침범", en: "Trigger an error on every rest (4+ rests)", ja: "休符4個以上の譜面ですべての休符を踏む", es: "Falla todos los silencios en una obra (4+ silencios)" },
    title: { ko: "쉼표 파괴자", en: "Rest Destroyer", ja: "休符クラッシャー", es: "Destructor de silencios" },
  },
  {
    id: "hidden_one_miss", cat: "hidden", hidden: true, icon: "😱",
    name: { ko: "아 딱 한 개!", en: "Just One Away!", ja: "あと1個だったのに！", es: "¡Por una sola nota!" },
    desc: { ko: "10노트 이상 악보에서 정확히 1개만 놓치고 완주", en: "Miss exactly 1 note on a 10+ note score", ja: "10ノート以上の譜面でちょうど1ミスで完走", es: "Falla exactamente 1 nota en una partitura de 10+" },
    title: { ko: "한 끗 차이", en: "One Note Short", ja: "紙一重", es: "A un pelo" },
  },
  {
    id: "hidden_speed_demon", cat: "hidden", hidden: true, icon: "🚀",
    name: { ko: "광속 챌린저", en: "Warp Speed", ja: "光速チャレンジャー", es: "Velocidad luz" },
    desc: { ko: "BPM 180 이상에서 악보 완주 (등급 무관)", en: "Finish a take at 180+ BPM (any rank)", ja: "BPM180以上で譜面を完走（ランク不問）", es: "Completa una toma a 180+ BPM (cualquier rango)" },
    title: { ko: "BPM 폭주족", en: "BPM Speed Demon", ja: "BPM暴走族", es: "Demonio del BPM" },
  },
  {
    id: "hidden_inner_clock", cat: "hidden", hidden: true, icon: "🔇",
    name: { ko: "내장 메트로놈", en: "Internal Clock", ja: "内蔵メトロノーム", es: "Reloj interno" },
    desc: { ko: "메트로놈 OFF + 커서 OFF로 A 등급 이상 달성", en: "Score A or higher with Metronome OFF & Cursor OFF", ja: "メトロノームOFF＋カーソルOFFでAランク以上", es: "Logra rango A+ con metrónomo y cursor apagados" },
    title: { ko: "인간 클럭", en: "Inner Metronome", ja: "人間クロック", es: "Pulso interior" },
  },
  {
    id: "hidden_composer", cat: "hidden", hidden: true, icon: "🎼",
    name: { ko: "자작곡 데뷔", en: "Bedroom Composer", ja: "自作譜面デビュー", es: "Debut de compositor" },
    desc: { ko: "커스텀 에디터로 만든 악보 연주 완주", en: "Complete a run on your own Custom Editor score", ja: "カスタムエディタで作った譜面を完走", es: "Completa tu propia partitura del Editor personalizado" },
    title: { ko: "방구석 작곡가", en: "Indie Composer", ja: "自室コンポーザー", es: "Compositor indie" },
  },
  {
    id: "setting_tweaker", cat: "hidden", hidden: true, icon: "🎛️",
    name: { ko: "예민보스", en: "Tone Tweaker", ja: "こだわり職人", es: "Ajuste milimétrico" },
    desc: { ko: "설정·오디오·보정 옵션을 15회 이상 꼼꼼히 조정", en: "Fine-tune settings, audio, or calibration 15+ times", ja: "設定・オーディオ・遅延補正を15回以上細かく調整", es: "Ajusta configuración, audio o calibración 15+ veces" },
    title: { ko: "예민보스", en: "Perfectionist", ja: "セッティング沼", es: "Perfeccionista" },
  },
  {
    id: "read_the_manual", cat: "hidden", hidden: true, icon: "📚",
    name: { ko: "설명서 정독러", en: "Read the Manual", ja: "説明書ガチ勢", es: "Leyó el manual" },
    desc: { ko: "모든 '?' 도움말(4종)과 가이드를 빠짐없이 열람", en: "Open every '?' help popover (4) and the Guide", ja: "すべての「?」ヘルプ(4種)とガイドを完全閲覧", es: "Abre las 4 ayudas '?' y la Guía completa" },
    title: { ko: "RTFM 마스터", en: "RTFM Master", ja: "マニュアル博士", es: "Maestro del manual" },
  },
  {
    id: "room_silent_wolf", cat: "hidden", hidden: true, icon: "🤐",
    name: { ko: "말없이 실력으로", en: "Actions Speak Louder", ja: "背中で語る", es: "Sin palabras" },
    desc: { ko: "2인 이상 방 대결에서 채팅 한 마디 없이 라운드 완주", en: "Finish a 2+ player room round without sending a single chat", ja: "2名以上の対戦ルームで一言もチャットせずラウンド完走", es: "Completa una ronda en sala (2+) sin escribir en el chat" },
    title: { ko: "과묵한 고수", en: "Silent Wolf", ja: "無口な職人", es: "Lobo silencioso" },
  },
  {
    id: "room_chatterbox", cat: "hidden", hidden: true, icon: "🗣️",
    name: { ko: "수다쟁이", en: "Chatterbox", ja: "おしゃべり番長", es: "Charlatán" },
    desc: { ko: "대결방에서 채팅·리액션 10회 이상 전송", en: "Send 10+ chat messages or reactions in a room", ja: "対戦ルームでチャット・リアクションを10回以上送信", es: "Envía 10+ mensajes o reacciones en una sala" },
    title: { ko: "분위기 메이커", en: "Life of the Party", ja: "ムードメーカー", es: "Alma de la fiesta" },
  },
  {
    id: "room_procrastinator", cat: "hidden", hidden: true, icon: "⏳",
    name: { ko: "방장님 시작 좀요", en: "Ready... Eventually", ja: "ホストさん早く！", es: "¿Empezamos o qué?" },
    desc: { ko: "방장 상태로 로비에서 3분 동안 시작 안 누르고 대기", en: "Stay in the lobby as room host for 3 minutes without starting", ja: "ホストのままロビーで3分間スタートせずに待機", es: "Espera 3 minutos en el lobby como anfitrión sin iniciar" },
    title: { ko: "잠수 방장", en: "AFK Host", ja: "放置ホスト", es: "Host distraído" },
  },
  {
    id: "room_soap_mouth", cat: "hidden", hidden: true, icon: "🧼",
    name: { ko: "비누로 입 닦기", en: "Watch Your Language!", ja: "お口を洗って出直し", es: "¡Esa boca!" },
    desc: { ko: "대결방 채팅에서 욕설 필터(****)에 적발됨", en: "Trigger the profanity filter (****) in room chat", ja: "対戦ルームのチャットでNGワードフィルター(****)に引っかかる", es: "Activa el filtro de lenguaje (****) en el chat de sala" },
    title: { ko: "검열 대상자", en: "Censored", ja: "自主規制対象", es: "Censurado" },
  },
  {
    id: "all_four_inputs", cat: "hidden", hidden: true, icon: "🎛️",
    name: { ko: "장비 풀세트", en: "Full Rig", ja: "機材フルセット", es: "Equipo completo" },
    desc: { ko: "KEY·PAD·AUDIO·MIDI 4가지 입력 방식을 모두 완주", en: "Complete at least 1 take on all 4 inputs (KEY, PAD, AUDIO, MIDI)", ja: "KEY・PAD・AUDIO・MIDIの4入力すべてで完走", es: "Completa tomas con las 4 entradas (KEY, PAD, AUDIO, MIDI)" },
    title: { ko: "장비 부자", en: "Gear Collector", ja: "機材マスター", es: "Coleccionista pro" },
  },
  {
    id: "hidden_chart_shopper", cat: "hidden", hidden: true, icon: "🔄",
    name: { ko: "쉬운 거 찾는 중", en: "Looking for an Easy One", ja: "簡単な譜面探し中", es: "Buscando una fácil" },
    desc: { ko: "연주 없이 '새 악보'를 연속 10번 넘김", en: "Hit 'New Score' 10 times in a row without playing", ja: "演奏せず「新しい譜面」を10回連続でスキップ", es: "Pulsa 'Nueva partitura' 10 veces seguidas sin tocar" },
    title: { ko: "악보 쇼퍼", en: "Chart Shopper", ja: "譜面ショッパー", es: "Selector exigente" },
  },
  {
    id: "hidden_peek_demo", cat: "hidden", hidden: true, icon: "🎧",
    name: { ko: "귀로 먼저 외움", en: "Learned by Ear", ja: "耳コピ先行派", es: "De oído primero" },
    desc: { ko: "같은 악보에서 '♪ 듣기'를 3회 이상 재생 후 완주", en: "Play the Demo 3+ times on the same score before finishing", ja: "同じ譜面でデモ再生を3回以上聴いてから完走", es: "Escucha la demo 3+ veces en la misma obra antes de acabar" },
    title: { ko: "카피 장인", en: "Ear Copier", ja: "耳コピ職人", es: "Oído absoluto" },
  },
  {
    id: "hidden_slow_40", cat: "hidden", hidden: true, icon: "🐌",
    name: { ko: "슬로우 모션", en: "Slow Motion", ja: "スローモーション", es: "Cámara lenta" },
    desc: { ko: "최저 템포 BPM 40으로 악보 완주", en: "Finish a take at the slowest tempo (40 BPM)", ja: "最低テンポ BPM40で譜面を完走", es: "Completa una toma al tempo mínimo (40 BPM)" },
    title: { ko: "거북이 그루브", en: "Glacial Groove", ja: "スローグルーヴ", es: "Groove glacial" },
  },
  {
    id: "hidden_blind_a", cat: "hidden", hidden: true, icon: "🙈",
    name: { ko: "눈 감고 치기", en: "Playing Blindfolded", ja: "目隠しプレイ", es: "A ciegas" },
    desc: { ko: "블라인드 채점 ON + 커서 OFF로 A 등급 이상 달성", en: "Score A or higher with Blind Grading ON & Cursor OFF", ja: "ブラインド採点ON＋カーソルOFFでAランク以上", es: "Logra rango A+ con evaluación ciega ON y cursor OFF" },
    title: { ko: "절대 감각", en: "Pure Instinct", ja: "絶対感覚", es: "Puro instinto" },
  },
  {
    id: "hidden_night_theme", cat: "hidden", hidden: true, icon: "🌙",
    name: { ko: "어둠의 연주자", en: "Dark Mode Devotee", ja: "闇の演奏者", es: "Amante del modo oscuro" },
    desc: { ko: "스튜디오 나이트 모드(다크 테마)에서 첫 완주", en: "Complete a take in Studio Night Mode", ja: "スタジオナイトモード（ダークテーマ）で初完走", es: "Completa una toma en Modo Noche de estudio" },
    title: { ko: "다크모드 신봉자", en: "Shadow Musician", ja: "ダークモード信者", es: "Músico nocturno" },
  },
  {
    id: "hidden_whiplash", cat: "hidden", hidden: true, icon: "🎬",
    name: { ko: "빠른 거야 느린 거야?", en: "Not Quite My Tempo", ja: "走ってる？モタってる？", es: "¿Aceleras o atrasas?" },
    desc: { ko: "한 판 안에서 빨라짐과 밀림을 동시에 시전 (평균 ±15ms, SD 50ms↑)", en: "Rush AND drag in the same take (|mean| ≤ 15ms, SD ≥ 50ms)", ja: "1テイク内で走りとモタりを同時発動（平均±15ms・SD 50ms以上）", es: "Acelera y atrasa en la misma toma (|media| ≤ 15ms, SD ≥ 50ms)" },
    title: { ko: "의자 날아옴", en: "Chair Dodger", ja: "椅子回避プロ", es: "Esquiva sillas" },
  },
  {
    id: "hidden_its_jazz", cat: "hidden", hidden: true, icon: "🎷",
    name: { ko: "틀린 게 아니라 재즈임", en: "It's Not Wrong, It's Jazz", ja: "間違いじゃない、ジャズだ", es: "No es error, es Jazz" },
    desc: { ko: "음정 초견에서 음정 오답 5회 이상 내고 완주 (그건 텐션!)", en: "Finish Pitch Sight-Reading with 5+ wrong notes (bold jazz tension!)", ja: "音程初見で5回以上外して完走（それはテンション！）", es: "Termina Lectura de Notas con 5+ fallos (¡pura tensión jazz!)" },
    title: { ko: "텐션 장인", en: "Jazz Tension", ja: "テンション職人", es: "Tensión Jazz" },
  },
  {
    id: "hidden_up_to_eleven", cat: "hidden", hidden: true, icon: "🔊",
    name: { ko: "볼륨 11까지 올려!", en: "Turn It Up to 11!", ja: "ボリューム11まで上げろ！", es: "¡Súbelo al 11!" },
    desc: { ko: "메트로놈 볼륨 최대(200%)로 귀 찢어지게 완주", en: "Finish a take with metronome volume cranked to 200% MAX", ja: "メトロノーム音量MAX(200%)で爆音完走", es: "Termina una toma con el metrónomo al 200% MÁXIMO" },
    title: { ko: "앰프 11", en: "Goes to Eleven", ja: "アンプ11", es: "Volumen al 11" },
  },
  {
    id: "hidden_flat_hell", cat: "hidden", hidden: true, icon: "🎺",
    name: { ko: "조표가 까맣다", en: "Too Many Accidentals", ja: "調号が真っ黒", es: "Demasiadas alteraciones" },
    desc: { ko: "조표 5개 이상(5♭~7♭ 또는 5♯~7♯) 음정 악보 완주", en: "Finish a pitch score in a 5+ sharp/flat key signature", ja: "調号5個以上（5♭〜7♭または5♯〜7♯）の音程譜面を完走", es: "Completa una obra con 5+ sostenidos o bemoles en armadura" },
    title: { ko: "리얼북 생존자", en: "Real Book Survivor", ja: "リアルブック生還者", es: "Superviviente Real Book" },
  },
  {
    id: "hidden_clap_13", cat: "hidden", hidden: true, icon: "👏",
    name: { ko: "1·3박 박수 관객", en: "Clapping on 1 & 3", ja: "1・3拍目で手拍子", es: "Aplauso en 1 y 3" },
    desc: { ko: "4/4 악보에서 1·3박은 80%↑ 적중하고 2·4박(백비트)은 40% 이하로 망침", en: "Hit ≥80% on beats 1 & 3 but ≤40% on backbeats 2 & 4 in 4/4", ja: "4/4譜面で1・3拍目は80%以上的中しつつ2・4拍目を40%以下で外す", es: "Acierta ≥80% en tiempos 1 y 3 pero ≤40% en los contratiempos 2 y 4" },
    title: { ko: "1·3박 박수러", en: "Claps on 1 & 3", ja: "1・3拍手拍子勢", es: "Aplaude en 1 y 3" },
  },
  {
    id: "hidden_no_swing", cat: "hidden", hidden: true, icon: "🎷",
    name: { ko: "스윙이 없잖아!", en: "Ain't Got That Swing", ja: "スウィングしてない！", es: "¡Falta ese Swing!" },
    desc: { ko: "일반 박은 치면서 3연음(4노트 이상)만 절반 이하로 틀림", en: "Hit regular beats fine while missing half+ of triplet notes (4+ triplets)", ja: "通常の拍は叩きつつ3連符（4ノート以上）だけ半分以下で外す", es: "Toca bien los pulsos normales pero falla la mitad+ de los tresillos (4+)" },
    title: { ko: "스윙 실종", en: "No Swing", ja: "スウィング行方不明", es: "Sin swing" },
  },
];

const ACH_MAP = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));
const REQUIRED_HELP_KEYS = ["audio", "ranked", "shortcuts", "grading", "guide"];
const REQUIRED_HELP_SET = new Set(REQUIRED_HELP_KEYS);
const SETTING_TWEAK_TARGET = 15;
const HEAVY_KEYSIG_KEYS = new Set(["Db", "Gb", "Cb", "B", "Fs", "Cs", "Bbm", "Ebm", "Abm", "Gsm", "Dsm", "Asm"]);
const FOUR_INPUT_IDS = ["first_key_take", "first_pad_take", "first_audio_take", "first_midi_take"];
const BEAT_KEYS = ["b1", "b2", "b3", "b4", "b5"];
const SUB_KEYS = ["beat", "e", "and", "a", "tri"];
const VALID_WEAK_BEAT_SET = new Set([...BEAT_KEYS, ...SUB_KEYS.map((k) => `sub:${k}`)]);
const DIAG_STORAGE_KEY = "rhythm_diag_v1";

const NEGATIVE_FUN_IDS = new Set([
  "first_d_rank", "chronic_rusher", "chronic_dragger",
  "extra_hit_storm", "sudden_death_quick", "room_loss",
]);

const NEXT_BASE_PRIORITY = {
  first_take: 100,
  first_key_take: 95,
  notes_100: 92,
  daily_first_clear: 89,
  weak_drill_clear: 86,
  comeback_kid: 84,
  streak_3: 82,
  clean_rest: 80,
  weak_beat_overcome: 78,
  bias_halved: 76,
  s_plus: 74,
  odd_meter_clear: 72,
  pitch_first_clear: 70,
  ghost_first_win: 66,
  endless_20: 64,
  room_play: 62,
  funk_ghost_pocket: 60,
  notes_1000: 58,
  streak_7: 56,
  ranked_first_win: 54,
  syncopation_16: 52,
  first_pad_take: 48,
  first_audio_take: 47,
  first_midi_take: 46,
  ghost_real_win: 44,
  room_win: 42,
  tier_cobalt: 40,
  ranked_streak_3: 38,
  notes_5000: 36,
  streak_14: 34,
  human_metro: 32,
  endless_50: 30,
  tier_silver: 28,
  ranked_dual_league: 26,
  ranked_streak_5: 24,
  tier_gold: 22,
  tier_platinum: 20,
  streak_30: 18,
  notes_20000: 16,
  tier_osmium: 14,
  tier_master: 12,
};

let achAllExpanded = false;
let achActiveCat = "all";

let achCbs = {
  playUnlockChime: () => {},
  onProgressChanged: () => {},
  onUiChange: () => {},
};

export const achState = {
  unlocked: {}, // id -> "YYYY-MM-DD"
  equippedTitleId: "",
  totalHits: 0,
  totalTakes: 0,
  streak: 0,
  lastPlayDate: "",
  settingTweaks: 0,
  openedHelps: [],
  weakBeatsSeen: [],
  baselineBiasMs: 0,
};

function getVisibleAchievements() {
  return ACHIEVEMENTS.filter((a) => !a.requires || Boolean(achState.unlocked[a.requires]) || Boolean(achState.unlocked[a.id]));
}

function loc(obj) {
  if (!obj) return "";
  const lang = getCurLang();
  return obj[lang] || obj.en || obj.ko || "";
}

function loadAchState() {
  try {
    const raw = localStorage.getItem(ACH_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      achState.unlocked = (parsed.unlocked && typeof parsed.unlocked === "object") ? parsed.unlocked : {};
      achState.equippedTitleId = typeof parsed.equippedTitleId === "string" ? parsed.equippedTitleId : "";
      achState.totalHits = Number(parsed.totalHits) || 0;
      achState.totalTakes = Number(parsed.totalTakes) || 0;
      achState.streak = Number(parsed.streak) || 0;
      achState.lastPlayDate = typeof parsed.lastPlayDate === "string" ? parsed.lastPlayDate : "";
      achState.settingTweaks = Math.max(0, Number(parsed.settingTweaks) || 0);
      achState.openedHelps = Array.isArray(parsed.openedHelps)
        ? [...new Set(parsed.openedHelps.filter((k) => REQUIRED_HELP_SET.has(k)))]
        : [];
      achState.weakBeatsSeen = Array.isArray(parsed.weakBeatsSeen)
        ? [...new Set(parsed.weakBeatsSeen.filter((k) => VALID_WEAK_BEAT_SET.has(k)))]
        : [];
      achState.baselineBiasMs = Math.max(0, Math.min(500, Number(parsed.baselineBiasMs) || 0));
    }
  } catch (_) {}
}

export function reloadAchievementsFromStorage() {
  achState.unlocked = {};
  achState.equippedTitleId = "";
  achState.totalHits = 0;
  achState.totalTakes = 0;
  achState.streak = 0;
  achState.lastPlayDate = "";
  achState.settingTweaks = 0;
  achState.openedHelps = [];
  achState.weakBeatsSeen = [];
  achState.baselineBiasMs = 0;
  loadAchState();
  renderAchievementsUi();
}

function saveAchState(notifyCloud = true) {
  try {
    localStorage.setItem(ACH_STORAGE_KEY, JSON.stringify({
      unlocked: achState.unlocked,
      equippedTitleId: achState.equippedTitleId,
      totalHits: achState.totalHits,
      totalTakes: achState.totalTakes,
      streak: achState.streak,
      lastPlayDate: achState.lastPlayDate,
      settingTweaks: achState.settingTweaks,
      openedHelps: achState.openedHelps,
      weakBeatsSeen: achState.weakBeatsSeen,
      baselineBiasMs: achState.baselineBiasMs,
    }));
  } catch (_) {}
  if (notifyCloud) achCbs.onProgressChanged();
}

function diffDays(prevStr, curStr) {
  if (!prevStr || !curStr) return 999;
  const a = new Date(prevStr + "T00:00:00");
  const b = new Date(curStr + "T00:00:00");
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 999;
  return Math.round((b - a) / 86400000);
}

function bumpStreak() {
  const today = getTodayDateStr();
  if (achState.lastPlayDate === today) return;
  const gap = diffDays(achState.lastPlayDate, today);
  achState.streak = (gap === 1) ? (achState.streak + 1) : 1;
  achState.lastPlayDate = today;
}

function showUnlockToast(ach) {
  const stack = document.getElementById("achToastStack");
  if (!stack || !ach) return;
  const el = document.createElement("div");
  el.className = `ach-toast${ach.hidden ? " hidden-unlock" : ""}`;
  const kicker = ach.hidden ? t("achToastHiddenKicker") : t("achToastKicker");
  el.innerHTML = `<div class="ach-toast-icon">${ach.icon}</div>
    <div class="ach-toast-body">
      <div class="ach-toast-kicker">${kicker}</div>
      <div class="ach-toast-title">${loc(ach.name)}</div>
      <div class="ach-toast-desc">${loc(ach.desc)}</div>
    </div>`;
  stack.appendChild(el);
  window.setTimeout(() => el.classList.add("fade-out"), 3800);
  window.setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 4300);
}

function unlockIds(ids) {
  const today = getTodayDateStr();
  const newly = [];
  for (const id of ids) {
    if (!ACH_MAP.has(id) || achState.unlocked[id]) continue;
    achState.unlocked[id] = today;
    const ach = ACH_MAP.get(id);
    newly.push(ach);
    if (!achState.equippedTitleId) {
      achState.equippedTitleId = id;
    }
  }
  if (newly.length) {
    saveAchState();
    achCbs.playUnlockChime();
    newly.forEach((ach, idx) => {
      window.setTimeout(() => showUnlockToast(ach), idx * 450);
    });
    renderAchievementsUi();
  }
}

function isLateNightHour(nowHour) {
  const hr = Number.isInteger(nowHour) ? nowHour : new Date().getHours();
  return hr >= 2 && hr < 5;
}

function collectCumulativeMilestones(toUnlock, inputMode, hits, timeSig = "", isNightTheme = false, usedSources = []) {
  if (achState.totalHits >= 100) toUnlock.push("notes_100");
  if (achState.totalHits >= 1000) toUnlock.push("notes_1000");
  if (achState.totalHits >= 5000) toUnlock.push("notes_5000");
  if (achState.totalHits >= 20000) toUnlock.push("notes_20000");
  if (achState.streak >= 3) toUnlock.push("streak_3");
  if (achState.streak >= 7) toUnlock.push("streak_7");
  if (achState.streak >= 14) toUnlock.push("streak_14");
  if (achState.streak >= 30) toUnlock.push("streak_30");
  if (hits >= 1) {
    const srcSet = new Set(Array.isArray(usedSources) ? usedSources : []);
    if (inputMode === "KEY" && (srcSet.has("KEY") || !srcSet.has("PAD"))) toUnlock.push("first_key_take");
    if (inputMode === "PAD" || srcSet.has("PAD")) toUnlock.push("first_pad_take");
    if (inputMode === "AUDIO") toUnlock.push("first_audio_take");
    if (inputMode === "MIDI") toUnlock.push("first_midi_take");
    if (["5/4", "6/4", "7/4", "6/8", "9/8", "12/8"].includes(timeSig)) toUnlock.push("odd_meter_clear");
    if (isNightTheme) toUnlock.push("hidden_night_theme");
    const hasAllFour = FOUR_INPUT_IDS.every((id) => Boolean(achState.unlocked[id]) || toUnlock.includes(id));
    if (hasAllFour) toUnlock.push("all_four_inputs");
  }
}

function classifyTargetSub(tgt) {
  if (!tgt) return "beat";
  if (tgt.tuplet) return "tri";
  const s = ((Number(tgt.slotInBeat) || 0) % 12 + 12) % 12;
  if (s === 0) return "beat";
  if (s === 6) return "and";
  if (s === 3) return "e";
  if (s === 9) return "a";
  if (s === 4 || s === 8) return "tri";
  return "beat";
}

function addWeakBeatsSeen(keys) {
  if (!Array.isArray(keys) || !keys.length) return false;
  let changed = false;
  for (const k of keys) {
    if (VALID_WEAK_BEAT_SET.has(k) && !achState.weakBeatsSeen.includes(k)) {
      achState.weakBeatsSeen.push(k);
      changed = true;
    }
  }
  return changed;
}

export function evaluateStandardRunAchievements({
  hits, total, acc, mean = 0, sd, bpm, level, rank, restCount, totalRests = 0, restErrs,
  extraHits = 0, soundOn = true, showCursor = false, blindGrade = false, customMode = false,
  isComeback = false, isFocusDrill = false, focusDrill = null, preDiagSnap = null, postDiagSnap = null,
  isDaily = false, timeSig = "", ghostOn = false, clickVol = 1,
  demoPlays = 0, pitchMode = false, pitchKey = "", pitchWrong = 0, isNightTheme = false,
  targets = null, inputMode = "", usedSources = [], nowHour = null,
}) {
  achState.totalTakes += 1;
  achState.totalHits += Math.max(0, Number(hits) || 0);
  bumpStreak();

  // Seed pre-run weak beats & timing-bias baseline before evaluating growth milestones
  const preWeakKeys = new Set(achState.weakBeatsSeen);
  if (preDiagSnap && Array.isArray(preDiagSnap.weakBeatKeys)) {
    for (const k of preDiagSnap.weakBeatKeys) {
      if (VALID_WEAK_BEAT_SET.has(k)) preWeakKeys.add(k);
    }
  }
  if (isFocusDrill && focusDrill) {
    if (Number.isInteger(focusDrill.beat) && BEAT_KEYS[focusDrill.beat]) {
      preWeakKeys.add(BEAT_KEYS[focusDrill.beat]);
    }
    if (focusDrill.target && SUB_KEYS.includes(focusDrill.target)) {
      preWeakKeys.add(`sub:${focusDrill.target}`);
    }
  }
  addWeakBeatsSeen([...preWeakKeys]);

  const effectiveBaselineBias = Math.max(
    Number(achState.baselineBiasMs) || 0,
    (preDiagSnap && Number(preDiagSnap.maxPriorBiasMs)) || 0,
  );

  const toUnlock = ["first_take"];
  collectCumulativeMilestones(toUnlock, inputMode, hits, timeSig, isNightTheme, usedSources);
  if (isDaily && hits >= 1) toUnlock.push("daily_first_clear");
  if (pitchMode && hits >= 1) {
    toUnlock.push("pitch_first_clear");
    if (HEAVY_KEYSIG_KEYS.has(pitchKey)) toUnlock.push("hidden_flat_hell");
    if ((pitchWrong || 0) >= 5) toUnlock.push("hidden_its_jazz");
  }
  if (restCount > 0 && restErrs === 0 && acc >= 95) toUnlock.push("clean_rest");
  if (rank === "S+") toUnlock.push("s_plus");
  if (bpm >= 120 && total >= 6 && hits === total && sd <= 10) toUnlock.push("human_metro");
  if (level >= 9 && total >= 8 && hits === total && restErrs === 0) toUnlock.push("syncopation_16");

  // Growth & Improvement achievements
  if (isFocusDrill && hits >= 1) toUnlock.push("weak_drill_clear");
  if (isComeback) toUnlock.push("comeback_kid");

  // 1) Overcome a previously weak beat/subdivision (<85%) to >=90% accuracy (either in this take or cumulative)
  if (!achState.unlocked.weak_beat_overcome && preWeakKeys.size > 0) {
    let overcame = false;
    if (Array.isArray(targets) && targets.length) {
      for (const wk of preWeakKeys) {
        let matched = null;
        if (wk.startsWith("sub:")) {
          const subK = wk.slice(4);
          matched = targets.filter((tg) => tg && (tg.hit || tg.missed) && classifyTargetSub(tg) === subK);
        } else {
          const bIdx = BEAT_KEYS.indexOf(wk);
          if (bIdx >= 0) {
            matched = targets.filter((tg) => tg && (tg.hit || tg.missed) && Math.floor(Number(tg.beat) || 0) === bIdx);
          }
        }
        if (matched && matched.length >= 3) {
          const runAcc = (matched.filter((tg) => tg.hit).length / matched.length) * 100;
          if (runAcc >= 90) {
            overcame = true;
            break;
          }
        }
      }
    }
    if (!overcame && postDiagSnap && postDiagSnap.beatAccMap) {
      for (const wk of preWeakKeys) {
        const cur = postDiagSnap.beatAccMap[wk];
        if (cur && cur.total >= 4 && cur.acc >= 90) {
          overcame = true;
          break;
        }
      }
    }
    if (overcame) toUnlock.push("weak_beat_overcome");
  }

  // 2) Cut average timing bias (|mean|) to half or less of a prior >=16ms run
  const curAbsMean = Number.isFinite(mean) ? Math.abs(mean) : NaN;
  if (hits >= 4 && acc >= 70 && effectiveBaselineBias >= 16 && Number.isFinite(curAbsMean) && curAbsMean <= effectiveBaselineBias / 2) {
    toUnlock.push("bias_halved");
  }

  // Record post-run weak beats & timing bias baseline for future runs & Next-3 goal hints
  if (postDiagSnap && Array.isArray(postDiagSnap.weakBeatKeys)) {
    addWeakBeatsSeen(postDiagSnap.weakBeatKeys);
  }
  let nextBias = effectiveBaselineBias;
  if (hits >= 4 && Number.isFinite(curAbsMean) && curAbsMean >= 16) {
    nextBias = Math.max(nextBias, Number(curAbsMean.toFixed(1)));
  }
  if (nextBias > (Number(achState.baselineBiasMs) || 0)) {
    achState.baselineBiasMs = Number(nextBias.toFixed(1));
  }
  saveAchState();

  // Fun / Casual achievements
  if (rank === "D" && hits >= 1) toUnlock.push("first_d_rank");
  if (hits >= 4 && Number.isFinite(mean) && mean <= -30) toUnlock.push("chronic_rusher");
  if (hits >= 4 && Number.isFinite(mean) && mean >= 30) toUnlock.push("chronic_dragger");
  if ((extraHits || 0) >= 10) toUnlock.push("extra_hit_storm");
  if (level >= 9 && ghostOn && hits >= 4) toUnlock.push("funk_ghost_pocket");

  // Hidden missions
  if (total >= 4 && hits === 0 && (extraHits || 0) === 0) toUnlock.push("hidden_433");
  if (hits >= 1 && isLateNightHour(nowHour)) toUnlock.push("hidden_night_owl");
  if ((totalRests || 0) >= 4 && (restErrs || 0) >= totalRests) toUnlock.push("hidden_rest_destroyer");
  if (total >= 10 && hits === total - 1) toUnlock.push("hidden_one_miss");
  if (bpm >= 180 && hits >= 1) toUnlock.push("hidden_speed_demon");
  if (bpm <= 40 && hits >= 1) toUnlock.push("hidden_slow_40");
  if (!soundOn && !showCursor && total >= 8 && (rank === "A" || rank === "S" || rank === "S+")) {
    toUnlock.push("hidden_inner_clock");
  }
  if (blindGrade && !showCursor && total >= 8 && (rank === "A" || rank === "S" || rank === "S+")) {
    toUnlock.push("hidden_blind_a");
  }
  if (customMode && hits >= 1) toUnlock.push("hidden_composer");
  if ((demoPlays || 0) >= 3 && hits >= 1) toUnlock.push("hidden_peek_demo");
  if (hits >= 6 && Number.isFinite(sd) && sd >= 50 && Number.isFinite(mean) && Math.abs(mean) <= 15) {
    toUnlock.push("hidden_whiplash");
  }
  if (soundOn && (clickVol || 0) >= 1.99 && hits >= 1) toUnlock.push("hidden_up_to_eleven");
  if (Array.isArray(targets) && targets.length) {
    if (timeSig === "4/4") {
      const b13 = targets.filter((tg) => tg && (tg.beat === 0 || tg.beat === 2));
      const b24 = targets.filter((tg) => tg && (tg.beat === 1 || tg.beat === 3));
      if (b13.length >= 4 && b24.length >= 4) {
        const b13Acc = b13.filter((tg) => tg.hit).length / b13.length;
        const b24Acc = b24.filter((tg) => tg.hit).length / b24.length;
        if (b13Acc >= 0.8 && b24Acc <= 0.4) toUnlock.push("hidden_clap_13");
      }
    }
    const triTgts = targets.filter((tg) => {
      if (!tg) return false;
      if (tg.tuplet) return true;
      const s = ((Number(tg.slotInBeat) || 0) % 12 + 12) % 12;
      return s === 4 || s === 8;
    });
    if (triTgts.length >= 4) {
      const triHits = triTgts.filter((tg) => tg.hit).length;
      if ((triHits / triTgts.length) <= 0.5 && (hits - triHits) >= 2) {
        toUnlock.push("hidden_no_swing");
      }
    }
  }

  unlockIds(toUnlock);
  renderAchievementsUi();
}

export function evaluatePitchFreeAchievements({
  hits = 0, total = 0, wrongCount = 0, pitchKey = "", inputMode = "", usedSources = [], timeSig = "",
  isNightTheme = false, customMode = false, demoPlays = 0, nowHour = null,
}) {
  achState.totalTakes += 1;
  achState.totalHits += Math.max(0, Number(total) || Number(hits) || 0);
  bumpStreak();
  saveAchState();

  const effectiveHits = Math.max(Number(hits) || 0, Number(total) || 0);
  const toUnlock = ["first_take"];
  collectCumulativeMilestones(toUnlock, inputMode, effectiveHits, timeSig, isNightTheme, usedSources);
  if (effectiveHits >= 1) {
    toUnlock.push("pitch_first_clear");
    if (HEAVY_KEYSIG_KEYS.has(pitchKey)) toUnlock.push("hidden_flat_hell");
    if ((wrongCount || 0) >= 5) toUnlock.push("hidden_its_jazz");
    if (customMode) toUnlock.push("hidden_composer");
    if ((demoPlays || 0) >= 3) toUnlock.push("hidden_peek_demo");
    if (isLateNightHour(nowHour)) toUnlock.push("hidden_night_owl");
  }
  unlockIds(toUnlock);
  renderAchievementsUi();
}

export function evaluateEndlessAchievements({
  survivedBars, hits, extraHits = 0, isSd = false, mean = 0, sd = 0,
  inputMode = "", usedSources = [], timeSig = "", isNightTheme = false, nowHour = null,
}) {
  achState.totalTakes += 1;
  achState.totalHits += Math.max(0, Number(hits) || 0);
  bumpStreak();
  saveAchState();

  const toUnlock = ["first_take"];
  collectCumulativeMilestones(toUnlock, inputMode, hits, timeSig, isNightTheme, usedSources);
  if (survivedBars >= 20) toUnlock.push("endless_20");
  if (survivedBars >= 50) toUnlock.push("endless_50");
  if (isSd && survivedBars <= 2) toUnlock.push("sudden_death_quick");
  if ((extraHits || 0) >= 10) toUnlock.push("extra_hit_storm");
  if (hits >= 4 && Number.isFinite(mean) && mean <= -30) toUnlock.push("chronic_rusher");
  if (hits >= 4 && Number.isFinite(mean) && mean >= 30) toUnlock.push("chronic_dragger");
  if (hits >= 6 && Number.isFinite(sd) && sd >= 50 && Number.isFinite(mean) && Math.abs(mean) <= 15) {
    toUnlock.push("hidden_whiplash");
  }
  if (hits >= 1 && isLateNightHour(nowHour)) toUnlock.push("hidden_night_owl");

  unlockIds(toUnlock);
  renderAchievementsUi();
}

export function evaluateMiscAchievement(eventType) {
  if (eventType === "chart_shopper") unlockIds(["hidden_chart_shopper"]);
}

export function evaluateSuddenDeathOutAchievements({ survivedBars = 0, hits = 0, extraHits = 0, nowHour = null }) {
  const toUnlock = [];
  if (survivedBars <= 2) toUnlock.push("sudden_death_quick");
  if ((extraHits || 0) >= 10) toUnlock.push("extra_hit_storm");
  if (hits >= 1 && isLateNightHour(nowHour)) toUnlock.push("hidden_night_owl");
  if (toUnlock.length) {
    unlockIds(toUnlock);
    renderAchievementsUi();
  }
}

export function recordSettingTweak() {
  if (achState.unlocked.setting_tweaker) return;
  achState.settingTweaks = Math.min(9999, (Number(achState.settingTweaks) || 0) + 1);
  if (achState.settingTweaks >= SETTING_TWEAK_TARGET) {
    unlockIds(["setting_tweaker"]);
  } else {
    saveAchState(false);
  }
}

export function recordHelpExplored(key) {
  if (achState.unlocked.read_the_manual) return;
  const norm = REQUIRED_HELP_SET.has(key) ? key : "";
  if (!norm) return;
  if (!achState.openedHelps.includes(norm)) {
    achState.openedHelps.push(norm);
    if (REQUIRED_HELP_KEYS.every((k) => achState.openedHelps.includes(k))) {
      unlockIds(["read_the_manual"]);
    } else {
      saveAchState(false);
    }
  }
}

export function evaluateRoomFinishAchievements({ playerCount = 0, won = false, myChatCount = null }) {
  if ((playerCount || 0) < 2) return;
  const toUnlock = ["room_play"];
  if (won) toUnlock.push("room_win");
  else toUnlock.push("room_loss");
  if (myChatCount === 0) toUnlock.push("room_silent_wolf");
  unlockIds(toUnlock);
}

const ROOM_EVENT_ACH_MAP = {
  chatterbox: "room_chatterbox",
  host_idle: "room_procrastinator",
  soap_mouth: "room_soap_mouth",
};

export function evaluateRoomEventAchievement(eventType) {
  const id = ROOM_EVENT_ACH_MAP[eventType];
  if (id) unlockIds([id]);
}

export function evaluateRoomWinAchievement(playerCount) {
  evaluateRoomFinishAchievements({ playerCount, won: true });
}

export function evaluateRankedGhostAchievements({
  outcome = "",
  ghostSource = "",
  rp = 0,
  wasOfficialRanked = false,
  bestStreak = 0,
  tapWins = 0,
  instWins = 0,
  totalOfficialWins = 0,
}) {
  const toUnlock = [];
  if (outcome === "WIN") {
    toUnlock.push("ghost_first_win");
    if (ghostSource === "REAL" || ghostSource === "FRIEND") {
      toUnlock.push("ghost_real_win");
    }
    if (wasOfficialRanked) {
      toUnlock.push("ranked_first_win");
    }
  }
  if ((totalOfficialWins || 0) >= 1 || (tapWins || 0) >= 1 || (instWins || 0) >= 1) {
    toUnlock.push("ranked_first_win");
  }
  if ((bestStreak || 0) >= 3) toUnlock.push("ranked_streak_3");
  if ((bestStreak || 0) >= 5) toUnlock.push("ranked_streak_5");
  if ((tapWins || 0) >= 1 && (instWins || 0) >= 1) toUnlock.push("ranked_dual_league");
  if ((rp || 0) >= 600) toUnlock.push("tier_cobalt");
  if ((rp || 0) >= 1000) toUnlock.push("tier_silver");
  if ((rp || 0) >= 1400) toUnlock.push("tier_gold");
  if ((rp || 0) >= 1600) toUnlock.push("tier_platinum");
  if ((rp || 0) >= 2000) toUnlock.push("tier_osmium");
  if ((rp || 0) >= 2200) toUnlock.push("tier_master");
  if (toUnlock.length) unlockIds(toUnlock);
}

export function formatLocalizedTitle(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  // Direct achievement ID match (preferred universal global format)
  if (ACH_MAP.has(s)) {
    const a = ACH_MAP.get(s);
    return `${a.icon} ${loc(a.title)}`;
  }
  // Backwards-compatible fallback for any legacy localized title strings stored locally
  for (const a of ACHIEVEMENTS) {
    for (const lang of ["ko", "en", "ja", "es"]) {
      if (s === a.title[lang] || s === `${a.icon} ${a.title[lang]}`) {
        return `${a.icon} ${loc(a.title)}`;
      }
    }
  }
  return s;
}

export function getEquippedTitleAndBadges() {
  const visibleList = getVisibleAchievements();
  const unlockedList = ACHIEVEMENTS.filter((a) => Boolean(achState.unlocked[a.id]));
  const eq = achState.equippedTitleId && achState.unlocked[achState.equippedTitleId]
    ? ACH_MAP.get(achState.equippedTitleId)
    : (unlockedList[unlockedList.length - 1] || null);
  return {
    titleId: eq ? eq.id : "",
    title: eq ? `${eq.icon} ${loc(eq.title)}` : "",
    badges: unlockedList.slice(-6).map((a) => a.icon),
    unlockedCount: unlockedList.length,
    totalCount: visibleList.length,
  };
}

function readDiagPreview() {
  const out = { totalNotes: 0, accMap: {}, weakKeys: [], maxTrendBias: 0 };
  try {
    const raw = localStorage.getItem(DIAG_STORAGE_KEY);
    if (!raw) return out;
    const st = JSON.parse(raw);
    if (!st || typeof st !== "object") return out;
    out.totalNotes = Number(st.totalNotes) || 0;
    const scanBuckets = (src, keys, prefix = "") => {
      if (!src || typeof src !== "object") return;
      for (const k of keys) {
        const b = src[k];
        if (!b) continue;
        const tot = (Number(b.hits) || 0) + (Number(b.misses) || 0);
        if (tot >= 4) {
          const acc = ((Number(b.hits) || 0) / tot) * 100;
          const fullKey = prefix ? `${prefix}${k}` : k;
          out.accMap[fullKey] = { total: tot, acc };
          if (acc < 85) out.weakKeys.push(fullKey);
        }
      }
    };
    scanBuckets(st.beats, BEAT_KEYS, "");
    scanBuckets(st.subs, SUB_KEYS, "sub:");
    if (Array.isArray(st.trend)) {
      for (const pt of st.trend) {
        if (pt && Number.isFinite(Number(pt.mean))) {
          const a = Math.abs(Number(pt.mean));
          if (a >= 16 && a > out.maxTrendBias) out.maxTrendBias = a;
        }
      }
    }
  } catch (_) {}
  return out;
}

function formatWeakKeyLabel(key) {
  if (!key) return "";
  if (key.startsWith("sub:")) {
    const subLabels = t("diagSubLabels") || {};
    const sk = key.slice(4);
    return subLabels[sk] || sk;
  }
  const beatLabels = t("diagBeatLabels") || {};
  return beatLabels[key] || key;
}

function getNextAchievementProgress(ach, diag) {
  const id = ach.id;
  if (id === "notes_100" || id === "notes_1000" || id === "notes_5000" || id === "notes_20000") {
    const target = Number(id.split("_")[1]) || 100;
    const cur = Math.min(target, achState.totalHits);
    const ratio = Math.max(0, Math.min(0.99, cur / target));
    return {
      ratio,
      label: t("achNextProgNotes", cur, target) || `${cur.toLocaleString()} / ${target.toLocaleString()}`,
      boost: cur > 0 ? ratio * 45 : 0,
    };
  }
  if (id === "streak_3" || id === "streak_7" || id === "streak_14" || id === "streak_30") {
    const target = Number(id.split("_")[1]) || 3;
    const cur = Math.min(target, achState.streak);
    const ratio = Math.max(0, Math.min(0.99, cur / target));
    return {
      ratio,
      label: t("achNextProgStreak", cur, target) || `${cur} / ${target}`,
      boost: cur > 0 ? ratio * 40 : 0,
    };
  }
  if (id === "weak_drill_clear") {
    if (diag.totalNotes >= 5) {
      return { ratio: 0.5, label: t("achNextProgReady") || "Ready to try now", boost: 44 };
    }
    return null;
  }
  if (id === "weak_beat_overcome") {
    const candidates = [...new Set([...achState.weakBeatsSeen, ...diag.weakKeys])];
    if (candidates.length) {
      let bestKey = candidates[0];
      let bestAcc = 0;
      for (const k of candidates) {
        const info = diag.accMap[k];
        const a = info ? info.acc : 0;
        if (a >= bestAcc) { bestAcc = a; bestKey = k; }
      }
      const ratio = Math.max(0.08, Math.min(0.99, bestAcc / 90));
      const lbl = formatWeakKeyLabel(bestKey);
      return {
        ratio,
        label: t("achNextProgWeakBeat", lbl, Math.round(bestAcc)) || `${lbl} ${Math.round(bestAcc)}% → 90%+`,
        boost: 38 + ratio * 22,
      };
    }
    return null;
  }
  if (id === "bias_halved") {
    const base = Math.max(Number(achState.baselineBiasMs) || 0, diag.maxTrendBias || 0);
    if (base >= 16) {
      const targetMs = Math.floor(base / 2);
      return {
        ratio: 0.4,
        label: t("achNextProgBias", Math.round(base), targetMs) || `${Math.round(base)}ms → ≤${targetMs}ms`,
        boost: 46,
      };
    }
    return null;
  }
  return null;
}

export function pickNextAchievements(visibleList, limit = 3) {
  const diag = readDiagPreview();
  const lockedPublic = visibleList.filter((a) => !achState.unlocked[a.id] && !a.hidden);
  const preferred = lockedPublic.filter((a) => !NEGATIVE_FUN_IDS.has(a.id));
  const pool = preferred.length >= limit ? preferred : lockedPublic;
  const scored = pool.map((a, idx) => {
    const prog = getNextAchievementProgress(a, diag);
    const base = NEXT_BASE_PRIORITY[a.id] ?? 30;
    const score = base + (prog ? prog.boost : 0);
    return { ach: a, prog, score, idx };
  });
  scored.sort((x, y) => (y.score - x.score) || (x.idx - y.idx));
  return scored.slice(0, limit);
}

const CAT_LABEL_KEYS = {
  growth: "achCatGrowth",
  habit: "achCatHabit",
  skill: "achCatSkill",
  fun: "achCatFun",
  hidden: "achCatHidden",
};

const CAT_FILTER_ORDER = ["all", "growth", "habit", "skill", "fun", "hidden"];

export function renderAchievementsUi() {
  const visibleList = getVisibleAchievements();
  const unlockedCnt = visibleList.filter((a) => Boolean(achState.unlocked[a.id])).length;
  const totalCnt = visibleList.length;
  const badgeEl = document.getElementById("achCountBadge");
  if (badgeEl) badgeEl.textContent = `${unlockedCnt}/${totalCnt}`;

  const summaryEl = document.getElementById("achSummaryStats");
  if (summaryEl) {
    summaryEl.textContent = t("achSummary", unlockedCnt, totalCnt, achState.totalHits.toLocaleString(), achState.streak);
  }

  const sel = document.getElementById("achTitleSelect");
  if (sel) {
    const unlockedList = ACHIEVEMENTS.filter((a) => Boolean(achState.unlocked[a.id]));
    const opts = [`<option value="">${t("achNoTitle")}</option>`];
    for (const a of unlockedList) {
      const selected = achState.equippedTitleId === a.id ? " selected" : "";
      opts.push(`<option value="${a.id}"${selected}>${a.icon} ${loc(a.title)}</option>`);
    }
    sel.innerHTML = opts.join("");
  }

  // 1. Render "Easy / Next 3 Goals" spotlight section
  const nextTitleEl = document.getElementById("lblAchNextTitle");
  const nextSubEl = document.getElementById("lblAchNextSub");
  const nextNoteEl = document.getElementById("achNextNote");
  const nextGrid = document.getElementById("achNextGrid");
  if (nextTitleEl) nextTitleEl.textContent = t("achNextTitle") || "🎯 Easy Goals to Try Next";
  if (nextSubEl) nextSubEl.textContent = t("achNextSub") || "Showing 3 closest milestones";
  if (nextNoteEl) nextNoteEl.textContent = t("achNextOtherNote") || "💡 Other achievements not listed here still unlock automatically whenever you meet their conditions.";
  if (nextGrid) {
    const nextItems = pickNextAchievements(visibleList, 3);
    if (!nextItems.length) {
      nextGrid.innerHTML = `<div class="ach-next-done">${t("achNextAllDone") || "🎉 You've unlocked every public achievement!"}</div>`;
    } else {
      nextGrid.innerHTML = nextItems.map(({ ach, prog }) => {
        const catLbl = t(CAT_LABEL_KEYS[ach.cat] || "achCatHabit");
        const pct = prog ? Math.round(prog.ratio * 100) : 0;
        const progHtml = prog
          ? `<div class="ach-next-prog-wrap">
              <div class="ach-next-prog-track"><div class="ach-next-prog-fill" style="width:${pct}%"></div></div>
              <span class="ach-next-prog-lbl">${prog.label}</span>
            </div>`
          : `<div class="ach-next-prog-hint">${t("achNextProgReady") || "Ready to try now"}</div>`;
        return `<div class="ach-card ach-next-card">
          <div class="ach-card-icon">${ach.icon}</div>
          <div class="ach-card-body">
            <div class="ach-card-top">
              <span class="ach-card-name">${loc(ach.name)}</span>
              <span class="ach-cat-tag ${ach.cat}">${catLbl}</span>
            </div>
            <div class="ach-card-desc">${loc(ach.desc)}</div>
            ${progHtml}
          </div>
        </div>`;
      }).join("");
    }
  }

  // 2. Render Unlocked Achievements trophy shelf (only earned badges — no locked spam!)
  const unlockedBox = document.getElementById("achUnlockedBox");
  const unlockedTitleEl = document.getElementById("lblAchUnlockedTitle");
  const unlockedGrid = document.getElementById("achUnlockedGrid");
  if (unlockedBox && unlockedGrid) {
    const earnedList = ACHIEVEMENTS
      .filter((a) => Boolean(achState.unlocked[a.id]))
      .sort((a, b) => String(achState.unlocked[b.id] || "").localeCompare(String(achState.unlocked[a.id] || "")));
    unlockedBox.classList.toggle("hidden", earnedList.length === 0);
    if (unlockedTitleEl) {
      unlockedTitleEl.textContent = t("achUnlockedTitle", earnedList.length) || `✨ Unlocked Achievements (${earnedList.length})`;
    }
    if (earnedList.length > 0) {
      unlockedGrid.innerHTML = earnedList.map((a) => {
        const date = achState.unlocked[a.id];
        const catLbl = t(CAT_LABEL_KEYS[a.cat] || "achCatHabit");
        return `<div class="ach-card unlocked">
          <div class="ach-card-icon">${a.icon}</div>
          <div class="ach-card-body">
            <div class="ach-card-top">
              <span class="ach-card-name">${loc(a.name)}</span>
              <span class="ach-cat-tag ${a.cat}">${catLbl}</span>
            </div>
            <div class="ach-card-desc">${loc(a.desc)}</div>
            <div class="ach-card-meta">✓ ${date} · 🏷️ ${loc(a.title)}</div>
          </div>
        </div>`;
      }).join("");
    } else {
      unlockedGrid.innerHTML = "";
    }
  }

  // 2. Render collapsible full-list toggle & category filters
  const toggleBtn = document.getElementById("btnAchToggleAll");
  const filtersEl = document.getElementById("achCatFilters");
  const hasCollapsible = Boolean(toggleBtn);
  if (toggleBtn) {
    toggleBtn.textContent = t(achAllExpanded ? "achAllToggleClose" : "achAllToggleOpen", unlockedCnt, totalCnt)
      || (achAllExpanded ? `📋 Hide All (${unlockedCnt}/${totalCnt}) ▴` : `📋 View All (${unlockedCnt}/${totalCnt}) ▾`);
    toggleBtn.setAttribute("aria-expanded", achAllExpanded ? "true" : "false");
  }
  if (filtersEl) {
    filtersEl.classList.toggle("hidden", !achAllExpanded);
    if (achAllExpanded) {
      filtersEl.innerHTML = CAT_FILTER_ORDER.map((cat) => {
        const cnt = cat === "all" ? visibleList.length : visibleList.filter((a) => a.cat === cat).length;
        const lbl = cat === "all" ? (t("achFilterAll") || "All") : t(CAT_LABEL_KEYS[cat]);
        const active = achActiveCat === cat ? " active" : "";
        return `<button type="button" class="ach-cat-filter-btn${active}" data-ach-cat="${cat}" role="tab" aria-selected="${achActiveCat === cat ? "true" : "false"}">${lbl} (${cnt})</button>`;
      }).join("");
    }
  }

  const grid = document.getElementById("achGrid");
  if (!grid) return;
  if (hasCollapsible) {
    grid.classList.toggle("hidden", !achAllExpanded);
    if (!achAllExpanded) return;
  }
  const filteredList = (hasCollapsible && achActiveCat !== "all")
    ? visibleList.filter((a) => a.cat === achActiveCat)
    : visibleList;

  grid.innerHTML = filteredList.map((a) => {
    const date = achState.unlocked[a.id];
    const isOpen = Boolean(date);
    const isConcealed = Boolean(a.hidden && !isOpen);
    const catLbl = t(CAT_LABEL_KEYS[a.cat] || "achCatHabit");
    const iconTxt = isOpen ? a.icon : (isConcealed ? "❓" : "🔒");
    const nameTxt = isConcealed ? "???" : loc(a.name);
    const descTxt = isConcealed ? t("achHiddenDesc") : loc(a.desc);
    return `<div class="ach-card${isOpen ? " unlocked" : " locked"}${isConcealed ? " secret" : ""}">
      <div class="ach-card-icon">${iconTxt}</div>
      <div class="ach-card-body">
        <div class="ach-card-top">
          <span class="ach-card-name">${nameTxt}</span>
          <span class="ach-cat-tag ${a.cat}">${catLbl}</span>
        </div>
        <div class="ach-card-desc">${descTxt}</div>
        <div class="ach-card-meta">${isOpen ? `✓ ${date} · 🏷️ ${loc(a.title)}` : t("achLockedHint")}</div>
      </div>
    </div>`;
  }).join("");
}

export function syncAchievementsLanguage() {
  const setTxt = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  };
  setTxt("btnAchText", "btnAch");
  setTxt("lblAchTitle", "achPanelTitle");
  setTxt("lblAchEquip", "achEquipLbl");
  renderAchievementsUi();
}

export function toggleAchBar(forceOpen = null) {
  const bar = document.getElementById("achBar");
  if (!bar) return;
  const willOpen = forceOpen !== null ? forceOpen : bar.classList.contains("hidden");
  bar.classList.toggle("hidden", !willOpen);
  const btn = document.getElementById("btnAchievements");
  if (btn) btn.classList.toggle("active", willOpen);
  if (willOpen) renderAchievementsUi();
  achCbs.onUiChange();
}

export function initAchievements(callbacks = {}) {
  achCbs = { ...achCbs, ...callbacks };
  loadAchState();

  const bar = document.getElementById("achBar");
  const btnAch = document.getElementById("btnAchievements");
  if (bar && btnAch) {
    btnAch.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleAchBar();
    });
  }
  const btnClose = document.getElementById("btnAchClose");
  if (bar && btnClose) {
    btnClose.addEventListener("click", () => toggleAchBar(false));
  }

  const sel = document.getElementById("achTitleSelect");
  if (sel) {
    sel.addEventListener("change", (e) => {
      achState.equippedTitleId = e.target.value;
      saveAchState();
      e.target.blur();
    });
  }

  const toggleAllBtn = document.getElementById("btnAchToggleAll");
  if (toggleAllBtn) {
    toggleAllBtn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      achAllExpanded = !achAllExpanded;
      renderAchievementsUi();
    });
  }

  const filtersEl = document.getElementById("achCatFilters");
  if (filtersEl) {
    filtersEl.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-ach-cat]");
      if (!btn) return;
      btn.blur();
      const nextCat = btn.dataset.achCat || "all";
      if (CAT_FILTER_ORDER.includes(nextCat)) {
        achActiveCat = nextCat;
        renderAchievementsUi();
      }
    });
  }

  syncAchievementsLanguage();
}
