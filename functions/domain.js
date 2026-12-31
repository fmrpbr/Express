"use strict";

const FIVE_MINUTES = 300000;
const NO_ACCEPTANCE_MS = 15 * 60000;
const { paymentState, normalizePix } = require("./payments");
const { completionDurations } = require("./durations");
const Tariffs = require("./tariffs");
const Logistics = require("./logistics");
const Offers = require("./offer-distribution");
const Records = require("./records");
const ExternalIntegrations = require("./external-integrations");
const ExpressRoutes = require("./express-routes");
const City = require("./city-access");
const AdminDeletion = require("./admin-deletion");
const { registrationReceipt } = require("./legal-acceptance");
const { normalizeLegal, normalizeCourierDocuments } = require("./legal-document");
const { normalizeVehicle, trackingIdentification } = require("./courier-vehicle");
const StoreBrand = require("./store-tracking-brand");
class DomainError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (condition, message, code = "failed-precondition") => {
  if (!condition) throw new DomainError(code, message);
};
function key(value, label = "Identificador") {
  fail(typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value), `${label} inválido.`, "invalid-argument");
  return value;
}
function text(value, max = 160, required = false) {
  fail(typeof value === "string" && value.length <= max && (!required || value.trim().length > 0), "Texto inválido.", "invalid-argument");
  return value.trim().toLocaleUpperCase("pt-BR");
}
const money = value => {
  const amount = value;
  fail(typeof amount === "number" && Number.isFinite(amount) && Math.round(amount * 100) >= 1 && amount <= 10000, "Valor inválido.", "invalid-argument");
  return Math.round(amount * 100) / 100;
};
const ManualCustomers = require("./manual-customers");
function priceWithUrgency(priced, cents = 0) {
  fail(Number.isSafeInteger(cents) && (cents === 0 || cents >= 300),
    "Informe um adicional de urgência de pelo menos R$ 3,00.", "invalid-argument");
  if (!cents) return priced;
  const total = Math.round(priced.fee * 100) + cents;
  fail(Number.isSafeInteger(total) && total <= 1000000, "Valor total da corrida inválido.", "invalid-argument");
  return { fee: total / 100, snapshot: { ...priced.snapshot, baseFee: priced.fee, urgencyFee: cents / 100, fee: total / 100 } };
}
function profile(state, uid) {
  if (state.profiles?.stores?.[uid]) return { ...state.profiles.stores[uid], role: "store" };
  if (state.profiles?.couriers?.[uid]) return { ...state.profiles.couriers[uid], role: "courier" };
  return null;
}
function put(state, path, value) {
  const parts = path.split("/");
  const leaf = parts.pop();
  let node = state;
  for (const part of parts) node = node[part] ||= {};
  if (value === null) delete node[leaf]; else node[leaf] = value;
}
const accessAllowed = entry => !!entry && (!entry.accessStatus || entry.accessStatus === "approved");
function publicOrder(order) {
  const result = {};
  for (const field of ["orderCode", "status", "serviceType", "serviceDate", "city", "clientNeighborhood", "neighborhood", "selectedZone", "fee", "urgencyFee", "created", "updatedAt", "revision", "fragile", "importantNotes", "kind", "deliveryCount", "completedStops", "routeValues", "priorityUntil", "roundtripSchema", "legNumber", "roundtripTotalFee", "offerCreatedAt"])
    if (order[field] !== undefined) result[field] = order[field];
  for (const field of ["storeName", "storeNeighborhood"]) {
    if (order[field]) result[field] = order[field];
  }
  return result;
}
function eligibleOrder(order, now) {
  return !!order && ["open", "cotacao", "route_open", "return_priority"].includes(order.status) && (!order.expiresAt || order.expiresAt > now);
}
const COURIER_CAPACITY = 2;
function courierSlots(state, uid, excludeId) {
  return Object.entries(state.orders || {}).filter(([id, o]) => id !== excludeId &&
    !o.routeId && o.courierId === uid && (o.status === "run" || o.status === "cotacao_aceita" || (o.status === "open" && o.assignedCourierId === uid)));
}
function courierLoad(state,uid,excludeId){return courierSlots(state,uid,excludeId).reduce((sum,[,o])=>sum+(o.kind==='route'?COURIER_CAPACITY:1),0);}
function canTakeOrder(state,uid,order,excludeId){const load=courierLoad(state,uid,excludeId);const city=City.cityForOrder(order);return City.courierCity(state,uid)===city&&City.approvedIn(state.profiles?.couriers?.[uid],city)&&state.courierPresence?.[uid]?.availableForWork===true&&(order?.kind==='route'?load===0:load<COURIER_CAPACITY);}
function offerAllowed(order,uid,now){return (!order?.favoriteOffer || order.favoriteOffer.status === 'released' || order.favoriteOffer.status === 'pending' && order.favoriteOffer.courierId === uid && order.favoriteOffer.expiresAt > now) && (order?.status!=='return_priority'||order.priorityUntil<=now||order.priorityCourierId===uid);}
function customerTrackingPhase(state, id, order) {
  if (order.status !== "run") return order.status;
  if (Number(order.queuePosition) > 1) return "queued";
  if (order.routeId) {
    const route = state.orders?.[order.routeId];
    if (!route?.picked) return "at-store";
    const next = route.routeOrderIds?.find(stop => state.orders?.[stop]?.status === "run");
    return next === id ? "to-delivery" : "queued";
  }
  if (order.kind === "route") return order.picked ? "queued" : "at-store";
  if (order.serviceType === "roundtrip") {
    const step = Number(order.tripStage || 0);
    return step === 0 ? "to-pickup" : step === 3 ? "to-delivery" : "at-store";
  }
  if (order.serviceType === "collection") return order.picked ? "at-store" : "to-pickup";
  return order.picked ? "to-delivery" : "at-store";
}
const MAX_ARRIVAL_NOTICES = 3;
const validTrackingToken = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);

function registerArrivalAttempt(order, phase, now) {
  if (!validTrackingToken(order.trackingToken) || !(order.trackingExpiresAt > now)) return { status: 'no-link' };
  const alerts = order.arrivalAlerts ||= {};
  const count = Object.keys(alerts.attempts || {}).length;
  if (count >= MAX_ARRIVAL_NOTICES) return { status: 'limit', count };
  if (alerts.enabled === false) {
    alerts.lastSuppressedAt = now;
    return { status: 'disabled', count };
  }
  const number = count + 1;
  (alerts.attempts ||= {})['notice' + number] = { number, at: now, phase };
  return { status: 'published', count: number };
}

function setTrackingArrivalPreference(original, token, enabled, now) {
  if (!validTrackingToken(token) || typeof enabled !== 'boolean') return null;
  const publicOrder = original.publicTracking?.[token];
  if (!publicOrder || publicOrder.revoked !== false || !(publicOrder.expiresAt > now) ||
      !['open', 'run'].includes(publicOrder.status)) return null;
  const id = original.trackingOrders?.[token] ||
    Object.keys(original.orders || {}).find(key => original.orders[key].trackingToken === token);
  const previous = original.orders?.[id];
  if (!previous || previous.trackingToken !== token || !(previous.trackingExpiresAt > now) ||
      !['open', 'run'].includes(previous.status) || previous.externalOrder?.returnRequestedAt) return null;
  if ((previous.arrivalAlerts?.enabled !== false) === enabled) return { state: original, enabled };

  const state = structuredClone(original);
  const order = state.orders[id];
  order.arrivalAlerts = { ...order.arrivalAlerts, enabled, preferenceAt: now,
    ...(enabled ? { enabledAt: now } : { disabledAt: now }) };
  order.revision = Number(order.revision || 0) + 1;
  order.updatedAt = now;
  projectOrder(state, id, order, previous, now);
  put(state, `orderEvents/${id}/arrival_preference_${order.revision}`, {
    action: enabled ? 'arrival-notices-enabled' : 'arrival-notices-disabled',
    actorType: 'tracking-link', at: now, revision: order.revision
  });
  return { state, enabled };
}

function syncTracking(state, id, order, now) {
  const token = order.trackingToken;
  if (!token) return;
  const returnedToStore = order.externalOrder?.returnRequestedAt;
  const phase = returnedToStore ? 'cancelled' : customerTrackingPhase(state, id, order);
  const publiclyVisible = ["open", "run", "done", "cancelled", "route_done", "route_cancelled"].includes(order.status) && order.trackingExpiresAt > now;
  const visiting = phase === "to-delivery" || phase === "to-pickup";
  const storeBrand = publiclyVisible ? StoreBrand.publicStoreBrand(state, order) : null;
  const courierIdentification = order.status === "run" && !returnedToStore
    ? trackingIdentification(state.profiles?.couriers?.[order.courierId]) : null;
  if (!publiclyVisible || !["open", "run"].includes(order.status) || returnedToStore) {
    put(state, `trackingMapPoints/${token}`, null);
  }
  const notice = visiting
    ? Object.values(order.arrivalAlerts?.attempts || {}).filter(attempt => attempt.phase === phase).at(-1)
    : null;
  put(state, `trackingOrders/${token}`, publiclyVisible && visiting ? id : null);
  put(state, `publicTracking/${token}`, publiclyVisible ? {
    orderCode: order.orderCode, status: returnedToStore ? 'cancelled' : order.status, phase,
    ...(courierIdentification && { courierIdentification }),
    ...(storeBrand && { storeBrand }),
    serviceTypeLabel: order.serviceType === "roundtrip" ? "Recolha e entrega" : order.serviceType === "collection" ? "Recolha" : order.kind==='route'?"Rota múltipla":"Entrega",
    queuePosition: order.status === "run" ? Number(order.queuePosition || 1) : 0,
    location: visiting ? order.location || null : null,
    arrivedAt: visiting && order.arrivalPhase === phase ? order.arrivedAt || null : null,
    arrivalAlertsEnabled: order.arrivalAlerts?.enabled !== false,
    arrivalNotice: notice ? { number: notice.number, at: notice.at } : null,
    requestedAt: order.created || null, acceptedAt: order.accepted || null,
    pickedAt: order.picked || null, completedAt: order.completed || null, cancelledAt:order.cancelledAt || null,
    updatedAt: now, expiresAt: order.trackingExpiresAt, revoked: false
  } : null);
}
function brandingScope(state, uid, unitId) {
  const store = state.profiles?.stores?.[uid];
  fail(accessAllowed(store) && !store.deletionPending, "Somente a loja autorizada pode editar sua apresentação.", "permission-denied");
  if (!unitId) return StoreBrand.MAIN;
  const scope = key(unitId, "Unidade");
  fail(state.storeUnits?.[uid]?.[scope]?.status === "approved",
    "Selecione uma unidade aprovada da sua loja.", "permission-denied");
  return scope;
}

