"use strict";

const { createHash, randomUUID } = require("node:crypto");
const https = require("node:https");
const { accessAllowed, DomainError, reconcilePlatformDispatch } = require("./domain");
const City = require("./city-access");
const Tariffs = require("./tariffs");
const defaults = require("./default-rates.json");

const GATEWAY = "https://gateway-partners.anota.ai";
const ORDERS = "/api-old/partnerauth/v2";
const STAGES = new Map([[-2, "scheduled"], [0, "received"], [1, "preparing"], [2, "ready"], [3, "completed"], [4, "cancelled"], [5, "cancelled"], [6, "cancel_requested"]]);
const TERMINAL = new Set(["completed", "cancelled"]);
const CALLABLE = new Set(["preparing", "ready"]);
const validId = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const validPage = value => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
const field = (value, max = 120) => ["string", "number"].includes(typeof value) ? String(value).trim().slice(0, max) : "";
const hash = value => createHash("sha256").update(value).digest("hex");
const sourceKey = (page, id) => "anota-" + hash(JSON.stringify([page, id]));
const fail = (condition, message, code = "failed-precondition") => {
  if (!condition) throw new DomainError(code, message);
};

function anotaRequest(url, options) {
  if (options.method === "POST") return fetch(url, options);
  // Node fetch removes Content-Length from a GET; the Anota.ai gateway requires 0.
  return new Promise((resolve, reject) => {
    const request = https.get(url, options, response => {
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) request.destroy(new Error("Resposta Anota.ai muito grande."));
        else chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () => resolve({
        status: response.statusCode, ok: response.statusCode >= 200 && response.statusCode < 300,
        json: async () => JSON.parse(Buffer.concat(chunks).toString("utf8"))
      }));
    });
    request.on("error", reject);
  });
}

function createClient(credentials, fetcher = anotaRequest, clock = Date.now) {
  let cached, inFlight, retryAt = 0;
  async function accessToken() {
    if (cached?.expiresAt > clock()) return cached.token;
    if (inFlight) return inFlight;
    fail(retryAt <= clock(), "Autenticação do Anota.ai temporariamente indisponível.", "unavailable");
    const { client_id, client_secret } = credentials() || {};
    fail(client_id && client_secret, "Configure as credenciais do parceiro Anota.ai no servidor.");
    inFlight = (async () => {
      const response = await fetcher(GATEWAY + "/integ/integ-oauth-api/oauth-client/token", {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "express-entregas" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id, client_secret }),
        signal: AbortSignal.timeout(8000)
      });
      fail(response.ok, "O Anota.ai não autorizou as credenciais do parceiro.", "unavailable");
      const { accessToken: token, expiresIn } = await response.json();
      fail(typeof token === "string" && token.length && Number(expiresIn) > 0, "Resposta OAuth inválida do Anota.ai.", "unavailable");
      cached = { token, expiresAt: clock() + Math.max(1000, Math.min(3600, Number(expiresIn)) * 1000 - 30000) };
      return token;
    })();
    try { return await inFlight; }
    catch (error) { retryAt = clock() + 30000; throw error; }
    finally { inFlight = null; }
  }

  async function request(page, path, retry = true) {
    const token = await accessToken();
    const response = await fetcher(GATEWAY + ORDERS + path, {
      redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { Authorization: "Bearer " + token, "x-page-id": page, "User-Agent": "express-entregas", "Content-Length": "0" }
    });
    if (response.status === 401 && retry) {
      if (cached?.token === token) cached = null;
      return request(page, path, false);
    }
    fail(response.ok, response.status === 403 ? "Confirme o vínculo da unidade no Portal de Integração do Anota.ai." :
      "Serviço de pedidos do Anota.ai indisponível. Tente novamente.", response.status === 403 ? "permission-denied" : "unavailable");
    const result = await response.json();
    fail(result?.success === true && result.info && typeof result.info === "object", "Resposta de pedidos inválida do Anota.ai.", "unavailable");
    return result.info;
  }

  async function list(page, cancelled = false) {
    const docs = [];
    for (let currentpage = 1; currentpage <= 8; currentpage++) {
      const params = new URLSearchParams({ excludeIfood: "1", currentpage: String(currentpage) });
      if (cancelled) params.set("cancelled", "1");
      const result = await request(page, "/ping/list?" + params);
      fail(Array.isArray(result.docs), "Listagem inválida do Anota.ai.", "unavailable");
      docs.push(...result.docs);
      const size = Number(result.limit) || 100;
      if (!result.docs.length || (Number.isFinite(Number(result.count)) ? docs.length >= Number(result.count) : result.docs.length < size)) break;
    }
    return docs;
  }

  return { list, detail: (page, id) => request(page, "/ping/get/" + encodeURIComponent(id)) };
}

