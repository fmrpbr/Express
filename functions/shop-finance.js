"use strict";
const {requirements} = require("./shop-stock");
const {createHash} = require("node:crypto");
const dayOf = date => new Date(date - 10800000).toISOString().slice(0,10);
const {summarizeWeeklyFees} = require("./shop-weekly-fees");
const {statement} = require("./shop-subscriptions");

// Apenas no pedido privado. Não reavaliar vendas antigas com o custo de hoje.
function captureCost(items, inventory) {
  let known = 0, missing = 0;
  for (const [id, qty] of requirements(items)) {
    const cost = inventory?.items?.[id]?.costCents;
    if (Number.isSafeInteger(cost) && cost >= 0) known += cost * qty;
    else missing += qty;
  }
  return {known,missing};
}

function summarize(orders, days, period) {
  const totals = {orders:0, gross:0, courier:0, freight:0, fees:0, passed:0, cost:0,
    unknown:0, cardFees:0, pending:0, income:0, expense:0, drawer:0, cancelledPaid:0,
    methods:{pix:0,cash:0,debit:0,debito:0,credit:0,other:0}};
  for (const o of orders) {
    const p = o.payment || {};
    const method = p.method || "pix";
    const received = method === "pix" ? o.pixStatus === "confirmed" || p.status === "confirmed"
      : ["confirmed","paid","received","completed","settled"].includes(p.status);
    const paidAt = method === "pix" ? o.pixConfirmedAt || o.confirmedAt || p.confirmedAt
      : p.confirmedAt || o.pickedUpAt;
    const cancelled = ["expired","cancelled","rejected"].includes(o.status);
    if (cancelled || !received) {
      if (cancelled && (paidAt || o.pixConfirmedAt) && dayOf(paidAt).startsWith(period))
        totals.cancelledPaid += o.totalCents;
      if (!cancelled && dayOf(o.createdAt).startsWith(period)) totals.pending += o.totalCents;
      continue;
    }
    if (!dayOf(paidAt || o.createdAt).startsWith(period)) continue;
    totals.orders++;
    totals.gross += o.totalCents;
    totals.methods[Object.hasOwn(totals.methods,method) ? method : "other"] += o.totalCents;
    totals.courier += o.courierFeeCents ?? o.deliveryFeeCents ?? 0;
    totals.freight += o.deliveryFeeCents || 0;
    totals.fees += p.storeFeeCostCents || 0;
    if (method === "credit" || method === "debito" || method === "debit") totals.cardFees += p.storeFeeCostCents || 0;
    totals.passed += o.paymentFeeCents || 0;
    totals.cost += o.productCost?.known || 0;
    if (!o.productCost || o.productCost.missing) totals.unknown++;
  }
  totals.drawer = totals.methods.cash;
  for (const [date,day] of Object.entries(days)) {
    if (!date.startsWith(period)) continue;
    for (const e of Object.values(day.entries || {})) {
      if (e.voidedAt) continue;
      if (e.type === "income" || e.type === "expense") totals[e.type] += e.amount;
      if (e.cash) totals.drawer += ["income","deposit"].includes(e.type) ? e.amount : -e.amount;
    }
  }
  totals.net = totals.gross - totals.courier - totals.fees + totals.income - totals.expense;
  totals.profit = totals.unknown ? null : totals.net - totals.cost;
  return totals;
}

