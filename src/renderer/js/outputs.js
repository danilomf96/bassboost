'use strict';

// Saídas de áudio: o player toca no Palco e a pré-escuta, só no Fone. Guarda a escolha e acompanha os dispositivos conectados.
(() => {
  const L = window.Laquila;
  const { $, api, notify, setAlert } = L;
  const P = L.player;
  const { player, mixer, cue, trackURL } = P;
  // Duas saídas: o player toca no Palco (P2) e a pré-escuta toca só no Fone, com um segundo elemento de áudio.
  const OUTPUT_KEYS = { stageOutput: 'bassboost.out.stage', cueOutput: 'bassboost.out.cue' };
  const outputTargets = { stageOutput: [mixer], cueOutput: [cue.audio, mixer.pflSink] };
  const storedOutput = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
  async function applySink(selectId) {
    const select = $(selectId), targets = outputTargets[selectId].filter(target => target.setSinkId);
    try { for (const target of targets) await target.setSinkId(select.value); }
    catch (error) {
      notify(`Não foi possível usar a saída "${select.selectedOptions[0]?.textContent || ''}": ${error.message}`);
      select.value = ''; for (const target of targets) await target.setSinkId('').catch(() => {});
    }
    // Sem saída própria para o fone (desconectada, ou voltou ao padrão do Windows), o PFL dos decks desliga: sem isso ele tocaria no palco.
    if (selectId === 'cueOutput' && !select.value && mixer.anyPfl()) { mixer.stopPfl(); P.renderMixer?.(); notify('Saída do fone indisponível: o PFL dos decks foi desligado.'); }
    // O volume e os fades controlam a saída do palco pelo nome, não o padrão do Windows.
    if (selectId === 'stageOutput' && api) {
      try { L.update(await api.setOutputDevice(select.value ? select.selectedOptions[0].textContent : '')); }
      catch (error) { notify(error.message); }
    }
  }
  async function loadOutputs() {
    let devices = [];
    try { devices = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'audiooutput' && device.deviceId !== 'default' && device.deviceId !== 'communications'); }
    catch { return; }
    for (const selectId of Object.keys(OUTPUT_KEYS)) {
      const select = $(selectId), wanted = storedOutput(OUTPUT_KEYS[selectId]) || { id: select.value, label: '' };
      select.replaceChildren(new Option('Padrão do Windows', ''));
      for (const device of devices) select.append(new Option(device.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '') || 'Saída de áudio', device.deviceId));
      // The id is stable per session; fall back to the name when Chromium renumbers it.
      const match = devices.find(device => device.deviceId === wanted.id) || devices.find(device => wanted.label && device.label === wanted.label);
      select.value = match ? match.deviceId : '';
      // The chosen stage output is gone (USB unplugged, Bluetooth off): the music falls back to the Windows default.
      if (selectId === 'stageOutput') setAlert('stage', wanted.label && !match ? `Saída do palco "${wanted.label}" desconectada: a música está indo para a saída padrão do Windows.` : '');
      await applySink(selectId);
    }
  }
  for (const selectId of Object.keys(OUTPUT_KEYS)) $(selectId).addEventListener('change', async () => {
    const select = $(selectId);
    await applySink(selectId);
    const device = select.value ? { id: select.value, label: select.selectedOptions[0].textContent } : null;
    try { localStorage.setItem(OUTPUT_KEYS[selectId], JSON.stringify(device)); } catch {}
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', loadOutputs);
  function renderCue() {
    const track = player.tracks[cue.index];
    const playing = Boolean(track) && !cue.audio.paused && !cue.audio.ended;
    $('cueBar').hidden = !playing;
    if (playing) $('cueLabel').textContent = `Pré-ouvindo no fone: ${track.name}`;
    for (const button of $('trackList').querySelectorAll('.cue-button')) button.classList.toggle('is-active', playing && Number(button.dataset.cue) === cue.index);
  }
  function stopCue() { cue.audio.pause(); cue.index = -1; renderCue(); }
  async function cueTrack(index) {
    const track = player.tracks[index];
    if (!track || track.missing) return;
    if (cue.index === index && !cue.audio.paused) { stopCue(); return; }
    if (!$('cueOutput').value) { notify('Escolha a saída do fone (pré-escuta) para ouvir sem ir ao palco.'); return; }
    if ($('cueOutput').value === $('stageOutput').value) notify('Fone e palco estão na mesma saída: a pré-escuta vai tocar no palco.', 'info');
    cue.index = index;
    cue.audio.src = trackURL(track);
    renderCue();
    try { await cue.audio.play(); }
    catch (error) { if (error.name !== 'AbortError') notify(`Não foi possível pré-ouvir "${track.name}".`); }
    renderCue();
  }
  for (const name of ['play', 'pause', 'ended']) cue.audio.addEventListener(name, renderCue);
  $('cueStop').addEventListener('click', stopCue);
  Object.assign(P, { renderCue, cueTrack, stopCue, loadOutputs });
})();
