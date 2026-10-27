'use strict';

// Aba Mixer: dois decks (música, tom e BPM, tempo, play, EQ de três bandas com kill) e o crossfader. As músicas vêm da lista do
// player (botões A e B); o áudio é do Mixer (mixer.js) e as ações dos decks são do player.js. Aqui só se desenha e se liga os controles.
(() => {
  const L = window.Laquila;
  const { $ } = L;
  const P = L.player;
  const { mixer, decks, player, loopEngine, clock } = P;
  const math = window.BassBoostMix;
  const analysis = window.BassBoostAnalysis;
  const cap = text => text[0].toUpperCase() + text.slice(1);
  const dbText = db => (db > 0 ? '+' : '') + String(db).replace('.', ',');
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
      <p id="deck${i}Title" class="deck-title"></p>
      <div class="deck-line">
        <button id="deck${i}Play" type="button" class="transport-button transport-main" aria-label="Tocar deck ${letter}" disabled>${PLAY}</button>
        <div class="seek-line"><output id="deck${i}Time" class="time">0:00</output><input id="deck${i}Seek" type="range" min="0" max="1000" step="1" value="0" disabled aria-label="Posição do deck ${letter}" /><output id="deck${i}Total" class="time">0:00</output></div>
        <button id="deck${i}Eject" type="button" class="compact-button" disabled title="Para o deck e tira a música dele">Ejetar</button>
      </div>
      <div class="deck-eq" role="group" aria-label="EQ do deck ${letter}">${bands}</div>
    </section>`;
  }
  $('mixerDecks').innerHTML = decks.map((_, i) => deckTemplate(i)).join('');

  const scrubbing = [false, false];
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
    if (track?.analysis?.bpm) meta.append(Object.assign(document.createElement('span'), { className: 'track-bpm', textContent: `${track.analysis.bpm.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} BPM` }));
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
    const seek = $(`deck${i}Seek`);
    seek.disabled = !track || !Number.isFinite(duration);
    if (!scrubbing[i]) seek.value = track && Number.isFinite(duration) && duration > 0 ? String(Math.round(currentTime / duration * 1000)) : '0';
  }
  function render() {
    frame = 0;
    if ($('mixerPanel').hidden) return;
    decks.forEach((_, i) => renderDeck(i));
    const loopTrack = loopEngine.buffer ? player.tracks.find(track => track.id === loopEngine.trackId) : null;
    $('mixerLoop').hidden = !loopTrack;
    if (loopTrack) $('mixerLoop').textContent = `Loop no player: ${loopTrack.name} · ${loopEngine.paused ? 'parado' : 'tocando'}. O crossfader e o EQ dos decks não agem no loop.`;
  }
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
  for (const media of P.engines()) for (const name of ['play', 'pause', 'ended', 'emptied', 'loadedmetadata', 'durationchange', 'timeupdate']) media.addEventListener(name, schedule);
  $('tabMixer').addEventListener('click', () => requestAnimationFrame(render));
  // A curva do Equalizer APO não serve à mistura e tira a altura dos decks: some enquanto a aba Mixer está aberta (CSS por data-tab).
  const syncTab = () => { L.elements.appShell.dataset.tab = document.querySelector('#mainTabs [role="tab"][aria-selected="true"]')?.id || ''; };
  new MutationObserver(syncTab).observe($('mainTabs'), { attributes: true, attributeFilter: ['aria-selected'], subtree: true });
  syncTab();
  P.renderMixer = schedule;

  decks.forEach((deck, i) => {
    $(`deck${i}Play`).addEventListener('click', () => P.playDeck(i));
    $(`deck${i}Eject`).addEventListener('click', () => P.ejectDeck(i));
    $(`deck${i}Pfl`).addEventListener('click', () => P.togglePfl(i));
    const seek = $(`deck${i}Seek`);
    seek.addEventListener('input', () => {
      scrubbing[i] = true;
      if (Number.isFinite(deck.duration)) { deck.currentTime = seek.valueAsNumber / 1000 * deck.duration; $(`deck${i}Time`).textContent = clock(deck.currentTime); }
    });
    seek.addEventListener('change', () => { scrubbing[i] = false; });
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
