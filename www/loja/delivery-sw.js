// Não guardar URLs de pedidos, dados pessoais ou respostas do Firebase.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(fetch(request).catch(() => new Response(
    `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Express Delivery</title>
    <main style="font:1rem system-ui;margin:12vh auto;padding:1rem;max-width:30rem">
    <h1>Express Delivery</h1><p>Não foi possível conectar à loja.</p>
    <p>Confira sua conexão e recarregue a página. Se já enviou um pedido, verifique o status antes de repetir.</p>
    <a href="">Tentar novamente</a></main></html>`,
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  )));
});
