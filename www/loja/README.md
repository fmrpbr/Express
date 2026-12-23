# Loja própria — página pública (`www/loja/`)

Dois modos, degradável:

- **Demonstração** (padrão): sem slug na URL, a página é o protótipo
  identificado (loja/produtos/Pix de exemplo, visão do lojista simulada).
  Nada é inicializado nem chamado na rede.
- **Loja real**: com `?loja=<slug>` (ex.: `/loja/?loja=sabor-da-lu`), a
  página carrega a loja pela Function callable `shop`
  (`getStorefront`), monta catálogo/áreas/taxas do servidor, cria o pedido
  (`createOrder`, `requestId` idempotente gerado no cliente, preço e total
  recalculados no servidor), exibe o Pix copia-e-cola retornado (BR Code da
  loja; sem lib de QR no projeto, sem CDN externo), avisa o pagamento
  (`reportPaid`) e acompanha (`orderStatus`, código + telefone).
  O banner de demonstração some só neste modo; quem vende e recebe é a loja.

Degradação: slug inexistente/loja não aprovada, backend não implantado ou
erro de rede voltam para a demonstração identificada com aviso — nunca tela
quebrada nem pedido fingido. Preço/total na tela são prévia; vale o valor
retornado pelo servidor no `createOrder`.

`/loja/<slug>` também é reconhecido no código, mas hoje o hosting não
entrega esta página nesse caminho: exigiria um rewrite novo
(`/loja/**` → `/loja/index.html`), que este PR não cria para não tocar nos
rewrites existentes (`/webhook/ifood`, `/rastreio/rota`). Até lá, divulgue
o link com `?loja=<slug>`.

Config: mesmo padrão do painel — `../firebase-config.js`
(`window.EXPRESS_FIREBASE_CONFIG`, config web pública, sem segredo) e
`../vendor/firebase.bundle.js` (`window.ExpressFirebase`), `httpsCallable`
em `southamerica-east1`. Nenhuma chave Pix no código da página.

Depende do deploy do backend (PR #23, `docs/LOJA-PROPRIA-BACKEND.md`) e de
uma loja aprovada com Pix configurado para funcionar com loja real.

Testes da lógica de modo: `node --test www/loja/loja-modo.test.cjs`.
