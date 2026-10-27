'use strict';

// Núcleo da interface: atalhos de DOM, ponte com o processo principal, mensagens e alertas.
// Os outros módulos (health.js, app.js...) pegam o que precisam em window.Laquila.
(() => {
  const $ = id => document.getElementById(id);
  const api = window.bassboost;
  const elements = Object.fromEntries(['appShell', 'bassKnob', 'volumeKnob', 'bassValue', 'volumeValue', 'bassHint', 'volumeHint', 'boostBadge', 'statusIndicator', 'statusText', 'setupButton', 'responseCanvas', 'responsePlot', 'curveState', 'bypassButton', 'fadeInButton', 'fadeOutButton', 'fadeInDuration', 'fadeInLevel', 'fadeOutDuration', 'presenterButton', 'presenterDuration', 'presenterLevel', 'ramChip', 'ramValue', 'browserGuardToggle', 'protectionToggle', 'notification', 'setupOverlay', 'setupMissing', 'setupPermission', 'setupTitle', 'setupDescription', 'setupFootnote', 'setupError', 'retryButton', 'permissionButton', 'continueButton'].map(id => [id, $(id)]));
  let notificationTimer;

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
  // Select cuja escolha fica guardada no navegador; se o valor guardado não existe mais, vale o padrão.
  function rememberedSelect(select, key, fallback) {
    let saved = null;
    try { saved = localStorage.getItem(key); } catch {}
    select.value = [...select.options].some(option => option.value === saved) ? saved : fallback;
    select.addEventListener('change', () => { try { localStorage.setItem(key, select.value); } catch {} });
  }
  window.Laquila = { $, api, elements, notify, setAlert, rememberedSelect };
})();
