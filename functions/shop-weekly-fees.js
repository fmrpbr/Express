"use strict";
const {createHash}=require("node:crypto");
const {buildPixBrCode}=require("./pix-brcode");

const DAY=86400000;
const VERSION="express-100-v1";
const CNPJ="67731179000128";
const RECEIVER="DIMENSION SOLUTIONS LTDA";
const localDay=ms=>Math.floor((ms-10800000)/DAY);
const iso=day=>new Date(day*DAY).toISOString().slice(0,10);
const nextDay=(day,weekday)=>day+((weekday-new Date(day*DAY).getUTCDay()+7)%7 || 7);
const hash=s=>createHash("sha256").update(s).digest("hex").slice(0,24);
const validDay=x=>Number.isInteger(x)&&x>=0&&x<7;
const latest=s=>Object.values(s.windows||{}).sort((a,b)=>b.start-a.start)[0];
const currentDay=(w,day)=>w.change && day>=w.change.from ? w.change.weekday : w.weekday;
function dueDay(w,day) {
  const rule=Object.values(w.calendar||{}).filter(c=>c.from<=day).sort((a,b)=>b.from-a.from)[0];
  return nextDay(day,rule?.weekday??w.weekday);
}

// O mesmo ID em storeOrders cobre pedidos do Delivery e corridas avulsas.
// Somente dados gerados pelo servidor. Não copiar endereços, chaves ou telefones.
function additions(state,uid,orders,now,trial) {
  const windows=Object.values(state.windows||{}).sort((a,b)=>b.start-a.start);
  const rows={};
  for (const [id,o] of Object.entries(orders||{})) {
    if (!o || o.storeId!==uid || o.status!=="done" || o.kind==="route" ||
        o.fulfillment==="pickup" || !o.courierId || !Number.isSafeInteger(o.completed) ||
        !Number.isSafeInteger(o.created) || o.created>o.completed || o.completed>now) continue;
    if (trial && o.created >= trial.start && o.created < trial.trialEnd) continue;
    const k="r"+hash(id);
    if (state.rows?.[k]) continue;
    const w=windows.find(x=>o.created>=x.start && (!x.end || o.completed<x.end));
    if (!w) continue;
    const due=iso(dueDay(w,localDay(o.completed)));
    rows[k]={code:String(o.orderCode||id).slice(0,60),completed:o.completed,
      origin:o.manualOrigin==="loja-propria"?"Delivery":"Entregas",due,cents:100};
  }
  return rows;
}

function invoices(s,uid,now) {
  const grouped=new Map();
  for(const [id,row] of Object.entries(s.rows||{})){
    if(!grouped.has(row.due)) grouped.set(row.due,[]);
    grouped.get(row.due).push({...row,id});
  }
  return [...grouped].sort(([a],[b])=>b.localeCompare(a)).map(([due,lines])=>{
    lines.sort((a,b)=>a.completed-b.completed||a.id.localeCompare(b.id));
    const cents=lines.reduce((sum,l)=>sum+l.cents,0);
    const txid=hash(uid+"|"+due+"|"+lines.map(l=>l.id).join(","));
    const payment=s.payments?.[due];
    return {due,lines,cents,txid,status:payment?.status ||
      (due>iso(localDay(now))?"open":due<iso(localDay(now))?"overdue":"due"),
      updated:payment?.at||null,reason:payment?.reason||""};
  });
}

// 4.0.5: resumo somente leitura para a central financeira do titular.
// Não cria linhas nem altera faturas; status derivado como em invoices().
function summarizeWeeklyFees(state,now,month) {
  const s=state||{enabled:false};
  const bills=invoices(s,"resumo",now);
  const totals={open:0,due:0,overdue:0,reported:0,review:0,paid:0,waived:0};
  let deliveries=0,paidMonthCents=0;
  for(const bill of bills){
    if(Object.hasOwn(totals,bill.status)) totals[bill.status]+=bill.cents;
    deliveries+=bill.lines.length;
    if(bill.status==="paid" && bill.due.startsWith(month)) paidMonthCents+=bill.cents;
  }
  const w=latest(s);
  return {enabled:Boolean(s.enabled),active:Boolean(s.enabled && w && !w.end),
    deliveries,paidMonthCents,...totals,
    dueCents:totals.due+totals.overdue+totals.review};
}

