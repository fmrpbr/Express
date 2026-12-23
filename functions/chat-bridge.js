"use strict";

// Ponte chat–app (fases 1 a 4). Fase 4: vínculo loja–chat por código de pareamento.
// Fase 1: cota corridas e consulta pedidos da própria loja, somente leitura.
// Fase 2: cria o pedido confirmado reaproveitando o orderCommand (execute),
// com requestId obrigatório para a idempotência que o backend já garante.

const crypto = require("node:crypto");
const Tariffs = require("./tariffs");
const City = require("./city-access");
const defaultRates = require("./default-rates.json");

class ChatBridgeError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (condition, message, code = "failed-precondition") => {
  if (!condition) throw new ChatBridgeError(code, message);
};
const key = (value, label) => {
  fail(typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value), `${label} inválido.`, "invalid-argument");
  return value;
};
const text = (value, max) => {
  if (value === undefined || value === null) return "";
  fail(typeof value === "string" && value.length <= max, "Texto inválido.", "invalid-argument");
  return value.trim();
};

function createChatBridge(db, clock = Date.now, execute = null) {
  const read = async path => (await db.ref(path).once("value")).val();

  async function approvedStore(auth) {
    fail(auth?.uid, "Entre na sua conta.", "unauthenticated");
    const uid = key(auth.uid, "Usuário");
    const profile = await read(`profiles/stores/${uid}`);
    fail(profile, "Perfil de loja não encontrado.", "permission-denied");
    fail(!profile.accessStatus || profile.accessStatus === "approved",
      "Acesso pendente, reprovado ou bloqueado. Aguarde a aprovação.", "permission-denied");
    return { uid, profile };
  }


  const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
  const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const randomCode = () => Array.from(crypto.randomBytes(8),
    byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");

  async function resolveAuth(auth, input = {}) {
    if (auth?.uid) return auth;
    const token = typeof input.chatToken === "string" ? input.chatToken : "";
    fail(token.length >= 32 && token.length <= 128, "Entre na sua conta.", "unauthenticated");
    const link = await read(`chatLinks/tokens/${sha256(token)}`);
    fail(link && !link.revokedAt && link.expiresAt > clock(),
      "Vínculo do chat expirado ou desfeito. Pareie novamente pelo app.", "unauthenticated");
    return { uid: link.storeUid, viaChatLink: true };
  }

  async function pairStart(auth) {
    const { uid } = await approvedStore(auth);
    const code = randomCode();
    const expiresAt = clock() + 10 * 60 * 1000;
    await db.ref(`chatLinks/codes/${sha256(code)}`).set(
      { storeUid: uid, expiresAt, createdAt: clock(), usedAt: null });
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt };
  }

  async function pairComplete(input = {}) {
    const code = String(input.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    fail(code.length === 8, "Código de pareamento inválido.", "invalid-argument");
    const ref = db.ref(`chatLinks/codes/${sha256(code)}`);
    const record = (await ref.once("value")).val();
    fail(record && !record.usedAt && record.expiresAt > clock(),
      "Código expirado ou já usado. Gere um novo no app.", "failed-precondition");
    const { profile } = await approvedStore({ uid: record.storeUid });
    const token = crypto.randomBytes(32).toString("base64url");
    const expiresAt = clock() + 90 * 24 * 60 * 60 * 1000;
    await ref.update({ usedAt: clock() });
    await db.ref(`chatLinks/tokens/${sha256(token)}`).set(
      { storeUid: record.storeUid, createdAt: clock(), expiresAt, revokedAt: null });
    await db.ref(`chatLinks/stores/${record.storeUid}`).set(
      { linkedAt: clock(), expiresAt, tokenHash: sha256(token) });
    return { chatToken: token, expiresAt, storeName: profile.name || "" };
  }

  async function pairStatus(auth) {
    const { uid } = await approvedStore(auth);
    const link = await read(`chatLinks/stores/${uid}`);
    return { linked: Boolean(link && link.expiresAt > clock()), linkedAt: link?.linkedAt || null,
      expiresAt: link?.expiresAt || null };
  }

  async function pairRevoke(auth) {
    const { uid } = await approvedStore(auth);
    const link = await read(`chatLinks/stores/${uid}`);
    if (link?.tokenHash) {
      await db.ref(`chatLinks/tokens/${link.tokenHash}`).update({ revokedAt: clock() });
    }
    await db.ref(`chatLinks/stores/${uid}`).remove();
    return { linked: false };
  }

  async function quote(auth, input = {}) {
    const { profile } = await approvedStore(auth);
    const now = clock();
    const [config, cityTariffProposals] = await Promise.all([
      read("config"), read("cityTariffProposals"),
    ]);
    const state = { config: config || {}, cityTariffProposals: cityTariffProposals || {} };
    const cityId = City.cityForProfile(profile);
    const rates = City.activeRates(state, cityId, now)
      || Tariffs.resolve(state.config, now, defaultRates);
    const fields = {
      selectedZone: text(input.selectedZone, 120) || Tariffs.SEDE,
      clientNeighborhood: text(input.clientNeighborhood, 120),
      paymentMethod: text(input.paymentMethod, 20),
      bag: input.bag === true,
      bank: input.bank === true,
    };
    const mismatched = Tariffs.mismatchedNeighborhoodZones(fields, rates, null);
    fail(!mismatched.length,
      `${Tariffs.neighborhoodTariffMessage(mismatched, false)} ${mismatched.join(" ou ")}`,
      "invalid-argument");
    let priced;
    try {
      priced = Tariffs.price(fields, rates, Tariffs.rain(state.config, now), now);
    } catch (error) {
      throw new ChatBridgeError("invalid-argument", error.message);
    }
    const urgencyCents = input.urgencyCents === undefined ? 0 : input.urgencyCents;
    fail(Number.isSafeInteger(urgencyCents) && urgencyCents >= 0 && urgencyCents <= 100000,
      "Urgência inválida.", "invalid-argument");
    fail(!urgencyCents || urgencyCents >= 300,
      "O adicional de urgência mínimo é de R$ 3,00.", "invalid-argument");
    const urgencyFee = urgencyCents / 100;
    return {
      fee: Math.round((priced.fee + urgencyFee) * 100) / 100,
      baseFee: priced.fee,
      urgencyFee,
      zone: priced.snapshot.zone,
      rainFee: priced.snapshot.rainFee,
      tariffPlanId: priced.snapshot.tariffPlanId,
      calculatedAt: now,
      zones: Object.keys(rates.zones || {}),
    };
  }

  async function orderStatus(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const orderId = key(input.orderId, "Pedido");
    const order = await read(`orders/${orderId}`);
    fail(order && order.storeId === uid, "Pedido não encontrado.", "not-found");
    return {
      orderId,
      orderCode: order.orderCode || null,
      status: order.status || null,
      fee: typeof order.fee === "number" ? order.fee : null,
      paid: order.paid === true,
      courierName: order.courierName || null,
      created: order.created || null,
      clientNeighborhood: order.clientNeighborhood || null,
      selectedZone: order.selectedZone || null,
    };
  }

  async function createOrder(auth, input = {}) {
    const { profile } = await approvedStore(auth);
    fail(typeof execute === "function", "Criação pelo chat ainda não está ativa.", "failed-precondition");
    fail(input.confirmed === true,
      "Confira o resumo com o lojista e confirme antes de publicar.", "failed-precondition");
    const requestId = key(input.requestId, "Operação");
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date(clock()));
    const orderInput = {
      serviceType: text(input.serviceType, 20) || "delivery",
      serviceDate: text(input.serviceDate, 10) || today,
      city: text(input.city, 120) || text(profile.city, 120) || "Aracruz",
      clientNeighborhood: text(input.clientNeighborhood, 120),
      client: text(input.client, 160),
      phone: text(input.phone, 160),
      clientStreet: text(input.clientStreet, 160),
      clientNumber: text(input.clientNumber, 160),
      clientReference: text(input.clientReference, 160),
      notes: text(input.notes, 500),
      selectedZone: text(input.selectedZone, 120),
      paymentMethod: text(input.paymentMethod, 40),
      bag: input.bag === true,
      bank: input.bank === true,
      fragile: input.fragile === true,
      importantNotes: input.importantNotes === true,
    };
    if (input.urgencyCents !== undefined) {
      fail(Number.isSafeInteger(input.urgencyCents) && input.urgencyCents >= 300,
        "O adicional de urgência mínimo é de R$ 3,00.", "invalid-argument");
      orderInput.urgencyCents = input.urgencyCents;
    }
    if (input.expectedFee !== undefined) {
      fail(typeof input.expectedFee === "number" && Number.isFinite(input.expectedFee),
        "Valor esperado inválido.", "invalid-argument");
      orderInput.expectedFee = input.expectedFee;
    }
    const result = await execute(auth, { action: "saveOrder", requestId, input: orderInput });
    return { ...result, requestId };
  }


  async function trackingMessage(auth, input = {}) {
    const { profile } = await approvedStore(auth);
    fail(typeof execute === "function", "Rastreio pelo chat ainda não está ativo.", "failed-precondition");
    const orderId = key(input.orderId, "Pedido");
    const order = await read(`orders/${orderId}`);
    fail(order && order.storeId === auth.uid, "Pedido não encontrado.", "not-found");
    fail(["open", "run"].includes(order.status), "Pedido sem rastreamento ativo.", "failed-precondition");
    const requestId = key(input.requestId || `chat-tracking-${orderId}`, "Operação");
    const result = await execute(auth, { action: "tracking", orderId, requestId, input: {} });
    fail(/^[a-f0-9]{64}$/.test(result.token || ""), "Não foi possível gerar o link.", "internal");
    const base = text(input.trackingBaseUrl, 200) || "https://www.expressentregas.com.br/rastreio/";
    fail(base.startsWith("https://"), "Endereço de rastreio inválido.", "invalid-argument");
    const link = base.split("#")[0] + "#track=" + result.token;
    const service = order.serviceType === "collection" ? "retirada" : "entrega";
    const storeName = result.storeDisplayName || profile.name || "nossa loja";
    const message = `Olá! Acompanhe a ${service} do pedido ${order.orderCode || orderId} da ${storeName}. ` +
      `Veja a etapa atual e a previsão de chegada quando estiver disponível.\n${link}`;
    const phone = String(order.phone || "").replace(/\D/g, "");
    const recipient = /^[1-9]\d9\d{8}$/.test(phone) ? "55" + phone
      : /^55[1-9]\d9\d{8}$/.test(phone) ? phone : "";
    const whatsappUrl = "https://wa.me/" + recipient + "?text=" + encodeURIComponent(message);
    return { orderId, orderCode: order.orderCode || orderId, trackingUrl: link, message, whatsappUrl };
  }

  const EVENT_MESSAGES = {
    saveOrder: "Pedido publicado, aguardando motoboy.",
    accept: "Motoboy aceitou a corrida.",
    picked: "Motoboy coletou o pedido.",
    finish: "Entrega concluída.",
    cancel: "Pedido cancelado.",
    "cancel-free": "Pedido cancelado.",
    "report-payment": "Pagamento informado.",
    "confirm-payment": "Pagamento confirmado.",
    "toggle-pay": "Pagamento atualizado.",
    arrived: "Motoboy chegou ao destino.",
    "favorite-declined": "Motoboy favorito recusou a oferta.",
    "favorite-expired": "Oferta ao motoboy favorito expirou.",
  };

  async function orderEvents(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const orderId = key(input.orderId, "Pedido");
    const order = await read(`orders/${orderId}`);
    fail(order && order.storeId === uid, "Pedido não encontrado.", "not-found");
    const since = input.since === undefined ? 0 : input.since;
    fail(Number.isSafeInteger(since) && since >= 0, "Marco de leitura inválido.", "invalid-argument");
    const snapshot = await db.ref("pushUpdates")
      .orderByChild("orderId").equalTo(orderId).once("value");
    const events = Object.entries(snapshot.val() || {})
      .map(([eventId, event]) => ({ eventId, ...event }))
      .filter(event => Array.isArray(event.recipients) && event.recipients.includes(uid))
      .filter(event => (event.createdAt || 0) > since)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      .map(event => ({
        eventId: event.eventId,
        action: event.action || null,
        status: event.status || null,
        message: EVENT_MESSAGES[event.action] || "Pedido atualizado.",
        createdAt: event.createdAt || null,
      }));
    return {
      orderId,
      orderCode: order.orderCode || null,
      status: order.status || null,
      events,
      lastEventAt: events.length ? events[events.length - 1].createdAt : since,
    };
  }

  return async function chatBridge(auth, data = {}) {
    const { action, input } = data || {};
    if (action === "pairStart") return pairStart(auth);
    if (action === "pairComplete") return pairComplete(input);
    if (action === "pairStatus") return pairStatus(auth);
    if (action === "pairRevoke") return pairRevoke(auth);
    const resolved = await resolveAuth(auth, input);
    if (action === "quote") return quote(resolved, input);
    if (action === "orderStatus") return orderStatus(resolved, input);
    if (action === "createOrder") return createOrder(resolved, input);
    if (action === "orderEvents") return orderEvents(resolved, input);
    if (action === "trackingMessage") return trackingMessage(resolved, input);
    throw new ChatBridgeError("invalid-argument", "Ação não suportada na ponte chat–app.");
  };
}

module.exports = { createChatBridge, ChatBridgeError };
