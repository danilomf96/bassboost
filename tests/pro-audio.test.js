'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const math=require('../src/shared/audio-math');
const pro=require('../src/shared/pro-state');
const neutral={bass:6,boostDb:0,protecao:true,bypass:false};
test('pro neutro mantém bytes legados e cleanPro usa somente chaves conhecidas',()=>{
  const expected='Preamp: -4.5 dB\r\nFilter: ON LSC Fc 100 Hz Gain 6 dB\r\nFilter: ON PK Fc 55 Hz Gain 3 dB Q 1.0\r\n';
  assert.equal(math.formatConfig(neutral,pro.defaults()),expected);
  assert.deepEqual(pro.cleanPro({sub:'55',width:101,balance:Infinity,graphic:[1],version:8,evil:'Device: all'}),pro.defaults());
  assert.equal(Object.hasOwn(pro.cleanPro({evil:1}),'evil'),false);
  assert.throws(()=>pro.validatePatch({parametric:[{type:'Device:',frequency:100,gain:0,q:1}]},pro.defaults()));
  assert.throws(()=>pro.validatePatch({ambiente:{preset:'quarry',intensity:30,path:'evil'}},pro.defaults()));
});
test('10 ISO + até 10 paramétricos, frequência segura e curva com taxa real',()=>{
  const p=pro.defaults();p.graphic[9]=12;p.graphic[0]=3;p.parametric=[{type:'PK',frequency:500,gain:4,q:1.41}];p.sub=40;p.punch=150;
  let text=math.formatConfig(neutral,p,{sampleRate:44100,channels:2});
  assert.match(text,/Fc 31.5 Hz Gain 3 dB Q 1.41/);assert.match(text,/Fc 16000 Hz/);assert.match(text,/Fc 40 Hz/);assert.match(text,/Fc 150 Hz/);
  text=math.formatConfig(neutral,p,{sampleRate:16000,channels:2});assert.doesNotMatch(text,/Fc 16000 Hz/);
  assert.ok(Number.isFinite(math.response(neutral,1000,16000,p)));
  assert.deepEqual(pro.cleanPro({parametric:Array(11).fill({type:'PK',frequency:100,gain:2,q:1})}).parametric,[]);
});
test('compensação limita a soma dos filtros novos inclusive shelf ressonante',()=>{
  for(const type of ['PK','LSC','HSC'])for(const q of [0.1,0.7,1,10])for(const gain of [-18,18]){
    const p=pro.defaults();p.parametric=[{type,frequency:1000,gain,q}];const c=math.coefficients(p.parametric[0]);const bound=math.compensation(p);
    for(let i=0;i<=2000;i++)assert.ok(math.magnitudeDb(c,i*12)<=bound+1e-7,`${type} Q${q} ${gain}`);
  }
});
test('layouts omitem canais ausentes, Copy só positivo e toda seleção restaura Channel all',()=>{
  const p=pro.defaults();p.balance=30;p.width=0;p.lfeCrossover.enabled=true;
  for(const channels of [1,2,4,6,8]){
    const text=math.formatConfig(neutral,p,{channels,sampleRate:48000});
    assert.doesNotMatch(text,/Device:/);assert.doesNotMatch(text,/Copy:.*-\d/);
    if(channels<6)assert.doesNotMatch(text,/LFE|SL|SR/);else assert.match(text,/inputChannelCount >= 6\r\nChannel: LFE/);
    if(channels<2)assert.doesNotMatch(text,/Channel: [LR]|Copy:/);else {assert.match(text,/Copy: L=0.5\*L\+0.5\*R R=0.5\*L\+0.5\*R/);assert.ok(text.endsWith('Channel: all\r\n'));}
  }
  assert.deepEqual(pro.channelInfo({channels:6,sampleRate:48000,channelMask:0x60f}).names,['L','R','C','LFE','SL','SR']);
  assert.equal(pro.channelInfo({channels:2,sampleRate:48000,channelMask:3}).surround51Available,false);
});
test('BYPASS e ambiente zero não deixam pitch, canais nem convolução ativos',()=>{
  const p=pro.defaults();p.width=0;p.ambiente={preset:'opera',intensity:50};p.pitch432={microphone:true,output:true};
  const context={sampleRate:48000,channels:2,ambienteGanhoDb:12,ir:{sampleRate:48000,relativePath:'bassboost-ir/opera-48000-50-abcd.wav'},pitchReady:true};
  const active=math.formatConfig(neutral,p,context);assert.match(active,/Convolution:/);assert.match(active,/Include: pitch432.txt/);assert.match(active,/Preamp: -16.5/);
  assert.equal(math.formatConfig({...neutral,bypass:true},p,context),'Preamp: 0 dB\r\n');
  p.width=100;p.pitch432={microphone:false,output:false};p.ambiente.intensity=0;
  assert.equal(math.formatConfig(neutral,p,context),math.formatConfig(neutral));
  p.ambiente.intensity=50;assert.doesNotMatch(math.formatConfig(neutral,p,{...context,sampleRate:44100}),/Convolution:/);
});
