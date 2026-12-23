"use strict";

const { createHash } = require("node:crypto");
const City = require("./city-access");
const { findCity } = require("./cities");
const { completionDurations } = require("./durations");

const DAY = 86400000;
const DEFAULTS = Object.freeze({
  enabled: false, externalQuotes: false, maxDays: 30, maxAds: 8,
  estimateSeconds: 60, routeDailyLimit: 0,
  categories: ["Entrega de encomendas", "Retirada de mercadorias", "Transporte de documentos",
    "Pequenos volumes", "Compras e recolhas", "Serviços personalizados"]
});
const terminal = new Set(["completed", "cancelled", "refused"]);
const adStates = new Set(["active", "paused", "full", "cancelled", "closed"]);
const stageNames = {
  awaiting: "Aguardando confirmação", corrections: "Correção solicitada", confirmed: "Ordem confirmada",
  awaiting_pickup: "Aguardando retirada", to_pickup: "A caminho da retirada", picked: "Mercadoria retirada",
  to_destination: "A caminho do destino", completed: "Serviço concluído", cancelled: "Serviço cancelado", refused: "Ordem recusada"
};
const digest = value => createHash("sha256").update(value).digest("hex");
const config = state => ({ ...DEFAULTS, ...state.expressRoutes?.config });
const allowed = profile => !!profile && (!profile.accessStatus || profile.accessStatus === "approved");
const path = suffix => "expressRoutes/" + suffix;
const actions = new Set(["Settings", "Overview", "Publish", "AdStatus", "Contact", "ContactStatus", "Quote",
  "Bid", "BidDecision", "NewService", "Claim", "ServiceDecision", "Advance", "Privacy", "Position", "Estimate", "EstimateRoute", "Simulation"]);
const handles = action => typeof action === "string" && action.startsWith("express") && actions.has(action.slice(7));

function bounded(value, max, required, fail) {
  const clean = typeof value === "string" ? value.trim().replace(/[\u0000-\u001f\u007f]/g, " ") : "";
  fail(clean.length <= max && (!required || clean.length > 0), "Confira os campos obrigatórios e o tamanho dos textos.", "invalid-argument");
  return clean;
}

function integer(value, min, max, label, fail) {
  fail(Number.isSafeInteger(value) && value >= min && value <= max, label + " inválido.", "invalid-argument");
  return value;
}

function amount(value, fail) {
  const valid = typeof value === "number" && value >= 1 && value <= 20000 && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
  fail(valid, "Informe um valor válido em reais.", "invalid-argument");
  return Math.round(value * 100) / 100;
}

function when(value, fail) {
  fail(typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value), "Informe data e hora válidas.", "invalid-argument");
  const stamp = Date.parse(value + ":00-03:00");
  fail(Number.isFinite(stamp) && new Date(stamp - 10800000).toISOString().slice(0, 16) === value, "Data ou hora inválida.", "invalid-argument");
  return stamp;
}

function telephone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  const phone = digits.length <= 11 ? "55" + digits : digits;
  return /^55[1-9]\d[2-9]\d{7,8}$/.test(phone) ? phone : "";
}

function profilePhoto(profile) {
  try {
    const url = new URL(profile.photoUrl || profile.photoURL);
    return url.protocol === "https:" && !url.username && !url.password &&
      ["firebasestorage.googleapis.com", "lh3.googleusercontent.com"].includes(url.hostname) && url.href.length <= 1200 ? url.href : "";
  } catch { return ""; }
}

function notice(state, eventId, recipients, label, now, put, orderId) {
  if (!recipients.length) return;
  put(state, "pushUpdates/express_" + eventId, {
    action: "express-route", recipients: [...new Set(recipients)], label, createdAt: now, expiresAt: now + 300000,
    ...(orderId && { orderId })
  });
}

function acceptsOfferNotice(profile, preferences, pickupCities) {
  return preferences?.expressRouteOffers !== false && pickupCities.some(city => City.approvedIn(profile, city));
}

function offerPickupCities(state, ad) {
  const cities = City.cities(state);
  const stops = ad.direction === "out" ? [ad.originCity] : ad.direction === "back" ? [ad.destinationCity] : [ad.originCity, ad.destinationCity];
  return [...new Set(stops.map(name => findCity(cities, name)).filter(city => city?.enabled === true).map(city => city.id))];
}