function refreshStoreTracking(state, uid, now) {
  for (const id of Object.keys(state.storeOrders?.[uid] || {})) {
    const order = state.orders?.[id];
    if (order?.storeId === uid && order.trackingToken && order.trackingExpiresAt > now) syncTracking(state, id, order, now);
  }
}

function saveStoreTrackingBrand(state, uid, input, now) {
  fail(input && typeof input === "object" && !Array.isArray(input), "Dados de apresentação inválidos.", "invalid-argument");
  const scope = brandingScope(state, uid, input.unitId);
  const previous = state.storeTrackingBrands?.[uid]?.[scope] || {};
  put(state, `storeTrackingBrands/${uid}/${scope}`, { ...previous, ...StoreBrand.publicBrandInput(input, fail) });
  refreshStoreTracking(state, uid, now);
}

function setStoreTrackingLogo(state, uid, unitId, logoId, now) {
  const scope = brandingScope(state, uid, unitId);
  fail(logoId === null || StoreBrand.LOGO_ID.test(logoId), "Identificador de logomarca inválido.", "invalid-argument");
  const path = `storeTrackingBrands/${uid}/${scope}/logoId`;
  const previous = state.storeTrackingBrands?.[uid]?.[scope]?.logoId;
  put(state, path, logoId);
  refreshStoreTracking(state, uid, now);
  return previous;
}

function syncCourierWork(state, uid, now) {
  const slots = courierSlots(state, uid);
  const running = slots.filter(([, o]) => o.status === "run").sort((a, b) => Number(a[1].accepted || 0) - Number(b[1].accepted || 0) || a[0].localeCompare(b[0]));
  let focus = state.courierFocus?.[uid];
  if (!running.some(([id]) => id === focus)) focus = running[0]?.[0] || null;
  put(state, `courierFocus/${uid}`, focus);
  running.sort((a, b) => (a[0] === focus ? -1 : b[0] === focus ? 1 : 0));
  running.forEach(([id, order], index) => {
    const position = index + 1;
    const latest = state.courierLocations?.[uid];
    const newLocation = latest && latest.updatedAt > Number(order.location?.updatedAt || 0);
    if (order.queuePosition !== position || newLocation) {
      order.queuePosition = position;
      if (newLocation) order.location = { ...latest };
      order.revision = Number(order.revision || 0) + 1;
      order.updatedAt = now;
    }
    put(state, `storeOrders/${order.storeId}/${id}`, order);
    put(state, `courierOrders/${uid}/${id}`, order);
    syncTracking(state, id, order, now);
    if(order.kind==='route')for(const stopId of order.routeOrderIds||[]){const stop=state.orders?.[stopId];if(stop?.status!=='run')continue;const childLocation=latest&&latest.updatedAt>Number(stop.location?.updatedAt||0);if(childLocation||stop.queuePosition!==position){stop.queuePosition=position;if(childLocation)stop.location={...latest};stop.revision=Number(stop.revision||0)+1;stop.updatedAt=now;put(state,`storeOrders/${stop.storeId}/${stopId}`,stop);put(state,`courierOrders/${uid}/${stopId}`,stop);}syncTracking(state,stopId,stop,now);}
  });
  const presence = state.courierPresence?.[uid];
  if (presence) Object.assign(presence, { busy: running.length > 0, activeCount: running.length, occupiedSlots: courierLoad(state,uid), routeActive:running.some(([,o])=>o.kind==='route'), capacity: COURIER_CAPACITY });
  if (!running.length) put(state, `courierLocations/${uid}`, null);
}
function queueJob(state, id, order, now) {
  const path = `pushJobs/${id}`;
  if (order.favoriteOffer && order.favoriteOffer.status !== 'released' || Offers.settings(state,order).enabled && !order.openToCity && ["open", "route_open"].includes(order.status) && !order.assignedCourierId) {
    put(state, path, null);
    return;
  }
  if (!eligibleOrder(order, now)) { put(state, path, null); return; }
  const kind = order.status === "cotacao" ? "quote" : "order";
  const old = state.pushJobs?.[id];
  if (old?.kind === kind && old.generation === order.offerGeneration) return;
  put(state, path, { orderId: id, kind, generation: order.offerGeneration, createdAt: now, nextAt: now, slot: 0 });
}
function projectOrder(state, id, order, previous, now) {
  const city = City.cityForOrder(order);
  if (order.courierId) {
    const rating = state.ratingSummaries?.courier?.[order.courierId];
    order.courierRating = { count: Number(rating?.count || 0), average: Number(rating?.average || 0) };
  } else delete order.courierRating;
  put(state, `orders/${id}`, order);
  const { trackingToken, ...scoped } = order;
  put(state, `cityOperations/${city}/orders/${id}`, scoped);
  put(state, `storeOrders/${order.storeId}/${id}`, order);
  if (previous?.courierId && previous.courierId !== order.courierId)
    put(state, `courierOrders/${previous.courierId}/${id}`, null);
  if (order.courierId) put(state, `courierOrders/${order.courierId}/${id}`, order);
  let privateOffer=Offers.syncOrder(state,id,order,previous,now,publicOrder,canTakeOrder);
  if (order.favoriteOffer && order.favoriteOffer.status !== 'released' && order.status === 'open') {
    privateOffer = true;
    const favorite = order.favoriteOffer;
    put(state, `courierOffers/${favorite.courierId}/${id}`, favorite.status === 'pending' && favorite.expiresAt > now ? {
      ...publicOrder(order), offerStatus:'pending', isFavoriteOffer:true, offerExpiresAt:favorite.expiresAt,
    } : null);
  }
  if (previous?.favoriteOffer?.courierId && (order.status !== 'open' || order.favoriteOffer?.status === 'released'))
    put(state, `courierOffers/${previous.favoriteOffer.courierId}/${id}`, null);
  const offer = !privateOffer && ["open","route_open","return_priority"].includes(order.status) && !order.assignedCourierId ? { ...publicOrder(order), openToCity: !!order.openToCity || city!==Offers.settings(state).cityId } : null;
  const quote = order.status === 'cotacao' ? publicOrder(order) : null;
  put(state, `cityOperations/${city}/availableOrders/${id}`, offer);
  put(state, `cityOperations/${city}/quoteBoard/${id}`, quote);
  if (city === City.PILOT) {
    put(state, `availableOrders/${id}`, offer);
    put(state, `quoteBoard/${id}`, quote);
  }
  if (previous?.trackingToken && previous.trackingToken !== order.trackingToken) {
    put(state, `publicTracking/${previous.trackingToken}`, null);
    put(state, `trackingOrders/${previous.trackingToken}`, null);
    put(state, `trackingMapPoints/${previous.trackingToken}`, null);
  }
  syncTracking(state, id, order, now);
  for (const uid of new Set([previous?.courierId, order.courierId].filter(Boolean))) {
    syncCourierWork(state, uid, now);
  }
  queueJob(state, id, order, now);
}
function commitOrder(state,id,order,previous,now,actor,action,requestId){
 order.revision=Number(order.revision||0)+1;order.updatedAt=now;order.lastActorUid=actor;
 projectOrder(state,id,order,previous,now);
 ExpressRoutes.syncOrder(state,id,order,previous,now,actor,requestId,{put});
 put(state,`orderEvents/${id}/${actor}_${requestId}`,{action,actorUid:actor,at:now,revision:order.revision});
 const recipients=[...new Set([order.storeId,order.courierId,previous?.courierId].filter(x=>x&&x!==actor))];
 if(recipients.length&&(!order.routeId||action==='finish')&&!['finishRouteStop','expressAdvance'].includes(action))put(state,`pushUpdates/${id}_${order.revision}`,{orderId:id,action,status:order.status,recipients,createdAt:now});
}
const logisticsApi={fail,key,put,commit:commitOrder,projectOrder,courierSlots};
function settleReturns(original,now){const state=structuredClone(original||{});return Logistics.expireReturns(state,now,logisticsApi)?state:null;}

function setFavoriteOffer(state, id, order, target, now) {
  order.favoriteOffer = { courierId: target, status: 'pending', createdAt: now, expiresAt: now + 120000 };
  const job = { orderId: id, courierId: target, createdAt: now, expiresAt: now + 120000 };
  put(state, `favoriteOfferJobs/${id}`, job);
  put(state, `pushUpdates/favorite_${id}_${now}`, { ...job, recipients: [target], action: 'favorite-offer' });
}

function advanceFavoriteOffer(state, id, job, phase, now) {
  const order = state.orders?.[id];
  const favorite = order?.favoriteOffer;
  if (order?.status !== 'open' || favorite?.status !== 'pending' || favorite.createdAt !== job.createdAt) return false;
  if (phase === 'warning' && now >= favorite.expiresAt - 30000 && now < favorite.expiresAt) {
    const eventId = `favorite_warning_${id}_${job.createdAt}`;
    if (state.pushUpdates?.[eventId]) return false;
    put(state, `pushUpdates/${eventId}`, { ...job, recipients:[job.courierId], action:'favorite-warning' });
  } else if (phase === 'expire' && now >= favorite.expiresAt) {
    const previous = structuredClone(order);
    Object.assign(favorite, { status:'expired', respondedAt:now });
    projectOrder(state, id, order, previous, now);
    put(state, `favoriteOfferJobs/${id}`, null);
    put(state, `pushUpdates/favorite_expired_${id}_${job.createdAt}`, { orderId:id, action:'favorite-expired', recipients:[order.storeId], createdAt:now });
  } else return false;
  return true;
}
const defaultRates = require("./default-rates.json");
function orderInput(input, quote) {
  fail(input && typeof input === "object", "Pedido inválido.", "invalid-argument");
  fail(["delivery", "collection", "roundtrip"].includes(input.serviceType), "Tipo de serviço inválido.");
  fail(/^\d{4}-\d{2}-\d{2}$/.test(input.serviceDate || "") && !Number.isNaN(Date.parse(input.serviceDate)) && new Date(input.serviceDate).toISOString().slice(0, 10) === input.serviceDate, "Data inválida.");
  const result = { serviceType: input.serviceType, serviceDate: input.serviceDate, bag: !quote && input.bag === true, bank: !quote && input.bank === true };
  for (const field of ["city", "clientNeighborhood"]) result[field] = text(input[field], 120, true);
  for (const field of ["client", "phone", "clientStreet", "clientNumber", "clientReference", "notes"])
    result[field] = quote ? "" : text(input[field] || "", field === "notes" ? 500 : 160, ["client", "clientStreet", "clientNumber"].includes(field));
  result.fragile = !quote && input.fragile === true;
  result.importantNotes = !quote && input.importantNotes === true;
  fail(!result.importantNotes || result.notes.length > 0, "Preencha a observação importante.");
  result.selectedZone = String(input.selectedZone || "");
  fail(result.selectedZone.length <= 120, "Zona inválida.");
  result.paymentMethod = quote ? "" : String(input.paymentMethod || "");
  fail(result.paymentMethod.length <= 40, "Pagamento inválido.");
  result.neighborhood = result.clientNeighborhood;
  result.address = quote ? `${result.city} - ${result.clientNeighborhood}` : `${result.clientStreet}, nº ${result.clientNumber} - ${result.clientNeighborhood}`;
  return result;
}

