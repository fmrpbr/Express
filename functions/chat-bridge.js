"use strict";

// Ponte chat–app (fase 1, somente leitura).
// Cota corridas e consulta pedidos da própria loja, sem criar nem alterar nada.
// A criação de pedidos (fase 2) reaproveitará o orderCommand com requestId.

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

function createChatBridge(db, clock = Date.now) {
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

  return async function chatBridge(auth, data = {}) {
    const { action, input } = data || {};
    if (action === "quote") return quote(auth, input);
    if (action === "orderStatus") return orderStatus(auth, input);
    throw new ChatBridgeError("invalid-argument", "Ação não suportada nesta fase (somente leitura).");
  };
}

module.exports = { createChatBridge, ChatBridgeError };