function noticeOffer(state, id, ad, now, put) {
  const pickupCities = offerPickupCities(state, ad);
  if (!pickupCities.length) return;
  const recipients = Object.entries(state.profiles?.stores || {}).filter(([uid, profile]) =>
    acceptsOfferNotice(profile, state.pushPreferences?.[uid], pickupCities) &&
    (Object.keys(state.fcmTokens?.[uid] || {}).length || Object.keys(state.pushSubscriptions?.[uid] || {}).length)
  ).map(([uid]) => uid);
  if (!recipients.length) return;
  put(state, "pushUpdates/express_offer_" + id, {
    action: "express-route-offer", adId: id, recipients, createdAt: now,
    expiresAt: Math.min(ad.validUntil, now + 300000)
  });
}

function putAd(state, id, ad, now, put) {
  put(state, path("ads/" + id), ad);
  put(state, path("ownAds/" + ad.courierId + "/" + id), ad);
  const rating = state.ratingSummaries?.courier?.[ad.courierId];
  const { phoneConsent, ...projection } = ad;
  put(state, path("catalog/" + id), ad.status === "active" && ad.validUntil > now ?
    { ...projection, rating: { average: Number(rating?.average || 0), count: Number(rating?.count || 0) } } : null);
}

function putContact(state, id, contact, put) {
  put(state, path("contacts/" + id), contact);
  for (const uid of [contact.storeId, contact.courierId]) put(state, path("participantContacts/" + uid + "/" + id), contact);
}

function putService(state, id, service, put) {
  put(state, path("services/" + id), service);
  for (const uid of [service.storeId, service.courierId].filter(Boolean)) {
    const { inviteHash, phoneHash, ...projection } = service;
    put(state, path("participantServices/" + uid + "/" + id), projection);
  }
}

function putQuote(state, id, quote, put) {
  put(state, path("quotes/" + id), quote);
  put(state, path("storeQuotes/" + quote.storeId + "/" + id), quote);
  const { originCity, destinationCity, category, plannedAt, flexible, weight, dimensions } = quote;
  put(state, path("quoteBoard/" + id), quote.status === "open" ?
    { originCity, destinationCity, category, plannedAt, flexible, weight, dimensions, status: quote.status } : null);
}

function serviceFields(input, fail) {
  const required = key => bounded(input[key], 160, true, fail);
  const optional = (key, max) => bounded(input[key], max, false, fail);
  const flexible = input.flexible === true;
  const date = flexible ? optional("date", 10) : "";
  const plannedAt = when(flexible ? date + "T12:00" : input.plannedAt, fail);
  const weight = input.weight == null || input.weight === "" ? null : Number(input.weight);
  fail(weight === null || Number.isFinite(weight) && weight > 0 && weight <= 200,
    "Informe um peso aproximado válido.", "invalid-argument");
  return {
    originCity: required("originCity"), originAddress: required("originAddress"),
    destinationCity: required("destinationCity"), destinationAddress: required("destinationAddress"),
    category: required("category"), plannedAt, flexible, object: optional("object", 180),
    weight, dimensions: optional("dimensions", 80), notes: optional("notes", 420)
  };
}

function lookup(state, name, id, fail) {
  const value = state.expressRoutes?.[name]?.[id];
  fail(value, "Registro indisponível.", "not-found");
  return value;
}

function updateService(state, id, service, status, context, api, extra = {}) {
  const { now, uid, requestId } = context;
  Object.assign(service, extra, { status, updatedAt: now });
  service.milestones ||= {};
  service.milestones[status] = now;
  if (status === "picked" && service.estimate?.stage === "pickup") delete service.estimate;
  if (terminal.has(status)) {
    service.privacy = "none";
    delete service.inviteHash;
    delete service.phoneHash;
    api.put(state, path("live/" + id), null);
  }
  putService(state, id, service, api.put);
  const contact = service.contactId && state.expressRoutes?.contacts?.[service.contactId];
  if (contact && ["confirmed", "completed", "refused", "cancelled"].includes(status)) {
    contact.status = ({ confirmed: "agreed", completed: "completed", refused: "closed", cancelled: "closed" })[status];
    contact.updatedAt = now;
    putContact(state, service.contactId, contact, api.put);
  }
  notice(state, uid + "_" + requestId, [service.storeId, service.courierId].filter(target => target && target !== uid), stageNames[status], now, api.put, id);
}

