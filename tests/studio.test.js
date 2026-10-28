'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const studio = require('../src/shared/studio');

const ID_A = '11111111-1111-1111-1111-111111111111', ID_B = '22222222-2222-2222-2222-222222222222';
const layer = (extra = {}) => ({ id: ID_A, playing: true, time: 10, rate: 1, opacity: 1, ...extra });
const frame = (extra = {}) => ({ layers: [layer(), layer({ id: ID_B, opacity: 0, playing: false, time: 0 })], cover: 'live', delay: 0.1, sentAt: 1000, ...extra });

test('quadro válido passa como está e o inválido é recusado', () => {
  assert.deepEqual(studio.cleanFrame(frame()), frame());
  for (const bad of [null, undefined, 'x', 42, {}, { layers: [] }, { layers: [layer()] }, { layers: [layer(), layer(), layer()] }, { layers: 'ab' }]) assert.equal(studio.cleanFrame(bad), null);
});

test('quadro: id fora do formato, números absurdos e cobertura desconhecida são corrigidos, nunca repassados', () => {
  const dirty = studio.cleanFrame({
    layers: [{ id: '../../etc/passwd', playing: 'sim', time: -5, rate: 99, opacity: 3 }, { id: ID_B, playing: true, time: NaN, rate: 0, opacity: -1 }],
    cover: 'vermelho', delay: 50, sentAt: Infinity, extra: 'ignorado'
  });
  assert.deepEqual(dirty, {
    layers: [{ id: '', playing: false, time: 0, rate: 4, opacity: 1 }, { id: ID_B, playing: true, time: 0, rate: 0.25, opacity: 0 }],
    cover: 'live', delay: 2, sentAt: 0
  });
  assert.equal(Object.hasOwn(dirty, 'extra'), false);
});

test('as três coberturas existem e são imutáveis', () => {
  assert.deepEqual([...studio.COVERS], ['live', 'black', 'standby']);
  assert.ok(Object.isFrozen(studio.COVERS));
  for (const cover of studio.COVERS) assert.equal(studio.cleanFrame(frame({ cover })).cover, cover);
});

test('plano: camada tocando e no tempo certo não faz nada além de manter a velocidade', () => {
  const plan = studio.planLayer({ now: 1000, sentAt: 1000, layer: layer({ time: 10 }), delay: 0, video: { time: 10, readyState: 4 } });
  assert.deepEqual(plan, { play: true, seek: null, rate: 1 });
});

test('plano: o tempo esperado anda com o que passou desde o envio e desconta o atraso do som', () => {
  // 200 ms depois do envio, com 100 ms de atraso: espera 10 + 0,2 - 0,1 = 10,1 s
  const plan = studio.planLayer({ now: 1200, sentAt: 1000, layer: layer({ time: 10 }), delay: 0.1, video: { time: 10.1, readyState: 4 } });
  assert.equal(plan.seek, null);
  assert.ok(Math.abs(plan.rate - 1) < 1e-9);
  const rate2 = studio.planLayer({ now: 1500, sentAt: 1000, layer: layer({ time: 10, rate: 2 }), delay: 0, video: { time: 11, readyState: 4 } });
  assert.equal(rate2.seek, null, 'a 2x, meio segundo vale um segundo de vídeo');
  assert.ok(Math.abs(rate2.rate - 2) < 1e-9);
});

test('plano: desvio pequeno é corrigido pela velocidade, no sentido certo e com limite', () => {
  const behind = studio.planLayer({ now: 1000, sentAt: 1000, layer: layer({ time: 10 }), delay: 0, video: { time: 9.9, readyState: 4 } });
  assert.equal(behind.seek, null);
  assert.ok(behind.rate > 1 && behind.rate <= 1.05, 'imagem atrasada: acelera um pouco');
  const ahead = studio.planLayer({ now: 1000, sentAt: 1000, layer: layer({ time: 10 }), delay: 0, video: { time: 10.2, readyState: 4 } });
  assert.ok(ahead.rate < 1 && ahead.rate >= 0.95, 'imagem adiantada: desacelera um pouco');
  const edge = studio.planLayer({ now: 1000, sentAt: 1000, layer: layer({ time: 10 }), delay: 0, video: { time: 10.29, readyState: 4 } });
  assert.equal(edge.rate, 0.95, 'o ajuste nunca passa de 5%');
});

test('plano: desvio grande salta para o tempo esperado, e sem metadados não salta', () => {
  const far = studio.planLayer({ now: 1000, sentAt: 1000, layer: layer({ time: 10 }), delay: 0, video: { time: 12, readyState: 4 } });
  assert.deepEqual(far, { play: true, seek: 10, rate: 1 });
  const notReady = studio.planLayer({ now: 1000, sentAt: 1000, layer: layer({ time: 10 }), delay: 0, video: { time: 0, readyState: 0 } });
  assert.equal(notReady.seek, null, 'saltar antes dos metadados não vale');
  assert.equal(notReady.play, true);
});

test('plano: camada parada fica parada e só salta se estiver longe do ponto do deck', () => {
  const near = studio.planLayer({ now: 5000, sentAt: 1000, layer: layer({ playing: false, time: 3 }), delay: 0, video: { time: 3.02, readyState: 4 } });
  assert.deepEqual(near, { play: false, seek: null, rate: 1 }, 'parado, o tempo passado desde o envio não conta');
  const far = studio.planLayer({ now: 1000, sentAt: 1000, layer: layer({ playing: false, time: 3 }), delay: 0, video: { time: 0, readyState: 4 } });
  assert.equal(far.seek, 3);
});

test('plano: o tempo esperado nunca fica negativo, mesmo com atraso maior que o tempo do deck', () => {
  const plan = studio.planLayer({ now: 1000, sentAt: 1000, layer: layer({ time: 0.05, playing: false }), delay: 0.5, video: { time: 2, readyState: 4 } });
  assert.equal(plan.seek, 0);
});
