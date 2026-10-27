'use strict';

// Player: os decks (dois <audio> e o LoopEngine, todos no grafo do Mixer), a Troca suave e o transporte. O estado fica em L.player; os módulos da lista,
// do espectro, das saídas e do editor de loop (carregados depois) leem dele e registram ali o que os outros precisam chamar.
(() => {
  const L = window.Laquila;
  const { $, notify, setAlert } = L;
  const LoopEngine = window.LaquilaLoopEngine;
  const P = L.player = {};
  const mixer = new window.LaquilaMixer();
  const loopEngine = new LoopEngine(mixer.context);
  // Two <audio> decks: player.audio is the active one; the other receives the next track during a smooth change (Troca suave).
  const decks = [new Audio(), new Audio()];
  const player = { audio: decks[0], level: 1, tracks: [], index: -1, scrubbing: false, loopOn: true, taps: [], loopTrackId: '', reportedPlaying: false };
  player.media = player.audio;
  for (const deck of decks) {
    deck.preload = 'metadata';
    deck.crossOrigin = 'anonymous'; // Required to route the audio through Web Audio (see laquila-media CORS headers).
  }
  decks.forEach((deck, i) => mixer.attach(deck, i ? 'b' : 'a'));
  mixer.attach(loopEngine);
  mixer.onProblem = stopped => setAlert('mixer', stopped ? 'A saída de áudio do player parou e não voltou sozinha. Escolha a saída do palco de novo ou reinicie o programa.' : '');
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
  function stopEngine(engine) { if (engine === loopEngine) loopEngine.unload(); else stopElement(engine); setGain(engine, 1); }
  // Ends a change at once: one still loading is dropped (the old track goes on), one already crossing completes.
  function settle() {
    const transition = mix.transition;
    if (!transition) return;
    mix.transition = null;
    clearInterval(transition.timer);
    if (transition.ramping) { stopEngine(transition.from); setGain(transition.to, 1); return; }
    stopEngine(transition.to);
    setGain(transition.from, 1);
    player.media = transition.from;
    if (transition.from !== loopEngine) player.audio = transition.from;
    player.index = player.tracks.findIndex(item => item.id === transition.fromId);
  }
  async function playIndex(index) {
    const track = player.tracks[index];
    if (!track) return;
    if (track.missing) { notify(`O arquivo "${track.name}" não foi encontrado. Remova-o da lista ou restaure o arquivo.`); return; }
    settle();
    const from = player.media, fromId = currentTrack()?.id, smooth = smoothOn();
    const to = track.loop ? loopEngine : from === player.audio ? decks.find(deck => deck !== player.audio) : player.audio;
    const startAt = smooth ? track.analysis?.start ?? 0 : 0; // with Troca suave, every track starts at its first sound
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
        loopEngine.setLoop(P.loopPoints(track));
        loopEngine.currentTime = startAt;
        await loopEngine.play();
      } else {
        player.audio = to;
        to.src = trackURL(track);
        to.currentTime = startAt;
        P.renderPlayer();
        await mixer.resume();
        await to.play();
      }
      if (mix.transition !== transition) return;
      transition.ramping = true;
      const started = performance.now(), duration = fadeSeconds(track) * 1000;
      transition.timer = setInterval(() => {
        const t = Math.min(1, (performance.now() - started) / duration);
        setGain(from, Math.cos(t * Math.PI / 2));
        setGain(to, Math.sin(t * Math.PI / 2));
        if (t >= 1) settle();
      }, 30);
    } catch (error) {
      if (mix.transition !== transition) return;
      settle(); // still loading: drops the new track, the old one keeps playing at full level
      if (error.name !== 'AbortError') notify(`Não foi possível tocar "${track.name}". A música que estava tocando continua.`);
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
        P.renderPlayer();
        await mixer.resume();
        await player.audio.play();
      }
    } catch (error) { if (error.name !== 'AbortError') notify(`Não foi possível tocar "${track.name}".`); }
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
  // Every engine reports the same events; only the active one drives the player (the one fading out is ignored).
  const onMedia = (name, handler) => { for (const media of engines()) media.addEventListener(name, event => { if (event.target === player.media) handler(event); }); };
  for (const name of ['play', 'pause']) onMedia(name, () => P.renderPlayer());
  onMedia('timeupdate', () => {
    P.renderProgress();
    // Avançar sozinho with Troca suave: the next track comes in before the sound of this one ends (its analysed end, with 1 s
    // to load), so the floor hears neither the silent tail nor the loading. A loop that is on holds the track.
    const track = currentTrack(), info = track?.analysis;
    if (!info || mix.transition || player.media.paused || !smoothOn() || $('autoNextToggle').getAttribute('aria-checked') !== 'true') return;
    if (player.media === loopEngine && player.loopOn) return;
    const next = nextPlayable(player.index);
    if (next >= 0 && player.media.currentTime >= info.end - fadeSeconds(track) - 1) playIndex(next);
  });
  onMedia('loadedmetadata', () => { P.renderProgress(); P.renderPlayer(); });
  onMedia('ended', () => {
    const i = $('autoNextToggle').getAttribute('aria-checked') === 'true' ? nextPlayable(player.index) : -1;
    if (i >= 0) playIndex(i); else { P.renderPlayer(); P.renderProgress(); }
  });
  onMedia('error', () => { const track = currentTrack(); if (track && player.audio.getAttribute('src')) notify(`Não foi possível tocar "${track.name}". Confira se o arquivo abre em outro programa.`); P.renderPlayer(); });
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
      transition: mix.transition ? (mix.transition.ramping ? 'cruzando' : 'carregando') : '',
      decks: engines().map((engine, i) => ({ deck: ['A', 'B', 'loop'][i], active: engine === player.media, playing: !engine.paused, gain: Number((mix.gains.get(engine) ?? 1).toFixed(3)), fader: Number(mixer.faders.get(engine).gain.value.toFixed(3)), crossfade: Number(mixer.strips.get(engine).crossfade.gain.value.toFixed(3)), eq: mixer.strips.get(engine).bands, time: Number((engine.currentTime || 0).toFixed(2)) }))
    })
  });
  Object.assign(P, { mixer, loopEngine, decks, player, mix, cue, trackURL, clock, currentTrack, playable, engines, onMedia, settle, stopElement, stopEngine, playIndex });
})();
