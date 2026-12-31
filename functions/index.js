"use strict";
const admin = require("firebase-admin");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { onValueCreated, onValueUpdated, onValueWritten } = require("firebase-functions/v2/database");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { setGlobalOptions } = require("firebase-functions/v2");
const { defineSecret, defineString } = require("firebase-functions/params");
const { createCommandHandler } = require("./commands");
const { deleteAccountWithAuth } = require("./admin-deletion");
const { createIhubCourier } = require("./ihub-courier");
const { createAnotaIntegration } = require("./anota-integration");
const { createSupportSettings } = require("./support-settings");
const { createDispatcher, createUpdateDispatcher, createOfferRoundProcessor } = require("./notifications");
const { DomainError, setStoreTrackingLogo, brandingScope, reconcileIhubDispatch, advanceFavoriteOffer, pruneExpressRoutes, setTrackingArrivalPreference } = require("./domain");
const { createCourierPhotoService } = require("./courier-photo");
const { createStoreLogoService } = require("./store-logo");
const { createOrderContact } = require("./order-contact");
const { createAndroidDecline } = require("./android-offer");
const { createChatBridge, ChatBridgeError } = require("./chat-bridge");
const { createShop, ShopError } = require("./shop");
const { createRouteEstimate } = require("./order-route-estimate");
const { createExpressRouteEstimate } = require("./express-route-estimate");
const { createPublicDeliveryRoute } = require("./public-delivery-route");
const { createCourierArrivalPoint } = require("./courier-arrival");
const { createCourierPosition, GPS_WRITER } = require("./courier-position");
const {releaseDueReturns}=require('./return-scheduler');
const { activateTariffs } = require("./tariff-scheduler");
const webPush = require("web-push");

const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId || (projectId !== "express-entregas-2-testes" && !projectId.startsWith("demo-express-entregas"))) throw new Error("Backend V2 restrito ao projeto de testes.");
admin.initializeApp(process.env.FUNCTIONS_EMULATOR === "true" ? { projectId, databaseURL: `https://${projectId}-default-rtdb.firebaseio.com` } : undefined);
setGlobalOptions({ region: "southamerica-east1", maxInstances: 5 });
const db = admin.database();
const gpsWriter = admin.initializeApp({ ...admin.app().options,
  databaseAuthVariableOverride: { uid: GPS_WRITER, expressLocationWriter: true } }, GPS_WRITER).database();
const execute = createCommandHandler(db, Date.now, createCourierPosition(db, gpsWriter));
const androidDecline = createAndroidDecline(db, execute);
const chatBridge = createChatBridge(db, Date.now, execute);
exports.chatBridge = onCall(async request => {
  try {
    return await chatBridge(request.auth, request.data);
  } catch (error) {
    if (error instanceof ChatBridgeError) throw new HttpsError(error.code, error.message);
    console.error("Falha na ponte chat–app", error.code || error.name);
    throw new HttpsError("internal", "Não foi possível concluir. Tente novamente.");
  }
});
// Loja própria (MVP): leitura pública e pedido do cliente sem login;
// ações do lojista exigem loja aprovada dentro do próprio handler.
const shop = createShop(db, Date.now, execute, () => openPrivateMediaBucket(), {
  // URL salva das imagens da loja: endpoint público shopImage abaixo
  // (objeto privado no bucket, sem makePublic).
  baseUrl: process.env.EXPRESS_SHOP_IMAGE_BASE_URL ||
    `https://southamerica-east1-${projectId}.cloudfunctions.net/shopImage`,
  lookupOwner: uid => admin.auth().getUser(uid),
  commercialPlans: process.env.FUNCTIONS_EMULATOR === "true" && projectId.startsWith("demo-express-entregas"),
  debitOnline: process.env.SHOP_DEBIT_ONLINE === "enabled",
  pixSecurity: process.env.SHOP_PIX_SECURITY === "enabled",
  mpNotificationUrl:
    `https://southamerica-east1-${projectId}.cloudfunctions.net/mercadoPagoWebhook`,
});
if (process.env.SHOP_PIX_SECURITY === "enabled") {
  const pixMailer = defineSecret("SHOP_PIX_MAIL_TOKEN");
  exports.onShopPixSecurity = onValueCreated({
    ref:"/shopPixSecurity/{uid}/events/{id}",region:"us-central1",retry:true,secrets:[pixMailer]
  }, event => require("./shop-pix-security").notify({
    db,...event.params,event:event.data.val(),secret:pixMailer.value(),from:process.env.SHOP_PIX_MAIL_FROM
  }));
}
exports.shop = onCall(async request => {
  try {
    const req = request.rawRequest;
    return await shop(request.auth, request.data, {ip:req?.ip || "",
      device:req?.get("user-agent"),location:[req?.get("x-appengine-city"),req?.get("x-appengine-region"),
        req?.get("x-appengine-country")].filter(Boolean).join(", ").slice(0,100)});
  } catch (error) {
    if (error instanceof ShopError) {
      throw new HttpsError(error.code, error.message, error.details || undefined);
    }
    console.error("Falha na loja própria", error.code || error.name);
    throw new HttpsError("internal", "Não foi possível concluir. Tente novamente.");
  }
});
// Webhook do Mercado Pago (Pix automático do lojista): confirma o
// pedido só após buscar o pagamento na conta da loja (shop.js).
exports.mercadoPagoWebhook = onRequest(
  { maxInstances: 5, timeoutSeconds: 20 }, async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (request.method !== "POST") {
      response.set("Allow", "POST").status(405).end(); return;
    }
    try {
      await shop.mercadoPagoWebhook(request.body || {});
      response.status(200).end();
    } catch (error) {
      console.error("Falha no webhook Mercado Pago", error.code || error.name);
      response.status(503).end();
    }
  });
