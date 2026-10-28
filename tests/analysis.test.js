'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const analysis = require('../src/shared/analysis');
const bpm = require('../src/shared/bpm');

const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} ≠ ${expected} ± ${tolerance}`);
function noise(seed = 7) { let random = seed; return () => { random = (random * 1103515245 + 12345) % 2147483648; return random / 2147483648 - 0.5; }; }
// Chords with four harmonics each, a soft attack and decay, tuned to A4 = `a4` Hz.
function progression(chords, { seconds = 2, repeats = 2, rate = 44100, a4 = 440 } = {}) {
  const length = Math.round(chords.length * repeats * seconds * rate), data = new Float32Array(length);
  for (let n = 0; n < chords.length * repeats; n++) {
    const from = Math.round(n * seconds * rate), size = Math.round(seconds * rate);
    for (const midi of chords[n % chords.length]) {
      const f = a4 * Math.pow(2, (midi - 69) / 12);
      for (let i = 0; i < size; i++) {
        const t = i / rate, envelope = Math.min(1, t / 0.02) * Math.exp(-t / 1.5) * 0.08;
        let value = 0;
        for (const [harmonic, gain] of [[1, 1], [2, 0.5], [3, 0.33], [4, 0.25]]) value += gain * Math.sin(2 * Math.PI * f * harmonic * t);
        data[from + i] += value * envelope;
      }
    }
  }
  return [data, data.slice()];
}
const C_MAJOR = [[48, 60, 64, 67], [41, 65, 69, 72], [43, 67, 71, 74], [48, 60, 64, 67]]; // C F G C
const A_MINOR = [[45, 69, 72, 76], [50, 62, 65, 69], [52, 64, 68, 71], [45, 69, 72, 76]]; // Am Dm E Am

test('início e fim do som ignoram o silêncio e o chiado, e o silêncio longo no meio é listado', () => {
  const rate = 44100, data = new Float32Array(rate * 12), hiss = noise();
  for (let i = 0; i < data.length; i++) data[i] = hiss() * 0.0006; // about -70 dBFS: silence for the audience
  for (const [from, to] of [[1, 4], [9, 11]]) for (let i = from * rate; i < to * rate; i++) data[i] += 0.3 * Math.sin(2 * Math.PI * 220 * i / rate);
  const bounds = analysis.soundBounds([data, data], rate);
  near(bounds.start, 1, 0.05, 'início');
  near(bounds.end, 11, 0.05, 'fim');
  assert.equal(bounds.gaps.length, 1);
  near(bounds.gaps[0][0], 4, 0.05, 'silêncio começa'); near(bounds.gaps[0][1], 9, 0.05, 'silêncio termina');
  assert.deepEqual(analysis.soundBounds([new Float32Array(rate)], rate), { start: 0, end: 0, gaps: [] });
});

for (const rate of [48000, 44100]) {
  test(`LUFS integrado: seno estéreo de 1 kHz a -23 dBFS mede -23 LUFS (EBU Tech 3341) a ${rate} Hz`, () => {
    const amplitude = Math.pow(10, -23 / 20), data = Float32Array.from({ length: rate * 10 }, (_, i) => amplitude * Math.sin(2 * Math.PI * 1000 * i / rate));
    near(analysis.loudness([data, data], rate), -23, 0.2, 'estéreo');
    near(analysis.loudness([data], rate), -23, 0.2, 'mono conta como dois canais');
  });
}
test('LUFS: silêncio ou trecho curto demais não inventa nível', () => {
  assert.equal(analysis.loudness([new Float32Array(48000 * 5)], 48000), null);
  assert.equal(analysis.loudness([new Float32Array(1000)], 48000), null);
});

for (const [name, chords, code] of [['Dó maior', C_MAJOR, '8B'], ['Lá menor', A_MINOR, '8A']]) {
  for (const a4 of [440, 432]) {
    test(`tom de ${name} (${code}) em progressão de acordes, afinação A=${a4} Hz`, async () => {
      const channels = progression(chords, { a4 });
      const chroma = await analysis.chromagram(channels, 44100);
      const key = analysis.keyBetween(chroma, 0, 999);
      assert.equal(key.code, code, `detectado ${key.code} (${analysis.keyName(key.code)})`);
      assert.ok(key.confidence > 0.2, `confiança ${key.confidence}`);
      if (a4 === 432) near(chroma.tuning, -0.318, 0.08, 'afinação estimada em semitons');
    });
  }
}

test('roda de Camelot: códigos, nomes da equipe, cores e combinações', () => {
  assert.equal(analysis.CAMELOT_CODES.length, 24);
  const codes = new Set();
  for (let tonic = 0; tonic < 12; tonic++) for (const mode of ['A', 'B']) codes.add(analysis.camelot(tonic, mode));
  assert.equal(codes.size, 24);
  assert.deepEqual([analysis.camelot(0, 'B'), analysis.camelot(9, 'A'), analysis.camelot(6, 'A'), analysis.camelot(11, 'B'), analysis.camelot(3, 'B'), analysis.camelot(1, 'A')], ['8B', '8A', '11A', '1B', '5B', '12A']);
  assert.deepEqual([analysis.keyName('8A'), analysis.keyName('12A'), analysis.keyName('2B')], ['Lá menor', 'Ré♭ menor', 'Fá# maior']);
  assert.deepEqual([analysis.keyHue('12B'), analysis.keyHue('1A'), analysis.keyHue('6B')], [180, 150, 0]);
  for (const [a, b, expected] of [['8A', '8A', true], ['8A', '8B', true], ['8A', '9A', true], ['8A', '7A', true], ['12A', '1A', true], ['8A', '9B', false], ['8A', '10A', false], ['3B', '9B', false]])
    assert.equal(analysis.compatible(a, b), expected, `${a} × ${b}`);
});

test('análise completa: silêncio inicial, BPM pela grade e tom; o resultado passa pela validação', async () => {
  const rate = 22050, beat = 60 / 120, data = new Float32Array(rate * 12), hiss = noise(3);
  for (let i = 0; i < data.length; i++) data[i] = 0;
  for (let time = 1.5; time < 12; time += beat) {
    const start = Math.round(time * rate);
    for (let i = 0; i < rate * 0.12 && start + i < data.length; i++) data[start + i] += Math.sin(2 * Math.PI * 55 * i / rate) * Math.exp(-i / (rate * 0.04)) * 0.8;
    const hat = Math.round((time + beat / 2) * rate);
    for (let i = 0; i < rate * 0.02 && hat + i < data.length; i++) data[hat + i] += hiss() * Math.exp(-i / (rate * 0.004)) * 0.3;
  }
  let pauses = 0;
  const result = await analysis.analyze([data], rate, { detectBpm: bpm.detect, idle: async () => { pauses++; } });
  near(result.start, 1.5, 0.06, 'início do som');
  near(result.duration, 12, 0.001, 'duração');
  near(result.bpm, 120, 0.05, 'BPM');
  assert.ok(pauses >= 3, 'devolve o controle à tela entre as etapas');
  assert.deepEqual(analysis.cleanAnalysis(result), result);
});

test('validação descarta análise malformada ou de outra versão', () => {
  const good = { v: analysis.VERSION, duration: 200, start: 0.4, end: 198.25, gaps: [[50, 55], 'x', [9, 3]], lufs: -12.34, bpm: 120.004, bpmConfidence: 0.71, grid: 0.25, key: { code: '8A', confidence: 0.9 }, keyStart: { code: '13A', confidence: 1 }, keyEnd: null };
  assert.deepEqual(analysis.cleanAnalysis(good), { v: analysis.VERSION, duration: 200, start: 0.4, end: 198.25, gaps: [[50, 55]], lufs: -12.3, bpm: 120, bpmConfidence: 0.71, grid: 0.25, wave: null, key: { code: '8A', confidence: 0.9 }, keyStart: null, keyEnd: null });
  for (const bad of [null, [], { ...good, v: 0 }, { ...good, end: 300 }, { ...good, start: 199, end: 198 }, { ...good, duration: 'x' }]) assert.equal(analysis.cleanAnalysis(bad), null);
  assert.equal(analysis.cleanAnalysis({ ...good, bpm: 999 }).grid, null, 'sem BPM, sem grade');
});

test('forma de onda: 400 pontos, do começo ao fim, normalizada pelo pico e com a raiz que realça o baixo', () => {
  const rate = 8000, seconds = 10, loud = new Float32Array(rate * seconds), quiet = new Float32Array(rate * seconds);
  for (let i = 0; i < loud.length; i++) { const t = i / rate; const level = t < 5 ? 0.8 : 0.2; loud[i] = Math.sin(2 * Math.PI * 220 * t) * level; quiet[i] = loud[i] * 0.25; }
  const text = analysis.waveform([loud]);
  assert.equal(text.length, analysis.WAVE_POINTS);
  const values = analysis.decodeWave(text);
  assert.equal(values.length, 400);
  assert.ok(values.every(value => value >= 0 && value <= 1));
  assert.equal(Math.max(...values), 1, 'o ponto mais alto vale 1');
  const first = values.slice(0, 190).reduce((sum, value) => sum + value, 0) / 190, second = values.slice(210).reduce((sum, value) => sum + value, 0) / 190;
  assert.ok(Math.abs(first - 1) < 0.03, `a primeira metade, a 0,8, fica no topo: ${first}`);
  assert.ok(Math.abs(second - Math.sqrt(0.25)) < 0.03, `a segunda, a 0,2, vale a raiz de 0,25: ${second}`);
  assert.equal(analysis.waveform([quiet]), text, 'o volume do arquivo não muda o desenho: é normalizado pelo pico');
});

test('forma de onda de silêncio e de trecho curto não quebra', () => {
  assert.equal(analysis.waveform([new Float32Array(48000)]), 'A'.repeat(400));
  const short = analysis.waveform([Float32Array.from({ length: 50 }, (_, i) => Math.sin(i))]);
  assert.equal(short.length, 400);
  assert.equal(analysis.decodeWave('curto'), null);
  assert.equal(analysis.decodeWave(null), null);
});

test('forma de onda inválida na análise é descartada sem derrubar o resto', () => {
  const base = { v: analysis.VERSION, duration: 200, start: 0.4, end: 198, gaps: [], lufs: -12, bpm: null, bpmConfidence: 0, grid: null, key: null, keyStart: null, keyEnd: null };
  const good = analysis.waveform([Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i / 7))]);
  assert.equal(analysis.cleanAnalysis({ ...base, wave: good }).wave, good);
  for (const wave of ['', 'curto', good.slice(1), good + 'A', '!'.repeat(400), 42, null]) assert.equal(analysis.cleanAnalysis({ ...base, wave }).wave, null);
  assert.equal(analysis.cleanAnalysis({ ...base, wave: 'x' }).lufs, -12);
});
