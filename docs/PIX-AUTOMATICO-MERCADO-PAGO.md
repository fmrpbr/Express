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
- Se o Mercado Pago falhar ao gerar a cobrança, o pedido cai para o
  **Pix manual** da chave cadastrada (reserva), sem perder a venda.
- Sem pagamento, o pedido expira na janela normal.
- Pausar/desconectar volta ao Pix manual a qualquer momento.

## Custos e limites

- O Mercado Pago cobra a tarifa dele por Pix recebido, na conta do
  lojista. Conferir a tabela vigente da conta antes de ativar.
- A API exige e-mail do pagador; como o cliente se identifica por
  nome/WhatsApp, a cobrança usa um endereço da plataforma ligado ao
  código do pedido, sem dado pessoal.
- Evolução futura: conexão por OAuth (marketplace) para o lojista
  autorizar sem colar token, quando houver aplicação Express
  aprovada no Mercado Pago.
