"use strict";
const { createHash, randomUUID } = require("node:crypto");
const { DomainError } = require("./domain");
const Tariffs = require("./tariffs");
const City = require("./city-access");
const defaults = require("./default-rates.json");
const { automaticIfoodDestination } = require("./external-integrations");

const fail = (condition, message, code = "failed-precondition") => {
  if (!condition) throw new DomainError(code, message);
};
const field = (value, max = 120) => typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, max) : "";
const amount = value => Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function deliveryFields(details, now) {
  const delivery = details.delivery || {};
  const address = delivery.deliveryAddress || details.deliveryAddress || {};
  const customer = details.customer || {};
  const collectionNotes = [];
  const methods = Array.isArray(details.payments?.methods) ? details.payments.methods : [];
  let paymentIssue = methods.length ? "" : "A forma de pagamento do pedido ainda não foi informada pelo iFood.";
  let card = false;
  for (const payment of methods) {
    if (payment?.prepaid === true || payment?.type === "ONLINE") continue;
    const value = Number(payment?.value);
    if (payment?.type !== "OFFLINE" || !["CASH", "CREDIT", "DEBIT"].includes(payment.method) || !Number.isFinite(value) || value <= 0) {
      paymentIssue = "Confira a forma de cobrança deste pedido no iFood antes de solicitar a entrega.";
      continue;
    }
    card ||= payment.method !== "CASH";
    const change = Number(payment.cash?.changeFor);
    collectionNotes.push(`Receber do cliente ${amount(value)} em ${payment.method === "CASH" ? "dinheiro" : "cartão"}` +
      (Number.isFinite(change) && change > 0 ? ` (troco para ${amount(change)})` : ""));
  }
  const phone = field(customer.phone?.number, 160);
  const localizer = field(customer.phone?.localizer, 32);
  const contactNote = phone && localizer ? `Localizador da ligação iFood: ${localizer}` : "";
  const observation = field(delivery.observations || details.observations, 500);
  const scheduledAt = details.orderTiming === "SCHEDULED" ? Date.parse(details.schedule?.deliveryDateTimeStart) : NaN;
  const fields = {
    serviceType: "delivery", serviceDate: Tariffs.toInput(Number.isFinite(scheduledAt) ? scheduledAt : now).slice(0, 10),
    client: field(customer.name, 160), phone,
    clientStreet: field(address.streetName, 160), clientNumber: field(address.streetNumber, 160),
    clientNeighborhood: field(address.neighborhood), city: field(address.city),
    clientReference: [address.complement, address.reference].map(value => field(value, 160)).filter(Boolean).join(" · ").slice(0, 160),
    notes: [...collectionNotes, observation, contactNote].filter(Boolean).join(" · ").slice(0, 500),
    paymentMethod: card ? "card" : "money", importantNotes: Boolean(observation || collectionNotes.length),
  };
  const incomplete = !fields.client || !fields.clientStreet || !fields.clientNumber || !fields.clientNeighborhood || !fields.city;
  return { fields, issue: incomplete ? "O pedido está sem nome ou endereço completo no iFood." : paymentIssue,
    paidOnline: methods.length > 0 && !paymentIssue && !collectionNotes.length };
}