function orderFromService(state, id, service, now) {
  const store = state.profiles.stores[service.storeId];
  const courier = state.profiles.couriers[service.courierId];
  return {
    expressService: true, orderCode: "EXP-" + id.slice(-8).toUpperCase(), schemaVersion: 2,
    serviceType: "delivery", serviceDate: new Date(service.plannedAt - 10800000).toISOString().slice(0, 10),
    status: "run", storeId: service.storeId, storeName: store.name, storeAddress: service.originAddress,
    storeCity: service.originCity, storeNeighborhood: service.originCity, operationCityId: City.cityForProfile(store),
    courierId: service.courierId, courierName: courier.name, created: service.createdAt, accepted: now,
    city: service.destinationCity, client: "DESTINO", clientStreet: service.destinationAddress, clientNumber: "",
    clientNeighborhood: service.destinationCity, neighborhood: service.destinationCity, address: service.destinationAddress,
    notes: [service.object, service.notes].filter(Boolean).join(" · "), fee: service.amount, agreedFee: service.amount,
    paymentMethod: service.paymentMethod || "pix", paid: false, revision: 0
  };
}

function apply(state, auth, who, action, input, context, api) {
  const { fail, key, put } = api;
  const field = (value, max = 120, required = true) => bounded(value, max, required, fail);
  const { uid, now, newId, requestId, token } = context;
  const admin = auth.token?.admin === true;
  const verb = action.slice(7);
  const cfg = config(state);
  const role = expected => fail(who?.role === expected && allowed(who), "Acesso restrito ao perfil autorizado.", "permission-denied");
  const feature = enabled => fail(enabled === true, "Esta função está desativada para novas solicitações.");
  const category = value => {
    const text = field(value, 80);
    fail(cfg.categories.includes(text), "Selecione um serviço da lista.", "invalid-argument");
    return text;
  };
  const limit = (scope, interval) => {
    const prior = state.expressRoutes?.limits?.[uid]?.[scope] || 0;
    fail(!prior || now - prior >= interval, "Espere alguns segundos antes de tentar novamente.", "resource-exhausted");
    put(state, path("limits/" + uid + "/" + scope), now);
  };

  if (verb === "Settings") {
    fail(admin, "Acesso de administrador geral necessário.", "permission-denied");
    fail(typeof input.enabled === "boolean" && typeof input.externalQuotes === "boolean", "Informe a situação dos módulos.", "invalid-argument");
    const categories = Array.isArray(input.categories) ? [...new Set(input.categories.map(item => field(item, 80)))] : [];
    fail(categories.length > 0 && categories.length <= 12, "Cadastre de uma a doze categorias.", "invalid-argument");
    put(state, path("config"), {
      enabled: input.enabled, externalQuotes: input.externalQuotes, categories,
      maxDays: integer(input.maxDays, 1, 90, "Validade máxima", fail),
      maxAds: integer(input.maxAds, 1, 30, "Limite de anúncios", fail),
      estimateSeconds: integer(input.estimateSeconds, 30, 900, "Intervalo de atualização", fail),
      routeDailyLimit: integer(input.routeDailyLimit, 0, 500, "Limite diário de trajetos", fail)
    });
    put(state, "adminEvents/" + uid + "_" + requestId, { action, actorUid: uid, at: now });
    return { ok: true };
  }

  if (verb === "Simulation") {
    role("store");
    return {
      simulated: true, orderCode: "SIM-RA01", stage: "A caminho da retirada",
      originCity: "Aracruz", destinationCity: "Linhares", amount: 42, window: "15h40–16h00"
    };
  }

  if (verb === "Overview") {
    fail(admin, "Acesso de administrador geral necessário.", "permission-denied");
    const ads = Object.entries(state.expressRoutes?.ads || {});
    const contacts = Object.values(state.expressRoutes?.contacts || {});
    const services = Object.entries(state.expressRoutes?.services || {});
    const cities = new Map();
    for (const contact of contacts) cities.set(contact.destinationCity, (cities.get(contact.destinationCity) || 0) + 1);
    return {
      config: cfg,
      ads: ads.sort(([, a], [, b]) => b.createdAt - a.createdAt).slice(0, 100).map(([id, ad]) => ({ id, ...ad })),
      services: services.sort(([, a], [, b]) => b.createdAt - a.createdAt).slice(0, 100)
        .map(([id, item]) => ({ id, status: item.status, originCity: item.originCity, destinationCity: item.destinationCity,
          amount: item.amount, occurrences: Number(state.orders?.[id]?.occurrenceCount || 0) })),
      totals: { published: ads.length, active: ads.filter(([, ad]) => ad.status === "active" && ad.validUntil > now).length,
        contacts: contacts.length, confirmed: services.filter(([, item]) => item.milestones?.confirmed).length,
        completed: services.filter(([, item]) => item.status === "completed").length, converted: contacts.filter(item => item.serviceId).length,
        declared: services.filter(([, item]) => item.milestones?.confirmed).reduce((total, [, item]) => total + item.amount, 0),
        cities: [...cities].sort((a, b) => b[1] - a[1]).slice(0, 10) }
    };
  }

  if (verb === "Publish") {
    role("courier"); feature(cfg.enabled); limit("publish", 2500);
    const id = input.id ? key(input.id) : newId;
    const previous = input.id ? lookup(state, "ads", id, fail) : null;
    if (previous) fail(previous.courierId === uid && !previous.moderated && ["active", "paused", "full"].includes(previous.status),
      "Este anúncio não pode ser editado.", "permission-denied");
    const count = Object.values(state.expressRoutes?.ownAds?.[uid] || {}).filter(item => !["expired", "cancelled", "closed"].includes(item.status) && item.validUntil > now).length;
    fail(previous || count < cfg.maxAds, "Você atingiu o limite de anúncios ativos ou pausados.");
    fail(input.phoneConsent === true && telephone(who.phone), "Autorize o contato comercial e confira o WhatsApp no cadastro.");
    const departure = when(input.departure, fail);
    const arrival = when(input.arrival, fail);
    const validUntil = when(input.validUntil, fail);
    const back = input.back ? when(input.back, fail) : 0;
    fail(departure >= now && departure <= now + cfg.maxDays * DAY && arrival > departure && arrival <= departure + 7 * DAY &&
      validUntil > now && validUntil <= departure && (!back || back >= arrival && back <= arrival + 14 * DAY),
    "Confira a ordem e a validade dos horários.", "invalid-argument");
    const direction = field(input.direction, 10);
    fail(["out", "back", "both"].includes(direction) && (direction === "out" || back), "Informe os dados da volta.", "invalid-argument");
    const services = Array.isArray(input.services) ? [...new Set(input.services.map(category))] : [];
    fail(services.length > 0, "Selecione pelo menos um serviço.", "invalid-argument");
    const pricing = field(input.pricing, 12);
    fail(["fixed", "from", "quote"].includes(pricing), "Modalidade de preço inválida.", "invalid-argument");
    const photo = input.photoConsent === true ? profilePhoto(who) : "";
    const ad = {
      courierId: uid, courierName: field(who.name, 100), phoneConsent: true, departure, arrival, validUntil, back, direction, services, pricing,
      price: pricing === "quote" ? 0 : amount(input.price, fail), originCity: field(input.originCity), destinationCity: field(input.destinationCity),
      intermediate: field(input.intermediate, 220, false), capacity: field(input.capacity, 120),
      dimensions: field(input.dimensions, 120, false), weight: field(input.weight, 45, false), notes: field(input.notes, 300, false),
      status: previous?.status || "active", createdAt: previous?.createdAt || now, updatedAt: now, ...(photo && { photo })
    };
    putAd(state, id, ad, now, put);
    if (!previous) noticeOffer(state, id, ad, now, put);
    return { id };
  }

  if (verb === "AdStatus") {
    const id = key(input.id);
    const ad = lookup(state, "ads", id, fail);
    fail(admin || who?.role === "courier" && ad.courierId === uid, "Anúncio de outro usuário.", "permission-denied");
    const status = input.status;
    fail(adStates.has(status), "Situação inválida.", "invalid-argument");
    if (admin) {
      fail(["active", "paused", "cancelled"].includes(status), "Escolha bloquear, liberar ou cancelar o anúncio.");
      if (status === "active") fail(cfg.enabled && ad.validUntil > now && ad.status === "paused" &&
        allowed(state.profiles?.couriers?.[ad.courierId]), "O anúncio não está disponível para liberação.");
      put(state, "adminEvents/" + uid + "_" + requestId, { action, actorUid: uid, adId: id, status, at: now });
    } else {
      fail(["active", "paused", "full"].includes(ad.status), "Este anúncio já terminou.");
      if (status === "active") {
        feature(cfg.enabled);
        fail(ad.validUntil > now && ad.phoneConsent && !ad.moderated, "O anúncio expirou ou está bloqueado.");
      }
    }
    putAd(state, id, { ...ad, status, updatedAt: now, ...(admin && { moderated: status !== "active" }) }, now, put);
    return { id };
  }

  if (verb === "Contact") {
    role("store"); feature(cfg.enabled);
    const adId = key(input.id);
    const ad = lookup(state, "ads", adId, fail);
    const courier = state.profiles?.couriers?.[ad.courierId];
    const phone = telephone(courier?.phone);
    fail(allowed(courier) && ad.phoneConsent && phone && ad.status === "active" && ad.validUntil > now, "Contato indisponível.");
    const id = digest(uid + "/" + adId).slice(0, 36);
    let record = state.expressRoutes?.contacts?.[id];
    if (!record) {
      limit("contact", 10000);
      record = {
        adId, storeId: uid, courierId: ad.courierId, courierName: ad.courierName, storeName: field(who.name, 100),
        originCity: ad.originCity, destinationCity: ad.destinationCity, departure: ad.departure,
        reference: "ROT-" + id.slice(0, 10).toUpperCase(), createdAt: now, status: "started"
      };
      const service = field(input.category, 80, false);
      if (ad.services.includes(service)) record.category = service;
      putContact(state, id, record, put);
      notice(state, uid + "_" + requestId, [ad.courierId], "Contato comercial iniciado", now, put);
    }
    return { id, reference: record.reference, phone, originCity: record.originCity, destinationCity: record.destinationCity, departure: record.departure };
  }

  if (verb === "ContactStatus") {
    const id = key(input.id);
    const contact = lookup(state, "contacts", id, fail);
    fail([contact.storeId, contact.courierId].includes(uid), "Contato de outro usuário.", "permission-denied");
    fail(!contact.serviceId && ["started", "negotiating", "agreed"].includes(contact.status) &&
      ["negotiating", "agreed", "closed"].includes(input.status), "Situação indisponível.");
    putContact(state, id, { ...contact, status: input.status, updatedAt: now }, put);
    return { id };
  }

  if (verb === "Quote") {
    role("store"); feature(cfg.externalQuotes); limit("quote", 5000);
    const fields = serviceFields(input, fail);
    category(fields.category);
    fail(fields.plannedAt + (fields.flexible ? 12 * 3600000 : 0) > now && fields.plannedAt <= now + 90 * DAY, "Informe uma data futura para o serviço.");
    const quote = { ...fields, storeId: uid, status: "open", createdAt: now };
    putQuote(state, newId, quote, put);
    return { id: newId };
  }

  if (verb === "Bid" || verb === "BidDecision") {
    const id = key(input.id);
    const quote = lookup(state, "quotes", id, fail);
    const open = quote.status === "open" && quote.plannedAt + (quote.flexible ? 12 * 3600000 : 0) > now;
    fail(open, "Cotação encerrada.");
    if (verb === "Bid") {
      role("courier"); feature(cfg.externalQuotes); limit("bid", 3000);
      const pickupAt = when(input.pickupAt, fail);
      const finishAt = when(input.finishAt, fail);
      const validUntil = when(input.validUntil, fail);
      fail(validUntil > now && pickupAt > now && validUntil <= pickupAt && finishAt >= pickupAt && pickupAt < now + 100 * DAY &&
        finishAt < pickupAt + 7 * DAY, "Confira os horários e a validade da proposta.");
      const bid = { name: field(who.name, 100), amount: amount(input.amount, fail), createdAt: now,
        pickupAt, finishAt, validUntil, conditions: field(input.conditions, 400, false), status: "pending" };
      quote.bids ||= {};
      fail(Object.hasOwn(quote.bids, uid) || Object.keys(quote.bids).length < 30, "Esta cotação atingiu o limite de propostas.");
      quote.bids[uid] = bid;
      put(state, path("courierBids/" + uid + "/" + id), bid);
      putQuote(state, id, quote, put);
      notice(state, uid + "_" + requestId, [quote.storeId], "Nova proposta de cotação", now, put);
      return { id };
    }
    role("store");
    fail(quote.storeId === uid, "Cotação de outra loja.", "permission-denied");
    const courierId = key(input.courierId);
    const bid = quote.bids?.[courierId];
    fail(bid?.status === "pending" && bid.validUntil > now, "Proposta indisponível.");
    fail(["accept", "decline"].includes(input.decision), "Escolha aceitar ou recusar.", "invalid-argument");
    if (input.decision === "decline") {
      bid.status = "declined";
      put(state, path("courierBids/" + courierId + "/" + id), bid);
      putQuote(state, id, quote, put);
      notice(state, uid + "_" + requestId, [courierId], "Proposta recusada", now, put);
      return { id };
    }
    fail(bid.amount === input.amount && bid.createdAt === input.bidAt && allowed(state.profiles?.couriers?.[courierId]), "A proposta mudou. Confira os dados.");
    for (const [courier, proposal] of Object.entries(quote.bids)) {
      if (proposal.status === "pending") proposal.status = courier === courierId ? "accepted" : "closed";
      put(state, path("courierBids/" + courier + "/" + id), proposal);
    }
    quote.status = "accepted";
    quote.serviceId = newId;
    putQuote(state, id, quote, put);
    const { bids, ...fields } = quote;
    const service = { ...fields, courierId, amount: bid.amount, quoteId: id, createdAt: now, plannedAt: bid.pickupAt,
      finishAt: bid.finishAt, conditions: bid.conditions, paymentMethod: "other", privacy: "none" };
    updateService(state, newId, service, "confirmed", context, api);
    return { id, serviceId: newId };
  }

  if (verb === "NewService") {
    role("courier"); feature(cfg.enabled); limit("service", 5000);
    const fields = serviceFields(input, fail);
    category(fields.category);
    fail(fields.plannedAt + (fields.flexible ? 12 * 3600000 : 0) > now && fields.plannedAt <= now + 90 * DAY, "Informe uma data futura para o serviço.");
    const contactId = input.contactId ? key(input.contactId) : "";
    const adId = input.adId ? key(input.adId) : "";
    const revise = input.reviseId ? key(input.reviseId) : "";
    const original = revise ? lookup(state, "services", revise, fail) : null;
    if (original) fail(original.courierId === uid && original.status === "corrections", "Ordem indisponível para correção.", "permission-denied");
    const contact = contactId ? lookup(state, "contacts", contactId, fail) : null;
    if (contact) fail(contact.courierId === uid && (!contact.serviceId || contact.serviceId === revise) && contact.status !== "closed",
      "Contato indisponível.", "permission-denied");
    const ad = adId ? lookup(state, "ads", adId, fail) : null;
    if (ad) fail(ad.courierId === uid, "Anúncio de outro motoboy.", "permission-denied");
    const storeId = original?.storeId || contact?.storeId || (input.storeId ? key(input.storeId) : "");
    if (storeId) fail(allowed(state.profiles?.stores?.[storeId]), "Código da loja indisponível.", "failed-precondition");
    const paymentMethod = field(input.paymentMethod, 15);
    fail(["pix", "cash", "card", "other"].includes(paymentMethod), "Selecione a forma de pagamento.", "invalid-argument");
    const finishAt = input.finishAt ? when(input.finishAt, fail) : 0;
    fail(!finishAt || finishAt >= fields.plannedAt && finishAt <= fields.plannedAt + 7 * DAY, "Previsão de conclusão inválida.");
    const service = {
      ...original, ...fields, courierId: uid, amount: amount(input.amount, fail), paymentMethod, finishAt, privacy: "none",
      createdAt: original?.createdAt || now, ...(storeId && { storeId }), ...(contact && { contactId, adId: contact.adId }),
      ...(ad && { adId }), courierName: field(who.name, 100)
    };
    const id = revise || newId;
    if (!storeId) {
      const phone = telephone(input.invitePhone);
      fail(phone, "Informe o WhatsApp da empresa para proteger o convite.", "invalid-argument");
      service.inviteHash = digest(token);
      service.phoneHash = digest(token + "/" + phone);
      service.inviteUntil = now + 7 * DAY;
      put(state, path("invites/" + service.inviteHash), id);
    }
    if (contact) putContact(state, contactId, { ...contact, serviceId: id, status: "created", updatedAt: now }, put);
    updateService(state, id, service, "awaiting", context, api);
    return { id, ...(!storeId && { invite: token }) };
  }

  if (verb === "Claim") {
    role("store"); limit("invite", 3000);
    const invite = field(input.token, 64);
    const hash = digest(invite);
    const id = state.expressRoutes?.invites?.[hash];
    const service = id && state.expressRoutes?.services?.[id];
    const phone = telephone(who.phone);
    fail(service?.status === "awaiting" && !service.storeId && service.inviteUntil > now && phone &&
      digest(invite + "/" + phone) === service.phoneHash, "Convite indisponível para esta conta.", "permission-denied");
    delete service.phoneHash;
    delete service.inviteHash;
    put(state, path("invites/" + hash), null);
    updateService(state, id, service, "awaiting", context, api, { storeId: uid });
    return { id };
  }

  const id = key(input.id);
  const service = lookup(state, "services", id, fail);
  fail([service.storeId, service.courierId].includes(uid), "Ordem de outro usuário.", "permission-denied");
  const courier = who?.role === "courier" && service.courierId === uid;
  const currentOrder = state.orders?.[id];

  if (verb === "ServiceDecision") {
    fail(who?.role === "store" && service.storeId === uid && service.status === "awaiting", "Aguardando decisão da loja.", "permission-denied");
    fail(["confirmed", "refused", "corrections"].includes(input.status), "Decisão inválida.", "invalid-argument");
    const correction = input.status === "corrections" ? field(input.reason, 300) : "";
    updateService(state, id, service, input.status, context, api, { correction });
    return { id };
  }
  if (verb === "Advance") {
    const stage = input.status;
    if (stage === "cancelled") {
      fail(!terminal.has(service.status) && !currentOrder?.picked, "Use a Central de Ocorrências se a mercadoria já foi retirada.");
      if (service.inviteHash) put(state, path("invites/" + service.inviteHash), null);
      if (currentOrder?.status === "run") api.commit(state, id, { ...currentOrder, status: "cancelled", cancelledAt: now,
        cancelledBy: uid, cancellationReason: "Cancelado no Express Rotas", location: null }, currentOrder, now, uid, action, requestId);
      else updateService(state, id, service, "cancelled", context, api);
      return { id };
    }
    fail(courier && allowed(state.profiles?.stores?.[service.storeId]), "Ação do motoboy responsável.", "permission-denied");
    const next = ({ confirmed: "awaiting_pickup", awaiting_pickup: "to_pickup", to_pickup: "picked", picked: "to_destination", to_destination: "completed" })[service.status];
    fail(stage && stage === next, "Conclua a etapa anterior primeiro.");
    if (stage === "awaiting_pickup") {
      fail(!currentOrder && api.courierSlots(state, uid, id).length < 2 &&
        !api.courierSlots(state, uid, id).some(([, item]) => item.kind === "route"), "Já há corridas em execução suficientes.");
      const order = orderFromService(state, id, service, now);
      api.commit(state, id, order, null, now, uid, action, requestId);
    } else {
      fail(currentOrder?.status === "run", "A ordem ainda não está em execução.");
      if (stage === "picked") api.commit(state, id, { ...currentOrder, picked: now }, currentOrder, now, uid, action, requestId);
      if (stage === "completed") {
        const done = { ...currentOrder, status: "done", completed: now, ...completionDurations(currentOrder, now),
          paid: false, paymentStatus: "pending", paymentSchemaVersion: 2, location: null, ...(who.pix && { paymentPix: { ...who.pix } }) };
        api.commit(state, id, done, currentOrder, now, uid, action, requestId);
      }
    }
    if (service.status !== stage) updateService(state, id, service, stage, context, api);
    return { id };
  }

  fail(courier && currentOrder?.status === "run", "A ordem precisa estar em execução e pertencer a você.", "permission-denied");
  if (verb === "Privacy") {
    fail(["none", "estimate", "live"].includes(input.mode), "Escolha um modo de localização.", "invalid-argument");
    fail(input.mode === "none" || input.confirmed === true, "Confirme a autorização para esta ordem.");
    service.privacy = input.mode;
    service.consentAt = now;
    if (input.mode !== "live") put(state, path("live/" + id), null);
    if (input.mode === "none" && service.estimate?.source === "route") delete service.estimate;
    putService(state, id, service, put);
    return { id };
  }
  if (verb === "Position") {
    fail(service.privacy === "live", "Compartilhamento desativado.", "permission-denied");
    const { lat, lng, accuracy } = input;
    fail(Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180 &&
      Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 250, "Posição indisponível ou imprecisa.", "invalid-argument");
    limit("position", 8000);
    put(state, path("live/" + id), { lat, lng, updatedAt: now, expiresAt: now + 300000 });
    return { id };
  }
  const route = verb === "EstimateRoute";
  fail(route || verb === "Estimate", "Ação inválida.", "invalid-argument");
  fail(!service.estimate || now - service.estimate.updatedAt >= cfg.estimateSeconds * 1000, "Aguarde antes de atualizar a previsão.", "resource-exhausted");
  const trusted = context.trustedIhub;
  if (route) fail(trusted?.provider === "express-route-estimate" && trusted.id === id && service.consentAt === trusted.consentAt &&
    ["estimate", "live"].includes(service.privacy) && Boolean(currentOrder.picked) === trusted.picked,
  "A etapa ou a autorização mudou. Confira a ordem.", "permission-denied");
  const minutes = integer(route ? Math.ceil(trusted.seconds / 60) : input.minutes, 0, 1440, "Tempo previsto", fail);
  const margin = integer(route ? Math.min(30, Math.max(8, Math.ceil(minutes * 0.3))) : input.margin, 5, 120, "Margem da previsão", fail);
  const previous = service.estimate;
  const startAt = now + minutes * 60000;
  service.estimate = { startAt, endAt: startAt + margin * 60000, updatedAt: now, source: route ? "route" : "manual",
    stage: currentOrder.picked ? "destination" : "pickup",
    ...(route && Number.isInteger(trusted.meters) && trusted.meters >= 0 && { meters: trusted.meters }) };
  putService(state, id, service, put);
  if (!previous || Math.abs(previous.startAt - startAt) >= 15 * 60000) notice(state, uid + "_" + requestId, [service.storeId], "Previsão da ordem atualizada", now, put, id);
  return { id };
}

