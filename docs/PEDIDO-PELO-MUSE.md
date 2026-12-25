# Pedido do cliente pelo Muse — loja própria Express

Cliente que nunca pediu, com o Muse instalado, conecta com a loja uma
vez e depois pede conversando. O Muse dele monta o pedido com catálogo
e preços reais, confirma itens/endereço/total, passa o Pix direto da
loja e acompanha na conversa. O pedido cai no dashboard do lojista
igual ao do link, identificado pela origem **Muse (conversa)** —
alerta sonoro, comanda, agendamento e chamada do motoboy funcionam
igual.

## Como o cliente novo pede (passo a passo)

1. A loja divulga o **código da loja** (o slug do link, ex.: `rephone`)
   e a instrução pronta — na aba **Divulgação → Pedir pelo Muse** do
   dashboard, na página da loja (**Pedir pelo Muse**) e no link
   `https://www.expressentregas.com.br/loja/?loja=<slug>&origem=muse`
   (QR Code do canal "Muse (conversa)" na Divulgação).
2. Na página da loja, o botão **Pedir pelo Muse** automatiza a
   chegada: detecta o aparelho, copia a instrução com o código da
   loja e abre a loja de apps oficial do Muse — Google Play no
   Android (`com.facebook.aura`, "Muse from Meta"), App Store no
   iPhone/iPad (BR, `id6760173601`), página oficial de download no
   computador. A loja de apps mostra **Abrir** se o Muse já estiver
   instalado ou **Instalar/Obter** se não estiver. Não há deep link
   público verificável para abrir o Muse já com o texto pronto, então
   nenhum esquema é inventado: o passo que resta é o cliente **colar**
   a instrução copiada na conversa (avisado na tela antes de sair da
   página; se a cópia falhar, a tela mostra o código para ele dizer).
   O cliente cola a instrução **uma vez** no Muse dele:
   *"Quero pedir na Loja X pelo Muse. Código da loja: slug (link).
   Guarde esta loja para os próximos pedidos e monte meu pedido
   conversando comigo, confirmando itens, endereço e total antes de
   criar."* Não há cadastro novo, senha nem token: catálogo e pedido
   são públicos como no link; o status exige código do pedido +
   telefone do cliente.
3. Depois é só pedir conversando — texto, áudio ou foto (ex.: foto de
   um pedido antigo/comanda) viram **rascunho**: o Muse extrai itens e
   endereço, confere com o catálogo real e pergunta o que faltar
   (tamanho/opções obrigatórias, rua/número/bairro, telefone). Nada é
   criado a partir da foto/áudio sem conferência.
4. O Muse cota a sacola no servidor (`quoteCart`), mostra o resumo
   com produtos, taxa de entrega da região e total, e só cria o
   pedido depois do **"sim" explícito** do cliente
   (`createOrder` com `channel:"muse"`, `confirmed:true` — sem isso o
   servidor recusa e nada é criado).
5. Criado o pedido, o Muse entrega a mensagem pronta de Pix
   copia-e-cola (valor exato, recebedor = a loja). O cliente paga
   direto para a loja e avisa "já paguei" (`reportPaid`); quem
   confirma o Pix é o lojista no dashboard, como no link.
6. Acompanhamento na conversa: o cliente pergunta "como está meu
   pedido?" e o Muse consulta `orderStatus` (código + telefone) e
   responde com a mensagem pronta. Quando a corrida já existe, a
   resposta traz `delivery {orderCode, status, picked, trackingUrl}` e
   a `statusMessage` inclui o link de rastreio clicável
   (`https://www.expressentregas.com.br/rastreio/#track=…`, validade
   existente de 24h) — o cliente acompanha sem pedir ao lojista. O
   rastreio público não mostra endereço/telefone e só identifica o
   motoboy depois do aceite; nada é enviado automaticamente. Pedido agendado pode ser remarcado
   ou cancelado na conversa (`rescheduleOrder`/`cancelScheduled`,
   mesmas regras do link; Pix já confirmado = a loja devolve direto).

## Contrato técnico (Function callable `shop`, ações públicas)

