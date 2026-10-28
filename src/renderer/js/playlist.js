'use strict';

// Lista de músicas: desenho da lista e do progresso, análise em segundo plano (BPM, tom, LUFS) e as ações de adicionar e remover.
(() => {
  const L = window.Laquila;
  const { $, api, notify } = L;
  const P = L.player;
  const { player, decks, mix, cue, trackURL, clock, currentTrack, playable, engines, stopEngine } = P;
  const bpm = window.BassBoostBpm;
  const analysis = window.BassBoostAnalysis;
  // Background analysis of the playlist, one track at a time (analyzeNext); a file that cannot be decoded is not retried.
  const analyzer = { busy: false, current: '', failed: new Set() };
  const trackMeta = track => analyzer.current === track.id ? 'busy' : track.analysis ? `${track.analysis.key?.code || ''}|${track.analysis.bpm ?? ''}` : '';
  function renderPlayer() {
    const track = currentTrack();
    const playing = Boolean(track) && !player.media.paused;
    // The main process asks before closing while the stage player is playing.
    if (api && playing !== player.reportedPlaying) { player.reportedPlaying = playing; api.setPlaying(playing).catch(() => {}); }
    $('nowTitle').textContent = track ? track.name : 'Nenhuma música tocando';
    // SVG elements have no .hidden property, so the attribute is toggled directly.
    $('playIcon').toggleAttribute('hidden', playing); $('pauseIcon').toggleAttribute('hidden', !playing);
    $('playButton').setAttribute('aria-label', playing ? 'Pausar' : 'Tocar');
    $('playButton').disabled = !playable();
    $('prevButton').disabled = !track; $('nextButton').disabled = !track || player.index >= player.tracks.length - 1;
    $('seekBar').disabled = !track || !Number.isFinite(player.media.duration);
    const list = $('trackList');
    if (list.children.length !== player.tracks.length || [...list.children].some((item, i) => item.dataset.id !== player.tracks[i].id || item.dataset.missing !== String(player.tracks[i].missing) || item.dataset.meta !== trackMeta(player.tracks[i]))) {
      list.replaceChildren();
      player.tracks.forEach((item, i) => {
        const row = document.createElement('li'); row.dataset.id = item.id; row.dataset.missing = String(item.missing); row.dataset.meta = trackMeta(item);
        const main = document.createElement('button'); main.type = 'button'; main.className = 'track-main'; main.dataset.play = String(i); main.title = describeTrack(item);
        const number = document.createElement('span'); number.className = 'track-number'; number.textContent = String(i + 1).padStart(2, '0');
        const name = document.createElement('span'); name.className = 'track-name'; name.textContent = item.missing ? `${item.name} · arquivo não encontrado` : item.name;
        // Key on the team's Camelot wheel (coloured like it) and BPM, once the track is analysed.
        const meta = document.createElement('span'); meta.className = 'track-meta';
        if (analyzer.current === item.id) meta.textContent = 'analisando…';
        else if (item.analysis?.key) {
          const key = document.createElement('span'); key.className = 'track-key'; key.textContent = item.analysis.key.code;
          key.style.setProperty('--key-hue', String(analysis.keyHue(item.analysis.key.code)));
          meta.append(key);
        }
        if (analyzer.current !== item.id && item.analysis?.bpm) meta.append(Object.assign(document.createElement('span'), { className: 'track-bpm', textContent: `${item.analysis.bpm.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} BPM` }));
        const ext = document.createElement('span'); ext.className = item.kind === 'video' ? 'track-ext is-video' : 'track-ext'; ext.textContent = item.ext.toUpperCase();
        main.append(number, name, meta, ext);
        const cueButton = document.createElement('button'); cueButton.type = 'button'; cueButton.className = 'cue-button'; cueButton.dataset.cue = String(i); cueButton.title = 'Pré-ouvir só no fone'; cueButton.setAttribute('aria-label', `Pré-ouvir ${item.name} no fone`); cueButton.disabled = item.missing;
        cueButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h1a1 1 0 0 0 1-1v-6a1 1 0 0 0-1-1H5v-1a7 7 0 0 1 14 0v1h-2a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1a3 3 0 0 0 3-3v-6a9 9 0 0 0-9-9z" /></svg>';
        // Carregar a música num deck do Mixer (perfis Eventos e Pro).
        const deckButtons = [0, 1].map(deck => {
          const button = document.createElement('button'); button.type = 'button'; button.className = 'deck-button'; button.textContent = 'AB'[deck];
          button.title = `Carregar no deck ${'AB'[deck]} do Mixer`; button.setAttribute('aria-label', `Carregar ${item.name} no deck ${'AB'[deck]}`); button.disabled = item.missing;
          button.dataset.loadDeck = String(deck); button.dataset.index = String(i);
          return button;
        });
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-band'; remove.dataset.removeTrack = item.id; remove.textContent = '×'; remove.setAttribute('aria-label', `Remover ${item.name}`);
        row.append(main, ...deckButtons, cueButton, remove); list.append(row);
      });
    }
    P.renderCue();
    P.renderLoop();
    [...list.children].forEach((row, i) => {
      for (const button of row.querySelectorAll('.deck-button')) button.classList.toggle('is-loaded', P.deckTrack(Number(button.dataset.loadDeck))?.id === player.tracks[i].id);
      row.classList.toggle('is-current', i === player.index); if (i === player.index) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current'); });
  }
  function renderProgress() {
    const { duration, currentTime } = player.media;
    $('timeCurrent').textContent = clock(currentTime);
    $('timeTotal').textContent = clock(duration);
    if (!player.scrubbing) $('seekBar').value = Number.isFinite(duration) && duration > 0 ? String(Math.round(currentTime / duration * 1000)) : '0';
    $('seekBar').disabled = !currentTrack() || !Number.isFinite(duration);
  }
  function setTracks(tracks) {
    const id = currentTrack()?.id;
    const cueId = player.tracks[cue.index]?.id;
    player.tracks = tracks;
    player.index = id ? tracks.findIndex(track => track.id === id) : -1;
    cue.index = cueId ? tracks.findIndex(track => track.id === cueId) : -1;
    if (cueId && cue.index < 0) cue.audio.pause();
    if (id && player.index < 0) {
      // The playing track was removed: everything stops, a change in progress included.
      clearInterval(mix.transition?.timer); mix.transition = null;
      for (const engine of engines()) stopEngine(engine);
      player.audio = decks[0]; player.media = player.audio; renderProgress();
    }
    P.dropOrphanDecks();
    P.applyTrims({ onlyIdle: true });
    renderPlayer();
    analyzeNext();
  }
  // Análise das músicas: cada uma é decodificada uma vez, em segundo plano e uma de cada vez, e o resultado (início e fim do
  // som, LUFS, BPM e tom na roda de Camelot) fica salvo na playlist ao lado do loop. Não toca na reprodução nem no loop.
  async function analyzeNext() {
    if (analyzer.busy || !api || !analysis) return;
    const track = player.tracks.find(item => !item.missing && !item.analysis && item.analyzable !== false && !analyzer.failed.has(item.id));
    if (!track) return;
    analyzer.busy = true; analyzer.current = track.id;
    renderPlayer();
    try {
      const response = await fetch(trackURL(track));
      if (!response.ok) throw new Error('arquivo indisponível');
      const decoder = new OfflineAudioContext({ numberOfChannels: 2, length: 1, sampleRate: 44100 });
      const buffer = await decoder.decodeAudioData(await response.arrayBuffer());
      const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
      const result = await analysis.analyze(channels, buffer.sampleRate, { detectBpm: bpm.detect, idle: () => new Promise(resolve => setTimeout(resolve, 0)) });
      analyzer.current = '';
      setTracks((await api.setTrackAnalysis(track.id, result)).tracks);
    } catch { analyzer.failed.add(track.id); }
    finally {
      analyzer.busy = false; analyzer.current = '';
      renderPlayer();
      setTimeout(analyzeNext, 200);
    }
  }
  // Tooltip of a playlist row: the analysis in words.
  function describeTrack(track) {
    const info = track.analysis;
    if (track.missing) return '';
    if (track.analyzable === false) return 'Arquivo grande demais para analisar: toca normalmente, mas sem BPM, tom nem ganho automático.';
    if (!info) return analyzer.failed.has(track.id) ? 'Não foi possível analisar esta música.' : 'Análise pendente.';
    const level = value => value >= 0.6 ? 'alta' : value >= 0.3 ? 'média' : 'baixa';
    const time = seconds => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`;
    const turns = info.key && [info.keyStart, info.keyEnd].some(key => key && key.code !== info.key.code);
    return [
      info.key ? `${analysis.keyName(info.key.code)} (${info.key.code}) · confiança ${level(info.key.confidence)}` : 'Tom não identificado',
      turns ? `começa em ${info.keyStart?.code || '—'} e termina em ${info.keyEnd?.code || '—'}` : '',
      info.bpm ? `${info.bpm.toLocaleString('pt-BR')} BPM` : '',
      `som de ${time(info.start)} a ${time(info.end)}`,
      info.gaps.length ? `${info.gaps.length} silêncio(s) longo(s) no meio` : '',
      info.lufs === null ? '' : `${info.lufs.toLocaleString('pt-BR')} LUFS`
    ].filter(Boolean).join(' · ');
  }
  $('trackList').addEventListener('click', async event => {
    const play = event.target.closest('[data-play]');
    if (play) { P.playIndex(Number(play.dataset.play)); return; }
    const load = event.target.closest('[data-load-deck]');
    if (load) { P.loadToDeck(Number(load.dataset.loadDeck), Number(load.dataset.index)); return; }
    const cueButton = event.target.closest('[data-cue]');
    if (cueButton) { P.cueTrack(Number(cueButton.dataset.cue)); return; }
    const remove = event.target.closest('[data-remove-track]');
    if (!remove) return;
    try { setTracks((await api.removeMusic(remove.dataset.removeTrack)).tracks); } catch (error) { notify(error.message); }
  });
  $('addMusicButton').addEventListener('click', async () => {
    try {
      const result = await api.addMusic();
      setTracks(result.tracks);
      if (result.skipped) notify(`${result.skipped} arquivo(s) ignorado(s): formato não suportado ou arquivo ilegível.`, 'info');
    } catch (error) { notify(error.message); }
  });
  async function loadPlaylist() {
    try { const result = await api.listMusic(); setTracks(result.tracks); if (result.error) notify(result.error); }
    catch (error) { notify(error.message); }
  }
  Object.assign(P, { renderPlayer, renderProgress, setTracks, loadPlaylist });
})();
