'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mix = require('../src/shared/mix-math');

test('crossfader no centro deixa os dois decks a 100%, então não muda o som de quem toca sozinho', () => {
  assert.deepEqual(mix.crossfaderGains(0.5), { a: 1, b: 1 });
});

test('crossfader nos extremos corta o outro lado por inteiro', () => {
  assert.deepEqual(mix.crossfaderGains(0), { a: 1, b: 0 });
  assert.deepEqual(mix.crossfaderGains(1), { a: 0, b: 1 });
});

test('crossfader: o lado de maior ganho fica a 100% e o outro desce em cosseno e seno', () => {
  for (let x = 0; x <= 1; x += 0.05) {
    const { a, b } = mix.crossfaderGains(x);
    const rising = x < 0.5 ? b : a, falling = x < 0.5 ? a : b;
    assert.equal(falling, 1, 'o lado de maior ganho fica a 100%');
    assert.ok(rising >= 0 && rising <= 1);
  }
  assert.ok(Math.abs(mix.crossfaderGains(0.75).a - Math.cos(Math.PI / 4)) < 1e-12);
  assert.ok(Math.abs(mix.crossfaderGains(0.25).b - Math.sin(Math.PI / 4)) < 1e-12);
});

test('crossfader é simétrico e monotônico', () => {
  for (let x = 0; x <= 0.5; x += 0.1) {
    const left = mix.crossfaderGains(x), right = mix.crossfaderGains(1 - x);
    assert.ok(Math.abs(left.a - right.b) < 1e-12 && Math.abs(left.b - right.a) < 1e-12, `simetria em ${x}`);
  }
  let previous = 1;
  for (let x = 0.5; x <= 1; x += 0.05) { const { a } = mix.crossfaderGains(x); assert.ok(a <= previous + 1e-12); previous = a; }
});

test('crossfader com posição inválida ou fora da faixa fica no centro ou no extremo', () => {
  assert.deepEqual(mix.crossfaderGains(NaN), { a: 1, b: 1 });
  assert.deepEqual(mix.crossfaderGains(undefined), { a: 1, b: 1 });
  assert.deepEqual(mix.crossfaderGains(-3), { a: 1, b: 0 });
  assert.deepEqual(mix.crossfaderGains(9), { a: 0, b: 1 });
});

test('EQ: faixa de -24 a +6 dB, valor inválido vale 0 e o kill corta a banda', () => {
  assert.equal(mix.clampEqDb(-40), -24);
  assert.equal(mix.clampEqDb(20), 6);
  assert.equal(mix.clampEqDb(-3.5), -3.5);
  assert.equal(mix.clampEqDb(NaN), 0);
  assert.equal(mix.eqBandDb(4, true), mix.KILL_DB);
  assert.equal(mix.eqBandDb(4), 4);
  assert.ok(mix.dbToGain(mix.KILL_DB) <= 0.001 + 1e-12);
  assert.equal(mix.dbToGain(0), 1);
  assert.ok(Math.abs(mix.dbToGain(6) - 1.9953) < 1e-3);
});

test('as três bandas do EQ são grave, médio e agudo, em ordem de frequência', () => {
  assert.deepEqual(mix.EQ_BANDS.map(band => band.id), ['low', 'mid', 'high']);
  const frequencies = mix.EQ_BANDS.map(band => band.frequency);
  assert.deepEqual([...frequencies].sort((a, b) => a - b), frequencies);
  assert.ok(Object.isFrozen(mix.EQ_BANDS) && Object.isFrozen(mix.EQ_BANDS[0]));
});

test('ganho automático leva a música ao alvo, com limite de 6 dB para os dois lados', () => {
  assert.equal(mix.trimDb(-18, -14), 4);
  assert.equal(mix.trimDb(-9.1, -14), -4.9);
  assert.equal(mix.trimDb(-14, -14), 0);
  assert.equal(mix.trimDb(-30, -14), 6, 'música muito baixa sobe só até o limite');
  assert.equal(mix.trimDb(-3, -14), -6, 'música muito alta desce só até o limite');
  assert.equal(mix.trimDb(-20, -14, 3), 3);
});

test('ganho automático sem LUFS medido ou com valor inválido não mexe no volume', () => {
  for (const lufs of [null, undefined, NaN, Infinity, '-10']) assert.equal(mix.trimDb(lufs, -14), 0);
  assert.equal(mix.trimDb(-10, NaN), 0);
  assert.ok(Object.is(mix.trimDb(-14, -14), 0), 'zero positivo, não -0');
  assert.equal(mix.trimDb(-10), -4, 'sem alvo vale o padrão de -14 LUFS');
});

test('os alvos de LUFS oferecidos incluem o padrão e estão em ordem', () => {
  assert.ok(mix.LUFS_TARGETS.includes(mix.DEFAULT_LUFS_TARGET));
  assert.deepEqual([...mix.LUFS_TARGETS].sort((a, b) => a - b), [...mix.LUFS_TARGETS]);
  assert.ok(Object.isFrozen(mix.LUFS_TARGETS));
});
