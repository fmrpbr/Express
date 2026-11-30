(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ExpressNotificationPolicy=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const PREVIOUS_SCHEMA='sound-v1';
const SCHEMA='sound-v2';
const AUDIBLE_SCHEMA='sound-v2-audible';
const LEGACY={order:'express_orders_v2',quote:'express_quotes_v2',reminder:'express_reminders_v2',update:'express_updates_v2',alert:'express_updates_v2'};
const PREVIOUS_CHANNELS={order:'express_orders_sound_v1',quote:'express_quotes_sound_v1',reminder:'express_reminders_sound_v1',update:'express_updates_sound_v1',alert:'express_alerts_sound_v1'};
const channelIds=suffix=>Object.fromEntries(Object.entries(PREVIOUS_CHANNELS).map(([kind,id])=>[kind,id.replace('sound_v1',suffix)]));
const CHANNELS=channelIds('sound_v2');
const AUDIBLE_CHANNELS=channelIds('audible_v2');
const OFFER_CHANNEL='express_courier_offers_v2';
const LABELS={order:'Novos pedidos',quote:'Novas cotações',reminder:'Lembretes',update:'Atualizações de entregas',alert:'Alertas operacionais'};
function category(value){return Object.hasOwn(CHANNELS,value)?value:'update';}
function isBellSchema(schema){return schema===SCHEMA||schema===AUDIBLE_SCHEMA;}
function normalizeSchema(schema){return schema===PREVIOUS_SCHEMA||isBellSchema(schema)?schema:'legacy';}
function channel(device,kind){
  const schema=normalizeSchema(device.notificationSchema);
  const offer=device.offerSound===true&&kind==='order';
  if(isBellSchema(schema)){
    if(offer)return schema===AUDIBLE_SCHEMA?'express_courier_offers_audible_v2':'express_courier_offers_sound_v2';
    return (schema===AUDIBLE_SCHEMA?AUDIBLE_CHANNELS:CHANNELS)[category(kind)];
  }
  if(schema===PREVIOUS_SCHEMA)return offer?OFFER_CHANNEL:PREVIOUS_CHANNELS[category(kind)];
  return LEGACY[category(kind)];
}
function sound(device,kind){
  const schema=normalizeSchema(device.notificationSchema);
  if(isBellSchema(schema))return 'express_bell';
  if(schema===PREVIOUS_SCHEMA)return device.offerSound===true&&kind==='order'?'express_offer':'express_alert';
  return 'default';
}
function validWebEndpoint(endpoint){try{const u=new URL(endpoint);return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&(u.hostname==='fcm.googleapis.com'||u.hostname==='web.push.apple.com'||u.hostname.endsWith('.push.services.mozilla.com')||u.hostname.endsWith('.notify.windows.com'));}catch(_){return false;}}
function failure(error){const code=String(error?.code||error?.statusCode||'unknown').slice(0,120);return {code,invalid:['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(code)||[404,410].includes(error?.statusCode),retryable:['messaging/server-unavailable','messaging/quota-exceeded','messaging/message-rate-exceeded'].includes(code)||[429,503].includes(error?.statusCode)};}
return {SCHEMA,AUDIBLE_SCHEMA,PREVIOUS_SCHEMA,normalizeSchema,isBellSchema,LEGACY,CHANNELS,LABELS,category,channel,sound,validWebEndpoint,failure};
});
