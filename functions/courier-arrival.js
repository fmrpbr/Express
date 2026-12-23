"use strict";
const { DomainError, accessAllowed } = require("./domain");
const { saveTrackingDestination } = require("./public-delivery-route");

const LOOKUP_INTERVAL = 120_000;
const DAILY_LIMIT = 150;
const CACHE_SIZE = 256;

function nextStop(order) {
  if (order.externalOrder?.returnRequestedAt) return { stage: "return", atStore: true };
  if (order.serviceType === "roundtrip") {
    const step = Number(order.tripStage || 0);
    return [0, 1, 3].includes(step) ? { stage: "roundtrip-" + step, atStore: step === 1 } : null;
  }
  return { stage: order.picked ? "delivery" : "pickup", atStore: Boolean(order.picked) === (order.serviceType === "collection") };
}

function stopAddress(order, atStore) {
  const street = atStore ? order.storeAddress : order.clientStreet
    ? [order.clientStreet, order.clientNumber, order.clientNeighborhood].filter(Boolean).join(", ") : order.address;
  const city = atStore ? order.storeCity || order.city : order.clientCity || order.city;
  if (!street?.trim() || !city?.trim()) return null;
  return [street.trim(), street.toLowerCase().includes(city.toLowerCase()) ? "" : city, "Brasil"].filter(Boolean).join(", ");
}

function validPoint(latitude, longitude) {
  return Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

function createCourierArrivalPoint(db, loadKey, request = fetch, clock = Date.now) {
  const cache = new Map();
  const read = async path => (await db.ref(path).get()).val();
  return async function courierArrivalPoint(auth, input) {
    const uid = auth?.uid;
    if (!uid) throw new DomainError("unauthenticated", "Entre na sua conta.");
    const { orderId, stage, latitude, longitude } = input || {};
    if (typeof orderId !== "string" || !/^[\w-]{1,128}$/.test(orderId) || !validPoint(latitude, longitude)) {
      throw new DomainError("invalid-argument", "Pedido ou localização inválidos.");
    }

    const [order, profile, focus] = await Promise.all([
      read("orders/" + orderId), read("profiles/couriers/" + uid), read("courierFocus/" + uid),
    ]);
    if (!accessAllowed(profile) || order?.courierId !== uid || order.status !== "run" ||
        order.kind === "route" || order.routeId || (focus ? focus !== orderId : order.queuePosition !== 1)) {
      throw new DomainError("permission-denied", "O lembrete está disponível na corrida em atendimento.");
    }
    const stop = nextStop(order);
    if (!stop || stop.stage !== stage) return null;
    const address = stopAddress(order, stop.atStore);
    const apiKey = loadKey();
    if (!address || !apiKey) return null;
    const key = [orderId, order.accepted, stage, address].join("|");
    const now = clock();
    const cached = cache.get(key);
    if (cached?.expiresAt > now) return cached.point;

    const limit = await db.ref("courierArrivalLimits/" + uid).transaction(previous =>
      previous?.key === orderId + ":" + stage && now - previous.at < LOOKUP_INTERVAL
        ? undefined : { key: orderId + ":" + stage, at: now });
    if (!limit.committed) return null;
    const day = new Date(now).toISOString().slice(0, 10);
    const budget = await db.ref("courierArrivalDailyUsage/" + day).transaction(previous =>
      Number(previous || 0) < DAILY_LIMIT ? Number(previous || 0) + 1 : undefined);
    if (!budget.committed) return null;

    const response = await request("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "routes.legs.endLocation,geocodingResults.destination",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude, longitude } } },
        destination: { address }, travelMode: "TWO_WHEELER", regionCode: "BR",
      }),
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) return null;
    const result = await response.json();
    if (result.geocodingResults?.destination?.partialMatch) return null;
    const coordinates = result.routes?.[0]?.legs?.at(-1)?.endLocation?.latLng;
    if (!validPoint(coordinates?.latitude, coordinates?.longitude)) return null;
    const point = { lat: coordinates.latitude, lng: coordinates.longitude };
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value);
    cache.set(key, { point, expiresAt: now + 3600000 });
    if (!stop.atStore && /^[a-f0-9]{64}$/.test(order.trackingToken || '') && order.trackingExpiresAt > now) {
      const tracking = await read("publicTracking/" + order.trackingToken).catch(() => null);
      if (tracking?.revoked === false && tracking.expiresAt === order.trackingExpiresAt &&
          tracking.status === "run" && ["to-pickup", "to-delivery"].includes(tracking.phase)) {
        await saveTrackingDestination(db, order.trackingToken, tracking.expiresAt, point).catch(() => {});
      }
    }
    return point;
  };
}

module.exports = { createCourierArrivalPoint };
