# Rhythm Sight-Reader — Free Browser Rhythm Game & Real-Instrument Sight-Reading Trainer

A zero-install, browser-based **competitive rhythm game** and **real-instrument sight-reading trainer** built with pure Vanilla JS (ESM) and vector SVG — designed for both rhythm gamers and practicing musicians.

- **Live App (GitHub Pages)**: https://gnosia1104.github.io/rhythm-practice/
- **Localized Entry Pages**: [English](https://gnosia1104.github.io/rhythm-practice/) · [한국어](https://gnosia1104.github.io/rhythm-practice/ko/) · [日本語](https://gnosia1104.github.io/rhythm-practice/ja/) · [Español](https://gnosia1104.github.io/rhythm-practice/es/)
- **Stats, Leaderboards & Achievements Hub**: https://gnosia1104.github.io/rhythm-practice/stats.html
- **Interactive Staff & Rhythm Basics Guide**: https://gnosia1104.github.io/rhythm-practice/learn.html
- **Privacy & Data Notice**: https://gnosia1104.github.io/rhythm-practice/privacy.html

---

## Competitive & Rhythm Game Modes

- **1v1 Ranked Match (12 Element Tiers · Lv 1–12 · Tiered Elo)**: Climb 45 steps from Copper (`Cu`) to Osmium (`Os`) and `Pocket Master` (`PM`) with a 5-second sight-read scan countdown, progressive `T1/T2 · S · G` modifier pools, real-player ghost matching, fair **Dual Leagues** (Tap League `KEY/PAD` vs Instrument League `AUDIO/MIDI`), tiered Elo (`<1,000 RP` gentle growth curve, `1,000+ RP` classic symmetric `K=36` Elo), hands-free `Enter` rematching, and one-click **Tier Practice**.
- **Server-Authoritative Re-Grading & Anti-Cheat**: Daily, Daily+, and Official 1v1 Ranked submissions run through the `grade-run` Supabase Edge Function using single-use session nonces (`grading_sessions`), wall-clock minimum duration enforcement, server-side deterministic chart reconstruction & raw note/release timestamp re-grading, robotic macro detection (`SD < 1.5 ms`), and locked direct write RPCs.
- **Global Daily & Daily+ Challenges**: Shared worldwide daily seeds (`4/4` warm-up & odd-meter `+` challenge), voluntary higher-BPM bonus, automatic Practice-after-Demo separation, and a read-only Past-Date Archive browser.
- **Endless Survival, Sudden-Death & Live Multiplayer Rooms**: Double-buffered 3-heart Endless survival, 3-miss Sudden-Death mode, and link-based Live Multiplayer Rooms (up to 10 players via 4-character room codes, realistic bots, and moderated chat).
- **Dedicated Stats & Performance Trend Hub (`stats.html`)**: Interactive 60-run SVG Trend Dashboard (`Recent 20` / `All 60` / `Daily` rollups, moving average, `0ms` target line, and hover/tap inspector), 6-axis millisecond diagnostics with one-click Weakness Focus Drills, **72 Achievements** (including Growth & 25 Hidden achievements) with localized titles, and downloadable 1200×630 PNG Score Brag Cards.

---

## Musician & Sight-Reading Features

- **12-Level Sight-Reading Curriculum (5 Tiers × 12 Levels)**: Print-quality vector SVG sheet music with organic 4-bar musical phrase forms (`AA'BC`, `ABAC`, `ABA'C`, etc.), LHL + IOI calibrated difficulty bands & `MaxScore` (`Engine v2.2.0`), 9 time signatures (`4/4`, `3/4`, `2/4`, `5/4`, `6/4`, `7/4`, `6/8`, `9/8`, `12/8`), 2–32 bars, independent Triplets (`T1`/`T2`), Staccato (`•`), Ghost Notes (`×`), Ties, and Legato Slurs (`H`/`P`).
- **Call & Response Echo & Blind Ear-Copy Modes**: Two independent real-time phrase-copy drills — **C&R Echo** (visible score for beginners) and **Ear-Copy** (veiled score revealed after each response) — with full timing, sustain, rest, pitch, and slur grading.
- **Real-Instrument Audio Engine (Up to 16-Channel Audio Interface / Mic)**:
  - Multi-resolution YIN pitch detection down to 5-string **Low B0 (30.87 Hz)** with zero-padding-free post-attack slicing.
  - Register-aware rest-bleed grace, active rest-mute grading, early-next-note protection, 8th-note double-pick rescue, and legato Hammer-On / Pull-Off (`H`/`P`) pitch-transition detection.
  - Guided 3-step Audio Setup Wizard, 16-beat latency calibration, and Bluetooth output lag detection.
- **30-Key Pitch Sight-Reading & Instrument Range Filters**: Bass & Treble clefs across all 15 key signatures + Major/Minor toggle, 8 instrument & fret-range presets (including 4-string `0–5` / `5–12` fret & 5-string Low B0), Free-Tempo pitch mode, Movable Do support, and 8-voice polyphonic QWERTY/MIDI chord synth.
- **Unified Multi-Input Parity**: Low-latency Keyboard (`Space`/`J`/`K` with full sustain & rest-release grading, `F`/`D` ghost, `Enter`/`A` start), Hold-Sustain Mobile/Desktop Touch Pads, USB MIDI (`Note-Off` + CC64 sustain pedal), and real Audio Interface / Mic input.
- **12-Tick Atomic Custom Score Editor & Studio UX**: 5 base durations + 3 modifiers (`Dot`/`Rest`/`Triplet`), automatic cross-beat tie splitting, per-note pitch & slur editing, serverless URL sharing (`?custom=...` / `?seed=...`), first-visit 2-take auto-graduating guide cursor, Studio Night Mode, Gap Click, Look-ahead Fade-out, direct Google Identity Services cloud save, PDF Print export, and 4 languages (`EN` / `KO` / `JA` / `ES`).

---

## Architecture & Local Development

- **Zero Build Step**: Pure native ES modules (`js/`), 8 modular stylesheets (`css/`), strict CSP (`script-src 'self'`), deployable directly on static hosting (GitHub Pages).
- **Shared Client/Server Grading Core**: Pure grading & deterministic chart modules (`evaluator.js`, `rhythm.js`, `ranked-tiers.js`, `scoring.js`, `replay-grader.js`) sync directly into `supabase/functions/grade-run/_shared/` via `node scripts/sync-edge-shared.mjs`.

### Verification & Tests (Node.js ESM, zero dependencies)
```bash
node tests/safety-net.mjs        # 23 core regression, parity & anti-cheat checks
node tests/verify-12lv.mjs       # 12-level phrase generator statistical verifier
node scripts/sync-edge-shared.mjs # Sync shared pure JS modules into Edge Function
```

### Supabase Backend Setup (Optional Self-Hosting)
1. Run the idempotent SQL files in `supabase/` in order (`[1/6]` → `[6/6]`):
   `leaderboard.sql` → `ranked_profiles.sql` → `ghost_replays.sql` → `server_grading.sql` → `cloud_saves.sql` → `feedback.sql`
2. Deploy the server re-grading Edge Function:
   ```bash
   npx supabase functions deploy grade-run --remote=<project-ref> --no-verify-jwt
   ```
