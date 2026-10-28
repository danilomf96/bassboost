'use strict';

// Aba Estúdio (Estúdio Lite): os dois decks viram dois monitores, um no ar (PROGRAM) e o outro pronto (PREVIEW); o TAKE troca os dois
// por corte ou por fade, o som junto com a imagem. A janela Program (só imagem) segue os quadros que este módulo monta e envia.
(() => {
  const L = window.Laquila;
  const { $, api, notify } = L;
  const P = L.player;
  const { mixer, decks, player, mix, clock } = P;
  const studio = window.BassBoostStudio;
  const DELAY_KEY = 'bassboost.program.atraso', DISPLAY_KEY = 'bassboost.program.tela';
  const state = { open: false, cover: 'live', programIndex: 0, delayMs: 0, standby: '' };
  try { const stored = Number(localStorage.getItem(DELAY_KEY)); if (Number.isFinite(stored) && stored >= -200 && stored <= 500) state.delayMs = stored; } catch {}

  // O deck no ar é o que o player mostra (o que acabou de entrar); com o player num loop, o último deck no ar continua valendo.
  const programIndex = () => { const index = decks.indexOf(player.media); if (index >= 0) state.programIndex = index; return state.programIndex; };

  // Imagem de cada deck para a janela Program. Os dois decks seguem no quadro, mesmo o Preview parado (opacidade 0), para a janela
  // já ter o vídeo carregado e no ponto certo quando o TAKE vier. Opacidade: o que sai fica a 100% e o que entra sobe com o cruzamento.
  function buildFrame() {
    const transition = mix.transition;
    const layers = decks.map((deck, i) => {
      const track = P.deckTrack(i);
      const video = Boolean(track) && track.kind === 'video';
      let opacity = deck === player.media ? 1 : 0;
      if (transition) opacity = deck === transition.from ? 1 : deck === transition.to ? (transition.ramping ? transition.progress : 0) : 0;
      return { id: video ? track.id : '', playing: !deck.paused, time: deck.currentTime || 0, rate: deck.playbackRate || 1, opacity: video ? opacity : 0 };
    });
    // O som sai da placa depois do que o contexto toca; a imagem espera por esse atraso, mais o ajuste manual.
    const latency = (mixer.context.outputLatency || 0) + (mixer.context.baseLatency || 0);
    return { layers, cover: state.cover, delay: latency + state.delayMs / 1000, sentAt: Date.now() };
  }
  const frameNow = () => { if (state.open) api.programFrame(buildFrame()); };
  P.frameNow = frameNow;
  let heartbeat = 0;
  function setOpen(open) {
    state.open = open;
    clearInterval(heartbeat); heartbeat = 0;
    if (open) { frameNow(); heartbeat = setInterval(frameNow, 250); }
    schedule();
  }

  // ---- tela
  decks.forEach((deck, i) => $(`monitor${i}Screen`).append(deck));
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
  const kindText = track => track ? (track.kind === 'video' ? 'vídeo' : 'áudio') : '';
  let listSignature = '';
  function render() {
    frame = 0;
    const program = programIndex(), preview = 1 - program;
    decks.forEach((deck, i) => {
      const track = P.deckTrack(i), onAir = i === program;
      const monitor = $(`monitor${i}`);
      monitor.classList.toggle('is-program', onAir);
      monitor.classList.toggle('is-audio', Boolean(track) && track.kind !== 'video');
      monitor.classList.toggle('is-empty', !track);
      $(`monitor${i}Tag`).textContent = onAir ? 'PROGRAM' : 'PREVIEW';
      $(`monitor${i}Title`).textContent = track ? `${track.name} · ${kindText(track)}` : 'Vazio';
      $(`monitor${i}Time`).textContent = track ? `${clock(deck.currentTime)} / ${clock(deck.duration)}` : '';
    });
    const ready = Boolean(P.deckTrack(preview)) && decks[preview].paused;
    $('takeButton').disabled = !ready;
    $('takeButton').title = ready ? 'Põe o Preview no ar. O que estava no ar sai.' : 'Carregue uma música ou um vídeo no Preview (botão da lista) para dar o Take.';
    for (const cover of studio.COVERS) $(`cover${cover[0].toUpperCase()}${cover.slice(1)}`).setAttribute('aria-pressed', String(state.cover === cover));
    $('programState').textContent = state.open ? 'Janela Program aberta' : 'Janela Program fechada';
    $('programOpen').textContent = state.open ? 'Mudar de tela' : 'Abrir Program';
    $('programClose').hidden = !state.open;
    $('standbyName').textContent = state.standby ? `Espera: ${state.standby}` : 'Sem imagem de espera';
    $('standbyClear').hidden = !state.standby;
    $('coverStandby').disabled = !state.standby;
    // A lista para carregar no Preview só é refeita quando as músicas mudam.
    const signature = player.tracks.map(track => `${track.id}${track.missing}`).join('|') + `>${preview}`;
    if (signature !== listSignature) {
      listSignature = signature;
      $('studioList').replaceChildren(...player.tracks.map((track, index) => {
        const row = document.createElement('li');
        const name = document.createElement('span'); name.className = 'track-name'; name.textContent = track.missing ? `${track.name} · arquivo não encontrado` : track.name;
        const tag = document.createElement('span'); tag.className = track.kind === 'video' ? 'track-ext is-video' : 'track-ext'; tag.textContent = track.ext.toUpperCase();
        const button = document.createElement('button'); button.type = 'button'; button.className = 'compact-button'; button.textContent = 'Preview'; button.disabled = track.missing;
        button.title = `Carregar no Preview (deck ${'AB'[preview]})`; button.setAttribute('aria-label', `Carregar ${track.name} no Preview`); button.dataset.index = String(index);
        row.append(name, tag, button);
        return row;
      }));
    }
  }
  for (const media of P.engines()) for (const name of ['play', 'pause', 'ended', 'emptied', 'loadedmetadata', 'durationchange', 'timeupdate', 'seeked', 'ratechange']) media.addEventListener(name, () => { schedule(); frameNow(); });
  P.renderStudio = schedule;
  $('tabStudio').addEventListener('click', () => { loadDisplays(); requestAnimationFrame(render); });

  // ---- controles
  $('studioList').addEventListener('click', event => {
    const button = event.target.closest('button[data-index]');
    if (button) P.loadToDeck(1 - programIndex(), Number(button.dataset.index), { activate: false });
  });
  $('takeButton').addEventListener('click', () => P.takePreview(Number($('takeMode').value), 1 - programIndex()).then(schedule));
  for (const cover of studio.COVERS) $(`cover${cover[0].toUpperCase()}${cover.slice(1)}`).addEventListener('click', () => { state.cover = cover; schedule(); frameNow(); });

  async function loadDisplays() {
    let displays = [];
    try { displays = await api.programDisplays(); } catch { return; }
    const select = $('programDisplay');
    let remembered = '';
    try { remembered = localStorage.getItem(DISPLAY_KEY) || ''; } catch {}
    const previous = select.value || remembered;
    select.replaceChildren(new Option('Janela (para ensaiar)', ''));
    for (const display of displays) select.append(new Option(`Tela cheia · ${display.label} · ${display.width}×${display.height}${display.primary ? ' · tela do operador' : ''}`, String(display.id)));
    const secondary = displays.find(display => !display.primary);
    select.value = [...select.options].some(option => option.value === previous) ? previous : secondary ? String(secondary.id) : '';
  }
  $('programDisplay').addEventListener('change', () => { try { localStorage.setItem(DISPLAY_KEY, $('programDisplay').value); } catch {} });
  $('programOpen').addEventListener('click', async () => {
    const value = $('programDisplay').value;
    try { await api.programOpen(value === '' ? null : Number(value)); } catch (error) { notify(error.message); }
  });
  $('programClose').addEventListener('click', async () => { try { await api.programClose(); } catch (error) { notify(error.message); } });
  const delay = $('videoDelay');
  delay.value = String(state.delayMs);
  const showDelay = () => { $('videoDelayValue').textContent = `${state.delayMs > 0 ? '+' : ''}${state.delayMs} ms`; };
  showDelay();
  delay.addEventListener('input', () => {
    state.delayMs = delay.valueAsNumber; showDelay(); frameNow();
    try { localStorage.setItem(DELAY_KEY, String(state.delayMs)); } catch {}
  });
  delay.addEventListener('dblclick', () => { delay.value = '0'; delay.dispatchEvent(new Event('input')); });
  $('standbyChoose').addEventListener('click', async () => {
    try { state.standby = (await api.chooseStandby()).standby; schedule(); } catch (error) { notify(error.message); }
  });
  $('standbyClear').addEventListener('click', async () => {
    try { state.standby = (await api.clearStandby()).standby; if (state.cover === 'standby') state.cover = 'live'; schedule(); frameNow(); } catch (error) { notify(error.message); }
  });

  if (api) {
    api.onProgram(({ open }) => setOpen(open));
    api.getStudio().then(info => { state.standby = info.standby; setOpen(info.open); }).catch(() => {});
  }
  // Somente leitura, para diagnóstico e para os testes.
  window.laquilaStudio = Object.freeze({ snapshot: () => ({ open: state.open, cover: state.cover, program: programIndex(), delayMs: state.delayMs, standby: state.standby, frame: buildFrame() }) });
})();
