// Real-Time AudioWorklet Onset & Envelope Processor (Audio Render Thread · Zero Main-Thread Polling Jitter)
// Maintains per-channel ~21.3ms circular ring buffers (1024 @ 48kHz, 2048 @ 96kHz)
// and posts sample-rate-normalized hardware-clocked metrics every ~5.33ms.
// Loaded via same-origin ctx.audioWorklet.addModule("./js/audio-worklet-processor.js") (Strict CSP 'self' safe).

function parseActiveChannels(mode, chCount) {
  const safeN = Math.max(1, Math.min(16, chCount | 0));
  const m = String(mode ?? "ALL");
  if (m === "ALL") {
    const arr = new Int32Array(safeN);
    for (let i = 0; i < safeN; i++) arr[i] = i;
    return arr;
  }
  if (m.includes("-")) {
    const parts = m.split("-").map(Number);
    const valid = parts.filter((i) => Number.isFinite(i) && i >= 0 && i < safeN);
    if (valid.length) return Int32Array.from(valid);
    return Int32Array.from([0]);
  }
  const idx = Math.min(safeN - 1, Math.max(0, Number(m) || 0));
  return Int32Array.from([idx]);
}

function measureRingBuffer(ring, writePos, srScale = 1) {
  const winSize = ring.length;
  const split = winSize >> 1;
  const mask = winSize - 1;
  let sqAll = 0;
  let sqHead = 0;
  let sqTail = 0;
  let peak = 0;
  let tailFlux = 0;
  let headHfc = 0;
  let tailHfc = 0;

  let idx = writePos; // oldest sample in ring
  let prev = 0;
  let prev2 = 0;
  for (let i = 0; i < winSize; i++) {
    const v = ring[idx];
    const av = v < 0 ? -v : v;
    if (av > peak) peak = av;
    const v2 = v * v;
    sqAll += v2;
    if (i < split) {
      sqHead += v2;
      if (i >= 2) {
        const d2 = v - 2 * prev + prev2;
        headHfc += d2 < 0 ? -d2 : d2;
      }
    } else {
      sqTail += v2;
      const d = v - prev;
      tailFlux += d < 0 ? -d : d;
      if (i >= 2) {
        const d2 = v - 2 * prev + prev2;
        tailHfc += d2 < 0 ? -d2 : d2;
      }
    }
    prev2 = prev;
    prev = v;
    idx = (idx + 1) & mask;
  }

  const srScale2 = srScale * srScale;
  const rms = Math.sqrt(sqAll / winSize);
  const headRms = Math.sqrt(sqHead / split);
  const tailRms = Math.sqrt(sqTail / (winSize - split));
  const flux = (tailFlux / (winSize - split)) * srScale;
  const hfcHead = (headHfc / Math.max(1, split - 2)) * srScale2;
  const hfcTail = (tailHfc / (winSize - split)) * srScale2;
  return { rms, peak, headRms, tailRms, flux, hfcHead, hfcTail, level: rms * 1.2 + peak * 0.25 };
}

class RhythmOnsetProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.chCount = Math.max(1, Math.min(16, Number(opts.channelCount) || 1));
    // Target ~21.3ms analysis window (10.7ms head + 10.7ms tail) & ~5.33ms hop across 44.1k / 48k / 96k
    const sr = typeof sampleRate === "number" && sampleRate > 0 ? sampleRate : 48000;
    this.winSize = sr > 55000 ? 2048 : 1024;
    this.srScale = sr / 48000;
    this.rings = [];
    for (let c = 0; c < this.chCount; c++) {
      this.rings.push(new Float32Array(this.winSize));
    }
    this.writePos = 0;
    this.hopSamples = Math.max(128, Math.round((sr * 0.0055) / 128) * 128);
    this.samplesSinceEmit = 0;
    this.activeChannels = parseActiveChannels(opts.channelMode || "ALL", this.chCount);
    this.stopped = false;

    this.port.onmessage = (ev) => {
      const msg = ev && ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "channelMode") {
        this.activeChannels = parseActiveChannels(msg.channelMode, this.chCount);
      } else if (msg.type === "stop") {
        this.stopped = true;
      }
    };
  }

  process(inputs) {
    if (this.stopped) return false;
    const input = inputs && inputs[0];
    const blockLen = (input && input[0] && input[0].length) || 128;
    const mask = this.winSize - 1;

    // Write incoming samples (or silence if upstream channel is inactive) into each channel ring buffer
    for (let c = 0; c < this.chCount; c++) {
      const chData = input && input[c];
      const ring = this.rings[c];
      let wp = this.writePos;
      if (chData && chData.length === blockLen) {
        for (let i = 0; i < blockLen; i++) {
          ring[wp] = chData[i];
          wp = (wp + 1) & mask;
        }
      } else {
        for (let i = 0; i < blockLen; i++) {
          ring[wp] = 0;
          wp = (wp + 1) & mask;
        }
      }
    }
    this.writePos = (this.writePos + blockLen) & mask;
    this.samplesSinceEmit += blockLen;

    if (this.samplesSinceEmit >= this.hopSamples) {
      this.samplesSinceEmit = 0;
      let best = null;
      let bestCh = this.activeChannels[0] || 0;
      for (let i = 0; i < this.activeChannels.length; i++) {
        const c = this.activeChannels[i];
        const m = measureRingBuffer(this.rings[c], this.writePos, this.srScale);
        if (!best || m.level > best.level) {
          best = m;
          bestCh = c;
        }
      }
      if (best) {
        const sr = typeof sampleRate === "number" && sampleRate > 0 ? sampleRate : 48000;
        const audioTime = currentTime + (blockLen / sr);
        this.port.postMessage({
          audioTime,
          bestCh,
          rms: best.rms,
          peak: best.peak,
          headRms: best.headRms,
          tailRms: best.tailRms,
          flux: best.flux,
          hfcHead: best.hfcHead,
          hfcTail: best.hfcTail,
          level: best.level,
        });
      }
    }
    return true;
  }
}

registerProcessor("rsr-onset-processor", RhythmOnsetProcessor);
