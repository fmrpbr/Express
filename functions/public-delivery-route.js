"use strict";

const ROUTE_INTERVAL = 45_000;
const GPS_MAX_AGE = 120_000;
const DAILY_LIMIT = 100;

function validPoint(latitude, longitude) {
  return Number.isFinite(latitude) && Math.abs(latitude) <= 90 && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

function activeTracking(tracking, now) {
  const gps = tracking?.location;
  return tracking?.revoked === false && tracking.expiresAt > now && tracking.status === "run" &&
    ["to-delivery", "to-pickup"].includes(tracking.phase) &&
    gps && validPoint(gps.lat, gps.lng) && gps.updatedAt > now - GPS_MAX_AGE && gps.updatedAt <= now;
}

async function saveTrackingDestination(db, token, expiresAt, point) {
  await db.ref("trackingMapPoints/" + token).set({ ...point, expiresAt });
}

function addressFor(order) {
  const { clientStreet, clientNumber, clientNeighborhood, city } = order;
  if (!city?.trim() || !clientStreet?.trim() || !String(clientNumber || "").trim()) return "";
  return [clientStreet, clientNumber, clientNeighborhood, city, "Brasil"].filter(Boolean).join(", ");
}

function createPublicDeliveryRoute(db, loadKey, request = fetch, clock = Date.now) {
  const pending = new Map();
  const read = async path => (await db.ref(path).get()).val();

  async function estimate(token) {
    const now = clock();
    const [tracking, id, saved] = await Promise.all([
      read("publicTracking/" + token), read("trackingOrders/" + token), read("trackingMapPoints/" + token),
    ]);
    if (!activeTracking(tracking, now) || typeof id !== "string" || !/^[\w-]{1,128}$/.test(id)) return null;
    const order = await read("orders/" + id);
    if (!order || order.trackingToken !== token || order.status !== "run") return null;
    const fallback = saved?.expiresAt === tracking.expiresAt && validPoint(saved.lat, saved.lng)
      ? { phase: tracking.phase, destination: { lat: saved.lat, lng: saved.lng } }
      : null;
    if (tracking.arrivedAt) return fallback;
    const destination = addressFor(order);
    const apiKey = loadKey();
    if (!destination || !apiKey) return fallback;

    const interval = await db.ref("trackingEstimateLimits/" + id).transaction(last =>
      Number(last || 0) > now - ROUTE_INTERVAL ? undefined : now);
    if (!interval.committed) return fallback;
    const day = new Date(now).toISOString().slice(0, 10);
    const budget = await db.ref("trackingEstimateUsage/" + day).transaction(count =>
      Number(count || 0) < DAILY_LIMIT ? Number(count || 0) + 1 : undefined);
    if (!budget.committed) return fallback;

    const gps = tracking.location;
    const google = await request("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.legs.endLocation",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: gps.lat, longitude: gps.lng } } },
        destination: { address: destination }, travelMode: "TWO_WHEELER", regionCode: "BR",
      }),
      signal: AbortSignal.timeout(7000),
    }).catch(() => null);
    if (!google?.ok) return fallback;
    const route = (await google.json()).routes?.[0];
    const seconds = /^\d+(?:\.\d+)?s$/.test(route?.duration || "") ? Number.parseFloat(route.duration) : NaN;
    const point = route?.legs?.at(-1)?.endLocation?.latLng;
    if (!validPoint(point?.latitude, point?.longitude) || !Number.isInteger(route?.distanceMeters) ||
        route.distanceMeters < 0 || !Number.isFinite(seconds)) return fallback;

    const latest = await read("publicTracking/" + token);
    if (!activeTracking(latest, clock()) || latest.phase !== tracking.phase) return null;
    const mapPoint = { lat: point.latitude, lng: point.longitude };
    await saveTrackingDestination(db, token, latest.expiresAt, mapPoint).catch(() => {});
    return { phase: tracking.phase, locationAt: gps.updatedAt, calculatedAt: clock(), meters: route.distanceMeters, seconds,
      destination: mapPoint };
  }

  return function publicDeliveryRoute(token) {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return Promise.resolve(null);
    if (pending.has(token)) return pending.get(token);
    if (pending.size >= 50) return Promise.resolve(null);
    const route = estimate(token).finally(() => pending.delete(token));
    pending.set(token, route);
    return route;
  };
}

module.exports = { createPublicDeliveryRoute, saveTrackingDestination };
