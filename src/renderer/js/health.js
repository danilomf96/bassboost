'use strict';

// Aba Saúde do PC, chip de RAM no cabeçalho e Palco exclusivo. update() e getStatus() são ligados pelo app.js
// e só usados depois do carregamento (cliques e temporizador).
(() => {
  const L = window.Laquila;
  const { $, api, elements, notify } = L;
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
    const status = L.getStatus();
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
    try { L.update(await api.setBrowserGuard(elements.browserGuardToggle.getAttribute('aria-checked') !== 'true')); refreshHealth(true); }
    catch (error) { notify(error.message); }
  });
  // Palco exclusivo is remembered, so an event PC opens with the stage already protected (the header chip shows it).
  const STAGE_EXCLUSIVE_KEY = 'bassboost.palco.exclusivo';
  async function setStageExclusive(value) {
    try {
      L.update(await api.setStageExclusive(value));
      try { localStorage.setItem(STAGE_EXCLUSIVE_KEY, String(value)); } catch {}
      refreshHealth(healthOpen());
    } catch (error) { notify(error.message); }
  }
  $('stageExclusiveToggle').addEventListener('click', () => setStageExclusive($('stageExclusiveToggle').getAttribute('aria-checked') !== 'true'));
  $('stageChip').addEventListener('click', () => { $('tabHealth').click(); $('tabHealth').focus(); });
  setInterval(() => { if (api && !document.hidden) refreshHealth(healthOpen()); }, 3000);

  L.healthPanel = { refresh: refreshHealth, setStageExclusive, STAGE_EXCLUSIVE_KEY };
})();
