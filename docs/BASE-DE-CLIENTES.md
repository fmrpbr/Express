# Base de clientes — Express Delivery

Modelo para reaproveitar dados em próximos pedidos e manter base de
publicidade responsável, sem transformar todo pedido em cadastro de
marketing.

## Consentimentos separados (desmarcados por padrão)

1. **Reaproveitar nesta loja** (`reuse`) — guardar nome, telefone,
   endereços, preferências, favoritos e resumo do histórico daquela
   loja para preencher próximos pedidos, repetir o último e mostrar
   favoritos.
2. **Ofertas desta loja** (`storeOffers`) — entrar na base de
   publicidade do lojista.
3. **Ofertas da Express Delivery** (`expressOffers`) — entrar na base
   separada da Express, sem endereço nem histórico de compras.
4. **Reaproveitar entre lojas** (`crossStore`) — consentimento
   específico e separado para a Express guardar nome, telefone e
   endereços e **sugerir o último endereço** quando o cliente pedir
   em outra loja da Express. Sem ele, as bases das lojas ficam
   isoladas e nenhuma sugestão entre lojas acontece. Revogável a
   qualquer momento (desmarcar no checkout/chat depois de já ter
   permitido, botão no checkout ou ação `revokeCrossStore`): revogar
   apaga endereços e tokens do cofre Express.

Sem marcar, o pedido funciona igual. Sem consentimento de ofertas, o
cliente não aparece em segmento de publicidade nem em exportação.
Texto e versão do consentimento (`2026-12-25-v3`, textos curtos
aprovados por Fabio em 2026-12-25) ficam registrados com data e
origem (link, chat da loja ou Muse). O texto completo fica acessível
no link "Entender como usamos seus dados" do fechamento.

**Escolha única** (Fabio, 2026-12-25): o cliente escolhe uma única
vez no fechamento (ou no chat). Pedidos seguintes não repetem o bloco
de consentimentos para quem já escolheu — as escolhas salvas valem.
Quem desmarcou tudo tem a escolha registrada só no aparelho
(`express-delivery-consentimento-<slug>`), sem criar perfil no
servidor. Alterações são só no **Meu perfil** (vitrine, aba Perfil),
em Privacidade e consentimentos, com chaves por escolha e efeito
imediato via `updateCustomerProfile` com prova segura. Desmarcar
`crossStore` num pedido sem prova de que já havia permissão **não**
apaga consentimento dado em outro aparelho; a revogação é explícita
(`crossStoreRevoke:true`, perfil com prova ou `revokeCrossStore`).

## Meu perfil do cliente

Na vitrine (`/loja/vitrine/?aba=perfil`) e pelo link "Meu perfil" no
fechamento da loja, sem senha: prova é o token consentido do aparelho
(180 dias) ou código do pedido + telefone; telefone sozinho nunca
libera. Mostra nome/telefone mascarado, Meus pedidos (histórico de
até 20 pedidos guardados por loja, acompanhar e pedir de novo),
Endereços salvos editáveis (até 5 por loja, principal), Promoções e
cupons vigentes das lojas do perfil, Lojas favoritas (guardadas só
neste aparelho, coração nos cards da vitrine), Privacidade e
consentimentos com chaves, baixar dados e Apagar minha conta
(apaga perfis/consentimentos/endereços/favoritas e anonimiza pedidos
encerrados).

## Onde fica e de quem é

- `shopCustomers/{storeUid}/{customerId}`: base **da loja**, pertence
  ao lojista; só ele acessa pelo dashboard autenticado.
- `shopExpressCustomers/{phoneHash}`: base **da Express** (ofertas),
  separada, só com consentimento próprio; lojista não acessa nem
  recebe essa lista.
- `shopExpressReuse/{phoneHash}`: cofre **entre lojas** da Express,
  só com o consentimento `crossStore`. Guarda o mínimo: nome,
  telefone, até 5 endereços nomeados, último endereço usado e hashes
  de token do aparelho. **Lojista não acessa** — nem os endereços que
  o cliente usou em outras lojas, nem a lista. Regras do RTDB fechadas
  (`.read/.write: false`); só o servidor lê/escreve.
- Índices e auditoria (`shopCustomerPhones`, `shopCustomerOrders`,
  `shopCustomerAudit`) são fechados nas regras; escrita só servidor.
- A Express não vende nem compartilha a base. Admin não tem tela de
  exportação de clientes das lojas.

## Endereços múltiplos nomeados

- Até **5 endereços por loja**, cada um com `id`, rótulo (**Casa**,
  **Trabalho**, **Outro** ou nome curto do cliente), rua, número,
  complemento, referência, bairro, região e **um principal** (o que
  vem preenchido). Endereços antigos sem rótulo ganham id e "Outro";
  o primeiro vira principal.
