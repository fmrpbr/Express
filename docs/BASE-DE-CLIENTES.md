# Base de clientes — Express Delivery

Modelo para reaproveitar dados em próximos pedidos e manter base de
publicidade responsável, sem transformar todo pedido em cadastro de
marketing.

## Consentimentos separados (desmarcados por padrão)

1. **Reaproveitar nesta loja** — guardar nome, telefone, endereços,
   preferências, favoritos e resumo do histórico daquela loja para
   preencher próximos pedidos, repetir o último e mostrar favoritos.
2. **Ofertas desta loja** — entrar na base de publicidade do lojista.
3. **Ofertas da Express Delivery** — entrar na base separada da
   Express, sem endereço nem histórico de compras.

Sem marcar, o pedido funciona igual. Sem consentimento de ofertas, o
cliente não aparece em segmento de publicidade nem em exportação.
Texto e versão do consentimento ficam registrados com data e origem
(link, chat da loja ou Muse).

## Onde fica e de quem é

- `shopCustomers/{storeUid}/{customerId}`: base **da loja**, pertence
  ao lojista; só ele acessa pelo dashboard autenticado.
- `shopExpressCustomers/{phoneHash}`: base **da Express**, separada,
  só com consentimento próprio; lojista não acessa nem recebe essa lista.
- Índices e auditoria (`shopCustomerPhones`, `shopCustomerOrders`,
  `shopCustomerAudit`) são fechados nas regras; escrita só servidor.
- A Express não vende nem compartilha a base. Admin não tem tela de
  exportação de clientes das lojas.

## Como o cliente reaproveita

- Após pedido consentido pelo link, o aparelho guarda token aleatório
  por loja (servidor guarda só hash, validade 180 dias). Ao voltar,
  nome/telefone/endereço e escolhas são preenchidos para conferência,
  com **Repetir último pedido**, **Favoritos**, **Meus dados**
  (baixar JSON) e **Apagar meus dados**.
- Sem token (outro aparelho, chat ou Muse), a prova é **código do
  pedido + telefone** daquela loja. Telefone sozinho nunca libera perfil.
- Chat da loja/Muse: perguntar as três escolhas separadamente antes
  de criar e enviar `customerConsent {explicit:true, reuse,
  storeOffers, expressOffers}` no `createOrder`. Sem pergunta/resposta,
  omitir o campo — nada é guardado como base.

## Publicidade responsável

- Dashboard → **Clientes**: busca, segmentos (todos, aceitam ofertas,
  dados guardados, últimos 30 dias, sem pedir há 60 dias, frequentes),
  histórico resumido e consentimento de cada cliente.
- **Exportar contatos consentidos**: CSV só de quem aceitou ofertas
  daquela loja e está dentro da validade; exportação fica auditada.
- **Registrar envio**: o lojista envia por fora e registra a campanha;
  o sistema bloqueia novo registro para o mesmo cliente antes de 7 dias.
  Nenhuma mensagem é enviada automaticamente pela Express.
- Toda campanha deve dizer como sair da lista; opt-out/revogação tira
  o cliente de segmento e exportação imediatamente.

## Retenção, LGPD e exclusão

- Consentimento de ofertas: **12 meses**, depois precisa renovar.
- Perfil guardado: apagado após **24 meses sem atividade** (faxina
  preguiçosa ao consultar/listar).
- Token do aparelho: **180 dias**.
- Cliente pode baixar os dados guardados e pedir exclusão na página da
  loja; exclusão apaga perfil, índices e base Express e anonimiza o
  cliente nos pedidos encerrados da loja (itens/totais/status ficam sem
  nome, telefone ou endereço). Pedido em andamento só é anonimizado
  depois de encerrado, para não quebrar a entrega.
- Auditoria guarda eventos de consentimento, exportação, campanha e
  exclusão sem expor a base a terceiros.

## Limites honestos

- Não há SMS/WhatsApp de verificação nem envio automático de campanha.
- Não há conta/senha do cliente; trocar de aparelho exige código do
  pedido + telefone ou novo pedido consentido.
- Revisão jurídica dos textos/termos e canal formal do encarregado
  continuam recomendados antes de escalar publicidade.