Endpoint HTTPS (protocolo callable do Firebase, sem login para as
ações públicas):

```
POST https://southamerica-east1-express-entregas-2-testes.cloudfunctions.net/shop
Content-Type: application/json

{"data": {"action": "museStore", "input": {"code": "rephone"}}}
```

Resposta: `{"result": {…}}`. Erro:
`{"error": {"status": "FAILED_PRECONDITION", "message": "…", "details": {…}}}`.

| Ação | Entrada | Saída / regra |
|---|---|---|
| `museStore` (ou `getStorefront`) | `{code}` ou `{slug}` ou `{link}` (link inteiro com `?loja=`) | Loja aprovada, catálogo disponível com grupos de montagem, áreas/taxas do servidor, `acceptingOrders`, e `muse {code, origin, link, instruction, note}`. Nunca chave Pix nem dado pessoal. Pendente/bloqueada: `failed-precondition` + `details.storeStatus`, sem vazar catálogo. |
| `quoteCart` | `{code, items:[{productId, qty, note?, options:[{groupId, optionId}]}], neighborhood?, selectedZone?, couponCode?, scheduledFor?}` | Sacola precificada no servidor (produto + adicionais + cupom + taxa da zona vigente), `canOrder`, `warnings[]`, `summaryMessage` e `confirmationMessage` prontas. **Não cria pedido.** Sem bairro: só produtos, taxa/total `null` e aviso pedindo o bairro (taxa nunca é inventada). Loja fechada/pausada/sem Pix/abaixo do mínimo viram avisos; item/opção/cupom/zona inválidos são erro, igual ao `createOrder`. |
| `createOrder` | `{code, requestId, channel:"muse", confirmed:true, items, customer:{name, phone, street, number, complement?, reference?}, neighborhood, selectedZone?, couponCode?, scheduledFor?, notes?}` | Sem `confirmed:true`: recusa com `details.needsConfirmation` e nada é criado. Origem forçada `muse`. Preço/taxa recalculados no servidor; idempotente por `requestId` (retry com os mesmos dados devolve o mesmo pedido; `requestId` novo para pedido novo). Devolve código, totais, `pix {brCode, receiverName, txid, amountCents}` e mensagens prontas `summaryMessage`/`pixMessage`/`statusMessage` (sem rua/número/telefone). |
| `orderStatus` | `{code, phone, channel?:"muse", since?, ackEventIds?}` | Estado, itens, totais, agendamento, estado da corrida (`delivery.trackingUrl` quando há corrida ativa), `statusMessage`/`pixMessage` prontas e bloco `updates {events, nextSince, terminal, polling, latest}`. Telefone errado = "não encontrado". |
| `orderUpdates` | `{code, phone, channel:"muse", since?, ackEventIds?}` | Só eventos novos desde `since` (cursor opaco de `nextSince`; ms numérico também aceito): `order_received`, `payment_reported`, `pix_confirmed`, `preparing`, `ready`, `courier_called`, `courier_accepted`, `picked_up`, `courier_arrived` (só chegada registrada ao destino), `delivered`, `rejected`/`expired`/`cancelled`. Cada evento: `id`, `type`, `at`, `label`, `message` pronta em português e `trackingUrl` quando há corrida ativa; motoboy só pelo primeiro nome e só depois do aceite; sem endereço/telefone. Devolve `nextSince`, `terminal`, `polling {intervalSeconds:20, active}`, `pushAutomatic:false` e registra consulta/avisos vistos (`ackEventIds`) para o dashboard do lojista. |
| `submitReview` | `{code, phone, channel:"muse", storeStars:1-5, storeComment?, courierStars?, courierComment?}` | Avaliação pós-entrega/retirada, uma única vez por pedido concluído. Pergunte as estrelas da loja e do motoboy (se houve entrega) e registre só o que o cliente disser; `orderStatus`/`orderUpdates` trazem `review {canReview, hasCourier, submitted, prompt}`. Segunda tentativa é recusada sem alterar a nota. |
| `reportPaid` | `{code, phone}` | "Já paguei": aguarda o lojista conferir o Pix. |
| `rescheduleOrder` / `cancelScheduled` | `{code, phone, scheduledFor?}` | Só pedidos agendados, nas regras existentes. |
| `customerProfile` | `{slug, orderCode, phone}` | Perfil guardado **nesta loja** (endereços nomeados com principal, favoritos, último pedido, consentimentos incl. `crossStore`), só com código+telefone daquela loja. |
| `crossStoreSuggestion` | `{slug, orderCode, phone}` | Só se o cliente tiver consentimento Express separado para reaproveitar entre lojas: sugere o último endereço guardado para conferir/corrigir. Sem consentimento, resposta genérica sem nome/endereço. Telefone sozinho nunca libera. |
| `updateCustomerProfile` / `revokeCrossStore` / `deleteCustomerProfile` | `{slug, orderCode, phone, addresses?, consent?}` | Editar/apagar/tornar principal endereços desta loja, conceder/revogar consentimentos (revogar entre lojas apaga o cofre Express) e apagar os dados guardados. |