exports.expireShopOrders = onSchedule({ schedule: "every 5 minutes", maxInstances: 1 },
  async () => {
    const expired = await shop.expireDue();
    // Fidelidade: conta entregues/retirados ainda não sincronizados
    // pelas telas (idempotente; ver shop-loyalty.js).
    const loyalty = await shop.syncLoyaltyDue().catch(() => null);
    return { ...expired, loyalty };
  });
// Leitura pública de logo/capa/fotos da loja própria. O objeto fica
// privado no bucket (makePublic falha com acesso público prevenido);
// aqui só sai shop-images/{storeUid}/arquivo.(jpg|png|webp), validado em
// shop-images.js. Aceita /shopImage/shop-images/... e ?path=shop-images/...
exports.shopImage = onRequest({ maxInstances: 5, timeoutSeconds: 15 }, async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.set("Allow", "GET, HEAD").status(405).end(); return;
  }
  const fromPath = String(request.path || "")
    .replace(/^\/shopImage(?=\/|$)/, "").replace(/^\/+/, "");
  const rawPath = fromPath || request.query?.path || "";
  try {
    const image = await shop.images.readPublic(rawPath);
    if (!image) {
      response.set("Cache-Control", "no-store").status(404).end(); return;
    }
    response.set({
      "Content-Type": image.contentType,
      "Content-Length": String(image.bytes.length),
      "Cache-Control": image.cacheControl,
      "X-Content-Type-Options": "nosniff",
    }).status(200).end(request.method === "HEAD" ? undefined : image.bytes);
  } catch (error) {
    console.error("Falha ao servir imagem da loja", error.code || error.name);
    response.set("Cache-Control", "no-store").status(503).end();
  }
});
exports.declineAndroidOffer = onRequest({ timeoutSeconds: 10 }, async (request, response) => {
  response.set("Cache-Control", "no-store");
  if (request.method !== "POST") { response.set("Allow", "POST").status(405).end(); return; }
  try { response.status(await androidDecline(request.is("application/json") ? request.body : null)).end(); }
  catch { response.status(503).end(); }
});
const isEmulator = process.env.FUNCTIONS_EMULATOR === "true";
const mediaBucket = defineString("EXPRESS_MEDIA_BUCKET", { default: "" });
function openPrivateMediaBucket() {
  const bucket = mediaBucket.value() || process.env.EXPRESS_COURIER_PHOTO_BUCKET ||
    (isEmulator && process.env.FIREBASE_STORAGE_EMULATOR_HOST ? projectId + ".firebasestorage.app" : "");
  return bucket ? admin.storage().bucket(bucket) : null;
}
const courierPhoto = createCourierPhotoService(db, openPrivateMediaBucket, DomainError);
const storeLogo = createStoreLogoService(db, openPrivateMediaBucket, { DomainError, setStoreTrackingLogo, brandingScope });
exports.storeTrackingLogo = onCall(async request => {
  try { return await storeLogo.call(request.auth, request.data); }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    throw new HttpsError("unavailable", "Não foi possível acessar a logomarca. Tente novamente.");
  }
});
exports.publicStoreLogo = onRequest({ maxInstances: 2, timeoutSeconds: 12 }, async (request, response) => {
  response.set("Cache-Control", "no-store");
  if (request.method !== "POST") { response.set("Allow", "POST").status(405).end(); return; }
  try {
    const logo = await storeLogo.publicLogo(request.is("application/json") ? request.body?.token : null);
    if (!logo) { response.status(404).end(); return; }
    response.json({ logo });
  } catch (_) { response.status(503).end(); }
});
exports.courierProfilePhoto = onCall(async request => {
  try { return await courierPhoto.call(request.auth, request.data); }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    throw new HttpsError("unavailable", "Não foi possível acessar a foto. Tente novamente.");
  }
});
const anotaCredentials = isEmulator ? null : defineSecret("ANOTA_PARTNER_CREDENTIALS");
const anotaIntegration = createAnotaIntegration(db, execute, () => {
  try {
    const value = isEmulator ? process.env.ANOTA_PARTNER_CREDENTIALS : anotaCredentials?.value();
    return JSON.parse(value || "{}");
  }
  catch { return {}; }
});
const anotaSecrets = anotaCredentials ? [anotaCredentials] : [];
exports.anotaIntegration = onCall({ secrets: anotaSecrets, timeoutSeconds: 120 }, async request => {
  try { return await anotaIntegration(request.auth, request.data); }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    throw new HttpsError("unavailable", "Anota.ai indisponível no momento. Tente novamente.");
  }
});
exports.pollAnotaOrders = onSchedule({ schedule: "every 1 minutes", maxInstances: 1, timeoutSeconds: 240, secrets: anotaSecrets },
  () => anotaIntegration.poll());