function createFinance({db, read, transact, approvedStore, clock, fail, intIn, text, key, commercialPlan}) {
  return async function finance(auth, action, input = {}) {
    const {uid} = await approvedStore(auth);
    fail(input && typeof input === "object","Dados inválidos.");
    const now = clock(), today = dayOf(now);
    const date = input?.date ?? today;
    fail(typeof date === "string" && /^20\d\d-\d\d-\d\d$/.test(date) &&
      Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date &&
      date <= today,"Data inválida.");
    const month = date.slice(0,7);
    const path = "shopFinance/" + uid + "/" + month;
    const getOrders = async () => Object.values((await db.ref("shopOrders")
      .orderByChild("storeUid").equalTo(uid).once("value")).val() || {});
    const signature = totals => createHash("sha256").update(JSON.stringify(totals)).digest("hex");
    if (action === "financeReport") {
      const [ledger,orders,weeklyState,monthlyRecord] = await Promise.all([read(path),getOrders(),
        read("expressWeeklyFees/"+uid),read("shopSubscriptions/records/"+month+"/"+uid)]);
      // 4.0.5 central financeira: fluxos separados, sem misturar o que é
      // da loja, do motoboy, do provedor e da Express. Somente leitura:
      // mensalidade e taxa semanal não entram no resultado/caixa até o
      // pagamento ser registrado nos fluxos próprios. Comissão é 0%.
      const weekly = summarizeWeeklyFees(weeklyState,now,month);
      const monthly = statement(monthlyRecord,month,today);
      const express = {commissionCents:0,weekly,monthly,
        dueCents:weekly.dueCents+(monthly?.balance||0)};
      const days = ledger || {}, day = days[date] || {};
      const daily = summarize(orders,days,date);
      // 4.0.7: exportação financeira é do Profissional (recurso reports).
      // O relatório básico e o caixa continuam no Inicial; a tela só
      // oferece o CSV quando exportAllowed. Sem contrato, integral.
      const plan = commercialPlan ? await commercialPlan(uid) : null;
      const exportAllowed = !plan || plan.features.has("reports");
      return {date,today,daily,monthly:summarize(orders,days,month),express,exportAllowed,
        revision:day.revision || 0, stamp:signature(daily),
        entries:Object.entries(day.entries || {}).map(([id,e]) => ({...e,id})).sort((a,b)=>b.at-a.at),
        closed:day.closed || null, changed:!!day.closed && day.closed.stamp !== signature(daily)};
    }
    const orders = action === "closeRegister" ? await getOrders() : [];
    const result = await transact(path + "/" + date, previous => {
      const day = previous || {revision:0};
      fail(day.revision === input.revision,"Caixa alterado. Atualize antes de continuar.");
      if (action === "reopenRegister") {
        fail(day.closed,"O caixa já está aberto.");
        day.history ||= {};
        day.history["r"+day.revision] = {...day.closed,reopenedAt:now,reason:text(input.reason,120,true)};
        delete day.closed;
      } else {
        fail(!day.closed,"Caixa fechado. Reabra para corrigir.");
        if (action === "financeEntry") {
          const type = input.type;
          fail(["income","expense","withdrawal","deposit"].includes(type),"Tipo inválido.");
          fail(typeof input.cash === "boolean","Origem inválida.");
          day.entries ||= {};
          day.entries["e"+day.revision] = {type, at:now, label:text(input.label,100,true),
            cash:["withdrawal","deposit"].includes(type) || input.cash,
            amount:intIn(input.amount,1,100000000,"Valor")};
        } else if (action === "voidFinanceEntry") {
          const entry = day.entries?.[key(input.id,"Lançamento")];
          fail(entry?.at && !entry.voidedAt,"Lançamento indisponível.");
          entry.voidedAt = now;
          entry.reason = text(input.reason,120,true);
        } else {
          fail(action === "closeRegister","Ação inválida.");
          const totals = summarize(orders,{[date]:day},date);
          const stamp = signature(totals);
          fail(input.stamp === stamp,"As vendas mudaram. Atualize e confira o caixa.");
          const opening = intIn(input.opening,0,100000000,"Abertura");
          const counted = intIn(input.counted,0,100000000,"Contagem");
          const expected = opening + totals.drawer;
          day.closed = {at:now,opening,counted,expected,difference:counted-expected,totals,stamp};
        }
      }
      day.revision++;
      return day;
    });
    fail(result.committed && result.value,"Falha ao registrar. Consulte o caixa.");
    return {revision:result.value.revision};
  };
}
module.exports = {captureCost, summarize, createFinance};
