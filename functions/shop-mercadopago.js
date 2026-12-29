"use strict";

// Pagamentos automáticos via Mercado Pago (PSP do lojista): Pix e
// cartão de crédito online.
//
// O dinheiro cai direto na conta Mercado Pago do lojista: a Express
// nunca recebe nem segura o valor. O lojista conecta a própria conta
// informando o Access Token da aplicação dele no painel de
// desenvolvedores do Mercado Pago; o token fica só no servidor
// (nó shopMercadoPago, sem leitura pelo cliente) e nunca volta para
// a tela — o dashboard só vê conectado/mascarado.
//
// Cada pedido Pix gera uma cobrança dinâmica (QR copia-e-cola único,
// valor exato, external_reference = id do pedido). O Mercado Pago
// avisa por webhook; a confirmação NÃO confia no corpo do aviso:
// busca o pagamento na API com o token da loja e só confirma se
// estiver aprovado, com valor e referência batendo com o pedido.
// Não há Pix manual nem maquininha no checkout. Dinheiro é forma
// separada, sem taxa de processamento; Pix/cartão exigem Mercado
// Pago conectado/ativo (cartão também exige Public Key).
// Cartão é tokenizado pelo Card Payment Brick com a Public Key da
// aplicação do lojista; número/CVV nunca chegam ao nosso servidor.

const MP_API = "https://api.mercadopago.com";