const supportSettings = createSupportSettings(db);
exports.supportSettings = onCall(async request => {
  try { return await supportSettings(request.auth, request.data); }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    throw new HttpsError("internal", "Não foi possível salvar as configurações de suporte.");
  }
});
const smartOffersReady = isEmulator ? { value: () => "true" } : defineString("EXPRESS_SMART_OFFERS_READY", { default: "false" });
const vapidPrivate = isEmulator ? null : defineSecret("EXPRESS_VAPID_PRIVATE_KEY");
const vapidPublic = isEmulator ? { value: () => "" } : defineString("EXPRESS_VAPID_PUBLIC_KEY", { default: "" });
const vapidSubject = isEmulator ? { value: () => "" } : defineString("EXPRESS_VAPID_SUBJECT", { default: "" });
const pushSecrets = process.env.FUNCTIONS_EMULATOR === "true" ? [] : [vapidPrivate];
function transports() {
  let web = null;
  if (vapidPublic.value() && vapidSubject.value()) {
    webPush.setVapidDetails(vapidSubject.value(), vapidPublic.value(), vapidPrivate.value());
    web = webPush;
  }
  return { messaging: admin.messaging(), web };
}
exports.orderCommand = onCall(async request => {
  const { action, input } = request.data || {};
  if (action === "setOfferDistribution" && input?.enabled === true && smartOffersReady.value() !== "true") {
    throw new HttpsError("failed-precondition", "Valide os aplicativos dos motoboys antes de ativar os convites privados.");
  }
  if (!isEmulator && (
    ["joinRoute", "leaveRoute"].includes(action) ||
    action === "createRoute" && input?.allowOtherStores === true
  )) {
    throw new HttpsError("failed-precondition", "Este recurso pertence a uma atualização posterior.");
  }
  try {
    if (action === "deleteAccountPermanently") {
      return await deleteAccountWithAuth(request.auth, request.data, execute, admin.auth(), DomainError,
        (uid, role) => role === "courier" ? courierPhoto.removeForDeletedCourier(uid) : storeLogo.removeForDeletedStore(uid));
    }
    return await execute(request.auth, request.data);
  }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    console.error("Falha na operação V2", error.code || error.name);
    throw new HttpsError("internal", "Não foi possível concluir. Tente novamente com a mesma operação.");
  }
});
const ihubToken = defineSecret("IHUB_WEBHOOK_TOKEN");
const ihubPinReady = isEmulator ? {value:()=>"true"} : defineString('EXPRESS_IFOOD_PIN_READY',{default:'false'});
const ihubCourier = createIhubCourier(db, execute, () => ihubToken.value(), Date.now, fetch, () => ihubPinReady.value()==='true');
exports.onIhubOrderNotification = onValueWritten({ ref: "/ihub/orders/{storeUid}/{sourceKey}", region: "us-central1", retry: true }, async event => {
  const before = event.data.before.val()?.externalOrder;
  const after = event.data.after.val()?.externalOrder;
  const received = !before?.stage && after?.stage === "received";
  const ready = after?.stage === "ready" && after.fulfillment === "merchant" && !after.dispatchId &&
    (before?.stage !== "ready" || before?.fulfillment !== "merchant");
  const at = Date.parse(event.time);
  if ((!received && !ready) || !(at > 0) || Date.now() >= at + 300000) return;
  const { storeUid, sourceKey } = event.params;
  await db.ref(`pushUpdates/platform_${sourceKey}_${after.stage}`).transaction(current => current || {
    action: "platform-order", stage: after.stage, sourceKey, recipients: [storeUid], createdAt: at, expiresAt: at + 300000,
  });
});
exports.ihubCourier = onCall({ secrets: [ihubToken] }, async request => {
  try { return await ihubCourier(request.auth, request.data); }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    console.error("Falha na chamada iFood", error.code || error.name);
    throw new HttpsError("internal", "Não foi possível concluir a chamada. Tente novamente no mesmo pedido.");
  }
});
exports.onIhubDeliveryUpdated = onValueUpdated({ ref: "/ihub/orders/{storeUid}/{sourceKey}", region: "us-central1", retry: true, secrets: [ihubToken] }, async event => {
  const before = event.data.before.val()?.externalOrder;
  const after = event.data.after.val()?.externalOrder;
  const { storeUid, sourceKey } = event.params;
  if (after?.dispatchMode === "live" && (before?.stage !== after.stage || before?.codeRequired !== after.codeRequired)) {
    const now = Date.now();
    await db.ref().transaction(current => current === null ? {} : reconcileIhubDispatch(current, storeUid, sourceKey, now), undefined, false);
  }
  const enteredReady = after?.stage === "ready" && after.fulfillment === "merchant" && !after.dispatchId &&
    (before?.stage !== "ready" || before?.fulfillment !== "merchant");
  if (!enteredReady || Date.now() - Date.parse(event.time) > 10 * 60_000) return;
  try {
    await ihubCourier.automatic(storeUid, sourceKey);
  } catch (error) {
    if (!(error instanceof DomainError) || error.code === "unavailable") throw error;
    console.warn("Chamada iFood continua disponível no painel", error.code);
  }
});