function reading(raw, pageId, previous, now) {
  const id = raw?._id || raw?.id;
  const stage = raw?.check == null ? undefined : STAGES.get(Number(raw.check));
  if (!validId(id) || !stage || raw.ifood_id || (raw.salesChannel && field(raw.salesChannel).toLowerCase() !== "anotaai")) return null;
  const version = Date.parse(raw.updatedAt || raw.createdAt);
  const prior = previous?.externalOrder;
  if (prior && ((prior.version || 0) > (Number.isFinite(version) ? version : 0) ||
    prior.stage === "cancelled" && stage !== "cancelled" || prior.stage === "completed" && !TERMINAL.has(stage))) return null;
  const type = field(raw.type);
  const fulfillment = type === "DELIVERY" ? "merchant" : ["TAKE", "LOCAL"].includes(type) ? "pickup" : prior?.fulfillment || "unknown";
  const stageAt = prior?.stage === stage ? prior.stageAt : Number.isFinite(version) ? version : now;
  const record = {
    orderCode: field(raw.shortReference, 40) || previous?.orderCode || "ANOTA-" + id.slice(-6).toUpperCase(),
    created: previous?.created || Date.parse(raw.createdAt) || stageAt,
    updatedAt: now,
    externalOrder: { ...prior, id, provider: "anota", merchantId: pageId, stage, stageAt, fulfillment, version: Number.isFinite(version) ? version : 0 }
  };
  if (previous && record.orderCode === previous.orderCode && JSON.stringify(prior) === JSON.stringify(record.externalOrder)) return null;
  return record;
}

function deliveryFields(raw, now, collection = "none", due) {
  const address = raw.deliveryAddress || {};
  const customer = raw.customer || {};
  fail(["none", "money", "pix", "card"].includes(collection), "Selecione a forma de cobrança.", "invalid-argument");
  const amount = Number(due);
  if (collection !== "none") fail(Number.isFinite(amount) && amount > 0 && amount <= 10000 && Math.abs(Math.round(amount * 100) - amount * 100) < 0.00001,
    "Informe o valor a receber do cliente.", "invalid-argument");
  const observation = field(raw.observation, 400);
  const instruction = collection === "none" ? "" : "Receber " + amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) +
    " em " + { money: "dinheiro", pix: "Pix", card: "cartão" }[collection];
  return {
    serviceType: "delivery", serviceDate: Tariffs.toInput(now).slice(0, 10), client: field(customer.name, 160), phone: field(customer.phone, 160),
    clientStreet: field(address.streetName, 160), clientNumber: field(address.streetNumber, 160), clientNeighborhood: field(address.neighborhood),
    city: field(address.city), clientReference: [address.complement, address.reference].map(value => field(value)).filter(Boolean).join(" · ").slice(0, 160),
    notes: [instruction, observation].filter(Boolean).join(" · ").slice(0, 500),
    paymentMethod: collection === "none" ? "pix" : collection, importantNotes: Boolean(instruction || observation)
  };
}

