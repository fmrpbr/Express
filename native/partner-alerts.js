"use strict";
// Exclusivo do pacote Android Parceiros. O token nunca é persistido em JS.
function partnerAlerts({push,settings,storage,command,test,account,openOrders,uuid,newOrders}) {
  const ownerKey="express.partner.owner",deviceKey="express.partner.device";
  let owner="",pending="",generation=0,chain=Promise.resolve(),listeners;
  const queue=task=>{
    const next=chain.then(task);
    chain=next.catch(()=>{});
    return next;
  };
  const valid=(uid,g)=>!!uid && uid===owner && g===generation && account()===uid;
  const bind=uid=>settings.bindOfferNotifications({owner:uid,courier:false});
  let requesting=false;
  const listen=()=>listeners ||= Promise.all([settings.addListener("managedNoticeAction",event=>{
    if(!owner) pending=event.owner;
    else if(valid(event.owner,generation)) openOrders();
  }),push.addListener("registration",()=>{
    if(!requesting && owner && storage.getItem(ownerKey)===owner)
      register("resume").catch(()=>{});
  })]);
  async function token() {
    let ok,bad,timer;
    try {
      requesting=true;
      let accept,reject;
      const result=new Promise((resolve,fail)=>{accept=resolve;reject=fail;});
      ok=await push.addListener("registration",entry=>accept(entry.value));
      bad=await push.addListener("registrationError",()=>reject(Error("FCM")));
      timer=setTimeout(()=>reject(Error("timeout")),18000);
      push.register().catch(reject);
      return await result;
    } finally {
      requesting=false;
      clearTimeout(timer);
      await Promise.allSettled([ok?.remove(),bad?.remove()]);
    }
  }
  function register(action) {
    const uid=owner,g=generation;
    const active=()=>valid(uid,g);
    return queue(async()=>{
      if(!active()) return;
      const enable=action==="enable";
      if(!enable && storage.getItem(ownerKey)!==uid) return "Toque em Ativar para receber avisos neste aparelho.";
      let permission=await push.checkPermissions();
      if(enable && permission.receive.startsWith("prompt")) permission=await push.requestPermissions();
      if(permission.receive!=="granted") return "Libere as notificações nas configurações do Android.";
      if(!active()) return;
      const info=await settings.prepare({courier:false});
      if(!info.managedAlerts || !info.notificationSchema) throw Error("channels");
      const value=await token();
      if(!active()) return;
      const deviceId=storage.getItem(deviceKey)||uuid();
      storage.setItem(deviceKey,deviceId);
      await bind(uid);
      if(!active()) return;
      const response=await command("registerDevice",{deviceId,token:value,managedAlerts:true,
        notificationSchema:info.notificationSchema,enable});
      if(!active()) return;
      if(response?.data?.notificationSchema!==info.notificationSchema) throw Error("schema");
      storage.setItem(ownerKey,uid);
      if(action==="test") {
        const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
        if(!active()) return;
        const id=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
        const event=await test({action:"test",category:"update",target:{platform:"android",id}});
        if(!event?.eventId) throw Error("test");
        return "Teste solicitado. Confira o aviso na barra de notificações do Android.";
      }
      if(!newOrders()) return "Aparelho registrado. Ative Novo pedido nas preferências da loja para receber esses avisos.";
      return "Aparelho registrado no Firebase. Confira as preferências da loja e use Enviar teste.";
    });
  }
  function disconnect(logout=false) {
    generation++;
    if(logout) {owner="";pending="";}
    storage.removeItem(ownerKey);
    return queue(async()=>{
      await bind("");
      const deviceId=storage.getItem(deviceKey);
      if(deviceId) await command("detachPushDevice",{platform:"android",deviceId});
      return "Avisos desativados neste aparelho.";
    });
  }
  async function session(uid) {
    if(owner!==uid) generation++;
    owner=uid;
    const g=generation;
    await listen();
    if(!valid(uid,g)) return;
    if(pending===uid) openOrders();
    pending="";
    if(storage.getItem(ownerKey)===uid) await register("resume");
    else await queue(()=>bind(""));
  }
  async function run(button,action) {
    const box=button.closest(".push-check");
    const output=box.querySelector('[role="status"]');
    if(box.dataset.busy) return;
    box.dataset.busy="1";
    for(const b of box.querySelectorAll("button")) b.disabled=true;
    output.textContent="Conferindo o aparelho…";
    try {
      output.textContent=await (action==="disable"?disconnect():register(action)) || "Abra o painel novamente.";
    } catch {
      output.textContent="Não foi possível confirmar. Verifique a conexão e a permissão do Android e tente novamente.";
    } finally {
      delete box.dataset.busy;
      for(const b of box.querySelectorAll("button")) b.disabled=false;
    }
  }
  function clearSession(){
    generation++;
    owner=pending="";
    storage.removeItem(ownerKey);
    return queue(()=>bind(""));
  }
  return {session,run,register,disconnect,clearSession};
}
if(typeof module==="object") module.exports=partnerAlerts;
