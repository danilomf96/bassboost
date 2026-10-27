'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const dsp=require('../src/main/sistema/ir-dsp');
test('FFT ida/volta e pico conhecido do impulso e de dois taps',()=>{
  const re=Float64Array.from([1,2,3,4,5,6,7,8]),im=new Float64Array(8),original=Array.from(re);
  dsp.fft(re,im);dsp.fft(re,im,true);re.forEach((v,i)=>assert.ok(Math.abs(v-original[i])<1e-10));
  assert.ok(Math.abs(dsp.responsePeakDb({sampleRate:48000,left:Float32Array.from([1]),right:Float32Array.from([1])}))<1e-9);
  assert.ok(Math.abs(dsp.responsePeakDb({sampleRate:48000,left:Float32Array.from([1,1]),right:Float32Array.from([1,1])})-20*Math.log10(2))<1e-8);
});
for(const sampleRate of [44100,48000,96000])for(const preset of ['quarry','closed','opera']){
  test(`RT60 final unit-wet ${preset} ${sampleRate} Hz: Schroeder T20 em L/R`,()=>{
    const tail=dsp.generateTail(preset,sampleRate),mixed=dsp.mixTail(tail,100),wav=dsp.encodeWav(mixed),decoded=dsp.decodeWav(wav);
    assert.equal(decoded.sampleRate,sampleRate);assert.equal(decoded.left.length,tail.left.length);
    for(const [i,center] of [125,500,2000,4000].entries())for(const samples of [decoded.left,decoded.right]){
      const measured=dsp.measureRT60(samples,sampleRate,center),target=dsp.ROOMS[preset].rt[i],tolerance=center===4000?0.25:0.15;
      assert.ok(Math.abs(measured-target)/target<=tolerance,`${preset} ${sampleRate} ${center}: ${measured}, alvo ${target}`);
    }
    assert.ok(Math.abs(decoded.left.at(-1))<1e-6);assert.ok(decoded.left.every(Number.isFinite));
    const dry=dsp.mixTail(tail,0);assert.equal(dry.left[0],1);assert.equal(dry.left.slice(1).some(v=>v!==0),false);
    const half=dsp.mixTail(tail,50);assert.ok(Math.abs(half.left[123]-mixed.left[123]/2)<1e-8);
  });
}
test('IR semente fixa, estéreo correlacionado e WAV truncado rejeitado',()=>{
  const a=dsp.generateTail('closed',48000),b=dsp.generateTail('closed',48000);assert.deepEqual(a,b);
  let lr=0,ll=0,rr=0;for(let i=0;i<a.left.length;i++){lr+=a.left[i]*a.right[i];ll+=a.left[i]**2;rr+=a.right[i]**2;}
  const correlation=lr/Math.sqrt(ll*rr);assert.ok(correlation>=0.1&&correlation<=0.6,`correlação ${correlation}`);
  const wav=dsp.encodeWav(dsp.mixTail(a,50));assert.throws(()=>dsp.decodeWav(wav.subarray(0,wav.length-1)),/truncado/);
  assert.throws(()=>dsp.generateTail('closed',16000));assert.throws(()=>dsp.generateTail('evil',48000));
});
test('Catedral tem IR de quatro segundos, sem prolongar além do limite',()=>{
  const ir=dsp.generateTail('cathedral',44100);assert.equal(ir.left.length,4*44100);assert.ok(Math.abs(ir.left.at(-1))<1e-6);
});
