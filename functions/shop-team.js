"use strict";
const crypto = require("node:crypto");
const roles = {
  manager: {label:"Gerente", grants:["prepare","serve","cash","stock"]},
  attendant: {label:"Atendente", grants:["prepare","serve"]},
  kitchen: {label:"Cozinha", grants:["prepare"]},
  cashier: {label:"Caixa", grants:["cash","serve"]},
  inventory: {label:"Estoquista", grants:["stock"]},
};
const grantLabels = {prepare:"Preparo de pedidos",serve:"Entrega de retiradas",
  cash:"Caixa e recebimentos",stock:"Estoque"};
// Permissões personalizadas (Premium, recurso "roles"): quando o titular
// define grants próprios, eles substituem os da função. Fora do Premium
// a personalização fica pausada (vale a função) sem apagar a configuração,
// e volta a valer no retorno ao Premium ou com exceção do administrador.
const effectiveGrants = (member, plan) =>
  Array.isArray(member.grants) && (!plan || plan.features.has("roles"))
    ? member.grants : roles[member.role].grants;
const access = (member, grant, plan) => effectiveGrants(member, plan).includes(grant);
const mail = value => String(value || "").trim().toLowerCase();
const members = state => Object.values(state?.members || {});
const memberFor = (state,uid) => members(state).find(m => m.uid === uid && m.status === "active");
const root = uid => "shopTeam/" + uid;
function permittedMembers(state, seats) {
  const active = members(state).filter(m=>m.status === "active").sort((a,b)=>
    (b.priority || 0) - (a.priority || 0) ||
    (a.expires || 0) - (b.expires || 0) || a.id.localeCompare(b.id));
  return new Set(active.slice(0,seats).map(m=>m.id));
}
function buttons(m,o,plan) {
  const actions = [];
  const pix = !o.payment || o.payment.method === "pix";
  if (access(m,"prepare",plan)) {
    if (o.status === "confirmed") actions.push("markPreparing");
    if (o.status === "preparing") actions.push("markReady");
  }
  if (access(m,"cash",plan)) {
    if (pix && o.payment?.provider !== "mercadopago" && o.pix?.provider !== "mercadopago" && ["awaiting_payment","awaiting_confirmation"].includes(o.status)) actions.push("confirmPix");
    if (!pix && ["ready","dispatched"].includes(o.status) && o.payment.status !== "confirmed")
      actions.push("confirmOnDeliveryPayment");
  }
  if (access(m,"serve",plan) && o.status === "ready" && o.fulfillment === "pickup" &&
      (pix || o.payment.status === "confirmed" || access(m,"cash",plan))) actions.push("markPickedUp");
  return actions;
}

