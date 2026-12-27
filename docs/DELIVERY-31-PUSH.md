# Express Delivery 3.1 — Avisos neste aparelho

Integre delivery/3.1-push ou aplique push.patch sobre 68e8eaf. Referência local backup/pre-push-68e8eaf. As capturas demonstram o fluxo local com permissões e entregas simuladas.

## Operação

Em Configurações, salve as preferências de pedidos e Pix. Em Avisos neste aparelho toque em Ativar, permita notificações, verifique o cadastro e selecione Enviar teste. O teste usa a assinatura deste navegador e o limite existente de um teste por minuto por conta. A consulta exige autenticação da loja e devolve apenas indicadores. A permissão do navegador, o cadastro no servidor, a aceitação pelo provedor e a presença na lista de notificações exibidas são verificações distintas. Nenhuma comprova leitura humana.

O Android nativo usa o FCM já existente. A PWA usa Web Push com VAPID e o worker do Delivery. Não há segundo cadastro de token FCM na PWA. Chrome Android pode entregar com o painel fechado, dependendo de permissões, conectividade, restrições de bateria e execução em segundo plano. No iOS compatível abra a PWA instalada na tela inicial. Preferências gerais desativadas impedem alertas de pedido. Os lembretes periódicos continuam locais ao painel ativo.

## Publicação pelo Muse

1. Execute `node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs`. Confira o projeto express-entregas-2-testes e preserve revisões ativas, backup e artefato de Hosting. Não prossiga se houver divergência de destino ou risco a dados.
2. Confira se onDeliveryShopAlert, onDeliveryTripAlert, onOrderUpdateCreated, notificationTools e orderCommand já estão publicados com os eventos previstos. Verifique FCM e configuração VAPID existente sem exibir, trocar ou registrar segredos. Interrompa a publicação se faltar uma dependência e reconcilie as revisões antes de prosseguir.
3. Para este incremento publique `firebase deploy --only functions:shop --project express-entregas-2-testes`. Publique depois somente o destino confirmado de Hosting com o artefato completo e diferenças restritas ao Delivery. Não há mudança de regras, funções compartilhadas ou dados de pedidos.
4. Confira a URL real com o novo delivery-sw.js ativo. Feche e reabra as janelas da PWA para concluir atualização do worker. Teste com aparelho autorizado, confira o registro, a exibição e a abertura pelo toque. Em homologação isolada confira um pedido com painel fechado, Pix, preferências desligadas, logout e troca de conta. Em produção acompanhe pedido legítimo sem inserir dados fictícios. Confira Express Entregas e registre revisões e URL sem dados pessoais.
5. Em regressão restaure Hosting e função anteriores e confira a atualização do worker. Preserve chaves e banco.

Nenhum envio real ou deploy realizado nesta etapa.
