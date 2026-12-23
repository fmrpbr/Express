"use strict";

const { randomUUID } = require("node:crypto");
const { DomainError } = require("./domain");
const ExpressRoutes = require("./express-routes");

function createExpressRouteEstimate(db, execute, apiKey, request = fetch, clock = Date.now) {
  const read = async path => (await db.ref(path).get()).val();
  const fail = (ok, code, message) => { if (!ok) throw new DomainError(code, message); };
  return async (auth, { id, lat, lng, accuracy } = {}) => {
    fail(auth?.uid, "unauthenticated", "Entre na sua conta.");
    fail(typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id) &&
      Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180 &&
      Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 250, "invalid-argument", "Localização indisponível ou imprecisa.");
    const key = apiKey();
    fail(key, "failed-precondition", "O cálculo por GPS está desativado. Você pode informar a previsão manualmente.");
    const [service, order, profile, settings] = await Promise.all([
      read("expressRoutes/services/" + id), read("orders/" + id),
      read("profiles/couriers/" + auth.uid), read("expressRoutes/config")
    ]);
    const limits = ExpressRoutes.config({ expressRoutes: { config: settings } });
    fail(profile && (!profile.accessStatus || profile.accessStatus === "approved") && service?.courierId === auth.uid &&
      ["estimate", "live"].includes(service.privacy) && order?.status === "run",
    "permission-denied", "Autorize o GPS nesta ordem em execução para calcular.");
    fail(limits.routeDailyLimit > 0, "failed-precondition", "O cálculo por GPS está desativado pela administração.");
    const now = clock();
    if (service.estimate?.endAt > now && service.estimate.updatedAt >= now - limits.estimateSeconds * 1000 &&
      service.estimate.stage === (order.picked ? "destination" : "pickup")) return { id, cached: true };
    const limit = await db.ref("expressRoutes/limits/" + auth.uid + "/route").transaction(previous =>
      Number(previous || 0) > now - limits.estimateSeconds * 1000 ? undefined : now);
    fail(limit.committed, "resource-exhausted", "Aguarde a próxima atualização da previsão.");
    const day = new Date(now - 10800000).toISOString().slice(0, 10);
    const daily = await db.ref("expressRoutes/routeUsage/" + day).transaction(previous =>
      Number(previous || 0) >= limits.routeDailyLimit ? undefined : Number(previous || 0) + 1);
    fail(daily.committed, "resource-exhausted", "Limite diário de cálculos atingido. Informe a previsão manualmente.");
    const target = order.picked ? [service.destinationAddress, service.destinationCity] : [service.originAddress, service.originCity];
    const response = await request("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(7000),
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.distanceMeters,routes.duration" },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: lat, longitude: lng } } },
        destination: { address: target.join(", ") + ", Brasil" }, travelMode: "TWO_WHEELER",
        routingPreference: "TRAFFIC_AWARE", regionCode: "BR"
      })
    });
    fail(response.ok, "unavailable", "O cálculo por trajeto está indisponível. Informe a previsão manualmente.");
    const route = (await response.json()).routes?.[0];
    const seconds = /^\d+(?:\.\d+)?s$/.test(route?.duration || "") ? Number.parseFloat(route.duration) : NaN;
    fail(Number.isFinite(seconds) && seconds >= 0 && seconds <= 86400, "unavailable", "A rota está indisponível para este endereço.");
    return execute(auth, { action: "expressEstimateRoute", requestId: randomUUID(), input: { id } },
      { provider: "express-route-estimate", id, seconds, meters: route.distanceMeters, consentAt: service.consentAt, picked: !!order.picked });
  };
}

module.exports = { createExpressRouteEstimate };
