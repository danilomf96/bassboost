(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BassBoostSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Sincronia de dois decks pelo BPM e pelo início da batida (grid) da análise. Tudo em segundos de mídia, que é o tempo do deck;
  // a velocidade de reprodução (rate) é o que faz o tempo de parede correr mais rápido ou mais devagar que o da mídia.
  const MAX_TEMPO_PCT = 8; // alcance do ajuste de andamento, como nos toca-discos
  const MIN_CONFIDENCE = 0.25; // abaixo disso o BPM da análise é um palpite
  const TEMPO_FACTORS = Object.freeze([1, 2, 0.5]); // a música pode ter sido medida em tempo dobrado ou pela metade

  // A análise serve para sincronizar se mediu o BPM e o início da batida com alguma confiança.
  const usable = analysis => Boolean(analysis) && typeof analysis.bpm === 'number' && analysis.bpm > 0 && typeof analysis.grid === 'number'
    && typeof analysis.bpmConfidence === 'number' && analysis.bpmConfidence >= MIN_CONFIDENCE;

  // Posição na batida, de 0 (em cima do tempo) a 1 (exclusive).
  function beatPhase(time, bpm, grid) {
    const beats = (time - grid) * bpm / 60;
    return beats - Math.floor(beats);
  }

  // A velocidade que faz a música do seguidor bater no andamento de destino (já com a velocidade do outro deck). Tenta o tempo normal,
  // o dobro e a metade e fica com o que pede menos ajuste; mais que o alcance, devolve null.
  function matchRate(followerBpm, targetBpm, maxPct = MAX_TEMPO_PCT) {
    if (!(followerBpm > 0) || !(targetBpm > 0)) return null;
    let best = null;
    for (const factor of TEMPO_FACTORS) {
      const rate = targetBpm * factor / followerBpm;
      if (Math.abs(rate - 1) * 100 <= maxPct + 1e-9 && (!best || Math.abs(rate - 1) < Math.abs(best.rate - 1))) best = { rate, factor };
    }
    return best;
  }

  // Quantos segundos de mídia o seguidor deve andar (ou voltar) para a próxima batida dele cair junto com a próxima do mestre.
  // Cada deck é { time, bpm, grid, rate }. O resultado fica entre meia batida do seguidor para cada lado, então nunca é um salto grande.
  function phaseShift(master, follower) {
    const wallBeat = deck => 60 / (deck.bpm * deck.rate);
    const untilNext = deck => (1 - beatPhase(deck.time, deck.bpm, deck.grid)) * wallBeat(deck);
    const period = wallBeat(follower);
    let late = untilNext(follower) - untilNext(master); // segundos de parede em que a batida do seguidor chega depois da do mestre
    late -= Math.round(late / period) * period;
    return late * follower.rate;
  }

  return Object.freeze({ MAX_TEMPO_PCT, MIN_CONFIDENCE, TEMPO_FACTORS, usable, beatPhase, matchRate, phaseShift });
});
