# Fidelidade simples — Express Delivery

Programa de fidelidade por loja da loja própria: a cada X pedidos
concluídos, o cliente ganha um benefício de uso único. Implementação em
`functions/shop-loyalty.js`, integrada em `functions/shop.js`
(precificação/resgate), `functions/shop-customers.js` (consentimento/
perfil), página da loja (`www/loja/`), chat da loja e vitrine
(Meu perfil).

## Configuração (lojista, dashboard → Mais → Fidelidade)

Gravada em `storefronts/{uid}.loyalty` via `saveStore`:

| Campo | Regra |
|---|---|
| `enabled` | ativar/pausar |
| `ordersRequired` | 2–50 pedidos concluídos para ganhar |
| `benefitType` | `percent` (1–90% nos produtos), `fixed` (centavos nos produtos), `free_delivery` (entrega grátis) ou `gift` (item/brinde descrito, até 120 caracteres) |
| `value` | percentual ou centavos, conforme o tipo |
| `benefitValidityDays` | 1–365 dias de validade do benefício depois de gerado |
| `minOrderCents` | pedido mínimo em produtos para usar (0 = sem mínimo) |

O dashboard mostra também o uso agregado: clientes com progresso,
benefícios disponíveis/usados/vencidos, desconto bancado pela loja e
usos recentes por código do pedido (sem dado pessoal novo).

## Quem entra e o que conta

- Só cliente com o consentimento **"guardar meus dados nesta loja"**
  (`reuse`, separado e desmarcado por padrão). Sem ele, nenhuma base
  nem progresso é criado — telefone sozinho nunca identifica ninguém
  para fidelidade.
- Conta apenas pedido **concluído**: entregue pelo motoboy (corrida
  `done`) ou retirado no local (`completed`). Criado, aguardando Pix,
  confirmado, em preparo, pronto, despachado, recusado, expirado ou
  cancelado **não conta**.
- Nada retroativo: só conta pedido criado enquanto a fidelidade estava
  ativa (períodos ativos são guardados na configuração) e depois do
  consentimento. Pedido criado durante a pausa não conta depois da
  retomada.
- **Idempotência:** `shopLoyalty/{storeUid}/{customerId}.countedOrders`
  é a fonte da verdade. A contagem é sincronizada na retirada, na tela
  do pedido, no Meu perfil, no dashboard e na faxina agendada
  (`expireShopOrders` a cada 5 min também chama `syncLoyaltyDue`);
  repetir qualquer uma nunca conta o mesmo pedido duas vezes.
- Ao atingir X, gera um benefício (fotografia da configuração da
  época) e o progresso volta a zero para o próximo ciclo. Mudar a
  configuração depois não altera benefício já gerado.
- Pausar para de contar/gerar; benefício já gerado continua resgatável
  até vencer. Revogar o consentimento de guardar dados ou excluir o
  perfil apaga progresso e benefícios daquela loja.
- Pedido que expira/é recusado/cancelado antes de concluir não conta;
  se ele tinha consumido um benefício, o benefício **volta** (se ainda
  estiver na validade). Não há estorno pós-entrega no sistema:
  benefício gerado por pedido concluído não é retirado
  automaticamente (o lojista pode pausar o programa).

## Resgate

- **Automático no fechamento** quando o cliente está reconhecido pelo
  token do aparelho (mesma prova do Meu perfil), com opção de guardar
  para depois (`useLoyalty:false` / desmarcar no checkout).
- **Por código gerado** (`FID-XXXXXX-XXXX`, mostrado no Meu perfil e
  no aviso de entrega concluída): campo próprio no checkout, passo de
  cupom do chat da loja, ou `loyaltyCode` na cotação/pedido pelo Muse.
  Código digitado no campo de cupom também é reconhecido.
- Servidor valida e recalcula tudo (validade, uso único, pedido
  mínimo, loja certa). No pedido criado, o telefone precisa ser o do
  dono do benefício. Benefício é de **uso único**, consumido ligado ao
  pedido; retry do mesmo pedido é idempotente.
- Entrega grátis zera o que o cliente pagaria de entrega (depois do
  desconto de entrega da loja); se a entrega já está grátis ou é
  retirada, o benefício automático não é consumido e fica guardado.
- Brinde não gera desconto monetário: vai no pedido/comanda/dashboard
  e nas observações da corrida ("BRINDE FIDELIDADE: …") para a loja
  entregar junto.

## Acúmulo e custo

- **Não acumula com cupom** (produtos ou entrega). Cupom digitado tem
  prioridade sobre o benefício automático (ele fica guardado); código
  de fidelidade + cupom ao mesmo tempo é erro claro para escolher um.
  **Também não acumula com promoção/combo** (decisão da integração
  2026-12-25, mesma exclusão do cupom): com promoção vigente aplicada
  no pedido, o benefício — automático ou por código válido — não
  entra, não é consumido e fica guardado para outro pedido; o motivo
  vai claro no resumo/fechamento (`loyaltyNotAppliedReason`). Código
  inválido/vencido continua erro claro. O cupom de produtos continua
  incidindo depois da promoção, como antes.
- O desconto de entrega configurado pela loja continua valendo
  (escopo diferente).
- **Custo sempre da loja.** O motoboy sempre vê e recebe o valor cheio
  da tabela (`courierFeeCents`/`courierBaseFeeCents`, piso garantido);
  fidelidade nunca reduz a corrida. Dashboard, comanda e relatórios
  mostram o benefício separado como custo da loja.

## Cliente

- Página da loja: linha de fidelidade nas informações da loja e caixa
  no fechamento (progresso/benefício, usar agora ou guardar, código).
- Meu perfil (vitrine): seção Fidelidade por loja com
  "X de Y pedidos concluídos para ganhar …", benefício disponível,
  código copiável e validade.
- Chat da loja: benefício automático com o token do aparelho; código
  `FID-...` no passo do cupom; resumo vem da cotação do servidor.
- Muse: `getStorefront.loyalty` descreve o programa;
  `quoteCart`/`createOrder` aceitam `loyaltyCode`. Nunca prometer
  benefício que a cotação do servidor não confirmou.

## Dados e regras

- `shopLoyalty/{storeUid}/{customerId}`: progresso, pedidos contados
  (id/código/data) e benefícios. Sem nome/telefone/endereço —
  `customerId` é o mesmo hash do perfil consentido.
- `shopLoyaltyCodes/{code}`: índice código → benefício.
- `database.rules.json`: leitura e escrita de cliente negadas nos dois
  nós (só servidor, via Function `shop`), como os demais nós da loja.
- Bases isoladas por loja: progresso/código de uma loja não valem em
  outra.
