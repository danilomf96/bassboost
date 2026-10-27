'use strict';

// Mixer: o grafo de áudio único do player. Cada fonte (um <audio> ou o LoopEngine) entra por um fader, os faders somam num
// barramento e o volume do player fica depois dele:
//   <audio> ─ MediaElementSource ─ fader ─┐
//   LoopEngine ─────────────────── fader ─┴─ barramento ─┬─ volume do player ─ saída do palco
//                                                        └─ analisador (espectro)
// O analisador vem antes do volume do player: o espectro continua aceso com o volume em 0. A pré-escuta não passa por aqui.
(() => {
  class Mixer {
    constructor() {
      this.context = new AudioContext({ latencyHint: 'playback' });
      this.bus = new GainNode(this.context);
      this.master = new GainNode(this.context);
      this.analyser = new AnalyserNode(this.context, { fftSize: 4096, smoothingTimeConstant: 0.72, minDecibels: -90, maxDecibels: -18 });
      this.bus.connect(this.master); this.master.connect(this.context.destination);
      this.bus.connect(this.analyser);
      this.faders = new Map();
      this.onProblem = null; // (parou: boolean) => void, ligado pelo player
      this.wasRunning = false; this.recovery = 0;
      this.context.addEventListener('statechange', () => this.watch());
    }
    // O <audio> passa a tocar pelo grafo (a saída dele é a do contexto); o LoopEngine toca direto no fader, em engine.output.
    attach(media) {
      const fader = new GainNode(this.context);
      fader.connect(this.bus);
      if (media instanceof HTMLMediaElement) this.context.createMediaElementSource(media).connect(fader);
      else media.output = fader;
      this.faders.set(media, fader);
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
