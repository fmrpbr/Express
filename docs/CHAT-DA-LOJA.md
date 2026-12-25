# Chat da loja — assistente dentro da página pública

Na página pública da loja aprovada (`/loja/?loja=<slug>`) há um botão
flutuante circular com o assistente da loja. O cliente pede
conversando ali mesmo, sem instalar nada: cardápio, busca, montagem do
item, sacola, endereço, cotação, confirmação, Pix direto da loja,
"já paguei", acompanhamento e agendamento/remarcação/cancelamento.

É o **assistente desta loja**, não o Muse completo do aplicativo. O
botão **Pedir pelo Muse** continua na página para quem quer pedir
pelo Muse dele (ver `docs/PEDIDO-PELO-MUSE.md`).

## Como funciona para o cliente

1. Toca no botão flutuante (canto inferior direito; sobe acima da
   barra da sacola e some com checkout/montagem abertos).
2. Conversa guiada com botões tocáveis e texto livre: "ver cardápio",
   categorias, "quero 2 açaí", busca pelo nome. O texto é conferido
   contra o **catálogo real** da loja — item que não existe não é
   inventado; nome ambíguo vira pergunta com opções tocáveis.
3. Item com montagem (ex.: açaí) é montado grupo a grupo, respeitando
   mínimo/máximo e adicionais grátis ou pagos; depois quantidade e
   sacola (remover item, limpar, adicionar mais).
4. Fechamento guiado: se houver endereço guardado nesta loja ou
   sugerido pela Express (só com consentimento entre lojas), o chat
   oferece os endereços nomeados (Casa/Trabalho/Outro, principal
   marcado) para escolher; senão pede nome, WhatsApp, rua+número —
   com botão **Usar minha localização** (permissão só no toque,
   sugestão de rua/bairro do OpenStreetMap para conferir/corrigir,
   coordenada nunca guardada; negou/indisponível = manual) —, bairro,
   região de entrega com a **taxa vigente do servidor**,
   complemento/referência, nome do endereço e se é o principal,
   observação, cupom, "o quanto antes" ou agendamento e as **quatro
   escolhas de guardar dados** separadas e desmarcadas por padrão
   (nesta loja × ofertas da loja × ofertas Express × sugerir meu
   endereço em outra loja).
5. O chat cota a sacola no servidor (`quoteCart`) e mostra o resumo
   completo (itens com montagem, endereço, bairro/região, taxa,
   desconto, total, agendamento). **Só cria o pedido depois do "sim"
   explícito** (`createOrder` com `channel:"loja-chat"`,
   `confirmed:true` e `requestId` idempotente — tentar de novo não
   duplica).
6. Criado o pedido, mostra o Pix copia-e-cola direto da loja com botão
   de copiar. "Já paguei" registra para o lojista conferir
   (`reportPaid`); quem confirma o Pix é a loja, como no link.
