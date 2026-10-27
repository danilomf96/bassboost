'use strict';

// Radix-2 FFT, WAV float32 and synthetic room responses. No native/audio dependencies.
const math = require('../../shared/audio-math');
const OCTAVES = Object.freeze([63,125,250,500,1000,2000,4000,8000]);
const ROOMS = Object.freeze({
  quarry: { name:'Pedreira', rt:[0.45,0.35,0.25,0.15], predelay:0, reflections:[95,160,240], intensity:35, correlation:0.25, shelf:{type:'HSC',frequency:5000,gain:-4,slope:0.9} },
  closed: { name:'Ambiente fechado', rt:[0.50,0.42,0.35,0.28], predelay:2, reflections:[3,5,8,11,15], intensity:30, correlation:0.5 },
  opera: { name:'Ópera', rt:[1.7,1.5,1.3,1.0], predelay:25, reflections:[33,47,71,96], intensity:40, correlation:0.35 },
  cathedral: { name:'Catedral', rt:[5,4,3,2], predelay:35, reflections:[49,83,127,181], intensity:30, correlation:0.2, duration:4 }
});
function nextPower2(n) { let value=1; while(value<n) value*=2; return value; }
function fft(real,imag,inverse=false) {
  const n=real.length;
  if(n!==imag.length || n<2 || (n&(n-1))) throw new Error('FFT exige tamanho potência de dois.');
  for(let i=1,j=0;i<n;i++) { let bit=n>>1; for(;j&bit;bit>>=1) j^=bit; j^=bit; if(i<j) { [real[i],real[j]]=[real[j],real[i]]; [imag[i],imag[j]]=[imag[j],imag[i]]; } }
  for(let size=2;size<=n;size*=2) {
    const theta=(inverse?2:-2)*Math.PI/size, wr0=Math.cos(theta),wi0=Math.sin(theta);
    for(let start=0;start<n;start+=size) {
      let wr=1,wi=0;
      for(let j=0;j<size/2;j++) {
        const even=start+j,odd=even+size/2;
        const tr=wr*real[odd]-wi*imag[odd],ti=wr*imag[odd]+wi*real[odd];
        real[odd]=real[even]-tr; imag[odd]=imag[even]-ti; real[even]+=tr; imag[even]+=ti;
        const next=wr*wr0-wi*wi0; wi=wr*wi0+wi*wr0; wr=next;
      }
    }
  }
  if(inverse) for(let i=0;i<n;i++) {real[i]/=n;imag[i]/=n;}
}
function gaussian(seed) {
  let state=seed>>>0, spare=null;
  const uniform=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return(state+1)/4294967297;};
  return ()=>{ if(spare!==null){const v=spare;spare=null;return v;} const radius=Math.sqrt(-2*Math.log(uniform())),theta=2*Math.PI*uniform(); spare=radius*Math.sin(theta);return radius*Math.cos(theta); };
}
function targetRT(room,frequency) {
  const anchors=[125,500,2000,4000];
  if(frequency<=125)return room.rt[0]; if(frequency>=4000)return room.rt[3];
  const index=anchors.findIndex(f=>f>=frequency),fraction=Math.log(frequency/anchors[index-1])/Math.log(anchors[index]/anchors[index-1]);
  return room.rt[index-1]+fraction*(room.rt[index]-room.rt[index-1]);
}
function applyBiquad(samples,coefficients) {
  const b=coefficients.b.map(v=>v/coefficients.a[0]),a=coefficients.a.map(v=>v/coefficients.a[0]);
  const out=new Float64Array(samples.length); let x1=0,x2=0,y1=0,y2=0;
  for(let i=0;i<samples.length;i++){const x=samples[i],y=b[0]*x+b[1]*x1+b[2]*x2-a[1]*y1-a[2]*y2;out[i]=y;x2=x1;x1=x;y2=y1;y1=y;}
  return out;
}
function generateTail(preset,sampleRate,seed=0x432ba55) {
  const room=ROOMS[preset];
  if(!room || ![44100,48000,96000].includes(sampleRate)) throw new Error('Ambiente ou taxa de IR não suportado.');
  const duration=room.duration||Math.min(4,Math.max(...room.rt)*1.2+room.predelay/1000);
  const length=Math.ceil(duration*sampleRate),n=nextPower2(length),normal=gaussian(seed);
  let left=new Float64Array(length),right=new Float64Array(length);
  const offset=Math.round(room.predelay*sampleRate/1000);
  for(const center of OCTAVES) {
    const reL=new Float64Array(n),imL=new Float64Array(n),reR=new Float64Array(n),imR=new Float64Array(n);
    const low=center/Math.SQRT2,high=center*Math.SQRT2;
    for(let k=Math.ceil(low*n/sampleRate);k<=Math.floor(high*n/sampleRate)&&k<n/2;k++) {
      const frequency=k*sampleRate/n;
      const edge=Math.min((frequency-low)/(high-low),(high-frequency)/(high-low));
      const taper=edge<0.06?Math.sin(Math.PI/2*edge/0.06):1;
      const sharedR=normal()*Math.sqrt(room.correlation),sharedI=normal()*Math.sqrt(room.correlation),independent=Math.sqrt(1-room.correlation);
      reL[k]=(sharedR+normal()*independent)*taper; imL[k]=(sharedI+normal()*independent)*taper;
      reR[k]=(sharedR+normal()*independent)*taper; imR[k]=(sharedI+normal()*independent)*taper;
      reL[n-k]=reL[k]; imL[n-k]=-imL[k]; reR[n-k]=reR[k]; imR[n-k]=-imR[k];
    }
    fft(reL,imL,true);fft(reR,imR,true);
    let energy=0;for(let i=0;i<length;i++)energy+=(reL[i]**2+reR[i]**2)/2;
    const decay=Math.log(1000)/targetRT(room,center);
    // Equalize local noise energy before applying the decay. Short low-frequency tails
    // otherwise have too few independent cycles for a stable, reproducible T20.
    const prefixL=new Float64Array(length+1),prefixR=new Float64Array(length+1);
    for(let i=0;i<length;i++){prefixL[i+1]=prefixL[i]+reL[i]**2;prefixR[i+1]=prefixR[i]+reR[i]**2;}
    const radius=Math.round(Math.max(0.02,6/center)*sampleRate/2);
    for(let i=offset;i<length;i++) {
      const t=(i-offset)/sampleRate,envelope=Math.exp(-decay*t);
      const lo=Math.max(0,i-offset-radius),hi=Math.min(length,i-offset+radius+1);
      const normL=1/Math.sqrt(Math.max((prefixL[hi]-prefixL[lo])/(hi-lo),energy/length*0.01));
      const normR=1/Math.sqrt(Math.max((prefixR[hi]-prefixR[lo])/(hi-lo),energy/length*0.01));
      left[i]+=reL[i-offset]*normL*envelope;right[i]+=reR[i-offset]*normR*envelope;
    }
    // Band-limited early reflections share each band's decay, avoiding a broadband late spike.
    for(const reflection of room.reflections) {
      const at=Math.round(reflection*sampleRate/1000),radius=Math.ceil(4*sampleRate/center);
      for(let j=-radius;j<=radius;j++) {
        const index=at+j;if(index<offset||index>=length)continue;
        const t=j/sampleRate;
        const sinc=f=>Math.abs(t)<1e-12?2*f:Math.sin(2*Math.PI*f*t)/(Math.PI*t);
        const pulse=(sinc(high)-sinc(low))/(2*(high-low))*Math.exp(-0.5*(j/(radius/3))**2);
        const value=pulse*Math.exp(-decay*(index-offset)/sampleRate);
        left[index]+=value;right[index]+=value*0.85;
      }
    }
  }
  if(room.shelf){const coeff=math.coefficients(room.shelf,sampleRate);left=applyBiquad(left,coeff);right=applyBiquad(right,coeff);}
  let energyL=0,energyR=0;
  for(let i=0;i<length;i++) {
    const fade=i>length*0.92?0.5*(1+Math.cos(Math.PI*(i-length*0.92)/(length*0.08))):1;
    left[i]*=fade;right[i]*=fade;energyL+=left[i]**2;energyR+=right[i]**2;
  }
  const scale=1/Math.sqrt(Math.max(energyL,energyR));
  for(let i=0;i<length;i++){left[i]*=scale;right[i]*=scale;}
  return {sampleRate,left,right,preset,seed};
}
function mixTail(tail,intensity) {
  if(!Number.isFinite(intensity)||intensity<0||intensity>100)throw new Error('Intensidade inválida.');
  const w=intensity/100,left=new Float32Array(tail.left.length),right=new Float32Array(tail.right.length);
  for(let i=0;i<left.length;i++){left[i]=tail.left[i]*w;right[i]=tail.right[i]*w;}
  left[0]+=1-w;right[0]+=1-w;return {sampleRate:tail.sampleRate,left,right};
}
function encodeWav({sampleRate,left,right}) {
  if(left.length!==right.length||!Number.isInteger(sampleRate))throw new Error('WAV inválido.');
  const buffer=Buffer.alloc(56+left.length*8);buffer.write('RIFF');buffer.writeUInt32LE(buffer.length-8,4);buffer.write('WAVEfmt ',8);
  buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(3,20);buffer.writeUInt16LE(2,22);buffer.writeUInt32LE(sampleRate,24);buffer.writeUInt32LE(sampleRate*8,28);buffer.writeUInt16LE(8,32);buffer.writeUInt16LE(32,34);
  buffer.write('fact',36);buffer.writeUInt32LE(4,40);buffer.writeUInt32LE(left.length,44);buffer.write('data',48);buffer.writeUInt32LE(left.length*8,52);
  for(let i=0;i<left.length;i++){if(!Number.isFinite(left[i])||!Number.isFinite(right[i]))throw new Error('Amostra WAV inválida.');buffer.writeFloatLE(left[i],56+i*8);buffer.writeFloatLE(right[i],60+i*8);}
  return buffer;
}
function decodeWav(buffer) {
  if(buffer.length<44||buffer.toString('ascii',0,4)!=='RIFF'||buffer.toString('ascii',8,12)!=='WAVE')throw new Error('Cabeçalho WAV inválido.');
  let format,data;
  for(let offset=12;offset+8<=buffer.length;) {
    const id=buffer.toString('ascii',offset,offset+4),size=buffer.readUInt32LE(offset+4),start=offset+8;
    if(start+size>buffer.length)throw new Error('WAV truncado.');
    if(id==='fmt '){if(size<16)throw new Error('Formato WAV inválido.');format={tag:buffer.readUInt16LE(start),channels:buffer.readUInt16LE(start+2),sampleRate:buffer.readUInt32LE(start+4),bits:buffer.readUInt16LE(start+14)};}
    if(id==='data')data=buffer.subarray(start,start+size);
    offset=start+size+(size%2);
  }
  if(!format||!data||format.tag!==3||format.channels!==2||format.bits!==32||data.length%8)throw new Error('Esperado WAV float32 estéreo.');
  const left=new Float32Array(data.length/8),right=new Float32Array(data.length/8);
  for(let i=0;i<left.length;i++){left[i]=data.readFloatLE(i*8);right[i]=data.readFloatLE(i*8+4);if(!Number.isFinite(left[i])||!Number.isFinite(right[i]))throw new Error('Amostra não finita.');}
  return{sampleRate:format.sampleRate,left,right};
}
function responsePeakDb(ir) {
  const n=nextPower2(Math.max(16384,ir.left.length));let maximum=0;
  for(const samples of [ir.left,ir.right]) {
    const real=new Float64Array(n),imag=new Float64Array(n);real.set(samples);fft(real,imag);
    // Maximum FFT magnitude in every third-octave interval, including DC/Nyquist.
    for(let center=20;center<ir.sampleRate/2;center*=2**(1/3)) {
      const low=Math.max(0,Math.floor(center/2**(1/6)*n/ir.sampleRate)),high=Math.min(n/2,Math.ceil(center*2**(1/6)*n/ir.sampleRate));
      for(let k=low;k<=high;k++)maximum=Math.max(maximum,Math.hypot(real[k],imag[k]));
    }
    maximum=Math.max(maximum,Math.abs(real[0]),Math.abs(real[n/2]));
  }
  return 20*Math.log10(Math.max(1e-15,maximum));
}
function measureRT60(samples,sampleRate,center) {
  // Independent analysis: isolate the octave in frequency domain, then Schroeder integration.
  const n=nextPower2(samples.length*2),real=new Float64Array(n),imag=new Float64Array(n);real.set(samples);fft(real,imag);
  // Smooth octave analysis avoids the infinite sinc ringing of a brick-wall bin cut.
  for(let k=0;k<n;k++){
    const f=Math.min(k,n-k)*sampleRate/n;
    const u=f>0?Math.abs((f*f-center*center)/(f*center/Math.SQRT2)):Infinity;
    const gain=1/Math.sqrt(1+u**12);real[k]*=gain;imag[k]*=gain;
  }
  fft(real,imag,true);
  const energy=new Float64Array(samples.length);let sum=0;
  for(let i=energy.length-1;i>=0;i--){sum+=real[i]**2;energy[i]=sum;}
  if(!sum)throw new Error('Cauda sem energia.');
  let count=0,sx=0,sy=0,sxx=0,sxy=0;
  for(let i=0;i<energy.length;i++){const db=10*Math.log10(Math.max(1e-30,energy[i]/sum));if(db<=-5&&db>=-25){const t=i/sampleRate;count++;sx+=t;sy+=db;sxx+=t*t;sxy+=t*db;}}
  if(count<10)throw new Error('Trecho T20 insuficiente.');
  const slope=(count*sxy-sx*sy)/(count*sxx-sx*sx);return -60/slope;
}
module.exports={OCTAVES,ROOMS,nextPower2,fft,gaussian,targetRT,generateTail,mixTail,encodeWav,decodeWav,responsePeakDb,measureRT60,applyBiquad};