exports.onOrderPickedIhubDispatch = onValueUpdated({ ref: "/orders/{orderId}", region: "us-central1", retry: true, secrets: [ihubToken] }, async event => {
  const before = event.data.before.val();
  const after = event.data.after.val();
  if (before?.picked || !after?.picked) return;
  if (!ihubCourier.dispatchEligible(after)) return;
  const result = await ihubCourier.notifyDispatch(event.params.orderId);
  // Pendência com tentativas restantes: relança para o retry do gatilho
  // tentar de novo com backoff; a coleta nunca é desfeita por isso.
  if (result.pending && result.attempts < 5) throw new Error("ihub-dispatch-pending");
});
const orderContact = createOrderContact(db);
exports.orderContact = onCall(async request => {
  try { return await orderContact(request); }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    throw new HttpsError("internal", "Não foi possível consultar o contato.");
  }
});
const routesKey = isEmulator ? null : defineSecret("EXPRESS_ROUTES_API_KEY");
const expressRouteCostsAllowed = process.env.EXPRESS_ROUTE_ESTIMATES_ENABLED === "true";
const expressRouteEstimate = createExpressRouteEstimate(db, execute, () =>
  expressRouteCostsAllowed ? (routesKey ? routesKey.value() : process.env.EXPRESS_ROUTES_API_KEY) : "");