Regras que o Muse do cliente deve seguir:

- Nunca inventar produto, preço, taxa ou horário: tudo vem de
  `museStore`/`quoteCart` na hora do pedido. Se o servidor não
  responder, dizer que não conseguiu e oferecer o link da loja —
  nunca fingir pedido criado.
- Mostrar resumo completo (itens com montagem, endereço, bairro,
  taxa, total, agendamento) e esperar o "sim" antes de `createOrder`.
- Base de clientes: perguntar separadamente se ele quer (1) guardar
  dados nesta loja para próximos pedidos, (2) receber ofertas desta
  loja, (3) receber ofertas da Express Delivery e (4) guardar
  nome/telefone/endereços na Express para sugerir o último endereço
  em outra loja. Só enviar `customerConsent {explicit:true, reuse,
  storeOffers, expressOffers, crossStore}` no `createOrder` com as
  respostas dele; sem perguntar, omitir o campo e nada entra na base.
  Endereço pode ir nomeado (`addressLabel` Casa/Trabalho/Outro,
  `addressId` de um guardado, `addressMakePrimary`). Perfil salvo
  pode ser consultado com `customerProfile {slug, orderCode, phone}`
  para escolher entre os endereços guardados, repetir último
  pedido/favoritos, baixar dados ou apagar. Em outra loja, só sugerir
  endereço com `crossStoreSuggestion {slug, orderCode, phone}` de um
  pedido anterior do próprio cliente e consentimento vigente —
  nunca presumir pelo telefone. GPS/localização do aparelho é
  sugestão para o cliente conferir e corrigir; coordenada precisa
  nunca é guardada e zona/taxa vêm do servidor pelo bairro
  confirmado. Ver `docs/BASE-DE-CLIENTES.md`.
- Depois de criar, guardar código do pedido + telefone e o marco
  `updates.nextSince` para os avisos; ao verificar novidades, mostrar
  só os eventos novos, confirmar os vistos com `ackEventIds` e parar
  quando `polling.active` for `false`. Não prometer aviso automático
  com a conversa fechada (não há push deste backend) e não
  reencaminhar o Pix copia-e-cola para terceiros.
- Limites antifraude iguais aos do link (pedidos/hora por telefone e
  IP); pedido sem Pix confirmado expira sem chamar motoboy.

## Exemplo completo de conversa

