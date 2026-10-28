'use strict';

// Janela Program: mostra a imagem do que está no ar, sem som. Cada quadro do programa principal diz, para o deck A e o B, qual vídeo,
// em que ponto, em que velocidade e com que opacidade; o plano (shared/studio.js) mantém a imagem no tempo do deck, sem saltos.
(() => {
  const studio = window.BassBoostStudio;
  const layers = [0, 1].map(i => document.getElementById('layer' + i));
  const black = document.getElementById('coverBlack'), standby = document.getElementById('coverStandby');
  let standbyVersion = 0;

  function apply(frame) {
    const now = Date.now();
    frame.layers.forEach((layer, i) => {
      const video = layers[i];
      const src = layer.id ? 'laquila-media://track/' + encodeURIComponent(layer.id) : '';
      if (src !== (video.getAttribute('src') || '')) {
        if (src) video.src = src;
        else { video.pause(); video.removeAttribute('src'); video.load(); }
      }
      video.style.opacity = String(src ? layer.opacity : 0);
      if (!src) return;
      const plan = studio.planLayer({ now, sentAt: frame.sentAt, layer, delay: frame.delay, video: { time: video.currentTime, readyState: video.readyState } });
      if (plan.seek !== null) video.currentTime = plan.seek;
      if (video.playbackRate !== plan.rate) video.playbackRate = plan.rate;
      if (plan.play && video.paused) video.play().catch(() => {});
      else if (!plan.play && !video.paused) video.pause();
    });
    black.style.opacity = frame.cover === 'black' ? '1' : '0';
    standby.style.opacity = frame.cover === 'standby' && frame.standby ? '1' : '0';
    if (frame.standby !== standbyVersion) {
      standbyVersion = frame.standby;
      if (standbyVersion) standby.src = 'laquila-media://still/standby?v=' + standbyVersion;
      else standby.removeAttribute('src');
    }
  }

  window.program.onFrame(apply);
  window.program.ready();
  document.addEventListener('keydown', event => { if (event.key === 'Escape') window.program.close(); });
})();
