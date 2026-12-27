// Não guardar URLs de pedidos, dados pessoais ou respostas do Firebase.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(fetch(request).catch(() => new Response(
    `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Express Delivery</title><meta name="theme-color" content="#e74802">
    <style>
      body{margin:0;background:#fbf8f6;color:#201a16;font:16px/1.5 Arial,sans-serif}
      header{background:linear-gradient(120deg,#c83600,#ff740a);padding:40px 6% 62px;color:white;font-size:24px;font-weight:bold}
      small{display:block;font-size:14px;font-weight:400}
      main{margin:-26px auto;width:min(88%,460px);box-sizing:border-box;padding:24px;border-radius:20px;background:white;box-shadow:0 4px 16px #42200812}
      h1{font-size:22px;margin-top:0}a{display:block;text-align:center;padding:12px;border-radius:25px;background:#cc3900;color:white;font-weight:bold;text-decoration:none}
    </style>
    <header>Express Delivery<small>3.0 Experience</small></header>
    <main>
    <h1>Não foi possível conectar à loja</h1>
    <p>Confira sua conexão e recarregue a página. Se já enviou um pedido, verifique o status antes de repetir.</p>
    <a href="">Tentar novamente</a></main></html>`,
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  )));
});

self.addEventListener("push", event => {
  let payload;
  try { payload = event.data.json(); } catch { return; }
  const testEvent = payload.type === "test" ? payload.eventId : null;
  const delivery = !!testEvent || payload.type === "announcement" && /^delivery_/.test(payload.noticeId || "");
  event.waitUntil(self.registration.showNotification(payload.title || "Express", {
    body: payload.body || "Abra o painel para conferir.",
    tag: payload.tag, data: { delivery, testEvent },
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = new URL(event.notification.data?.delivery ? "./" : "../", self.registration.scope);
  event.waitUntil(self.clients.matchAll({type:"window"}).then(windows => {
    const existing = windows.find(w => w.url === url.href);
    return existing ? existing.focus() : self.clients.openWindow(url.href);
  }));
});
