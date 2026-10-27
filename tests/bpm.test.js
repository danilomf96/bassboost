'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const bpm = require('../src/shared/bpm');

// Synthetic track: kick on every beat, hi-hat on the off-beats, a little noise.
function track(tempo, seconds, { offset = 0.137, rate = 22050, seed = 7 } = {}) {
  const data = new Float32Array(Math.round(rate * seconds));
  let random = seed;
  const noise = () => { random = (random * 1103515245 + 12345) % 2147483648; return random / 2147483648 - 0.5; };
  for (let i = 0; i < data.length; i++) data[i] = noise() * 0.02;
  const beat = 60 / tempo;
  for (let time = offset; time < seconds; time += beat) {
    const start = Math.round(time * rate);
    for (let i = 0; i < rate * 0.12 && start + i < data.length; i++) data[start + i] += Math.sin(2 * Math.PI * 55 * i / rate) * Math.exp(-i / (rate * 0.04)) * 0.8;
    const hat = Math.round((time + beat / 2) * rate);
    for (let i = 0; i < rate * 0.02 && hat + i < data.length; i++) data[hat + i] += noise() * Math.exp(-i / (rate * 0.004)) * 0.3;
  }
  return [data];
}
const beatDistance = (a, b, tempo) => { const beat = 60 / tempo, d = Math.abs(a - b) % beat; return Math.min(d, beat - d); };

for (const tempo of [128, 120, 93.5, 174, 85]) {
  test(`detecta ${tempo} BPM e a grade dos tempos`, () => {
    const result = bpm.detect(track(tempo, 40), 22050);
    assert.ok(result, 'resultado');
    assert.ok(Math.abs(result.bpm - tempo) <= 0.05, `BPM ${result.bpm} ≠ ${tempo}`);
    assert.ok(beatDistance(result.offset, 0.137, tempo) < 0.012, `grade deslocada: ${result.offset}`);
    assert.ok(result.confidence > 0.2, `confiança ${result.confidence}`);
  });
}

test('silêncio ou trecho curto demais não inventa BPM', () => {
  assert.equal(bpm.detect([new Float32Array(22050 * 10)], 22050), null);
  assert.equal(bpm.detect(track(128, 3), 22050), null);
  assert.equal(bpm.detect([], 22050), null);
});

test('loop: fim calculado pelo BPM, ajuste à grade e validação', () => {
  assert.equal(bpm.loopEnd({ start: 4, beats: 16, bpm: 128 }), 11.5);
  assert.ok(Math.abs(bpm.snapToGrid(4.03, 128, 0.137) - (0.137 + 8 * 60 / 128)) < 1e-9);
  assert.equal(bpm.snapToGrid(0.01, 128, 0.3), 0, 'nunca antes do início');
  assert.deepEqual(bpm.cleanLoop({ bpm: 128.0004, start: 4.00004, beats: 16, enabled: true }), { bpm: 128, start: 4, beats: 16, enabled: true, grid: null });
  for (const bad of [null, [], { bpm: 30, start: 4, beats: 16, enabled: true }, { bpm: 128, start: -1, beats: 16, enabled: true }, { bpm: 128, start: 4, beats: 12, enabled: true }, { bpm: 128, start: 4, beats: 16, enabled: 'sim' }, { bpm: 128, start: 4, beats: 16, enabled: true, grid: 'x' }])
    assert.equal(bpm.cleanLoop(bad), null, JSON.stringify(bad));
});

test('tap tempo: média dos toques e recomeço após pausa', () => {
  let state = { taps: [] };
  for (const time of [0, 500, 1000, 1500]) state = bpm.tapTempo(state.taps, time);
  assert.equal(state.bpm, 120);
  state = bpm.tapTempo(state.taps, 5000);
  assert.deepEqual([state.taps, state.bpm], [[5000], null]);
});
