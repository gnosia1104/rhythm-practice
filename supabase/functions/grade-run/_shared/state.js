// AUTO-GENERATED DENO STUB FOR scoring.js (server always supplies explicit cfg)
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
