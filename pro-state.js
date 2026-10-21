(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BassBoostPro = api;
})(globalThis, function() {
  'use strict';
  const ISO = Object.freeze([31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
  const ROOM_IDS = Object.freeze(['none', 'quarry', 'closed', 'opera', 'cathedral']);
  const defaults = () => ({ version: 1, graphic: Array(10).fill(0), parametric: [], sub: 55, punch: 100,
    mids: 0, treble: 0, highPass: { enabled: false, frequency: 20 }, lowPass: { enabled: false, frequency: 20000 },
    manualPreamp: 0, balance: 0, width: 100, channelMode: 'auto', lfeCrossover: { enabled: false, frequency: 80 },
    ambiente: { preset: 'none', intensity: 0 }, pitch432: { microphone: false, output: false } });
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const num = (value, min, max, fallback, step = 0) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max && (!step || Math.abs(value / step - Math.round(value / step)) < 1e-7) ? value : fallback;
  const bool = (value, fallback = false) => typeof value === 'boolean' ? value : fallback;
  function cleanPro(raw) {
    const p = defaults();
    if (!object(raw) || (raw.version !== undefined && raw.version !== 1)) return p;
    if (Array.isArray(raw.graphic) && raw.graphic.length === 10) p.graphic = raw.graphic.map(v => num(v, -12, 12, 0, 0.5));
    if (Array.isArray(raw.parametric) && raw.parametric.length <= 10) p.parametric = raw.parametric.filter(object).map(b => ({
      type: ['PK', 'LSC', 'HSC'].includes(b.type) ? b.type : 'PK', frequency: num(b.frequency, 20, 20000, 1000),
      gain: num(b.gain, -18, 18, 0), q: num(b.q, 0.1, 10, 1)
    }));
    for (const [key, min, max, step] of [['sub',30,80,1],['punch',80,200,1],['mids',-12,12,0.5],['treble',-12,12,0.5],['manualPreamp',-20,6,0.1],['balance',-100,100,1],['width',0,100,1]]) p[key] = num(raw[key], min, max, p[key], step);
    for (const [key,min,max] of [['highPass',10,120],['lowPass',5000,20000],['lfeCrossover',30,120]]) {
      if (object(raw[key])) p[key] = { enabled: bool(raw[key].enabled), frequency: num(raw[key].frequency, min, max, p[key].frequency) };
    }
    if (['auto','mono','stereo','5.1','7.1'].includes(raw.channelMode)) p.channelMode = raw.channelMode;
    if (object(raw.ambiente)) p.ambiente = { preset: ROOM_IDS.includes(raw.ambiente.preset) ? raw.ambiente.preset : 'none', intensity: num(raw.ambiente.intensity,0,100,0,1) };
    if (object(raw.pitch432)) p.pitch432 = { microphone: bool(raw.pitch432.microphone), output: bool(raw.pitch432.output) };
    return p;
  }
  function validatePatch(patch, current) {
    if (!object(patch) || JSON.stringify(patch).length > 16384) throw new Error('Ajustes profissionais inválidos ou muito grandes.');
    const base = cleanPro(current);
    for (const key of Object.keys(patch)) if (!Object.hasOwn(base,key) || key === 'version') throw new Error('Parâmetro profissional desconhecido.');
    const cleaned = cleanPro({ ...base, ...patch });
    // Reject unknown nested keys and all invalid numbers/enums, rather than coercing IPC values.
    function equivalent(a,b) {
      if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v,i)=>equivalent(v,b[i]));
      if (object(a)) return object(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k=>Object.hasOwn(b,k)&&equivalent(a[k],b[k]));
      return a === b;
    }
    for (const key of Object.keys(patch)) if (!equivalent(patch[key],cleaned[key])) throw new Error('Valor profissional fora dos limites.');
    return cleaned;
  }
  function channelInfo(format) {
    const count = Number.isInteger(format?.channels) ? format.channels : 0;
    const rate = Number.isInteger(format?.sampleRate) ? format.sampleRate : 0;
    const mask = Number.isInteger(format?.channelMask) ? format.channelMask : 0;
    const layouts = { 1:['C'], 2:['L','R'], 4:['L','R','RL','RR'], 6:['L','R','C','LFE',...(mask & 0x200 ? ['SL','SR'] : ['RL','RR'])], 8:['L','R','C','LFE','RL','RR','SL','SR'] };
    return { channels: count, sampleRate: rate, channelMask: mask, names: layouts[count] || [],
      stereoAvailable: count >= 2, surround51Available: count >= 6, surround71Available: count >= 8,
      label: count === 2 ? `Estéreo (2 canais, ${rate / 1000} kHz)` : `${count || '—'} canais, ${rate ? rate / 1000 : '—'} kHz` };
  }
  return Object.freeze({ ISO, ROOM_IDS, defaults, cleanPro, validatePatch, channelInfo });
});
