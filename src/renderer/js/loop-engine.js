'use strict';

(() => {
  // Motor de loop: decodifica a música inteira uma vez e toca pelo Web Audio, então o loop volta na amostra exata.
  // Expõe a mesma interface do <audio> (play, pause, currentTime, duration, volume, eventos) para o resto do player.
  class LoopEngine extends EventTarget {
    constructor() {
      super();
      this.context = null; this.buffer = null; this.trackId = ''; this.source = null; this.loading = null;
      this.anchor = { time: 0, pos: 0 }; this.isPaused = true; this.level = 1; this.sinkId = '';
      this.loop = { start: 0, end: 0, enabled: false }; this.region = null; this.timer = 0;
    }
    emit(name) { this.dispatchEvent(new Event(name)); }
    ensureContext() {
      if (this.context) return this.context;
      this.context = new AudioContext({ latencyHint: 'playback' });
      this.gain = new GainNode(this.context, { gain: this.level });
      this.gain.connect(this.context.destination);
      const analyser = new AnalyserNode(this.context, { fftSize: 4096, smoothingTimeConstant: 0.72, minDecibels: -90, maxDecibels: -18 });
      this.meter = { context: this.context, analyser, data: new Uint8Array(analyser.frequencyBinCount) };
      if (this.sinkId && this.context.setSinkId) this.context.setSinkId(this.sinkId).catch(() => {});
      return this.context;
    }
    async setSinkId(id) { this.sinkId = id; if (this.context?.setSinkId) await this.context.setSinkId(id); }
    get paused() { return this.isPaused; }
    get duration() { return this.buffer ? this.buffer.duration : NaN; }
    get volume() { return this.level; }
    set volume(value) { this.level = value; if (this.gain) this.gain.gain.setTargetAtTime(value, this.context.currentTime, 0.01); }
    get currentTime() { return this.position(); }
    set currentTime(value) { this.seek(value); }
    load(url, id) {
      if (this.trackId === id && (this.buffer || this.loading)) return this.loading || Promise.resolve();
      this.unload();
      this.trackId = id;
      const loading = (async () => {
        const response = await fetch(url);
        if (!response.ok) throw new Error('arquivo indisponível');
        const data = await response.arrayBuffer();
        const buffer = await this.ensureContext().decodeAudioData(data);
        if (this.trackId !== id) return;
        this.buffer = buffer; this.region = null; this.anchor = { time: 0, pos: 0 };
        this.applyCrossfade();
        this.emit('loadedmetadata');
      })();
      this.loading = loading;
      loading.catch(() => { if (this.trackId === id) this.trackId = ''; }).finally(() => { if (this.loading === loading) this.loading = null; });
      return loading;
    }
    unload() {
      const wasPlaying = !this.isPaused;
      this.stopSource(); this.stopTimer();
      this.isPaused = true; this.buffer = null; this.region = null; this.trackId = ''; this.loading = null;
      this.anchor = { time: 0, pos: 0 };
      if (wasPlaying) this.emit('pause');
    }
    position() {
      if (!this.buffer) return 0;
      if (this.isPaused || !this.source) return this.anchor.pos;
      let pos = this.anchor.pos + (this.context.currentTime - this.anchor.time);
      const { start, end } = this.loop;
      if (this.source.loop && this.anchor.pos < end && pos >= end) pos = start + (pos - start) % (end - start);
      return Math.min(pos, this.buffer.duration);
    }
    startSource() {
      const source = new AudioBufferSourceNode(this.context, { buffer: this.buffer });
      const { start, end, enabled } = this.loop;
      const offset = Math.min(this.anchor.pos, this.buffer.duration);
      source.loopStart = start; source.loopEnd = end;
      source.loop = enabled && end > start && offset < end;
      source.connect(this.gain); source.connect(this.meter.analyser);
      source.onended = () => {
        if (this.source !== source) return;
        this.source = null; this.isPaused = true; this.anchor = { time: 0, pos: this.buffer.duration };
        this.stopTimer(); this.emit('pause'); this.emit('ended');
      };
      source.start(0, offset);
      this.anchor = { time: this.context.currentTime, pos: offset };
      this.source = source;
    }
    stopSource() {
      if (!this.source) return;
      const source = this.source;
      this.source = null; source.onended = null;
      try { source.stop(); } catch {}
      source.disconnect();
    }
    async play() {
      if (this.loading) await this.loading;
      if (!this.buffer) throw new DOMException('Nenhuma música carregada.', 'NotSupportedError');
      await this.ensureContext().resume();
      if (!this.isPaused) return;
      if (this.anchor.pos >= this.buffer.duration - 0.005) this.anchor = { time: 0, pos: 0 };
      this.isPaused = false;
      this.startSource();
      this.timer = setInterval(() => this.emit('timeupdate'), 100);
      this.emit('play'); this.emit('playing');
    }
    pause() {
      if (this.isPaused) return;
      this.anchor = { time: 0, pos: this.position() };
      this.isPaused = true;
      this.stopSource(); this.stopTimer();
      this.emit('pause');
    }
    stopTimer() { clearInterval(this.timer); this.timer = 0; }
    seek(value) {
      if (!this.buffer) return;
      const pos = Math.max(0, Math.min(value, this.buffer.duration));
      if (this.isPaused) this.anchor = { time: 0, pos };
      else { this.stopSource(); this.anchor = { time: 0, pos }; this.startSource(); }
      this.emit('timeupdate');
    }
    setLoop(loop) {
      const pos = this.position();
      const moved = loop.start !== this.loop.start || loop.end !== this.loop.end;
      this.loop = { ...loop };
      if (moved) this.applyCrossfade();
      if (!this.source) return;
      const reenter = loop.enabled && pos >= loop.end;
      if (moved || reenter) {
        // New points need a new source (it holds its own copy of the buffer); re-entering a passed loop jumps to its start.
        this.stopSource(); this.anchor = { time: 0, pos: reenter ? loop.start : pos }; this.startSource();
      } else {
        this.anchor = { time: this.context.currentTime, pos };
        this.source.loop = loop.enabled && loop.end > loop.start;
      }
    }
    // 4 ms crossfade at the loop start, blended with what follows the loop end, so the wrap never clicks.
    applyCrossfade() {
      const buffer = this.buffer;
      if (!buffer) return;
      if (this.region) { this.region.data.forEach((samples, channel) => buffer.getChannelData(channel).set(samples, this.region.index)); this.region = null; }
      const { start, end } = this.loop, rate = buffer.sampleRate;
      const size = Math.round(rate * 0.004), from = Math.round(start * rate), to = Math.round(end * rate);
      if (!(end > start) || to - from < size * 4 || to + size > buffer.length) return;
      this.region = { index: from, data: [] };
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const samples = buffer.getChannelData(channel);
        this.region.data.push(samples.slice(from, from + size));
        for (let i = 0; i < size; i++) {
          const angle = (i + 0.5) / size * Math.PI / 2;
          samples[from + i] = samples[from + i] * Math.sin(angle) + samples[to + i] * Math.cos(angle);
        }
      }
    }
  }

  window.LaquilaLoopEngine = LoopEngine;
})();