exports.expressRouteEstimate = onCall({ secrets: expressRouteCostsAllowed && routesKey ? [routesKey] : [] }, async request => {
  try { return await expressRouteEstimate(request.auth, request.data); }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    throw new HttpsError("unavailable", "Previsão indisponível. Informe um horário manualmente.");
  }
});
const courierArrivalPoint = createCourierArrivalPoint(db, () => routesKey ? routesKey.value() : process.env.EXPRESS_ROUTES_API_KEY);
exports.courierArrivalPoint = onCall({ secrets: routesKey ? [routesKey] : [] }, async request => {
  try { return { point: await courierArrivalPoint(request.auth, request.data) }; }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    throw new HttpsError("unavailable", "Não foi possível localizar a próxima parada.");
  }
});
const routeEstimate = createRouteEstimate(db, () => routesKey ? routesKey.value() : process.env.EXPRESS_ROUTES_API_KEY);
exports.orderRouteEstimate = onCall({ secrets: routesKey ? [routesKey] : [] }, async request => {
  try { return { estimate: await routeEstimate(request.auth, request.data) }; }
  catch (error) {
    if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
    throw new HttpsError("unavailable", "Não foi possível calcular o trajeto.");
  }
});
const publicDeliveryRoute = createPublicDeliveryRoute(db, () => routesKey ? routesKey.value() : process.env.EXPRESS_ROUTES_API_KEY);
exports.publicDeliveryRoute = onRequest({ secrets: routesKey ? [routesKey] : [], maxInstances: 2, timeoutSeconds: 15 }, async (request, response) => {
  response.set("Cache-Control", "no-store");
  if (request.method !== "POST") { response.set("Allow", "POST").status(405).end(); return; }
  const token = request.is("application/json") ? request.body?.token : null;
  try { response.json({ estimate: await publicDeliveryRoute(token) }); }
  catch { response.status(503).json({ estimate: null }); }
});
exports.publicArrivalPreference = onRequest({ maxInstances: 2, timeoutSeconds: 15 }, async (request, response) => {
  response.set("Cache-Control", "no-store");
  if (request.method !== "POST") { response.set("Allow", "POST").status(405).end(); return; }
  const { token, enabled } = request.is("application/json") ? request.body || {} : {};
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) || typeof enabled !== "boolean") {
    response.status(400).json({ error: "invalid_preference" }); return;
  }
  try {
    const now = Date.now();
    const tracking = (await db.ref("publicTracking/" + token).get()).val();
    if (tracking?.revoked !== false || !(tracking.expiresAt > now) || !["open", "run"].includes(tracking.status)) {
      response.status(404).json({ error: "tracking_unavailable" }); return;
    }
    let preference;
    await db.ref().transaction(state => {
      preference = state && setTrackingArrivalPreference(state, token, enabled, now);
      return state === null ? {} : preference?.state;
    }, undefined, false);
    if (!preference) { response.status(404).json({ error: "tracking_unavailable" }); return; }
    response.json({ enabled: preference.enabled });
  } catch { response.status(503).json({ error: "preference_unavailable" }); }
});

exports.onPushJobCreated = onValueCreated({ ref: "/pushJobs/{jobId}", region: "us-central1", secrets: pushSecrets }, async event => { const t = transports(); return createDispatcher(db, t.messaging, Date.now, t.web)(event.params.jobId); });
exports.onPushJobRenewed = onValueUpdated({ ref:'/pushJobs/{jobId}',region:'us-central1',secrets:pushSecrets },async event=>{
  const before=event.data.before.val(),after=event.data.after.val();
  if(after?.slot!==0||before?.generation===after.generation)return;
  const {messaging,web}=transports();
  return createDispatcher(db,messaging,Date.now,web)(event.params.jobId);
});
exports.onOfferRoundCreated = onValueCreated({ ref: "/offerJobs/{jobId}", region: "us-central1", timeoutSeconds: 180, secrets: pushSecrets }, async event => { const t = transports(); return createOfferRoundProcessor(db, t.messaging, Date.now, t.web)(event.params.jobId); });
function advanceFavorite(id,job,phase,now){
  return db.ref().transaction(state=>state===null?{}:advanceFavoriteOffer(state,id,job,phase,now)?state:undefined,undefined,false);
}
exports.onFavoriteOfferCreated = onValueCreated({ ref: "/favoriteOfferJobs/{orderId}", region: "us-central1", timeoutSeconds: 180, retry: true }, async event => {
  const job = event.data.val();
  const id = event.params.orderId;
  for (const [phase, at] of [["warning", job.expiresAt - 30000], ["expire", job.expiresAt]]) {
    const wait = Math.min(120000, Math.max(0, at - Date.now()));
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    await advanceFavorite(id,job,phase,Date.now());
  }
});
const { needsCapacityCheck, queueLowAvailability } = require("./courier-availability-alert");
exports.onCourierAvailabilityChanged = onValueWritten({ ref: "/courierPresence/{uid}", region: "us-central1" }, async event => {
  if (!needsCapacityCheck(event.data.before.val(), event.data.after.val())) return;
  const now = Date.now();
  await db.ref().transaction(state => state === null ? {} : queueLowAvailability(state, now) ? state : undefined, undefined, false);
});

