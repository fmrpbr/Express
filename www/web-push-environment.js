((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ExpressWebPush = factory();
})(globalThis, () => {
  'use strict';
  function inspect(browser = window) {
    const nav = browser.navigator;
    const apple = /iPhone|iPad|iPod/i.test(nav.userAgent) || (/Mac/i.test(nav.platform) && nav.maxTouchPoints > 1);
    const installed = nav.standalone === true || browser.matchMedia('(display-mode: standalone)').matches;
    const version = /(?:iPhone|CPU(?: iPhone)?) OS (\d+)[_.](\d+)/i.exec(nav.userAgent);
    const supported = browser.isSecureContext && !!nav.serviceWorker && !!browser.PushManager && !!browser.Notification;
    if (apple && version && (+version[1] < 16 || +version[1] === 16 && +version[2] < 4))
      return { apple, installed, ready: false, message: 'As notificações web exigem iOS ou iPadOS 16.4 ou posterior.' };
    if (apple && !installed) return { apple, installed, ready: false, message: 'No Safari, toque em Compartilhar → Adicionar à Tela de Início. Abra o Express pelo ícone e ative as notificações.' };
    if (!supported) return { apple, installed, ready: false, message: 'Este navegador não oferece Web Push neste endereço. Abra o Express diretamente em um navegador compatível.' };
    return { apple, installed, ready: true };
  }
  function validKey(key) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{87}=?$/.test(key)) return false;
    try {
      const bytes = atob(key.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '') + '=');
      return bytes.length === 65 && bytes.charCodeAt(0) === 4;
    } catch { return false; }
  }
  return { inspect, validKey };
});
