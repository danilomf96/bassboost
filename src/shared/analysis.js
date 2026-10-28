(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BassBoostAnalysis = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Bumped when an algorithm changes: tracks analysed by an older version are analysed again.
  // 2: guarda também a forma de onda (400 pontos). Uma análise da versão 1 é descartada e refeita em segundo plano.
  const VERSION = 2;
  const WAVE_POINTS = 400;
  const WAVE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; // 64 níveis, um caractere por ponto
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const round = (value, digits) => Number(value.toFixed(digits));

  // Where the music is: RMS of the mix in 50 ms windows. A window counts as sound above -60 dBFS and within 50 dB of the
  // loudest one (a hiss floor in a quiet intro does not). Silences of 4 s or more inside the music are listed too.
  function soundBounds(channels, sampleRate, { window = 0.05, minGap = 4 } = {}) {
    const length = channels[0].length, hop = Math.max(1, Math.round(sampleRate * window)), count = Math.ceil(length / hop);
    const level = new Float64Array(count);
    let loudest = -Infinity;
    for (let w = 0; w < count; w++) {
      const from = w * hop, to = Math.min(length, from + hop);
      let sum = 0;
      for (const channel of channels) for (let i = from; i < to; i++) sum += channel[i] * channel[i];
      level[w] = 10 * Math.log10(sum / ((to - from) * channels.length) + 1e-20);
      if (level[w] > loudest) loudest = level[w];
    }
    const threshold = Math.max(-60, loudest - 50), seconds = w => Math.min(length, w * hop) / sampleRate;
    let first = -1, last = -1;
    for (let w = 0; w < count; w++) if (level[w] >= threshold) { if (first < 0) first = w; last = w; }
    if (first < 0) return { start: 0, end: 0, gaps: [] };
    const gaps = [];
    for (let w = first, quiet = -1; w <= last; w++) {
      if (level[w] < threshold) { if (quiet < 0) quiet = w; }
      else if (quiet >= 0) {
        if (seconds(w) - seconds(quiet) >= minGap && gaps.length < 8) gaps.push([round(seconds(quiet), 3), round(seconds(w), 3)]);
        quiet = -1;
      }
    }
    return { start: round(seconds(first), 3), end: round(seconds(last + 1), 3), gaps };
  }

  // ITU-R BS.1770 integrated loudness (the LUFS of EBU R128): K-weighting, 400 ms blocks with 75% overlap, absolute gate at
  // -70 LUFS and relative gate 10 LU below. Filter design for any sample rate as in libebur128. Mono counts as dual-mono.
  // A generator that pauses every 10 s of audio, so analyze() can let the page breathe; loudness() runs it straight through.
  function loudness(channels, sampleRate) {
    const steps = loudnessSteps(channels, sampleRate);
    let next;
    do next = steps.next(); while (!next.done);
    return next.value;
  }
  function* loudnessSteps(channels, sampleRate) {
    let K = Math.tan(Math.PI * 1681.974450955533 / sampleRate), Q = 0.7071752369554196;
    const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Q + K * K;
    const b0 = (Vh + Vb * K / Q + K * K) / a0, b1 = 2 * (K * K - Vh) / a0, b2 = (Vh - Vb * K / Q + K * K) / a0;
    const a1 = 2 * (K * K - 1) / a0, a2 = (1 - K / Q + K * K) / a0;
    K = Math.tan(Math.PI * 38.13547087602444 / sampleRate); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K;
    const c1 = 2 * (K * K - 1) / a0, c2 = (1 - K / Q + K * K) / a0;
    const step = Math.round(sampleRate * 0.1), steps = Math.floor(channels[0].length / step);
    if (steps < 4) return null;
    const energy = new Float64Array(steps), weight = channels.length === 1 ? 2 : 1;
    for (const channel of channels) {
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
      for (let s = 0, i = 0; s < steps; s++) {
        let sum = 0;
        for (const end = i + step; i < end; i++) {
          const x = channel[i];
          const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; // high shelf (head)
          const z = y - 2 * y1 + y2 - c1 * z1 - c2 * z2; // high-pass (RLB)
          x2 = x1; x1 = x; y2 = y1; y1 = y; z2 = z1; z1 = z;
          sum += z * z;
        }
        energy[s] += sum / step * weight;
        if (s % 100 === 99) yield;
      }
    }
    const blocks = [];
    for (let s = 0; s + 4 <= steps; s++) blocks.push((energy[s] + energy[s + 1] + energy[s + 2] + energy[s + 3]) / 4);
    const lufs = value => -0.691 + 10 * Math.log10(value);
    const gated = threshold => {
      let sum = 0, count = 0;
      for (const value of blocks) if (value > 0 && lufs(value) > threshold) { sum += value; count++; }
      return count ? sum / count : 0;
    };
    const absolute = gated(-70);
    if (!absolute) return null;
    const result = gated(Math.max(-70, lufs(absolute) - 10));
    return result ? round(lufs(result), 1) : null;
  }

  // Radix-2 FFT in place (forward).
  function makeFft(size) {
    const rev = new Uint32Array(size), cos = new Float64Array(size / 2), sin = new Float64Array(size / 2);
    for (let i = 0, bits = Math.log2(size); i < size; i++) { let r = 0; for (let b = 0, x = i; b < bits; b++, x >>= 1) r = (r << 1) | (x & 1); rev[i] = r; }
    for (let i = 0; i < size / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / size); sin[i] = -Math.sin(2 * Math.PI * i / size); }
    return (re, im) => {
      for (let i = 0; i < size; i++) {
        const j = rev[i];
        if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
      }
      for (let half = 1; half < size; half <<= 1) {
        const stride = size / (half * 2);
        for (let start = 0; start < size; start += half * 2) {
          for (let k = 0; k < half; k++) {
            const c = cos[k * stride], s = sin[k * stride], a = start + k, b = a + half;
            const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
            re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          }
        }
      }
    };
  }

  // Mix of left and right, low-passed at 2.5 kHz (31-tap Blackman windowed sinc) and decimated to about 11 kHz:
  // the key only needs 55 Hz to 2 kHz.
  async function decimate(channels, sampleRate, idle) {
    const factor = Math.max(1, Math.floor(sampleRate / 11025)), taps = 31, half = 15, cutoff = 2500 / sampleRate;
    const h = new Float64Array(taps);
    let sum = 0;
    for (let i = 0; i < taps; i++) {
      const n = i - half, sinc = n ? Math.sin(2 * Math.PI * cutoff * n) / (Math.PI * n) : 2 * cutoff;
      h[i] = sinc * (0.42 - 0.5 * Math.cos(2 * Math.PI * i / (taps - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (taps - 1)));
      sum += h[i];
    }
    for (let i = 0; i < taps; i++) h[i] /= sum * 2; // unity gain on the average of the two sides
    const left = channels[0], right = channels[1] || channels[0], input = left.length;
    const out = new Float32Array(Math.floor(input / factor));
    for (let m = 0; m < out.length; m++) {
      let value = 0;
      for (let i = 0, j = m * factor - half; i < taps; i++, j++) if (j >= 0 && j < input) value += h[i] * (left[j] + right[j]);
      out[m] = value;
      if (m % 262144 === 262143) await idle();
    }
    return { samples: out, rate: sampleRate / factor };
  }

  // Pitch-class profile per frame (Hann, 4096 samples at ~11 kHz: 2.7 Hz bins, 55 Hz–2 kHz). The tuning is estimated first
  // from the spectral peaks, so music tuned to A=432 Hz still lands on its notes.
  const FRAME = 4096, HOP = 2048;
  async function chromagram(channels, sampleRate, idle = async () => {}) {
    const { samples, rate } = await decimate(channels, sampleRate, idle);
    const binHz = rate / FRAME, low = Math.ceil(55 / binHz), high = Math.min(FRAME / 2 - 1, Math.floor(2000 / binHz));
    const fft = makeFft(FRAME), re = new Float64Array(FRAME), im = new Float64Array(FRAME);
    const hann = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / FRAME));
    const spectra = [];
    let sumSin = 0, sumCos = 0;
    for (let start = 0; start + FRAME <= samples.length; start += HOP) {
      for (let i = 0; i < FRAME; i++) { re[i] = samples[start + i] * hann[i]; im[i] = 0; }
      fft(re, im);
      const mags = new Float32Array(high - low + 1);
      let peak = 0;
      for (let k = low; k <= high; k++) { const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]); mags[k - low] = m; if (m > peak) peak = m; }
      for (let k = 1; k < mags.length - 1; k++) {
        const m = mags[k];
        if (m < peak * 0.1 || m <= mags[k - 1] || m <= mags[k + 1]) continue;
        const curve = mags[k - 1] - 2 * m + mags[k + 1], delta = curve ? 0.5 * (mags[k - 1] - mags[k + 1]) / curve : 0;
        const pitch = 69 + 12 * Math.log2((k + low + delta) * binHz / 440), angle = 2 * Math.PI * (pitch - Math.round(pitch));
        sumSin += m * Math.sin(angle); sumCos += m * Math.cos(angle);
      }
      spectra.push(mags);
      if (spectra.length % 64 === 0) await idle();
    }
    const tuning = Math.atan2(sumSin, sumCos) / (2 * Math.PI); // semitones from A=440 (A=432 Hz is about -0.32)
    const classes = new Uint8Array(high - low + 1);
    for (let k = low; k <= high; k++) classes[k - low] = ((Math.round(69 + 12 * Math.log2(k * binHz / 440) - tuning) % 12) + 12) % 12;
    const energies = spectra.map(mags => mags.reduce((sum, m) => sum + m, 0)), loudest = Math.max(0, ...energies);
    const frames = [];
    spectra.forEach((mags, f) => {
      if (!(energies[f] > loudest * 1e-3)) return; // near-silent frame
      const chroma = new Float64Array(12);
      for (let k = 0; k < mags.length; k++) chroma[classes[k]] += mags[k] / energies[f];
      frames.push({ time: (f * HOP + FRAME / 2) / rate, chroma });
    });
    return { frames, tuning: round(tuning, 3) };
  }

  // Krumhansl–Kessler key profiles (tonic first), compared to the chroma by correlation.
  const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function correlation(chroma, profile, tonic) {
    let meanA = 0, meanB = 0;
    for (let c = 0; c < 12; c++) { meanA += chroma[c] / 12; meanB += profile[c] / 12; }
    let cov = 0, varA = 0, varB = 0;
    for (let c = 0; c < 12; c++) {
      const a = chroma[c] - meanA, b = profile[(c - tonic + 12) % 12] - meanB;
      cov += a * b; varA += a * a; varB += b * b;
    }
    return varA && varB ? cov / Math.sqrt(varA * varB) : 0;
  }
  // Camelot wheel: majors are B (C = 8B), minors are A and share the number of their relative major (Am = 8A).
  function camelot(tonic, mode) {
    const major = mode === 'B' ? tonic : (tonic + 3) % 12;
    return `${(major * 7 % 12 + 7) % 12 + 1}${mode}`;
  }
  const CAMELOT_CODES = Object.freeze(['A', 'B'].flatMap(letter => Array.from({ length: 12 }, (_, i) => `${i + 1}${letter}`)));
  // Names as on the wheel used by the team.
  const NAMES = Object.freeze({
    '1A': 'Lá♭ menor', '2A': 'Mi♭ menor', '3A': 'Si♭ menor', '4A': 'Fá menor', '5A': 'Dó menor', '6A': 'Sol menor',
    '7A': 'Ré menor', '8A': 'Lá menor', '9A': 'Mi menor', '10A': 'Si menor', '11A': 'Fá# menor', '12A': 'Ré♭ menor',
    '1B': 'Si maior', '2B': 'Fá# maior', '3B': 'Ré♭ maior', '4B': 'Lá♭ maior', '5B': 'Mi♭ maior', '6B': 'Si♭ maior',
    '7B': 'Fá maior', '8B': 'Dó maior', '9B': 'Sol maior', '10B': 'Ré maior', '11B': 'Lá maior', '12B': 'Mi maior'
  });
  const parse = code => ({ number: Number(code.slice(0, -1)), letter: code.slice(-1) });
  // Mixes well: the same code, one step around the wheel, or the relative major/minor (same number).
  function compatible(a, b) {
    const x = parse(a), y = parse(b), step = Math.abs(x.number - y.number);
    return x.number === y.number || (x.letter === y.letter && (step === 1 || step === 11));
  }
  // The wheel's colours: 12 is cyan, each step clockwise turns the hue 30°.
  const keyHue = code => (180 - 30 * (parse(code).number % 12) + 360) % 360;
  // Confidence: how far the best key is above the best one that would not mix with it (the relative major/minor is not a rival).
  function keyOf(chroma) {
    if (!(chroma.reduce((sum, value) => sum + value, 0) > 0)) return null;
    const scores = [];
    for (let tonic = 0; tonic < 12; tonic++) {
      scores.push({ code: camelot(tonic, 'B'), r: correlation(chroma, MAJOR, tonic) });
      scores.push({ code: camelot(tonic, 'A'), r: correlation(chroma, MINOR, tonic) });
    }
    scores.sort((a, b) => b.r - a.r);
    const best = scores[0], rival = scores.find(item => !compatible(item.code, best.code));
    return { code: best.code, confidence: round(clamp((best.r - rival.r) / 0.3, 0, 1), 2) };
  }
  function keyBetween(chroma, from, to) {
    const sum = new Float64Array(12);
    let count = 0;
    for (const frame of chroma.frames) if (frame.time >= from && frame.time <= to) { for (let c = 0; c < 12; c++) sum[c] += frame.chroma[c]; count++; }
    return count >= 8 ? keyOf(sum) : null; // at least ~1.5 s of music
  }

  // Forma de onda para a tela: o pico de cada trecho da música, de 0 a 63, na raiz quadrada (que mostra melhor as partes baixas), guardado
  // como texto de 400 caracteres, que cabe com folga no limite do IPC. Cada ponto cobre o mesmo pedaço da música, do começo ao fim.
  function waveform(channels) {
    const length = channels[0].length;
    const peaks = new Float32Array(WAVE_POINTS);
    let max = 0;
    for (let point = 0; point < WAVE_POINTS; point++) {
      const from = Math.floor(length * point / WAVE_POINTS), to = Math.max(from + 1, Math.floor(length * (point + 1) / WAVE_POINTS));
      let peak = 0;
      for (const channel of channels) for (let i = from; i < to && i < length; i++) { const value = Math.abs(channel[i]); if (value > peak) peak = value; }
      peaks[point] = peak;
      if (peak > max) max = peak;
    }
    let text = '';
    for (const peak of peaks) text += WAVE_ALPHABET[max > 0 ? Math.round(63 * Math.sqrt(peak / max)) : 0];
    return text;
  }
  // O contrário, para desenhar: uma lista de 400 números de 0 a 1.
  const decodeWave = text => typeof text === 'string' && text.length === WAVE_POINTS ? Array.from(text, char => Math.max(0, WAVE_ALPHABET.indexOf(char)) / 63) : null;

  // Everything the mixing needs, once per track. idle() lets the page breathe between the heavy steps.
  async function analyze(channels, sampleRate, { detectBpm = null, idle = async () => {} } = {}) {
    const duration = channels[0].length / sampleRate;
    const bounds = soundBounds(channels, sampleRate); await idle();
    const steps = loudnessSteps(channels, sampleRate);
    let next;
    while (!(next = steps.next()).done) await idle();
    const lufs = next.value;
    const beat = detectBpm ? detectBpm(channels, sampleRate) : null; await idle();
    const chroma = await chromagram(channels, sampleRate, idle);
    const wave = waveform(channels); await idle();
    const { start, end } = bounds;
    return cleanAnalysis({
      v: VERSION, duration, ...bounds, lufs, bpm: beat?.bpm ?? null, bpmConfidence: beat?.confidence ?? 0, grid: beat?.offset ?? null, wave,
      key: keyBetween(chroma, start, end), keyStart: keyBetween(chroma, start, Math.min(end, start + 30)), keyEnd: keyBetween(chroma, Math.max(start, end - 30), end)
    });
  }

  // Validation for playlist.json and the IPC: anything malformed or from another version is dropped (it is analysed again).
  function cleanAnalysis(raw) {
    if (!object(raw) || raw.v !== VERSION) return null;
    const time = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 36000 ? round(value, 3) : null;
    const unit = value => typeof value === 'number' && Number.isFinite(value) ? round(clamp(value, 0, 1), 2) : 0;
    const key = value => object(value) && CAMELOT_CODES.includes(value.code) ? { code: value.code, confidence: unit(value.confidence) } : null;
    const duration = time(raw.duration), start = time(raw.start), end = time(raw.end);
    if (duration === null || start === null || end === null || end < start || end > duration + 0.1) return null;
    const gaps = (Array.isArray(raw.gaps) ? raw.gaps : []).slice(0, 8)
      .map(gap => Array.isArray(gap) && gap.length === 2 ? [time(gap[0]), time(gap[1])] : null)
      .filter(gap => gap && gap[0] !== null && gap[1] !== null && gap[1] > gap[0]);
    const lufs = typeof raw.lufs === 'number' && Number.isFinite(raw.lufs) && raw.lufs >= -70 && raw.lufs <= 10 ? round(raw.lufs, 1) : null;
    const bpm = typeof raw.bpm === 'number' && Number.isFinite(raw.bpm) && raw.bpm >= 40 && raw.bpm <= 250 ? round(raw.bpm, 2) : null;
    return { v: VERSION, duration, start, end, gaps, lufs, bpm, bpmConfidence: bpm === null ? 0 : unit(raw.bpmConfidence), grid: bpm === null ? null : time(raw.grid),
      wave: typeof raw.wave === 'string' && raw.wave.length === WAVE_POINTS && [...raw.wave].every(char => WAVE_ALPHABET.includes(char)) ? raw.wave : null,
      key: key(raw.key), keyStart: key(raw.keyStart), keyEnd: key(raw.keyEnd) };
  }

  return Object.freeze({ VERSION, WAVE_POINTS, CAMELOT_CODES, analyze, waveform, decodeWave, soundBounds, loudness, chromagram, keyOf, keyBetween, camelot, compatible, keyHue, keyName: code => NAMES[code] || '', cleanAnalysis });
});
