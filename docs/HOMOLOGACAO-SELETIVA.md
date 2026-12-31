# Homologação seletiva das funções

Referência anterior à promoção da base unificada, commit 5d0c588. O levantamento em modo de leitura encontrou as mesmas 36 gerações ativas usadas na reconciliação. Os sites principal e de rastreio continuavam nas versões 81d4916ea522da2b e b9a15068801372d5.

## Comparação local

O teste recupera os módulos pelo Git, confere seus hashes e repete os cenários com as fontes consolidadas. Os dois lados usam a mesma versão local do Node e das bibliotecas instaladas em functions. O banco é um namespace de demonstração do emulador com as regras do repositório. Nenhum segredo ou arquivo de ambiente do pacote original é carregado.

- Dez funções de chamada recusaram acesso sem autenticação. notificationTools também retornou o resultado à conta correta e recusou o acesso por outro perfil.
- Seis funções HTTP recusaram PUT com 405. A segunda requisição verificou tratamento de dados ausentes ou inválidos, incluindo o recebimento de webhook sem evento de pagamento.
- Nove funções agendadas ou acionadas por eventos trataram ausência de trabalho sem gravar no banco. onAlertCreated também gerou um aviso direcionado seguindo a lista de destinatários, sem incluir texto privado e sem duplicar o registro na segunda execução.

As 25 comparações coincidiram. Esta é uma verificação de cenários delimitados. Antes de publicar efeitos reais, faltam testes autorizados com credenciais de homologação para Mercado Pago, iHub, Anota.ai e serviços de rotas, além de aparelhos físicos para validar notificações. Uma troca de branch não altera as funções ativas.

## Resultados por função

| Função | Resultado nos dois lados |
|---|---|
| anotaIntegration | Login obrigatório |
| chatBridge | Login obrigatório |
| courierArrivalPoint | Login obrigatório |
| courierProfilePhoto | Login obrigatório |
| declineAndroidOffer | [ 405, 400 ] |
| expireShopOrders | sem trabalho |
| expressRouteEstimate | Login obrigatório |
| ihubCourier | Login obrigatório |
| mercadoPagoWebhook | [ 405, 200 ] |
| notificationTools | status isolado por conta |
| onAlertCreated | alerta idempotente e privado |
| onFavoriteOfferCreated | sem trabalho |
| onIhubDeliveryUpdated | sem trabalho |
| onOfferRoundCreated | sem trabalho |
| onOrderPickedIhubDispatch | sem trabalho |
| onPushJobCreated | sem trabalho |
| onPushJobRenewed | sem trabalho |
| orderContact | Login obrigatório |
| orderRouteEstimate | Login obrigatório |
| pollAnotaOrders | sem trabalho |
| publicArrivalPreference | [ 405, 400 ] |
| publicStoreLogo | [ 405, 404 ] |
| shopImage | [ 405, 404 ] |
| storeTrackingLogo | Login obrigatório |
| supportSettings | Login obrigatório |

## Execução conjunta

A execução local de scripts/homologar-unificado.sh passou com 550 testes de aplicação, 62 de integração e regras, dois de permissões do navegador e cinco cenários Chromium. As 25 comparações são adicionais. A compilação e as verificações de rotas também passaram.
