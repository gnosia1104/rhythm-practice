// Web MIDI API Input Engine (USB MIDI Keyboards, MIDI Bass, Electronic Drum Pads)
// Zero dependencies, ~1ms hardware latency, automatic hot-plug support.

import { app } from "./state.js";

export const midiIn = {
  supported: typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function",
  active: false,
  access: null,
  devices: [],
  lastDeviceName: "",
  heldNotes: new Set(),
  sustainPedal: false,
  pedaledNotes: new Set(),
};

const midiCbs = {
  onNoteOn: () => {},
  onNoteOff: () => {},
  onAllNotesOff: () => {},
  onStatusChange: () => {},
};

const lastNoteOnMs = new Map(); // per-note 12ms hardware bounce guard (e-drum / MIDI bass double-triggers)

export function registerMidiCallbacks(cbs) {
  Object.assign(midiCbs, cbs);
}

function flushAllMidiNotes(timeStamp = 0) {
  const hadAny = midiIn.heldNotes.size > 0 || midiIn.pedaledNotes.size > 0;
  midiIn.heldNotes.clear();
  midiIn.pedaledNotes.clear();
  midiIn.sustainPedal = false;
  if (hadAny) midiCbs.onAllNotesOff(timeStamp);
}

function handleMidiMessage(ev) {
  if (!midiIn.active || !ev || !ev.data || ev.data.length < 2) return;
  const status = ev.data[0];
  if (status >= 0xF0) return; // Ignore system realtime (clock 0xF8, active sensing 0xFE, sysex)
  const cmd = status & 0xF0;
  const note = ev.data[1];
  const vel = ev.data.length > 2 ? ev.data[2] : 0;

  // Control Change: Sustain Pedal (CC 64) & All Sound/Notes Off (CC 120 / 123)
  if (cmd === 0xB0) {
    if (note === 64) {
      const down = vel >= 64;
      midiIn.sustainPedal = down;
      if (!down && midiIn.pedaledNotes.size > 0) {
        const toRelease = Array.from(midiIn.pedaledNotes);
        midiIn.pedaledNotes.clear();
        for (const n of toRelease) {
          midiIn.heldNotes.delete(n);
          midiCbs.onNoteOff(n, ev.timeStamp);
        }
      }
    } else if (note === 120 || note === 123) {
      flushAllMidiNotes(ev.timeStamp);
    }
    return;
  }

  // Standard Note On (vel > 0) vs Note Off (0x80 or 0x90 vel === 0)
  if (cmd === 0x90 && vel > 0) {
    const nowMs = performance.now();
    const prevMs = lastNoteOnMs.get(note) || 0;
    if (nowMs - prevMs < 12) return; // Reject hardware double-trigger bounce (<12ms on identical pitch)
    lastNoteOnMs.set(note, nowMs);
    midiIn.pedaledNotes.delete(note);
    midiIn.heldNotes.add(note);
    midiCbs.onNoteOn(note, vel, ev.timeStamp);
  } else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) {
    if (midiIn.sustainPedal) {
      midiIn.pedaledNotes.add(note);
      return;
    }
    midiIn.heldNotes.delete(note);
    midiCbs.onNoteOff(note, ev.timeStamp);
  }
}

function bindMidiInputs() {
  if (!midiIn.access) return;
  const names = [];
  for (const input of midiIn.access.inputs.values()) {
    input.onmidimessage = midiIn.active ? handleMidiMessage : null;
    if (input.state === "connected") {
      names.push(input.name || "MIDI Device");
    }
  }
  if (names.length === 0) flushAllMidiNotes(0);
  midiIn.devices = names;
  midiIn.lastDeviceName = names[0] || "";
  midiCbs.onStatusChange(names);
}

export async function startMidiInput() {
  if (!midiIn.supported) {
    return { ok: false, reason: "unsupported", devices: [] };
  }
  try {
    if (!midiIn.access) {
      midiIn.access = await navigator.requestMIDIAccess({ sysex: false });
      midiIn.access.onstatechange = () => {
        if (midiIn.active) bindMidiInputs();
      };
    }
    midiIn.active = true;
    app.midiOn = true;
    bindMidiInputs();
    return { ok: true, devices: midiIn.devices };
  } catch (err) {
    midiIn.active = false;
    app.midiOn = false;
    return { ok: false, reason: err && err.message ? err.message : "denied", devices: [] };
  }
}

export function stopMidiInput() {
  midiIn.active = false;
  flushAllMidiNotes(0);
  lastNoteOnMs.clear();
  app.midiOn = false;
  if (midiIn.access) {
    for (const input of midiIn.access.inputs.values()) {
      input.onmidimessage = null;
    }
  }
  midiCbs.onStatusChange([]);
}