function dispatchPlatformOrder(state, uid, who, input, context, provider) {
  const anota = provider === "anota";
  const name = anota ? "Anota.ai" : "iFood";
  const trusted = context.trustedIhub;
  fail(who?.role === "store" && trusted && trusted.key === input.key &&
    (anota ? trusted.provider === "anota" && trusted.mode === "live" : ["live", "sandbox"].includes(trusted.mode) && !trusted.provider),
    "Use a solicitação de entrega do pedido da plataforma.", "permission-denied");
  const { now, newId } = context;
  const record = (anota ? state.anota : state.ihub)?.orders?.[uid]?.[trusted.key];
  const external = record?.externalOrder;
  const link = anota ? state.anota?.connections?.[uid] : state.ihub?.merchants?.[trusted.merchantId];
  fail(external?.provider === provider && external.id === trusted.id && external.merchantId === trusted.merchantId && link?.storeUid === uid &&
    (!anota || link.pageId === trusted.merchantId && external.stageAt === trusted.stageAt && external.version === trusted.version),
    "Pedido da plataforma não vinculado a esta loja ou atualizado. Abra a solicitação novamente.", "permission-denied");
  if (external.dispatchId) return { orderId: external.dispatchId, mode: external.dispatchMode, already: true };
  fail(["preparing", "ready"].includes(external.stage) && external.fulfillment === "merchant", "O pedido está fora da etapa de chamada.");
  const destination = trusted.automatic ? ExternalIntegrations.automaticIfoodDestination(who, external, trusted.fields) : null;
  if (trusted.automatic) fail(destination && who.address === trusted.pickup, "A configuração automática mudou. Confira o pedido na fila.");

  if (trusted.mode === "sandbox") {
    const orderId = `sandbox-${newId}`;
    Object.assign(external, { dispatchId: orderId, dispatchMode: "sandbox", dispatchAt: now });
    record.updatedAt = now;
    link.sandbox = true;
    put(state, `ihub/sandboxDispatches/${uid}/${trusted.key}`, { orderId, orderCode: record.orderCode, createdAt: now });
    return { orderId, mode: "sandbox" };
  }

  fail(!link.sandbox, "Use a loja virtual apenas no sandbox.");
  fail(!external.codeRequired || trusted.pinEnabled===true, "O pedido exige validação de PIN antes da conclusão.");
  fail(who.address && who.address === trusted.pickup, "Confira o endereço de coleta novamente.");
  const fields = orderInput({ ...trusted.fields, selectedZone: destination?.zone || input.zone }, false);
  const operationCityId = City.cityForProfile(who);
  if (who.cityId || state.config?.cities) {
    fail(City.cities(state)[operationCityId]?.enabled === true, 'A cidade da operação está pausada.');
    fail(City.resolveDestination(state,operationCityId,fields.city), 'O destino de ' + name + ' não está habilitado para esta loja.');
  }
  const rates = City.activeRates(state,operationCityId,now) || Tariffs.resolve(state.config, now, defaultRates);
  fail(Object.hasOwn(rates.zones || {}, fields.selectedZone), "Selecione uma região da tabela de tarifas.", "invalid-argument");
  const priced = priceWithUrgency(Tariffs.price(fields, rates, Tariffs.rain(state.config, now), now),
    trusted.automatic ? 0 : input.urgencyCents);
  if (!trusted.automatic) fail(input.fee === priced.fee, "A tarifa mudou. Abra a solicitação novamente para conferir o valor.");

  const reserved = ExternalIntegrations.reserveExternalOrder(state, provider, uid, external.id, now, newId);
  const orderId = reserved.orderId;
  Object.assign(external, { dispatchId: orderId, dispatchMode: "live", dispatchAt: now });
  record.updatedAt = now;
  if (reserved.duplicate) return { orderId, mode: "live", already: true };
  const order = {
    ...fields, operationCityId, storeCity:City.cities(state)[operationCityId]?.name, orderCode: `EXP-${orderId.slice(-8).toUpperCase()}`, storeId: uid, storeName: who.name, storeAddress: who.address,
    ...(who.neighborhood ? { storeNeighborhood: who.neighborhood } : {}),
    createdBy: uid, created: now, status: "open", schemaVersion: 2, paid: false, revision: 0, offerGeneration: 1,
    fee: priced.fee, priceSnapshot: priced.snapshot, rain: priced.snapshot.rainFee > 0,
    ...(priced.snapshot.urgencyFee && { urgencyFee: priced.snapshot.urgencyFee }),
    externalOrder: { ...external, sourceKey: trusted.key, codeRequired: external.codeRequired === true },
  };
  commitOrder(state, orderId, order, null, now, uid, anota ? "dispatch-anota" : "dispatch-ihub", context.requestId);
  return { orderId, mode: "live" };
}

function reconcilePlatformDispatch(original, uid, sourceKey, now, provider = "ifood") {
  const anota = provider === "anota";
  const source = (anota ? original?.anota : original?.ihub)?.orders?.[uid]?.[sourceKey]?.externalOrder;
  const current = original?.orders?.[source?.dispatchId];
  if (source?.dispatchMode !== "live" || current?.storeId !== uid ||
    current.externalOrder?.sourceKey !== sourceKey || current.externalOrder?.provider !== provider) return undefined;
  const cancelled = source.stage === "cancelled" && (current.status === "open" || current.status === "run" && !current.picked);
  if (!cancelled && source.stage === current.externalOrder.stage && Boolean(source.codeRequired) === Boolean(current.externalOrder.codeRequired) &&
    (!anota || Number(source.stageAt) === Number(current.externalOrder.stageAt))) return undefined;
  const state = structuredClone(original);
  const order = state.orders[source.dispatchId];
  Object.assign(order.externalOrder, { stage: source.stage, stageAt: source.stageAt, codeRequired: Boolean(source.codeRequired) });
  const system = anota ? "anota" : "ihub";
  if (cancelled) Object.assign(order, { status: "cancelled", cancelledAt: now, cancelledBy: system,
    cancellationReason: anota ? "Cancelado no Anota.ai" : "Cancelado no iFood", location: null });
  if (source.stage === 'cancelled' && order.status === 'run' && order.picked) {
    order.externalOrder.returnRequestedAt = now;
    order.location = null;
  }
  commitOrder(state, source.dispatchId, order, current, now, system,
    cancelled ? system + "-cancelled" : order.externalOrder.returnRequestedAt ? system + "-return" : "sync-" + system, String(source.stageAt));
  return state;
}

