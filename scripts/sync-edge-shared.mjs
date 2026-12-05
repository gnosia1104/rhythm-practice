#!/usr/bin/env node
// Syncs pure JS grading & chart-generation modules into supabase/functions/grade-run/_shared/
// so Browser, Node tests, and Supabase Deno Edge Function always run the exact same code!
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const jsDir = path.join(rootDir, "js");
const outDir = path.join(rootDir, "supabase", "functions", "grade-run", "_shared");

const FILES = [
  "evaluator.js",
  "rhythm.js",
  "ranked-tiers.js",
  "scoring.js",
  "replay-grader.js",
];

fs.mkdirSync(outDir, { recursive: true });

for (const name of FILES) {
  const src = path.join(jsDir, name);
  const dst = path.join(outDir, name);
  const content = fs.readFileSync(src, "utf8");
  fs.writeFileSync(dst, `// AUTO-SYNCED FROM js/${name} — DO NOT EDIT DIRECTLY (run: node scripts/sync-edge-shared.mjs)\n${content}`, "utf8");
}

// Minimal stub state.js so scoring.js can import ./state.js cleanly inside Deno Edge Functions
// (Server calls always pass explicit cfg to computeChartMaxInfo / computeDetailedScore).
const stateStub = `// AUTO-GENERATED DENO STUB FOR scoring.js (server always supplies explicit cfg)
export const app = {
  timeSig: "4/4",
  bpm: 80,
  inputMode: "KEY",
  midiOn: false,
  soundOn: true,
  showBeatNums: false,
  showCursor: false,
  blindGrade: false,
  gapClick: "OFF",
  fadeBeats: 0,
  pitchMode: false,
  pitchFreeMode: false,
};
export function getTimeSig() { return { key: "4/4", barTicks: 48, clickTicks: 12, clicksPerBar: 4, countInClicks: 4, compound: false, clickSec: (bpm) => 60 / bpm }; }
export function hitWindowSec() { return 0.15; }
export function isGapBar() { return false; }
`;
fs.writeFileSync(path.join(outDir, "state.js"), stateStub, "utf8");

console.log(`Synced ${FILES.length} shared grading modules + state.js stub -> ${path.relative(rootDir, outDir)}`);
