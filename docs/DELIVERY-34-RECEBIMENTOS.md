# Express Delivery 3.4 — recebimentos

## Situação da entrega

Dinheiro, Pix automático e crédito mantêm o fluxo existente. O débito online usa o identificador `debito`. O identificador antigo `debit` continua reservado aos pagamentos presenciais históricos. Enquanto SHOP_DEBIT_ONLINE estiver ausente ou diferente de `enabled`, o servidor recusa a ativação e a cobrança de débito. Depois da homologação e liberação, a loja precisa salvar a conexão com a Public Key e habilitar o débito. A API consulta os métodos ativos da conta. O débito é à vista e depende da disponibilidade do provedor para o cartão, país e conta.

O Pix direto permanece desligado por decisão do responsável. Sem a configuração de segurança, o servidor recusa a alteração, ignora chaves diretas e o painel não exibe o formulário. Chaves legadas nunca ativam pagamentos. Não cadastrar segredos ou ativar serviços de e-mail nesta entrega.

## Validação antes da publicação

1. Em ambiente isolado com credenciais de teste do Mercado Pago, validar a disponibilidade de débito para o Brasil. O cadastro de produção aceita apenas credenciais de produção. Usar um adaptador de teste isolado sem afrouxar essa validação. Testar o Brick de cartão com aprovação, recusa, pendência e reenvio. Confirmar no extrato uma única cobrança, modalidade, valor, referência e recebedor. Sem suporte do provedor, manter débito desligado.
2. Validar o webhook consultando o pagamento na conta da loja. Conferir bloqueio de tipo divergente, valor errado e referência errada. Repetir a notificação e conferir a idempotência. Conferir que não há cobrança nem retorno do motoboy no pagamento online.
3. Rever as diferenças entre os fontes das duas funções publicadas. As cópias locais de referência são shop-00045-woh e mercadopagowebhook-00002-mex. Conferir novamente as revisões e preservar o manifesto do Hosting imediatamente antes da publicação.
4. Publicar seletivamente o webhook e depois shop. No Hosting express-v2-web-fmrpbr preservar o manifesto, substituindo apenas os arquivos de execução alterados em www/loja e incluindo qrcode.js. Não publicar testes, outros sites, regras ou funções do Express Entregas.
5. Validar o site publicado com usuário autorizado. Em incidente, suspender novas adesões ao débito, reconciliar pagamentos pendentes antes de voltar às revisões anteriores e preservar os pedidos e históricos.

## Pix direto para outra etapa

A implementação experimental usa Firebase Auth, eventos privados no Realtime Database e envio por Resend. Requer aprovação posterior, remetente verificado, segredo SHOP_PIX_MAIL_TOKEN, remetente SHOP_PIX_MAIL_FROM, função onShopPixSecurity e opção SHOP_PIX_SECURITY. Não habilitar sem validar a entrega de códigos e alertas, retenção de eventos, bloqueio de emergência e revisão da conta em caso de mudança de e-mail. A localização é aproximada quando disponível e não comprova identidade. Os dados do beneficiário são declarados pelo lojista. A conferência bancária é obrigatória. O código não verifica a titularidade bancária.