// O callback é puro: IDs, tempo e aleatoriedade são gerados uma vez fora da transação.
function applyCommand(original, auth, command, context) {
  fail(auth?.uid, "Entre na sua conta.", "unauthenticated");
  const uid = key(auth.uid, "Usuário");
  const requestId = key(command.requestId, "Operação");
  const action = command.action;
  let eventAction = action;
  const input = command.input || {};
  const { now, newId, token } = context;
  const state = structuredClone(original || {});
  const who = profile(state, uid);
  const isAdmin = auth.token?.admin === true;
  const canUseLocalManagement = ['setAccountAccess','setStoreUnitAccess','proposeCityTariff'].includes(action) && Object.values(state.cityManagers?.[uid] || {}).includes(true);
  const canEditPendingVehicle = action === "saveCourierVehicle" && who?.role === "courier" && who.accessStatus === "pending";
  if (action !== "createProfile" && !isAdmin && !canUseLocalManagement && !canEditPendingVehicle) fail(accessAllowed(who), who ? "Acesso pendente, reprovado ou bloqueado. Aguarde a aprovação." : "Perfil não encontrado.", "permission-denied");
  const receipt = state.operationReceipts?.[uid]?.[requestId];
  if (receipt) {
    fail(receipt.fingerprint === context.fingerprint, "Identificador reutilizado com outros dados.", "already-exists");
    fail(receipt.orderDeleted !== true, "Este pedido foi excluído definitivamente.", "not-found");
    return { state, result: receipt.result };
  }
  if (action === "deleteOrderPermanently" || action === "deleteAccountPermanently") {
    fail(isAdmin, "Acesso de administrador geral necessário.", "permission-denied");
    const api = { fail, key, put, syncCourierWork, projectProfile: City.projectProfile };
    const deletionContext = { ...context, requestId };
    const result = action === "deleteOrderPermanently"
      ? AdminDeletion.deleteOrder(state, uid, command.orderId && key(command.orderId, "Pedido"), input, deletionContext, api)
      : AdminDeletion.deleteAccount(state, uid, input, deletionContext, api);
    return { state, result };
  }
  const logisticsContext={...context,uid,requestId};
  if (action === "expressSimulation" || action === "expressOverview") {
    return { state, result: ExpressRoutes.apply(state, auth, who, action, input, logisticsContext, logisticsApi) };
  }
  Logistics.expireReturns(state,now,logisticsApi);
  let result = { ok: true };
  let arrivalNotice;
  let id = command.orderId ? key(command.orderId, "Pedido") : null;
  let order = id ? state.orders?.[id] : null;
  const previous = order ? structuredClone(order) : null;
  if (input.noticeKey != null && ["previewOrderCare", "accept", "decline-offer"].includes(action)) {
    fail(typeof input.noticeKey === "string" && require("./android-offer").currentOfferKey(state, id, input.noticeKey),
      "Esta notificação já expirou. Confira as ofertas disponíveis.");
  }
  const store = () => fail(who?.role === "store" && order?.storeId === uid, "Pedido de outra loja.", "permission-denied");
  const courier = () => fail(who?.role === "courier" && order?.courierId === uid, "Corrida de outro motoboy.", "permission-denied");
  const available = () => {
    fail(who?.role==='courier','Somente motoboys podem aceitar ofertas.','permission-denied');
    fail(state.courierPresence?.[uid]?.availableForWork===true,'Toque em Ficar disponível para aceitar corridas.');
    const city=City.cityForOrder(order);
    fail(City.courierCity(state,uid)===city&&City.approvedIn(state.profiles?.couriers?.[uid],city),'Esta corrida pertence a outra cidade. Confira a cidade ativa no seu perfil.');
    fail(canTakeOrder(state,uid,order,id),'Conclua uma corrida ou libere uma reserva para ter vaga.');
  };
  if (City.actions.has(action)) result = City.dispatch(state, uid, who, isAdmin, action, input, logisticsContext, { fail, put, key, courierSlots });
  else if (ExpressRoutes.handles(action)) result = ExpressRoutes.apply(state, auth, who, action, input, logisticsContext, logisticsApi);
  else if (action === 'setCourierFavorite') {
    fail(who?.role === 'store' && typeof input.enabled === 'boolean', 'Somente a loja gerencia seus favoritos.', 'permission-denied');
    const target = key(input.courierId, 'Motoboy');
    const courierProfile = state.profiles?.couriers?.[target];
    if (input.enabled) fail(Object.values(state.storeOrders?.[uid] || {}).some(item => item.courierId === target && item.status === 'done' && City.approvedIn(courierProfile,City.cityForOrder(item))), 'Favorite um motoboy do seu histórico de entregas.');
    put(state, `storeFavorites/${uid}/${target}`, input.enabled ? { name: courierProfile.name, addedAt:now } : null);
  }
  else if (action === "reportCourierPayments" || action === "confirmCourierPayments") {
    // Conta acumulada do motoboy: lojista paga (Pix/dinheiro) e informa o
    // lote; a confirmação é solicitada ao motoboy no mesmo momento.
    const reporting = action === "reportCourierPayments";
    fail(who?.role === (reporting ? "store" : "courier"),
      reporting ? "Somente o lojista informa o pagamento." : "Somente o motoboy confirma o recebimento.", "permission-denied");
    fail(Array.isArray(input.orderIds) && input.orderIds.length >= 1 && input.orderIds.length <= 200,
      "Selecione as corridas do pagamento.", "invalid-argument");
    const method = reporting ? (input.method === "cash" ? "cash" : "pix") : null;
    const ids = [...new Set(input.orderIds.map(value => key(value, "Pedido")))];
    let counterpart = null, cents = 0, changed = 0;
    for (const orderId of ids) {
      const item = state.orders?.[orderId];
      fail(item && item.status === "done", "Corrida não concluída ou não encontrada.", "not-found");
      fail(reporting ? item.storeId === uid : item.courierId === uid,
        reporting ? "Pedido de outra loja." : "Corrida de outro motoboy.", "permission-denied");
      const other = reporting ? item.courierId : item.storeId;
      if (counterpart === null) counterpart = other;
      fail(other === counterpart, "Pague um motoboy por vez.", "invalid-argument");
      const before = structuredClone(item);
      const status = paymentState(item);
      if (reporting && status === "pending") {
        const pix = item.paymentPix || state.profiles?.couriers?.[item.courierId]?.pix;
        if (pix) item.paymentPix = { ...pix };
        Object.assign(item, { paid: false, paymentStatus: "reported", paymentSchemaVersion: 2,
          paymentReportedBy: uid, paymentReportedAt: now, paymentReportedMethod: method });
      } else if (!reporting && status === "reported") {
        Object.assign(item, { paid: true, paymentStatus: "confirmed", paymentSchemaVersion: 2,
          paymentConfirmedBy: uid, paymentConfirmedAt: now });
      } else continue; // já informado/confirmado: repetição não duplica
      item.revision = Number(item.revision || 0) + 1;
      item.updatedAt = now; item.lastActorUid = uid;
      projectOrder(state, orderId, item, before, now);
      put(state, `orderEvents/${orderId}/${uid}_${requestId}`, {
        action: reporting ? "report-payment" : "confirm-payment", actorUid: uid, at: now, revision: item.revision });
      cents += Math.round(Number(item.fee || 0) * 100);
      changed++;
    }
    if (changed && counterpart) {
      put(state, `pushUpdates/courier_payments_${uid}_${requestId}`, {
        action: reporting ? "report-courier-payments" : "confirm-courier-payments",
        count: changed, amount: cents / 100, ...(method && { method }),
        recipients: [counterpart], createdAt: now });
    }
    result = { ok: true, changed, amount: cents / 100 };
  }
  else if (action === "mergeManualCustomer") {
    store();
    ManualCustomers.merge(state, uid, id, order, now, put, fail);
  }
  else if (action === "dispatchIhubOrder") result = dispatchPlatformOrder(state, uid, who, input, logisticsContext, "ifood");
  else if (action === "dispatchAnotaOrder") result = dispatchPlatformOrder(state, uid, who, input, logisticsContext, "anota");
  else if(Logistics.handles(action))result=Logistics.dispatch(state,uid,who,action,id,input,logisticsContext,logisticsApi);
  else if (Records.handles(action)) result = Records.dispatch(state, uid, who, action, id, input, { ...logisticsContext, isAdmin: auth.token?.admin === true }, { fail, key, put, projectOrder });
  else if (ExternalIntegrations.handles(action)) result = ExternalIntegrations.dispatch(state, uid, who, action, input, logisticsContext, { fail, put });
  else if (action === "createProfile") {
    fail(state.deletedAccounts?.[uid] !== true, "Esta conta foi excluída.", "permission-denied");
    fail(!who, "Esta conta já possui perfil.");
    fail(["store", "courier"].includes(input.role), "Perfil inválido.");
    const legalAcceptance = registrationReceipt(input.legalAcceptance, uid, input.role, now, input.vehicle === undefined);
    fail(legalAcceptance, "Leia os documentos vigentes e confirme o aceite. Se já confirmou, atualize o Express e tente novamente.");
    const cityId = key(input.cityId || (!state.config?.cities ? City.PILOT : ''), "Cidade");
    const city = City.cities(state)[cityId];
    fail(city?.enabled === true, "Escolha uma cidade com cadastro aberto.");
    const digits = String(input.phone || '').replace(/\D/g, '');
    const phone = digits.length <= 11 ? '55' + digits : digits;
    fail(/^55[1-9]{2}[2-9]\d{7,8}$/.test(phone), "Informe um WhatsApp com DDD válido.", "invalid-argument");
    const entry = { name: text(input.name, 80, true), phone, email: String(auth.token?.email || ""), cityId, city: city.name, cityMemberships: { [cityId]: 'pending' }, created: now, accessStatus: "pending" };
    entry.legalAcceptance = legalAcceptance;
    // Cadastro legalizado: tipo, CPF/CNPJ validado e razão social. O
    // aplicativo Android antigo ainda não envia esses campos; nesse caso o
    // cadastro entra com pendência de identificação para o administrador
    // conferir na aprovação, sem quebrar o cadastro legado.
    const legacyAndroid = legalAcceptance.channel === 'android' && input.legalType === undefined;
    const legal = normalizeLegal(input, input.role);
    fail(legal || legacyAndroid, "Informe o tipo (empresa, MEI ou autônomo), um CPF/CNPJ válido e a razão social quando empresa ou MEI.", "invalid-argument");
    if (legal) entry.legal = legal;
    if (input.role === 'store' && !legacyAndroid)
      fail(legalAcceptance.authorityDeclared === true, "Declare que você tem autoridade para cadastrar o estabelecimento.", "invalid-argument");
    const kind = input.role === 'store' ? 'stores' : 'couriers';
    if (input.role === 'store') {
      const street = text(input.street || '', 120, true), number = text(input.number || '', 20, true);
      const neighborhood = text(input.neighborhood || '', 100, true), cep = String(input.cep || '').replace(/\D/g, '');
      fail(legacyAndroid ? (!cep || /^\d{8}$/.test(cep)) : /^\d{8}$/.test(cep), 'Informe o CEP da retirada com oito dígitos.');
      Object.assign(entry, { responsibleName: text(input.responsibleName || '', 100, true), street, number, neighborhood,
        address: [street, number, neighborhood, city.name, city.uf, cep].filter(Boolean).join(', '), cep,
        complement: text(input.complement || '', 100), reference: text(input.reference || '', 150), pickupHours: text(input.pickupHours || '', 100),
        pickupInstructions: text(input.pickupInstructions || '', 240), alternateContact: text(input.alternateContact || '', 35) });
      // Chave Pix da loja é opcional no cadastro e fica para conferência
      // futura do titular; não ativa repasse nem split.
      const pixKey = String(input.registrationPixKey || '').trim();
      const pixHolder = String(input.registrationPixHolder || '').trim();
      fail(!pixKey || (pixKey.length <= 254 && pixHolder.length >= 3 && pixHolder.length <= 120),
        'Informe o titular da chave Pix da loja para conferência.', 'invalid-argument');
      if (pixKey) entry.registrationPix = { key: pixKey, holder: pixHolder.toLocaleUpperCase('pt-BR'), reviewStatus: 'pending' };
    } else {
      if (input.neighborhood) entry.neighborhood = text(input.neighborhood, 100);
      if (!legacyAndroid) {
        const documents = normalizeCourierDocuments(input, now);
        fail(documents, "Informe nascimento (21 anos ou mais), CNH categoria A com número e validade, e declare o curso de motofrete (Lei 12.009/2009).", "invalid-argument");
        Object.assign(entry, documents);
        try {
          entry.pix = normalizePix({ type: input.registrationPixType, key: input.registrationPixKey, holder: input.registrationPixHolder });
        } catch (error) { fail(false, "Informe a chave Pix do motoboy e o titular. " + error.message, "invalid-argument"); }
      }
      // Older releases register couriers without vehicle fields.
      if (input.vehicle !== undefined) {
        entry.vehicle = normalizeVehicle(input.vehicle);
        fail(entry.vehicle, "Informe fabricante, modelo e uma placa brasileira válida.", "invalid-argument");
      }
    }
    put(state, `profiles/${kind}/${uid}`, entry);
    City.projectProfile(state, uid, kind, entry, put);
    if (input.role === "courier") put(state, `courierPresence/${uid}`, { registered: true, online: false, busy: false, availableForWork: false, activeCityId: entry.cityId, lastSeen: now });
  } else if (action === "setOfferDistribution") {
    fail(auth.token?.admin === true, "Acesso administrativo necessário.", "permission-denied");
    const offerSettings = Offers.normalizeInput(input);
    fail(offerSettings, "Use 1 a 3 motoboys, 15 a 120 segundos e 1 a 3 rodadas.", "invalid-argument");
    fail(!offerSettings.enabled || City.cities(state)[offerSettings.cityId]?.enabled===true, 'Habilite Aracruz antes de ativar o piloto de ofertas.');
    put(state, "config/offerDistribution", { ...offerSettings, updatedAt: now, updatedBy: uid });
    for (const [orderId, openOrder] of Object.entries(state.orders || {})) {
      if (!["open", "route_open", "return_priority"].includes(openOrder.status)) continue;
      const before = structuredClone(openOrder);
      openOrder.revision = Number(openOrder.revision || 0) + 1;
      openOrder.updatedAt = now;
      projectOrder(state, orderId, openOrder, before, now);
    }
    put(state, `adminEvents/${uid}_${requestId}`, { action, actorUid: uid, at: now, settings: offerSettings });
    result.settings = offerSettings;
  } else if (action === "confirmIdentification") {
    fail(["store", "courier"].includes(input.role), "Perfil inválido.");
    const path = `profiles/${input.role === "store" ? "stores" : "couriers"}/${key(input.uid)}`;
    const entry = profile(state, input.uid);
    fail(entry?.role === input.role, "Cadastro não encontrado.", "not-found");
    const home = City.cityForProfile(entry);
    fail(City.canManage(state, uid, isAdmin, home), "Acesso à administração desta cidade necessário.", "permission-denied");
    const { role: targetRole, ...previousProfile } = entry;
    const next = { ...previousProfile, identificationCheckedAt: now, identificationCheckedBy: uid };
    put(state, path, next);
    City.projectProfile(state, input.uid, targetRole === 'store' ? 'stores' : 'couriers', next, put);
    put(state, `adminEvents/${uid}_${requestId}`, {action, cityId: home, actorUid: uid, targetUid: input.uid, targetRole: input.role, at: now});
    result = { ok: true, identificationCheckedAt: now };
  } else if (action === "setAccountAccess") {
    const target = key(input.uid);
    fail(["store", "courier"].includes(input.role) && ["approved", "rejected", "blocked"].includes(input.status), "Situação inválida.");
    fail(target !== uid, "Não é possível alterar o próprio acesso administrativo.");
    const path = `profiles/${input.role === "store" ? "stores" : "couriers"}/${target}`;
    const entry = profile(state, target);
    fail(entry?.role === input.role, "Cadastro não encontrado.", "not-found");
    fail(!entry.deletionPending, "Este cadastro está em processo de exclusão.");
    const home = City.cityForProfile(entry);
    const city = input.cityId ? key(input.cityId, "Cidade") : home;
    fail(City.canManage(state, uid, isAdmin, city), "Acesso à administração desta cidade necessário.", "permission-denied");
    const current = entry.cityMemberships?.[city] || (city === home ? entry.accessStatus || "approved" : null);
    fail(current && current === input.expectedStatus, "Cadastro alterado. Confira a situação atual antes de tentar novamente.");
    const reason = text(input.reason || "", 300);
    fail(input.status === "approved" || reason.length > 0, "Informe o motivo.");
    // Aprovação em duas etapas: primeiro o administrador confere a
    // identificação (tipo, documento, razão social), depois aprova o acesso.
    fail(input.status !== "approved" || entry.identificationCheckedAt,
      "Confira a identificação do cadastro antes de aprovar o acesso.");
    if (input.status === "approved" && input.role === "courier") {
      // Foto é obrigatória para aprovação/operação, não para criar a conta.
      fail(entry.photoRegisteredAt, "A foto do motoboy é obrigatória para aprovar. Peça o envio em Meu veículo.");
      fail(!entry.cnh?.expiresAt || entry.cnh.expiresAt >= new Date(now).toISOString().slice(0, 10),
        "A CNH do motoboy está vencida. Regularize antes de aprovar.");
    }
    const { role: targetRole, ...previousProfile } = entry;
    const cityMemberships = { ...previousProfile.cityMemberships, [city]: input.status };
    const accessStatus = input.role === 'courier' && Object.values(cityMemberships).includes('approved') ? 'approved' : cityMemberships[home] || previousProfile.accessStatus;
    const next = { ...previousProfile, cityMemberships, accessStatus, accessReason: reason, accessUpdatedAt: now, accessUpdatedBy: uid };
    put(state, path, next);
    City.projectProfile(state, target, targetRole === 'store' ? 'stores' : 'couriers', next, put);
    if (input.status !== "approved" && input.role === "courier" && City.courierCity(state, target) === city) {
      if(state.courierPresence?.[target]) state.courierPresence[target].availableForWork = false;
      put(state, `courierConnections/${target}`, null);
    }
    put(state, `adminEvents/${uid}_${requestId}`, {action, cityId: city, actorUid: uid, targetUid: target, targetRole: input.role, previousStatus: current, status: input.status, reason, at: now});
  } else if (action === "cancelAlert") {
    const alertId = key(input.alertId, "Alerta");
    const alert = state.alerts?.[alertId];
    fail(alert, "Alerta não encontrado.", "not-found");
    fail(alert.senderId === uid || auth.token?.admin === true, "Somente o autor ou administrador pode cancelar.", "permission-denied");
    fail(alert.expiresAt > now && !alert.cancelledAt, "Este alerta já foi cancelado ou expirou.");
    Object.assign(alert, {status: "cancelled", cancelledAt: now, cancelledBy: uid});
    put(state, `pushUpdates/alert_${alertId}`, null);
    put(state, `adminEvents/${uid}_${requestId}`, {action, actorUid: uid, alertId, at: now});
  } else if (action === "previewOrderCare") {
    available();
    fail(["open","route_open","return_priority"].includes(order?.status)&&offerAllowed(order,uid,now)&&(!order.assignedCourierId||order.assignedCourierId===uid),"Pedido indisponível.");
    result.care=Logistics.careFor(state,order);
    result.serviceType=order.serviceType;
  } else if (action === "publishAdminNotice" || action === "endAdminNotice") {
    fail(isAdmin, "Acesso de administrador geral necessário.", "permission-denied");
    const notices = state.systemNotices || {};
    let noticeId;
    if (action === "publishAdminNotice") {
      const title = typeof input.title === "string" ? input.title.trim() : "";
      const body = typeof input.body === "string" ? input.body.trim() : "";
      fail(title.length >= 3 && title.length <= 80 && body.length >= 3 && body.length <= 500,
        "Informe título e mensagem dentro dos limites do formulário.", "invalid-argument");
      fail(["notice", "app-update"].includes(input.kind) && [1, 6, 24, 72, 168].includes(input.hours),
        "Escolha o tipo e o período do aviso.", "invalid-argument");
      for (const [id, notice] of Object.entries(notices)) {
        if (notice.source === "admin" && notice.expiresAt > now) {
          put(state, "systemNotices/" + id + "/expiresAt", now);
          put(state, "systemNotices/" + id + "/supersededAt", now);
        }
      }
      noticeId = "admin_" + newId;
      const expiresAt = now + input.hours * 60 * 60 * 1000;
      put(state, "systemNotices/" + noticeId, { source: "admin", topic: "express-admin-notice", kind: input.kind, title, body, createdAt: now, expiresAt });
      result = { ok: true, noticeId, expiresAt };
    } else {
      noticeId = key(input.noticeId, "Aviso");
      const notice = notices[noticeId];
      fail(notice?.source === "admin", "Aviso administrativo não encontrado.", "not-found");
      fail(notice.expiresAt > now, "Este aviso já saiu do destaque.");
      put(state, "systemNotices/" + noticeId + "/expiresAt", now);
      put(state, "systemNotices/" + noticeId + "/endedAt", now);
    }
    put(state, "adminEvents/" + uid + "_" + requestId, { action, actorUid: uid, noticeId, at: now });
  } else if (action === "startLiveOperations") {
    fail(auth.token?.admin === true, "Acesso de administrador geral necessário.", "permission-denied");
    fail(input.confirm === true, "Confirme o início da operação real.", "invalid-argument");
    fail(!state.config?.operationsStartedAt, "O início da operação real já foi registrado.");
    put(state, "config/operationsStartedAt", now);
    put(state, `adminEvents/${uid}_${requestId}`, { action, actorUid: uid, at: now });
    result = { ok: true, operationsStartedAt: now };
  } else if (action === "saveProfile") {
    fail(who, "Perfil não encontrado.", "permission-denied");
    const entry = { ...state.profiles[who.role === "store" ? "stores" : "couriers"][uid], name: text(input.name, 80, true), phone: text(input.phone, 30, true), address: text(input.address, 300, true) };
    fail(entry.phone.replace(/\D/g, "").length >= 10, "Telefone inválido.");
    if (who.role === "store" && input.neighborhood !== undefined) entry.neighborhood = text(input.neighborhood, 100);
    put(state, `profiles/${who.role === "store" ? "stores" : "couriers"}/${uid}`, entry);
    if (who.role === "store" && input.trackingBrand !== undefined) saveStoreTrackingBrand(state, uid, input.trackingBrand, now);
  } else if (action === "saveStoreTrackingBrand") {
    fail(who?.role === "store", "Somente a loja pode personalizar seu rastreio.", "permission-denied");
    saveStoreTrackingBrand(state, uid, input, now);
  } else if (action === "saveCourierVehicle") {
    fail(who?.role === "courier" && !who.deletionPending, "Somente o motoboy pode atualizar seu veículo.", "permission-denied");
    const vehicle = normalizeVehicle(input.vehicle);
    fail(vehicle, "Informe fabricante, modelo e uma placa brasileira válida.", "invalid-argument");
    const entry = { ...state.profiles.couriers[uid], vehicle };
    put(state, `profiles/couriers/${uid}`, entry);
    City.projectProfile(state, uid, "couriers", entry, put);
    for (const orderId of Object.keys(state.courierOrders?.[uid] || {})) {
      const active = state.orders?.[orderId];
      if (active?.status === "run" && active.courierId === uid) syncTracking(state, orderId, active, now);
    }
  } else if (action === "savePix") {
    fail(who?.role === "courier", "Somente o motoboy altera sua chave Pix.", "permission-denied");
    let pix;
    try { pix = { ...normalizePix(input), updatedAt: now }; }
    catch (error) { throw new DomainError("invalid-argument", error.message); }
    put(state, `profiles/couriers/${uid}/pix`, pix);
    // A chave usada em pagamento informado ou confirmado fica preservada no pedido.
    for (const [orderId, done] of Object.entries(state.orders || {})) {
      if (done.courierId !== uid || done.status !== "done" || paymentState(done) !== "pending") continue;
      const before = structuredClone(done);
      done.paymentPix = { ...pix };
      done.revision = Number(done.revision || 0) + 1;
      done.updatedAt = now;
      projectOrder(state, orderId, done, before, now);
    }
  } else if (action === "registerDevice") {
    fail(who?.role === "store" || who?.role === "courier" || auth.token?.admin===true, "Perfil não encontrado.", "permission-denied");
    fail(typeof input.token === "string" && input.token.length >= 20 && input.token.length <= 4096, "Token inválido.");
    put(state,`notificationAccounts/${uid}`,{role:auth.token?.admin===true?'admin':who.role,updatedAt:now});
    const deviceId = key(input.deviceId, "Aparelho");
    const preferencePath = `pushDeviceDisabled/${uid}/android_${deviceId}`;
    fail(input.enable === true || state.pushDeviceDisabled?.[uid]?.[`android_${deviceId}`] !== true, "As notificações foram desativadas neste aparelho.");
    if (input.enable === true) put(state, preferencePath, null);
    const tokenId = require("node:crypto").createHash("sha256").update(input.token).digest("hex");
    // O mesmo aparelho/token fica ligado somente à conta autenticada atual.
    for (const [owner, entries] of Object.entries(state.fcmTokens || {})) {
      for (const [entryId, entry] of Object.entries(entries)) {
        if (entry.token === input.token || entry.deviceId === deviceId) put(state, `fcmTokens/${owner}/${entryId}`, null);
      }
    }
    const notificationSchema = require('./notification-policy').normalizeSchema(input.notificationSchema);
    const courierSupportsChannels = who?.role === 'courier' && notificationSchema !== 'legacy';
    const offerSound = courierSupportsChannels && input.offerSound === true;
    const offerActions = courierSupportsChannels && input.offerActions === true;
    const managedAlerts = notificationSchema !== 'legacy' && input.managedAlerts === true;
    put(state, `fcmTokens/${uid}/${tokenId}`, { token: input.token, deviceId, platform: "android", notificationSchema,
      ...(offerSound ? { offerSound } : {}), ...(offerActions ? { offerActions } : {}), ...(managedAlerts ? { managedAlerts } : {}), updatedAt: now });
    result.notificationSchema=notificationSchema;
  } else if(action==='registerWebDevice') {
    fail(who?.role==='store'||who?.role==='courier'||auth.token?.admin===true,'Perfil não encontrado.','permission-denied');
    put(state,`notificationAccounts/${uid}`,{role:auth.token?.admin===true?'admin':who.role,updatedAt:now});
    fail(typeof input.endpoint==='string'&&input.endpoint.length<=2048&&require('./notification-policy').validWebEndpoint(input.endpoint),'Endereço de notificações inválido.');
    fail(input.keys&&['p256dh','auth'].every(k=>typeof input.keys[k]==='string'&&/^[A-Za-z0-9_-]{8,256}=?=?$/.test(input.keys[k])),'Chaves de inscrição inválidas.');
    const deviceId=key(input.deviceId,'Navegador');
    const preferencePath=`pushDeviceDisabled/${uid}/web_${deviceId}`;
    fail(input.enable===true||state.pushDeviceDisabled?.[uid]?.[`web_${deviceId}`]!==true,'As notificações foram desativadas neste navegador.');
    if(input.enable===true)put(state,preferencePath,null);
    const subscriptionId=require('node:crypto').createHash('sha256').update(input.endpoint).digest('hex');
    for(const [owner,entries]of Object.entries(state.pushSubscriptions||{}))for(const [entryId,entry]of Object.entries(entries))if(entry.endpoint===input.endpoint||entry.deviceId===deviceId)put(state,`pushSubscriptions/${owner}/${entryId}`,null);
    put(state,`pushSubscriptions/${uid}/${subscriptionId}`,{endpoint:input.endpoint,keys:{p256dh:input.keys.p256dh,auth:input.keys.auth},deviceId,updatedAt:now});
    result.subscriptionId=subscriptionId;
  } else if (action === "detachPushDevice") {
    const platform = input.platform;
    fail(["web", "android"].includes(platform), "Dispositivo inválido.", "invalid-argument");
    const deviceId = key(input.deviceId, "Aparelho");
    const collection = platform === "android" ? "fcmTokens" : "pushSubscriptions";
    for (const [entryId, entry] of Object.entries(state[collection]?.[uid] || {})) {
      if (entry.deviceId === deviceId) put(state, `${collection}/${uid}/${entryId}`, null);
    }
    if (input.disable === true) put(state, `pushDeviceDisabled/${uid}/${platform}_${deviceId}`, true);
  } else if (["saveRates", "scheduleRates", "cancelRates", "scheduleRain"].includes(action)) {
    fail(auth.token?.admin === true, "Acesso administrativo necessário.", "permission-denied");
    if(action === "cancelRates") {
      const planId=key(input.planId);const plan=state.config?.tariffPlans?.[planId];
      fail(plan && plan.effectiveAt>now && !state.config?.tariffCancellations?.[planId], "Somente um agendamento futuro pode ser cancelado.");
      put(state, `config/tariffCancellations/${planId}`, { at:now, actorUid:uid });
      if(state.systemNotices?.['tariff_scheduled_'+planId])state.systemNotices['tariff_scheduled_'+planId].expiresAt=now;
      Tariffs.notice(state,'tariff_cancel_'+planId,'Alteração de tarifas cancelada','O agendamento foi cancelado. Pedidos já registrados mantêm seus valores.',now,now+86400000);
    } else {
      fail(Number.isSafeInteger(input.effectiveAt)&&input.effectiveAt>=now+Tariffs.MIN_NOTICE,"Agende com pelo menos um minuto de antecedência.");
      if(action === "scheduleRain") {
        fail(typeof input.enabled==='boolean',"Informe a condição de chuva.");
        fail(!input.enabled||Tariffs.resolve(state.config,input.effectiveAt,defaultRates).schemaVersion===1,'Agende primeiro a tabela com o adicional de chuva da sede.');
        fail(!Object.values(state.config?.rainPlans||{}).some(p=>p.effectiveAt===input.effectiveAt),'Já existe mudança de chuva nesse horário.');
        put(state,`config/rainPlans/${newId}`,{enabled:input.enabled,effectiveAt:input.effectiveAt,createdAt:now,createdBy:uid});
        Tariffs.notice(state,'rain_scheduled_'+newId,'Mudança de chuva agendada',`A taxa de chuva será ${input.enabled?'ativada':'desativada'} na sede em ${new Date(input.effectiveAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})}. Somente novos pedidos.`,now,input.effectiveAt);
      } else {
        fail(input.baseVersion===Tariffs.head(state.config?.tariffPlans),'A tabela foi atualizada por outro acesso. Reabra Tarifas antes de agendar.');
        fail(!Object.entries(state.config?.tariffPlans||{}).some(([k,p])=>!state.config?.tariffCancellations?.[k]&&p.effectiveAt===input.effectiveAt),'Já existe alteração nesse horário.');
        let rates;try { rates=Tariffs.validate(input.rates,{...defaultRates.zones,...state.config?.rates?.zones}); } catch(error){throw new DomainError('invalid-argument',error.message);}
        put(state,`config/tariffPlans/${newId}`,{rates,effectiveAt:input.effectiveAt,createdAt:now,createdBy:uid});
        Tariffs.notice(state,'tariff_scheduled_'+newId,'Novos valores de entrega agendados',`Consulte Tarifas: novos valores a partir de ${new Date(input.effectiveAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})}. Pedidos registrados não serão alterados.`,now,input.effectiveAt);
      }
    }
    put(state,`adminEvents/${uid}_${requestId}`,{action,actorUid:uid,at:now});
  } else if (action === "signalRain") {
    fail(who?.role==='courier','Somente motoboys podem sinalizar chuva.','permission-denied');
    fail(!state.rainSignals?.[uid]||now-state.rainSignals[uid].at>=300000,'Seu sinal já foi registrado. Aguarde cinco minutos.');
    put(state,`rainSignals/${uid}`,{at:now,region:Tariffs.SEDE});
    const count=Object.values(state.rainSignals||{}).filter(s=>now-s.at<1800000).length;
    put(state,'config/rainSummary',{count,updatedAt:now});
    if(count>=2){
      const recipients=Object.entries(state.notificationAccounts||{}).filter(([,a])=>a.role==='admin').map(([id])=>id);
      const noticeId='rain_signal_'+Math.floor(now/1800000);
      if(recipients.length&&!state.pushUpdates?.[noticeId])put(state,`pushUpdates/${noticeId}`,{action:'rain-signal',recipients,createdAt:now,expiresAt:now+1800000});
    }
  } else {
    fail(who || auth.token?.admin === true, "Perfil não encontrado.", "permission-denied");
    if (action === "saveOrder") {
      fail(who?.role === "store", "Somente lojistas criam pedidos.", "permission-denied");
      if (id) { fail(order, "Pedido não encontrado.", "not-found"); store(); fail(["open", "cotacao", "cotacao_aceita","route_draft"].includes(order.status)&&!order.routeId&&order.kind!=="route", "Pedido não pode ser editado nesta etapa."); }
      fail(!order?.externalOrder?.sourceKey, "Altere os dados do pedido na plataforma de origem.");
      const unitId = previous ? previous.storeUnitId : input.storeUnitId ? key(input.storeUnitId,'Unidade') : '';
      const unit = unitId ? state.storeUnits?.[uid]?.[unitId] : null;
      if (unitId) fail(unit && (previous || unit.status==='approved'), 'A unidade ainda não foi aprovada.', 'permission-denied');
      const pickup = unit || who;
      const completing = order?.status === "cotacao_aceita";
      const quote = completing ? false : input.isQuote === true;
      if (order && !completing) fail(quote === (order.status === "cotacao"), "Não é possível trocar o modo do pedido.");
      const fields = orderInput(input, quote);
      const operationCity = previous ? City.cityForOrder(previous) : City.cityForProfile(pickup);
      const city = City.cities(state)[operationCity];
      if (pickup.cityId || state.config?.cities) {
        fail(city?.enabled === true, 'A cidade da operação está pausada.');
        if (!quote && !completing) fail(City.resolveDestination(state, operationCity, fields.city), 'O destino não está habilitado para a tarifa da loja. Para outra cidade, use Pedir cotação.');
      }
      const priorType=previous?.roundtripSchema&&previous.legNumber===1?'roundtrip':previous?.serviceType;
      if (completing) {
        fail(fields.serviceType === priorType && ['city', 'clientNeighborhood'].every(field =>
          fields[field] === text(previous[field] || '', 120)), 'Use a cidade, o bairro e o tipo de serviço negociados na cotação.');
      }
      const changedDirection=Boolean(previous&&!completing&&fields.serviceType!==priorType);
      if(changedDirection)fail(previous.status==='open'&&!previous.courierId&&!previous.assignedCourierId&&
        ['delivery','collection'].includes(priorType)&&['delivery','collection'].includes(fields.serviceType),
        'A troca entre entrega e recolha só está disponível antes do aceite de um pedido avulso.');
      if(input.routeDraft===true)fail(!quote&&fields.serviceType==='delivery','Rascunhos de rota devem ser entregas simples.');
      const rates = !quote && !completing && !order?.agreedFee
        ? (City.activeRates(state, operationCity, now) || Tariffs.resolve(state.config, now, defaultRates))
        : null;
      const matchingZones = Tariffs.mismatchedNeighborhoodZones(fields, rates, previous);
      if (matchingZones.length) {
        fail(false, Tariffs.neighborhoodTariffMessage(matchingZones, Boolean(previous)) + ' ' + matchingZones.join(' ou '), 'invalid-argument');
      }
      if(previous && !quote && !completing) {
        for(const field of ['selectedZone','paymentMethod','bag','bank']) fail((previous[field]||(field==='selectedZone'?Tariffs.SEDE:false))===(fields[field]||(field==='selectedZone'?Tariffs.SEDE:false)),'Para alterar região ou adicionais, cancele e crie um novo pedido. O valor registrado é preservado.');
      }
      fail(quote || pickup.address, "Cadastre o endereço da loja.");
      id ||= newId;
      order ||= { orderCode: `${quote ? "COT" : "EXP"}-${id.slice(-8).toUpperCase()}`, storeId: uid, created: now, createdBy: uid, paid: false, revision: 0, schemaVersion: 2, offerGeneration: 0 };
      Object.assign(order, fields, { operationCityId: operationCity, storeName: pickup.name, storeAddress: pickup.address, storeCity: city?.name || fields.city, status: quote ? "cotacao" : "open" });
      if (unitId) order.storeUnitId = unitId;
      if (pickup.neighborhood) order.storeNeighborhood = pickup.neighborhood;
      else delete order.storeNeighborhood;
      if (!quote && input.manualOrigin !== undefined) {
        fail(['', 'ifood', 'anota', 'loja-propria'].includes(input.manualOrigin), "Origem do pedido inválida.", "invalid-argument");
        if (input.manualOrigin) order.manualOrigin = input.manualOrigin;
        else delete order.manualOrigin;
      }
      if (input.urgencyCents) fail(!previous && !quote && !input.routeDraft, "A urgência está disponível em novas corridas avulsas.");
      if(completing || order.agreedFee) order.fee=order.agreedFee;
      else if(quote) order.fee=0;
      else if(!previous) {
        let priced;try{priced=Tariffs.price(fields,rates,Tariffs.rain(state.config,now),now);}catch(error){throw new DomainError('invalid-argument',error.message);}
        priced = priceWithUrgency(priced, input.urgencyCents);
        if (priced.snapshot.urgencyFee) order.urgencyFee = priced.snapshot.urgencyFee;
        if (input.expectedFee !== undefined) fail(input.expectedFee === priced.fee, 'O valor da corrida mudou. Confira o preço atualizado antes de enviar novamente.');
        order.fee=priced.fee;order.priceSnapshot=priced.snapshot;order.rain=priced.snapshot.rainFee>0;
      }
      if(!quote){
        Logistics.linkRoundtrip(state,id,order,previous,completing,logisticsContext,logisticsApi);
        if(input.routeDraft===true||previous?.status==='route_draft')order.status='route_draft';
      }
      if (input.favoriteCourierId) {
        fail(!previous && order.status === 'open' && !completing, 'Escolha um favorito antes de criar uma nova entrega.');
        const target = key(input.favoriteCourierId, 'Motoboy');
        fail(state.storeFavorites?.[uid]?.[target] && canTakeOrder(state,target,order,id), 'O motoboy favorito não está disponível nesta cidade.');
        fail(!Offers.hasPendingOffer(state,target,id,now),'O favorito já está respondendo a outra oferta.');
        setFavoriteOffer(state,id,order,target,now);
      }
      if (quote) { order.bids = {}; for (const courierUid of Object.keys(previous?.bids || {})) put(state, `courierBids/${courierUid}/${id}`, null); }
      if (!previous || previous.status !== order.status || changedDirection) order.offerGeneration=Number(order.offerGeneration||0)+1;
    } else {
      fail(order, "Pedido não encontrado.", "not-found");
      if (order.expressService && ["location", "tracking", "cancel", "cancel-free", "picked", "finish", "arrived", "resend-arrival"].includes(action))
        fail(false, "Use os controles da ordem no Express Rotas.");
      if (order.externalOrder?.sourceKey && ["accept", "picked", "finish"].includes(action)) {
        const integration = order.externalOrder.provider === "anota" ? state.anota : state.ihub;
        const external = integration?.orders?.[order.storeId]?.[order.externalOrder.sourceKey]?.externalOrder;
        fail(external?.stage !== "cancelled", "O pedido foi cancelado na plataforma de origem.");
        if (action === "finish") fail(!external?.codeRequired && !order.externalOrder.codeRequired || order.externalOrder.codeConfirmed === true,
          "Este pedido exige confirmação do PIN do iFood antes da conclusão.");
      }
      if(order.routeId)fail(["report-payment","confirm-payment","toggle-pay","tracking","arrived","resend-arrival"].includes(action),'Gerencie esta entrega pelos controles da rota.');
      if(order.kind==='route')fail(["accept","decline-offer","focus","location","tracking"].includes(action),'Use os controles da rota múltipla.');
      if (action === "send-bid") {
        available(); fail(order.status === "cotacao", "Cotação encerrada.");
        const bid = { amount: money(input.amount), courierName: who.name, timestamp: now };
        order.bids ||= {}; order.bids[uid] = bid;
        put(state, `courierBids/${uid}/${id}`, bid);
      } else if (action === "accept-bid") {
        store(); fail(order.status === "cotacao", "Cotação já aceita ou encerrada.");
        const selected = key(input.courierId);
        const bid = order.bids?.[selected]; fail(bid && Number(input.amount) === bid.amount, "Proposta alterada ou inválida.");
        fail(accessAllowed(state.profiles?.couriers?.[selected]) && canTakeOrder(state,selected,order,id), "Motoboy indisponível nesta cidade ou sem vaga para outra corrida.");
        Object.assign(order, { status: "cotacao_aceita", courierId: selected, assignedCourierId: selected, courierName: bid.courierName, fee: bid.amount, agreedFee: bid.amount, quoteAcceptedAt: now });
      } else if (action === 'renewOrderSearch') {
        store();
        const searchAt = order.searchRenewedAt || order.offerCreatedAt || order.created;
        fail(order.status === 'open' && !order.assignedCourierId &&
          (!order.favoriteOffer || order.favoriteOffer.status === 'released') && now - searchAt >= NO_ACCEPTANCE_MS,
          'A busca pode ser reenviada após 15 minutos sem aceite.');
        order.searchRenewedAt = now;
        order.offerGeneration = Number(order.offerGeneration || 0) + 1;
      } else if (action === 'confirmIhubReturn') {
        courier();
        fail(order.status === 'run' && order.picked && order.externalOrder?.stage === 'cancelled' && order.externalOrder.returnRequestedAt,
          'A corrida precisa estar em devolução para a loja.');
        order.externalOrder.returnedAt = now;
        Object.assign(order, { status:'cancelled', cancelledAt:now, cancelledBy:uid, cancellationReason:'Cancelado na plataforma após coleta. Devolução à loja confirmada.', location:null });
      } else if (action === 'confirmIhubPin') {
        courier();
        const source = state.ihub?.orders?.[order.storeId]?.[order.externalOrder?.sourceKey]?.externalOrder;
        const trusted = context.trustedIhub;
        fail(trusted?.verifiedPin === true && trusted.key === order.externalOrder?.sourceKey && source?.dispatchId === id && source.stage !== 'cancelled' && order.status === 'run' && order.picked && (source.codeRequired || order.externalOrder.codeRequired), 'Não foi possível registrar a confirmação deste PIN.');
        order.externalOrder.codeConfirmed = true;
        order.externalOrder.codeConfirmedAt ||= now;
      } else if (action === "releaseFavoriteOffer") {
        store();
        const offer = order.favoriteOffer;
        fail(order.status === 'open' && offer && ['pending','expired','declined'].includes(offer.status) && (offer.status !== 'pending' || offer.expiresAt <= now), 'A exclusividade ainda está ativa ou já foi encerrada.');
        Object.assign(offer, {status:'released', releasedAt:now});
        order.openToCity = true;
        order.offerGeneration += 1;
        put(state, `favoriteOfferJobs/${id}`, null);
      } else if (action === "accept") {
        if (Offers.settings(state,order).enabled && !order.openToCity && !order.favoriteOffer) {
          fail(Offers.isCurrentOffer(state, uid, id, order, now), "Esta oferta não foi enviada para você ou já expirou.");
          fail(!Offers.hasPendingOffer(state, uid, id, now), "Aceite ou recuse sua oferta pendente antes de aceitar outra.");
        }
        available(); fail(["open","route_open","return_priority"].includes(order.status)&&offerAllowed(order,uid,now)&&(!order.assignedCourierId||order.assignedCourierId===uid), "Corrida já aceita, reservada ou em prioridade para outro motoboy.");
        if(input.serviceType!==undefined)fail(input.serviceType===order.serviceType,'A modalidade mudou. Confira a oferta atualizada antes de aceitar.');
        const care=Logistics.careFor(state,order);
        if (care.fragile || care.importantNotes) {
          fail(input.careAcknowledged === true && input.careRevision === Number(order.revision || 0), "Leia e confirme os cuidados atualizados antes de aceitar.");
          order.careAcknowledgedAt = now; order.careAcknowledgedBy = uid;
        }
        Object.assign(order, { status: "run", courierId: uid, courierName: who.name, accepted: now, tripStage: 0 });
        if (order.favoriteOffer?.status === 'pending') {
          order.favoriteOffer.status = 'accepted';
          put(state, `favoriteOfferJobs/${id}`, null);
        }
        if(order.kind==='route')Logistics.acceptRoute(state,id,order,who,uid,now,{...input,requestId},logisticsApi);
        if(order.legNumber===2)put(state,'returnTimers/'+id,null);
        // Aceite nunca modifica o valor registrado, inclusive em APK antigo.
      } else if (action === "decline-offer") {
        fail(who?.role === "courier", "Somente o motoboy convidado pode responder à oferta.", "permission-denied");
        fail(typeof input.reason === "undefined" || typeof input.reason === "string", "Motivo inválido.", "invalid-argument");
        if (order.favoriteOffer?.status === 'pending') {
          fail(order.status === 'open' && order.favoriteOffer.courierId === uid && order.favoriteOffer.expiresAt > now, 'Esta oferta exclusiva já encerrou.');
          Object.assign(order.favoriteOffer, {status:'declined', respondedAt:now});
          put(state, `favoriteOfferJobs/${id}`, null);
          put(state, `pushUpdates/favorite_declined_${id}_${now}`, { orderId:id, action:'favorite-declined', recipients:[order.storeId], createdAt:now });
        } else {
          fail(Offers.settings(state,order).enabled, "As ofertas por rodada não estão ativas nesta cidade.");
          try { Offers.respond(state, uid, id, { response: "decline", reason: input.reason || "" }, now, publicOrder, canTakeOrder); }
          catch (error) { throw new DomainError("failed-precondition", error.message); }
        }
      } else if (action === "focus") {
        courier(); fail(order.status === "run", "Corrida não está em andamento.");
        put(state, `courierFocus/${uid}`, id);
      } else if (action === "picked" || action === "roundtrip-step") {
        courier(); fail(order.status === "run", "Corrida não está em andamento.");
        if (action === "picked") { fail(order.serviceType !== "roundtrip" && !order.picked, "Retirada já registrada ou etapa inválida."); order.picked = now; }
        else { const step = Number(input.step); fail(order.serviceType === "roundtrip" && step >= 1 && step <= 3 && step === Number(order.tripStage || 0) + 1, "Etapa inválida."); order.tripStage = step; if (step === 1) order.picked = now; }
      } else if (action === "finish") {
        courier(); fail(order.status === "run" && order.picked && (order.serviceType !== "roundtrip" || order.tripStage === 3), "Confirme as etapas antes de concluir.");
        Object.assign(order, { status: "done", completed: now, ...completionDurations(order, now), paid: false, paymentStatus: "pending", paymentSchemaVersion: 2, location: null });
        if (who.pix) order.paymentPix = { ...who.pix };
      } else if (action === "cancel-free") {
        store(); fail(order.status === "run" && !order.picked && order.accepted && now - order.accepted >= 1500000, "Aguarde 25 minutos sem retirada.");
        fail(!order.externalOrder?.sourceKey, 'Gerencie o cancelamento na plataforma de origem.');
        Object.assign(order, { status: "cancelled", cancelledAt: now, cancelledBy: uid, cancellationReason: "Prazo de 25 minutos sem retirada", location: null });
      } else if (action === "cancel-quote") {
        store(); fail(["open", "cotacao", "cotacao_aceita"].includes(order.status), "Não é possível cancelar nesta etapa.");
        fail(!order.externalOrder?.sourceKey, 'Gerencie o cancelamento na plataforma de origem.');
        Object.assign(order, { status: order.status === 'open' && !order.agreedFee ? 'cancelled' : 'cancelado_cotacao', cancelledAt: now, cancelledBy: uid, cancellationReason:'Cancelado pela loja', location: null });
      } else if (action === "cancel") {
        courier(); fail(["open", "run", "cotacao_aceita"].includes(order.status) && !order.picked, "Não é possível devolver uma corrida após retirada.");
        order.status = order.agreedFee || Object.keys(order.bids || {}).length ? "cotacao" : "open";
        if (order.favoriteOffer) { order.favoriteOffer.status = 'released'; order.openToCity = true; }
        for (const field of ["courierId", "assignedCourierId", "courierName", "accepted", "picked", "location", "tripStage", "arrivedAt", "arrivalPhase", "agreedFee", "quoteAcceptedAt"]) delete order[field];
        if (order.status === "cotacao") { order.fee = 0; order.bids = {}; for (const courierUid of Object.keys(previous.bids || {})) put(state, `courierBids/${courierUid}/${id}`, null); }
        order.offerGeneration = Number(order.offerGeneration || 0) + 1;
      } else if (["report-payment", "confirm-payment", "toggle-pay"].includes(action)) {
        // Compatibilidade com APK antigo: nunca permite confirmar pelo lado da loja.
        const paymentAction = action === "toggle-pay" ? (who?.role === "store" ? "report-payment" : "confirm-payment") : action;
        eventAction = paymentAction;
        if (paymentAction === "report-payment") store(); else courier();
        fail(order.status === "done", "Conclua a entrega antes de confirmar pagamento.");
        const status = paymentState(order);
        if (paymentAction === "report-payment" && status === "pending") {
          const pix = order.paymentPix || state.profiles?.couriers?.[order.courierId]?.pix;
          if (pix) order.paymentPix = { ...pix };
          Object.assign(order, { paid: false, paymentStatus: "reported", paymentSchemaVersion: 2, paymentReportedBy: uid, paymentReportedAt: now, paymentReportedMethod: input.method === "cash" ? "cash" : "pix" });
        } else if (paymentAction === "confirm-payment" && status !== "confirmed") {
          const cashReceived = action === "confirm-payment" && input.method === "cash";
          fail(cashReceived ? status === "pending" : status === "reported",
            cashReceived ? "O lojista já informou o pagamento. Confira o recebimento pelo pedido." : "Aguarde o lojista informar o pagamento.");
          Object.assign(order, {
            paid: true, paymentStatus: "confirmed", paymentSchemaVersion: 2,
            paymentConfirmedBy: uid, paymentConfirmedAt: now,
            ...(cashReceived ? { paymentReceivedMethod: "cash" } : {})
          });
        }
      } else if (action === "arrived" || action === "resend-arrival") {
        courier();
        fail(!order.externalOrder?.returnRequestedAt,'O pedido está voltando para a loja.');
        const phase = customerTrackingPhase(state, id, order);
        fail(phase === "to-pickup" || phase === "to-delivery", "A entrega ainda não está na etapa de chegada ao cliente.");
        const alreadyArrived = order.arrivalPhase === phase && Boolean(order.arrivedAt);
        if (action === "resend-arrival") {
          fail(alreadyArrived, "Registre a chegada antes de enviar um novo aviso.");
          arrivalNotice = registerArrivalAttempt(order, phase, now);
        } else if (!alreadyArrived) {
          Object.assign(order, { arrivalPhase: phase, arrivedAt: now });
          arrivalNotice = registerArrivalAttempt(order, phase, now);
        }
      } else if (action === "location") {
        courier(); fail(order.status === "run", "Rastreamento encerrado.");
        const { lat, lng, accuracy } = input;
        fail(Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180, "Localização inválida.");
        fail(!order.location || now - order.location.updatedAt >= 15000, "Aguarde a próxima atualização.", "resource-exhausted");
        order.location = { lat, lng, updatedAt: now, ...(Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 10000 ? { accuracy } : {}) };
        put(state, `courierLocations/${uid}`, { ...order.location });
      } else if (action === "tracking") {
        store(); fail(["open", "run"].includes(order.status), "Pedido sem rastreamento ativo.");
        if (input.revoke === true) { delete order.trackingToken; delete order.trackingExpiresAt; }
        else if (!order.trackingToken || order.trackingExpiresAt <= now || input.rotate === true) { order.trackingToken = token; order.trackingExpiresAt = now + 86400000; }
      } else throw new DomainError("invalid-argument", "Ação desconhecida.");
    }
    Logistics.afterOrder(state,id,order,previous,logisticsContext,logisticsApi);
    const paymentCommand = ["toggle-pay", "report-payment", "confirm-payment"].includes(action);
    const redundant = paymentCommand && paymentState(previous) === paymentState(order);
    if (!redundant) {
    order.revision = Number(order.revision || 0) + 1;
    order.updatedAt = now; order.lastActorUid = uid;
    projectOrder(state, id, order, previous, now);
    ExpressRoutes.syncOrder(state,id,order,previous,now,uid,requestId,{put});
    // GPS não multiplica o histórico de ações de negócio.
    if (action !== "location") put(state, `orderEvents/${id}/${uid}_${requestId}`, {
      action: eventAction, actorUid: uid, at: now, revision: order.revision, ...(arrivalNotice && { arrivalNotice })
    });
      if (!["location", "tracking", "focus", "resend-arrival"].includes(action) && !(order.expressService && ["picked", "finish"].includes(action)) && (order.courierId || previous?.courierId)) {
        const recipients = [...new Set([order.storeId, order.courierId, previous?.courierId].filter(id => id && id !== uid))];
        put(state, `pushUpdates/${id}_${order.revision}`, { orderId: id, action: eventAction, status: order.status, recipients, createdAt: now });
      }
    }
    result = { ok: true, orderId: id, ...(arrivalNotice && { arrivalNotice }) };
    if (action === "saveOrder" && order.client && ManualCustomers.record(state, uid, id, order, previous, now, put)) {
      result.customerMatch = true;
    }
    if (action === "accept-bid") result.order = structuredClone(order);
    if (action === "tracking" && order.trackingToken) {
      result.token = order.trackingToken;
      result.storeDisplayName = StoreBrand.publicStoreBrand(state, order)?.displayName || "";
    }
    if (action === "accept") result.paymentReviewCount = Object.values(state.orders || {}).filter(o => o.courierId === uid && o.status === "done" && paymentState(o) === "reported").length;
  }
  // A repeat contact reads the same reference and checks consent again before returning a phone.
  if (action !== 'expressContact') put(state, `operationReceipts/${uid}/${requestId}`, { fingerprint: context.fingerprint, result, createdAt: now });
  return { state, result };
}
module.exports = { brandingScope, setStoreTrackingLogo, applyCommand, setTrackingArrivalPreference, DomainError, eligibleOrder, publicOrder, projectOrder, courierSlots, COURIER_CAPACITY, FIVE_MINUTES, accessAllowed, courierLoad,canTakeOrder,offerAllowed,settleReturns,reconcileIhubDispatch: reconcilePlatformDispatch,
  reconcilePlatformDispatch, advanceFavoriteOffer, pruneExpressRoutes: (state, now) => ExpressRoutes.expire(state, now, put) };
