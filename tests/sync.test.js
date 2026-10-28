'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sync = require('../src/shared/sync');

const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message || ''} esperava ${expected}, veio ${actual}`);
// Tempo de parede em que cai a próxima batida de um deck, a partir de agora.
const untilBeat = deck => (1 - sync.beatPhase(deck.time, deck.bpm, deck.grid)) * 60 / (deck.bpm * deck.rate);

test('fase da batida: 0 em cima do tempo, cresce até 1 e volta, também antes do início do grid', () => {
  assert.equal(sync.beatPhase(0.25, 120, 0.25), 0);
  near(sync.beatPhase(0.5, 120, 0.25), 0.5, 1e-12);
  near(sync.beatPhase(0.74, 120, 0.25), 0.98, 1e-12);
  near(sync.beatPhase(0.75, 120, 0.25), 0, 1e-9);
  near(sync.beatPhase(0, 120, 0.25), 0.5, 1e-12, 'antes do grid a fase continua para trás');
  for (const time of [0, 3.3, 71.9, 400]) { const phase = sync.beatPhase(time, 127.3, 0.41); assert.ok(phase >= 0 && phase < 1); }
});

test('só serve para sincronizar a análise com BPM, início da batida e confiança mínima', () => {
  const good = { bpm: 120, grid: 0.1, bpmConfidence: 0.6 };
  assert.equal(sync.usable(good), true);
  for (const bad of [null, undefined, {}, { ...good, bpm: null }, { ...good, grid: null }, { ...good, bpmConfidence: 0.1 }, { ...good, bpm: 0 }, { ...good, bpmConfidence: undefined }]) assert.equal(sync.usable(bad), false);
  assert.equal(sync.usable({ ...good, bpmConfidence: sync.MIN_CONFIDENCE }), true);
});

test('andamento: o seguidor acelera ou desacelera até o BPM do outro, dentro de 8%', () => {
  const faster = sync.matchRate(120, 126), slower = sync.matchRate(126, 120);
  near(faster.rate, 1.05, 1e-12); assert.equal(faster.factor, 1);
  near(slower.rate, 120 / 126, 1e-12);
  near(sync.matchRate(120, 120).rate, 1, 1e-12);
  assert.ok(sync.matchRate(100, 108) && Math.abs(sync.matchRate(100, 108).rate - 1.08) < 1e-12, '8% exatos ainda valem');
  assert.equal(sync.matchRate(100, 109), null, 'mais de 8% não vale');
});

test('andamento: música medida em tempo dobrado ou pela metade casa com a outra sem ajuste absurdo', () => {
  const doubled = sync.matchRate(125, 62); // 125 contra 62: o seguidor está em tempo dobrado
  assert.equal(doubled.factor, 2);
  near(doubled.rate * 125, 62 * 2, 1e-9);
  const halved = sync.matchRate(64, 128);
  assert.equal(halved.factor, 0.5, '64 contra 128: o seguidor está pela metade');
  near(halved.rate, 1, 1e-12);
  assert.equal(sync.matchRate(120, 90), null, '120 e 90 não são o mesmo andamento nem em dobro ou metade');
});

test('andamento: BPM inválido não casa com nada', () => {
  for (const [a, b] of [[0, 120], [120, 0], [NaN, 120], [120, undefined], [-1, 120]]) assert.equal(sync.matchRate(a, b), null);
});

test('fase: com o seguidor atrasado ele anda para a frente, e adiantado ele volta, sempre menos de meia batida', () => {
  const master = { time: 10.0, bpm: 120, grid: 0, rate: 1 }; // batida a cada 0,5 s; em 10,0 está em cima do tempo
  const late = { time: 20.1, bpm: 120, grid: 0, rate: 1 }; // 0,1 s depois do tempo: a próxima chega 0,4 s adiante
  const early = { time: 20.4, bpm: 120, grid: 0, rate: 1 }; // 0,4 s depois do tempo: faltam 0,1 s
  const nearBack = sync.phaseShift(master, late);
  near(nearBack, -0.1, 1e-9, 'passou 0,1 s do tempo: volta 0,1 s');
  near(sync.phaseShift(master, early), 0.1, 1e-9, 'falta 0,1 s para o tempo: anda 0,1 s');
  for (const deck of [late, early]) assert.ok(Math.abs(sync.phaseShift(master, deck)) <= 0.25 + 1e-9);
});

test('fase: depois de aplicar o deslocamento as próximas batidas caem juntas, com qualquer BPM, grid e velocidade', () => {
  let seed = 11;
  const random = (min, max) => { seed = (seed * 1103515245 + 12345) % 2147483648; return min + seed / 2147483648 * (max - min); };
  for (let i = 0; i < 300; i++) {
    const master = { time: random(0, 300), bpm: random(80, 170), grid: random(0, 0.6), rate: random(0.93, 1.07) };
    const follower = { time: random(0, 300), bpm: random(80, 170), grid: random(0, 0.6), rate: random(0.93, 1.07) };
    const shift = sync.phaseShift(master, follower);
    assert.ok(Math.abs(shift) <= 0.5 * 60 / follower.bpm + 1e-9, 'menos de meia batida do seguidor');
    const aligned = { ...follower, time: follower.time + shift };
    const gap = Math.abs(untilBeat(aligned) - untilBeat(master));
    const period = 60 / (follower.bpm * follower.rate);
    near(Math.min(gap, period - gap), 0, 1e-9, `caso ${i}: as batidas coincidem módulo o período do seguidor`);
  }
});

test('fase: já alinhado não mexe, e o deslocamento não depende de quanto tempo de parede passou', () => {
  const deck = { time: 33.7, bpm: 128, grid: 0.2, rate: 1.02 };
  near(sync.phaseShift(deck, deck), 0, 1e-12);
  const master = { time: 5, bpm: 120, grid: 0.1, rate: 1 }, follower = { time: 9.3, bpm: 126, grid: 0.3, rate: 120 / 126 };
  // os dois andam juntos na mesma proporção de parede: depois de 2 s o desalinhamento é o mesmo
  const later = { master: { ...master, time: master.time + 2 * master.rate }, follower: { ...follower, time: follower.time + 2 * follower.rate } };
  near(sync.phaseShift(later.master, later.follower), sync.phaseShift(master, follower), 1e-9);
});

test('constantes expostas: alcance de 8%, confiança mínima e os fatores de tempo', () => {
  assert.equal(sync.MAX_TEMPO_PCT, 8);
  assert.equal(sync.MIN_CONFIDENCE, 0.25);
  assert.deepEqual([...sync.TEMPO_FACTORS], [1, 2, 0.5]);
  assert.ok(Object.isFrozen(sync) && Object.isFrozen(sync.TEMPO_FACTORS));
});