- No checkout e no chat da loja o cliente **escolhe** um endereço
  guardado/sugerido, **edita** (campos sempre editáveis; salvar via
  `updateCustomerProfile {addresses:[...]}`), **apaga**, **torna
  principal** e nomeia um endereço novo (`addressLabel`,
  `addressId`, `addressMakePrimary` no `createOrder`). Pedir num
  endereço guardado atualiza o "último usado" sem duplicar.
- Endereço só é guardado com o consentimento correspondente
  (`reuse` nesta loja; `crossStore` no cofre Express). Sem
  consentimento, o endereço vale só para aquele pedido.

## GPS — sugestão, nunca endereço confirmado sozinho

- Botão **"Usar minha localização"** no checkout e no chat: a
  permissão do aparelho só é pedida **quando o cliente toca** —
  nunca ao abrir a página/checkout/chat.
- A coordenada vai do aparelho ao **OpenStreetMap/Nominatim**
  (gratuito, sem serviço pago) e volta como sugestão de rua/número/
  bairro. **A coordenada não é enviada nem guardada pela Express**
  (o servidor ignora `lat/lng` se vierem no payload — há teste).
- A sugestão é sempre **editável/corrigível** antes de confirmar;
  região correspondente só é pré-selecionada quando o bairro casa
  com uma zona vigente do servidor. **Zona e taxa são sempre
  recalculadas/validadas no servidor pelo bairro confirmado.**
- Negou a permissão, GPS indisponível ou sugestão falhou: mensagem
  clara e **preenchimento manual**, sem bloquear o pedido.
- Limites honestos: GPS pode errar (prédio, rua paralela, número
  ausente na base do OpenStreetMap); Nominatim é serviço público
  gratuito com política de uso (1 requisição por toque do cliente,
  atribuição © OpenStreetMap na tela) — se o volume crescer, avaliar
  instância própria/provedor antes de escalar.

## Como o cliente reaproveita (nesta loja e em outra)

- Após pedido consentido pelo link/chat, o aparelho guarda token
  aleatório **por loja** e, com `crossStore`, um token **Express**
  (servidor guarda só hash, validade 180 dias). Ao voltar à mesma
  loja, nome/telefone/endereço principal e escolhas são preenchidos
  para conferência, com **Repetir último pedido**, **Favoritos**,
  **Meus dados** (baixar JSON, inclui o cofre entre lojas) e
  **Apagar meus dados** (apaga perfil da loja, ofertas e cofre).
- **Outra loja:** com token Express no aparelho e consentimento
  `crossStore` vigente, a página/chat chama `crossStoreSuggestion`
  e sugere o **último endereço usado** (e os demais guardados),
  sempre para conferência/correção. Sem consentimento, a resposta é
  genérica, sem nome/endereço — não confirma que a pessoa já pediu
  em outra loja.
- Sem token (outro aparelho, chat ou Muse), a prova é **código do
  pedido + telefone** (de qualquer loja, para a sugestão entre
  lojas; daquela loja, para o perfil dela). **Telefone sozinho nunca
  libera perfil nem sugestão.**
- Chat da loja/Muse: perguntar as **quatro** escolhas separadamente
  antes de criar e enviar `customerConsent {explicit:true, reuse,
  storeOffers, expressOffers, crossStore}` no `createOrder`, com
  `addressLabel`/`addressId`/`addressMakePrimary` quando houver.
  Sem pergunta/resposta, omitir o campo — nada é guardado como base.
  No Muse, para sugerir endereço de outra loja: só com
  `crossStoreSuggestion {slug, orderCode, phone}` de um pedido
  anterior do próprio cliente e consentimento vigente; nunca
  presumir endereço pelo telefone.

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
- Consentimento entre lojas (`crossStore`): **24 meses**, renovado a
  cada pedido consentido; cofre sem atividade por 24 meses deixa de
  sugerir e é apagado na exclusão/revogação.
- Perfil guardado: apagado após **24 meses sem atividade** (faxina
  preguiçosa ao consultar/listar).
- Tokens do aparelho (por loja e Express): **180 dias**.
- Cliente pode baixar os dados guardados e pedir exclusão na página da
  loja; exclusão apaga perfil, índices, base Express e cofre entre
  lojas e anonimiza o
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

## Fidelidade e consentimento

A fidelidade da loja (`docs/FIDELIDADE.md`) só conta pedidos
concluídos de cliente com o consentimento de guardar dados naquela
loja (`reuse`). Sem ele, nenhum progresso é guardado. Revogar esse
consentimento ou excluir o perfil apaga progresso e benefícios da
loja. O Meu perfil mostra progresso/benefício na seção Fidelidade.
