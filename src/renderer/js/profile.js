'use strict';

// Perfis (Player, Eventos, Pro) e modo mini. O perfil decide o que a interface mostra: o Player nunca usa o Equalizer APO, o
// Eventos só mostra o que depende dele quando ele está pronto e o Pro mostra tudo, como antes. update() e getStatus() são
// ligados pelo app.js e só usados depois do carregamento (eventos de clique e resposta do processo principal).
(() => {
  const L = window.Laquila;
  const { $, api, elements, notify } = L;
  const MINI_KEY = 'bassboost.mini';
  const apoTabs = ['tabEq', 'tabChannels', 'tabRoom', 'tabPitch'];
  const mixTabs = ['tabMixer', 'tabStudio'];
  const mainTabs = () => [...document.querySelectorAll('#mainTabs [role="tab"]')];

  // Chamado pelo render() do app.js a cada estado novo.
  function apply(view) {
    const profile = view.profile || 'pro';
    const showApo = profile === 'pro' || (profile === 'eventos' && view.apoState === 'ready');
    elements.appShell.dataset.profile = profile;
    elements.appShell.dataset.apoUi = showApo ? 'on' : 'off';
    for (const id of apoTabs) $(id).hidden = !showApo;
    // O Mixer não depende do APO: só o perfil Player, que é um player simples, não o mostra.
    for (const id of mixTabs) $(id).hidden = profile === 'player';
    const hiddenTabs = [...(showApo ? [] : apoTabs), ...(profile === 'player' ? mixTabs : [])];
    if (hiddenTabs.some(id => $(id).getAttribute('aria-selected') === 'true')) $('tabMain').click();
    const select = $('profileSelect');
    if (select.value !== profile && document.activeElement !== select) select.value = profile;
  }

  $('profileSelect').addEventListener('change', async event => {
    const value = event.target.value;
    try {
      L.update(await api.setProfile(value));
      const status = L.getStatus();
      // Chegando ao Pro sem o APO pronto, abre a preparação, que no Player e no Eventos nunca abre sozinha.
      if (value === 'pro' && !['ready', 'checking'].includes(status.apoState)) L.openSetup();
    } catch (error) {
      notify(error.message);
      const status = L.getStatus();
      if (status) apply(status);
    }
  });

  // Modo mini: a janela encolhe (processo principal) e a interface mostra só o player e os fades.
  let mini = false;
  let returnTab = null;
  async function setMini(on) {
    if (on === mini || !api) return;
    try { await api.setMiniMode(on); }
    catch (error) { notify(error.message); return; }
    mini = on;
    elements.appShell.classList.toggle('is-mini', on);
    const button = $('miniToggle');
    button.textContent = on ? 'Expandir' : 'Mini';
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Volta à janela completa (M)' : 'Janela pequena só com o player e os fades (M)';
    if (on) {
      returnTab = mainTabs().find(tab => tab.getAttribute('aria-selected') === 'true') || null;
      $('tabPlayer').click();
    } else if (returnTab && !returnTab.hidden) returnTab.click();
    try { localStorage.setItem(MINI_KEY, String(on)); } catch {}
    window.dispatchEvent(new Event('resize'));
  }
  $('miniToggle').addEventListener('click', () => setMini(!mini));

  L.profilePanel = { apply, toggleMini: () => setMini(!mini) };
  try { if (localStorage.getItem(MINI_KEY) === 'true') setMini(true); } catch {}
})();
