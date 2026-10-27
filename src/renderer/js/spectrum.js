'use strict';

// Espectro: lê o analisador do Mixer (a soma dos decks, antes do volume do player); o desenho para quando a música para e as barras caem a zero.
(() => {
  const L = window.Laquila;
  const { $ } = L;
  const { player, onMedia, mixer } = L.player;
  const spectrum = { data: new Uint8Array(mixer.analyser.frequencyBinCount), levels: [], peaks: [], frame: 0 };
  const meter = { context: mixer.context, analyser: mixer.analyser, data: spectrum.data };
  const SPECTRUM_LOW = 30, SPECTRUM_HIGH = 16000;
  function drawSpectrum() {
    spectrum.frame = 0;
    const canvas = $('spectrumCanvas');
    const box = canvas.getBoundingClientRect();
    if (!box.width || document.hidden) return; // Hidden tab or window: no drawing, no CPU.
    const dpr = window.devicePixelRatio || 1, width = box.width, height = box.height;
    if (canvas.width !== Math.round(width * dpr)) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
    const context = canvas.getContext('2d');
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    const count = Math.max(24, Math.min(96, Math.floor(width / 7)));
    const playing = !player.media.paused;
    if (playing) meter.analyser.getByteFrequencyData(meter.data);
    const binHz = meter.context.sampleRate / meter.analyser.fftSize;
    const high = Math.min(SPECTRUM_HIGH, meter.context.sampleRate / 2);
    const gap = 2, barWidth = (width - gap * (count - 1)) / count;
    let active = false;
    for (let i = 0; i < count; i++) {
      // Logarithmic bands, like the ear and the response curve.
      const from = SPECTRUM_LOW * Math.pow(high / SPECTRUM_LOW, i / count), to = SPECTRUM_LOW * Math.pow(high / SPECTRUM_LOW, (i + 1) / count);
      let value = 0;
      if (playing) for (let bin = Math.floor(from / binHz); bin <= Math.min(meter.data.length - 1, Math.ceil(to / binHz)); bin++) value = Math.max(value, meter.data[bin]);
      const level = Math.max(value / 255, (spectrum.levels[i] || 0) * 0.86);
      spectrum.levels[i] = level;
      spectrum.peaks[i] = Math.max(level, (spectrum.peaks[i] || 0) - 0.012);
      if (level > 0.004 || spectrum.peaks[i] > 0.004) active = true;
      const x = i * (barWidth + gap), barHeight = Math.max(1, level * (height - 3));
      const gradient = context.createLinearGradient(0, height, 0, height - barHeight);
      gradient.addColorStop(0, '#764b27'); gradient.addColorStop(1, level > 0.85 ? '#fa754c' : '#f5a34e');
      context.fillStyle = gradient;
      context.fillRect(x, height - barHeight, barWidth, barHeight);
      if (spectrum.peaks[i] > 0.03) { context.fillStyle = '#ffbc75'; context.fillRect(x, height - 2 - spectrum.peaks[i] * (height - 3), barWidth, 1.5); }
    }
    if (playing || active) spectrum.frame = requestAnimationFrame(drawSpectrum);
  }
  const startSpectrum = () => { if (!spectrum.frame) spectrum.frame = requestAnimationFrame(drawSpectrum); };
  onMedia('playing', startSpectrum);
  onMedia('pause', startSpectrum); // Lets the bars fall to zero, then stops.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !player.media.paused) startSpectrum(); });
  $('tabPlayer').addEventListener('click', () => requestAnimationFrame(startSpectrum));
})();
