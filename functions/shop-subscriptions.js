"use strict";

// Piloto comercial. Nenhum caminho desta API debita, emite fatura ou bloqueia pedidos.
const {commercialActivation} = require("./shop-commercial-config");
const ROOT = "shopSubscriptions";
const PLAN_LIMIT = 50;
const FOUNDER_LIMIT = 5;
const DAY = 86400000;
const benefits = [
  ["orders", "Pedidos ilimitados e pedido mínimo"],
  ["store", "Vitrine, link, logo, capa e QR Code"],
  ["catalog", "Adicionais e complementos"],
  ["payments", "Pix, dinheiro e cartão"],
  ["delivery", "Entregas, rastreamento e retirada"],
  ["ratings", "Avaliações e favoritos"],
  ["basic", "Alertas, comandas e relatórios básicos"],
  ["schedule", "Agendamento de pedidos"],
  ["freight", "Regras de frete grátis"],
  ["coupons", "Cupons"],
  ["loyalty", "Fidelidade"],
  ["promos", "Promoções programadas"],
  ["combos", "Combos"],
  ["reports", "Relatórios avançados e exportação"],
  ["stock", "Controle de estoque"],
  ["tables", "QR Code para mesas"],
  ["descriptions", "Descrições com IA"],
  ["recovery", "Recuperação de carrinho"],
  ["campaigns", "Campanhas com consentimento"],
  ["spotlight", "Destaque rotativo"],
  ["roles", "Permissões por funcionário"],
  ["kitchen", "Painel de cozinha"],
  ["import", "Importação inteligente"],
  ["analysis", "Análise de vendas e sugestões com IA"],
  ["colors", "Cores personalizadas"],
];
// featured/highlights: produtos em destaque (estrela) por plano. Os dois
// nomes são gravados com o mesmo valor para clientes antigos e novos.
const template = (name, cents, products, photos, staff, featured, ai, support, count, aiQuota) => ({
  name, cents, products, photos, staff, featured, highlights: featured, ai, support, aiQuota,
  features: Object.fromEntries(benefits.map(([id], i) => [id, i < count])),
});
const defaults = {
  inicial: template("Inicial", 0, 30, 1, 1, 2, "Sem IA", "Normal", 7, 0),
  profissional: template("Profissional", 2990, 150, 3, 3, 5, "Limitada", "Preferencial", 17, 30),
  premium: template("Premium", 4990, 450, 5, 10, 10, "Avançada", "Prioritário", benefits.length, 150),
};
// Planos gravados antes da 4.0.1 não têm featured e trazem products=0 no
// Profissional/Premium (antes lido como ilimitado). A leitura normaliza os
// planos conhecidos para 150/450 produtos e destaques do padrão sem reescrever contratos,
// Fundador ou isenções; plano personalizado mantém products=0 como sem
// limite comercial (teto técnico continua valendo no catálogo).
function normalizePlan(id, plan) {
  if (!plan || typeof plan !== "object") return plan;
  const known = defaults[id];
  const featured = plan.featured ?? plan.highlights ?? known?.featured ?? 2;
  return {...plan,
    products: known && !plan.products ? known.products : plan.products,
    aiQuota: plan.aiQuota ?? known?.aiQuota ?? 0,
    featured, highlights: featured};
}
function normalizePlans(plans) {
  return Object.fromEntries(Object.entries(plans || defaults)
    .map(([id, plan]) => [id, normalizePlan(id, plan)]));
}
function annualEnd(start) {
  const d = new Date(start);
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  if (d.getUTCMonth() !== month) d.setUTCDate(0);
  return d.getTime();
}
function project(contract, now) {
  if (contract?.reviewPending) return {name:"Elegibilidade em revisão", cents:0, phase:"Aguardando revisão"};
  if (!contract) return { name: "Acesso integral", cents: 0, phase: "Sem adesão" };
  const { trialEnd, founder, exempt, end } = contract;
  const discount = contract.discount || 0;
  const plan = contract.plan || defaults.profissional;
  const promoEnd = founder ? annualEnd(trialEnd) : null;
  if (end && now >= end) return { name: "Inicial", cents: 0, phase: "Período encerrado" };
  const trial = now < trialEnd;
  const promo = founder && now < promoEnd;
  const price = promo ? Math.min(2990, plan.cents) : plan.cents;
  return {
    name: plan.name, founder, trialEnd: trial ? trialEnd : null, promoEnd, end, discount, exempt,
    promoCents: promo ? price : null, regularCents: exempt ? 0 : Math.round(plan.cents * (100 - discount) / 100),
    cents: trial || exempt ? 0 : Math.round(price * (100 - discount) / 100),
    phase: exempt ? "Isenção" : trial ? "Degustação" : promo ? "Oferta Fundador" : "Plano previsto",
  };
}
// Referência do vencimento em Brasília. Não gera títulos ou débitos.
function reference(contract,period,due) {
  if (!due || !contract?.start) return null;
  const start = Date.parse(period+"-"+String(due).padStart(2,"0")+"T03:00:00Z");
  if (contract.start >= start+DAY) return null;
  return project(contract,Math.max(start,contract.start)).cents;
}
function statement(record,period,today) {
  if (!record) return null;
  const {due,received,grace=0,expected=null} = record;
  const date = due ? period+"-"+String(due).padStart(2,"0") : null;
  const until = date && new Date(Date.parse(date)+grace*DAY).toISOString().slice(0,10);
  const balance = expected == null ? null : Math.max(0,expected-received);
  const status = !date ? "Sem vencimento" : expected == null ? "Conferir referência" :
    received>expected ? "Recebido acima da referência" : !expected ? "Sem valor previsto" :
    !balance ? "Valor conferido" : today<date ? "Previsto" : today===date ? "Vence hoje" :
    today<=until ? "Em carência" : "Em atraso na simulação";
  const payments=Object.entries(record.payments||{}).map(([id,p])=>({id,amount:p.amount,
    method:p.method,at:p.at,reversed:Boolean(p.reversedAt)})).sort((a,b)=>a.at-b.at);
  return {period,date,received,expected,balance,grace,until,status,payments,
    attention:expected==null || received>expected || (balance>0 && today>until)};
}
function subscriptions({ read, transact, approvedStore, requireAdmin, key, text, intIn, fail, clock, ceiling, storeContract, effectiveContract, commercialPlans }) {
  function validatePlan(p, existing, id) {
    fail(p && typeof p === "object", "Plano inválido.");
    const plan = { name: text(p.name, 40, true), features: {} };
    for (const [field, min, max] of [["cents",0,999999], ["products",0,100000],
      ["photos",1,100], ["staff",1,10000]]) {
      // Cliente antigo pode omitir campos novos/numéricos: preserva o
      // valor já gravado (ou o padrão do plano conhecido) em vez de falhar.
      const value = p[field] ?? existing?.[field] ?? defaults[id]?.[field];
      plan[field] = intIn(value, min, max, field);
    }
    if (defaults[id] && !plan.products) plan.products = defaults[id].products;
    const featured = p.featured ?? p.highlights ?? existing?.featured ??
      existing?.highlights ?? defaults[id]?.featured ?? 2;
    plan.featured = intIn(featured, 0, 500, "Destaques");
    plan.aiQuota = intIn(p.aiQuota ?? existing?.aiQuota ?? defaults[id]?.aiQuota ?? 0,
      0, 100000, "Cota de IA");
    plan.highlights = plan.featured;
    for (const [field, choices] of [["ai",["Sem IA","Limitada","Avançada"]],
      ["support",["Normal","Preferencial","Prioritário"]]]) {
      fail(choices.includes(p[field]), "Opção inválida.");
      plan[field] = p[field];
    }
    for (const [id] of benefits) {
      fail(typeof p.features?.[id] === "boolean", "Recurso inválido.");
      plan.features[id] = p.features[id];
    }
    return plan;
  }
  async function handle(auth, action, input = {}) {
    const now = clock();
    const shared = { billing: false, commission: 0, unrestricted: true, ceiling, benefits,
      activation: commercialActivation() };
    if (action === "myPlanReview" || action === "adminPlanReview") {
      let uid;
      if (action === "myPlanReview") {
        uid = (await approvedStore(auth)).uid;
      } else {
        requireAdmin(auth);
        uid = key(input?.uid, "Loja");
        fail(!Object.hasOwn(Object.prototype,uid) && await read("storefronts/" + uid), "Loja inválida.");
      }
      return require("./shop-plan-review").review({read, uid, now, root:ROOT, benefits, defaults, ceiling, effectiveContract, commercialPlans});
    }
    const today = new Date(now - 3 * 3600000).toISOString().slice(0,10);
    if (action === "mySubscription") {
      const { uid } = await approvedStore(auth);
      if (input?.history===true) {
        const month = new Date(today.slice(0,7)+"-01T00:00:00Z");
        const periods = Array.from({length:12},(_,i)=>new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()-i,1)).toISOString().slice(0,7));
        const history = await Promise.all(periods.map(async m=>
          statement(await read(ROOT+"/records/"+m+"/"+uid),m,today)));
        return {billing:false,activation:commercialActivation(),history:history.filter(Boolean)};
      }
      const [plans, contract, rawContract, storefront, monthlyRecord, aiUsage, grants, trialReviewRecord] = await Promise.all([
        read(ROOT + "/plans"),
        storeContract ? storeContract(uid) : read(ROOT + "/stores/" + uid),
        read(ROOT + "/stores/" + uid), read("storefronts/" + uid),
        read(ROOT + "/records/" + today.slice(0,7) + "/" + uid),
        read(ROOT + "/aiUsage/" + uid + "/" + today.slice(0,7)),
        read(ROOT + "/grants/" + uid),
        read(ROOT + "/trialReviews/" + uid)]);
      const awaiting = contract?.commercialDemo && now >= contract.trialEnd;
      const commercialState = require("./shop-trial").commercialState({
        approvalStatus: storefront?.approvalStatus, contract: rawContract,
        trial: storefront?.commercialTrial,
        trialReview: storefront?.commercialTrialReview || null, now});
      const trialReview = ["pending","postponed"].includes(trialReviewRecord?.status)
        ? {status:trialReviewRecord.status,
           reasonCode:trialReviewRecord.reasonCode || storefront?.commercialTrialReview || null}
        : storefront?.commercialTrialReview
          ? {status:"pending", reasonCode:storefront.commercialTrialReview} : null;
      // Aviso de teste só sem contrato: após a adesão ele some. O servidor
      // calcula término, dias restantes e fase (7 dias/último dia/vencido).
      const trial = contract?.commercialDemo
        ? require("./shop-trial").trialNotice(contract, now) : null;
      const monthly = statement(monthlyRecord, today.slice(0,7), today);
      const canChange = Boolean(contract && !contract.reviewPending && !contract.commercialDemo && contract.plan &&
        (!contract.end || now < contract.end));
      const current = awaiting ? {name:"Escolha seu plano", cents:0,
        phase:"Aguardando escolha", trial, trialReview, commercialState, monthly} :
{...project(contract, now), planId:contract?.planId || null, trial, trialReview, commercialState,
          canChange, monthly,
          ai:{month:today.slice(0,7), used:aiUsage?.count || 0,
            quota:contract ? Math.max(normalizePlan(contract.planId,
              contract.plan || defaults[contract.planId])?.aiQuota ?? 0,
              grants?.aiQuota || 0) : null,
            paidAI:false}};
      // 4.0.11 "Meu plano": visão do titular derivada no servidor (nunca
      // gravada) — plano efetivo, recursos incluídos, limites com
      // exceções do administrador e o próximo passo conforme o estado.
      // Somente leitura; cobrança e chaves comerciais seguem desligadas.
      const catalog = normalizePlans(plans);
      const expired = Boolean(contract?.end && now >= contract.end) || awaiting;
      const planId = expired ? "inicial" : contract?.planId || null;
      const plan = expired ? catalog.inicial || defaults.inicial
        : contract ? normalizePlan(planId, contract.plan || catalog[planId] || defaults[planId])
        : null;
      const extra = grants || {};
      const features = benefits.filter(([id]) =>
        !plan || plan.features?.[id] || (extra.features || []).includes(id)).map(([id]) => id);
      const limits = {
        products: !plan || extra.unlimited ? null
          : Math.max(plan.products || 0, extra.products || 0) || null,
        photos: plan ? Math.max(plan.photos || 0, extra.photos || 0) : 5,
        staff: plan ? Math.max(plan.staff || 0, extra.staff || 0) : null,
        featured: Math.max(plan?.featured ?? 10, extra.featured ?? extra.highlights ?? 0),
        aiQuota: plan ? Math.max(plan.aiQuota ?? 0, extra.aiQuota || 0) : null,
      };
      const nextStep = contract?.reviewPending
        ? {id:"aguardar-revisao",title:"Aguarde a revisão do cadastro",detail:"Os recursos básicos estão disponíveis enquanto a equipe verifica o período de teste."}
        : awaiting
        ? {id:"escolher-plano", title:"Escolha seu plano para voltar a receber pedidos",
           detail:"O teste terminou. Pedidos em andamento e o Express Entregas continuam acessíveis; nada foi apagado."}
        : trial?.warn
        ? {id:"teste-vencendo", title:"Seu teste gratuito está terminando",
           detail:"Confira os planos e escolha com calma: ao vencer sem escolha, novos pedidos do Delivery pausam sem apagar nada."}
        : monthly?.attention && monthly.balance > 0
        ? {id:"mensalidade", title:"Confira a mensalidade do mês",
           detail:"Há saldo em aberto na simulação. A cobrança automática está desativada; a confirmação é administrativa."}
        : !contract
        ? {id:"sem-adesao", title:"Você está com acesso integral, sem adesão",
           detail:"Nenhum plano foi contratado e nada é cobrado. Compare os planos quando quiser."}
        : canChange
        ? {id:"em-dia", title:"Seu plano está ativo",
           detail:"Você pode comparar limites e trocar de plano quando quiser, sem perder dados."}
        : {id:"acompanhar", title:"Acompanhe seu plano",
           detail:"Confira limites, recursos e o histórico financeiro nesta tela."};
      const myPlan = {planId, name:plan?.name || "Acesso integral",
        support:plan?.support || null, ai:plan?.ai || null, features, limits,
        grants:features.filter(id => !(plan?.features?.[id])),
        nextStep, billing:false, commission:0};
      return { ...shared, plans: catalog, current, myPlan };
    }
    if (action === "useAssistant") {
      // Cota mensal de IA (4.0.9): Inicial 0, Profissional 30, Premium 150
      // operações/mês (descrição ou análise). IA paga segue desligada: a
      // geração é local/no aparelho; o servidor só autoriza e conta, de
      // forma idempotente por operationId. Sem contrato, acesso integral
      // atual é preservado (sem cota).
      const { uid } = await approvedStore(auth);
      fail(input && typeof input === "object", "Dados inválidos.");
      const kind = text(input.kind, 20, true);
      fail(["descriptions","analysis"].includes(kind), "Assistente inválido.");
      const operationId = text(input.operationId, 80, true);
      const [contract, grants] = await Promise.all([
        storeContract ? storeContract(uid) : read(ROOT + "/stores/" + uid),
        read(ROOT + "/grants/" + uid)]);
      if (!contract) return {allowed:true, quota:null, used:0, remaining:null,
        paidAI:false, month:today.slice(0,7)};
      const expired = contract.end && now >= contract.end;
      const planId = expired ? "inicial" : contract.planId;
      const plan = normalizePlan(planId, expired ? defaults.inicial
        : contract.plan || defaults[planId]);
      const feature = Boolean(plan?.features?.[kind]) ||
        (grants?.features || []).includes(kind);
      const quota = Math.max(plan?.aiQuota ?? defaults[planId]?.aiQuota ?? 0,
        grants?.aiQuota || 0);
      const month = today.slice(0,7);
      if (!feature || !quota) return {allowed:false, quota, used:0,
        remaining:0, paidAI:false, month,
        reason:"Recurso de IA fora do plano atual. Consulte os planos da loja."};
      let outcome = null;
      await transact(ROOT, previous => {
        const root = previous || {};
        const usage = root.aiUsage?.[uid]?.[month] || {count:0, operations:{}};
        if (usage.operations?.[operationId]) {
          outcome = {allowed:true, quota, used:usage.count,
            remaining:Math.max(0,quota-usage.count), paidAI:false, month,
            repeated:true};
          return undefined;
        }
        if (usage.count >= quota) {
          outcome = {allowed:false, quota, used:usage.count, remaining:0,
            paidAI:false, month,
            reason:"Cota mensal de IA do plano atingida. Ela renova no próximo mês."};
          return undefined;
        }
        const next = {...root, aiUsage:{...(root.aiUsage || {}),
          [uid]:{...(root.aiUsage?.[uid] || {}),
            [month]:{count:usage.count+1, operations:{...(usage.operations || {}),
              [operationId]:{kind, at:now}}}}}};
        outcome = {allowed:true, quota, used:usage.count+1,
          remaining:quota-usage.count-1, paidAI:false, month};
        return next;
      });
      return outcome;
    }
    requireAdmin(auth);
    if (action === "adminTrialCandidates" || action === "adminTrialReviewDecision") {
      const review = require("./shop-trial-review").createTrialReview(
        {read, transact, requireAdmin, key, text, fail, clock, defaults});
      return action === "adminTrialCandidates"
        ? review.candidates(auth, input) : review.decide(auth, input);
    }
    if (action === "adminExtendTrial") {
      // Prorrogação administrativa do teste (4.0.2): só loja aprovada, sem
      // contrato, com período registrado. Idempotente por decisionId e
      // barrada se a tela estiver desatualizada (expectedTrialEnd). Atualiza
      // elegibilidade e histórico numa transação e depois o cadastro da
      // loja; repetir a mesma decisão reaplica o mesmo fim sem prorrogar
      // de novo. Não cria teste para quem não tem nem mexe em contrato,
      // Fundador ou isenção.
      fail(input && typeof input === "object", "Dados inválidos.");
      const uid = key(input.uid, "Loja");
      const days = intIn(input.days, 1, 90, "Dias de prorrogação");
      const reason = text(input.reason, 160, true);
      const decisionId = text(input.decisionId, 80, true);
      fail(/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(decisionId), "Decisão inválida.");
      const expected = intIn(input.expectedTrialEnd, 1, 4102444800000, "Fim atual do teste");
      const shop = await read("storefronts/" + uid);
      fail(shop && !Object.hasOwn(Object.prototype, uid), "Loja inválida.");
      fail(shop.approvalStatus === "approved", "A prorrogação exige uma loja aprovada.");
      fail(shop.commercialTrial?.trialEnd, "Esta loja não tem período de teste registrado.");
      let outcome;
      const result = await transact(ROOT, previous => {
        const state = previous && typeof previous === "object" ? previous : {};
        state.history ||= {}; state.trialExtensions ||= {};
        const done = state.trialExtensions[decisionId];
        if (done) {
          fail(done.uid === uid, "Decisão já usada para outra loja.");
          outcome = { ...done, duplicated: true };
          return state;
        }
        fail(!state.stores?.[uid], "Loja com contrato não prorroga teste.");
        const records = Object.values(state.trialEligibility || {})
          .filter(r => r?.storeUids?.[uid]);
        const currentEnd = records.length
          ? Math.max(...records.map(r => r.trialEnd || 0)) : expected;
        fail(currentEnd === expected && shop.commercialTrial.trialEnd === expected,
          "O teste mudou. Atualize o painel antes de prorrogar.");
        const newTrialEnd = Math.max(now, expected) + days * DAY;
        for (const record of Object.values(state.trialEligibility || {})) {
          if (record?.storeUids?.[uid]) record.trialEnd = newTrialEnd;
        }
        outcome = { uid, days, reason, by: auth.uid, at: now,
          previousTrialEnd: expected, newTrialEnd, duplicated: false };
        state.trialExtensions[decisionId] = outcome;
        state.revision = (state.revision || 0) + 1;
        state.history["r" + state.revision] = { at: now, by: auth.uid, reason,
          uid, label: (shop.name || uid) + " · Prorrogação do teste (" + days + " dias)",
          trialExtension: { decisionId, days, previousTrialEnd: expected, newTrialEnd } };
        return state;
      });
      fail(result.committed && outcome, "Não foi possível prorrogar. Atualize o painel.");
      await transact("storefronts/" + uid, current => {
        fail(current, "Loja inválida.");
        if (!current.commercialTrial || current.commercialTrial.trialEnd >= outcome.newTrialEnd) {
          return current;
        }
        return { ...current, updatedAt: now, commercialTrial: {
          ...current.commercialTrial, trialEnd: outcome.newTrialEnd,
          lastExtension: { days: outcome.days, at: outcome.at, by: outcome.by } } };
      });
      return { uid, days: outcome.days, previousTrialEnd: outcome.previousTrialEnd,
        trialEnd: outcome.newTrialEnd, duplicated: outcome.duplicated };
    }
    const period = input?.period ?? today.slice(0,7);
    fail(typeof period === "string" && /^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(period), "Mês inválido.");
    if (action === "adminSubscriptions") {
      const [state, shops, weeklyFees] = await Promise.all(
        [read(ROOT), read("storefronts"), read("expressWeeklyFees")]);
      const summarize = require("./shop-weekly-fees").summarizeWeeklyFees;
      const stores = Object.entries(shops || {}).map(([uid, s]) => ({
        statement:statement(state?.records?.[period]?.[uid],period,today),
        record: state?.records?.[period]?.[uid] || null, uid, slug: s.slug || uid, name: s.name || s.slug || uid, current: project(state?.stores?.[uid], now),
        trialReview: s.commercialTrialReview || null,
        trial: s.commercialTrial?.trialEnd ? {start:s.commercialTrial.start || null,
          trialEnd:s.commercialTrial.trialEnd} : null,
        address: s.pickupAddress || "", approvalStatus: s.approvalStatus || "pending",
        trialReviewVersion: state?.trialReviews?.[uid]?.version || 0,
        trialReviewStatus: state?.trialReviews?.[uid]?.status || null,
        planId: state?.stores?.[uid]?.planId || "", usedFounder: !!state?.founders?.[uid],
        // 4.0.6: resumo somente leitura da taxa semanal por loja para o
        // dashboard comercial. Não cria linhas nem altera faturas.
        weekly: summarize(weeklyFees?.[uid], now, period),
        commercialState: require("./shop-trial").commercialState({
          approvalStatus: s.approvalStatus, contract: state?.stores?.[uid],
          trial: s.commercialTrial,
          trialReview: s.commercialTrialReview || null, now}),
      })).sort((a,b) => a.name.localeCompare(b.name, "pt-BR"));
      const trialReviews = await require("./shop-trial-review")
        .createTrialReview({read, transact, requireAdmin, key, text, fail, clock, defaults})
        .pendencies(state, shops);
      // 4.0.6: dashboard administrativo comercial consolidado, derivado
      // na leitura (nunca gravado). Somente administrador, sem polling,
      // sem cobrança, bloqueio ou envio externo.
      const byState = new Map(), byPlan = new Map();
      const dashboard = {
        stores: stores.length,
        approved: stores.filter(s => s.approvalStatus === "approved").length,
        byState: [], byPlan: [],
        trials: {active:0, expiring7:0, awaitingChoice:0,
          reviewsPending: trialReviews.length},
        monthly: {period, expected:0, received:0, balance:0, attention:0, records:0},
        weekly: {enabled:0, active:0, dueCents:0, overdueCents:0,
          paidMonthCents:0, deliveries:0},
        conditions: {founders:Object.keys(state?.founders || {}).length,
          founderLimit:FOUNDER_LIMIT,
          founderRemaining:Math.max(0, FOUNDER_LIMIT -
            Object.keys(state?.founders || {}).length),
          exempt:0, discounted:0,
          grants:Object.keys(state?.grants || {}).length},
        attention: [],
      };
      for (const s of stores) {
        const st = byState.get(s.commercialState.id) ||
          {id:s.commercialState.id, label:s.commercialState.label, count:0};
        st.count++; byState.set(st.id, st);
        if (s.planId) byPlan.set(s.planId, (byPlan.get(s.planId) || 0) + 1);
        const reasons = [];
        if (s.commercialState.id === "teste") {
          dashboard.trials.active++;
          const days = Math.ceil((s.trial.trialEnd - now) / DAY);
          if (s.trial.trialEnd - now <= 7 * DAY) {
            dashboard.trials.expiring7++;
            reasons.push(days <= 1 ? "Teste termina hoje" :
              "Teste termina em " + days + " dias");
          }
        }
        if (s.commercialState.id === "aguardando-escolha") {
          dashboard.trials.awaitingChoice++;
          reasons.push("Teste vencido aguardando escolha do plano");
        }
        if (trialReviews.some(r => r.uid === s.uid))
          reasons.push("Revisão de elegibilidade do teste pendente");
        if (s.statement) {
          dashboard.monthly.records++;
          dashboard.monthly.expected += s.statement.expected || 0;
          dashboard.monthly.received += s.statement.received || 0;
          dashboard.monthly.balance += s.statement.balance || 0;
          if (s.statement.attention) {
            dashboard.monthly.attention++;
            reasons.push("Mensalidade do mês a revisar (" +
              s.statement.status + ")");
          }
        }
        if (s.weekly.enabled) dashboard.weekly.enabled++;
        if (s.weekly.active) dashboard.weekly.active++;
        dashboard.weekly.dueCents += s.weekly.dueCents;
        dashboard.weekly.overdueCents += s.weekly.overdue;
        dashboard.weekly.paidMonthCents += s.weekly.paidMonthCents;
        dashboard.weekly.deliveries += s.weekly.deliveries;
        if (s.weekly.overdue > 0) reasons.push("Taxa semanal vencida");
        const contract = state?.stores?.[s.uid];
        if (contract?.exempt) dashboard.conditions.exempt++;
        if (contract?.discount) dashboard.conditions.discounted++;
        if (reasons.length) dashboard.attention.push(
          {uid:s.uid, name:s.name, slug:s.slug, reasons});
      }
      dashboard.byState = [...byState.values()]
        .sort((a,b) => b.count - a.count || a.label.localeCompare(b.label, "pt-BR"));
      dashboard.byPlan = [...byPlan].map(([id,count]) =>
        ({id, name:normalizePlans(state?.plans)[id]?.name || id, count}))
        .sort((a,b) => b.count - a.count);
      return { ...shared, stores, period, today, trialReviews, dashboard,
        received: stores.reduce((v,s) => v + (s.record?.received || 0), 0),
        tokens: stores.reduce((v,s) => v + (s.record?.tokens || 0), 0),
        plans: normalizePlans(state?.plans), revision: state?.revision || 0,
        founderLimit: FOUNDER_LIMIT,
        capacity: {limit:PLAN_LIMIT, used:Object.keys(state?.plans || defaults).length,
          remaining:Math.max(0, PLAN_LIMIT - Object.keys(state?.plans || defaults).length)},
        founders: Object.keys(state?.founders || {}).length,
        monthlyCents: stores.reduce((v,s) => v + s.current.cents, 0),
        changes: Object.values(state?.history || {}).sort((a,b) => a.at - b.at).slice(-20).reverse()
          .map(({ at, label, reason, by, trialReview }) => ({ at, label, reason, by: by || null, trialReview: trialReview || null })) };
    }
    fail(input && typeof input === "object", "Dados inválidos.");
    const reason = text(input.reason, 160, true);
    const uid = action !== "adminSavePlan" ? key(input.uid, "Loja") : null;
    const shop = uid && await read("storefronts/" + uid);
    if (uid) fail(shop && !Object.hasOwn(Object.prototype, uid), "Loja inválida.");
    const result = await transact(ROOT, previous => {
      const state = previous || { revision: 0 };
      fail(input.revision === state.revision, "O painel mudou. Atualize antes de salvar.");
      state.plans ||= structuredClone(defaults);
      state.stores ||= {};
      state.founders ||= {};
      state.history ||= {};
      if (uid && ["adminPlanGrants","adminAssignSubscription"].includes(action)) {
        fail(!state.pendingChoices?.[uid], "Aguarde a conclusão da escolha de plano desta loja.");
      }
      const event = { at: now, by: auth.uid, reason };
      if (action === "adminPlanGrants") {
        const {features, products, unlimited} = input;
        fail(Array.isArray(features) && features.length <= benefits.length &&
          features.every(id => benefits.some(([k]) => k === id)), "Recurso inválido.");
        intIn(products, 0, ceiling, "Limite individual");
        fail(typeof unlimited === "boolean" && !(unlimited && products), "Limite incompatível.");
        state.grants ||= {};
        event.uid = uid;
        event.before = state.grants[uid] || null;
        event.label = shop.name + " · Benefícios individuais";
        // Clientes antigos omitem esses campos. Preservar as exceções existentes.
        const staff = intIn(input.staff ?? event.before?.staff ?? 0,0,10000,"Acessos");
        const photos = intIn(input.photos ?? event.before?.photos ?? 0,0,100,"Fotos");
        const featured = intIn(input.featured ?? input.highlights ??
          event.before?.featured ?? event.before?.highlights ?? 0,0,500,"Destaques");
        if (features.length || products || unlimited || staff || photos || featured) {
          state.grants[uid] = {features:[...new Set(features)], products, unlimited,
            staff, photos, featured, highlights: featured};
        } else delete state.grants[uid];
      } else if (action === "adminConfirmMonthlyPayment" || action === "adminReverseMonthlyPayment") {
        // 4.0.4: confirmação administrativa de mensalidade (Pix/manual),
        // idempotente por decisionId, com estorno auditado. Cobrança segue
        // desativada: nenhum débito, bloqueio ou envio externo acontece.
        const decisionId = text(input.decisionId, 80, true);
        fail(/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(decisionId), "Decisão inválida.");
        state.records ||= {};
        const month = state.records[period] ||= {};
        const record = month[uid] ||= {due:0,tokens:0,received:0,grace:0,expected:null};
        record.payments ||= {};
        event.before = structuredClone(record);
        event.uid = uid; event.period = period;
        if (action === "adminConfirmMonthlyPayment") {
          const amount = intIn(input.amount, 1, 99999999, "Valor do pagamento");
          fail(["pix","manual"].includes(input.method), "Forma de pagamento inválida.");
          const done = record.payments[decisionId];
          if (done) {
            fail(done.amount === amount && done.method === input.method,
              "Decisão já usada com outros dados.");
            event.label = shop.name + " · Pagamento já confirmado " + period;
            event.duplicated = true;
          } else {
            if (!record.due) {
              const due = intIn(input.due, 1, 31, "Dia de vencimento");
              fail(new Date(period + "-" + String(due).padStart(2,"0") + "T12:00:00Z").getUTCDate() === due,
                "Dia inexistente no mês escolhido.");
              record.due = due;
              record.expected = reference(state.stores?.[uid], period, due);
            }
            record.payments[decisionId] = {amount, method:input.method, at:now, by:auth.uid, reason};
            record.received = (record.received || 0) + amount;
            event.label = shop.name + " · Pagamento confirmado " + period;
          }
          event.payment = {decisionId, amount, method:input.method};
        } else {
          const payment = record.payments[decisionId];
          fail(payment, "Pagamento não localizado neste mês.");
          if (payment.reversedAt) {
            event.label = shop.name + " · Estorno já registrado " + period;
            event.duplicated = true;
          } else {
            payment.reversedAt = now; payment.reversedBy = auth.uid; payment.reverseReason = reason;
            record.received = Math.max(0, (record.received || 0) - payment.amount);
            event.label = shop.name + " · Pagamento estornado " + period;
          }
          event.payment = {decisionId, amount:payment.amount, method:payment.method, reversed:true};
        }
      } else if (action === "adminSubscriptionRecord") {
        const received = intIn(input.received, 0, 99999999, "Valor recebido");
        const tokens = intIn(input.tokens, 0, 1000000000, "Tokens");
        const due = intIn(input.due, 0, 31, "Dia de vencimento");
        if (due) fail(new Date(period + "-" + String(due).padStart(2,"0") + "T12:00:00Z").getUTCDate() === due,
          "Dia inexistente no mês escolhido.");
        state.records ||= {};
        const month = state.records[period] ||= {};
        event.before = month[uid] || null;
        event.uid = uid;
        event.period = period;
        event.label = shop.name + " · Conferência " + period;
        const grace = intIn(input.grace ?? event.before?.grace ?? 0,0,30,"Carência");
        const expected = event.before?.due===due && event.before.expected!=null
          ? event.before.expected : reference(state.stores?.[uid],period,due);
        month[uid] = { due, tokens, received, grace, expected,
          ...(event.before?.payments ? {payments:event.before.payments} : {}) };
      } else if (action === "adminSavePlan") {
        const id = input.id ? key(input.id, "Plano") : "plano_" + (state.revision + 1);
        const plan = validatePlan(input.plan, state.plans[id], id);
        if (input.id) fail(Object.hasOwn(state.plans, id), "Plano inexistente.");
        else {
          fail(Object.keys(state.plans).length < PLAN_LIMIT, "Limite de planos atingido.");
          fail(!Object.hasOwn(state.plans, id), "Identificador já utilizado. Revise o catálogo.");
        }
        if (id === "inicial") fail(!plan.cents, "O plano Inicial é gratuito.");
        fail(!Object.entries(state.plans).some(([k,p]) => k !== id &&
          p.name.toLowerCase() === plan.name.toLowerCase()), "Nome já utilizado.");
        event.before = state.plans[id] || null;
        event.label = "Catálogo · " + plan.name;
        event.id = id;
        state.plans[id] = plan;
      } else {
        fail(uid && action === "adminAssignSubscription", "Operação inválida.");
        const { planId, founder, exempt, discount, days, duration } = input;
        fail(typeof founder === "boolean" && typeof exempt === "boolean", "Condição inválida.");
        fail(planId === "" || (typeof planId === "string" && Object.hasOwn(state.plans, planId)), "Plano inválido.");
        intIn(days, 0, 365, "Degustação");
        intIn(duration, 0, 3650, "Duração");
        intIn(discount, 0, 100, "Desconto");
        fail(!duration || duration > days, "Duração deve superar a degustação.");
        if (founder) {
          fail(planId === "premium" && !days && !discount && !exempt && !duration, "Oferta exclusiva Premium.");
          fail(shop.approvalStatus === "approved", "A oferta exige uma loja aprovada.");
          fail(!state.founders[uid] && Object.keys(state.founders).length < FOUNDER_LIMIT, "Oferta já usada ou esgotada.");
          state.founders[uid] = now;
        }
        event.before = state.stores[uid] || null;
        event.uid = uid;
        event.label = shop.name + " · " + (founder ? "Fundador" : state.plans[planId]?.name || "Sem adesão");
        if (!planId) delete state.stores[uid];
        else state.stores[uid] = {
          planId, plan: normalizePlan(planId, state.plans[planId]), founder, discount, exempt,
          start: now, trialEnd: now + (founder ? 90 : days) * DAY,
          end: duration ? now + duration * DAY : null,
        };
      }
      state.history["r" + (++state.revision)] = event;
      return state;
    });
    fail(result.committed && result.value, "Não foi possível registrar. Atualize o painel.");
    return { revision: result.value.revision };
  }
  return handle;
}
module.exports = { subscriptions, project, defaults, benefits, normalizePlan, normalizePlans, statement };
