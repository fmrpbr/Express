const CACHE_NAME = 'express-beta-8c34104deddb';
const APP_SHELL = ['./index.html', './brand.css', './login.css', './login-motoboy.webp', './login-logo-cinza.png', './order-request.css', './store-dashboard.css', './courier-workspace.css', './admin-workspace.css', './express-install.css', './express-install.js', './phone-customers.js', './order-by-phone.js', './notice-policy.js', './notification-policy.js', './web-notification-sound.js', './express_bell.mp3', './platform-order-alerts.js', './order-request.js', './payments.js', './tariffs.js', './admin-dashboard.js', './support.css', './support.js', './express-routes.css', './express-routes-ui.js', './web-push-environment.js', './manifest.webmanifest', './icons/motoboy-192.png', './icons/icon-512.png', './vendor/firebase.bundle.js', './vendor/native-push.bundle.js',
  './legal.css', './legal-registration.js', './registration-review.js', './legal-release.json', './termos/index.html', './privacidade/index.html', './simulacao.html', './vendor/simulation.bundle.js'];
importScripts(APP_SHELL.find(path => path.endsWith('/web-notification-sound.js')));
const webNotificationSound = self.ExpressWebNotificationSound;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('express-') && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if(request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Configuração e APIs nunca recebem HTML de fallback nem entram no cache.
  const shellPath = APP_SHELL.find(path => new URL(path, self.location.href).pathname === url.pathname);
  if(!shellPath && request.mode !== 'navigate') return;
  event.respondWith(fetch(request).then(response => {
    if(response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, copy))); }
    return response;
  }).catch(async () => (await caches.match(request)) ||
    (shellPath && await caches.match(shellPath)) ||
    (request.mode === 'navigate' ? caches.match('./index.html') : Response.error())));
});
async function playSoundInOpenWindow(mode) {
  const windows = await self.clients.matchAll({ type: 'window' });
  const active = windows.find(client => client.focused && client.visibilityState === 'visible' &&
    client.url.startsWith(self.registration.scope));
  if (!active) return false;
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = played => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(played);
    };
    const timer = setTimeout(() => finish(false), 350);
    channel.port1.onmessage = event => finish(event.data === true);
    try {
      active.postMessage({ type: 'express-web-sound', mode }, [channel.port2]);
    } catch (_) {
      finish(false);
    }
  });
}

self.addEventListener('push', event => {
  let payload = {}; try { payload = event.data?.json() || {}; } catch (_) {}
  event.waitUntil((async () => {
    const mode = await webNotificationSound.reserve(payload.category || payload.type, { test: payload.type === 'test' });
    const playedInWindow = mode !== 'muted' && mode !== 'system' &&
      await playSoundInOpenWindow(mode).catch(() => false);
    await self.registration.showNotification(payload.title || 'Express Entregas', {
      body: payload.body || 'Há uma nova solicitação disponível.', icon: './icons/motoboy-192.png', badge: './icons/motoboy-192.png',
      tag: payload.tag || 'express-push', ...(mode === 'muted' || playedInWindow ? { silent: true } : {}),
      renotify: false, data: { orderId: payload.orderId, type: payload.type, noticeId: payload.noticeId,
        alertId: payload.alertId }
    });
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL('./index.html', self.location.href);
  const orderId = event.notification.data?.orderId;
  if(event.notification.data?.type==='admin-rain')target.hash='rain';
  else if(event.notification.data?.type==='alert')target.hash='alerts';
  else if(event.notification.data?.type==='announcement')target.hash='notices';
  else if(event.notification.data?.type==='platform-order')target.hash='platform-orders';
  else if(event.notification.data?.type==='express-route')target.hash=event.notification.data.offer==='1'?'express-routes-offers':
    /^[A-Za-z0-9_-]{1,128}$/.test(orderId||'')?'express-service='+orderId:'express-routes';
  else if(event.notification.data?.type==='test')target.hash='push-test';
  else if(/^[A-Za-z0-9_-]{1,128}$/.test(orderId || ''))target.hash='order='+orderId;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clients => {
    const existing = clients.find(client => client.url.startsWith(self.registration.scope));
    if(existing) { await existing.navigate(target.href); return existing.focus(); }
    return self.clients.openWindow(target.href);
  }));
});
