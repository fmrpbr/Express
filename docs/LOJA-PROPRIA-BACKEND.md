# Loja própria — backend (MVP)

Backend da loja própria da Express: catálogo do lojista, pedido do cliente
pelo link da loja, Pix direto na conta do lojista com confirmação manual e
chamada do motoboy pela mesma fila das corridas atuais. Desenho completo em
`desenho-loja-propria-express.md` (workspace do projeto); este documento é o
contrato técnico para a página pública e para a área "Minha loja" do painel.

**Estado:** código em PR rascunho, sem deploy. Nada aqui está no ar.

## Princípios

- Cliente nunca escreve direto no RTDB: tudo passa pela Function `shop`.
- Preço de item vem do catálogo no servidor; taxa de entrega vem das
  tarifas vigentes no servidor (mesma fonte da cotação da `chatBridge`).
  Qualquer preço vindo do navegador é ignorado.
- A Express não toca no dinheiro da venda: o BR Code Pix é gerado no
  servidor com a chave do lojista, valor exato (produtos + entrega) e
  txid `EXP<código do pedido>`, sem dado pessoal.
- Pedido só entra em preparo depois que o lojista confirma o Pix no banco
  dele. Comprovante do cliente não é prova.
- A corrida nasce pelo `orderCommand` (`saveOrder`) existente, com
  `manualOrigin: "loja-propria"`: mesma oferta, aceite travando,
  privacidade pré-aceite (endereço/telefone só após o aceite) e rastreio.

## Modelo RTDB

| Nó | Conteúdo | Leitura de cliente |
|---|---|---|
| `storefronts/{storeUid}` | slug, nome, descrição, logo, WhatsApp, horários (dia 0–6, `HH:MM`), pausa, tempo de preparo, pedido mínimo (centavos), áreas (zonas de tarifa), cidade, `approvalStatus` | só o dono aprovado/admin |
| `storefrontPix/{storeUid}` | chave Pix, nome do recebedor, cidade, auditoria de alteração | nenhuma (nem o dono; só mascarado via Function) |
| `shopSlugs/{slug}` | índice slug → storeUid | nenhuma |
| `catalogs/{storeUid}/categories/{id}` | nome, ordem, ativa | só o dono aprovado/admin |
| `catalogs/{storeUid}/products/{id}` | categoria, nome, descrição, `priceCents`, foto (https), disponibilidade, ordem | só o dono aprovado/admin |
| `shopOrders/{id}` | itens com preço congelado, cliente, bairro/zona, taxa, total (centavos), estados, `requestId`, snapshot do Pix gerado, `deliveryOrderId` | só o dono aprovado/admin |
| `shopOrderCodes/{code}` | índice código público → pedido | nenhuma |
| `shopPhoneOrders/…`, `shopIpOrders/…` | índices de limite antifraude (hash) | nenhuma |

Regras (`database.rules.json`): negação por padrão mantida, escrita só
servidor em todos os nós novos. A leitura pública é só via Function.

Sem áreas configuradas, a loja atende só `Sede e Bairros (Padrão)`.
Sem horários configurados, a loja é considerada aberta (pausa manual
controla); dia sem horário = fechada naquele dia. Horário com fechamento
menor/igual à abertura é tratado como virada de madrugada.

## Function `shop` (callable, ações)

Públicas (sem login):

