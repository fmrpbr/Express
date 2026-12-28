"use strict";

const reasons = ["delay","wrong","missing","delivery"];
const next = {
  open: ["review","escalated","resolved"],
  review: ["escalated","resolved"],
  escalated: ["resolved"],
  resolved: [],
};

function createSupport({read,transact,clock,fail,key,text,lookupOrder,approvedStore,requireAdmin}) {
  // Dados privados. Nunca devolver credenciais do pedido ou o identificador do atendente.
  const view = t => t ? {
    code:t.code,reason:t.reason,status:t.status,revision:t.revision,updatedAt:t.updatedAt,
    history:t.history.map(({role,status,message,at})=>({role,status,message,at}))
  } : null;
  return async function support(auth,action,input={}) {
    const customer = action === "customerSupport";
    const admin = !customer && input.storeUid !== undefined;
    let uid, id, order;
    if (customer) {
      order = await lookupOrder(input.code,input.phone);
      uid = order.storeUid;
      id = order.id;
    } else if (admin) {
      requireAdmin(auth);
      uid = key(input.storeUid,"Loja");
    } else {
      uid = (await approvedStore(auth)).uid;
    }
    const root = "shopSupport/" + uid;
    if (action === "listSupport") {
      const tickets = Object.entries(await read(root) || {}).map(([orderId,t])=>({orderId,...view(t)}));
      const rank=t=>t.status==="resolved" ? 2 : admin && t.status==="escalated" ? 0 : 1;
      tickets.sort((a,b)=>rank(a)-rank(b) ||
        b.updatedAt-a.updatedAt || a.orderId.localeCompare(b.orderId));
      const offset = input.after == null ? 0 : tickets.findIndex(t=>t.orderId===input.after)+1;
      fail(input.after == null || offset, "Atualize a fila de atendimento.");
      const page = tickets.slice(offset,offset+20);
      return {tickets:page, escalated:tickets.filter(t=>t.status==="escalated").length, pending:tickets.filter(t=>t.status!=="resolved").length,
        next:offset+page.length<tickets.length ? page.at(-1).orderId : null};
    }
    if (!customer) id = key(input.orderId,"Pedido");
    const path = root + "/" + id;
    if (customer && !input.status) return {ticket:view(await read(path))};
    const status = input.status;
    const role = customer ? "customer" : admin ? "admin" : "store";
    const message = text(input.message,300,status==="resolved");
    const now = clock();
    const event = {status,message,role,at:now,...(!customer && {actor:auth.uid})};
    const result = await transact(path,t=>{
      if (customer && status==="open") {
        fail(reasons.includes(input.reason),"Selecione o motivo do atendimento.","invalid-argument");
        fail(input.reason!=="delivery" || order.fulfillment!=="pickup","Pedido para retirada.");
        if (t) return undefined;
        return {code:order.code,reason:input.reason,status,revision:1,updatedAt:now,history:[event]};
      }
      fail(t && t.revision===input.revision,"O chamado mudou. Atualize antes de continuar.");
      if (customer) {
        fail(status==="escalated" && ["open","review","resolved"].includes(t.status) &&
          !t.history.some(h=>h.status==="escalated"),"Encaminhamento indisponível.");
      } else {
        fail(next[t.status]?.includes(status),"Mudança de etapa inválida.");
        fail(admin || t.status!=="escalated","A administração assumiu este chamado.","permission-denied");
      }
      return {...t,status,revision:t.revision+1,updatedAt:now,history:[...t.history,event]};
    });
    if (!result.committed && customer && status==="open") {
      const existing = await read(path);
      if (existing) return {ticket:view(existing),existing:true};
    }
    fail(result.committed && result.value,"Atualize o atendimento e tente novamente.");
    return {ticket:view(result.value)};
  };
}
module.exports={createSupport};