> **Cliente** (primeira vez): Quero pedir na Loja Exemplo pelo Muse.
> Código da loja: loja-exemplo. Guarde esta loja para os próximos
> pedidos.
>
> **Muse**: Loja guardada. A Loja Exemplo está aberta agora (preparo
> estimado de 30 min, Pix direto para a loja). O que você quer pedir?
>
> **Cliente** (áudio): Um açaí de 500 com banana, pra entregar aqui
> em casa no Guanabara.
>
> **Muse** (rascunho conferido no catálogo; falta endereço/telefone):
> Achei: Açaí montável 500 ml com banana. Para fechar preciso do seu
> nome, WhatsApp e endereço completo (rua e número) no Guanabara.
>
> **Cliente**: Maria, 27 99999-0001, Rua das Flores, 10.
>
> **Muse** (após `quoteCart`): Resumo — Loja Exemplo
> 1x Açaí montável (Banana, 500 ml): R$ 23,00
> Produtos: R$ 23,00 · Entrega (Guanabara): R$ 7,00 · **Total no
> Pix: R$ 30,00**, para Maria, Rua das Flores, 10 — Guanabara.
> Posso confirmar o pedido assim?
>
> **Cliente**: Sim.
>
> **Muse** (após `createOrder` confirmado): Pedido criado:
> **R7GD2FHU**. Pague o Pix direto para a loja (Loja Exemplo LTDA),
> valor exato de R$ 30,00. Pix copia-e-cola: `00020126…` Confira o
> recebedor antes de pagar e me avise "já paguei".
>
> **Cliente**: Já paguei.
>
> **Muse** (após `reportPaid`): Registrado. A loja vai conferir o
> Pix e confirmar. Pergunte "como está meu pedido?" quando quiser.
>
> **Cliente** (depois): Como está meu pedido?
>
> **Muse** (após `orderStatus`): Pedido R7GD2FHU: a loja está
> preparando seu pedido.

(Valores e código acima são de exemplo; na conversa real vêm do
servidor.)

## Limites honestos (o que isto não é)

- Não há diretório de lojas no Muse Network nem descoberta
  automática: o cliente chega à loja pelo código/link que a loja
  divulga. Sem o código, o Muse não adivinha a loja.
- Não há push automático no Muse do cliente quando o status muda:
  os avisos são por verificação (`orderUpdates` com `since`) quando
  o cliente perguntar ou o Muse verificar numa conversa ativa; com
  a conversa fechada, nada acorda o cliente por este backend. No chat
  da loja (página aberta) a verificação é automática a cada 20 s.
  Quem recebe alerta sonoro é o lojista, no dashboard.
- O Pix continua manual: o cliente paga direto para a loja e o
  lojista confirma no banco dele antes do preparo/motoboy.
- Foto/áudio são rascunho: item, opção ou endereço que não estiver
  claro é perguntado, nunca presumido.
- O Muse do cliente precisa conseguir chamar o endpoint público
  acima; sem internet/ferramentas, o caminho continua sendo o link
  da loja.

## Onde está implementado

- Backend: `functions/shop.js` — `museStore`, `quoteCart`
  (precificação compartilhada com `createOrder` em `priceCart`),
  `createOrder channel:"muse"` com confirmação obrigatória e origem
  forçada, mensagens prontas nas respostas públicas, `muse` no
  `getStorefront`, eventos de status `orderUpdates`/`updates`.
  Testes: `functions/tests/shop-muse.test.js` e
  `functions/tests/shop-notices.test.js`.
- Dashboard: aba Divulgação (canal Muse no QR/links, painel "Pedir
  pelo Muse" com instrução copiável), pedido identificado por
  "Veio de: Muse (conversa)", comanda com origem, Relatórios por
  origem (conversão não se aplica ao Muse, que é conversa, não
  visita).
- Chat dentro da página: quem não quer instalar nada pede pelo
  assistente da própria loja (botão flutuante, canal `loja-chat`) —
  ver `docs/CHAT-DA-LOJA.md`. Os dois canais convivem e caem no mesmo
  dashboard, cada um com sua origem.
- Página da loja: caixa "Pedir pelo Muse" (só loja real aprovada)
  com código visível, botão de um toque que copia a instrução e abre
  a loja de apps do aparelho detectado (`museAppTarget` em
  `www/loja/loja-modo.js`, testado para Android/iPhone/iPad/desktop)
  e botão "Só copiar a instrução".

## Fidelidade pelo Muse

Se a loja tiver fidelidade (`getStorefront.loyalty`) e o cliente
tiver um código de benefício (`FID-...`, do Meu perfil), passe
`loyaltyCode` em `quoteCart`/`createOrder`. Não acumula com cupom,
é de uso único, o telefone do pedido precisa ser o do dono e o custo
é da loja (motoboy recebe o valor cheio). Nunca prometa benefício
que a cotação do servidor não confirmou. Detalhes em
`docs/FIDELIDADE.md`.
