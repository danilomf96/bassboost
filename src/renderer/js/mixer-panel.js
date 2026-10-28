'use strict';

// Aba Mixer: dois decks (música, tom e BPM, forma de onda com batidas, play, andamento e SYNC, EQ de três bandas com kill) e o crossfader.
// As músicas vêm da lista do player (botões A e B); o áudio é do Mixer (mixer.js) e as ações dos decks são do player.js. Aqui só se desenha
// e se ligam os controles.
(() => {
  const L = window.Laquila;
  const { $ } = L;
  const P = L.player;
  const { mixer, decks, player, loopEngine, clock } = P;
  const math = window.BassBoostMix;
  const analysis = window.BassBoostAnalysis;
  const cap = text => text[0].toUpperCase() + text.slice(1);
  const dbText = db => (db > 0 ? '+' : '') + String(db).replace('.', ',');
  const percentText = percent => `${percent > 0 ? '+' : ''}${percent.toFixed(1).replace('.', ',')}%`;
  const bpmText = bpm => bpm.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const PLAY = '<svg class="play-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg><svg class="pause-icon" viewBox="0 0 24 24" aria-hidden="true" hidden><path d="M6 4h4v16H6zM14 4h4v16h-4z" /></svg>';

  function deckTemplate(i) {
    const letter = 'AB'[i];
    const bands = math.EQ_BANDS.map(band => `<div class="deck-band">
          <span class="deck-band-name">${band.label}</span>
          <input id="deck${i}Eq${cap(band.id)}" type="range" min="${math.EQ_MIN_DB}" max="${math.EQ_MAX_DB}" step="0.5" value="0" aria-label="${band.label} do deck ${letter}, em dB" title="Duplo clique: volta a 0 dB" />
          <output id="deck${i}EqValue${cap(band.id)}" for="deck${i}Eq${cap(band.id)}">0</output>
          <button id="deck${i}Kill${cap(band.id)}" type="button" class="kill-button" aria-pressed="false" title="Corta ${band.label.toLowerCase()} por inteiro" aria-label="Cortar ${band.label.toLowerCase()} do deck ${letter}">KILL</button>
        </div>`).join('');
    return `<section class="deck" id="deck${i}" aria-label="Deck ${letter}">
      <header class="deck-head"><h3>DECK ${letter}</h3><span id="deck${i}Meta" class="track-meta"></span><button id="deck${i}Pfl" type="button" class="kill-button pfl-button" aria-pressed="false" title="Ouvir este deck só no fone, antes do crossfader (PFL). Precisa da saída do fone na aba Player." aria-label="PFL do deck ${letter}: ouvir só no fone">PFL</button><button id="deck${i}EqReset" type="button" class="text-button deck-eq-reset" title="Volta as três bandas a 0 dB e desliga os KILL">Zerar EQ</button></header>
      <div class="deck-titleline"><p id="deck${i}Title" class="deck-title"></p><button id="deck${i}Eject" type="button" class="compact-button" disabled title="Para o deck e tira a música dele">Ejetar</button></div>
      <div class="deck-line">
        <button id="deck${i}Play" type="button" class="transport-button transport-main" aria-label="Tocar deck ${letter}" disabled>${PLAY}</button>
        <div class="seek-line"><output id="deck${i}Time" class="time">0:00</output><canvas id="deck${i}Wave" class="deck-wave" role="slider" tabindex="0" aria-label="Posição do deck ${letter}" aria-valuemin="0" aria-valuemax="1000" aria-valuenow="0" aria-disabled="true" title="Clique ou arraste para saltar na música. Setas: 5 s."></canvas><output id="deck${i}Total" class="time">0:00</output></div>
      </div>
      <div class="deck-tempo">
        <span class="deck-band-name">Tempo</span>
        <input id="deck${i}Tempo" type="range" min="-80" max="80" step="1" value="0" aria-label="Andamento do deck ${letter}, em porcentagem" title="De -8% a +8%, sem mudar o tom. Duplo clique: volta a 0." />
        <output id="deck${i}TempoValue" for="deck${i}Tempo">0,0%</output>
        <button id="deck${i}Sync" type="button" class="kill-button sync-button" disabled aria-label="Sincronizar o deck ${letter} com o outro deck">SYNC</button>
      </div>
      <div class="deck-eq" role="group" aria-label="EQ do deck ${letter}">${bands}</div>
    </section>`;
  }
  $('mixerDecks').innerHTML = decks.map((_, i) => deckTemplate(i)).join('');

  // ---- forma de onda: o pico de cada trecho, as batidas medidas, o ponto onde a música está e o que já tocou
  const decoded = new Map();
  const waveOf = track => {
    const text = track?.analysis?.wave;
    if (!text) return null;
    if (!decoded.has(text)) decoded.set(text, analysis.decodeWave(text));
    return decoded.get(text);
  };
  function drawWave(i) {
    const canvas = $(`deck${i}Wave`), deck = decks[i], track = P.deckTrack(i);
    const box = canvas.getBoundingClientRect();
    if (!box.width) return;
    const dpr = window.devicePixelRatio || 1, width = Math.round(box.width * dpr), height = Math.round(box.height * dpr);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, width, height);
    if (!track) return;
    const duration = Number.isFinite(deck.duration) && deck.duration > 0 ? deck.duration : track.analysis?.duration || 0;
    const progress = duration ? Math.min(1, deck.currentTime / duration) : 0;
    const wave = waveOf(track), middle = height / 2;
    if (wave) {
      for (let x = 0; x < width; x++) {
        const amplitude = Math.max(1, wave[Math.min(wave.length - 1, Math.floor(x / width * wave.length))] * (middle - 2));
        context.fillStyle = x / width <= progress ? '#f5a34e' : '#6d5a3c';
        context.fillRect(x, middle - amplitude, 1, amplitude * 2);
      }
    } else {
      context.fillStyle = '#4a4e42'; context.fillRect(0, middle - 0.5, width, 1);
      context.fillStyle = '#7d8577'; context.font = `${10 * dpr}px sans-serif`; context.textBaseline = 'middle';
      context.fillText(track.analyzable === false ? 'sem análise (arquivo grande)' : 'analisando…', 6 * dpr, middle);
    }
    // Batidas: uma marca por tempo e uma mais forte a cada quatro (as da grade medida, que dependem do BPM e do início da batida).
    const info = track.analysis;
    if (duration && info?.bpm && typeof info.grid === 'number') {
      const beat = 60 / info.bpm, spacing = beat / duration * width;
      const every = spacing >= 5 * dpr ? 1 : spacing * 4 >= 5 * dpr ? 4 : 0;
      if (every) {
        for (let n = Math.ceil(-info.grid / beat); info.grid + n * beat < duration; n++) {
          if (n % every) continue;
          const x = Math.round((info.grid + n * beat) / duration * width), strong = n % 4 === 0;
          context.fillStyle = strong ? '#ffffff66' : '#ffffff26';
          context.fillRect(x, strong ? 0 : height * 0.7, 1, strong ? height : height * 0.3);
        }
      }
    }
    context.fillStyle = '#ffffff'; context.fillRect(Math.min(width - 2, Math.round(progress * width)), 0, 2, height);
  }
  // Com um deck tocando o ponto avança a cada quadro, não só a cada timeupdate (4 vezes por segundo).
  let animating = false;
  function animate() {
    if ($('mixerPanel').hidden || !decks.some(deck => !deck.paused && deck.getAttribute('src'))) { animating = false; return; }
    decks.forEach((_, i) => drawWave(i));
    requestAnimationFrame(animate);
  }

  function renderDeck(i) {
    const deck = decks[i], track = P.deckTrack(i);
    const playing = Boolean(track) && !deck.paused;
    const section = $(`deck${i}`);
    section.classList.toggle('is-active', player.media === deck && Boolean(track));
    section.classList.toggle('is-playing', playing);
    $(`deck${i}Title`).textContent = track ? track.name : `Vazio · carregue uma música pelo botão ${'AB'[i]} da lista`;
    $(`deck${i}Title`).classList.toggle('is-empty', !track);
    const meta = $(`deck${i}Meta`);
    meta.replaceChildren();
    if (track?.analysis?.key) {
      const key = document.createElement('span'); key.className = 'track-key'; key.textContent = track.analysis.key.code;
      key.style.setProperty('--key-hue', String(analysis.keyHue(track.analysis.key.code)));
      meta.append(key);
    }
    // Ganho aplicado ao deck pelo ganho automático.
    const trim = mixer.strips.get(deck).trimDb;
    if (trim) meta.append(Object.assign(document.createElement('span'), { className: 'deck-trim', textContent: `${dbText(trim)} dB`, title: `Ganho automático: ${dbText(trim)} dB para chegar a ${P.autoGain.target} LUFS` }));
    // BPM de agora: o medido, vezes a velocidade escolhida (é o que vale para a sincronia).
    if (track?.analysis?.bpm) meta.append(Object.assign(document.createElement('span'), { className: 'track-bpm', textContent: `${bpmText(track.analysis.bpm * deck.playbackRate)} BPM`, title: deck.playbackRate === 1 ? 'BPM medido' : `Medido: ${bpmText(track.analysis.bpm)} BPM` }));
    const play = $(`deck${i}Play`);
    play.disabled = !track;
    play.setAttribute('aria-label', `${playing ? 'Pausar' : 'Tocar'} deck ${'AB'[i]}`);
    play.querySelector('.play-icon').toggleAttribute('hidden', playing);
    play.querySelector('.pause-icon').toggleAttribute('hidden', !playing);
    $(`deck${i}Eject`).disabled = !track;
    $(`deck${i}Pfl`).setAttribute('aria-pressed', String(mixer.strips.get(deck).pflOn));
    const { duration, currentTime } = deck;
    $(`deck${i}Time`).textContent = clock(track ? currentTime : 0);
    $(`deck${i}Total`).textContent = clock(track ? duration : 0);
    const wave = $(`deck${i}Wave`), seekable = Boolean(track) && Number.isFinite(duration);
    wave.setAttribute('aria-disabled', String(!seekable));
    wave.setAttribute('aria-valuenow', seekable && duration > 0 ? String(Math.round(currentTime / duration * 1000)) : '0');
    const tempo = $(`deck${i}Tempo`), percent = P.tempoPercent(i);
    if (document.activeElement !== tempo) tempo.value = String(Math.round(percent * 10));
    $(`deck${i}TempoValue`).textContent = percentText(percent);
    const status = P.syncStatus(i), sync = $(`deck${i}Sync`);
    sync.disabled = !status.ok;
    sync.title = status.reason;
    drawWave(i);
  }
  function render() {
    frame = 0;
    if ($('mixerPanel').hidden) return;
    decks.forEach((_, i) => renderDeck(i));
    if (!animating && decks.some(deck => !deck.paused && deck.getAttribute('src'))) { animating = true; requestAnimationFrame(animate); }
    const loopTrack = loopEngine.buffer ? player.tracks.find(track => track.id === loopEngine.trackId) : null;
    $('mixerLoop').hidden = !loopTrack;
    if (loopTrack) $('mixerLoop').textContent = `Loop no player: ${loopTrack.name} · ${loopEngine.paused ? 'parado' : 'tocando'}. O crossfader e o EQ dos decks não agem no loop.`;
  }
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
  for (const media of P.engines()) for (const name of ['play', 'pause', 'ended', 'emptied', 'loadedmetadata', 'durationchange', 'timeupdate', 'ratechange', 'seeked']) media.addEventListener(name, schedule);
  $('tabMixer').addEventListener('click', () => requestAnimationFrame(render));
  new ResizeObserver(schedule).observe($('mixerDecks'));
  // A curva do Equalizer APO não serve à mistura e tira a altura dos decks: some enquanto a aba Mixer está aberta (CSS por data-tab).
  const syncTab = () => { L.elements.appShell.dataset.tab = document.querySelector('#mainTabs [role="tab"][aria-selected="true"]')?.id || ''; };
  new MutationObserver(syncTab).observe($('mainTabs'), { attributes: true, attributeFilter: ['aria-selected'], subtree: true });
  syncTab();
  P.renderMixer = schedule;

  decks.forEach((deck, i) => {
    $(`deck${i}Play`).addEventListener('click', () => P.playDeck(i));
    $(`deck${i}Eject`).addEventListener('click', () => P.ejectDeck(i));
    $(`deck${i}Pfl`).addEventListener('click', () => P.togglePfl(i));
    // A forma de onda é a barra de posição: clicar ou arrastar salta na música.
    const wave = $(`deck${i}Wave`);
    const seekTo = event => {
      if (!P.deckTrack(i) || !Number.isFinite(deck.duration)) return;
      const box = wave.getBoundingClientRect();
      deck.currentTime = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * deck.duration;
      drawWave(i);
    };
    wave.addEventListener('pointerdown', event => { wave.setPointerCapture(event.pointerId); seekTo(event); });
    wave.addEventListener('pointermove', event => { if (wave.hasPointerCapture(event.pointerId)) seekTo(event); });
    wave.addEventListener('keydown', event => {
      if (!P.deckTrack(i) || !Number.isFinite(deck.duration)) return;
      const step = { ArrowLeft: -5, ArrowRight: 5 }[event.key];
      if (step === undefined && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      deck.currentTime = event.key === 'Home' ? 0 : event.key === 'End' ? deck.duration : Math.max(0, Math.min(deck.duration, deck.currentTime + step));
    });
    const tempo = $(`deck${i}Tempo`);
    tempo.addEventListener('input', () => P.setTempo(i, tempo.valueAsNumber / 10));
    tempo.addEventListener('dblclick', () => { tempo.value = '0'; P.setTempo(i, 0); });
    $(`deck${i}Sync`).addEventListener('click', () => P.syncDeck(i));
    const applyBand = band => {
      const slider = $(`deck${i}Eq${cap(band.id)}`), kill = $(`deck${i}Kill${cap(band.id)}`);
      const on = kill.getAttribute('aria-pressed') === 'true';
      mixer.setEq(deck, band.id, slider.valueAsNumber, on);
      $(`deck${i}EqValue${cap(band.id)}`).textContent = on ? 'KILL' : dbText(slider.valueAsNumber);
      slider.closest('.deck-band').classList.toggle('is-killed', on);
    };
    for (const band of math.EQ_BANDS) {
      const slider = $(`deck${i}Eq${cap(band.id)}`), kill = $(`deck${i}Kill${cap(band.id)}`);
      slider.addEventListener('input', () => applyBand(band));
      slider.addEventListener('dblclick', () => { slider.value = '0'; applyBand(band); });
      kill.addEventListener('click', () => { kill.setAttribute('aria-pressed', String(kill.getAttribute('aria-pressed') !== 'true')); applyBand(band); });
    }
    $(`deck${i}EqReset`).addEventListener('click', () => {
      for (const band of math.EQ_BANDS) { $(`deck${i}Eq${cap(band.id)}`).value = '0'; $(`deck${i}Kill${cap(band.id)}`).setAttribute('aria-pressed', 'false'); applyBand(band); }
    });
  });

  // Ganho automático: liga/desliga e o alvo de LUFS (lembrados pelo player.js).
  const gainToggle = $('autoGainToggle'), gainTarget = $('autoGainTarget');
  gainToggle.setAttribute('aria-checked', String(P.autoGain.on));
  gainTarget.value = String(P.autoGain.target);
  gainToggle.addEventListener('click', () => { const on = gainToggle.getAttribute('aria-checked') !== 'true'; gainToggle.setAttribute('aria-checked', String(on)); P.setAutoGain({ on }); });
  gainTarget.addEventListener('change', () => P.setAutoGain({ target: Number(gainTarget.value) }));

  const crossfader = $('crossfader');
  crossfader.addEventListener('input', () => mixer.setCrossfader(crossfader.valueAsNumber / 1000));
  const center = () => { crossfader.value = '500'; mixer.setCrossfader(0.5); };
  crossfader.addEventListener('dblclick', center);
  $('crossfaderCenter').addEventListener('click', center);
})();
