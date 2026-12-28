# Pix automático via Mercado Pago

O cliente paga Pix e o pedido confirma sozinho, sem o lojista
conferir comprovante. O dinheiro cai direto na conta Mercado Pago
do lojista — a Express não recebe nem segura o valor.

## Como o lojista conecta

1. No Mercado Pago, abrir **Suas integrações** e criar/abrir a
   aplicação da loja.
2. Em **Credenciais de produção**, copiar o **Access Token**
   (`APP_USR-...`).
3. No Express Delivery: **Mais → Pagamentos → Pix automático ·
   Mercado Pago**, colar o token uma única vez e conectar.
4. Gerar o **teste automático de R$ 0,01** e pagar com outra conta:
   a confirmação chega sozinha.

O token fica guardado só no servidor (nó `shopMercadoPago`, sem
leitura pelo cliente) e nunca é exibido de volta — a tela mostra só
conectado/mascarado. Nunca enviar o token por WhatsApp ou chat.

## Como funciona

- Cada pedido Pix gera uma cobrança dinâmica no Mercado Pago do
  lojista: QR copia-e-cola único, valor exato, referência do pedido
  e validade igual à janela de pagamento do pedido.
- O Mercado Pago avisa por webhook
  (`mercadoPagoWebhook`). A confirmação não confia no aviso: busca o
  pagamento na API com o token da loja e só confirma se estiver
  **aprovado**, com **valor e referência** batendo com o pedido.
- Confirmado, o pedido sai de "aguardando Pix" sozinho, toca o
  alerta e libera preparo/motoboy como na confirmação manual.
- O cliente vê o retorno na hora, sem atualizar a página e sem
  tocar em "já paguei": com a tela do Pix/acompanhamento ou o chat
  da loja abertos, a página verifica a cada 5 segundos só enquanto
  aguarda o Pix (pausa com a aba oculta; ao voltar do app do banco,
  verifica imediatamente) e mostra **"Pix confirmado ✓"** assim
  que o webhook confirma. Nos demais status a verificação volta ao
  ritmo espaçado (acompanhamento 30 s, chat 45 s). Não é push: com
  a página fechada nenhum aviso chega; o cliente acompanha depois
  com código do pedido + telefone.
- Se o Mercado Pago falhar, a cobrança automática falha com aviso; não há troca silenciosa de modalidade, de destinatário ou de tarifa. O lojista pode escolher o modo manual explicitamente para novos pedidos.
- Sem pagamento, o pedido expira na janela normal.
- Pausar/desconectar não ativa Pix manual. O cartão online depende do Mercado Pago; trocar apenas o modo Pix para manual não desconecta nem remove o token.

## Custos e limites

- O Mercado Pago publica uma tarifa de referência de **0,99%** por recebimento Pix no Checkout, sobre o total da venda (inclusive frete). A tarifa pode variar conforme a conta/contrato. Consulte a [tabela de Checkout publicada](https://www.mercadopago.com.br/ferramentas-para-vender/check-out?code=vvjml) e os custos da sua conta; a Express não cobra comissão nem altera automaticamente a taxa.
- Exemplo ilustrativo, loja absorvendo a taxa: R$ 100,00 em produtos + R$ 7,00 de entrega = R$ 107,00 pagos. Tarifa de 0,99% arredondada a R$ 1,06, líquido de R$ 105,94, repasse ao motoboy de R$ 7,00, saldo R$ 98,94 (antes de outros custos).
- A API exige e-mail do pagador; como o cliente se identifica por
  nome/WhatsApp, a cobrança usa um endereço da plataforma ligado ao
  código do pedido, sem dado pessoal.
- Evolução futura: conexão por OAuth (marketplace) para o lojista
  autorizar sem colar token, quando houver aplicação Express
  aprovada no Mercado Pago.

## Pix manual (opcional, explicitamente ativado)

1. No painel do lojista, Pagamentos → Pix manual da loja, confirme a chave,
   nome e cidade do recebedor no banco. Guarde preferencialmente uma chave
   aleatória ou empresarial; a chave aparece no BR Code do pedido. O painel
   recebe somente a identificação mascarada. Nenhum Pix de teste é disparado.
2. Em Formas e taxas, mantenha Aceitar Pix ativado, selecione **Manual ·
   conferência na conta bancária** e salve. O modo automático é o padrão.
   A chave configurada sozinha não ativa esse modo. As taxas automáticas
   cadastradas permanecem salvas, mas não se aplicam a Pix manual.
3. O cliente recebe um BR Code estático com valor e referência do pedido.
   Pode informar o pagamento, o que apenas passa o pedido para conferência.
   O titular da loja precisa conferir o crédito e o valor exato no extrato
   bancário e confirmar o recebimento no painel. Não confirmar só pelo
   comprovante. Não existe verificação automática nesse modo.
4. O backend impede preparo, retirada e chamada do motoboy enquanto aguarda
   confirmação. A equipe delegada não confirma novos Pix manuais pelo painel
   de equipe; o titular autenticado confirma. Após aprovação, o pedido segue
   o fluxo existente. A troca de modo não altera pedidos já registrados.
5. Pix manual não tem processamento pelo Mercado Pago nem comissão da
   Express; consulte eventuais tarifas do seu banco. Para sair do modo,
   volte para Automático ou desmarque Aceitar Pix e salve. Não se perde
   a configuração da chave nem do Mercado Pago.