const { queuePaymentReminders } = require("./courier-payments");
exports.processPushReminders = onSchedule({ schedule: "every 5 minutes", secrets: pushSecrets }, async () => {
  const now=Date.now();
  await db.ref().transaction(state => {
    if (state === null) return null;
    const pruned = pruneExpressRoutes(state, now);
    const reminded = queuePaymentReminders(state, now) > 0;
    return queueLowAvailability(state, now) || reminded ? state : pruned;
  }, undefined, false);
  await activateTariffs(db,now);
  await releaseDueReturns(db,now);
  const [favorites,rounds]=await Promise.all([db.ref('favoriteOfferJobs').get(),db.ref('offerJobs').get()]);
  for(const [id,job] of Object.entries(favorites.val()||{})) {
    if(job.expiresAt<=now+30000) await advanceFavorite(id,job,job.expiresAt<=now?'expire':'warning',now);
  }
  const { messaging, web }=transports();
  const processRound=createOfferRoundProcessor(db,messaging,Date.now,web);
  for(const [id,job] of Object.entries(rounds.val()||{})) {
    if(job.expiresAt<=now) await processRound(id);
  }
  const due = await db.ref("pushJobs").orderByChild("nextAt").endAt(Date.now()).limitToFirst(100).get();
  for (const id of Object.keys(due.val() || {})) {
    const t = transports(); await createDispatcher(db, t.messaging, Date.now, t.web)(id);
  }
  const retries=await db.ref('pushUpdateRetries').orderByChild('nextAt').endAt(now).limitToFirst(100).get();
  for(const id of Object.keys(retries.val()||{})){const t=transports();await createUpdateDispatcher(db,t.messaging,Date.now,t.web)(id);}
});

const {createAlertNotification}=require('./alert-notifications');
exports.onAlertCreated=onValueCreated({ref:'/alerts/{alertId}',region:'us-central1'},event=>createAlertNotification(db)(event.params.alertId));
exports.onOrderUpdateCreated = onValueCreated({ ref: "/pushUpdates/{eventId}", region: "us-central1", secrets: pushSecrets }, async event => { const t = transports(); return createUpdateDispatcher(db, t.messaging, Date.now, t.web)(event.params.eventId); });

// Retorna somente a chave pública. A chave privada permanece no Secret Manager.
const { createNotificationTools } = require('./notification-tools');
const notificationTools = createNotificationTools(db, () => ({vapidPublicKey:vapidPublic.value()}));
exports.notificationTools = onCall(async request => {
  try { return await notificationTools(request.auth, request.data); }
  catch(error) {
    if(error instanceof DomainError) throw new HttpsError(error.code,error.message);
    console.error('Falha na ferramenta de notificações',error.code||error.name);
    throw new HttpsError('internal','Não foi possível preparar a notificação. Tente novamente.');
  }
});

const shopAlerts = require("./shop-alerts");
exports.onDeliveryShopAlert = onValueWritten({
  ref: "/shopOrders/{orderId}", region: "us-central1", retry: true,
}, event => shopAlerts.enqueue(db, event));
exports.onDeliveryTripAlert = onValueUpdated({
  ref: "/orders/{orderId}", region: "us-central1", retry: true,
}, event => shopAlerts.enqueue(db, event, true));
