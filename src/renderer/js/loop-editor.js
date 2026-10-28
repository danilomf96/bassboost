'use strict';

// Editor do loop da música atual: o BPM (detectado, tap ou digitado), o início e o tamanho em tempos, e a troca entre o <audio> e o LoopEngine.
(() => {
  const L = window.Laquila;
  const { $, api, notify } = L;
  const P = L.player;
  const { player, loopEngine, trackURL, currentTrack, settle, stopElement } = P;
  const bpm = window.BassBoostBpm;
  let loopInfoOverride = ''; // temporary message in the loop row (analysis, tap...)
  const loopPoints = track => ({ start: track.loop.start, end: bpm.loopEnd(track.loop), enabled: player.loopOn });
  const seconds3 = value => value.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  function setLoopInfo(text) { loopInfoOverride = text; renderLoop(); }
  function loopDraft() {
    const value = input => (input.value === '' || !input.checkValidity() ? null : input.valueAsNumber);
    return { bpm: value($('loopBpm')), start: value($('loopStart')), beats: Number($('loopBeats').value) };
  }
  function renderLoop() {
    const track = currentTrack();
    const usable = Boolean(track) && !track.missing && track.kind !== 'video';
    for (const id of ['loopBpm', 'loopDetect', 'loopTap', 'loopStart', 'loopMark', 'loopBeats']) $(id).disabled = !usable;
    if (track?.id !== player.loopTrackId) {
      // Another track: show its saved loop (or empty fields).
      player.loopTrackId = track?.id || '';
      $('loopBpm').value = track?.loop ? String(track.loop.bpm) : '';
      $('loopStart').value = track?.loop ? String(track.loop.start) : '';
      $('loopBeats').value = String(track?.loop?.beats || 16);
      player.grid = track?.loop?.grid ?? null;
      loopInfoOverride = '';
    }
    $('loopSnap').disabled = !usable || player.grid === null || !(loopDraft().bpm > 0) || loopDraft().start === null;
    const active = Boolean(track?.loop) && player.media === loopEngine && loopEngine.trackId === track.id;
    $('loopButton').disabled = !active;
    $('loopButton').setAttribute('aria-pressed', String(active && player.loopOn));
    $('loopRemove').hidden = !track?.loop;
    const duration = player.media.duration, info = $('loopInfo'), region = $('loopRegion');
    let text = loopInfoOverride, warning = false;
    if (!text && track?.loop) {
      const end = bpm.loopEnd(track.loop);
      warning = Number.isFinite(duration) && end > duration;
      text = warning ? `O fim do loop (${seconds3(end)} s) passa do fim da música.` : `${seconds3(track.loop.start)} → ${seconds3(end)} s · ${seconds3(end - track.loop.start)} s`;
    } else if (!text && track?.kind === 'video') text = 'O loop vale só para músicas.';
    else if (!text && usable) text = 'Informe o BPM e o início para criar o loop.';
    info.textContent = text;
    info.classList.toggle('is-warning', warning);
    region.hidden = !(track?.loop && Number.isFinite(duration) && duration > 0);
    if (!region.hidden) {
      const start = track.loop.start / duration, end = Math.min(1, bpm.loopEnd(track.loop) / duration);
      region.style.left = `${start * 100}%`;
      region.style.width = `${Math.max(0.4, (end - start) * 100)}%`;
    }
  }
  // Moves the playing track between engines without stopping it (decode first, then swap).
  async function useLoopEngine(track) {
    if (loopEngine.trackId === track.id && player.media === loopEngine) { loopEngine.setLoop(loopPoints(track)); return; }
    settle();
    setLoopInfo('Preparando o loop...');
    await loopEngine.load(trackURL(track), track.id);
    if (currentTrack()?.id !== track.id) return;
    // Read the position only now: the <audio> kept playing during the decode.
    const position = player.media.currentTime, wasPlaying = !player.media.paused;
    loopEngine.setLoop(loopPoints(track));
    loopEngine.currentTime = Number.isFinite(position) ? position : 0;
    stopElement();
    player.media = loopEngine;
    if (wasPlaying) await loopEngine.play();
    loopInfoOverride = '';
    P.renderPlayer(); P.renderProgress();
  }
  let saveTimer = 0;
  function scheduleLoopSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveLoop, 250);
    renderLoop();
  }
  async function saveLoop() {
    const track = currentTrack();
    if (!track) return;
    const draft = loopDraft();
    if (draft.bpm === null || draft.start === null) return;
    const loop = bpm.cleanLoop({ bpm: draft.bpm, start: draft.start, beats: draft.beats, enabled: true, grid: player.grid });
    if (!loop) { notify('Loop inválido: BPM entre 40 e 250 e início a partir de 0 s.'); return; }
    try {
      const result = await api.setTrackLoop(track.id, loop);
      P.setTracks(result.tracks);
      const saved = currentTrack();
      if (saved?.id === track.id && saved.loop) await useLoopEngine(saved);
    } catch (error) { notify(error.message); }
    renderLoop();
  }
  async function decodeTrack(track) {
    if (loopEngine.trackId === track.id && loopEngine.buffer) return loopEngine.buffer;
    const response = await fetch(trackURL(track));
    if (!response.ok) throw new Error('arquivo indisponível');
    return loopEngine.context.decodeAudioData(await response.arrayBuffer());
  }
  $('loopDetect').addEventListener('click', async () => {
    const track = currentTrack();
    if (!track) return;
    setLoopInfo('Analisando o BPM...');
    try {
      await new Promise(resolve => setTimeout(resolve, 30)); // let the message paint before the analysis
      const buffer = await decodeTrack(track);
      const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
      const result = bpm.detect(channels, buffer.sampleRate);
      if (currentTrack()?.id !== track.id) return;
      if (!result) { setLoopInfo('Não foi possível medir o BPM: use Tap ou digite o valor.'); return; }
      $('loopBpm').value = String(result.bpm);
      player.grid = result.offset;
      loopInfoOverride = `BPM ${result.bpm.toLocaleString('pt-BR')} detectado · confiança ${result.confidence > 0.5 ? 'alta' : result.confidence > 0.25 ? 'média' : 'baixa'}`;
      scheduleLoopSave();
    } catch (error) { setLoopInfo(`Não foi possível analisar: ${error.message}`); }
  });
  $('loopTap').addEventListener('click', () => {
    const result = bpm.tapTempo(player.taps, performance.now());
    player.taps = result.taps;
    if (result.bpm) { $('loopBpm').value = String(result.bpm); player.grid = null; loopInfoOverride = `Tap: ${result.bpm.toLocaleString('pt-BR')} BPM`; scheduleLoopSave(); }
    else setLoopInfo('Continue tocando no ritmo...');
  });
  $('loopMark').addEventListener('click', () => {
    $('loopStart').value = String(Number(player.media.currentTime.toFixed(3)));
    loopInfoOverride = '';
    scheduleLoopSave();
  });
  $('loopSnap').addEventListener('click', () => {
    const draft = loopDraft();
    if (draft.bpm === null || draft.start === null || player.grid === null) return;
    $('loopStart').value = String(Number(bpm.snapToGrid(draft.start, draft.bpm, player.grid).toFixed(4)));
    loopInfoOverride = '';
    scheduleLoopSave();
  });
  for (const id of ['loopBpm', 'loopStart']) $(id).addEventListener('change', () => { if (id === 'loopBpm') player.grid = null; loopInfoOverride = ''; scheduleLoopSave(); });
  $('loopBeats').addEventListener('change', () => { loopInfoOverride = ''; scheduleLoopSave(); });
  function toggleLoop() {
    const track = currentTrack();
    if (!track?.loop || player.media !== loopEngine) return;
    player.loopOn = !player.loopOn;
    loopEngine.setLoop(loopPoints(track));
    renderLoop();
  }
  $('loopButton').addEventListener('click', toggleLoop);
  $('loopRemove').addEventListener('click', async () => {
    const track = currentTrack();
    if (!track) return;
    try {
      P.setTracks((await api.setTrackLoop(track.id, null)).tracks);
      player.loopOn = false;
      if (loopEngine.trackId === track.id) loopEngine.setLoop({ start: 0, end: 0, enabled: false });
      player.loopTrackId = '';
    } catch (error) { notify(error.message); }
    renderLoop();
  });
  Object.assign(P, { loopPoints, setLoopInfo, renderLoop, toggleLoop });
})();
