// Instalacao direta vinda de /download/?instalar=1 (Fabio, 2027-01-01).
// Mostra um aviso com "Instalar agora": usa o prompt nativo quando o
// navegador oferece; sem prompt (ex.: iPhone), mostra o passo a passo.
(() => {
  'use strict';
  if (new URLSearchParams(location.search).get('instalar') !== '1') return;
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return;
  const app = document.currentScript?.dataset.app || 'Express';
  const ios = /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let promptEvent = null;

  const bar = document.createElement('div');
  bar.setAttribute('role', 'dialog');
  bar.setAttribute('aria-label', `Instalar ${app}`);
  bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;' +
    'max-width:460px;margin:auto;background:#1c1206;color:#fff;border-radius:18px;padding:16px;' +
    'box-shadow:0 18px 44px rgba(0,0,0,.45);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif';
  bar.innerHTML =
    `<strong style="display:block;font-size:17px;margin-bottom:4px">Instalar o ${app}</strong>` +
    '<span data-msg>Toque em Instalar agora para colocar o app na sua tela inicial.</span>' +
    '<div style="display:flex;gap:10px;margin-top:12px">' +
    '<button type="button" data-install style="flex:1;border:0;border-radius:999px;padding:13px 18px;' +
    'background:linear-gradient(92deg,#f06400,#ff8a1e);color:#fff;font-weight:800;font-size:15px;cursor:pointer">Instalar agora</button>' +
    '<button type="button" data-close style="border:1px solid #ffffff55;border-radius:999px;padding:13px 16px;' +
    'background:transparent;color:#fff;font-weight:700;cursor:pointer">Agora não</button></div>';
  const msg = bar.querySelector('[data-msg]');
  const installBtn = bar.querySelector('[data-install]');

  function manualSteps() {
    msg.textContent = ios
      ? 'No Safari, toque em Compartilhar e escolha “Adicionar à Tela de Início”. Depois abra pelo novo ícone.'
      : 'Abra o menu ⋮ do navegador e escolha “Instalar app” ou “Adicionar à tela inicial”. Depois abra pelo novo ícone.';
    installBtn.textContent = 'Entendi';
  }
  if (ios) manualSteps();

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    promptEvent = event;
    msg.textContent = 'Toque em Instalar agora para colocar o app na sua tela inicial.';
    installBtn.textContent = 'Instalar agora';
  });
  window.addEventListener('appinstalled', () => bar.remove());

  installBtn.addEventListener('click', async () => {
    if (!promptEvent) { bar.remove(); return; }
    const event = promptEvent;
    promptEvent = null;
    try {
      await event.prompt();
      const choice = await event.userChoice;
      if (choice?.outcome === 'accepted') bar.remove();
      else manualSteps();
    } catch { manualSteps(); }
  });
  bar.querySelector('[data-close]').addEventListener('click', () => bar.remove());

  const show = () => document.body.appendChild(bar);
  if (document.body) show();
  else document.addEventListener('DOMContentLoaded', show);
})();
