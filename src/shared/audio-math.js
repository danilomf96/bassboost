(function (root, factory) {
  'use strict';
  const api = factory(typeof module === 'object' && module.exports ? require('./pro-state') : root.BassBoostPro);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BassBoostMath = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (proState) {
  'use strict';
  const round = (value, places = 1) => Number(value.toFixed(places));
  function bands(bass) {
    // Equalizer APO defaults an LSC without Q/slope to S=0.9 (not Q=0.9).
    return [{ type: 'LSC', frequency: 100, gain: bass, slope: 0.9 },
      { type: 'PK', frequency: 55, gain: bass * 0.5, q: 1 }];
  }
  function extraBands(pro) {
    const p = proState.cleanPro(pro);
    const result = p.graphic.flatMap((gain,i)=>gain ? [{type:'PK',frequency:proState.ISO[i],gain,q:1.41}] : []);
    result.push(...p.parametric.filter(b=>b.gain !== 0));
    if (p.mids) result.push({type:'PK',frequency:1000,gain:p.mids,q:0.7});
    if (p.treble) result.push({type:'HSC',frequency:8000,gain:p.treble,slope:0.9});
    if (p.highPass.enabled) result.push({type:'HP',frequency:p.highPass.frequency,gain:0,q:Math.SQRT1_2});
    if (p.lowPass.enabled) result.push({type:'LP',frequency:p.lowPass.frequency,gain:0,q:Math.SQRT1_2});
    return result;
  }
  function allBands(settings, pro, sampleRate = 48000) {
    const p = proState.cleanPro(pro);
    const base = bands(settings.bass).map(b=>({...b,frequency:b.type === 'PK' ? p.sub : p.punch}));
    return [...base,...extraBands(p)].filter(b=>b.frequency < sampleRate * 0.45);
  }
  function compensation(pro, sampleRate = 48000) {
    // Sum individual maxima: even resonant shelves (Q up to 10) are covered.
    return extraBands(pro).filter(b=>b.frequency < sampleRate*0.45).reduce((sum,b)=>sum + Math.max(0,peakDb(coefficients(b,sampleRate))),0);
  }
  function preamp(settings, pro, context = {}) {
    const p = proState.cleanPro(pro);
    const room = p.ambiente.preset !== 'none' && p.ambiente.intensity > 0 ? Math.max(0,Number(context.ambienteGanhoDb)||0) : 0;
    return settings.bypass ? 0 : round(settings.boostDb - (settings.protecao ? settings.bass * 0.75 : 0) + p.manualPreamp - room - compensation(p,context.sampleRate || 48000));
  }
  function formatConfig(settings, pro, context = {}) {
    if (settings.bypass) return 'Preamp: 0 dB\r\n';
    const p = proState.cleanPro(pro), rate = context.sampleRate || 48000, channels = context.channels === undefined ? 2 : context.channels;
    const selectedBands = allBands(settings,p,rate);
    const filters = selectedBands.map((b,i) => `Filter: ON ${b.type} Fc ${b.frequency} Hz${['HP','LP'].includes(b.type) ? '' : ' Gain ' + b.gain + ' dB'}${b.q && !['HP','LP'].includes(b.type) ? ' Q ' + (i === 1 && b.q === 1 ? '1.0' : b.q) : ''}`);
    const lines = [`Preamp: ${preamp(settings,p,context)} dB`,...filters];
    let scoped = false;
    if (channels >= 2 && (p.channelMode === 'mono' || p.width < 100)) {
      const w = p.channelMode === 'mono' ? 0 : p.width/100;
      const a = Number(((1+w)/2).toFixed(4)), b = Number(((1-w)/2).toFixed(4));
      lines.push('If: inputChannelCount >= 2',`Copy: L=${a}*L+${b}*R R=${b}*L+${a}*R`,'EndIf:'); scoped = true;
    }
    if (channels >= 2 && p.balance) {
      const attenuation = p.balance === 100 || p.balance === -100 ? -100 : round(20*Math.log10(1-Math.abs(p.balance)/100),2);
      lines.push('If: inputChannelCount >= 2',`Channel: ${p.balance > 0 ? 'L' : 'R'}`,`Preamp: ${attenuation} dB`,'Channel: all','EndIf:'); scoped = true;
    }
    if (channels >= 6 && p.lfeCrossover.enabled && p.lfeCrossover.frequency < rate*0.45) {
      lines.push('If: inputChannelCount >= 6','Channel: LFE',`Filter: ON LP Fc ${p.lfeCrossover.frequency} Hz`,'Channel: all','EndIf:'); scoped = true;
    }
    if (p.ambiente.preset !== 'none' && p.ambiente.intensity > 0 && channels >= 2 && context.ir && context.ir.sampleRate === rate && /^bassboost-ir\/[a-z0-9-]+\.wav$/.test(context.ir.relativePath)) {
      lines.push('If: inputChannelCount >= 2',`If: sampleRate == ${rate}`,'Channel: L R',`Convolution: ${context.ir.relativePath}`,'Channel: all','EndIf:','EndIf:'); scoped = true;
    }
    // Pitch is gated outside the serializable preset. Only a measured, detected plugin enables it.
    if (context.pitchReady === true && (p.pitch432.microphone || p.pitch432.output)) lines.push('Include: pitch432.txt');
    if (scoped) lines.push('Channel: all');
    return [...lines,''].join('\r\n');
  }
  // RBJ Audio EQ Cookbook / W3C. Coefficients are calculated locally; no audio capture.
  function coefficients(band, sampleRate = 48000) {
    const A = Math.pow(10, band.gain / 40);
    const w = 2 * Math.PI * band.frequency / sampleRate;
    const c = Math.cos(w);
    if (band.type === 'HP' || band.type === 'LP' || band.type === 'BP') {
      const alpha = Math.sin(w)/(2*(band.q || Math.SQRT1_2));
      const b = band.type === 'HP' ? [(1+c)/2,-(1+c),(1+c)/2] : band.type === 'LP' ? [(1-c)/2,1-c,(1-c)/2] : [alpha,0,-alpha];
      return {b,a:[1+alpha,-2*c,1-alpha]};
    }
    if (band.type === 'PK') {
      const alpha = Math.sin(w) / (2 * band.q);
      return { b: [1 + alpha * A, -2 * c, 1 - alpha * A], a: [1 + alpha / A, -2 * c, 1 - alpha / A] };
    }
    const alpha = band.q ? Math.sin(w)/(2*band.q) : Math.sin(w) / 2 * Math.sqrt((A + 1 / A) * (1 / (band.slope || 0.9) - 1) + 2);
    const t = 2 * Math.sqrt(A) * alpha;
    if (band.type === 'HSC') return {
      b:[A*((A+1)+(A-1)*c+t),-2*A*((A-1)+(A+1)*c),A*((A+1)+(A-1)*c-t)],
      a:[(A+1)-(A-1)*c+t,2*((A-1)-(A+1)*c),(A+1)-(A-1)*c-t]
    };
    return {
      b: [A * ((A + 1) - (A - 1) * c + t), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - t)],
      a: [(A + 1) + (A - 1) * c + t, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - t]
    };
  }
  function magnitudeDb(coefs, frequency, sampleRate = 48000) {
    const w = 2 * Math.PI * frequency / sampleRate;
    const power = arr => Math.pow(arr[0] + arr[1] * Math.cos(w) + arr[2] * Math.cos(2 * w), 2)
      + Math.pow(arr[1] * Math.sin(w) + arr[2] * Math.sin(2 * w), 2);
    return 10 * Math.log10(Math.max(1e-30, power(coefs.b) / power(coefs.a)));
  }
  function peakDb(coefs) {
    const poly = a=>[(a[0]-a[2])**2+a[1]**2,2*a[1]*(a[0]+a[2]),4*a[0]*a[2]];
    const n=poly(coefs.b),d=poly(coefs.a);
    const a=n[2]*d[1]-n[1]*d[2], b=2*(n[2]*d[0]-n[0]*d[2]), c=n[1]*d[0]-n[0]*d[1];
    const roots=[-1,1];
    if (Math.abs(a)>1e-25) { const discriminant=b*b-4*a*c; if (discriminant>=0) roots.push((-b+Math.sqrt(discriminant))/(2*a),(-b-Math.sqrt(discriminant))/(2*a)); }
    else if (Math.abs(b)>1e-25) roots.push(-c/b);
    return Math.max(...roots.filter(x=>Number.isFinite(x)&&x>=-1&&x<=1).map(x=>magnitudeDb(coefs,Math.acos(x),2*Math.PI)));
  }
  function response(settings, frequency, sampleRate = 48000, pro, context = {}) {
    if (settings.bypass) return 0;
    return allBands(settings,pro,sampleRate).reduce((db, band) => db + magnitudeDb(coefficients(band, sampleRate), frequency, sampleRate), preamp(settings,pro,{...context,sampleRate}));
  }
  const angle = (x,y) => Math.atan2(x,-y)*180/Math.PI;
  function createAngularDrag(value,min,max,x,y) { return {value,min,max,lastAngle:Math.hypot(x,y) < 12 ? null : angle(x,y)}; }
  function moveAngularDrag(state,x,y,shift=false) {
    if (Math.hypot(x,y)<12) { state.lastAngle=null; return state.value; }
    const next = angle(x,y);
    if (state.lastAngle !== null) {
      let delta = ((next-state.lastAngle+540)%360)-180;
      if (delta === -180) delta=180;
      state.value = Math.max(state.min,Math.min(state.max,state.value + delta*(state.max-state.min)/270*(shift ? 0.25 : 1)));
    }
    state.lastAngle = next;
    return state.value;
  }
  function angularOutput(state,step=1,detent=false,shift=false) {
    if (detent && !shift && state.value>=98 && state.value<=102) return 100;
    return Math.max(state.min,Math.min(state.max,Number((Math.round(state.value/step)*step).toFixed(4))));
  }
  return Object.freeze({ bands, extraBands, allBands, compensation, preamp, formatConfig, coefficients, magnitudeDb, peakDb, response, round, angle, createAngularDrag, moveAngularDrag, angularOutput });
});
