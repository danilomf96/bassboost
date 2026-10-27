'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const math = require('../src/shared/audio-math');
const near = (actual, expected, tolerance = 1e-5) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
test('knob angular: clique não salta, giro 90 graus, Shift e detent',()=>{
  const bass=math.createAngularDrag(6,0,18,0,-50),volume=math.createAngularDrag(44,0,200,0,-50);
  assert.equal(math.angularOutput(volume,1,true),44);
  math.moveAngularDrag(bass,50,0);math.moveAngularDrag(volume,50,0);
  assert.equal(math.angularOutput(bass,0.5),12);assert.equal(math.angularOutput(volume,1,true),111);
  const fine=math.createAngularDrag(6,0,18,0,-50);math.moveAngularDrag(fine,50,0,true);near(fine.value,7.5);
  const detent=math.createAngularDrag(99,0,200,0,-50);assert.equal(math.angularOutput(detent,1,true),100);assert.equal(math.angularOutput(detent,1,true,true),99);
});
test('knob angular: vão inferior, clamp por evento, inversão imediata e centro reancorado',()=>{
  const drag=math.createAngularDrag(17,0,18,50,0);
  for(const [x,y] of [[0,50],[-50,0],[0,-50],[50,0]])math.moveAngularDrag(drag,x,y);
  assert.equal(drag.value,18);math.moveAngularDrag(drag,49,-10);assert.ok(drag.value<18);
  const before=drag.value;math.moveAngularDrag(drag,1,1);math.moveAngularDrag(drag,-50,0);assert.equal(drag.value,before);
  const gap=math.createAngularDrag(6,0,18,1,50);math.moveAngularDrag(gap,-1,50);assert.ok(gap.value>6&&gap.value<6.2);
});
test('knob angular: vertical à direita reduz, à esquerda aumenta; não relê estado externo',()=>{
  for(const [start,max,step,expectedRight,expectedLeft] of [[6,18,0.5,4,8],[44,200,1,21,67]]){
    const right=math.createAngularDrag(start,0,max,50,0),left=math.createAngularDrag(start,0,max,-50,0);
    math.moveAngularDrag(right,50,-30);math.moveAngularDrag(left,-50,-30);
    near(math.angularOutput(right,step),expectedRight,0.6);near(math.angularOutput(left,step),expectedLeft,0.6);
  }
});
test('filtros e preamp correspondem à especificação, inclusive extremos e arredondamento', () => {
  assert.equal(math.formatConfig({ bass: 18, boostDb: 10, protecao: true }), 'Preamp: -3.5 dB\r\nFilter: ON LSC Fc 100 Hz Gain 18 dB\r\nFilter: ON PK Fc 55 Hz Gain 9 dB Q 1.0\r\n');
  assert.equal(math.preamp({ bass: 6, boostDb: 0, protecao: true }), -4.5);
  assert.equal(math.preamp({ bass: 0.5, boostDb: 0, protecao: true }), -0.4);
  assert.equal(math.preamp({ bass: 18, boostDb: 10, protecao: false }), 10);
});
test('BYPASS gera somente Preamp zero e curva plana', () => {
  const settings = { bass: 18, boostDb: 10, protecao: true, bypass: true };
  assert.equal(math.formatConfig(settings), 'Preamp: 0 dB\r\n');
  for (const f of [20, 55, 100, 1000, 20000]) assert.equal(math.response(settings, f), 0);
});
test('biquads: shelf DC=G, Fc=G/2, Nyquist=0; pico Fc=G', () => {
  const [shelf, peak] = math.bands(12).map(band => math.coefficients(band));
  near(math.magnitudeDb(shelf, 0), 12);
  near(math.magnitudeDb(shelf, 100), 6);
  near(math.magnitudeDb(shelf, 24000), 0);
  near(math.magnitudeDb(peak, 55), 6);
  near(math.magnitudeDb(peak, 0), 0);
});
test('grave zero é plano e resposta é finita em toda faixa e ganhos', () => {
  for (let gain = 0; gain <= 18; gain += 0.5) {
    for (let i = 0; i <= 100; i++) {
      const response = math.response({ bass: gain, boostDb: 0, protecao: false }, 20 * 1000 ** (i / 100));
      assert.ok(Number.isFinite(response));
      if (!gain) near(response, 0);
    }
  }
});
test('proteção especificada reduz ganho mas não garante ausência de clipping no extremo', () => {
  const settings = { bass: 18, boostDb: 10, protecao: true };
  let peak = -Infinity, peakHz;
  for (let frequency = 20; frequency <= 200; frequency += 0.1) {
    const value = math.response(settings, frequency);
    if (value > peak) { peak = value; peakHz = frequency; }
  }
  near(peak, 20.896, 0.02);
  assert.ok(peakHz > 50 && peakHz < 52);
  assert.ok(peak > 0, 'A fórmula não é um limiter e não pode ser apresentada como garantia.');
});