7. Acompanhamento por código+telefone (`orderStatus`) e **avisos de
   mudança de status com o chat aberto**: a cada 20 segundos o chat
   verifica novidades (`orderUpdates` com marco `since`) e mostra na
   conversa Pix confirmado, preparo, pronto, motoboy aceitou, coletou,
   chegou (só quando o motoboy registra a chegada ao destino) e
   entregue — sem repetir aviso já mostrado. Para ao entregar/
   cancelar, ao fechar o chat ou quando checkout/montagem/login cobre
   a página. Com permissão do cliente (botão "Ativar avisos neste
   aparelho"), a notificação do navegador aparece se a aba estiver em
   segundo plano. Pedido
   agendado pode ser remarcado ou cancelado no chat, nas mesmas
   regras do link (`rescheduleOrder`/`cancelScheduled`). Quando a
   corrida já existe, o chat mostra o código da corrida e o botão
   clicável **Acompanhar entrega no rastreio**
   (`delivery.trackingUrl`, validade existente de 24h), sem o cliente
   precisar pedir ao lojista; o rastreio público não mostra
   endereço/telefone e só identifica o motoboy depois do aceite.

## Loja incompleta, pausada ou fechada

- Sem produtos, Pix, horários ou áreas de entrega: o chat explica o
  que falta e **não cria pedido**. Se houver cardápio, dá para ver;
  acompanhar pedido já feito continua disponível.
- Pausada: explica, não agenda nem cria pedido.
- Fechada agora, mas completa: monta a sacola e **agenda** para um
  horário de funcionamento.
- Demonstração sem slug: **não há chat** (nada de misturar dado de
  exemplo com loja real). Loja pendente/bloqueada/inexistente mantém
  a tela própria existente, sem chat.

## Identificação e métricas

- Pedido do chat nasce com `channel:"loja-chat"` e origem forçada
  `loja-chat` no servidor (origem enviada pelo cliente é ignorada).
- Dashboard do lojista: "Veio de: **Chat da loja**", comanda com a
  origem, alerta sonoro e chamada do motoboy iguais aos demais canais.
- Divulgação: painel "Chat da loja" e link/QR com
  `?origem=loja-chat` para medir uma divulgação específica; Relatórios
  separam visitas/pedidos/valor dessa origem (conversão quando há
  visita medida).
- Privacidade: mesmas regras do link e do Muse — status só com
  código+telefone, mensagens de resumo sem rua/número/telefone, Pix
  só para o próprio cliente enquanto aguarda pagamento, privacidade
  pré-aceite do motoboy mantida. O código+telefone do último pedido
  fica só na sessão do navegador do cliente (`sessionStorage`), para
  acompanhar sem redigitar.

## Contrato técnico

Mesma Function callable `shop`, sem ação nova:

| Ação | Uso no chat |
|---|---|
| `getStorefront` | Loja aprovada, catálogo com grupos de montagem, áreas/taxas do servidor, `acceptingOrders` e bloco `chat {channel, origin, label}`. |
| `quoteCart` | Cotação da sacola (opções, cupom, taxa vigente, agendamento) sem criar pedido; avisos estruturados quando não dá para fechar. |
| `createOrder` | `channel:"loja-chat"`, `confirmed:true` obrigatório (sem isso o servidor recusa com `needsConfirmation`), origem forçada, preço/taxa recalculados no servidor pelo bairro confirmado, idempotente por `requestId`. Base de clientes só com `customerConsent` explícito e separado (reaproveitar nesta loja × ofertas da loja × ofertas Express × reaproveitar entre lojas), com `addressLabel`/`addressId`/`addressMakePrimary`; sem isso, nada é guardado. Tokens por loja/Express voltam em `customerProfile` e ficam no aparelho. Ver `docs/BASE-DE-CLIENTES.md`. |
| `customerProfile` / `crossStoreSuggestion` | No fechamento, com token do aparelho: endereços nomeados desta loja e, só com consentimento entre lojas vigente, sugestão do último endereço guardado na Express. Telefone sozinho nunca libera. |
| `reportPaid` / `orderStatus` | "Já paguei" e acompanhamento por código+telefone, com link de rastreio clicável quando há corrida. |
| `orderUpdates` | Novidades desde `since` (cursor opaco; devolve `nextSince`, `events[]` com mensagem pronta e link de rastreio quando há corrida, `terminal` e `polling {intervalSeconds:20, active}`). `channel:"loja-chat"` e `ackEventIds` registram a consulta e os avisos vistos para o dashboard. |
| `submitReview` | Avaliação pós-entrega/retirada no chat (estrelas da loja e do motoboy, uma única vez); cartão aparece ao concluir e pela intenção "avaliar". |
| `rescheduleOrder` / `cancelScheduled` | Remarcar/cancelar agendamento nas regras existentes. |

## Onde está implementado

- Interface: `www/loja/chat-loja-ui.js` (botão flutuante, painel
  mobile-first, conversa guiada, acessível por teclado/leitor de tela)
  com o avatar aprovado embutido (WebP otimizado); estilos em
  `www/loja/loja.css`; ponte com a loja real em `www/loja/loja.js`
  (`ExpressLojaChatBridge`/`ExpressLojaChat.setStore`).
- Lógica pura testável: `www/loja/chat-loja.js` (busca no catálogo,
  ambiguidade, intenções, montagem, estado da loja, payloads) com
  testes em `www/loja/chat-loja.test.cjs`.
- Backend: `functions/shop.js` (canal `loja-chat`, bloco `chat` no
  `getStorefront`, nota da corrida, eventos de status
  `orderUpdates`) com testes em `functions/tests/shop-chat.test.js` e
  `functions/tests/shop-notices.test.js`.
- Rótulo da origem: `www/loja/loja-modo.js` (`loja-chat` →
  "Chat da loja").

## Limites honestos

- Não entende áudio nem foto: é conversa por texto e botões dentro da
  página. Para áudio/foto, o caminho é o Muse do aplicativo.
- Não há push com a página fechada: os avisos são por verificação
  periódica com o chat aberto (notificação do navegador só com
  permissão e página aberta em segundo plano). Fechou a página,
  volta e toca em "Acompanhar pedido". Quem recebe alerta sonoro é o
  lojista, no dashboard — onde também vê a última consulta do cliente
  e o último aviso visto, sem envio automático para WhatsApp.
- O Pix continua manual: cliente paga direto para a loja e o lojista
  confirma no banco dele antes do preparo/motoboy.
- A sacola do chat é própria da conversa (não mistura com a sacola da
  página); o pedido criado é o mesmo dos outros canais.

## Fidelidade no chat

Com o token do aparelho, o benefício de fidelidade entra
automaticamente na cotação/pedido (o resumo do servidor mostra a
linha). Código gerado `FID-...` pode ser escrito no passo do cupom.
Benefício não acumula com cupom e o custo é da loja — ver
`docs/FIDELIDADE.md`.