function createTeam({tables,db,read,transact,clock,approvedStore,storefrontBySlug,slugFromInput,commercialPlan,
  fail,key,text,intIn,sha256,lazyExpire,runOrder}) {
  const has = (plan, feature) => !plan || plan.features.has(feature);
  const requireFeature = (plan, feature, message) =>
    fail(has(plan, feature), message, "failed-precondition");
  async function owner(auth,action,input) {
    const {uid} = await approvedStore(auth);
    const store = await read("storefronts/"+uid);
    fail(store?.slug,"Cadastre a loja antes de convidar a equipe.");
    const path = root(uid);
    const now = clock();
    const plan = await commercialPlan?.(uid);
    const seats = plan ? plan.staff - 1 : Infinity;
    const limited = Boolean(plan);
    if (action === "teamList") {
      const state = await read(path);
      const permitted = permittedMembers(state,seats);
      return {slug:store.slug,roles,grantLabels,
        customRoles:!plan || plan.features.has("roles"),
        staffSeats:limited ? seats : null,revision:state?.revision || 0,
        members:members(state).map(m => ({id:m.id,name:m.name,email:m.email,role:m.role,
          grants:effectiveGrants(m,plan),customGrants:Array.isArray(m.grants) ? m.grants : null,
          status:m.status === "active" && !permitted.has(m.id) ? "suspended" : m.status === "pending" && m.expires <= now ? "expired" : m.status,
          expires:m.expires})), history:Object.values(state?.history || {}).sort((a,b)=>b.revision-a.revision).slice(0,20)};
    }
    const invite = action === "teamInvite";
    // Acessos do plano valem para a equipe comum; cozinha é recurso
    // Premium e trocar a função de quem já entrou é "permissões por
    // funcionário" (Premium). Listar, revogar e priorizar continuam.
    if (invite && input.role === "kitchen") {
      // Sem vaga, o erro continua sendo o de vagas (transação abaixo).
      const state = limited ? await read(path) : null;
      const reserved = members(state).filter(m=>m.status === "active" ||
        (m.status === "pending" && m.expires > now)).length;
      if (!limited || reserved < seats)
        requireFeature(plan, "kitchen", "Seu plano não inclui painel de cozinha.");
    }
    if (action === "teamGrants") {
      requireFeature(plan, "roles",
        "Seu plano não inclui permissões por funcionário.");
      fail(Array.isArray(input.grants) && input.grants.length <= 4 &&
        input.grants.every(g => Object.hasOwn(grantLabels,g)),
        "Permissões inválidas.");
    }
    if (action === "teamRole") {
      requireFeature(plan, "roles",
        "Seu plano não inclui permissões por funcionário.");
      if (input.role === "kitchen")
        requireFeature(plan, "kitchen", "Seu plano não inclui painel de cozinha.");
    }
    const token = invite && crypto.randomBytes(32).toString("hex");
    const id = invite ? "m"+crypto.randomBytes(12).toString("hex") : key(input.id,"Vínculo");
    const result = await transact(path,old => {
      const state = old || {revision:0};
      fail(input.revision === state.revision,"A equipe mudou. Atualize o painel.");
      state.members ||= {};
      const role = input.role;
      if (invite || action === "teamRole") fail(typeof role === "string" && Object.hasOwn(roles,role),"Função inválida.");
      let member;
      if (invite) {
        const reserved = members(state).filter(m=>m.status === "active" || (m.status === "pending" && m.expires > now));
        fail(!limited || reserved.length < seats,"Todas as vagas da equipe estão ocupadas.");
        const email = mail(text(input.email,254,true));
        fail(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email !== mail(auth.token?.email),"Informe o e-mail individual do funcionário.");
        fail(!members(state).some(m => m.email === email && (m.status === "active" ||
          (m.status === "pending" && m.expires > now))),"Já há um vínculo para esse e-mail.");
        member = state.members[id] = {id,name:text(input.name,70,true),email,role,status:"pending",
          expires:now+48*3600000,hash:sha256(token)};
      } else {
        member = state.members[id];
        fail(member?.id === id && member.status !== "revoked","Vínculo indisponível.");
        if (action === "teamRevoke") {
          member.status = "revoked";
          delete member.hash;
        } else if (action === "teamPrioritize") {
          fail(limited && seats > 0 && member.status === "active","Vaga indisponível.");
          member.priority = state.revision+1;
        } else if (action === "teamGrants") {
          fail(member.status === "active","Vínculo inativo.");
          member.grants = Object.keys(grantLabels)
            .filter(g => input.grants.includes(g));
        } else {
          fail(action === "teamRole" && member.status === "active","Vínculo inativo.");
          member.role = role;
          delete member.grants;
        }
      }
      state.history ||= {};
      state.history["r"+(++state.revision)] = {revision:state.revision,at:now,action,name:member.name,role:member.role};
      return state;
    });
    fail(result.committed && result.value,"Atualize a equipe antes de tentar novamente.");
    return invite ? {token,slug:store.slug} : {ok:true};
  }

  return async function team(auth,action,input={}) {
    fail(auth?.uid,"Entre na sua conta.","unauthenticated");
    fail(input && typeof input === "object","Dados inválidos.");
    if (["teamList","teamInvite","teamRevoke","teamRole","teamGrants","teamPrioritize"].includes(action)) return owner(auth,action,input);
    const {storeUid,storefront} = await storefrontBySlug(slugFromInput(input));
    await approvedStore({uid:storeUid});
    fail(auth.uid !== storeUid,"Use o painel do proprietário.","permission-denied");
    const path = root(storeUid);
    const plan = await commercialPlan?.(storeUid);
    if (action === "teamAccept") {
      fail(typeof input.token === "string" && /^[a-f0-9]{64}$/.test(input.token),"Convite inválido.");
      // Convite de cozinha emitido antes de uma redução não ativa o
      // recurso; a conferência fina é feita dentro da transação abaixo.
      const hash = sha256(input.token);
      const result = await transact(path,state => {
        const member = members(state).find(m => m.status === "pending" && m.hash === hash);
        fail(member && member.expires > clock() && member.email === mail(auth.token?.email) &&
          !memberFor(state,auth.uid),"Convite inválido, expirado ou de outra conta.","permission-denied");
        if (member.role === "kitchen")
          requireFeature(plan, "kitchen", "O plano da loja não inclui painel de cozinha.");
        fail(!plan || members(state).filter(m=>m.status === "active").length < plan.staff-1,
          "Todas as vagas da equipe estão ocupadas.","permission-denied");
        member.uid = auth.uid;
        member.status = "active";
        delete member.hash;
        state.history ||= {};
        state.history["r"+(++state.revision)] = {revision:state.revision,at:clock(),action,name:member.name,role:member.role};
        return state;
      });
      fail(result.committed && result.value,"Convite indisponível.");
      return {ok:true};
    }
    const state = await read(path);
    const member = memberFor(state,auth.uid);
    fail(member && member.email === mail(auth.token?.email),"Acesso da equipe indisponível.","permission-denied");
    fail(!plan || permittedMembers(state,plan.staff-1).has(member.id),
      "Acesso suspenso pelo limite do plano. Consulte o titular da loja.","permission-denied");
    // Vínculo de cozinha já ativo continua operando dentro das vagas do
    // plano (pedidos em andamento e redução de plano); o recurso barra
    // convite, aceite e troca de função para cozinha.
    if (action === "teamTable") return tables.handle(auth,input,{storeUid,role:member.role,grants:effectiveGrants(member,plan)});
    if (action === "teamOrder") {
      const id = key(input.orderId,"Pedido");
      const order = await read("shopOrders/"+id);
      fail(order && order.storeUid === storeUid && buttons(member,order,plan).includes(input.step),
        "Ação não permitida ou pedido atualizado.","permission-denied");
      await runOrder(storeUid,auth.uid,id,input.step);
      return {ok:true};
    }
    if (action === "teamStock") {
      fail(access(member,"stock",plan),"Sem acesso ao estoque.","permission-denied");
      requireFeature(plan, "stock", "O plano da loja não inclui controle de estoque.");
      const id = key(input.id,"Produto");
      const result = await transact(`catalogs/${storeUid}/inventory/items/${id}`,current => {
        fail(current?.enabled && current.revision === input.revision,"Saldo alterado. Atualize antes de salvar.");
        return {...current,quantity:intIn(input.quantity,0,100000000,"Saldo"),
          revision:current.revision+1,updatedAt:clock(),updatedBy:auth.uid};
      });
      fail(result.committed && result.value,"Atualize o estoque.");
      return {ok:true};
    }
    fail(action === "teamDesk","Operação inválida.");
    const desk = {name:member.name,role:roles[member.role].label,store:storefront.name};
    desk.canPrepare = access(member,"prepare",plan);
    if (access(member,"stock",plan) && has(plan,"stock")) {
      const catalog = await read("catalogs/"+storeUid);
      desk.stock = Object.entries(catalog?.inventory?.items || {}).filter(([id,s]) => s.enabled && catalog.products?.[id])
        .map(([id,s]) => ({id,name:catalog.products[id].name,quantity:s.quantity,minimum:s.minimum,revision:s.revision}));
    }
    if (access(member,"prepare",plan) || access(member,"cash",plan) || access(member,"serve",plan)) {
      const snapshot = await db.ref("shopOrders").orderByChild("storeUid").equalTo(storeUid).once("value");
      desk.orders = [];
      for (const raw of Object.values(snapshot.val() || {}).sort((a,b)=>a.createdAt-b.createdAt)) {
        if (!buttons(member,raw,plan).length && !(raw.status === "ready" && access(member,"prepare",plan))) continue;
        const o = await lazyExpire(raw);
        const steps = buttons(member,o,plan);
        if (!steps.length && !(o.status === "ready" && access(member,"prepare",plan))) continue;
        desk.orders.push({id:o.id,code:o.code,status:o.status,createdAt:o.createdAt,scheduledFor:o.scheduledFor || null,
          confirmedAt:o.confirmedAt || o.pixConfirmedAt || o.createdAt,
          preparingAt:o.preparingAt || null,readyAt:o.readyAt || null,prepMinutes:o.prepMinutes ?? 30,
          pickup:o.fulfillment === "pickup",steps,
          ...(access(member,"cash",plan) ? {total:o.totalCents,method:o.payment?.label || "Pix"} : {}),
          items:(o.items || []).map(i=>({name:i.name,qty:i.qty,note:i.note || "",
            options:(i.options || []).map(v=>v.name),components:(i.components || []).map(v=>v.qty+" × "+v.name)}))});
      }
    }
    if (tables) desk.tables = await tables.list(storeUid,member.role,effectiveGrants(member,plan));
    desk.serverAt = clock();
    return desk;
  };
}
module.exports = {createTeam};
