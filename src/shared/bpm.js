(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BassBoostBpm = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const FPS = 200; // onset envelope resolution: 5 ms
  const SMOOTH = 5; // frames in the energy window (25 ms)
  const MIN_BPM = 60, MAX_BPM = 200;
  const LOOP_BEATS = Object.freeze([1, 2, 4, 8, 16, 32, 64]);
  const MIN_ATTACKS = 8, MIN_PROMINENCE = 8, FULL_PROMINENCE = 24; // what counts as a rhythm (see detect)

  // Onset strength: rises of log energy, full band plus a low band (kick drums weigh more).
  function onsetEnvelope(channels, sampleRate, maxSeconds = 120) {
    const length = Math.min(channels[0].length, Math.floor(sampleRate * maxSeconds));
    const hop = Math.max(1, Math.round(sampleRate / FPS));
    const frames = Math.floor(length / hop);
    const full = new Float64Array(frames), low = new Float64Array(frames);
    const alpha = 1 - Math.exp(-2 * Math.PI * 150 / sampleRate);
    let lowState = 0;
    for (let frame = 0, i = 0; frame < frames; frame++) {
      let sum = 0, lowSum = 0;
      for (let end = i + hop; i < end; i++) {
        let sample = 0;
        for (const channel of channels) sample += channel[i];
        sample /= channels.length;
        lowState += alpha * (sample - lowState);
        sum += sample * sample; lowSum += lowState * lowState;
      }
      full[frame] = sum; low[frame] = lowSum;
    }
    // A 25 ms window spans a whole cycle of a 55 Hz kick, so its decay does not look like new attacks.
    const smooth = energy => {
      const out = new Float64Array(frames);
      let sum = 0;
      for (let k = 0; k < frames; k++) { sum += energy[k]; if (k >= SMOOTH) sum -= energy[k - SMOOTH]; out[k] = sum; }
      return out;
    };
    const onset = new Float64Array(frames);
    for (const [energy, weight] of [[smooth(full), 1], [smooth(low), 1.5]]) {
      let peak = 0;
      for (let k = 0; k < frames; k++) if (energy[k] > peak) peak = energy[k];
      if (!peak) continue;
      let previous = Math.log1p(energy[0] / peak * 1000);
      for (let k = 1; k < frames; k++) {
        const current = Math.log1p(energy[k] / peak * 1000);
        if (current > previous) onset[k] += weight * (current - previous);
        previous = current;
      }
    }
    // Attacks land on ±1 frame; a short triangular blur keeps the comb from slipping between them.
    const blurred = new Float64Array(frames);
    const kernel = [1, 2, 3, 2, 1];
    for (let k = 0; k < frames; k++) {
      let sum = 0;
      for (let j = -2; j <= 2; j++) if (k + j >= 0 && k + j < frames) sum += onset[k + j] * kernel[j + 2];
      blurred[k] = sum / 9;
    }
    // The hop is rounded to whole samples, so the real frame rate is sampleRate / hop, not exactly FPS.
    blurred.fps = sampleRate / hop;
    return blurred;
  }
  const at = (onset, position) => {
    const index = Math.floor(position), fraction = position - index;
    return index + 1 < onset.length ? onset[index] * (1 - fraction) + onset[index + 1] * fraction : 0;
  };
  // Beats minus off-beats: the true tempo beats its half (whose "off-beats" are real beats) and its double.
  function combScore(onset, period, phase) {
    let on = 0, off = 0, count = 0;
    for (let position = phase; position + period / 2 + 1 < onset.length; position += period) {
      on += at(onset, position); off += at(onset, position + period / 2); count++;
    }
    return count ? (on - off) / count : 0;
  }
  function bestPhase(onset, period, from, to, step) {
    let best = { score: -Infinity, phase: 0 };
    for (let phase = from; phase < to; phase += step) {
      const score = combScore(onset, period, ((phase % period) + period) % period);
      if (score > best.score) best = { score, phase: ((phase % period) + period) % period };
    }
    return best;
  }
  function search(onset, bpms, phaseFor, step) {
    let best = { score: -Infinity };
    const scores = [];
    for (const bpm of bpms) {
      const period = 60 / bpm * onset.fps;
      const [from, to] = phaseFor(period);
      const candidate = bestPhase(onset, period, from, to, step);
      scores.push(candidate.score);
      if (candidate.score > best.score) best = { ...candidate, bpm, period };
    }
    return { ...best, scores };
  }
  const range = (from, to, step) => { const values = []; for (let value = from; value <= to + 1e-9; value += step) values.push(Number(value.toFixed(4))); return values; };

  // Returns tempo, the time of a beat (grid offset) and a 0..1 confidence; null when there is no rhythm.
  function detect(channels, sampleRate, options = {}) {
    if (!channels?.length || !channels[0]?.length || !(sampleRate > 0)) return null;
    const onset = onsetEnvelope(channels, sampleRate, options.maxSeconds);
    if (onset.length < onset.fps * 4) return null; // under 4 s there is not enough rhythm to measure
    let mean = 0;
    for (const value of onset) mean += value;
    mean /= onset.length;
    if (!mean) return null;
    const coarse = search(onset, range(MIN_BPM, MAX_BPM, 0.5), period => [0, period], 1);
    // Is there a rhythm at all? A pure tone has one attack (the start of the file) and white noise has attacks but no period; in both
    // the best tempo barely beats the typical one. Real beats score 20 to 70 times the median candidate, noise up to ~13, a tone ~2.
    const sorted = [...coarse.scores].sort((x, y) => x - y), median = sorted[sorted.length >> 1];
    const prominence = coarse.score / Math.max(1e-12, Math.abs(median));
    let attacks = 0;
    for (let k = 1; k < onset.length - 1; k++) if (onset[k] > mean * 3 && onset[k] >= onset[k - 1] && onset[k] > onset[k + 1]) attacks++;
    if (attacks < MIN_ATTACKS || prominence < MIN_PROMINENCE) return null;
    const fine = search(onset, range(coarse.bpm - 0.6, coarse.bpm + 0.6, 0.01), () => [coarse.phase - 3, coarse.phase + 3], 0.25);
    let result = fine;
    // Produced music is almost always on a whole BPM; keep it when the measurement agrees.
    const whole = Math.round(fine.bpm);
    if (Math.abs(fine.bpm - whole) < 0.08) {
      const period = 60 / whole * onset.fps;
      result = { ...bestPhase(onset, period, fine.phase - 3, fine.phase + 3, 0.25), bpm: whole, period };
    }
    return {
      bpm: Number(result.bpm.toFixed(2)),
      offset: Number((result.phase / onset.fps).toFixed(4)),
      // A weak rhythm (prominence between the minimum and FULL_PROMINENCE) lowers the confidence in proportion.
      confidence: Math.max(0, Math.min(1, result.score / (mean * 4))) * Math.min(1, (prominence - MIN_PROMINENCE) / (FULL_PROMINENCE - MIN_PROMINENCE))
    };
  }
  const beatSeconds = bpm => 60 / bpm;
  // Nearest beat of the grid (offset = time of any beat).
  function snapToGrid(time, bpm, offset) {
    const beat = beatSeconds(bpm);
    return Math.max(0, offset + Math.round((time - offset) / beat) * beat);
  }
  const loopEnd = loop => loop.start + loop.beats * beatSeconds(loop.bpm);
  function cleanLoop(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const { bpm, start, beats, enabled, grid } = raw;
    if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm < 40 || bpm > 250) return null;
    if (typeof start !== 'number' || !Number.isFinite(start) || start < 0 || start > 36000) return null;
    if (!LOOP_BEATS.includes(beats) || typeof enabled !== 'boolean') return null;
    if (grid !== undefined && grid !== null && (typeof grid !== 'number' || !Number.isFinite(grid) || grid < 0 || grid > 36000)) return null;
    return { bpm: Number(bpm.toFixed(3)), start: Number(start.toFixed(4)), beats, enabled, grid: grid ?? null };
  }
  // Tap tempo: average of the recent intervals; a pause of 2 s starts over.
  function tapTempo(taps, now) {
    const recent = taps.length && now - taps[taps.length - 1] > 2000 ? [now] : [...taps, now].slice(-9);
    if (recent.length < 3) return { taps: recent, bpm: null };
    const interval = (recent[recent.length - 1] - recent[0]) / (recent.length - 1);
    const bpm = 60000 / interval;
    return { taps: recent, bpm: bpm >= 40 && bpm <= 250 ? Number(bpm.toFixed(1)) : null };
  }
  return Object.freeze({ detect, onsetEnvelope, snapToGrid, loopEnd, beatSeconds, cleanLoop, tapTempo, LOOP_BEATS, FPS });
});