function createMercadoPago({ fetchImpl = null } = {}) {
  const doFetch = fetchImpl || ((...args) => fetch(...args));

  async function api(token, path, options = {}) {
    const response = await doFetch(`${MP_API}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    if (!response.ok) {
      const error = new Error(
        body?.message || `Mercado Pago respondeu ${response.status}.`);
      error.status = response.status;
      error.mpBody = body;
      throw error;
    }
    return body;
  }

  // Valida o token e identifica a conta (sem devolver o token).
  async function validateToken(token) {
    const me = await api(token, "/users/me");
    return {
      accountId: me?.id ? String(me.id) : null,
      nickname: me?.nickname || "",
      emailMasked: maskEmail(me?.email || ""),
      siteId: me?.site_id || "",
    };
  }

  function maskEmail(email) {
    const [user, domain] = String(email).split("@");
    if (!user || !domain) return "";
    return `${user.slice(0, 1)}***@${domain}`;
  }

  // Cobrança Pix dinâmica. Idempotente por pedido: retry com a mesma
  // chave devolve a mesma cobrança no Mercado Pago.
  async function createPixPayment(token, {
    orderId, code, amountCents, storeName, customerName, customerPhone,
    notificationUrl, expiresAt,
  }) {
    const body = {
      transaction_amount: amountCents / 100,
      description: `Pedido ${code} - ${storeName}`.slice(0, 255),
      payment_method_id: "pix",
      external_reference: orderId,
      notification_url: notificationUrl,
      ...(expiresAt ? {
        date_of_expiration: new Date(expiresAt).toISOString(),
      } : {}),
      payer: {
        // A API exige e-mail do pagador; o cliente do Delivery se
        // identifica por nome/WhatsApp. Usamos um endereço da própria
        // plataforma ligado ao código do pedido (sem dado pessoal).
        email: `pedido+${String(code).toLowerCase()}@expressentregas.com.br`,
        first_name: String(customerName || "Cliente").slice(0, 60),
      },
      metadata: { express_order_id: orderId, express_code: code,
        customer_phone_last4: String(customerPhone || "").slice(-4) },
    };
    const payment = await api(token, "/v1/payments", {
      method: "POST",
      headers: { "X-Idempotency-Key": `express-${orderId}` },
      body: JSON.stringify(body),
    });
    const tx = payment?.point_of_interaction?.transaction_data || {};
    if (!payment?.id || !tx.qr_code) {
      throw new Error("Mercado Pago não devolveu o código Pix.");
    }
    return {
      id: String(payment.id),
      paymentId: String(payment.id),
      status: payment.status || "pending",
      brCode: tx.qr_code,
      ticketUrl: tx.ticket_url || null,
    };
  }

  async function getPayment(token, paymentId) {
    const payment = await api(token,
      `/v1/payments/${encodeURIComponent(paymentId)}`);
    const feeDetails = Array.isArray(payment?.fee_details)
      ? payment.fee_details : [];
    const actualFeeCents = feeDetails.reduce((sum, fee) =>
      sum + Math.round(Number(fee?.amount || 0) * 100), 0);
    return {
      id: String(payment?.id || paymentId),
      paymentId: String(payment?.id || paymentId),
      status: payment?.status || "",
      statusDetail: payment?.status_detail || "",
      amountCents: Math.round(Number(payment?.transaction_amount || 0) * 100),
      externalReference: payment?.external_reference || "",
      dateApproved: payment?.date_approved || null,
      paymentMethodId: payment?.payment_method_id || "",
      paymentTypeId: payment?.payment_type_id || "",
      installments: Number(payment?.installments) || null,
      actualFeeCents: feeDetails.length ? actualFeeCents : null,
      feeCents: feeDetails.length ? actualFeeCents : null,
      netReceivedCents: payment?.transaction_details?.net_received_amount == null
        ? null
        : Math.round(Number(payment.transaction_details.net_received_amount) * 100),
    };
  }

  // Cartão de crédito online: recebe só o token de uso único gerado
  // pelo Brick. Idempotente por tentativa (hash do token no chamador):
  // retry de rede com o mesmo token não cobra duas vezes.
  async function createCardPayment(token, {
    orderId, code, amountCents, storeName, customerName,
    cardToken, paymentMethodId, issuerId, installments,
    payerEmail, payerIdentification, notificationUrl, attemptKey,
  }) {
    const body = {
      transaction_amount: amountCents / 100,
      token: cardToken,
      description: `Pedido ${code} - ${storeName}`.slice(0, 255),
      installments,
      payment_method_id: paymentMethodId,
      ...(issuerId ? { issuer_id: issuerId } : {}),
      external_reference: orderId,
      notification_url: notificationUrl,
      payer: {
        email: payerEmail ||
          `pedido+${String(code).toLowerCase()}@expressentregas.com.br`,
        first_name: String(customerName || "Cliente").slice(0, 60),
        ...(payerIdentification?.type && payerIdentification?.number
          ? { identification: {
              type: String(payerIdentification.type).slice(0, 10),
              number: String(payerIdentification.number).replace(/\D/g, "")
                .slice(0, 20),
            } } : {}),
      },
      metadata: { express_order_id: orderId, express_code: code },
    };
    const payment = await api(token, "/v1/payments", {
      method: "POST",
      headers: { "X-Idempotency-Key": attemptKey },
      body: JSON.stringify(body),
    });
    if (!payment?.id) {
      throw new Error("Mercado Pago não devolveu o pagamento do cartão.");
    }
    const feeDetails = Array.isArray(payment?.fee_details)
      ? payment.fee_details : [];
    return {
      id: String(payment.id),
      paymentId: String(payment.id),
      status: payment.status || "",
      statusDetail: payment.status_detail || "",
      amountCents: Math.round(Number(payment.transaction_amount || 0) * 100),
      externalReference: payment.external_reference || "",
      paymentMethodId: payment.payment_method_id || paymentMethodId,
      paymentTypeId: payment.payment_type_id || "",
      installments: Number(payment.installments) || installments,
      actualFeeCents: feeDetails.length
        ? feeDetails.reduce((sum, fee) =>
            sum + Math.round(Number(fee?.amount || 0) * 100), 0)
        : null,
      feeCents: feeDetails.length
        ? feeDetails.reduce((sum, fee) =>
            sum + Math.round(Number(fee?.amount || 0) * 100), 0)
        : null,
      netReceivedCents: payment?.transaction_details?.net_received_amount == null
        ? null
        : Math.round(Number(payment.transaction_details.net_received_amount) * 100),
    };
  }

  // Teste de R$ 0,01: cobrança real mínima na conta do lojista para
  // ele pagar de outra conta e ver a confirmação automática.
  async function createTestPayment(token, { storeUid, notificationUrl }) {
    const stamp = Date.now();
    const payment = await api(token, "/v1/payments", {
      method: "POST",
      headers: { "X-Idempotency-Key": `express-teste-${storeUid}-${stamp}` },
      body: JSON.stringify({
        transaction_amount: 0.01,
        description: "Teste Pix automatico Express Delivery",
        payment_method_id: "pix",
        external_reference: `teste-${storeUid}-${stamp}`,
        notification_url: notificationUrl,
        payer: { email: "teste@expressentregas.com.br",
          first_name: "Teste Express" },
      }),
    });
    const tx = payment?.point_of_interaction?.transaction_data || {};
    if (!payment?.id || !tx.qr_code) {
      throw new Error("Mercado Pago não devolveu o código Pix do teste.");
    }
    return { paymentId: String(payment.id), brCode: tx.qr_code,
      amountCents: 1 };
  }

  async function cardMethods(token) {
    const list = await api(token,"/v1/payment_methods");
    return list.filter(m=>m.status==="active");
  }
  return { cardMethods, validateToken, createPixPayment, createCardPayment, getPayment, createTestPayment };
}

module.exports = { createMercadoPago };
