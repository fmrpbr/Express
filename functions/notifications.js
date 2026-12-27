"use strict";
const { createHash, randomUUID } = require("node:crypto");
const { eligibleOrder, FIVE_MINUTES, courierSlots, COURIER_CAPACITY, accessAllowed,canTakeOrder,offerAllowed } = require("./domain");
const Policy=require('./notification-policy');
const { acceptsOfferNotice, offerPickupCities } = require('./express-routes');
const { androidMessage, offerKey } = require("./android-offer");
const Offers=require('./offer-distribution');
const City = require("./city-access");
const {validWebEndpoint}=Policy;
const CHANNELS=Policy.LEGACY;
const activeRouteOffer = (ad, now) => ad?.status === 'active' && ad.validUntil > now && ad.departure > now;
const isCurrentDevice = (state, uid, device) => device.platform === "android"
  ? state.fcmTokens?.[uid]?.[device.id]?.token === device.token
  : state.pushSubscriptions?.[uid]?.[device.id]?.endpoint === device.endpoint;
function eligibleRecipient(state, uid, order, kind, orderId, now=Date.now()) {
  const prefs = state.pushPreferences?.[uid] || {};
  return accessAllowed(state.profiles?.couriers?.[uid]) && state.courierPresence?.[uid]?.availableForWork === true &&
    canTakeOrder(state,uid,order,orderId) && offerAllowed(order,uid,now) &&
    (!order.assignedCourierId || order.assignedCourierId === uid) && prefs.enabled !== false &&
    prefs[kind === "quote" ? "quotes" : "orders"] !== false;
}
function createDispatcher(db, messaging, clock = Date.now, webPush = null) {
  return async function dispatch(jobId) {
    const now = clock();
    let job;
    const claimId = randomUUID();
    await db.ref(`pushJobs/${jobId}`).get();
    const claim = await db.ref(`pushJobs/${jobId}`).transaction(current => {
      if (!current) return {};
      if (current.nextAt > now || current.leaseUntil > now) return;
      job = current;
      return { ...current, leaseUntil: now + 120000, claimId };
    });
    if (!claim.committed || claim.snapshot.val()?.claimId !== claimId) return;
    job = claim.snapshot.val();
    const root = (await db.ref().get()).val() || {};
    const order = root.orders?.[job.orderId];
    if (!eligibleOrder(order, now) || order.offerGeneration !== job.generation || (order.status === "cotacao" ? "quote" : "order") !== job.kind) {
      await db.ref(`pushJobs/${jobId}`).transaction(current => current === null ? {} : current.generation === job.generation ? null : undefined);
      return;
    }
    const category = job.slot > 0 ? "reminder" : job.kind;
    const title = job.slot > 0 ? "Pedido aguardando resposta" : job.kind === "quote" ? "Nova cotação disponível" : "Novo pedido disponível";
    const body = "Abra o Express Entregas para consultar a solicitação.";
    for (const uid of Object.keys(root.courierPresence || {})) {
      if (!eligibleRecipient(root, uid, order, job.kind, job.orderId, clock()) || (category === "reminder" && root.pushPreferences?.[uid]?.reminders === false)) continue;
      const native = Object.entries(root.fcmTokens?.[uid] || {}).map(([id, entry]) => ({ ...entry, id, platform: "android" }));
      const web = Object.entries(root.pushSubscriptions?.[uid] || {}).map(([id, entry]) => ({ ...entry, id, platform: "web" }));
      const seen = new Set();
      for (const device of [...native, ...web]) {
        const address = device.token || device.endpoint;
        if (!address || seen.has(address) || (device.platform === "web" && (!webPush || !validWebEndpoint(device.endpoint)))) continue;
        seen.add(address);
        const deliveryId = createHash("sha256").update(`${job.orderId}:${job.generation}:${job.slot}:${uid}:${address}`).digest("hex");
        const deliveryRef = db.ref(`pushDeliveries/${deliveryId}`);
        // Uma submissão por evento/dispositivo. Resultado incerto não é reenviado automaticamente.
        const delivery = await deliveryRef.transaction(current => current ? undefined : { status: "submitting", createdAt: now, claimId });
        if (!delivery.committed || delivery.snapshot.val()?.claimId !== claimId || delivery.snapshot.val()?.status !== "submitting") continue;
        // Revalidar estado, ON/OFF e preferências imediatamente antes do envio.
        const fresh = (await db.ref().get()).val() || {};
        const latest = fresh.orders?.[job.orderId];
        if (!isCurrentDevice(fresh, uid, device) || !eligibleOrder(latest, clock()) || latest.offerGeneration !== job.generation || !eligibleRecipient(fresh, uid, latest, job.kind, job.orderId, clock()) ||
          (category === "reminder" && fresh.pushPreferences?.[uid]?.reminders === false)) {
          await deliveryRef.update({ status: "cancelled" }); continue;
        }
        try {
          if (device.platform === "android") {
            const key = job.kind === "order" ? offerKey(latest, "public") : "";
            await messaging.send(await androidMessage({ device: { ...fresh.fcmTokens[uid][device.id], id: device.id }, uid,
              delivery: deliveryRef, data: { type: job.kind, category, orderId: job.orderId, notificationId: deliveryId },
              title, body, ttl: 300000, now: clock(), key, order: latest }));
          } else {
            await webPush.sendNotification({ endpoint: device.endpoint, keys: device.keys }, JSON.stringify({ title, body, orderId: job.orderId, type: job.kind, category, tag: deliveryId }), { TTL: 300 });
          }
          await deliveryRef.update({ status: "sent", sentAt: clock() });
        } catch (error) {
          const invalid = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(error.code) || [404, 410].includes(error.statusCode);
          if (invalid) await db.ref(`${device.platform === "android" ? "fcmTokens" : "pushSubscriptions"}/${uid}/${device.id}`).remove();
          await deliveryRef.update({ status: invalid ? "invalid" : "failed", code: String(error.code || error.statusCode || "unknown").slice(0, 120) });
        }
      }
    }
    // Não ressuscitar o job removido por aceite/cancelamento nem sobrescrever uma nova geração.
    await db.ref(`pushJobs/${jobId}`).transaction(current => {
      if (!current) return {};
      if (current.generation !== job.generation || current.slot !== job.slot) return;
      const { leaseUntil, claimId, ...rest } = current;
      return { ...rest, nextAt: clock() + FIVE_MINUTES, slot: current.slot + 1 };
    });
  };
}
function createOfferNotificationDispatcher(db,messaging,clock=Date.now,webPush=null){
  return async function dispatchOffer(jobId){
    const job=(await db.ref(`offerJobs/${jobId}`).get()).val();
    if(!job)return;
    const root=(await db.ref().get()).val()||{};
    const order=root.orders?.[job.orderId],queue=root.offerRounds?.[job.orderId];
    if(!order||!queue||queue.generation!==job.generation||queue.round!==job.round||order.offerGeneration!==job.generation||!['open','route_open'].includes(order.status))return;
    const now=clock(),title='Nova oferta de entrega';
    const body=`Responda à oferta da rodada ${job.round} em até ${Math.max(1,Math.ceil((queue.expiresAt-now)/1000))} segundos.`;
    for(const uid of queue.pendingCourierIds||[]){
      const prefs=root.pushPreferences?.[uid]||{};
      if(prefs.enabled===false||prefs.orders===false||!root.profiles?.couriers?.[uid]||!Offers.isCurrentOffer(root,uid,job.orderId,order,clock()))continue;
      const devices=[...Object.entries(root.fcmTokens?.[uid]||{}).map(([id,d])=>({...d,id,platform:'android'})),...Object.entries(root.pushSubscriptions?.[uid]||{}).map(([id,d])=>({...d,id,platform:'web'}))];
      const seen=new Set();
      for(const device of devices){
        const address=device.token||device.endpoint;
        if(!address||seen.has(address)||(device.platform==='web'&&(!webPush||!validWebEndpoint(device.endpoint))))continue;
        seen.add(address);
        const deliveryId=createHash('sha256').update(`offer:${job.orderId}:${job.generation}:${job.round}:${uid}:${address}`).digest('hex');
        const deliveryRef=db.ref(`pushDeliveries/${deliveryId}`),claimId=randomUUID();
        const claimed=await deliveryRef.transaction(current=>current?undefined:{status:'submitting',claimId,createdAt:now});
        if(!claimed.committed||claimed.snapshot.val()?.claimId!==claimId)continue;
        const latest=(await db.ref().get()).val()||{};
        const latestOrder=latest.orders?.[job.orderId];
        const activeRound = latest.offerRounds?.[job.orderId];
        if(!isCurrentDevice(latest,uid,device)||activeRound?.generation!==job.generation||activeRound?.round!==job.round||
          !latestOrder||!eligibleRecipient(latest,uid,latestOrder,'order',job.orderId,clock())||!Offers.isCurrentOffer(latest,uid,job.orderId,latestOrder,clock())||
          latest.pushPreferences?.[uid]?.enabled===false||latest.pushPreferences?.[uid]?.orders===false){
          await deliveryRef.update({status:'cancelled'});continue;
        }
        try{
          if(device.platform==='android')await messaging.send(await androidMessage({
            device: { ...latest.fcmTokens[uid][device.id], id: device.id }, uid, delivery: deliveryRef,
            data: { type: 'order', category: 'order', orderId: job.orderId, round: String(job.round), notificationId: deliveryId },
            title, body, ttl: Math.max(1000, activeRound.expiresAt - clock()), now: clock(),
            key: offerKey(latestOrder, 'round', activeRound), order: latestOrder
          }));
          else await webPush.sendNotification({endpoint:device.endpoint,keys:device.keys},JSON.stringify({title,body,orderId:job.orderId,type:'order',category:'order',round:job.round,tag:deliveryId}),{TTL:Math.max(1,Math.ceil((queue.expiresAt-clock())/1000)),urgency:'high'});
          await deliveryRef.update({status:'sent',sentAt:clock()});
        }catch(error){
          const invalid=['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(error.code)||[404,410].includes(error.statusCode);
          if(invalid)await db.ref(`${device.platform==='android'?'fcmTokens':'pushSubscriptions'}/${uid}/${device.id}`).remove();
          await deliveryRef.update({status:invalid?'invalid':'failed',code:String(error.code||error.statusCode||'unknown').slice(0,120)});
        }
      }
    }
  };
}
function createOfferRoundProcessor(db,messaging,clock=Date.now,webPush=null){
  const dispatch=createOfferNotificationDispatcher(db,messaging,clock,webPush);
  return async function processRound(jobId){
    const job=(await db.ref(`offerJobs/${jobId}`).get()).val();if(!job)return;
    let root=(await db.ref().get()).val()||{},queue=root.offerRounds?.[job.orderId];
    if(!queue||queue.generation!==job.generation||queue.round!==job.round)return;
    await dispatch(jobId);
    const wait=Math.max(0,Number(queue.expiresAt)-clock());
    if(wait)await new Promise(resolve=>setTimeout(resolve,wait));
    const now=clock();
    const claim=await db.ref().transaction(current=>{
      if(!current)return;
      const state=current;
      const domain = require('./domain');
      const result=Offers.advanceRound(state,job,now,domain.publicOrder,domain.canTakeOrder);
      if (result.exhausted) {
        const order = state.orders[job.orderId];
        const previous = structuredClone(order);
        order.openToCity = true;
        order.revision = Number(order.revision || 0) + 1;
        order.updatedAt = now;
        domain.projectOrder(state,job.orderId,order,previous,now);
        state.pushUpdates ||= {};
        state.pushUpdates[`city_offer_${job.orderId}_${job.generation}`] = {orderId:job.orderId,action:'offer-city-open',recipients:[order.storeId],createdAt:now};
      }
      return result.advanced?state:undefined;
    },undefined,false);
    return claim.committed;
  };
}
function createUpdateDispatcher(db, messaging, clock = Date.now, webPush = null) {
  return async function dispatchUpdate(eventId) {
    const eventRef=db.ref(`pushUpdates/${eventId}`);
    const event=(await eventRef.get()).val();
    if(!event||!Array.isArray(event.recipients))return;
    if(event.expiresAt && event.expiresAt<=clock()) {await db.ref(`pushUpdateRetries/${eventId}`).remove();return;}
    const root=(await db.ref().get()).val()||{};
    if(event.action==='operational-alert' && (!root.alerts?.[event.alertId] || root.alerts[event.alertId].cancelledAt || root.alerts[event.alertId].expiresAt<=clock()))return;
    const availabilityAlert = event.action === "low-courier-availability";
    if (availabilityAlert && root.lowCourierAvailability?.[event.city] !== eventId) return;
    const expressRouteOffer = event.action === 'express-route-offer';
    const routeAd = expressRouteOffer ? root.expressRoutes?.catalog?.[event.adId] : null;
    if (expressRouteOffer && (root.expressRoutes?.config?.enabled !== true || !activeRouteOffer(routeAd, clock()))) return;
    const pickupCities = expressRouteOffer ? offerPickupCities(root, routeAd) : null;
    let nextRetry=null,foreignInFlight=false;
    const platformOrder=event.action==='platform-order';
    const isAnota = event.provider === "anota";
    const platformName = isAnota ? "Anota.ai" : "iFood";
    const favorite = ['favorite-offer','favorite-warning'].includes(event.action);
    const paymentReminder=event.action==='courier-payment-reminder';
    const category=availabilityAlert||paymentReminder||['operational-alert','rain-signal'].includes(event.action)?'alert':platformOrder||favorite?'order':event.action==='notification-test'?Policy.category(event.category):'update';
    const titles={'notification-test':'Teste de notificação Express','operational-alert':'Novo alerta operacional','rain-signal':'Chuva sinalizada na sede',finish:'Entrega concluída','report-payment':'Pagamento informado','confirm-payment':'Recebimento confirmado','report-courier-payments':'Pagamento informado','confirm-courier-payments':'Recebimento confirmado','toggle-pay':'Atualização de pagamento',saveDeliveryProof:'Comprovante digital registrado',reportOccurrence:'Ocorrência registrada',resolveOccurrence:'Ocorrência tratada',submitDeliveryRating:'Você recebeu uma avaliação'};
    const favoriteMessages = { 'favorite-offer':['Você tem uma oferta exclusiva','Responda no Express em até 2 minutos.'], 'favorite-warning':['Faltam 30 segundos','Aceite ou recuse a oferta exclusiva no Express.'],
      'favorite-declined':['Oferta exclusiva recusada','Você pode liberar o pedido para os motoboys da cidade.'], 'favorite-expired':['Prazo da oferta exclusiva encerrado','Você pode liberar o pedido para os motoboys da cidade.'],
      'offer-city-open':['Pedido disponível na cidade','As rodadas terminaram sem aceite. O pedido foi liberado para os motoboys elegíveis.'],
      'ihub-cancelled':['Pedido cancelado no iFood','O cancelamento foi registrado no Express. Confira o histórico.'],
      'anota-cancelled':['Pedido cancelado no Anota.ai','O cancelamento foi registrado no Express. Confira o histórico.'],
      'ihub-return':['Devolução necessária','O iFood cancelou o pedido após a coleta. O motoboy precisa devolver o pedido à loja.'],
      'anota-return':['Devolução necessária','O Anota.ai cancelou o pedido após a coleta. O motoboy precisa devolver o pedido à loja.'],
      'confirmIhubReturn':['Devolução confirmada','O motoboy confirmou a devolução à loja. A corrida foi encerrada no histórico.'] };
    const expressRoute=event.action==='express-route';
    const title=availabilityAlert?'Poucos motoboys disponíveis':expressRouteOffer?'Nova oferta no Express Rotas':expressRoute?'Express Rotas':favoriteMessages[event.action]?.[0]|| (platformOrder?(event.stage==='ready'?'Pedido ' + platformName + ' pronto para retirada':'Novo pedido ' + platformName):event.action==='announcement'?event.title:titles[event.action]||'Sua entrega foi atualizada');
    const body=availabilityAlert?'Há apenas 1 motoboy disponível em '+event.cityName+'. Se puder atender, ative sua disponibilidade no Express.':expressRouteOffer?'Há um deslocamento disponível. Abra o Express Rotas para conferir.':expressRoute?(event.label || "Confira a atualização no Express."):favoriteMessages[event.action]?.[1]|| (platformOrder?'Confira o pedido em Plataformas, no Express.':event.action==='notification-test'?'Teste de aviso e som. Confira o toque neste dispositivo.':event.action==='rain-signal'?'Dois ou mais motoboys sinalizaram chuva. Confira a condição no painel. A taxa não foi ativada.':event.action==='operational-alert'?'Há um aviso novo na central de alertas. Abra o Express para conferir.':event.action==='announcement'?event.body:event.action==='finish'?'Confira a entrega e informe o pagamento quando realizado.':event.action==='report-payment'?'Confira sua conta e confirme o recebimento no aplicativo.':event.action==='saveDeliveryProof'?'O comprovante da entrega está disponível no pedido.':event.action==='reportOccurrence'?'Uma ocorrência foi registrada para esta entrega. Abra o pedido para conferir.':event.action==='resolveOccurrence'?'A administração atualizou a tratativa de uma ocorrência.':event.action==='submitDeliveryRating'?(event.raterRole==='store'?'O lojista avaliou a entrega. Confira sua nota geral no Express.':'Uma avaliação foi registrada para esta entrega.'):'Abra o Express Entregas para acompanhar.');
    const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
    const finalTitle=paymentReminder?(event.level==='60'?'Pague o motoboy antes de fechar':'Pagamento ao motoboy pendente'):title;
    const finalBody=paymentReminder?('Faltam '+money(event.amount)+' de '+event.count+(event.count===1?' corrida':' corridas')+' em aberto. Pague via Pix ou dinheiro e informe no Express; o motoboy confirma o recebimento.'):event.action==='report-courier-payments'?('A loja informou o pagamento de '+money(event.amount)+' ('+event.count+(event.count===1?' corrida':' corridas')+'). Confira sua conta e confirme o recebimento.'):event.action==='confirm-courier-payments'?('O motoboy confirmou o recebimento de '+money(event.amount)+' ('+event.count+(event.count===1?' corrida':' corridas')+').'):body;
    const data=paymentReminder?{type:'courier-payment',category}:availabilityAlert?{type:'courier-capacity',category}:expressRouteOffer?{type:'express-route',offer:'1',category}:expressRoute?{type:'express-route',category,...(event.orderId&&{orderId:event.orderId})}:favorite?{type:'order',orderId:event.orderId,category}:platformOrder?{type:'platform-order',category}:event.action==='notification-test'?{type:'test',category,eventId}:event.action==='rain-signal'?{type:'admin-rain',category}:event.action==='operational-alert'?{type:'alert',alertId:event.alertId,category}:event.action==='announcement'?{type:'announcement',noticeId:event.noticeId,category}:{type:'update',orderId:event.orderId,category};
    for(const uid of [...new Set(event.recipients)]) {
      if(!accessAllowed(root.profiles?.stores?.[uid])&&!accessAllowed(root.profiles?.couriers?.[uid])&&root.notificationAccounts?.[uid]?.role!=='admin')continue;
      if (availabilityAlert && (!City.approvedIn(root.profiles?.couriers?.[uid], event.city) ||
        City.courierCity(root, uid) !== event.city || root.pushPreferences?.[uid]?.enabled === false)) continue;
      if (expressRouteOffer && !acceptsOfferNotice(root.profiles?.stores?.[uid], root.pushPreferences?.[uid], pickupCities)) continue;
      if(favorite) {
        const order=root.orders?.[event.orderId];
        if(!order||!eligibleRecipient(root,uid,order,'order',event.orderId,clock()))continue;
      }
      if(platformOrder){
        const provider = isAnota ? root.anota : root.ihub;
        const order = provider?.orders?.[uid]?.[event.sourceKey]?.externalOrder;
        const stage = order?.stage;
        if(!stage||['completed','cancelled'].includes(stage)||event.stage==='ready'&&(stage!=='ready'||order.dispatchId))continue;
      }
      if(category==='alert'&&event.action!=='notification-test'&&root.pushPreferences?.[uid]?.alerts===false)continue;
      const devices=[...Object.entries(root.fcmTokens?.[uid]||{}).map(([id,d])=>({...d,id,platform:'android'})),...Object.entries(root.pushSubscriptions?.[uid]||{}).map(([id,d])=>({...d,id,platform:'web'}))];
      const seen=new Set();
      for(const device of devices) {
        if(event.testTarget&&(device.platform!==event.testTarget.platform||device.id!==event.testTarget.id))continue;
        const address=device.token||device.endpoint;
        if(!address||seen.has(address)||(device.platform==='web'&&!validWebEndpoint(device.endpoint)))continue;
        seen.add(address);
        const id=createHash('sha256').update(`update:${eventId}:${uid}:${address}`).digest('hex');
        if(device.platform==='web'&&!webPush){if(event.action==='notification-test')await db.ref(`pushTestResults/${uid}/${eventId}/devices/${id}`).set({status:'failed',platform:'web',code:'web-push/not-configured'});continue;}
        const delivery=db.ref(`pushDeliveries/${id}`),claimId=randomUUID(),now=clock();
        const claim=await delivery.transaction(current=>{
          if(current && !(current.status==='retry'&&current.nextAt<=now&&current.attempts<3))return;
          return {status:'submitting',createdAt:current?.createdAt||now,attempts:(current?.attempts||0)+1,claimId};
        });
        if(!claim.committed||claim.snapshot.val()?.claimId!==claimId) {
          const current=claim.snapshot.val();if(current?.status==='submitting')foreignInFlight=true;if(current?.status==='retry'&&current.attempts<3)nextRetry=Math.min(nextRetry??Infinity,current.nextAt);
          continue;
        }
        const attempts=claim.snapshot.val().attempts;
        const testRef=event.action==='notification-test'?db.ref(`pushTestResults/${uid}/${eventId}/devices/${id}`):null;
        try {
          // Revalidate account/device ownership after claiming; logout and account switch cancel delivery.
          const path=`${device.platform==='android'?'fcmTokens':'pushSubscriptions'}/${uid}/${device.id}`;
          const current=(await db.ref(path).get()).val();
          if(!current||(current.token||current.endpoint)!==address){await delivery.update({status:'cancelled'});if(testRef)await testRef.set({status:'cancelled',platform:device.platform});continue;}
          const profilesNow=(await db.ref('profiles').get()).val()||{};
          if(!accessAllowed(profilesNow.stores?.[uid])&&!accessAllowed(profilesNow.couriers?.[uid])&&root.notificationAccounts?.[uid]?.role!=='admin'){await delivery.update({status:'cancelled'});continue;}
          if (availabilityAlert && (!City.approvedIn(profilesNow.couriers?.[uid], event.city) ||
            (await db.ref("lowCourierAvailability/" + event.city).get()).val() !== eventId)) {
            await delivery.update({status:"cancelled"});
            continue;
          }
          if (expressRouteOffer) {
            const [preferences, offer, enabled] = await Promise.all([
              db.ref(`pushPreferences/${uid}`).get(), db.ref(`expressRoutes/catalog/${event.adId}`).get(), db.ref('expressRoutes/config/enabled').get()
            ]);
            const activeAd = offer.val();
            if (event.expiresAt <= clock() || enabled.val() !== true || !activeRouteOffer(activeAd, clock()) ||
                !acceptsOfferNotice(profilesNow.stores?.[uid], preferences.val(), offerPickupCities(root, activeAd))) {
              await delivery.update({status:'cancelled'});
              continue;
            }
          }
          if(category==='alert'&&event.action!=='notification-test'&&(await db.ref(`pushPreferences/${uid}/alerts`).get()).val()===false){await delivery.update({status:'cancelled'});continue;}
          if(event.action==='operational-alert'){const alertNow=(await db.ref(`alerts/${event.alertId}`).get()).val();if(!alertNow||alertNow.cancelledAt||alertNow.expiresAt<=clock()){await delivery.update({status:'cancelled'});continue;}}
          let key = "", offerOrder = null;
          if(favorite){const latest=(await db.ref().get()).val()||{};const order=latest.orders?.[event.orderId];
            if(order?.status!=='open'||order.favoriteOffer?.status!=='pending'||order.favoriteOffer.createdAt!==event.createdAt||!eligibleRecipient(latest,uid,order,'order',event.orderId,clock())){await delivery.update({status:'cancelled'});continue;}
            key = offerKey(order, "favorite");
            offerOrder = order;
          }
          const ttl=favorite||expressRouteOffer?Math.max(1000,event.expiresAt-clock()):300000;
          if(device.platform==='android')await messaging.send(await androidMessage({
            device: { ...current, id: device.id }, uid, delivery, data: { ...data, notificationId: id },
            title:finalTitle, body:finalBody, ttl, now: clock(), key, order: offerOrder
          }));
          else await webPush.sendNotification({endpoint:device.endpoint,keys:device.keys},JSON.stringify({title:finalTitle,body:finalBody,...data,tag:id}),{TTL:Math.ceil(ttl/1000),urgency:'high'});
          await delivery.update({status:'sent',sentAt:clock()});if(testRef)await testRef.set({status:'sent',platform:device.platform,at:clock()});
        }catch(error){
          const f=Policy.failure(error);const retry=f.retryable&&attempts<3;const nextAt=clock()+60000*attempts;
          if(f.invalid)await db.ref(`${device.platform==='android'?'fcmTokens':'pushSubscriptions'}/${uid}/${device.id}`).remove();
          await delivery.update({status:f.invalid?'invalid':retry?'retry':'failed',code:f.code,...(retry?{nextAt}:{})});
          if(retry)nextRetry=Math.min(nextRetry??Infinity,nextAt);
          if(testRef)await testRef.set({status:f.invalid?'invalid':retry?'retry':'failed',platform:device.platform,code:f.code});
        }
      }
    }
    if(nextRetry!==null)await db.ref(`pushUpdateRetries/${eventId}`).set({nextAt:nextRetry});
    else if(!foreignInFlight)await db.ref(`pushUpdateRetries/${eventId}`).remove();
  };
}
module.exports={createDispatcher,createUpdateDispatcher,createOfferNotificationDispatcher,createOfferRoundProcessor,eligibleRecipient,validWebEndpoint,CHANNELS};