- `getStorefront {slug}` — loja aprovada + catálogo disponível + taxa por
  área, `openNow`, `paused`, `acceptingOrders`, `pixConfigured`.
  Nunca devolve chave Pix nem dado pessoal. Slug inexistente:
  `not-found`. Loja criada aguardando aprovação: `failed-precondition`
  com `details.storeStatus: "pending"` ("Esta loja foi criada e está
  aguardando aprovação da Express. Ainda não recebe pedidos."); loja
  bloqueada: idem com `storeStatus: "blocked"`. Sem vazar catálogo/Pix/
  dados da loja não aprovada. O mesmo vale para `deliveryZones {slug}` e
  `createOrder` com slug pendente/bloqueado. A página mostra tela
  própria para pendente/bloqueada/inexistente; só erro de rede/serviço
  degrada para a demonstração identificada.
- `createOrder {slug, requestId, items:[{productId, qty, note}], customer:
  {name, phone, street, number, complement, reference}, neighborhood,
  selectedZone?, notes}` — valida loja aprovada/aberta/sem pausa, Pix
  configurado, itens disponíveis, pedido mínimo, bairro/zona atendidos;
  recalcula itens + taxa no servidor; idempotente por `requestId`
  (retry devolve o mesmo pedido; mesmo `requestId` com outros dados:
  `already-exists`). Devolve resumo + `pix {brCode, receiverName, txid,
  amountCents}` + código público do pedido. Limites: 5 pedidos/hora por
  telefone e loja, 20/hora por IP.
- `orderStatus {code, phone, channel?, since?, ackEventIds?}` — estado,
  itens, totais, bairro, estado da corrida quando despachado e bloco
  `updates` de avisos. Sem endereço completo, telefone ou chave Pix.
- `orderUpdates {code, phone, channel?, since?, ackEventIds?}` — eventos
  de status novos desde o marco `since` (cursor opaco `nextSince`):
  recebido, pagamento informado, Pix confirmado, preparo, pronto,
  motoboy chamado/aceitou/coletou/chegou (chegada só registrada ao
  destino), entregue, recusado/expirado/cancelado; mensagem pronta em
  português, link de rastreio com corrida ativa, motoboy só primeiro
  nome após o aceite, `terminal`/`polling` para parar de verificar e
  `pushAutomatic:false` (verificação periódica, sem push). A consulta e
  os avisos vistos (`ackEventIds`) ficam em `customerNotice` do pedido;
  o dashboard (`listOrders`) mostra última consulta/canal e último aviso
  visto, sem histórico nem link na listagem e sem enviar nada sozinho.
- `reportPaid {code, phone}` — botão "Já paguei": vai para
  `awaiting_confirmation` e estende a expiração em 15 min.

Do lojista (login + loja aprovada, só a própria loja):

- `myStore` — loja + Pix mascarado + catálogo completo (com indisponíveis).
- `saveStore {name, slug?, description, logoUrl, whatsapp, hours,
  prepMinutes, minOrderCents, areas}` — cria/atualiza; slug reivindicado
  por transação (reservados recusados); loja nova nasce `pending` e o
  lojista não se aprova.
- `listStoreApprovals {approvalStatuses?}` — só administrador (claim
  `admin`); fila de revisão (pendentes + bloqueadas por padrão) com
  nome/slug/cidade/data e prontidão (contagem de produtos, Pix/horários
  configurados como sim/não), sem chave Pix/telefone/endereço. É a aba
  **Aprovações** do dashboard da loja, visível só para admin logado
  (conta admin sem loja própria vê só essa aba).
- `approveStore {storeUid, approvalStatus}` — só administrador;
  aprovar/bloquear/voltar para pendente pela aba Aprovações.
- `savePix {key, receiverName, city}` — valida gerando um BR Code de
  teste; grava com auditoria (`updatedAt`/`updatedBy`).
- `setPaused {paused}` — pausa/retoma pedidos.
- `saveCategory` / `deleteCategory` (recusa com produtos dentro),
  `saveProduct` / `deleteProduct` — catálogo mínimo e seguro
  (preço em centavos, foto só https, limites de 50 categorias/500 produtos).
- `listOrders {status?, limit?}` — pedidos da própria loja, mais recentes
  primeiro, com dados do cliente e estado da corrida.
- `confirmPix {orderId}` — confirmação manual do Pix (quem/quando ficam
  registrados). Idempotente.
- `rejectOrder {orderId, reason}` — recusa antes do despacho.
- `markPreparing {orderId}` — exige Pix confirmado.
- `markReady {orderId, callCourier?, acceptFeeChange?}` — marca pronto e
  chama o motoboy por padrão (`callCourier: false` adia a chamada).
- `callCourier {orderId, acceptFeeChange?}` — chama o motoboy de pedido
  confirmado/em preparo/pronto. `requestId` determinístico
  (`shop-<pedido>`): chamar duas vezes não cria duas corridas. A corrida
  nasce com `expectedFee` igual ao **valor cheio do motoboy**
  (`courierFeeCents`), nunca ao valor descontado do cliente; se a
  tarifa mudou desde o pedido, a chamada falha e o lojista pode
  repetir com `acceptFeeChange: true` para despachar pela tarifa nova.

## Preço/desconto de entrega e cupons (custo da loja)

O lojista configura em `storefronts.deliveryDiscount`
(`{type, value, minOrderCents}`): `none` (valor cheio), `free`
(entrega grátis), `percent`/`fixed` (desconto) ou `price` (preço final
cobrado do cliente, menor/igual/maior que a tarifa), com pedido
mínimo opcional em produtos. Cupons têm `scope: "products"` (padrão)
ou `"delivery"`. Tudo é custo da loja:

- `deliveryFeeCents` = o que o cliente paga de entrega no Pix;
- `courierBaseFeeCents` = tarifa da tabela (piso/base do motoboy,
  nunca menos) e `courierFeeCents` = total que o motoboy vê e recebe
  (oferta, aceite, painel e pagamento direto), incluindo
  `courierExtraCents`: repasse opcional (`passExtraPercent` 0–100) do
  excedente cobrado do cliente acima da tabela;
- `deliveryDiscountCents`/`deliveryAdjustmentCents` e
  `couponDeliveryDiscountCents` = diferença bancada pela loja
  (ajuste negativo = loja cobrou acima da tarifa e fica com a
  diferença, mostrada separada no dashboard/comanda/relatórios).

Estados: `awaiting_payment → awaiting_confirmation → confirmed →
preparing → ready → dispatched`; saídas `rejected` e `expired`.
Pedido sem confirmação do Pix expira em 30 min (verificação preguiçosa na
leitura + `expireShopOrders` agendada a cada 5 min), sem chamar motoboy.

## BR Code Pix (`functions/pix-brcode.js`)

Gerador puro do Pix copia-e-cola estático (EMV/BR Code, CRC16-CCITT
0xFFFF/0x1021), com valor exato em centavos e txid alfanumérico de até
25 caracteres. Reproduz exatamente o exemplo oficial do Manual de Padrões
para Iniciação do Pix do BCB (teste em `functions/tests/pix-brcode.test.js`,
só com chaves fictícias de exemplo). Nome do recebedor sem acentos e até
25 caracteres; cidade em maiúsculas até 15. O QR Code é só a imagem desse
texto, gerada na página.

## O que falta para o piloto

1. Página pública da loja (`/loja/<slug>`) consumindo `getStorefront`,
   `createOrder`, `orderStatus`, `reportPaid` — trabalho paralelo em
   `www/loja/`, preservando os rewrites `/webhook/ifood` e `/rastreio/rota`
   em qualquer publicação.
2. Área "Minha loja" no painel/app: montar loja/catálogo/Pix (com teste
   de R$ 0,01), pausa, lista de pedidos com confirmar Pix/recusar/pronto.
3. Aviso de pedido novo ao lojista (push/painel) respeitando o modo
   silêncio existente — hoje o pedido aparece em `listOrders`, sem push.
4. Upload de foto de produto/logo (bucket de mídia ou Storage com regras
   restritas); hoje só URL https já hospedada.
5. Deploy das Functions + regras (com os parâmetros locais `.env` do
   projeto) e ativação da loja piloto aprovada pelo administrador.
6. Termos/privacidade da loja própria revisados antes do primeiro pedido
   com dinheiro real (quem vende é o lojista; LGPD do cliente final).
7. Fora do MVP: confirmação automática de Pix via PSP/webhook, variações
   de produto, cupons, marketplace/vitrine, cobrança da Express sobre a
   venda e importação de cardápio (desenho à parte).

## Opções de montagem (modificadores) — 2026-12-23

Produto pode ter `optionGroups`: grupos como Tamanho (min 1, max 1,
obrigatório), Cobertura/Frutas/Complementos (min 0, max N), cada opção
com `priceCents` adicional (zero = grátis) e disponibilidade. O lojista
grava pelo `saveProduct` (validado no servidor: limites, ids únicos,
opções disponíveis suficientes para o mínimo). No `createOrder`, cada
item envia `options: [{groupId, optionId}]`; o servidor valida grupo
obrigatório, limite máximo, opção existente/disponível e recalcula o
preço (base + adicionais) — preço do navegador nunca é aceito. O pedido
grava as escolhas congeladas e a chamada do motoboy resume a montagem
nas observações da corrida. O mesmo produto pode entrar em linhas
diferentes com montagens diferentes.

## Pedido do cliente pelo Muse — 2026-12-23

Cliente com o Muse instalado pede conversando: vínculo pelo código da
loja (slug) ou link com `origem=muse`, colado uma vez na conversa.
Contrato e fluxo completos em `docs/PEDIDO-PELO-MUSE.md`. Resumo:

- `museStore {code|slug|link}` = `getStorefront` + bloco `muse`
  (código, link, instrução pronta). Sem token: ações públicas como no
  link; status por código+telefone.
- `quoteCart` cota a sacola (opções de montagem, cupom, taxa da zona
  vigente) sem criar pedido; precificação compartilhada com
  `createOrder` (`priceCart`), avisos estruturados para loja
  fechada/pausada/sem Pix/abaixo do mínimo/sem bairro.
- `createOrder {channel:"muse", confirmed:true}`: sem confirmação
  explícita o servidor recusa (`details.needsConfirmation`) e nada é
  criado; origem forçada `muse`, campo `channel` gravado no pedido.
- Respostas públicas trazem `summaryMessage`, `pixMessage` e
  `statusMessage` prontas para a conversa, sem rua/número/telefone.
- Dashboard identifica "Veio de: Muse (conversa)", comanda com
  origem, Divulgação com canal Muse (QR/link/instrução) e Relatórios
  por origem sem conversão para o Muse. Alerta sonoro, agendamento e
  chamada do motoboy são os mesmos do link.
- Limites: sem diretório Muse Network (cliente chega pelo
  código/link da loja) e sem push no Muse do cliente (avisos por
  verificação com `orderUpdates`/`since` na conversa; no chat da loja
  aberto, verificação automática a cada 20 s).

## Retirada no local e pagamento na entrega — 2026-12-25

- Loja configura em `storefronts.pickup` (`enabled`, `instructions`,
  `minutes`) e `storefronts.paymentConfig`: `pix`, `cash`, `debit`,
  `credit`, cada um com `enabled`, taxa da maquininha
  (`feePercentBps`, 300 = 3,00%, e/ou `feeFixedCents`) e `feePayer`
  (`customer` = acréscimo exibido antes de fechar; `store` = loja
  absorve). Pelo menos uma forma ativa. Padrão: só Pix.
- `quoteCart`/`createOrder` aceitam `fulfillment`
  (`delivery`|`pickup`), `paymentMethod` e `changeForCents` (só
  dinheiro, >= total). Servidor recalcula tudo em `priceCart`: taxa de
  pagamento sobre produtos − cupom + entrega cobrada do cliente.
  Taxa de pagamento nunca reduz o motoboy nem o piso da tabela.
- Retirada: sem taxa, sem endereço/bairro, sem motoboy; cupom de
  entrega não vale. `markReady` não chama motoboy; `markPickedUp`
  conclui (`completed`) e confirma recebimento.
- Dinheiro/cartão na entrega/retirada: pedido nasce `confirmed` com
  `payment.status: pending_on_delivery`, sem aguardar Pix e sem
  expirar. Coleta explícita em `payment.collectBy` (`courier` na
  entrega — motoboy recebe do cliente, com troco, e repassa à loja;
  a corrida é separada e pelo valor cheio — ou `store` na retirada).
  `confirmOnDeliveryPayment` registra o recebimento pelo lojista.
- Relatórios (`dashboard`): `paymentMethods` por forma (pedidos,
  receita, taxas cobradas do cliente, custo absorvido pela loja) e
  `pickupOrders`/`deliveryOrders`. Testes:
  `functions/tests/shop-pickup-payment.test.js`.

## Fidelidade simples

Ver `docs/FIDELIDADE.md`: configuração em `storefronts/{uid}.loyalty`
(via `saveStore`), progresso/benefícios em `shopLoyalty/…` e índice
`shopLoyaltyCodes/…` (escrita só servidor, leitura de cliente negada).
`getStorefront`/`marketplace`/`myStore` expõem `loyalty` público;
`myStore` também `loyaltyUsage`. `quoteCart`/`createOrder` aceitam
`loyaltyCode`, `customerToken` (resgate automático) e `useLoyalty`;
o pedido grava `loyalty` + `loyaltyDiscountCents` separados do cupom,
sem reduzir `courierFeeCents` (piso do motoboy). Fidelidade não
acumula com cupom nem com promoção (integração 2026-12-25): com
promoção aplicada, o benefício fica guardado e o motivo vai em
`loyaltyNotAppliedReason`; cupom incide depois da promoção. A faxina agendada
`expireShopOrders` também sincroniza contagens (`syncLoyaltyDue`).

## Combos e promoções programadas — 2026-12-25

- Nó `shopPromotions/{storeUid}/{id}` (regras: sem leitura/escrita de
  cliente), ações do lojista `savePromotion`/`deletePromotion`
  (dashboard Mais → Promoções; pausar/ativar pode mandar só
  `{id, active}`). Lógica pura em `functions/shop-promotions.js`.
- Tipos: `combo` (itens do catálogo com quantidades e `priceCents`
  fechado, menor que a soma dos itens), `buy_x_pay_y` (`buyQty`/
  `payQty` em produto ou categoria; unidade grátis é a mais barata)
  e `discount` (`valueType` percent|fixed por unidade, em produto,
  categoria ou loja toda). Programação comum: `active`, `weekdays`
  (0=domingo..6=sábado, vazio = todos), `startTime`/`endTime`
  `HH:MM` America/Sao_Paulo (vazio = dia todo; fim <= início vira a
  madrugada e o dia que conta é o do início), `startsAt`/`endsAt`
  (validade) e `maxUses`/`usedCount` (limite de pedidos, reivindicado
  por transação na criação; esgotou = pedido recusado sem cobrança e
  usos devolvidos).
- Cliente só vê promoção vigente: `getStorefront` devolve
  `promotions`/`combos` vigentes e anota produtos com
  `originalPriceCents`/`promoPriceCents`/`promoDiscountCents`/
  `promotion` (leve X pague Y vai como selo, sem mudar o unitário);
  `marketplace` devolve `hasPromotion`/`promotionLabel`/`promotions`
  para a vitrine. Chat da loja e pedido pelo Muse usam o mesmo
  catálogo/cotação.
- Sacola: linha é `{productId}` ou `{comboId}` (sem preço do cliente;
  combo fora da janela/esgotado/indisponível é recusado).
  `priceCart` recalcula: `itemsTotalCents` é o valor cheio,
  `promotionDiscountCents`/`promotionsApplied` registram o desconto
  separado (custo da loja) no pedido, comanda, dashboard e relatórios
  (`dashboard` soma `promotionDiscountCents`/`promotionOrders`).
  Promoções não acumulam na mesma linha (vale a maior; combo não
  recebe outra por cima) e o cupom de produtos incide sobre o valor
  depois da promoção. Pedido agendado usa a promoção vigente no
  horário agendado. A taxa do motoboy nunca muda: tabela cheia +
  excedente repassado, como sempre.
- Testes: `functions/tests/shop-promotions.test.js` (combo, leve X
  pague Y, janela dia/hora dentro/fora, validade expirada, limite de
  usos, motoboy cheio) e página em `www/loja/loja-modo.test.cjs` /
  `chat-loja.test.cjs`.

## Avaliação pós-entrega/retirada — 2026-12-25

- Módulo `functions/shop-reviews.js`. Nós (escrita só servidor,
  regras `.read/.write: false`): `shopReviews/{storeUid}/{orderId}`
  (avaliação única; sem nome/telefone/endereço do cliente),
  `shopRatingSummaries/{storeUid}` (média pública da loja:
  `count`, `total`, `average`, `distribution`) e
  `shopCourierRatingSummaries/{courierUid}` (média interna do
  motoboy, separada da nota lojista→motoboy de `ratingSummaries`).
- `submitReview` (código+telefone; telefone sozinho não libera):
  só pedido entregue (corrida `done`) ou retirado (`completed`);
  `storeStars` 1–5 + `storeComment` opcional (até 500); com
  motoboy, `courierStars`/`courierComment` obrigatórios junto;
  retirada recusa nota de motoboy. Segunda tentativa é recusada
  (`already-exists`) sem alterar nada — não há edição.
- `orderStatus`/`orderUpdates` trazem `review`
  (`eligible`, `canReview`, `hasCourier`, `courierFirstName`,
  `submitted`, notas próprias, `prompt`) para tela de
  acompanhamento, chat da loja, Meu perfil e contrato Muse
  (instrução em `museInfo.note`). `getStorefront` traz `rating` +
  `recentReviews` (comentários visíveis, mascarados, sem nome) e
  `marketplace` traz `rating` por loja — só avaliações reais;
  sem avaliação, `count: 0`/`average: null`. Nota de motoboy nunca
  vai para vitrine/página pública.
- `listReviews` (lojista: própria loja; admin: `storeUid`):
  média, distribuição, lista com comentários e média interna dos
  motoboys. `moderateReview` (`target: store|courier`, `hidden`,
  `reason`): oculta/reexibe só o comentário, mantendo a nota na
  média, com registro em `moderation` (quem, papel, quando,
  motivo). Telefone/e-mail no comentário são mascarados em toda
  leitura. `dashboard` traz `reviewsSummary`; `myStore` e
  `listStoreApprovals` trazem `rating`.
- Testes: `functions/tests/shop-reviews.test.js` e
  `www/loja/avaliacao.test.cjs`.