function syncOrder(state, id, order, previous, now, uid, requestId, api) {
  const service = order.expressService && state.expressRoutes?.services?.[id];
  if (!service) return;
  const status = order.status === "done" && previous?.status !== "done" ? "completed" :
    order.status === "cancelled" && previous?.status !== "cancelled" ? "cancelled" :
    order.picked && !previous?.picked ? "picked" : "";
  if (status) updateService(state, id, service, status, { now, uid, requestId }, api);
}

function expire(state, now, put) {
  let changed = false;
  for (const [id, ad] of Object.entries(state.expressRoutes?.ads || {})) {
    if (!["active", "paused", "full"].includes(ad.status)) continue;
    if (ad.validUntil <= now) {
      putAd(state, id, { ...ad, status: "expired", updatedAt: now }, now, put);
      changed = true;
    } else if (ad.status === "active" && !allowed(state.profiles?.couriers?.[ad.courierId])) {
      putAd(state, id, { ...ad, status: "paused", moderated: true, updatedAt: now }, now, put);
      changed = true;
    } else if (ad.status === "active" && ad.validUntil <= now + 3600000 && !ad.expiryNoticeAt) {
      putAd(state, id, { ...ad, expiryNoticeAt: now }, now, put);
      notice(state, "expiry_" + id, [ad.courierId], "Seu anúncio vence em até uma hora", now, put);
      changed = true;
    }
  }
  for (const [id, position] of Object.entries(state.expressRoutes?.live || {})) if (position.expiresAt <= now) {
    put(state, path("live/" + id), null);
    changed = true;
  }
  for (const [id, service] of Object.entries(state.expressRoutes?.services || {})) if (service.inviteHash && service.inviteUntil <= now) {
    put(state, path("invites/" + service.inviteHash), null);
    delete service.inviteHash;
    delete service.phoneHash;
    putService(state, id, service, put);
    changed = true;
  }
  return changed ? state : undefined;
}

module.exports = { config, handles, apply, syncOrder, expire, acceptsOfferNotice, offerPickupCities };
