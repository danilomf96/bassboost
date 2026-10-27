'use strict';

// Mixer: o grafo de áudio único do player. Cada fonte (um <audio> ou o LoopEngine) tem uma faixa: ganho automático (trim), EQ de
// três bandas, o corte do crossfader e o fader (o cruzamento automático da Troca suave). As faixas somam num barramento e o volume do player fica depois:
//   <audio> ─ MediaElementSource ─ trim ─ EQ ─ crossfader ─ fader ─┐
//   LoopEngine ──────────────────────── trim ─ EQ ─ crossfader ─ fader ─┴─ barramento ─┬─ volume do player ─ limitador ─ saída do palco
//                                                                          └─ analisador (espectro)
// O analisador vem antes do volume do player: o espectro continua aceso com o volume em 0.
// PFL (pré-escuta de um deck ao vivo): cada faixa tem um envio, tirado depois do EQ e antes do crossfader e do fader, para um
// barramento que sai só na saída do fone (um <audio> oculto com a saída escolhida). A pré-escuta de músicas da lista não passa aqui.
// Tudo começa neutro (trim e EQ em 0 dB, crossfader no centro): com os controles parados o som é o do arquivo.
(() => {
  const math = window.BassBoostMix;
  class Mixer {
    constructor() {
      this.context = new AudioContext({ latencyHint: 'playback' });
      this.bus = new GainNode(this.context);
      this.master = new GainNode(this.context);
      // Proteção do palco: só age acima de -1 dBFS, onde o EQ com ganho ou duas músicas somadas podem estourar a saída.
      this.limiter = new DynamicsCompressorNode(this.context, { threshold: -1, knee: 0, ratio: 20, attack: 0.002, release: 0.12 });
      this.analyser = new AnalyserNode(this.context, { fftSize: 4096, smoothingTimeConstant: 0.72, minDecibels: -90, maxDecibels: -18 });
      this.bus.connect(this.master); this.master.connect(this.limiter); this.limiter.connect(this.context.destination);
      this.bus.connect(this.analyser);
      this.faders = new Map(); this.strips = new Map(); this.crossfader = 0.5;
      this.cueBus = new GainNode(this.context);
      this.cueStream = new MediaStreamAudioDestinationNode(this.context);
      this.cueBus.connect(this.cueStream);
      this.cueOut = null; this.cueSinkId = '';
      this.pflSink = { setSinkId: id => this.setCueSinkId(id) }; // alvo da escolha da saída do fone (outputs.js)
      this.onProblem = null; // (parou: boolean) => void, ligado pelo player
      this.wasRunning = false; this.recovery = 0;
      this.context.addEventListener('statechange', () => this.watch());
    }
    // O <audio> passa a tocar pelo grafo (a saída dele é a do contexto); o LoopEngine toca direto na entrada da faixa, em
    // engine.output. side ('a' ou 'b') liga a faixa ao crossfader; sem side (o loop) o crossfader não age.
    attach(media, side = null) {
      const fader = new GainNode(this.context);
      const crossfade = new GainNode(this.context);
      const trim = new GainNode(this.context);
      const pfl = new GainNode(this.context, { gain: 0 });
      const eq = math.EQ_BANDS.map(band => new BiquadFilterNode(this.context, { type: band.type, frequency: band.frequency, Q: band.q, gain: 0 }));
      trim.connect(eq[0]);
      const last = eq.slice(1).reduce((from, to) => { from.connect(to); return to; }, eq[0]);
      last.connect(crossfade); last.connect(pfl); pfl.connect(this.cueBus);
      crossfade.connect(fader); fader.connect(this.bus);
      if (media instanceof HTMLMediaElement) this.context.createMediaElementSource(media).connect(trim);
      else media.output = trim;
      this.faders.set(media, fader);
      this.strips.set(media, { side, trim, trimDb: 0, pfl, pflOn: false, eq, crossfade, bands: Object.fromEntries(math.EQ_BANDS.map(band => [band.id, { db: 0, kill: false }])) });
    }
    // Ganho automático de uma faixa, em dB. Valor novo vale na hora (a música começa já no nível certo); smooth só para quando o
    // operador liga ou desliga o ganho com a música tocando, para o degrau não estalar.
    setTrim(media, db, smooth = false) {
      const strip = this.strips.get(media);
      if (!strip) throw new Error('Faixa inválida.');
      strip.trimDb = Number.isFinite(db) ? db : 0;
      const gain = math.dbToGain(strip.trimDb);
      if (smooth) strip.trim.gain.setTargetAtTime(gain, this.context.currentTime, 0.03);
      else { strip.trim.gain.cancelScheduledValues(this.context.currentTime); strip.trim.gain.value = gain; }
    }
    // EQ de uma faixa: db de -24 a +6 e kill (corta a banda por inteiro, sem perder o valor escolhido).
    setEq(media, bandId, db, kill = false) {
      const index = math.EQ_BANDS.findIndex(band => band.id === bandId);
      const strip = this.strips.get(media);
      if (index < 0 || !strip) throw new Error('Banda de EQ inválida.');
      strip.bands[bandId] = { db: math.clampEqDb(db), kill: Boolean(kill) };
      strip.eq[index].gain.value = math.eqBandDb(db, kill);
    }
    // PFL: liga ou desliga o envio de uma faixa ao fone. O <audio> do fone só nasce na primeira vez que se liga (com um gesto do
    // operador, que o navegador exige para tocar sozinho).
    setPfl(media, on) {
      const strip = this.strips.get(media);
      if (!strip) throw new Error('Faixa inválida.');
      strip.pflOn = Boolean(on);
      strip.pfl.gain.value = strip.pflOn ? 1 : 0;
      if (strip.pflOn) this.ensureCueOut();
    }
    stopPfl() { for (const media of this.strips.keys()) this.setPfl(media, false); }
    anyPfl() { return [...this.strips.values()].some(strip => strip.pflOn); }
    ensureCueOut() {
      if (this.cueOut) return;
      this.cueOut = new Audio();
      this.cueOut.srcObject = this.cueStream.stream;
      this.cueOut.setSinkId?.(this.cueSinkId).catch(() => {});
      this.cueOut.play().catch(() => {});
    }
    async setCueSinkId(id) {
      this.cueSinkId = id;
      if (this.cueOut?.setSinkId) await this.cueOut.setSinkId(id);
    }
    // 0 = só o deck A, 1 = só o deck B, 0,5 = os dois inteiros (curva em mix-math.js).
    setCrossfader(position) {
      this.crossfader = Number.isFinite(position) ? Math.max(0, Math.min(1, position)) : 0.5;
      const gains = math.crossfaderGains(this.crossfader);
      for (const strip of this.strips.values()) if (strip.side) strip.crossfade.gain.value = gains[strip.side];
    }
    // Níveis valem na hora, como o volume do <audio> valia: sem rampa, sem sopro no começo de uma música com o volume em 0.
    setFader(media, value) { this.faders.get(media).gain.value = value; }
    setLevel(value) { this.master.gain.value = value; }
    async setSinkId(id) { if (this.context.setSinkId) await this.context.setSinkId(id); }
    // Um contexto só toca depois de um gesto do operador; chamado antes de cada play.
    resume() { return this.context.state === 'running' ? Promise.resolve() : this.context.resume().catch(() => {}); }
    // Depois de ter tocado, um contexto que para sozinho (saída trocada, driver reiniciado) tenta voltar; só avisa se não voltar.
    watch() {
      if (this.context.state === 'running') {
        this.wasRunning = true;
        clearTimeout(this.recovery); this.recovery = 0;
        this.onProblem?.(false);
        return;
      }
      if (!this.wasRunning || this.recovery) return;
      this.context.resume().catch(() => {});
      this.recovery = setTimeout(() => { this.recovery = 0; if (this.context.state !== 'running') this.onProblem?.(true); }, 1500);
    }
  }
  window.LaquilaMixer = Mixer;
})();
