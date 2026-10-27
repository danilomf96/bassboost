'use strict';

(() => {
  const L = window.Laquila;
  const { $, api, elements, notify, setAlert, rememberedSelect } = L;
  const { refresh: refreshHealth, setStageExclusive, STAGE_EXCLUSIVE_KEY } = L.healthPanel;
  const math = window.BassBoostMath;
  const proState = window.BassBoostPro;
  let status = null;
  const optimistic = new Map();
  const optimisticPro = new Map();
  const queues = new Map();
  let setupShown = false;
  let setupBusy = false;
  let lastApoState = '';
  let restoreFocus = null;
  let polling = false;
  let notifiedError = '';
  let drawing = false;
  L.update = update;
  L.getStatus = () => status;
  L.openSetup = openSetup;

  function viewState() {
    const view = { ...status, pro: { ...proState.defaults(), ...status?.pro } };
    for (const [key, value] of optimistic) view[key] = value;
    for (const [key, value] of optimisticPro) view.pro[key] = value;
    if (optimistic.has('volume')) view.boostDb = view.volume > 100 ? (view.volume - 100) / 10 : 0;
    return view;
  }
  function update(newStatus) {
    if (!newStatus) return;
    if (!status || newStatus.revision >= status.revision) status = newStatus;
    render();
    setAlert('cable', status.cable === 'unplugged' ? 'Cabo do P2 desconectado: o som pode estar saindo pelos alto-falantes do notebook. Confira o cabo.' : '');
    setAlert('fallback', status.outputFallback ? `Saída do palco não encontrada: o volume está controlando "${status.deviceName || 'a saída padrão'}".` : '');
    setAlert('battery', status.power?.onBattery ? 'Notebook na bateria: ligue o carregador para o evento.' : '', 'warn');
    const error = [status.apoError, status.volumeError, status.settingsError, status.cleanupError].filter(Boolean).join(' ');
    if (error !== notifiedError) {
      notifiedError = error;
      notify(error, 'error', Boolean(error));
    }
    // Só o perfil Pro abre a preparação do APO sozinho; no Player e no Eventos ela fica no botão "Configurar Equalizer APO".
    const nag = status.profile === 'pro';
    if (!setupShown) {
      setupShown = true;
      if (status.apoState !== 'ready') { if (nag) openSetup(); }
      else if (status.startupNotice) notify(status.startupNotice, 'info');
    } else if (nag && status.apoState !== lastApoState && ['permission', 'error'].includes(status.apoState)) openSetup();
    if (['ready', 'disabled'].includes(status.apoState) && !elements.setupOverlay.hidden) closeSetup();
    lastApoState = status.apoState;
  }
  function slider(element, value, max, enabled, text) {
    const progress = Math.max(0, Math.min(100, value / max * 100));
    element.style.setProperty('--knob-angle', `${-135 + progress * 2.7}deg`);
    element.style.setProperty('--arc-progress', String(progress));
    element.style.setProperty('--boost-progress', String(Math.max(0, progress - 50)));
    element.setAttribute('aria-valuenow', String(value));
    element.setAttribute('aria-valuetext', text);
    element.setAttribute('aria-disabled', String(!enabled));
    element.tabIndex = enabled ? 0 : -1;
  }
  function render() {
    if (!status) return;
    const view = viewState();
    const ready = view.apoState === 'ready';
    L.profilePanel.apply(view);
    const applying = view.pending || optimistic.size > 0 || optimisticPro.size > 0;
    elements.appShell.setAttribute('aria-busy', String(view.apoState === 'checking'));
    elements.appShell.classList.toggle('is-bypassed', view.bypass);
    elements.bassValue.textContent = '+' + view.bass.toFixed(1);
    elements.volumeValue.textContent = view.volume === null ? '—' : String(Math.round(view.volume));
    slider(elements.bassKnob, view.bass, 18, ready && !view.bypass, `Mais ${view.bass.toFixed(1)} decibéis${view.bypass ? ', efeito em bypass' : ''}`);
    slider(elements.volumeKnob, view.volume || 0, 200, view.volumeAvailable, `${Math.round(view.volume || 0)} por cento${view.muted ? ', Windows no mudo' : ''}`);
    elements.volumeKnob.setAttribute('aria-valuemax', ready ? '200' : '100');
    elements.volumeKnob.classList.toggle('is-boost', view.volume > 100);
    elements.boostBadge.hidden = !(view.volume > 100);
    elements.bassHint.textContent = !ready ? 'Configure o Equalizer APO' : view.bypass ? 'Ajuste salvo · efeito em bypass' : `Punch ${view.pro.punch} Hz · sub ${view.pro.sub} Hz`;
    elements.volumeHint.textContent = !view.volumeAvailable ? 'Saída de áudio indisponível' : view.outputFallback ? 'Palco não encontrado · controlando o padrão do Windows' : view.muted ? 'Windows no mudo · desative nas teclas do PC' : view.volume > 100 ? (view.bypass ? `Boost +${view.boostDb.toFixed(1)} dB suspenso no bypass` : `Windows 100% · boost +${view.boostDb.toFixed(1)} dB`) : view.deviceName ? `Controla: ${view.deviceName}${ready ? '' : ' · até 100%'}` : ready ? 'Volume mestre do Windows' : 'Volume do Windows · disponível até 100%';
    elements.volumeHint.title = view.deviceName ? `Volume, fades e boost atuam em: ${view.deviceName}` : '';
    const state = !ready ? view.apoState : applying ? 'checking' : view.bypass ? 'bypass' : 'active';
    const labels = { disabled: 'Perfil Player · sem efeitos no sistema', checking: ready ? 'Aplicando ajustes...' : 'Verificando...', active: 'Ativo no sistema', missing: 'Equalizer APO não encontrado', error: 'Falha ao salvar os filtros', permission: 'Permissão necessária', bypass: 'BYPASS · filtros desligados' };
    elements.statusIndicator.dataset.state = state;
    elements.statusText.textContent = labels[state] || 'Configuração necessária';
    elements.statusIndicator.title = ready ? 'Filtros gravados. O APO precisa estar habilitado para esta saída no Device Selector (ou Configurator); reprodução exclusiva pode ignorá-lo.' : view.apoError || 'Instale e configure o Equalizer APO para liberar os filtros.';
    elements.setupButton.hidden = ready || ['checking', 'disabled'].includes(view.apoState);
    elements.bypassButton.disabled = !ready;
    elements.bypassButton.setAttribute('aria-pressed', String(view.bypass));
    for (const [tag, button] of [['impact', elements.fadeInButton], ['slow', elements.fadeOutButton], ['presenter', elements.presenterButton]]) {
      button.disabled = !view.volumeAvailable;
      button.setAttribute('aria-pressed', String(Boolean(view.fading) && view.fadingTag === tag));
    }
    // The slow and presenter buttons alternate: the first press parks the volume, the next one fades back to it.
    const returning = isReturning(view, 'slow');
    elements.fadeOutButton.textContent = returning ? 'FADE IN' : 'FADE OUT';
    elements.presenterButton.textContent = isReturning(view, 'presenter') ? 'VOLTAR' : 'APRESENTADOR';
    elements.fadeOutButton.title = returning ? 'Sobe o volume de volta ao nível de antes do FADE OUT, na duração escolhida.' : 'Baixa o volume do Windows até zero, na duração escolhida. Aperte de novo para voltar (FADE IN).';
    elements.browserGuardToggle.disabled = !view.volumeAvailable;
    elements.browserGuardToggle.setAttribute('aria-checked', String(Boolean(view.browserGuard)));
    $('stageExclusiveToggle').disabled = !view.volumeAvailable;
    $('stageExclusiveToggle').setAttribute('aria-checked', String(Boolean(view.stageExclusive)));
    $('stageChip').hidden = !view.stageExclusive;
    elements.protectionToggle.disabled = !ready || view.bypass;
    elements.protectionToggle.title = !ready ? 'Disponível com o Equalizer APO configurado.' : view.bypass ? 'Bloqueada enquanto o BYPASS está ligado: desligue o BYPASS para mudar.' : '';
    elements.protectionToggle.setAttribute('aria-checked', String(view.protecao));
    elements.curveState.textContent = !ready ? 'PRÉVIA · NÃO APLICADA' : view.bypass ? 'BYPASS · RESPOSTA PLANA' : !view.format?.sampleRate ? 'PRÉVIA · TAXA INDISPONÍVEL' : applying ? 'APLICANDO AJUSTES...' : `EQ · ${view.format.sampleRate / 1000} kHz`;
    renderPro(view);
    renderSetup();
    scheduleDraw();
  }

  function command(method, key, value) {
    if (!status) return;
    const sequence = (queues.get(method) || 0) + 1;
    queues.set(method, sequence);
    optimistic.set(key, value);
    render();
    // Send the final gesture to main immediately, so closing cannot strand a UI queue.
    // Main coalesces volume commands and debounces file writes; old replies are ignored here.
    (async () => {
      try {
        const result = await api[method](value);
        if (sequence !== queues.get(method)) return;
        optimistic.delete(key);
        update(result);
      } catch (error) {
        if (sequence !== queues.get(method)) return;
        optimistic.delete(key);
        notify(error.message);
        await refresh();
      }
      render();
    })();
  }
  function adjust(key, value) {
    if (!status) return;
    const view = viewState();
    if (key === 'bass') {
      if (view.apoState !== 'ready' || view.bypass) return;
      command('setBass', 'bass', Math.max(0, Math.min(18, Math.round(value * 2) / 2)));
    } else {
      if (!view.volumeAvailable) return;
      command('setVolume', 'volume', Math.max(0, Math.min(view.apoState === 'ready' ? 200 : 100, Math.round(value))));
    }
  }
  function bindKnob(element, key, step) {
    let drag = null;
    let frame = 0;
    const enabled = () => element.getAttribute('aria-disabled') !== 'true' && elements.setupOverlay.hidden;
    function flush() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (!drag || drag.output === drag.sent) return;
      drag.sent = drag.output;
      adjust(key, drag.output);
    }
    function move(event) {
      if (!drag || drag.id !== event.pointerId) return;
      const samples = event.getCoalescedEvents?.() || [];
      for (const sample of samples.length ? samples : [event]) {
        math.moveAngularDrag(drag.state, sample.clientX - drag.x, sample.clientY - drag.y, sample.shiftKey);
        drag.output = math.angularOutput(drag.state, step, key === 'volume', sample.shiftKey);
      }
      if (!frame && drag.output !== drag.sent) frame = requestAnimationFrame(flush);
    }
    element.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !enabled()) return;
      event.preventDefault();
      element.focus();
      const rect = element.querySelector('.knob-bezel').getBoundingClientRect();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      const initial = viewState()[key];
      const max = Number(element.getAttribute('aria-valuemax'));
      drag = { id: event.pointerId, x, y, state: math.createAngularDrag(initial, 0, max, event.clientX - x, event.clientY - y), output: initial, sent: initial };
      element.setPointerCapture(event.pointerId);
      element.classList.add('is-dragging');
    });
    element.addEventListener('pointermove', move);
    function end(event) {
      if (!drag || drag.id !== event.pointerId) return;
      // A final sample must be applied even when release precedes the next animation frame.
      if (event.type === 'pointerup') move(event);
      flush();
      drag = null;
      element.classList.remove('is-dragging');
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
    }
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    element.addEventListener('lostpointercapture', end);
    window.addEventListener('blur', () => { if (drag) end({ pointerId: drag.id, type: 'cancel' }); });
    element.addEventListener('wheel', event => {
      if (!enabled() || !event.deltaY) return;
      event.preventDefault();
      adjust(key, viewState()[key] + (event.deltaY < 0 ? step : -step));
    }, { passive: false });
    element.addEventListener('dblclick', () => { if (enabled()) adjust(key, key === 'bass' ? 6 : status.initialVolume); });
    element.addEventListener('keydown', event => {
      if (!enabled()) return;
      let value = viewState()[key];
      if (['ArrowUp', 'ArrowRight'].includes(event.key)) value += step;
      else if (['ArrowDown', 'ArrowLeft'].includes(event.key)) value -= step;
      else if (event.key === 'Home') value = 0;
      else if (event.key === 'End') value = key === 'bass' ? 18 : (status.apoState === 'ready' ? 200 : 100);
      else return;
      event.preventDefault();
      event.stopPropagation();
      adjust(key, value);
    });
  }
  bindKnob(elements.bassKnob, 'bass', 0.5);
  bindKnob(elements.volumeKnob, 'volume', 1);
  elements.bypassButton.addEventListener('click', () => command('setBypass', 'bypass', !viewState().bypass));
  // A button "returns" while its own fade-down runs, or when the parked volume is its own.
  function isReturning(view, tag) {
    return view.fading ? view.fading === 'out' && view.fadingTag === tag : Boolean(view.fadeParked) && view.fadeParkedBy === tag;
  }
  // Selects open their list as one card with the field (styles.css): below it, or upwards when the list would not fit.
  // The footer always opens upwards in CSS. Decided before the picker opens, so the card never flips while open.
  function placePicker(event) {
    const select = event.target.closest?.('select');
    if (!select || select.closest('.fade-control') || select.matches(':open')) return;
    const box = select.getBoundingClientRect(), below = innerHeight - box.bottom;
    select.dataset.drop = below < select.options.length * 25 + 8 && box.top > below ? 'up' : 'down';
  }
  document.addEventListener('pointerdown', placePicker, true);
  document.addEventListener('keydown', placePicker, true);
  // Dry fade in (impact) and slow fade out by default; the choices are remembered.
  rememberedSelect(elements.fadeInDuration, 'bassboost.fade.in', '0.3');
  rememberedSelect(elements.fadeInLevel, 'bassboost.fade.in.level', '100');
  rememberedSelect(elements.fadeOutDuration, 'bassboost.fade.out', '5');
  rememberedSelect(elements.presenterDuration, 'bassboost.fade.presenter', '2');
  rememberedSelect(elements.presenterLevel, 'bassboost.fade.presenter.level', '30');
  async function fade(request) {
    try { update(await api.fade(request)); }
    catch (error) { notify(error.message); }
  }
  elements.fadeInButton.addEventListener('click', () => fade({ direction: 'in', seconds: Number(elements.fadeInDuration.value), level: Number(elements.fadeInLevel.value), tag: 'impact' }));
  elements.fadeOutButton.addEventListener('click', () => {
    const seconds = Number(elements.fadeOutDuration.value);
    fade(isReturning(viewState(), 'slow') ? { direction: 'in', seconds, level: 'last', tag: 'slow' } : { direction: 'out', seconds, level: 0, tag: 'slow' });
  });
  // Presenter: background music down to the ambient level while the speaker is called, then back.
  elements.presenterButton.addEventListener('click', () => {
    const seconds = Number(elements.presenterDuration.value);
    fade(isReturning(viewState(), 'presenter') ? { direction: 'in', seconds, level: 'last', tag: 'presenter' } : { direction: 'out', seconds, level: Number(elements.presenterLevel.value), tag: 'presenter' });
  });
  elements.protectionToggle.addEventListener('click', () => command('setProtecao', 'protecao', !viewState().protecao));
  document.addEventListener('keydown', event => {
    if (!status || !elements.setupOverlay.hidden || event.altKey || event.ctrlKey || event.metaKey || event.target.closest('input,select,textarea,[contenteditable],[role="tab"]')) return;
    // A focused scrolling panel keeps the arrows for scrolling; letter shortcuts still work there.
    const scrolling = event.target.matches('.scroll-panel,.eq-content');
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !scrolling) {
      event.preventDefault();
      adjust('volume', (viewState().volume || 0) + (event.key === 'ArrowUp' ? 5 : -5));
    } else if (event.key.toLowerCase() === 'b' && !event.repeat && status.apoState === 'ready') {
      event.preventDefault();
      command('setBypass', 'bypass', !viewState().bypass);
    } else if (event.key.toLowerCase() === 'r') { event.preventDefault(); adjust('bass', 6); }
    else if (event.key.toLowerCase() === 'm' && !event.repeat) { event.preventDefault(); L.profilePanel.toggleMini(); }
    else if (event.key.toLowerCase() === 'l' && !event.repeat && L.player.toggleLoop) { event.preventDefault(); L.player.toggleLoop(); }
  });

  // Keep optimistic values by top-level property: editing one band cannot erase
  // a pending edit in another field while IPC replies/status pushes are in flight.
  function proCommand(patch) {
    if (!status || status.apoState !== 'ready' || viewState().bypass) return;
    const tokens = Object.keys(patch).map(key => {
      const token = (queues.get('pro:' + key) || 0) + 1;
      queues.set('pro:' + key, token);
      optimisticPro.set(key, patch[key]);
      return [key, token];
    });
    render();
    api.setPro(patch).then(result => {
      for (const [key, token] of tokens) if (queues.get('pro:' + key) === token) optimisticPro.delete(key);
      update(result);
    }).catch(async error => {
      for (const [key, token] of tokens) if (queues.get('pro:' + key) === token) optimisticPro.delete(key);
      notify(error.message);
      await refresh();
      render();
    });
  }
  const signed = (value, digits = 1) => `${value > 0 ? '+' : ''}${value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  const rooms = {
    none: { title: 'Som direto, sem ambiente.', description: 'Nenhuma convolução aplicada. Escolha um ambiente para ajustar a sensação de espaço.', intensity: 0 },
    quarry: { title: 'Pedreira', description: 'Espaço aberto, reflexões em 95, 160 e 240 ms e cauda curta com agudos suavizados.', intensity: 35 },
    closed: { title: 'Ambiente fechado', description: 'Reflexões próximas e reverberação curta, inspiradas em uma sala compacta.', intensity: 30 },
    opera: { title: 'Ópera', description: 'Sensação de palco amplo, pré-atraso de 25 ms e uma cauda mais longa.', intensity: 40 },
    cathedral: { title: 'Catedral', description: 'Espaço amplo e reverberante. A cauda sintética é limitada a quatro segundos.', intensity: 30 }
  };
  function bindTabs(id) {
    const list = $(id);
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const visibleTabs = () => tabs.filter(tab => !tab.hidden);
    function activate(tab, focus = false) {
      for (const item of tabs) {
        const selected = item === tab;
        item.setAttribute('aria-selected', String(selected));
        item.tabIndex = selected ? 0 : -1;
        $(item.getAttribute('aria-controls')).hidden = !selected;
      }
      if (focus) tab.focus();
    }
    list.addEventListener('click', event => {
      const tab = event.target.closest('[role="tab"]');
      if (tabs.includes(tab)) activate(tab);
    });
    list.addEventListener('keydown', event => {
      const shown = visibleTabs();
      const index = shown.indexOf(document.activeElement);
      if (index < 0) return;
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % shown.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + shown.length) % shown.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = shown.length - 1;
      else return;
      event.preventDefault(); event.stopPropagation(); activate(shown[next], true);
    });
  }
  function controlValue(control, value) {
    if (control.type === 'checkbox') control.checked = value;
    else if (document.activeElement !== control || control.type === 'range') control.value = String(value);
  }
  function numeric(input) {
    if (input.value === '' || !input.checkValidity() || !Number.isFinite(input.valueAsNumber)) {
      input.reportValidity();
      return null;
    }
    return input.valueAsNumber;
  }
  function createParametricRows(count) {
    const host = $('parametricBands');
    if (Number(host.dataset.count) === count && host.dataset.count !== undefined) return;
    host.dataset.count = String(count);
    host.replaceChildren();
    if (!count) {
      const empty = document.createElement('p'); empty.className = 'empty-state';
      empty.textContent = 'Ajuste cada detalhe do seu som.';
      const detail = document.createElement('span'); detail.textContent = 'Adicione até 10 bandas de pico, grave ou agudo.';
      empty.append(detail); host.append(empty);
    }
    for (let i = 0; i < count; i++) {
      const row = document.createElement('div'); row.className = 'parametric-row'; row.dataset.band = String(i);
      const number = document.createElement('span'); number.className = 'band-number'; number.textContent = String(i + 1).padStart(2, '0'); row.append(number);
      const type = document.createElement('select'); type.dataset.bandField = 'type'; type.setAttribute('aria-label', `Tipo da banda ${i + 1}`);
      for (const [value, label] of [['PK', 'Pico'], ['LSC', 'Grave'], ['HSC', 'Agudo']]) { const option = document.createElement('option'); option.value = value; option.textContent = label; type.append(option); }
      row.append(type);
      for (const [field, min, max, step, label] of [['frequency',20,20000,1,'Frequência em Hz'], ['gain',-18,18,0.5,'Ganho em dB'], ['q',0.1,10,0.1,'Q']]) {
        const input = document.createElement('input'); input.type = 'number'; input.min = String(min); input.max = String(max); input.step = String(step); input.dataset.bandField = field; input.setAttribute('aria-label', `${label}, banda ${i + 1}`); row.append(input);
      }
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-band'; remove.dataset.removeBand = String(i); remove.textContent = '×'; remove.setAttribute('aria-label', `Remover banda ${i + 1}`); row.append(remove);
      host.append(row);
    }
  }
  function renderPro(view) {
    const p = view.pro;
    const ready = view.apoState === 'ready';
    const usable = ready && !view.bypass && Boolean(view.format?.sampleRate);
    const rate = view.format?.sampleRate || 48000;
    const channels = view.canais || proState.channelInfo(view.format);
    $('eqAvailability').textContent = !ready ? 'Configure o APO' : view.bypass ? 'Suspenso no BYPASS' : !view.format?.sampleRate ? 'Formato indisponível' : `${rate / 1000} kHz · EQ + preamp`;
    for (let i = 0; i < 10; i++) {
      const input = $('graphic' + i), frequency = proState.ISO[i];
      controlValue(input, p.graphic[i]); input.disabled = !usable || frequency >= rate * .45;
      $('graphicValue' + i).textContent = signed(p.graphic[i]);
      input.parentElement.classList.toggle('is-suspended', frequency >= rate * .45);
      input.title = frequency >= rate * .45 ? 'Suspenso: frequência acima do limite da taxa de amostragem.' : `${frequency} Hz · duplo clique para zerar`;
    }
    $('resetGraphic').disabled = !usable;
    createParametricRows(p.parametric.length);
    [...$('parametricBands').querySelectorAll('.parametric-row')].forEach((row, i) => {
      for (const control of row.querySelectorAll('[data-band-field]')) { controlValue(control, p.parametric[i][control.dataset.bandField]); control.disabled = !usable; }
      row.querySelector('button').disabled = !usable;
      row.title = p.parametric[i].frequency >= rate * .45 ? 'Banda suspensa: frequência acima do limite da taxa de amostragem.' : '';
    });
    $('parametricCount').textContent = `${p.parametric.length} de 10 bandas · Fc 20–20.000 Hz`;
    $('addBand').disabled = !usable || p.parametric.length >= 10;
    $('toneFields').disabled = !usable;
    for (const input of document.querySelectorAll('[data-pro]')) controlValue(input, p[input.dataset.pro]);
    for (const key of ['highPass', 'lowPass', 'lfeCrossover']) {
      controlValue($(key + 'Enabled'), p[key].enabled);
      controlValue($(key + 'Frequency'), p[key].frequency);
      $(key + 'Frequency').disabled = !p[key].enabled || (key === 'lfeCrossover' && !channels.surround51Available);
    }
    $('frequencyGuard').textContent = `Filtros em ${Math.round(rate * .45).toLocaleString('pt-BR')} Hz ou acima ficam suspensos nesta saída. A proteção reduz ganho; não é um limitador.`;
    $('channelFields').disabled = !usable;
    $('deviceFormat').textContent = channels.label;
    controlValue($('channelMode'), p.channelMode);
    for (const option of $('channelMode').options) option.disabled = option.value === 'stereo' ? !channels.stereoAvailable : option.value === '5.1' ? !channels.surround51Available : option.value === '7.1' ? !channels.surround71Available : false;
    $('balanceInput').disabled = !channels.stereoAvailable;
    $('widthInput').disabled = !channels.stereoAvailable || p.channelMode === 'mono';
    $('balanceValue').textContent = p.balance === 0 ? 'Centro' : `${p.balance < 0 ? 'L' : 'R'} ${Math.abs(p.balance)}%`;
    $('widthValue').textContent = p.channelMode === 'mono' ? 'Mono' : `${p.width}%`;
    $('lfeCrossoverEnabled').disabled = !channels.surround51Available;
    for (const chip of $('channelStrip').children) { const present = channels.names.includes(chip.textContent); chip.classList.toggle('is-unavailable', !present); chip.setAttribute('aria-label', `${chip.textContent}: ${present ? 'disponível' : 'ausente nesta saída'}`); }
    $('channelReason').textContent = `${channels.reason || ''}${!channels.surround51Available ? ' 5.1, 7.1 e crossover LFE indisponíveis.' : !channels.surround71Available ? ' 7.1 indisponível nesta saída.' : ''}`.trim();
    $('channelVerification').textContent = channels.verification || 'Mono/largura: não verificado no APO real. 5.1/7.1: não verificado em hardware.';
    const room = rooms[p.ambiente.preset];
    const roomAvailable = Boolean(view.ambiente?.available);
    $('roomFields').disabled = !usable || !roomAvailable;
    controlValue($('roomPreset'), p.ambiente.preset);
    controlValue($('roomIntensity'), p.ambiente.intensity);
    $('roomIntensity').disabled = p.ambiente.preset === 'none';
    $('roomIntensityValue').textContent = `${p.ambiente.intensity}%`;
    $('roomTitle').textContent = room.title; $('roomDescription').textContent = room.description;
    $('roomGain').textContent = signed(view.ambienteGanhoDb || 0) + ' dB';
    $('roomState').textContent = !ready || !roomAvailable ? 'Indisponível' : view.bypass ? 'Suspenso no BYPASS' : view.pending || optimisticPro.has('ambiente') ? 'Preparando · não verificado' : p.ambiente.preset === 'none' || p.ambiente.intensity === 0 ? 'Desligado' : view.ambiente.applied ? 'Aplicado · não verificado' : 'Não aplicado · não verificado';
    $('roomReason').textContent = !ready ? 'Configure o Equalizer APO para usar ambientes.' : view.ambiente?.reason || 'Resposta, CPU e latência não verificadas no APO real.';
    const pitch = view.pitch || {};
    for (const [id, target, available] of [['pitchMicrophone','microphone',pitch.microphoneAvailable], ['pitchOutput','output',pitch.outputAvailable]]) {
      $(id).disabled = !usable || !available;
      $(id).setAttribute('aria-checked', String(Boolean(available && !view.bypass && p.pitch432[target])));
    }
    $('pitchState').textContent = !pitch.available ? 'Indisponível' : view.bypass ? 'Suspenso no BYPASS' : 'Disponível';
    $('pitchReason').textContent = pitch.reason || 'Nenhum plugin VST2 x64 medido para 432 Hz.';
    $('pitchQuality').textContent = `Qualidade ${pitch.quality || 'não avaliada'} · microfone não verificado. Nenhuma captura de microfone é feita pelo painel.`;
  }
  function initializePro() {
    bindTabs('mainTabs'); bindTabs('eqTabs');
    for (let i = 0; i < 10; i++) {
      const label = document.createElement('label'); label.className = 'eq-band';
      const output = document.createElement('output'); output.id = 'graphicValue' + i; output.htmlFor = 'graphic' + i; output.textContent = '0,0';
      const input = document.createElement('input'); input.type = 'range'; input.id = 'graphic' + i; input.min = '-12'; input.max = '12'; input.step = '0.5'; input.value = '0'; input.disabled = true; input.setAttribute('aria-label', `${proState.ISO[i]} Hz, ganho em decibéis`);
      const frequency = document.createElement('span'); frequency.textContent = proState.ISO[i] >= 1000 ? proState.ISO[i] / 1000 + 'k' : String(proState.ISO[i]).replace('.', ',');
      const change = value => { const graphic = [...viewState().pro.graphic]; graphic[i] = value; proCommand({ graphic }); };
      input.addEventListener('input', () => change(input.valueAsNumber));
      input.addEventListener('dblclick', () => { if (!input.disabled) change(0); });
      label.append(output, input, frequency); $('graphicBands').append(label);
    }
    for (const name of ['L','R','C','LFE','RL','RR','SL','SR']) { const chip = document.createElement('span'); chip.className = 'channel-chip is-unavailable'; chip.textContent = name; $('channelStrip').append(chip); }
    $('resetGraphic').addEventListener('click', () => proCommand({ graphic: Array(10).fill(0) }));
    $('addBand').addEventListener('click', () => {
      const parametric = [...viewState().pro.parametric];
      if (parametric.length >= 10) return;
      parametric.push({ type: 'PK', frequency: 1000, gain: 0, q: 1 });
      proCommand({ parametric });
      $('parametricBands').lastElementChild?.querySelector('[data-band-field="frequency"]')?.focus();
    });
    $('parametricBands').addEventListener('change', event => {
      const field = event.target.dataset.bandField;
      if (!field) return;
      const value = field === 'type' ? event.target.value : numeric(event.target);
      if (value === null) return;
      const index = Number(event.target.closest('[data-band]').dataset.band);
      const parametric = viewState().pro.parametric.map((band, i) => i === index ? { ...band, [field]: value } : { ...band });
      proCommand({ parametric });
    });
    $('parametricBands').addEventListener('click', event => {
      const button = event.target.closest('[data-remove-band]');
      if (!button) return;
      proCommand({ parametric: viewState().pro.parametric.filter((_, i) => i !== Number(button.dataset.removeBand)) });
      $('addBand').focus();
    });
    for (const input of document.querySelectorAll('[data-pro]')) input.addEventListener(input.type === 'range' ? 'input' : 'change', () => {
      const value = numeric(input); if (value !== null) proCommand({ [input.dataset.pro]: value });
    });
    for (const input of document.querySelectorAll('[data-filter]')) input.addEventListener('change', () => {
      const key = input.dataset.filter;
      const value = input.type === 'checkbox' ? input.checked : numeric(input);
      if (value !== null) proCommand({ [key]: { ...viewState().pro[key], [input.type === 'checkbox' ? 'enabled' : 'frequency']: value } });
    });
    $('channelMode').addEventListener('change', () => proCommand({ channelMode: $('channelMode').value }));
    $('roomPreset').addEventListener('change', () => { const preset = $('roomPreset').value; proCommand({ ambiente: { preset, intensity: rooms[preset].intensity } }); });
    $('roomIntensity').addEventListener('input', () => proCommand({ ambiente: { ...viewState().pro.ambiente, intensity: $('roomIntensity').valueAsNumber } }));
    for (const [id, target] of [['pitchMicrophone','microphone'], ['pitchOutput','output']]) $(id).addEventListener('click', async () => {
      if ($(id).disabled) return;
      try { update(await api.setPitch432({ target, enabled: $(id).getAttribute('aria-checked') !== 'true' })); }
      catch (error) { notify(error.message); }
    });
  }

  function renderSetup() {
    if (!status) return;
    const permission = status.apoState === 'permission';
    const failed = status.apoState === 'error';
    elements.setupMissing.hidden = permission || failed;
    elements.setupPermission.hidden = !permission;
    elements.permissionButton.hidden = !permission;
    elements.retryButton.hidden = permission;
    elements.permissionButton.disabled = setupBusy || status.permissionBusy;
    elements.retryButton.disabled = setupBusy;
    elements.setupTitle.textContent = permission ? 'Libere a escrita dos filtros.' : failed ? 'Não foi possível salvar os filtros.' : 'Prepare o som do seu PC.';
    elements.setupDescription.textContent = permission ? 'Autorize uma vez o acesso à pasta de configuração do Equalizer APO.' : failed ? 'Verifique a pasta de configuração e tente novamente. O estado anterior do APO pode continuar aplicado.' : 'O Laquila Eventos usa o Equalizer APO para aplicar o grave em todos os aplicativos do Windows.';
    elements.setupError.textContent = status.apoError;
    elements.setupError.hidden = !status.apoError;
    elements.setupFootnote.textContent = setupBusy ? 'Aguarde a verificação. Se solicitado, confirme a janela de administrador do Windows.' : 'O volume do Windows pode ser usado enquanto você configura o Equalizer APO.';
  }
  function openSetup() {
    if (!elements.setupOverlay.hidden) return;
    restoreFocus = document.activeElement;
    elements.setupOverlay.hidden = false;
    elements.appShell.inert = true;
    renderSetup();
    requestAnimationFrame(() => elements.setupOverlay.querySelector('.setup-dialog').focus());
  }
  function closeSetup() {
    elements.setupOverlay.hidden = true;
    elements.appShell.inert = false;
    if (restoreFocus?.isConnected && !restoreFocus.disabled && restoreFocus.getAttribute('aria-disabled') !== 'true') restoreFocus.focus();
    else if (status?.volumeAvailable) elements.volumeKnob.focus();
  }
  elements.setupButton.addEventListener('click', openSetup);
  elements.continueButton.addEventListener('click', closeSetup);
  elements.setupOverlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSetup(); }
    if (event.key !== 'Tab') return;
    const focusable = [...elements.setupOverlay.querySelectorAll('button:not(:disabled),[tabindex="0"]')].filter(element => element.getClientRects().length);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && (document.activeElement === first || !focusable.includes(document.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !focusable.includes(document.activeElement))) { event.preventDefault(); first.focus(); }
  });
  async function setupAction(permission) {
    if (setupBusy) return;
    setupBusy = true;
    renderSetup();
    try { update(await (permission ? api.concederPermissao() : api.getStatus({ recheck: true }))); }
    catch (error) { notify(error.message); await refresh(); }
    finally { setupBusy = false; renderSetup(); }
  }
  elements.retryButton.addEventListener('click', () => setupAction(false));
  elements.permissionButton.addEventListener('click', () => setupAction(true));

  function scheduleDraw() {
    if (drawing) return;
    drawing = true;
    requestAnimationFrame(() => { drawing = false; drawCurve(); });
  }
  function drawCurve() {
    if (!status || !math) return;
    const canvas = elements.responseCanvas;
    const box = elements.responsePlot.getBoundingClientRect();
    const width = Math.max(1, box.width);
    const height = Math.max(1, box.height);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const context = canvas.getContext('2d');
    context.scale(dpr, dpr);
    const view = viewState();
    const sampleRate = view.format?.sampleRate || 48000;
    const filters = math.allBands(view, view.pro, sampleRate).map(band => math.coefficients(band, sampleRate));
    const totalPreamp = math.preamp(view, view.pro, { sampleRate, ambienteGanhoDb: view.ambienteGanhoDb });
    $('preampValue').textContent = signed(totalPreamp) + ' dB';
    const response = frequency => view.bypass ? 0 : filters.reduce((sum, filter) => sum + math.magnitudeDb(filter, frequency, sampleRate), totalPreamp);
    const left = 27, right = width - 13, top = 5, bottom = height - 17;
    const points = [];
    const maxFrequency = Math.min(20000, sampleRate * .45);
    for (let i = 0; i <= 240; ++i) {
      const frequency = 20 * Math.pow(1000, i / 240);
      if (frequency <= maxFrequency) points.push({ frequency, db: response(frequency) });
    }
    const max = Math.ceil(Math.max(12, ...points.map(point => point.db)) / 6) * 6;
    const min = Math.floor(Math.min(-6, ...points.map(point => point.db)) / 6) * 6;
    const x = frequency => left + Math.log10(frequency / 20) / 3 * (right - left);
    const y = db => bottom - (db - min) / (max - min) * (bottom - top);
    context.font = '9px Consolas, monospace';
    context.lineWidth = 1;
    context.textBaseline = 'middle';
    for (const db of [max, 0, min]) {
      context.strokeStyle = db === 0 ? '#3b413b' : '#252b26';
      context.beginPath(); context.moveTo(left, y(db)); context.lineTo(right, y(db)); context.stroke();
      context.fillStyle = '#7f897e'; context.textAlign = 'right'; context.fillText(db > 0 ? '+' + db : String(db), left - 5, y(db));
    }
    for (const frequency of [20, 100, 1000, 10000, 20000]) {
      context.strokeStyle = '#252b26'; context.beginPath(); context.moveTo(x(frequency), top); context.lineTo(x(frequency), bottom); context.stroke();
      context.textAlign = 'center'; context.fillStyle = '#7f897e'; context.fillText(frequency >= 1000 ? frequency / 1000 + 'k' : String(frequency), x(frequency), height - 5);
    }
    const color = view.bypass || view.apoState !== 'ready' ? '#8b9087' : view.volume > 100 ? '#fa754c' : '#f5a34e';
    const gradient = context.createLinearGradient(0, top, 0, bottom);
    gradient.addColorStop(0, color + '38'); gradient.addColorStop(1, color + '02');
    context.beginPath();
    points.forEach((point, index) => index ? context.lineTo(x(point.frequency), y(point.db)) : context.moveTo(x(point.frequency), y(point.db)));
    context.lineTo(x(points[points.length - 1].frequency), bottom); context.lineTo(left, bottom); context.closePath(); context.fillStyle = gradient; context.fill();
    context.beginPath();
    points.forEach((point, index) => index ? context.lineTo(x(point.frequency), y(point.db)) : context.moveTo(x(point.frequency), y(point.db)));
    context.strokeStyle = color; context.lineWidth = 1.8;
    if (view.apoState !== 'ready') context.setLineDash([4, 4]);
    context.stroke();
    canvas.setAttribute('aria-label', view.bypass ? 'Resposta plana em bypass: zero decibéis em todas as frequências.' : `Simulação do EQ e preamp em ${sampleRate / 1000} quilohertz, até ${Math.round(maxFrequency)} hertz. Grave mais ${view.bass} decibéis; pré-amplificador ${totalPreamp} decibéis. A curva não inclui a resposta da sala nem mede o áudio real.`);
  }




  initializePro();
  new ResizeObserver(scheduleDraw).observe(elements.responsePlot);
  window.addEventListener('resize', scheduleDraw);
  async function refresh() {
    if (!api || polling) return;
    polling = true;
    try { update(await api.getStatus()); }
    catch (error) { notify(error.message); }
    finally { polling = false; }
  }
  if (!api) {
    elements.appShell.setAttribute('aria-busy', 'false');
    elements.statusIndicator.dataset.state = 'error';
    elements.statusText.textContent = 'Abra pelo aplicativo Laquila Eventos';
    notify('Use iniciar.bat ou BassBoost.exe para acessar o áudio do Windows.', 'error', true);
  } else {
    // Subscribe first so initialization cannot miss a status transition.
    const unsubscribe = api.onStatus(update);
    refresh();
    refreshHealth();
    L.player.loadPlaylist();
    L.player.loadOutputs();
    try { if (localStorage.getItem(STAGE_EXCLUSIVE_KEY) === 'true') setStageExclusive(true); } catch {}
    window.addEventListener('beforeunload', unsubscribe, { once: true });
  }
})();
