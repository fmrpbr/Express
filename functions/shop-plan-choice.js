"use strict";

const {createHash} = require("node:crypto");
const {defaults, project, normalizePlan} = require("./shop-subscriptions");
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const terms = "express-demo-v1";
const planIds = ["inicial","profissional","premium"];

function activeItems(products = {}) {
  return Object.entries(products).filter(([,p]) => p.available !== false)
    .map(([id,p]) => ({id,name:p.name})).sort((a,b) => a.id.localeCompare(b.id));
}

function offer(state,id,items,trialEnd,uid,contract,now) {
  const rawPlan = (state?.plans || defaults)[id];
  if (!rawPlan) return null;
  const plan = normalizePlan(id, rawPlan);
  const grant = state?.grants?.[uid];
  const limit = grant?.unlimited || !plan.products ? 500
    : Math.min(500, Math.max(plan.products,grant?.products || 0));
  const photos = Math.min(5, Math.max(plan.photos || 1, grant?.photos || 0));
  const staff = Math.max(plan.staff || 1,grant?.staff || 0);
  const featured = Math.max(plan.featured ?? defaults[id]?.featured ?? 2,
    grant?.featured ?? grant?.highlights ?? 0);
  // Preço simulado aplicável a esta loja: desconto, isenção, teste e
  // oferta Fundador do contrato vigente continuam valendo após a troca.
  const simulated = contract ? project({...contract,planId:id,plan},now) : null;
  return {id,name:plan.name,cents:simulated ? simulated.cents : plan.cents,
    listCents:plan.cents,limit,photos,staff,featured,highlights:featured,
    version:hash([terms,uid,trialEnd,id,plan,limit,photos,staff,featured,items,
      contract ? hash(contract) : null,grant || null])};
}
const contractHash = contract => contract ? hash(contract) : null;

