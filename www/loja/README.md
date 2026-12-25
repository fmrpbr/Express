# Loja própria — página pública (`www/loja/`)

Dois modos, degradável:

- **Demonstração** (padrão): sem slug na URL, a página é o protótipo
  identificado (loja/produtos/pagamentos de exemplo — Pix, dinheiro e
  cartão na maquininha, retirada no local — visão do lojista simulada).
  Nada é inicializado nem chamado na rede.
- **Loja real**: com `?loja=<slug>` (ex.: `/loja/?loja=sabor-da-lu`), a
  página carrega a loja pela Function callable `shop`
  (`getStorefront`), monta catálogo/áreas/taxas do servidor, cria o pedido
  (`createOrder`, `requestId` idempotente gerado no cliente, preço e total
  recalculados no servidor; `quoteCart` cota cupom/taxa antes de fechar).
  Entrega ou retirada no local (se a loja ativou; retirada sem endereço e
  sem taxa) e pagamento Pix (copia-e-cola retornado, `reportPaid`) ou
  dinheiro/cartão na maquininha na entrega/retirada (taxa da forma, quem
  paga e troco aparecem antes de fechar; sem "já paguei"). Acompanha
  (`orderStatus`, código + telefone). Dashboard configura retirada
  (aba Entrega e retirada) e formas/taxas (aba Pagamentos) via
  `saveStore`, com botões Marcar retirado/Confirmar recebimento.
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
uma loja aprovada com forma de pagamento configurada para funcionar
com loja real.

Testes da lógica de modo: `node --test www/loja/loja-modo.test.cjs`.

## Upload de imagens (logo, capa, foto de produto)

No dashboard, botão **Enviar imagem**: a foto é comprimida no aparelho
(logo/produto até 800px, capa até 1600px, JPEG) e enviada à Function
`shop` (`uploadImage`), que confere lojista dono, tipo por magic bytes
(JPG/PNG/WebP) e limite de 512 KB, grava o arquivo **privado** no
Cloud Storage (bucket de mídia, pasta `shop-images/{storeUid}/`; se o
bucket não existir, a primeira gravação tenta criá-lo em
`southamerica-east1`) e salva URL+caminho no Realtime Database. Quem
serve a imagem ao cliente é a Function pública `shopImage`
(`.../shopImage/shop-images/{storeUid}/arquivo.jpg`), que só lê essa
pasta — objeto público/`makePublic` não é usado (bucket com acesso
público prevenido recusa). Erro do servidor (aprovação pendente,
formato/tamanho, armazenamento não habilitado) aparece na tela com a
mensagem real. Trocar/remover apaga o objeto anterior. Firestore
não guarda os arquivos: ele é banco de documentos; arquivo é Storage.
Na demonstração o upload é local e identificado, sem rede.

## Pedir pelo Muse (cliente conversando)

Na loja real, a caixa **Pedir pelo Muse** mostra o código da loja
(slug) e copia a instrução para o cliente colar uma vez no Muse dele.
No dashboard, a aba **Divulgação** tem o canal "Muse (conversa)" no
QR/links e o painel com a instrução copiável; pedidos vindos da
conversa aparecem identificados ("Veio de: Muse (conversa)"), com
alerta sonoro/comanda/agendamento iguais. Contrato e fluxo:
`docs/PEDIDO-PELO-MUSE.md` (ações `museStore`/`quoteCart` e
`createOrder channel:"muse"` com confirmação explícita).

## Chat da loja (assistente na página)

Na loja real aprovada, o botão flutuante com o assistente abre o chat
dentro da própria página: cardápio/busca, montagem, sacola, endereço,
entrega/retirada, pagamento e troco, cotação no servidor,
confirmação explícita,
acompanhamento e agendamento — canal `loja-chat`, origem "Chat da
loja" no dashboard/comanda/relatórios. Na demonstração não há chat.
Fluxo, contrato e limites: `docs/CHAT-DA-LOJA.md`. Testes:
`node --test www/loja/chat-loja.test.cjs` e
`node --test functions/tests/shop-chat.test.js`.

Fidelidade simples: dashboard (Mais → Fidelidade), caixa no
fechamento com resgate automático/código e Meu perfil na vitrine.
Não acumula com cupom nem com promoção (com promoção no pedido, o
benefício fica guardado, com o motivo no fechamento). Regras em
`docs/FIDELIDADE.md`.

## Avaliação pós-entrega/retirada

Pedido entregue ou retirado pode ser avaliado uma única vez
(loja 1–5 estrelas + comentário opcional; motoboy idem quando
houve entrega): na tela de acompanhamento, no chat da loja
(botão/intenção "avaliar"), no histórico do Meu perfil/aba
Pedidos da vitrine e pelo Muse (`submitReview`). Interface
compartilhada em `avaliacao.js`. Página da loja e vitrine mostram
média/quantidade só com avaliações reais (sem avaliação:
"sem avaliações ainda" na página, nada na vitrine) e comentários
recentes visíveis sem nome do cliente. Dashboard do lojista
(Relatórios) lista avaliações com média, distribuição e média
interna dos motoboys, com moderação que oculta comentário
mantendo a nota; admin modera pela aba Lojas e aprovações
(botão Avaliações de cada loja). Demonstração não inventa nota.
