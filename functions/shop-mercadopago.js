"use strict";

// Pix automático via Mercado Pago (PSP do lojista).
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
// Se o Mercado Pago falhar ao gerar a cobrança, o pedido cai para o
// Pix manual da chave cadastrada (reserva), sem perder a venda.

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
      paymentId: String(payment.id),
      status: payment.status || "pending",
      brCode: tx.qr_code,
      ticketUrl: tx.ticket_url || null,
    };
  }

  async function getPayment(token, paymentId) {
    const payment = await api(token,
      `/v1/payments/${encodeURIComponent(paymentId)}`);
    return {
      paymentId: String(payment?.id || paymentId),
      status: payment?.status || "",
      statusDetail: payment?.status_detail || "",
      amountCents: Math.round(Number(payment?.transaction_amount || 0) * 100),
      externalReference: payment?.external_reference || "",
      dateApproved: payment?.date_approved || null,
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

  return { validateToken, createPixPayment, getPayment, createTestPayment };
}

module.exports = { createMercadoPago };