module.exports = function planChoice({approvedStore,read,transact,clock,fail,enabled}) {
  return async function choose(auth, input, preview) {
    fail(enabled,"Escolha de plano indisponível.","failed-precondition");
    const {uid} = await approvedStore(auth);
    const [store,plans,grants,existing,reservation,products] = await Promise.all([
      read("storefronts/"+uid), read("shopSubscriptions/plans"),
      read("shopSubscriptions/grants/"+uid), read("shopSubscriptions/stores/"+uid),
      read("shopSubscriptions/pendingChoices/"+uid), read("catalogs/"+uid+"/products"),
    ]);
    const now = clock();
    const trialEnd = existing?.trialEnd ?? store?.commercialTrial?.trialEnd;
    const vigente = existing && existing.plan && (!existing.end || now < existing.end);
    fail(store?.approvalStatus === "approved" &&
      (vigente || (trialEnd && now >= trialEnd && !existing)),
      existing ? "O contrato não está vigente para troca de plano." :
        "A escolha abre ao término do período gratuito.","failed-precondition");
    const items = activeItems(products || {});
    const state = {plans,grants:{[uid]:grants}};
    const requestedId = input.choiceId || (typeof input.version === "string" &&
      Array.isArray(input.activeIds) && input.activeIds.length <= 500 &&
      input.activeIds.every(id=>typeof id === "string") &&
      hash([input.version,[...input.activeIds].sort()]));
    if (existing && !preview && requestedId &&
        (existing.choiceId === requestedId || existing.lastChangeId === requestedId)) {
      return {saved:true,planId:existing.planId};
    }
    let pending = reservation;
    if (preview) {
      if (pending) return {resume:pending.choiceId};
      const members = await read("shopTeam/"+uid+"/members");
      const staffCount = Object.values(members || {}).filter(m=>m.status === "active").length;
      const photoCounts = Object.values(products || {}).map(p=>
        new Set([p.photoUrl,...(p.gallery || [])].filter(Boolean)).size);
      const featuredCount = Object.values(products || {})
        .filter(p=>p.featured === true).length;
      const offers = planIds.filter(id=>id !== existing?.planId)
        .map(id=>offer(state,id,items,trialEnd,uid,existing,now)).filter(Boolean);
      const notes = [];
      if (existing?.founder) notes.push("Condição Fundador preservada: o preço de oferta vale no Premium até o vencimento já contratado; ao voltar ao Premium dentro do prazo, ele volta a valer.");
      if (existing?.exempt) notes.push("Isenção preservada na troca.");
      if (existing?.discount) notes.push("Desconto de "+existing.discount+"% preservado na troca.");
      if (existing && trialEnd && now < trialEnd) notes.push("Período de teste preservado, sem nova degustação.");
      const archivedCount = Object.values(products || {})
        .filter(p=>p.available === false && p.archivedByPlanAt).length;
      return {items,archivedCount,terms,mode:existing ? "change" : "first",notes,
        current:existing ? {planId:existing.planId,name:existing.plan.name,
          cents:project(existing,now).cents,start:existing.start || null,
          trialEnd:trialEnd || null,end:existing.end || null} : null,
        effective:"immediate",
        plans:offers.map(p=>({...p,
        excessPhotos:photoCounts.reduce((n,count)=>n+Math.max(0,count-p.photos),0),
        excessStaff:Math.max(0,staffCount+1-p.staff),
        excessFeatured:Math.max(0,featuredCount-p.featured)}))};
    }

    if (!pending) {
      const selected = input.activeIds;
      fail(planIds.includes(input.planId) && input.terms === terms && input.accepted === true &&
        Array.isArray(selected) && selected.length <= 500 && new Set(selected).size === selected.length,
        "Confira o plano, os produtos ativos e o aceite.");
      fail(input.planId !== existing?.planId,"Escolha um plano diferente do atual.");
      const offered = offer(state,input.planId,items,trialEnd,uid,existing,now);
      const allowed = new Set(items.map(p=>p.id));
      fail(offered && selected.every(id=>allowed.has(id)) && selected.length <= offered.limit &&
        (items.length > offered.limit || selected.length === items.length),
        "Seleção incompatível com o catálogo e o plano.");
      fail(offered.version === input.version,"A proposta mudou. Atualize a prévia.");
      const choiceId = hash([offered.version,[...selected].sort()]);
      pending = {choiceId,kind:existing ? "change" : "first",
        fromPlanId:existing?.planId || null,contractHash:contractHash(existing),
        priceCents:offered.cents,planId:offered.id,plan:normalizePlan(offered.id,(state?.plans || defaults)[offered.id]),terms,
        at:now,selected,itemsVersion:hash(items),by:uid};
      await transact("shopSubscriptions", raw => {
        const s = raw || {};
        if (s.pendingChoices?.[uid]?.choiceId === choiceId) return s;
        fail(!s.pendingChoices?.[uid] &&
          contractHash(s.stores?.[uid] || null) === pending.contractHash &&
          offer(s,input.planId,items,trialEnd,uid,s.stores?.[uid] || null,now)?.version === offered.version,
          "A condição mudou. Reabra os planos.");
        s.pendingChoices ||= {};
        s.pendingChoices[uid] = pending;
        return s;
      });
    } else {
      fail(requestedId === pending.choiceId,"Há uma escolha em andamento. Atualize para concluir.");
    }

    const selected = new Set(pending.selected || []);
    // O recibo e a disponibilidade mudam juntos. Um retry após queda de conexão
    // pode concluir o contrato mesmo se o catálogo já foi processado.
    try {
      await transact("catalogs/"+uid, raw => {
        const c = raw || {};
        if (c.planChoiceReceipt === pending.choiceId) return c;
        fail(hash(activeItems(c.products)) === pending.itemsVersion,
          "O catálogo mudou. Refaça a seleção.","aborted");
        for (const [id,p] of Object.entries(c.products || {})) {
          if (p.available !== false && !selected.has(id)) {
            p.available = false;
            p.archivedByPlanAt = pending.at;
          }
        }
        c.planChoiceReceipt = pending.choiceId;
        return c;
      });
    } catch (e) {
      if (e.code === "aborted") await transact("shopSubscriptions/pendingChoices/"+uid,
        current=>current?.choiceId === pending.choiceId ? null : current);
      throw e;
    }
    await transact("shopSubscriptions", raw => {
      const s = raw || {};
      if (s.stores?.[uid]?.choiceId === pending.choiceId ||
          s.stores?.[uid]?.lastChangeId === pending.choiceId) return s;
      fail(s.pendingChoices?.[uid]?.choiceId === pending.choiceId &&
        contractHash(s.stores?.[uid] || null) === (pending.contractHash ?? null),
        "Condição alterada. Confira o histórico.");
      s.stores ||= {};
      const before = s.stores[uid] || null;
      // Troca preserva adesão, teste, desconto, isenção, Fundador e
      // vencimentos. Só plano e registro da troca mudam.
      s.stores[uid] = before ? {...before,planId:pending.planId,plan:pending.plan,
          lastChangeId:pending.choiceId,lastChangeAt:pending.at,terms,acceptedBy:uid}
        : {choiceId:pending.choiceId,planId:pending.planId,plan:pending.plan,
          start:pending.at,trialEnd:trialEnd,terms,acceptedBy:uid,discount:0};
      delete s.pendingChoices[uid];
      s.revision = (s.revision || 0) + 1;
      s.history ||= {};
      s.history["r"+s.revision] = {at:pending.at,by:uid,uid,
        fromPlanId:before?.planId || null,toPlanId:pending.planId,
        priceCents:pending.priceCents ?? pending.plan.cents,
        label:before ? "Troca de "+before.plan.name+" para "+pending.plan.name
          : "Escolha de "+pending.plan.name,
        reason:"Aceite da condição de homologação "+terms};
      return s;
    });
    return {saved:true,planId:pending.planId};
  };
};