module.exports=async function weeklyFees({read,transact,approvedStore,requireAdmin,fail,key,clock,validPixKey,commercialPlans},auth,input={}) {
  const op=input.operation||"view";
  const admin=input.storeUid!==undefined;
  if(admin) requireAdmin(auth);
  const uid=admin?key(input.storeUid,"Loja"):(await approvedStore(auth)).uid;
  const profile=await read("profiles/stores/"+uid);
  fail(profile && !profile.deletionPending,"Loja indisponível.");
  const now=clock(),today=localDay(now);
  if(op==="courierPix"){
    const ids=input.ids;
    fail(!admin && Array.isArray(ids) && ids.length>0 && ids.length<=200 && new Set(ids).size===ids.length,
      "Selecione até 200 corridas distintas.");
    const orders=await read("storeOrders/"+uid);
    const lines=ids.map(id=>orders?.[key(id,"Corrida")]);
    const first=lines[0],pix=first?.paymentPix;
    fail(pix?.key && pix.holder && first.courierId && lines.every(o=>o?.storeId===uid &&
      o.courierId===first.courierId && o.status==="done" && !o.paid && o.paymentStatus!=="reported" &&
      o.paymentPix?.key===pix.key && o.paymentPix?.holder===pix.holder && o.fee>0),
      "Confira os pagamentos e as chaves de cada corrida antes de pagar.");
    const cents=lines.reduce((total,o)=>total+Math.round(o.fee*100),0);
    fail(cents===input.cents,"Valor atualizado. Reabra a lista de pagamentos.");
    const brCode=buildPixBrCode({key:pix.key,receiverName:pix.holder,city:"ARACRUZ",
      amountCents:cents,txid:hash(uid+"|"+ids.slice().sort().join(","))});
    return {cents,brCode,receiver:pix.key,holder:pix.holder,count:ids.length};
  }
  const path="expressWeeklyFees/"+uid;
  const receiverPath="expressWeeklyReceiver";
  const initial={revision:0,enabled:false};
  const [before,receiver,contract]=await Promise.all([read(path),read(receiverPath),read("shopSubscriptions/stores/"+uid)]);
  let s=before||initial;
  const trial = commercialPlans ? await read("storefronts/"+uid+"/commercialTrial") : null;
  const exempt = !!(trial && now < trial.trialEnd) || !!(contract && (contract.exempt || contract.founder) && (!contract.end || contract.end>now));
  if(op==="receiver"){
    requireAdmin(auth);
    fail(admin && auth.token.auth_time*1000>=now-600000,"Entre novamente como administrador para cadastrar a chave.");
    fail(input.confirm===input.pix && input.cnpj===CNPJ,"Confira a chave e o CNPJ da Express.");
    const pix=validPixKey(input.pix);
    fail(pix===CNPJ || /^[a-z0-9._%+-]+@[a-z0-9.-]+$/i.test(pix) ||
      /^\+[0-9]+$/.test(pix) || /^[a-f0-9-]{36}$/i.test(pix),"Use uma chave da conta empresarial da Express.");
    await transact(receiverPath,old=>{
      fail(!old?.pix,"Já existe uma chave. A substituição requer revisão de segurança.");
      return {pix,by:auth.uid,at:now};
    });
    return weeklyFees({read,transact,approvedStore,requireAdmin,fail,key,clock,validPixKey,commercialPlans},auth,{storeUid:uid});
  }
  const orders=s.windows?await read("storeOrders/"+uid):null;
  if(op!=="view" || Object.keys(additions(s,uid,orders,now,trial)).length) {
    const result=await transact(path,raw=>{
      const state=raw||{...initial};
      if(op!=="view") fail(input.revision===state.revision,"Houve uma atualização. Abra a conta novamente.");
      const fresh=additions(state,uid,orders,now,trial);
      for (const row of Object.values(fresh)) {
        // Uma linha tardia não reabre uma fatura já informada ou quitada.
        if(state.payments?.[row.due]) {
          const w=latest(state);
          row.due=iso(nextDay(today,currentDay(w,today)));
        }
      }
      if(Object.keys(fresh).length) state.rows={...state.rows,...fresh};
      const w=latest(state);
      const event={op,at:now,by:auth.uid};
      if(op==="view"){
        if(!Object.keys(fresh).length) return state;
      }else if(op==="enable" || op==="disable"){
        requireAdmin(auth);
        fail(admin && state.enabled!==(op==="enable"),"Estado já atualizado.");
        if(op==="enable"){
          fail(!exempt,"Período de teste, contrato fundador ou isento protegido.");
          fail(!profile.accessStatus || profile.accessStatus==="approved","Loja não aprovada.");
          fail(receiver?.pix,"Cadastre primeiro o Pix empresarial da Express.");
        }
        if(w && !w.end) w.end=now;
        state.enabled=op==="enable";
      }else if(op==="accept"){
        fail(!admin && state.enabled && !exempt && (!w||w.end) && validDay(input.weekday) &&
          input.version===VERSION,"Confira os termos e o dia escolhido.");
        state.windows||={};
        state.windows["w"+state.revision]={start:now,weekday:input.weekday,version:VERSION};
        Object.assign(event,{weekday:input.weekday,version:VERSION});
      }else if(op==="weekday"){
        fail(!admin && state.enabled && w && !w.end && validDay(input.weekday),"Escolha um dia válido.");
        const from=dueDay(w,today);
        fail(!w.change || w.change.from<=today,"Já existe uma alteração agendada.");
        w.change={from,weekday:input.weekday};
        w.calendar||={};
        w.calendar["d"+from]=w.change;
        Object.assign(event,{weekday:input.weekday,from:iso(from)});
      }else{
        const bill=invoices(state,uid,now).find(b=>b.txid===input.txid);
        fail(bill && bill.due<=iso(today) && bill.cents===input.cents,"Fatura aberta ou alterada. Confira os valores.");
        const pending=["due","overdue","review"].includes(bill.status);
        const payment={at:now,txid:bill.txid,cents:bill.cents};
        if(op==="report"){
          fail(!admin && pending && receiver?.pix,"Não é possível informar esse pagamento.");
          payment.status="reported";
        }else{
          requireAdmin(auth);
          fail(admin && (pending||bill.status==="reported"),"Fatura já encerrada.");
          fail(["confirm","review","waive"].includes(op) && (op!=="review" || bill.status==="reported"),"Ação inválida.");
          fail(typeof input.reason==="string" && input.reason.trim().length>=4 && input.reason.length<=100,
            "Registre a referência bancária ou o motivo.");
          payment.reason=input.reason.trim();
          if(op==="confirm") fail(!Object.values(state.payments||{}).some(p=>p.status==="paid" &&
            p.reason.toLowerCase()===payment.reason.toLowerCase()),"Referência já utilizada nesta loja.");
          payment.status={confirm:"paid",review:"review",waive:"waived"}[op];
        }
        state.payments||={};
        state.payments[bill.due]=payment;
        Object.assign(event,payment,{due:bill.due});
      }
      state.revision++;
      if(op!=="view"){
        state.events||={};
        state.events["e"+state.revision]=event;
      }
      return state;
    });
    fail(result.committed && result.value,"Atualize a página.");
    s=result.value;
  }
  const w=latest(s);
  const active=!!(s.enabled && w && !w.end);
  const bills=invoices(s,uid,now);
  for(const bill of bills){
    if(!admin && receiver?.pix && ["due","overdue","review"].includes(bill.status)){
      bill.brCode=buildPixBrCode({key:receiver.pix,receiverName:RECEIVER,city:"ARACRUZ",amountCents:bill.cents,txid:bill.txid});
    }
  }
  return {name:profile.name||"Loja",version:VERSION,enabled:s.enabled,active,revision:s.revision,exempt,
    weekday:active?currentDay(w,today):null,change:active&&w.change?.from>today?{day:iso(w.change.from),weekday:w.change.weekday}:null,
    next:active?iso(dueDay(w,today)):null,since:active?w.start:null,bills,
    receiver:admin||bills.some(b=>b.brCode)?receiver?.pix||"":"" ,
    events:admin?Object.values(s.events||{}).reverse().slice(0,50):[]};
};

module.exports.summarizeWeeklyFees=summarizeWeeklyFees;
