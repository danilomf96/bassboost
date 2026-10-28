(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BassBoostStudio = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Estúdio Lite: o programa principal manda quadros de estado à janela Program (que só mostra a imagem, sem som), e a janela
  // Program se mantém no tempo do deck pelo plano de cada camada. As duas pontas usam este módulo.
  const COVERS = Object.freeze(['live', 'black', 'standby']);
  const ID = /^[0-9a-f-]{36}$/;
  const number = (value, min, max, fallback) => typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

  // Valida um quadro vindo do renderer antes de repassá-lo: duas camadas (deck A e B), a cobertura e o atraso do vídeo.
  function cleanFrame(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.layers) || raw.layers.length !== 2) return null;
    const layers = raw.layers.map(layer => ({
      id: typeof layer?.id === 'string' && ID.test(layer.id) ? layer.id : '',
      playing: layer?.playing === true,
      time: number(layer?.time, 0, 1e6, 0),
      rate: number(layer?.rate, 0.25, 4, 1),
      opacity: number(layer?.opacity, 0, 1, 0)
    }));
    return { layers, cover: COVERS.includes(raw.cover) ? raw.cover : 'live', delay: number(raw.delay, -2, 2, 0), sentAt: number(raw.sentAt, 0, 1e15, 0) };
  }

  // O que a camada de vídeo da janela Program deve fazer agora. O tempo esperado é o do deck, adiantado pelo que passou desde o
  // envio do quadro, menos o atraso do som (o áudio sai atrasado pela placa; a imagem espera por ele). Desvio grande: salta.
  // Desvio pequeno: acerta pela velocidade, sem salto visível.
  const SEEK_ABOVE = 0.3, PAUSED_SEEK_ABOVE = 0.05, MAX_NUDGE = 0.05;
  function planLayer({ now, sentAt, layer, delay, video }) {
    const expected = Math.max(0, layer.time + (layer.playing ? Math.max(0, now - sentAt) / 1000 * layer.rate : 0) - delay);
    const ready = video.readyState >= 1;
    if (!layer.playing) return { play: false, seek: ready && Math.abs(video.time - expected) > PAUSED_SEEK_ABOVE ? expected : null, rate: layer.rate };
    const diff = video.time - expected; // positivo: a imagem está adiantada
    if (ready && Math.abs(diff) > SEEK_ABOVE) return { play: true, seek: expected, rate: layer.rate };
    const nudge = Math.max(-MAX_NUDGE, Math.min(MAX_NUDGE, -diff * 0.5));
    return { play: true, seek: null, rate: layer.rate * (1 + nudge) };
  }

  return Object.freeze({ COVERS, cleanFrame, planLayer, SEEK_ABOVE, MAX_NUDGE });
});
