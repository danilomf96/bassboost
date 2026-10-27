'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const api = window.bassboost;
  const math = window.BassBoostMath;
  const proState = window.BassBoostPro;
  const elements = Object.fromEntries(['appShell', 'bassKnob', 'volumeKnob', 'bassValue', 'volumeValue', 'bassHint', 'volumeHint', 'boostBadge', 'statusIndicator', 'statusText', 'setupButton', 'responseCanvas', 'responsePlot', 'curveState', 'bypassButton', 'fadeInButton', 'fadeOutButton', 'fadeInDuration', 'fadeInLevel', 'fadeOutDuration', 'presenterButton', 'presenterDuration', 'presenterLevel', 'ramChip', 'ramValue', 'browserGuardToggle', 'protectionToggle', 'notification', 'setupOverlay', 'setupMissing', 'setupPermission', 'setupTitle', 'setupDescription', 'setupFootnote', 'setupError', 'retryButton', 'permissionButton', 'continueButton'].map(id => [id, $(id)]));
  let status = null;
  const optimistic = new Map();
  const optimisticPro = new Map();
  const queues = new Map();
  let setupShown = false;
  let setupBusy = false;
  let lastApoState = '';
  let restoreFocus = null;
  let polling = false;
  let notificationTimer;
  let notifiedError = '';
  let drawing = false;

  function notify(message, kind = 'error', persistent = false) {
    clearTimeout(notificationTimer);
    elements.notification.textContent = message;
    elements.notification.dataset.kind = kind;
    elements.notification.hidden = !message;
    if (message && !persistent) notificationTimer = setTimeout(() => { elements.notification.hidden = true; }, 6500);
  }
  // Event-safety alerts stay until their cause is gone; a warning (battery) can be hidden until it happens again.
  const alerts = new Map(), hiddenAlerts = new Set();
  let alertsShown = '';
  function setAlert(key, message, kind = 'error') {
    if (message) alerts.set(key, { message, kind });
    else { alerts.delete(key); hiddenAlerts.delete(key); }
    const visible = [...alerts].filter(([name]) => !hiddenAlerts.has(name)).sort(([, a], [, b]) => (a.kind === 'warn') - (b.kind === 'warn')); // errors first
    const signature = JSON.stringify(visible);
    if (signature === alertsShown) return;
    alertsShown = signature;
    const box = $('alerts');
    box.replaceChildren(...visible.map(([name, alert]) => {
      const item = document.createElement('p');
      item.dataset.kind = alert.kind; item.textContent = alert.message;
      if (alert.kind === 'warn') {
        const hide = document.createElement('button'); hide.type = 'button'; hide.className = 'text-button'; hide.textContent = 'Ocultar';
        hide.addEventListener('click', () => { hiddenAlerts.add(name); setAlert(name, alert.message, alert.kind); });
        item.append(hide);
      }
      return item;
    }));
    box.hidden = !visible.length;
    elements.appShell.style.setProperty('--alerts-height', box.hidden ? '0px' : `${box.offsetHeight + 6}px`);
  }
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
    if (!setupShown) {
      setupShown = true;
      if (status.apoState !== 'ready') openSetup();
      else if (status.startupNotice) notify(status.startupNotice, 'info');
    } else if (status.apoState !== lastApoState && ['permission', 'error'].includes(status.apoState)) openSetup();
    if (status.apoState === 'ready' && !elements.setupOverlay.hidden) closeSetup();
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
    const labels = { checking: ready ? 'Aplicando ajustes...' : 'Verificando...', active: 'Ativo no sistema', missing: 'Equalizer APO não encontrado', error: 'Falha ao salvar os filtros', permission: 'Permissão necessária', bypass: 'BYPASS · filtros desligados' };
    elements.statusIndicator.dataset.state = state;
    elements.statusText.textContent = labels[state] || 'Configuração necessária';
    elements.statusIndicator.title = ready ? 'Filtros gravados. O APO precisa estar habilitado para esta saída no Device Selector (ou Configurator); reprodução exclusiva pode ignorá-lo.' : view.apoError || 'Instale e configure o Equalizer APO para liberar os filtros.';
    elements.setupButton.hidden = ready || view.apoState === 'checking';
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
  function rememberedSelect(select, key, fallback) {
    let saved = null;
    try { saved = localStorage.getItem(key); } catch {}
    select.value = [...select.options].some(option => option.value === saved) ? saved : fallback;
    select.addEventListener('change', () => { try { localStorage.setItem(key, select.value); } catch {} });
  }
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
    else if (event.key.toLowerCase() === 'l' && !event.repeat && typeof toggleLoop === 'function') { event.preventDefault(); toggleLoop(); }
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
      const index = tabs.indexOf(document.activeElement);
      if (index < 0) return;
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault(); event.stopPropagation(); activate(tabs[next], true);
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

  // Saúde do PC: RAM sempre visível no cabeçalho; detalhes e fontes de som só com a aba aberta.
  const health = { memory: null, details: null, audio: null, audioError: '', error: '', at: 0 };
  let healthBusy = false;
  const gigabytes = mb => (mb / 1024).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const healthOpen = () => !$('healthPanel').hidden;
  function listItem(list, name, tag, tagClass = '') {
    const item = document.createElement('li');
    const label = document.createElement('span'); label.textContent = name; item.append(label);
    if (tag) { const mark = document.createElement('span'); mark.className = 'tag ' + tagClass; mark.textContent = tag; item.append(mark); }
    list.append(item);
  }
  function renderHealth() {
    const memory = health.memory;
    if (memory) {
      elements.ramChip.dataset.level = memory.level;
      elements.ramValue.textContent = memory.percent + '%';
      elements.ramChip.title = `RAM: ${gigabytes(memory.usedMB)} de ${gigabytes(memory.totalMB)} GB em uso, ${gigabytes(memory.freeMB)} GB livres. Clique para abrir Saúde do PC.`;
    }
    if (!healthOpen()) return;
    const verdict = $('healthVerdict');
    if (memory) {
      verdict.dataset.level = memory.level;
      verdict.textContent = { ok: 'Saudável', high: 'RAM alta', critical: 'RAM crítica' }[memory.level];
      $('ramMeter').dataset.level = memory.level;
      $('ramMeter').setAttribute('aria-valuenow', String(memory.percent));
      $('ramMeterFill').style.width = memory.percent + '%';
      $('ramDetail').textContent = `${memory.percent}% em uso · ${gigabytes(memory.usedMB)} de ${gigabytes(memory.totalMB)} GB · ${gigabytes(memory.freeMB)} GB livres ${health.details ? ` · este app usa ${health.details.appMB} MB` : ''}`;
      $('ramAdvice').textContent = { ok: 'Memória confortável para o evento.', high: 'Pouca folga. Feche navegadores, editores e outros programas que não vai usar no evento.', critical: 'Risco de travar o som. Feche programas antes de começar.' }[memory.level];
    }
    const processes = $('topProcesses'); processes.replaceChildren();
    if (health.details) for (const item of health.details.processes) listItem(processes, item.count > 1 ? `${item.name} ×${item.count}` : item.name, `${item.mb.toLocaleString('pt-BR')} MB`);
    else listItem(processes, 'Lendo processos...', '');
    if (health.details) {
      const { soundEvents, soundEventsChecked, startup } = health.details;
      $('soundScheme').textContent = soundEvents === 0 ? 'Sons do sistema desligados (esquema "Sem sons").' : `${soundEvents} de ${soundEventsChecked} eventos do Windows ainda tocam som (avisos, erros, USB). Para o evento: Configurações › Sistema › Som › Mais configurações de som › aba Sons › Esquema "Sem sons".`;
      $('startupList').textContent = startup.length ? `Iniciam com o Windows: ${startup.join(', ')}.` : 'Nenhum programa de inicialização encontrado.';
    }
    $('audioDevice').textContent = health.audio ? (health.audio.deviceName || 'Saída padrão sem nome') : (health.audioError || 'Lendo saída...');
    if (status) {
      $('cableState').textContent = { plugged: 'Cabo do P2: conectado.', unplugged: 'Cabo do P2: DESCONECTADO. Confira o cabo.', unknown: 'Cabo do P2: nenhum cabo detectado nesta saída. Com o cabo plugado, o app avisa se ele sair.' }[status.cable];
      $('powerState').textContent = `${status.power.onBattery ? 'Na bateria: ligue o carregador.' : 'Na tomada.'} ${status.power.awake ? 'A tela fica ligada enquanto a janela do app estiver aberta.' : 'Com o app na bandeja, a tela pode apagar.'}`;
    }
    const sessions = $('audioSessions'); sessions.replaceChildren();
    if (health.audio) {
      const live = item => item.active && item.peak > 0.01;
      const ordered = [...health.audio.sessions].sort((a, b) => Number(live(b)) - Number(live(a)));
      for (const item of ordered) listItem(sessions, item.name, [live(item) ? 'tocando' : item.active ? 'aberto' : 'inativo', item.muted ? 'mudo' : '', item.browser ? 'navegador' : ''].filter(Boolean).join(' · '), live(item) && !item.muted ? 'is-live' : item.muted ? 'is-muted' : '');
      if (!ordered.length) listItem(sessions, 'Nenhum aplicativo com som aberto.', '');
    }
    $('healthUpdated').textContent = health.error ? health.error : health.at ? `Atualizado às ${new Date(health.at).toLocaleTimeString('pt-BR')} · a cada 3 s com esta aba aberta.` : '';
  }
  async function refreshHealth(full = false, force = false) {
    if (!api || healthBusy) return;
    healthBusy = true;
    try {
      const result = await api.getHealth(full ? { details: true, force } : undefined);
      health.memory = result.memory;
      if (result.details) health.details = result.details;
      health.error = '';
      if (full) {
        try { health.audio = await api.getAudio(); health.audioError = ''; }
        catch (error) { health.audio = null; health.audioError = error.message; }
      }
      health.at = Date.now();
    } catch (error) { health.error = error.message; }
    finally { healthBusy = false; }
    renderHealth();
  }
  elements.ramChip.addEventListener('click', () => { $('tabHealth').click(); $('tabHealth').focus(); });
  $('tabHealth').addEventListener('click', () => { requestAnimationFrame(() => refreshHealth(true)); });
  $('healthRefresh').addEventListener('click', () => refreshHealth(true, true));
  elements.browserGuardToggle.addEventListener('click', async () => {
    try { update(await api.setBrowserGuard(elements.browserGuardToggle.getAttribute('aria-checked') !== 'true')); refreshHealth(true); }
    catch (error) { notify(error.message); }
  });
  // Palco exclusivo is remembered, so an event PC opens with the stage already protected (the header chip shows it).
  const STAGE_EXCLUSIVE_KEY = 'bassboost.palco.exclusivo';
  async function setStageExclusive(value) {
    try {
      update(await api.setStageExclusive(value));
      try { localStorage.setItem(STAGE_EXCLUSIVE_KEY, String(value)); } catch {}
      refreshHealth(healthOpen());
    } catch (error) { notify(error.message); }
  }
  $('stageExclusiveToggle').addEventListener('click', () => setStageExclusive($('stageExclusiveToggle').getAttribute('aria-checked') !== 'true'));
  $('stageChip').addEventListener('click', () => { $('tabHealth').click(); $('tabHealth').focus(); });
  setInterval(() => { if (api && !document.hidden) refreshHealth(healthOpen()); }, 3000);


  // Motor de loop: decodifica a música inteira uma vez e toca pelo Web Audio, então o loop volta na amostra exata.
  // Expõe a mesma interface do <audio> (play, pause, currentTime, duration, volume, eventos) para o resto do player.
  class LoopEngine extends EventTarget {
    constructor() {
      super();
      this.context = null; this.buffer = null; this.trackId = ''; this.source = null; this.loading = null;
      this.anchor = { time: 0, pos: 0 }; this.isPaused = true; this.level = 1; this.sinkId = '';
      this.loop = { start: 0, end: 0, enabled: false }; this.region = null; this.timer = 0;
    }
    emit(name) { this.dispatchEvent(new Event(name)); }
    ensureContext() {
      if (this.context) return this.context;
      this.context = new AudioContext({ latencyHint: 'playback' });
      this.gain = new GainNode(this.context, { gain: this.level });
      this.gain.connect(this.context.destination);
      const analyser = new AnalyserNode(this.context, { fftSize: 4096, smoothingTimeConstant: 0.72, minDecibels: -90, maxDecibels: -18 });
      this.meter = { context: this.context, analyser, data: new Uint8Array(analyser.frequencyBinCount) };
      if (this.sinkId && this.context.setSinkId) this.context.setSinkId(this.sinkId).catch(() => {});
      return this.context;
    }
    async setSinkId(id) { this.sinkId = id; if (this.context?.setSinkId) await this.context.setSinkId(id); }
    get paused() { return this.isPaused; }
    get duration() { return this.buffer ? this.buffer.duration : NaN; }
    get volume() { return this.level; }
    set volume(value) { this.level = value; if (this.gain) this.gain.gain.setTargetAtTime(value, this.context.currentTime, 0.01); }
    get currentTime() { return this.position(); }
    set currentTime(value) { this.seek(value); }
    load(url, id) {
      if (this.trackId === id && (this.buffer || this.loading)) return this.loading || Promise.resolve();
      this.unload();
      this.trackId = id;
      const loading = (async () => {
        const response = await fetch(url);
        if (!response.ok) throw new Error('arquivo indisponível');
        const data = await response.arrayBuffer();
        const buffer = await this.ensureContext().decodeAudioData(data);
        if (this.trackId !== id) return;
        this.buffer = buffer; this.region = null; this.anchor = { time: 0, pos: 0 };
        this.applyCrossfade();
        this.emit('loadedmetadata');
      })();
      this.loading = loading;
      loading.catch(() => { if (this.trackId === id) this.trackId = ''; }).finally(() => { if (this.loading === loading) this.loading = null; });
      return loading;
    }
    unload() {
      const wasPlaying = !this.isPaused;
      this.stopSource(); this.stopTimer();
      this.isPaused = true; this.buffer = null; this.region = null; this.trackId = ''; this.loading = null;
      this.anchor = { time: 0, pos: 0 };
      if (wasPlaying) this.emit('pause');
    }
    position() {
      if (!this.buffer) return 0;
      if (this.isPaused || !this.source) return this.anchor.pos;
      let pos = this.anchor.pos + (this.context.currentTime - this.anchor.time);
      const { start, end } = this.loop;
      if (this.source.loop && this.anchor.pos < end && pos >= end) pos = start + (pos - start) % (end - start);
      return Math.min(pos, this.buffer.duration);
    }
    startSource() {
      const source = new AudioBufferSourceNode(this.context, { buffer: this.buffer });
      const { start, end, enabled } = this.loop;
      const offset = Math.min(this.anchor.pos, this.buffer.duration);
      source.loopStart = start; source.loopEnd = end;
      source.loop = enabled && end > start && offset < end;
      source.connect(this.gain); source.connect(this.meter.analyser);
      source.onended = () => {
        if (this.source !== source) return;
        this.source = null; this.isPaused = true; this.anchor = { time: 0, pos: this.buffer.duration };
        this.stopTimer(); this.emit('pause'); this.emit('ended');
      };
      source.start(0, offset);
      this.anchor = { time: this.context.currentTime, pos: offset };
      this.source = source;
    }
    stopSource() {
      if (!this.source) return;
      const source = this.source;
      this.source = null; source.onended = null;
      try { source.stop(); } catch {}
      source.disconnect();
    }
    async play() {
      if (this.loading) await this.loading;
      if (!this.buffer) throw new DOMException('Nenhuma música carregada.', 'NotSupportedError');
      await this.ensureContext().resume();
      if (!this.isPaused) return;
      if (this.anchor.pos >= this.buffer.duration - 0.005) this.anchor = { time: 0, pos: 0 };
      this.isPaused = false;
      this.startSource();
      this.timer = setInterval(() => this.emit('timeupdate'), 100);
      this.emit('play'); this.emit('playing');
    }
    pause() {
      if (this.isPaused) return;
      this.anchor = { time: 0, pos: this.position() };
      this.isPaused = true;
      this.stopSource(); this.stopTimer();
      this.emit('pause');
    }
    stopTimer() { clearInterval(this.timer); this.timer = 0; }
    seek(value) {
      if (!this.buffer) return;
      const pos = Math.max(0, Math.min(value, this.buffer.duration));
      if (this.isPaused) this.anchor = { time: 0, pos };
      else { this.stopSource(); this.anchor = { time: 0, pos }; this.startSource(); }
      this.emit('timeupdate');
    }
    setLoop(loop) {
      const pos = this.position();
      const moved = loop.start !== this.loop.start || loop.end !== this.loop.end;
      this.loop = { ...loop };
      if (moved) this.applyCrossfade();
      if (!this.source) return;
      const reenter = loop.enabled && pos >= loop.end;
      if (moved || reenter) {
        // New points need a new source (it holds its own copy of the buffer); re-entering a passed loop jumps to its start.
        this.stopSource(); this.anchor = { time: 0, pos: reenter ? loop.start : pos }; this.startSource();
      } else {
        this.anchor = { time: this.context.currentTime, pos };
        this.source.loop = loop.enabled && loop.end > loop.start;
      }
    }
    // 4 ms crossfade at the loop start, blended with what follows the loop end, so the wrap never clicks.
    applyCrossfade() {
      const buffer = this.buffer;
      if (!buffer) return;
      if (this.region) { this.region.data.forEach((samples, channel) => buffer.getChannelData(channel).set(samples, this.region.index)); this.region = null; }
      const { start, end } = this.loop, rate = buffer.sampleRate;
      const size = Math.round(rate * 0.004), from = Math.round(start * rate), to = Math.round(end * rate);
      if (!(end > start) || to - from < size * 4 || to + size > buffer.length) return;
      this.region = { index: from, data: [] };
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const samples = buffer.getChannelData(channel);
        this.region.data.push(samples.slice(from, from + size));
        for (let i = 0; i < size; i++) {
          const angle = (i + 0.5) / size * Math.PI / 2;
          samples[from + i] = samples[from + i] * Math.sin(angle) + samples[to + i] * Math.cos(angle);
        }
      }
    }
  }

  // Player: toca as músicas da playlist por laquila-media:// sem carregar o arquivo inteiro na memória.
  // Músicas com loop marcado vão para o LoopEngine; as demais continuam no <audio>.
  const bpm = window.BassBoostBpm;
  const analysis = window.BassBoostAnalysis;
  // Background analysis of the playlist, one track at a time (analyzeNext); a file that cannot be decoded is not retried.
  const analyzer = { busy: false, current: '', failed: new Set() };
  const trackMeta = track => analyzer.current === track.id ? 'busy' : track.analysis ? `${track.analysis.key?.code || ''}|${track.analysis.bpm ?? ''}` : '';
  const loopEngine = new LoopEngine();
  // Two <audio> decks: player.audio is the active one; the other receives the next track during a smooth change (Troca suave).
  const decks = [new Audio(), new Audio()];
  const player = { audio: decks[0], level: 1, tracks: [], index: -1, scrubbing: false, loopOn: true, taps: [], loopTrackId: '', reportedPlaying: false };
  player.media = player.audio;
  let loopInfoOverride = ''; // temporary message in the loop row (analysis, tap...)
  for (const deck of decks) {
    deck.preload = 'metadata';
    deck.crossOrigin = 'anonymous'; // Required for the spectrum analyser (see laquila-media CORS headers).
  }
  const trackURL = track => 'laquila-media://track/' + encodeURIComponent(track.id);
  const clock = seconds => Number.isFinite(seconds) && seconds >= 0 ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : '0:00';
  const currentTrack = () => player.tracks[player.index] || null;
  const playable = () => player.tracks.some(track => !track.missing);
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
        const ext = document.createElement('span'); ext.className = 'track-ext'; ext.textContent = item.ext.toUpperCase();
        main.append(number, name, meta, ext);
        const cueButton = document.createElement('button'); cueButton.type = 'button'; cueButton.className = 'cue-button'; cueButton.dataset.cue = String(i); cueButton.title = 'Pré-ouvir só no fone'; cueButton.setAttribute('aria-label', `Pré-ouvir ${item.name} no fone`); cueButton.disabled = item.missing;
        cueButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h1a1 1 0 0 0 1-1v-6a1 1 0 0 0-1-1H5v-1a7 7 0 0 1 14 0v1h-2a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1a3 3 0 0 0 3-3v-6a9 9 0 0 0-9-9z" /></svg>';
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-band'; remove.dataset.removeTrack = item.id; remove.textContent = '×'; remove.setAttribute('aria-label', `Remover ${item.name}`);
        row.append(main, cueButton, remove); list.append(row);
      });
    }
    if (typeof renderCue === 'function') renderCue();
    renderLoop();
    [...list.children].forEach((row, i) => { row.classList.toggle('is-current', i === player.index); if (i === player.index) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current'); });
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
    renderPlayer();
    analyzeNext();
  }
  // Análise das músicas: cada uma é decodificada uma vez, em segundo plano e uma de cada vez, e o resultado (início e fim do
  // som, LUFS, BPM e tom na roda de Camelot) fica salvo na playlist ao lado do loop. Não toca na reprodução nem no loop.
  async function analyzeNext() {
    if (analyzer.busy || !api || !analysis) return;
    const track = player.tracks.find(item => !item.missing && !item.analysis && !analyzer.failed.has(item.id));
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
  // Troca suave: the next track starts at its first sound on a free engine (the other <audio> deck or the loop engine) and the
  // two cross with equal-power curves. The old one only starts fading once the new one really plays, so the floor never goes
  // silent; if the new one fails, the old one keeps playing. Two loop tracks in a row still change directly (one loop engine).
  const mix = { gains: new Map(), transition: null };
  const engines = () => [...decks, loopEngine];
  const smoothOn = () => $('smoothToggle').getAttribute('aria-checked') === 'true';
  // Short tracks cross for at most a third of their sound.
  const fadeSeconds = track => Math.max(0.3, Math.min(Number($('smoothSeconds').value) || 3, track?.analysis ? (track.analysis.end - track.analysis.start) / 3 : Infinity));
  function setGain(engine, gain) { mix.gains.set(engine, gain); engine.volume = player.level * gain; }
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
        renderPlayer(); setLoopInfo('Preparando o loop...');
        await loopEngine.load(trackURL(track), track.id);
        if (mix.transition !== transition) return; // another change took over while decoding
        loopEngine.setLoop(loopPoints(track));
        loopEngine.currentTime = startAt;
        await loopEngine.play();
      } else {
        player.audio = to;
        to.src = trackURL(track);
        to.currentTime = startAt;
        renderPlayer();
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
    renderPlayer();
  }
  // Direct change (Troca suave off, nothing playing, or loop after loop): the other engines stop at once.
  async function switchTo(track, startAt) {
    try {
      if (track.loop) {
        for (const deck of decks) stopEngine(deck);
        setGain(loopEngine, 1);
        player.media = loopEngine;
        renderPlayer(); setLoopInfo('Preparando o loop...');
        await loopEngine.load(trackURL(track), track.id);
        if (currentTrack()?.id !== track.id) return; // another track was chosen while decoding
        loopEngine.setLoop(loopPoints(track));
        loopEngine.currentTime = startAt;
        await loopEngine.play();
      } else {
        loopEngine.unload();
        stopEngine(decks.find(deck => deck !== player.audio));
        setGain(player.audio, 1);
        player.media = player.audio;
        player.audio.src = trackURL(track);
        player.audio.currentTime = startAt;
        renderPlayer();
        await player.audio.play();
      }
    } catch (error) { if (error.name !== 'AbortError') notify(`Não foi possível tocar "${track.name}".`); }
    renderPlayer();
  }
  function stopElement(element = player.audio) { element.pause(); element.removeAttribute('src'); element.load(); }
  function nextPlayable(from) { for (let i = from + 1; i < player.tracks.length; i++) if (!player.tracks[i].missing) return i; return -1; }
  async function togglePlay() {
    settle(); // pause or play during a change resolves it first
    if (!currentTrack()) { const first = nextPlayable(-1); if (first >= 0) await playIndex(first); return; }
    if (player.media.paused) { try { await player.media.play(); } catch (error) { if (error.name !== 'AbortError') notify('Não foi possível continuar a música.'); } }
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
  for (const name of ['play', 'pause']) onMedia(name, renderPlayer);
  onMedia('timeupdate', () => {
    renderProgress();
    // Avançar sozinho with Troca suave: the next track comes in before the sound of this one ends (its analysed end, with 1 s
    // to load), so the floor hears neither the silent tail nor the loading. A loop that is on holds the track.
    const track = currentTrack(), info = track?.analysis;
    if (!info || mix.transition || player.media.paused || !smoothOn() || $('autoNextToggle').getAttribute('aria-checked') !== 'true') return;
    if (player.media === loopEngine && player.loopOn) return;
    const next = nextPlayable(player.index);
    if (next >= 0 && player.media.currentTime >= info.end - fadeSeconds(track) - 1) playIndex(next);
  });
  onMedia('loadedmetadata', () => { renderProgress(); renderPlayer(); });
  onMedia('ended', () => {
    const i = $('autoNextToggle').getAttribute('aria-checked') === 'true' ? nextPlayable(player.index) : -1;
    if (i >= 0) playIndex(i); else { renderPlayer(); renderProgress(); }
  });
  onMedia('error', () => { const track = currentTrack(); if (track && player.audio.getAttribute('src')) notify(`Não foi possível tocar "${track.name}". Confira se o arquivo abre em outro programa.`); renderPlayer(); });
  // Espectro: o analisador ouve uma cópia (captureStream), então a saída escolhida para o palco não muda.
  const spectrum = { context: null, analyser: null, source: null, streams: new Map(), trackId: '', data: null, levels: [], peaks: [], frame: 0, failed: false, active: null };
  const SPECTRUM_LOW = 30, SPECTRUM_HIGH = 16000;
  function connectSpectrum() {
    if (spectrum.failed) return;
    try {
      if (!spectrum.context) {
        spectrum.context = new AudioContext();
        spectrum.analyser = new AnalyserNode(spectrum.context, { fftSize: 4096, smoothingTimeConstant: 0.72, minDecibels: -90, maxDecibels: -18 });
        spectrum.data = new Uint8Array(spectrum.analyser.frequencyBinCount);
      }
      // Each deck is captured once; a new src replaces its captured track, so the source node follows the active deck's one.
      if (!spectrum.streams.has(player.audio)) spectrum.streams.set(player.audio, player.audio.captureStream());
      const track = spectrum.streams.get(player.audio).getAudioTracks()[0];
      if (track && track.id !== spectrum.trackId) {
        spectrum.source?.disconnect();
        spectrum.source = spectrum.context.createMediaStreamSource(new MediaStream([track]));
        spectrum.source.connect(spectrum.analyser);
        spectrum.trackId = track.id;
      }
      spectrum.context.resume().catch(() => {});
      spectrum.active = spectrum;
    } catch { spectrum.failed = true; $('spectrumCanvas').parentElement.hidden = true; }
  }
  function drawSpectrum() {
    spectrum.frame = 0;
    const canvas = $('spectrumCanvas');
    const box = canvas.getBoundingClientRect();
    if (!box.width || document.hidden) return; // Hidden tab or window: no drawing, no CPU.
    const dpr = window.devicePixelRatio || 1, width = box.width, height = box.height;
    if (canvas.width !== Math.round(width * dpr)) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
    const context = canvas.getContext('2d');
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    const count = Math.max(24, Math.min(96, Math.floor(width / 7)));
    const meter = spectrum.active;
    const playing = !player.media.paused && meter;
    if (playing) meter.analyser.getByteFrequencyData(meter.data);
    const binHz = meter ? meter.context.sampleRate / meter.analyser.fftSize : 1;
    const high = Math.min(SPECTRUM_HIGH, meter ? meter.context.sampleRate / 2 : SPECTRUM_HIGH);
    const gap = 2, barWidth = (width - gap * (count - 1)) / count;
    let active = false;
    for (let i = 0; i < count; i++) {
      // Logarithmic bands, like the ear and the response curve.
      const from = SPECTRUM_LOW * Math.pow(high / SPECTRUM_LOW, i / count), to = SPECTRUM_LOW * Math.pow(high / SPECTRUM_LOW, (i + 1) / count);
      let value = 0;
      if (playing) for (let bin = Math.floor(from / binHz); bin <= Math.min(meter.data.length - 1, Math.ceil(to / binHz)); bin++) value = Math.max(value, meter.data[bin]);
      const level = Math.max(value / 255, (spectrum.levels[i] || 0) * 0.86);
      spectrum.levels[i] = level;
      spectrum.peaks[i] = Math.max(level, (spectrum.peaks[i] || 0) - 0.012);
      if (level > 0.004 || spectrum.peaks[i] > 0.004) active = true;
      const x = i * (barWidth + gap), barHeight = Math.max(1, level * (height - 3));
      const gradient = context.createLinearGradient(0, height, 0, height - barHeight);
      gradient.addColorStop(0, '#764b27'); gradient.addColorStop(1, level > 0.85 ? '#fa754c' : '#f5a34e');
      context.fillStyle = gradient;
      context.fillRect(x, height - barHeight, barWidth, barHeight);
      if (spectrum.peaks[i] > 0.03) { context.fillStyle = '#ffbc75'; context.fillRect(x, height - 2 - spectrum.peaks[i] * (height - 3), barWidth, 1.5); }
    }
    if (playing || active) spectrum.frame = requestAnimationFrame(drawSpectrum);
  }
  const startSpectrum = () => { if (!spectrum.frame) spectrum.frame = requestAnimationFrame(drawSpectrum); };
  onMedia('playing', () => { if (player.media === loopEngine) spectrum.active = loopEngine.meter; else connectSpectrum(); startSpectrum(); });
  onMedia('pause', startSpectrum); // Lets the bars fall to zero, then stops.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !player.media.paused) startSpectrum(); });
  $('tabPlayer').addEventListener('click', () => requestAnimationFrame(startSpectrum));
  $('playButton').addEventListener('click', togglePlay);
  $('prevButton').addEventListener('click', previous);
  $('nextButton').addEventListener('click', next);
  $('seekBar').addEventListener('input', () => {
    player.scrubbing = true;
    if (Number.isFinite(player.media.duration)) { player.media.currentTime = $('seekBar').valueAsNumber / 1000 * player.media.duration; $('timeCurrent').textContent = clock(player.media.currentTime); }
  });
  $('seekBar').addEventListener('change', () => { player.scrubbing = false; });
  // The player volume multiplies the crossing curve of each engine.
  $('playerVolume').addEventListener('input', () => {
    player.level = $('playerVolume').valueAsNumber / 100;
    for (const engine of engines()) setGain(engine, mix.gains.get(engine) ?? 1);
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
  rememberedSelect($('smoothSeconds'), 'bassboost.troca.segundos', '3');
  // Read-only view of the decks, for diagnostics and the QA harness.
  window.laquilaMix = Object.freeze({
    snapshot: () => ({
      transition: mix.transition ? (mix.transition.ramping ? 'cruzando' : 'carregando') : '',
      decks: engines().map((engine, i) => ({ deck: ['A', 'B', 'loop'][i], active: engine === player.media, playing: !engine.paused, gain: Number((mix.gains.get(engine) ?? 1).toFixed(3)), time: Number((engine.currentTime || 0).toFixed(2)) }))
    })
  });
  $('trackList').addEventListener('click', async event => {
    const play = event.target.closest('[data-play]');
    if (play) { playIndex(Number(play.dataset.play)); return; }
    const cueButton = event.target.closest('[data-cue]');
    if (cueButton) { cueTrack(Number(cueButton.dataset.cue)); return; }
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

  // Duas saídas: o player toca no Palco (P2) e a pré-escuta toca só no Fone, com um segundo elemento de áudio.
  const cue = { audio: new Audio(), index: -1 };
  cue.audio.preload = 'metadata';
  const OUTPUT_KEYS = { stageOutput: 'bassboost.out.stage', cueOutput: 'bassboost.out.cue' };
  const outputTargets = { stageOutput: [...decks, loopEngine], cueOutput: [cue.audio] };
  const storedOutput = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
  async function applySink(selectId) {
    const select = $(selectId), targets = outputTargets[selectId].filter(target => target.setSinkId);
    try { for (const target of targets) await target.setSinkId(select.value); }
    catch (error) {
      notify(`Não foi possível usar a saída "${select.selectedOptions[0]?.textContent || ''}": ${error.message}`);
      select.value = ''; for (const target of targets) await target.setSinkId('').catch(() => {});
    }
    // O volume e os fades controlam a saída do palco pelo nome, não o padrão do Windows.
    if (selectId === 'stageOutput' && api) {
      try { update(await api.setOutputDevice(select.value ? select.selectedOptions[0].textContent : '')); }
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

  // Editor do loop da música atual: BPM (detectado, tap ou digitado), início e tamanho em tempos.
  const loopPoints = track => ({ start: track.loop.start, end: bpm.loopEnd(track.loop), enabled: player.loopOn });
  const seconds3 = value => value.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  function setLoopInfo(text) { loopInfoOverride = text; renderLoop(); }
  function loopDraft() {
    const value = input => (input.value === '' || !input.checkValidity() ? null : input.valueAsNumber);
    return { bpm: value($('loopBpm')), start: value($('loopStart')), beats: Number($('loopBeats').value) };
  }
  function renderLoop() {
    const track = currentTrack();
    const usable = Boolean(track) && !track.missing;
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
    } else if (!text && usable) text = 'Informe o BPM e o início para criar o loop.';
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
    renderPlayer(); renderProgress();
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
      setTracks(result.tracks);
      const saved = currentTrack();
      if (saved?.id === track.id && saved.loop) await useLoopEngine(saved);
    } catch (error) { notify(error.message); }
    renderLoop();
  }
  async function decodeTrack(track) {
    if (loopEngine.trackId === track.id && loopEngine.buffer) return loopEngine.buffer;
    const response = await fetch(trackURL(track));
    if (!response.ok) throw new Error('arquivo indisponível');
    return loopEngine.ensureContext().decodeAudioData(await response.arrayBuffer());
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
      setTracks((await api.setTrackLoop(track.id, null)).tracks);
      player.loopOn = false;
      if (loopEngine.trackId === track.id) loopEngine.setLoop({ start: 0, end: 0, enabled: false });
      player.loopTrackId = '';
    } catch (error) { notify(error.message); }
    renderLoop();
  });
  async function loadPlaylist() {
    try { const result = await api.listMusic(); setTracks(result.tracks); if (result.error) notify(result.error); }
    catch (error) { notify(error.message); }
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
    loadPlaylist();
    loadOutputs();
    try { if (localStorage.getItem(STAGE_EXCLUSIVE_KEY) === 'true') setStageExclusive(true); } catch {}
    window.addEventListener('beforeunload', unsubscribe, { once: true });
  }
})();
