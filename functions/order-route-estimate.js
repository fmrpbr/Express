"use strict";
const { DomainError, eligibleOrder, offerAllowed } = require("./domain");
const City = require('./city-access');
const Offers = require('./offer-distribution');

const DAILY_LIMIT = 30;

function createRouteEstimate(db, loadKey, request = fetch, clock = Date.now) {
  return async function routeEstimate(auth, input) {
    const uid = auth?.uid;
    if (!uid) throw new DomainError("unauthenticated", "Entre na sua conta.");
    const { orderId, latitude, longitude } = input || {};
    if (typeof orderId !== "string" || !/^[\w-]{1,128}$/.test(orderId) ||
        !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      throw new DomainError("invalid-argument", "Pedido ou localização inválidos.");
    }
    const apiKey = loadKey();
    if (!apiKey) throw new DomainError("failed-precondition", "Cálculo de trajetos indisponível neste ambiente.");
    const read = async path => (await db.ref(path).get()).val();
    const [profile,presence,order,offer,configuration,queue]=await Promise.all([
      read(`profiles/couriers/${uid}`),read(`courierPresence/${uid}`),read(`orders/${orderId}`),
      read(`courierOffers/${uid}/${orderId}`),read('config/offerDistribution'),read(`offerRounds/${orderId}`),
    ]);
    const city=City.cityForOrder(order);
    const available=await read(city===City.PILOT?`availableOrders/${orderId}`:`cityOperations/${city}/availableOrders/${orderId}`);
    const state={config:{offerDistribution:configuration},offerRounds:{[orderId]:queue},courierOffers:{[uid]:{[orderId]:offer}}};
    const now = clock();
    const privateOffer = offer?.offerStatus === "pending" && Number(offer.offerExpiresAt) > now &&
      (offer.isFavoriteOffer || Offers.isCurrentOffer(state,uid,orderId,order,now));
    if (!eligibleOrder(order, now) || order.kind === "route" || !City.approvedIn(profile,city) ||
        (presence?.activeCityId || City.cityForProfile(profile))!==city ||
        !offerAllowed(order, uid, now) || (order.assignedCourierId && order.assignedCourierId !== uid) ||
        (!privateOffer && (!available || Offers.settings(state,order).enabled&&!order.openToCity))) {
      throw new DomainError("permission-denied", "A oferta não está disponível para este motoboy.");
    }
    const startsAtClient = order.serviceType === "collection" || order.serviceType === "roundtrip";
    const firstPoint = startsAtClient
      ? [order.clientStreet, order.clientNumber, order.clientNeighborhood].filter(Boolean).join(", ")
      : order.storeAddress;
    if (!firstPoint || !order.city) return null;

    const limit = await db.ref("routeEstimateLimits/" + uid).transaction(previous =>
      Number(previous || 0) > now - 60000 ? undefined : now);
    if (!limit.committed) throw new DomainError("resource-exhausted", "Aguarde um minuto para atualizar o trajeto.");
    const day = new Date(now).toISOString().slice(0, 10);
    const quota = await db.ref("routeEstimateDailyUsage/" + day).transaction(previous => {
      const count = Number(previous || 0);
      return Number.isSafeInteger(count) && count >= 0 && count < DAILY_LIMIT ? count + 1 : undefined;
    });
    if (!quota.committed) throw new DomainError("resource-exhausted", "Limite diário de cálculos atingido. Tente novamente amanhã.");
    const response = await request("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude, longitude } } },
        destination: { address: firstPoint + ", " + order.city + ", Brasil" },
        travelMode: "TWO_WHEELER",
        regionCode: "BR",
      }),
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) throw new DomainError("unavailable", "O serviço de trajetos está indisponível.");
    const route = (await response.json()).routes?.[0];
    const seconds = /^\d+(?:\.\d+)?s$/.test(route?.duration || "") ? Number.parseFloat(route.duration) : NaN;
    return Number.isFinite(seconds) && Number.isInteger(route.distanceMeters) && route.distanceMeters >= 0
      ? { meters: route.distanceMeters, seconds } : null;
  };
}

module.exports = { createRouteEstimate };