function createAnotaIntegration(db, execute, credentials, { fetcher = anotaRequest, clock = Date.now } = {}) {
  const client = createClient(credentials, fetcher, clock);
  const partnerConfigured = () => {
    const auth = credentials();
    return Boolean(auth?.client_id && auth?.client_secret);
  };
  const read = async path => (await db.ref(path).get()).val();
  const leaseEnd = connection => connection.leaseUntil ?? (connection.leaseId ? connection.nextPollAt : 0);
  const storeFor = async uid => {
    const profile = await read("profiles/stores/" + uid);
    fail(accessAllowed(profile), "Acesso de lojista necessário.", "permission-denied");
    return profile;
  };

  async function syncStore(uid, expectedPage, propagate = false) {
    const leaseId = randomUUID();
    const linkPath = "anota/connections/" + uid;
    const link = db.ref(linkPath);
    const now = clock();
    const claim = await link.transaction(current => {
      if (current === null) return null; // The SDK can start with an empty local cache and retry with server data.
      if (current.pageId !== expectedPage || (!propagate && !current.verifiedAt) ||
          leaseEnd(current) > now || (current.verifiedAt && current.nextPollAt > now)) return;
      const leaseUntil = now + 300000;
      return { ...current, leaseId, leaseUntil, ...(current.verifiedAt && { nextPollAt: leaseUntil }) };
    }, undefined, false);
    if (!claim.committed || claim.snapshot.val()?.leaseId !== leaseId) return false;

    try {
      await storeFor(uid);
      const [active, cancelled] = await Promise.all([client.list(expectedPage), client.list(expectedPage, true)]);
      const previous = await read("anota/orders/" + uid) || {};
      const candidates = new Map();
      for (const item of [...active, ...cancelled]) {
        const id = item?._id || item?.id;
        const last = candidates.get(id);
        if (validId(id) && (!last || Number(item.check) === 4 || Date.parse(item.updatedAt) > Date.parse(last.updatedAt))) candidates.set(id, item);
      }
      const details = [...candidates.values()].filter(item => {
        const old = previous[sourceKey(expectedPage, item._id || item.id)]?.externalOrder;
        return !item.type && CALLABLE.has(STAGES.get(Number(item.check))) && (!old || old.fulfillment === "unknown" || old.stage !== STAGES.get(Number(item.check)));
      }).slice(0, 30);
      for (let start = 0; start < details.length; start += 6) {
        await Promise.all(details.slice(start, start + 6).map(async item => {
          const id = item._id || item.id;
          try {
            const full = await client.detail(expectedPage, id);
            if ((full._id || full.id) === id) candidates.set(id, { ...item, ...full });
          } catch { /* Details are retried in the next cycle. */ }
        }));
      }
      // A current delivery can have been published on the previous calendar day.
      const carried = Object.values(previous).map(record => record.externalOrder).filter(order =>
        order?.dispatchId && !TERMINAL.has(order.stage) && !candidates.has(order.id)).slice(0, 10);
      await Promise.all(carried.map(async order => {
        try {
          const full = await client.detail(expectedPage, order.id);
          if ((full._id || full.id) === order.id) candidates.set(order.id, full);
        } catch { /* Absence in the listing does not cancel a delivery. */ }
      }));

      const updated = clock();
      const synced = await db.ref().transaction(root => {
        if (root === null) return null;
        const current = root.anota?.connections?.[uid];
        if (current?.pageId !== expectedPage || current.leaseId !== leaseId || !accessAllowed(root.profiles?.stores?.[uid])) return;
        let state = root;
        state.anota.orders ||= {};
        state.anota.orders[uid] ||= {};
        for (const [id, raw] of candidates) {
          const key = sourceKey(expectedPage, id);
          const old = state.anota.orders?.[uid]?.[key];
          const record = reading(raw, expectedPage, old, updated);
          if (!record) continue;
          state.anota.orders[uid][key] = record;
          state = reconcilePlatformDispatch(state, uid, key, updated, "anota") || state;
          const external = record.externalOrder;
          const fresh = Math.abs(updated - external.stageAt) <= 5 * 60000;
          const alert = fresh && (external.stage === "received" && !old ||
            external.stage === "ready" && external.fulfillment === "merchant" && !external.dispatchId &&
            (old?.externalOrder?.stage !== "ready" || old.externalOrder.fulfillment !== "merchant"));
          if (alert) {
            state.pushUpdates ||= {};
            state.pushUpdates["platform_" + key + "_" + external.stage] ||= {
              action: "platform-order", provider: "anota", stage: external.stage, sourceKey: key,
              recipients: [uid], createdAt: updated, expiresAt: updated + 300000
            };
          }
        }
        const connection = state.anota.connections[uid];
        delete connection.leaseId;
        delete connection.leaseUntil;
        connection.verifiedAt ||= updated;
        connection.nextPollAt = updated + 35000;
        state.anota.status[uid] = { status: "connected", lastSyncAt: updated };
        return state;
      }, undefined, false);
      return synced.committed && synced.snapshot.val()?.anota?.status?.[uid]?.lastSyncAt === updated;
    } catch (error) {
      await db.ref("anota").transaction(current => {
        if (current === null) return null;
        const running = current.connections?.[uid];
        if (running?.leaseId !== leaseId) return;
        delete running.leaseId;
        delete running.leaseUntil;
        if (running.verifiedAt) running.nextPollAt = clock() + 60000;
        else delete running.nextPollAt;
        const previous = current.status[uid];
        current.status[uid] = { status: "sync_error", ...(previous?.lastSyncAt && { lastSyncAt: previous.lastSyncAt }) };
        return current;
      }, undefined, false);
      if (propagate) throw error;
      return false;
    }
  }

  async function call(auth, input = {}) {
    fail(auth?.uid, "Entre na sua conta.", "unauthenticated");
    const { action } = input;
    if (["listLinks", "link"].includes(action)) {
      fail(auth.token?.admin === true, "Acesso administrativo necessário.", "permission-denied");
      if (action === "listLinks") {
        const [status, connections] = await Promise.all([read("anota/status"), read("anota/connections")]);
        return { partnerConfigured: partnerConfigured(), links: Object.entries(status || {}).map(([storeUid, info]) =>
          ({ storeUid, ...info, pageId: connections?.[storeUid]?.pageId || "" })) };
      }
      const pageId = field(input.pageId).toLowerCase();
      const uid = input.storeUid;
      fail(validId(uid) && validPage(pageId), "Selecione uma loja e informe o identificador da unidade Anota.ai.", "invalid-argument");
      fail(partnerConfigured(), "Configure as credenciais do parceiro Anota.ai primeiro.");
      await storeFor(uid);
      const requestedAt = clock();
      const result = await db.ref("anota").transaction(current => {
        const state = current || {};
        const previous = state.connections?.[uid];
        if ((state.pages?.[pageId] && state.pages[pageId] !== uid) ||
            (previous && previous.pageId !== pageId && (previous.verifiedAt || leaseEnd(previous) > requestedAt))) return;
        state.pages ||= {};
        state.connections ||= {};
        state.status ||= {};
        if (previous && previous.pageId !== pageId) {
          delete state.pages[previous.pageId];
          delete state.connections[uid];
        }
        state.pages[pageId] = uid;
        state.connections[uid] ||= { storeUid: uid, pageId };
        state.status[uid] ||= { status: "pending" };
        return state;
      }, undefined, false);
      fail(result.committed, "Esta unidade já pertence a outra loja ou a loja já tem um vínculo.");
      await syncStore(uid, pageId, true);
      return { status: await read("anota/status/" + uid) };
    }

    const uid = auth.uid;
    const store = await storeFor(uid);
    if (action === "request") {
      await db.ref("anota/status/" + uid).transaction(current => current || { status: "requested", requestedAt: clock() });
      return { ok: true };
    }
    fail(action === "details" || action === "dispatch", "Ação inválida.", "invalid-argument");
    const key = input.sourceKey;
    fail(typeof key === "string" && /^anota-[a-f0-9]{64}$/.test(key), "Pedido inválido.", "invalid-argument");
    const [link, record] = await Promise.all([read("anota/connections/" + uid), read("anota/orders/" + uid + "/" + key)]);
    const order = record?.externalOrder;
    fail(link?.verifiedAt && order?.merchantId === link.pageId && validId(order.id),
      "Pedido Anota.ai não vinculado a esta loja.", "permission-denied");
    if (action === "dispatch" && order.dispatchId) return { orderId: order.dispatchId, mode: "live", already: true };
    const raw = await client.detail(link.pageId, order.id);
    fail((raw._id || raw.id) === order.id && !raw.ifood_id && (!raw.salesChannel || field(raw.salesChannel).toLowerCase() === "anotaai"),
      "O Anota.ai não confirmou este pedido para a unidade.");
    const now = clock();
    const fields = deliveryFields(raw, now, action === "dispatch" ? input.collection : "none", input.due);
    const operation = City.cityForProfile(store);
    const [config, proposals] = await Promise.all([read("config"), read("cityTariffProposals/" + operation)]);
    const cityState = { config: config || {}, cityTariffProposals: { [operation]: proposals || {} } };
    const stage = STAGES.get(Number(raw.check));
    const detailVersion = Date.parse(raw.updatedAt || raw.createdAt);
    const aligned = stage === order.stage && (!Number.isFinite(detailVersion) || detailVersion === order.version);
    const reason = order.dispatchId ? "Motoboy já solicitado." : raw.type !== "DELIVERY" ? "Pedido de retirada ou consumo no local." :
      !CALLABLE.has(stage) ? "A chamada fica disponível a partir do preparo." :
      !aligned ? "O pedido mudou no Anota.ai. Aguarde a próxima sincronização." :
      !store.address || !fields.client || !fields.clientStreet || !fields.clientNumber || !fields.clientNeighborhood || !fields.city ? "Confira o endereço de coleta e o endereço completo do cliente." :
      !City.cities(cityState)[operation]?.enabled || !City.resolveDestination(cityState, operation, fields.city) ? "O destino não está habilitado para esta loja." : "";
    const rates = City.activeRates(cityState, operation, now) || Tariffs.resolve(config, now, defaults);
    const rain = Tariffs.rain(config, now);
    const zones = reason ? [] : Object.keys(rates.zones || {}).map(zone => ({
      zone,
      fee: Tariffs.price({ ...fields, paymentMethod: "pix", selectedZone: zone }, rates, rain, now).fee,
      cardFee: Tariffs.price({ ...fields, paymentMethod: "card", selectedZone: zone }, rates, rain, now).fee
    }));
    const preview = hash(JSON.stringify([order.version, order.stage, store.address, deliveryFields(raw, now), Number(raw.total) || null]));
    if (action === "details") return {
      fields, zones, canDispatch: !reason, dispatchNote: reason, orderCode: record.orderCode, pickup: store.address || "",
      total: Number(raw.total) > 0 ? Number(raw.total) : null, preview
    };
    fail(!reason, reason);
    fail(input.preview === preview && input.confirmed === true && ["none", "money", "pix", "card"].includes(input.collection),
      "Confira novamente os dados e a cobrança antes de chamar.");
    return execute(auth, { action: "dispatchAnotaOrder", requestId: randomUUID(), input: { key, zone: input.zone, fee: input.fee, ...(input.urgencyCents !== undefined && { urgencyCents: input.urgencyCents }) } },
      { provider: "anota", mode: "live", key, id: order.id, merchantId: link.pageId,
        stageAt: order.stageAt, version: order.version, fields, pickup: store.address });
  }

  call.poll = async () => {
    const due = await db.ref("anota/connections").orderByChild("nextPollAt").startAt(1).endAt(clock()).limitToFirst(24).get();
    const entries = Object.entries(due.val() || {}).filter(([, link]) => link.verifiedAt);
    for (let start = 0; start < entries.length; start += 4) {
      await Promise.all(entries.slice(start, start + 4).map(([uid, link]) => syncStore(uid, link.pageId)));
    }
  };
  return call;
}

module.exports = { createAnotaIntegration, createClient, reading, deliveryFields, sourceKey };