function createIhubCourier(db, execute, secret, clock = Date.now, fetcher = fetch, pinReady = () => false) {
  const read = async path => (await db.ref(path).get()).val();
  async function ihub(path, body, kind = 'pin') {
    const token = secret();
    fail(token, "A integração iFood aguarda configuração.");
    try {
      const response = await fetcher("https://ihub.arcn.com.br/api/" + path, {
        ...(body && { method:'POST',body:JSON.stringify(body) }),
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body && { 'Content-Type':'application/json' }) }, redirect: "error", signal: AbortSignal.timeout(8000),
      });
      if (body && [400,422].includes(response.status)) throw new DomainError('invalid-argument', kind === 'dispatch' ? 'O iHub recusou o despacho deste pedido.' : 'O iFood recusou o PIN. Confira o código com o cliente.');
      if (body && response.status===404) throw new DomainError('failed-precondition', kind === 'dispatch' ? 'O iHub não localizou este pedido para despacho.' : 'O iFood não disponibilizou a validação deste pedido. Registre uma ocorrência e peça orientação à loja.');
      if (!response.ok) throw new Error("unavailable");
      return await response.json();
    } catch (error) {
      if(error instanceof DomainError) throw error;
      throw new DomainError("unavailable", "Não foi possível consultar o pedido no iHub. Tente novamente.");
    }
  }

  async function verifyPin(auth, input) {
    const {orderId,code} = input;
    fail(typeof orderId==='string' && /^[\w-]{1,128}$/.test(orderId) && typeof code==='string' && /^\d{4}$/.test(code),'Informe os quatro dígitos do PIN.','invalid-argument');
    const [courier,delivery] = await Promise.all([read(`profiles/couriers/${auth.uid}`),read(`orders/${orderId}`)]);
    const linked = delivery?.externalOrder;
    fail(courier && (!courier.accessStatus || courier.accessStatus==='approved') && delivery?.courierId===auth.uid,
      'Somente o motoboy desta corrida pode validar o PIN.','permission-denied');
    fail(delivery.status==='run'&&delivery.picked&&linked?.provider==='ifood'&&linked.stage!=='cancelled'&&/^ihub-[a-f0-9]{64}$/.test(linked.sourceKey),
      'Valide o PIN após coletar um pedido iFood em andamento.');
    if (linked.codeConfirmed) return { ok:true };
    const source = (await read(`ihub/orders/${delivery.storeId}/${linked.sourceKey}`))?.externalOrder;
    fail(source?.dispatchId===orderId&&source.dispatchMode==='live'&&source.stage!=='cancelled'&&(linked.codeRequired||source.codeRequired)&&
      /^[A-Za-z0-9_-]{1,128}$/.test(source.id)&&/^[A-Fa-f0-9-]{36}$/.test(source.merchantId),'Este pedido não tem PIN pendente.');
    const link = await read(`ihub/merchants/${source.merchantId}`);
    fail(link?.storeUid===delivery.storeId&&!link.sandbox,'O vínculo desta loja com o iFood precisa ser conferido.');
    const now=clock();
    const attempts=await db.ref(`ihubPinAttempts/${orderId}`).transaction(previous=>{
      const recent=(previous?.recent||[]).filter(at=>at>now-600000);
      return recent.length<5&&!(recent.at(-1)>now-5000)?{recent:[...recent,now]}:undefined;
    });
    fail(attempts.committed,'Aguarde antes de tentar validar o PIN novamente.','resource-exhausted');
    const verified=await ihub('orders/verify-delivery-code',{domain:'www.expressentregas.com.br',merchantId:source.merchantId,orderId:source.id,code});
    fail(verified?.success===true,'O iFood não confirmou o PIN. Confira o código e tente novamente.');
    return execute(auth,{ action:'confirmIhubPin',orderId,requestId:randomUUID() },{ key:linked.sourceKey,verifiedPin:true });
  }


  const MAX_DISPATCH_ATTEMPTS = 5;

  function dispatchEligible(order) {
    const linked = order?.externalOrder;
    return Boolean(order?.picked && linked?.provider === "ifood" &&
      linked.dispatchMode === "live" && linked.stage !== "cancelled" &&
      /^ihub-[a-f0-9]{64}$/.test(linked.sourceKey || "") &&
      !linked.dispatchNotifiedAt);
  }

  // Avisa o iHub que o pedido saiu para entrega (action=dispatch) quando o
  // motoboy coleta. Idempotente pela trava em ihubDispatchJobs/{orderId}:
  // repetir a coleta ou o gatilho não repete a chamada. Falha do iHub não
  // desfaz a coleta; fica registrada como pendência com limite de tentativas.
  async function notifyDispatch(orderId) {
    fail(typeof orderId === "string" && /^[\w-]{1,128}$/.test(orderId), "Pedido inválido.", "invalid-argument");
    const order = await read(`orders/${orderId}`);
    if (!dispatchEligible(order)) return { skipped: true };
    const jobRef = db.ref(`ihubDispatchJobs/${orderId}`);
    const now = clock();
    const claim = await jobRef.transaction(job => {
      if (job?.notifiedAt || job?.status === "skipped") return undefined;
      if (Number(job?.attempts || 0) >= MAX_DISPATCH_ATTEMPTS) return undefined;
      if (job?.status === "sending" && now - Number(job.updatedAt || 0) < 60_000) return undefined;
      return { status: "sending", attempts: Number(job?.attempts || 0) + 1,
        createdAt: job?.createdAt || now, updatedAt: now, storeId: order.storeId,
        sourceKey: order.externalOrder.sourceKey };
    });
    if (!claim.committed) {
      const job = (await jobRef.get()).val();
      return job?.notifiedAt ? { already: true, notifiedAt: job.notifiedAt }
        : { pending: true, attempts: Number(job?.attempts || 0) };
    }
    const attempts = claim.snapshot.val().attempts;
    try {
      const linked = order.externalOrder;
      const source = (await read(`ihub/orders/${order.storeId}/${linked.sourceKey}`))?.externalOrder;
      fail(source?.dispatchId === orderId && source.dispatchMode === "live" && source.stage !== "cancelled" &&
        /^[A-Za-z0-9_-]{1,128}$/.test(source.id) && /^[A-Fa-f0-9-]{36}$/.test(source.merchantId),
        "Pedido iFood não vinculado para despacho.");
      const link = await read(`ihub/merchants/${source.merchantId}`);
      fail(link?.storeUid === order.storeId && !link.sandbox,
        "O vínculo desta loja com o iFood precisa ser conferido.");
      const result = await ihub("ifood/action",
        { domain: "www.expressentregas.com.br", merchantId: source.merchantId, orderId: source.id, action: "dispatch" },
        "dispatch");
      fail(result?.success !== false, "O iHub não confirmou o despacho.");
      const notifiedAt = clock();
      await Promise.all([
        jobRef.update({ status: "notified", notifiedAt, updatedAt: notifiedAt, lastError: null }),
        db.ref(`orders/${orderId}/externalOrder`).update({ dispatchNotifiedAt: notifiedAt }),
        db.ref(`ihub/orders/${order.storeId}/${linked.sourceKey}/externalOrder`).update({ dispatchNotifiedAt: notifiedAt }),
      ]);
      return { notified: true, notifiedAt, attempts };
    } catch (error) {
      const failedAt = clock();
      await jobRef.update({ status: attempts >= MAX_DISPATCH_ATTEMPTS ? "failed" : "pending",
        updatedAt: failedAt, lastError: String(error.code || error.name || "unavailable").slice(0, 80) });
      return { pending: true, attempts, error: error.code || "unavailable" };
    }
  }

  async function handle(auth, input, automatic = false) {
    fail(auth?.uid, "Entre na conta da loja.", "unauthenticated");
    if(input?.action==='verifyPin')return verifyPin(auth,input);
    fail(["details", "quote", "dispatch"].includes(input?.action) && /^ihub-[a-f0-9]{64}$/.test(input?.sourceKey || ""), "Selecione o pedido iFood na aba Plataformas.", "invalid-argument");
    const review = input.action === "details";
    const key = input.sourceKey;
    const uid = auth.uid;
    const [store, source] = await Promise.all([read(`profiles/stores/${uid}`), read(`ihub/orders/${uid}/${key}`)]);
    fail(store && (!store.accessStatus || store.accessStatus === "approved"), "Acesse uma loja aprovada.", "permission-denied");
    const order = source?.externalOrder;
    if (automatic && (!store?.address || !automaticIfoodDestination(store, order))) return;
    fail(order?.provider === "ifood", "Pedido iFood não encontrado nesta loja.", "not-found");
    if (!review && order.dispatchId) return { orderId: order.dispatchId, mode: order.dispatchMode, already: true };
    const eligible = ["preparing", "ready"].includes(order.stage) && order.fulfillment === "merchant";
    if (review) fail(["merchant", "platform"].includes(order.fulfillment), "Este pedido não tem entrega registrada no iFood.");
    else fail(eligible, "A chamada de entrega própria fica disponível a partir do preparo.");
    const { id, merchantId } = order;
    fail(/^[A-Za-z0-9_-]{1,128}$/.test(id) && /^[A-Fa-f0-9-]{36}$/.test(merchantId), "Pedido externo inválido.");
    const link = await read(`ihub/merchants/${merchantId}`);
    fail(link?.storeUid === uid, "O iFood não está vinculado a esta loja.", "permission-denied");
    const [sandbox, rawOrder] = await Promise.all([ihub("sandbox"), ihub(`orders/${merchantId}/${id}`)]);
    const sandboxEnabled = sandbox.enabled ?? sandbox.sandboxEnabled ?? sandbox.sandbox_enabled ?? sandbox.sandboxMode ?? sandbox.sandbox_mode;
    fail(typeof sandboxEnabled === "boolean", "Não foi possível confirmar o ambiente do iHub.");
    const virtual = sandbox.merchant || sandbox.store || sandbox.sandboxMerchant || sandbox.sandbox_merchant;
    const virtualMerchant = virtual?.merchant_id || virtual?.merchantId || virtual?.id || sandbox.merchantId || sandbox.merchant_id;
    const details = rawOrder.order || rawOrder.data || rawOrder;
    fail(details.id === id && (!details.merchant?.id || details.merchant.id === merchantId), "O iHub não confirmou este pedido para a loja.");
    if (sandboxEnabled) fail(virtualMerchant === merchantId, "Use o cadastro vinculado à loja virtual para testar no sandbox.");
    else fail(details.isTest !== true && !details.sandbox_scenario && !link.sandbox && merchantId !== virtualMerchant, "Pedidos de teste são atendidos apenas no sandbox.");

    const now = clock();
    const { fields, issue, paidOnline } = deliveryFields(details, now);
    const ownDelivery = (details.delivery?.deliveredBy || details.deliveredBy) === "MERCHANT";
    const completed = ["CANCELLED", "CONCLUDED", "DISPATCHED"].includes(details.lastStatus || details.status);
    const [config, cityTariffs] = sandboxEnabled ? [{}, {}] : await Promise.all([read('config'), read('cityTariffProposals/'+City.cityForProfile(store))]);
    const cityState = { config:config||{}, cityTariffProposals:{[City.cityForProfile(store)]:cityTariffs||{}} };
    const operationCity = City.cityForProfile(store);
    let dispatchNote = issue;
    if (order.dispatchId) dispatchNote = order.dispatchMode === "sandbox" ? "Chamada simulada no sandbox." : "Motoboy já solicitado.";
    else if (order.fulfillment === "platform" || !ownDelivery) dispatchNote = "Entrega da plataforma iFood.";
    else if (completed) dispatchNote = "O pedido já saiu da etapa de retirada no iFood.";
    else if (!eligible) dispatchNote = "A chamada manual fica disponível a partir do preparo.";
    else if (!sandboxEnabled && !store.address) dispatchNote = "Cadastre o endereço de coleta em Perfil da loja.";
    else if (!sandboxEnabled && (store.cityId || config?.cities) && (!City.cities(cityState)[operationCity]?.enabled || !City.resolveDestination(cityState,operationCity,fields.city))) dispatchNote = 'O destino do iFood não está habilitado para esta loja.';
    else if (!sandboxEnabled && order.codeRequired && !pinReady()) dispatchNote = "Este pedido exige PIN de entrega. A chamada pelo Express aguarda a liberação no piloto.";

    const canDispatch = !dispatchNote;
    if (automatic && (!canDispatch || !automaticIfoodDestination(store, order, fields))) return;
    if (!review) fail(canDispatch, dispatchNote);
    const preview = canDispatch ? createHash("sha256").update(JSON.stringify({ fields, sandboxEnabled, pickup: store.address || "" })).digest("hex") : "";
    if (input.action !== "dispatch") {
      const withTariff = canDispatch && !sandboxEnabled;
      const rates = City.activeRates(cityState,operationCity,now) || Tariffs.resolve(config || {}, now, defaults);
      const rain = Tariffs.rain(config || {}, now);
      const zones = withTariff ? Object.keys(rates.zones || {}).map(zone => ({ zone, fee: Tariffs.price({ ...fields, selectedZone: zone }, rates, rain, now).fee })) : [];
      return { fields, paidOnline, canDispatch, dispatchNote, codeRequired: order.codeRequired === true,
        preview, sandbox: sandboxEnabled, orderCode: source.orderCode, pickup: store.address || "",
        destination: `${fields.clientStreet}, ${fields.clientNumber} · ${fields.clientNeighborhood}, ${fields.city}`, zones };
    }
    if (!automatic) fail(input.preview === preview, "Os dados do pedido mudaram. Abra a solicitação novamente para conferir.");
    const mode = sandboxEnabled ? "sandbox" : "live";
    return execute(auth, { action: "dispatchIhubOrder", requestId: randomUUID(), input: { key, zone: input.zone, fee: input.fee, ...(input.urgencyCents !== undefined && { urgencyCents: input.urgencyCents }) } },
      { key, id, merchantId, mode, fields, pickup: store.address || "", automatic, pinEnabled:pinReady() });
  }
  const call = (auth, input) => handle(auth, input);
  call.automatic = (uid, sourceKey) => handle({ uid }, { action: "dispatch", sourceKey }, true);
  call.notifyDispatch = notifyDispatch;
  call.dispatchEligible = dispatchEligible;
  return call;
}

module.exports = { createIhubCourier, deliveryFields };
