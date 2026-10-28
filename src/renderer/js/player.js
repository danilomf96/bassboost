'use strict';

// Player: os decks (dois <audio> e o LoopEngine, todos no grafo do Mixer), a Troca suave e o transporte. O estado fica em L.player; os módulos da lista,
// do espectro, das saídas e do editor de loop (carregados depois) leem dele e registram ali o que os outros precisam chamar.
(() => {
  const L = window.Laquila;
  const { $, notify, setAlert } = L;
  const LoopEngine = window.LaquilaLoopEngine;
  const math = window.BassBoostMix;
  const beatSync = window.BassBoostSync;
  const P = L.player = {};
  const mixer = new window.LaquilaMixer();
  const loopEngine = new LoopEngine(mixer.context);
  // Two media decks (<video> elements: they play audio files too and also carry the picture of a video): player.audio is the active
  // one; the other receives the next track during a smooth change (Troca suave) or waits cued in the Estúdio (Preview).
  const decks = [document.createElement('video'), document.createElement('video')];
  const player = { audio: decks[0], level: 1, tracks: [], index: -1, scrubbing: false, loopOn: true, taps: [], loopTrackId: '', reportedPlaying: false };
  player.media = player.audio;
  for (const deck of decks) {
    deck.preload = 'metadata'; deck.playsInline = true;
    deck.crossOrigin = 'anonymous'; // Required to route the audio through Web Audio (see laquila-media CORS headers).
  }
  decks.forEach((deck, i) => mixer.attach(deck, i ? 'b' : 'a'));
  mixer.attach(loopEngine);
  mixer.onProblem = stopped => setAlert('mixer', stopped ? 'A saída de áudio do player parou e não voltou sozinha. Escolha a saída do palco de novo ou reinicie o programa.' : '');
  // A file the decoder refuses. For video the usual cause is the codec (phones record H.265/HEVC, which this player cannot decode).
  const failMessage = (track, tail = '') => track.kind === 'video'
    ? `Não foi possível reproduzir o vídeo "${track.name}". O programa toca MP4 em H.264 e WebM; vídeo em H.265 (HEVC), comum em celular, precisa ser convertido.${tail}`
    : `Não foi possível tocar "${track.name}".${tail || ' Confira se o arquivo abre em outro programa.'}`;
  const trackURL = track => 'laquila-media://track/' + encodeURIComponent(track.id);
  const clock = seconds => Number.isFinite(seconds) && seconds >= 0 ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : '0:00';
  const currentTrack = () => player.tracks[player.index] || null;
  const playable = () => player.tracks.some(track => !track.missing);
  // Pré-escuta: um terceiro <audio>, que toca só na saída do fone (outputs.js).
  const cue = { audio: new Audio(), index: -1 };
  cue.audio.preload = 'metadata';
  // Troca suave: the next track starts at its first sound on a free engine (the other <audio> deck or the loop engine) and the
  // two cross with equal-power curves. The old one only starts fading once the new one really plays, so the floor never goes
  // silent; if the new one fails, the old one keeps playing. Two loop tracks in a row still change directly (one loop engine).
  const mix = { gains: new Map(), transition: null };
  const engines = () => [...decks, loopEngine];
  const smoothOn = () => $('smoothToggle').getAttribute('aria-checked') === 'true';
  // Short tracks cross for at most a third of their sound.
  const fadeSeconds = track => Math.max(0.3, Math.min(Number($('smoothSeconds').value) || 3, track?.analysis ? (track.analysis.end - track.analysis.start) / 3 : Infinity));
  function setGain(engine, gain) { mix.gains.set(engine, gain); mixer.setFader(engine, gain); }
  function stopEngine(engine) { if (engine === loopEngine) loopEngine.unload(); else stopElement(engine); setGain(engine, 1); applyTrims({ onlyIdle: true }); }
  // Ganho automático (aba Mixer): cada música entra no nível do alvo de LUFS. Desligado por padrão, para o som ser o do arquivo.
  // O trim vale quando a música é posta no deck; uma análise que termina com a música já tocando só vale na próxima vez.
  const autoGain = { on: false, target: math.DEFAULT_LUFS_TARGET };
  try {
    autoGain.on = localStorage.getItem('bassboost.mixer.autogain') === 'true';
    const stored = Number(localStorage.getItem('bassboost.mixer.autogain.alvo'));
    if (math.LUFS_TARGETS.includes(stored)) autoGain.target = stored;
  } catch {}
  const trimFor = track => autoGain.on ? math.trimDb(track?.analysis?.lufs, autoGain.target) : 0;
  function applyTrims({ smooth = false, onlyIdle = false } = {}) {
    decks.forEach((deck, i) => { if (!(onlyIdle && !deck.paused)) mixer.setTrim(deck, trimFor(deckTrack(i)), smooth); });
    if (!(onlyIdle && !loopEngine.paused)) mixer.setTrim(loopEngine, trimFor(loopEngine.trackId ? player.tracks.find(track => track.id === loopEngine.trackId) : null), smooth);
  }
  function setAutoGain(change) {
    Object.assign(autoGain, change);
    try { localStorage.setItem('bassboost.mixer.autogain', String(autoGain.on)); localStorage.setItem('bassboost.mixer.autogain.alvo', String(autoGain.target)); } catch {}
    applyTrims({ smooth: true }); P.renderMixer?.();
  }
  // Ends a change at once: one still loading is dropped (the old track goes on), one already crossing completes.
  function settle() {
    const transition = mix.transition;
    if (!transition) return;
    mix.transition = null;
    clearInterval(transition.timer);
    if (transition.ramping) { stopEngine(transition.from); setGain(transition.to, 1); P.frameNow?.(); return; }
    stopEngine(transition.to);
    setGain(transition.from, 1);
    player.media = transition.from;
    if (transition.from !== loopEngine) player.audio = transition.from;
    player.index = player.tracks.findIndex(item => item.id === transition.fromId);
    P.frameNow?.();
  }
  // The crossing itself: the old engine goes down and the new one up with equal-power curves. progress (0 to 1) also drives the picture
  // of the Program window (the new video fades in over the old one), so the sound and the picture change together.
  function startRamp(transition, seconds) {
    const { from, to } = transition;
    transition.ramping = true; transition.progress = 0;
    const started = performance.now(), duration = Math.max(1, seconds * 1000);
    transition.timer = setInterval(() => {
      const t = Math.min(1, (performance.now() - started) / duration);
      transition.progress = t;
      setGain(from, Math.cos(t * Math.PI / 2));
      setGain(to, Math.sin(t * Math.PI / 2));
      P.frameNow?.();
      if (t >= 1) settle();
    }, 30);
  }
  async function playIndex(index) {
    const track = player.tracks[index];
    if (!track) return;
    if (track.missing) { notify(`O arquivo "${track.name}" não foi encontrado. Remova-o da lista ou restaure o arquivo.`); return; }
    settle();
    if (otherDeckPlaying()) { notify('O outro deck está tocando. Pause-o ou ejete antes de trocar de música por aqui.'); return; }
    const from = player.media, fromId = currentTrack()?.id, smooth = smoothOn();
    const to = track.loop ? loopEngine : from === player.audio ? decks.find(deck => deck !== player.audio) : player.audio;
    const startAt = smooth && track.kind !== 'video' ? track.analysis?.start ?? 0 : 0; // with Troca suave, every track starts at its first sound; a video, at its first frame
    player.index = index;
    player.loopOn = true;
    if (!smooth || !fromId || fromId === track.id || from.paused || to === from) { await switchTo(track, startAt); return; }
    const transition = { from, to, fromId, ramping: false, timer: 0 };
    mix.transition = transition;
    setGain(to, 0);
    try {
      player.media = to;
      if (to === loopEngine) {
        P.renderPlayer(); P.setLoopInfo('Preparando o loop...');
        await loopEngine.load(trackURL(track), track.id);
        if (mix.transition !== transition) return; // another change took over while decoding
        applyTrims({ onlyIdle: true });
        loopEngine.setLoop(P.loopPoints(track));
        loopEngine.currentTime = startAt;
        await loopEngine.play();
      } else {
        player.audio = to;
        to.src = trackURL(track);
        to.currentTime = startAt;
        applyTrims({ onlyIdle: true });
        P.renderPlayer();
        await mixer.resume();
        await to.play();
      }
      if (mix.transition !== transition) return;
      startRamp(transition, fadeSeconds(track));
    } catch (error) {
      if (mix.transition !== transition) return;
      settle(); // still loading: drops the new track, the old one keeps playing at full level
      if (error.name !== 'AbortError') notify(failMessage(track, ' A música que estava tocando continua.'));
    }
    P.renderPlayer();
  }
  // Direct change (Troca suave off, nothing playing, or loop after loop): the other engines stop at once.
  async function switchTo(track, startAt) {
    try {
      if (track.loop) {
        for (const deck of decks) stopEngine(deck);
        setGain(loopEngine, 1);
        player.media = loopEngine;
        P.renderPlayer(); P.setLoopInfo('Preparando o loop...');
        await loopEngine.load(trackURL(track), track.id);
        if (currentTrack()?.id !== track.id) return; // another track was chosen while decoding
        applyTrims({ onlyIdle: true });
        loopEngine.setLoop(P.loopPoints(track));
        loopEngine.currentTime = startAt;
        await loopEngine.play();
      } else {
        loopEngine.unload();
        stopEngine(decks.find(deck => deck !== player.audio));
        setGain(player.audio, 1);
        player.media = player.audio;
        player.audio.src = trackURL(track);
        player.audio.currentTime = startAt;
        applyTrims({ onlyIdle: true });
        P.renderPlayer();
        await mixer.resume();
        await player.audio.play();
      }
    } catch (error) { if (error.name !== 'AbortError') notify(track.kind === 'video' ? failMessage(track) : `Não foi possível tocar "${track.name}".`); }
    P.renderPlayer();
  }
  function stopElement(element = player.audio) { element.pause(); element.removeAttribute('src'); element.load(); }
  function nextPlayable(from) { for (let i = from + 1; i < player.tracks.length; i++) if (!player.tracks[i].missing) return i; return -1; }
  async function togglePlay() {
    settle(); // pause or play during a change resolves it first
    if (!currentTrack()) { const first = nextPlayable(-1); if (first >= 0) await playIndex(first); return; }
    if (player.media.paused) { try { await mixer.resume(); await player.media.play(); } catch (error) { if (error.name !== 'AbortError') notify('Não foi possível continuar a música.'); } }
    else player.media.pause();
  }
  function previous() {
    if (!currentTrack()) return;
    if (player.media.currentTime > 3 || player.index === 0) { player.media.currentTime = 0; return; }
    let i = player.index - 1; while (i > 0 && player.tracks[i].missing) i--;
    playIndex(i);
  }
  function next() { const i = nextPlayable(player.index); if (i >= 0) playIndex(i); }
  // Decks do Mixer: cada <audio> recebe uma música da lista e toca por conta própria, sem a Troca suave; o crossfader e o EQ
  // (mixer.js) fazem a mistura. O deck ativo é o que o player mostra (título, progresso, atalhos). Qual música está num deck sai do
  // src do <audio>, então não há um segundo estado para ficar fora de sincronia.
  const deckTrack = i => { const src = decks[i].getAttribute('src'); return src ? player.tracks.find(track => trackURL(track) === src) || null : null; };
  const otherDeckPlaying = () => decks.some(deck => deck !== player.media && !deck.paused && deck.getAttribute('src'));
  function activateDeck(i) {
    player.audio = player.media = decks[i];
    player.index = player.tracks.findIndex(track => track.id === deckTrack(i)?.id);
    player.loopOn = true;
    P.renderPlayer(); P.renderProgress();
  }
  // activate false (o Preview do Estúdio): carregar não muda o que está no ar; só vale para o deck que o player já mostra.
  function loadToDeck(i, index, { activate = true } = {}) {
    const track = player.tracks[index];
    if (!track) return;
    if (track.missing) { notify(`O arquivo "${track.name}" não foi encontrado. Remova-o da lista ou restaure o arquivo.`); return; }
    settle();
    const deck = decks[i];
    if (!deck.paused) { notify(`O deck ${'AB'[i]} está tocando. Pause ou ejete antes de carregar outra música.`); return; }
    deck.src = trackURL(track);
    deck.currentTime = track.kind === 'video' ? 0 : track.analysis?.start ?? 0; // música pronta no primeiro som; vídeo, no primeiro quadro
    applyTrims({ onlyIdle: true });
    if (player.media === deck || (activate && !currentTrack())) activateDeck(i);
    P.renderPlayer(); P.renderMixer?.();
  }
  async function playDeck(i) {
    const deck = decks[i];
    if (!deckTrack(i)) return;
    settle();
    if (!deck.paused) { deck.pause(); return; }
    if (!loopEngine.paused) { notify('O loop está tocando no player. Pare-o antes de tocar um deck.'); return; }
    await mixer.resume();
    activateDeck(i);
    try { await deck.play(); } catch (error) { if (error.name !== 'AbortError') notify(`Não foi possível tocar o deck ${'AB'[i]}.`); }
  }
  function ejectDeck(i) {
    const deck = decks[i];
    settle();
    stopEngine(deck);
    if (player.media === deck) {
      const other = decks.findIndex((item, j) => j !== i && deckTrack(j));
      if (other >= 0) activateDeck(other); else { player.index = -1; P.renderPlayer(); P.renderProgress(); }
    } else P.renderPlayer();
    P.renderMixer?.();
  }
  // Andamento e sincronia dos decks (fase 4). O andamento é a velocidade de reprodução (de -8% a +8%), com o tom travado: a música fica mais
  // rápida ou mais lenta sem mudar de nota. A sincronia usa o BPM e o início da batida que a análise mediu.
  const tempoPercent = i => Math.round((decks[i].playbackRate - 1) * 1000) / 10;
  function setTempo(i, percent) {
    const limit = beatSync.MAX_TEMPO_PCT;
    decks[i].preservesPitch = true;
    decks[i].playbackRate = 1 + Math.max(-limit, Math.min(limit, Number.isFinite(percent) ? percent : 0)) / 100;
    P.renderMixer?.(); P.frameNow?.();
  }
  // Se o deck i pode ser sincronizado com o outro, e se não, por quê (o botão mostra o motivo).
  function syncStatus(i) {
    const follower = deckTrack(i), master = deckTrack(1 - i);
    if (!follower || !master) return { ok: false, reason: 'Carregue uma música nos dois decks.' };
    if (!beatSync.usable(follower.analysis) || !beatSync.usable(master.analysis)) return { ok: false, reason: 'A análise ainda não mediu o BPM e a batida dos dois decks com confiança.' };
    if (!beatSync.matchRate(follower.analysis.bpm, master.analysis.bpm * decks[1 - i].playbackRate)) return { ok: false, reason: `Os andamentos diferem em mais de ${beatSync.MAX_TEMPO_PCT}%.` };
    return { ok: true, reason: `Iguala o andamento ao do deck ${'AB'[1 - i]} e alinha as batidas (com os dois tocando).` };
  }
  // SYNC: o deck i acerta o andamento pelo do outro e, se os dois estão tocando, desloca a música para as batidas caírem juntas. Saltar na
  // música leva um tempo até a imagem e o som voltarem; esse atraso é medido no primeiro salto e descontado nos seguintes.
  async function syncDeck(i) {
    const status = syncStatus(i);
    if (!status.ok) { notify(status.reason); return false; }
    const follower = decks[i], master = decks[1 - i];
    const fa = deckTrack(i).analysis, ma = deckTrack(1 - i).analysis;
    setTempo(i, (beatSync.matchRate(fa.bpm, ma.bpm * master.playbackRate).rate - 1) * 100);
    const bpmText = value => value.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    let message = `Deck ${'AB'[i]} no andamento do deck ${'AB'[1 - i]}: ${bpmText(fa.bpm * follower.playbackRate)} BPM.`;
    if (follower.paused || master.paused) message += ' Com os dois tocando, use SYNC de novo para alinhar as batidas.';
    else {
      let lag = 0.05;
      for (let attempt = 0; attempt < 4; attempt++) {
        const shift = beatSync.phaseShift({ time: master.currentTime, bpm: ma.bpm, grid: ma.grid, rate: master.playbackRate }, { time: follower.currentTime, bpm: fa.bpm, grid: fa.grid, rate: follower.playbackRate });
        if (Math.abs(shift) < 0.015) break;
        const started = performance.now();
        follower.currentTime = Math.max(0, follower.currentTime + shift + lag * follower.playbackRate);
        await new Promise(resolve => { const done = () => { follower.removeEventListener('seeked', done); resolve(); }; follower.addEventListener('seeked', done); setTimeout(done, 700); });
        lag = Math.min(0.4, (performance.now() - started) / 1000);
      }
      message += ' Batidas alinhadas.';
    }
    notify(message, 'info');
    return true;
  }
  // Estúdio: o que espera pronto no Preview (o deck que não está no ar) vai ao ar. seconds 0 é o corte; maior que 0 é o fade, que cruza o
  // som e a imagem juntos. O que estava no ar sai (o deck fica vazio e vira o novo Preview).
  async function takePreview(seconds, previewIndex) {
    const to = decks[previewIndex];
    if (!deckTrack(previewIndex)) { notify('Carregue uma música ou um vídeo no Preview antes de dar o Take.'); return false; }
    settle();
    if (!to.paused) { notify('O Preview já está tocando.'); return false; }
    const from = player.media, fromId = currentTrack()?.id;
    const onAir = from !== to && !from.paused;
    await mixer.resume();
    if (!onAir) {
      activateDeck(previewIndex);
      setGain(to, 1);
      try { await to.play(); } catch (error) { if (error.name !== 'AbortError') notify(failMessage(deckTrack(previewIndex))); return false; }
      return true;
    }
    const transition = { from, to, fromId, ramping: false, timer: 0, progress: 0 };
    mix.transition = transition;
    setGain(to, 0);
    activateDeck(previewIndex);
    try { await to.play(); }
    catch (error) {
      if (mix.transition === transition) { settle(); if (error.name !== 'AbortError') notify(failMessage(deckTrack(previewIndex) || { kind: 'audio', name: 'Preview' }, ' O que estava no ar continua.')); }
      return false;
    }
    if (mix.transition !== transition) return false;
    if (seconds > 0) startRamp(transition, seconds);
    else { transition.ramping = true; settle(); }
    return true;
  }
  // PFL: ouvir um deck ao vivo só no fone. Exige uma saída de fone escolhida, como a pré-escuta da lista.
  function togglePfl(i) {
    if (mixer.strips.get(decks[i]).pflOn) { mixer.setPfl(decks[i], false); P.renderMixer?.(); return; }
    if (!$('cueOutput').value) { notify('Escolha a saída do fone (pré-escuta) para ouvir o deck sem ir ao palco.'); return; }
    if ($('cueOutput').value === $('stageOutput').value) notify('Fone e palco estão na mesma saída: a pré-escuta vai tocar no palco.', 'info');
    mixer.setPfl(decks[i], true); P.renderMixer?.();
  }
  // Uma música removida da lista sai do deck onde estava carregada.
  function dropOrphanDecks() { decks.forEach((deck, i) => { if (deck.getAttribute('src') && !deckTrack(i)) stopEngine(deck); }); }
  // Every engine reports the same events; only the active one drives the player (the one fading out is ignored).
  const onMedia = (name, handler) => { for (const media of engines()) media.addEventListener(name, event => { if (event.target === player.media) handler(event); }); };
  for (const name of ['play', 'pause']) onMedia(name, () => P.renderPlayer());
  onMedia('timeupdate', () => {
    P.renderProgress();
    // Avançar sozinho with Troca suave: the next track comes in before the sound of this one ends (its analysed end, with 1 s
    // to load), so the floor hears neither the silent tail nor the loading. A loop that is on holds the track.
    const track = currentTrack(), info = track?.analysis;
    if (!info || mix.transition || otherDeckPlaying() || player.media.paused || !smoothOn() || $('autoNextToggle').getAttribute('aria-checked') !== 'true') return;
    if (player.media === loopEngine && player.loopOn) return;
    const next = nextPlayable(player.index);
    if (next >= 0 && player.media.currentTime >= info.end - fadeSeconds(track) - 1) playIndex(next);
  });
  onMedia('loadedmetadata', () => { P.renderProgress(); P.renderPlayer(); });
  onMedia('ended', () => {
    const i = $('autoNextToggle').getAttribute('aria-checked') === 'true' && !otherDeckPlaying() ? nextPlayable(player.index) : -1;
    if (i >= 0) playIndex(i); else { P.renderPlayer(); P.renderProgress(); }
  });
  decks.forEach((deck, i) => deck.addEventListener('error', () => {
    const track = deckTrack(i);
    if (!track || !deck.getAttribute('src')) return;
    notify(failMessage(track));
    P.renderPlayer();
  }));
  // Quando o deck ativo para (pausa ou fim) e o outro está tocando, o player passa a mostrar o que continua no ar.
  for (const deck of decks) for (const name of ['pause', 'ended']) deck.addEventListener(name, () => {
    const other = decks.findIndex(item => item !== deck);
    if (deck !== player.media || mix.transition || decks[other].paused || !deckTrack(other)) return;
    activateDeck(other);
  });
  $('playButton').addEventListener('click', togglePlay);
  $('prevButton').addEventListener('click', previous);
  $('nextButton').addEventListener('click', next);
  $('seekBar').addEventListener('input', () => {
    player.scrubbing = true;
    if (Number.isFinite(player.media.duration)) { player.media.currentTime = $('seekBar').valueAsNumber / 1000 * player.media.duration; $('timeCurrent').textContent = clock(player.media.currentTime); }
  });
  $('seekBar').addEventListener('change', () => { player.scrubbing = false; });
  // The player volume is the mixer's master level, after the faders (the crossing curve of each engine).
  $('playerVolume').addEventListener('input', () => {
    player.level = $('playerVolume').valueAsNumber / 100;
    mixer.setLevel(player.level);
    $('playerVolumeValue').textContent = $('playerVolume').value + '%';
  });
  $('autoNextToggle').addEventListener('click', () => $('autoNextToggle').setAttribute('aria-checked', String($('autoNextToggle').getAttribute('aria-checked') !== 'true')));
  // Troca suave (on by default) and its length are remembered.
  try { if (localStorage.getItem('bassboost.troca.suave') === 'false') $('smoothToggle').setAttribute('aria-checked', 'false'); } catch {}
  $('smoothToggle').addEventListener('click', () => {
    const on = $('smoothToggle').getAttribute('aria-checked') !== 'true';
    $('smoothToggle').setAttribute('aria-checked', String(on));
    try { localStorage.setItem('bassboost.troca.suave', String(on)); } catch {}
  });
  L.rememberedSelect($('smoothSeconds'), 'bassboost.troca.segundos', '3');
  // Read-only view of the decks, for diagnostics and the QA harness.
  window.laquilaMix = Object.freeze({
    snapshot: () => ({
      context: mixer.context.state,
      level: Number(mixer.master.gain.value.toFixed(3)),
      crossfader: mixer.crossfader,
      autoGain: { ...autoGain },
      transition: mix.transition ? (mix.transition.ramping ? 'cruzando' : 'carregando') : '',
      decks: engines().map((engine, i) => ({ deck: ['A', 'B', 'loop'][i], active: engine === player.media, playing: !engine.paused, gain: Number((mix.gains.get(engine) ?? 1).toFixed(3)), rate: Number((engine.playbackRate || 1).toFixed(4)), fader: Number(mixer.faders.get(engine).gain.value.toFixed(3)), trim: mixer.strips.get(engine).trimDb, pfl: mixer.strips.get(engine).pflOn, crossfade: Number(mixer.strips.get(engine).crossfade.gain.value.toFixed(3)), eq: mixer.strips.get(engine).bands, time: Number((engine.currentTime || 0).toFixed(2)) }))
    })
  });
  Object.assign(P, { setTempo, tempoPercent, syncStatus, syncDeck, takePreview, togglePfl, autoGain, setAutoGain, applyTrims, mixer, loopEngine, decks, player, mix, cue, trackURL, clock, currentTrack, playable, engines, onMedia, settle, stopElement, stopEngine, playIndex, deckTrack, loadToDeck, playDeck, ejectDeck, dropOrphanDecks });
})();
