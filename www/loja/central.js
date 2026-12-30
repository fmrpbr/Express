/* Regras do painel, sem dependências do DOM. */
(function (root) {
  const minute = 60000;
  const defaults = { reminder: 2, urgent: 5, prepWarning: 5, ready: 3, offer: 5, returns: 10 };
  const labels = { reminder: "Primeiro lembrete", urgent: "Pedido urgente", prepWarning: "Antes do fim do preparo",
    ready: "Pronto sem corrida", offer: "Sem aceite", returns: "Retorno pendente" };
  function inspect(o, settings = {}, now = Date.now()) {
    const limits = { ...defaults, ...settings.orderMinutes };
    const trip = o.delivery || {};
    const start = o.createdAt || now;
    const elapsed = at => Math.max(0, Math.floor((now - (at || start)) / minute));
    const prep = o.prepMinutes ?? settings.prepMinutes ?? 30;
    const lead = o.scheduledFor - prep * minute;
    const paid = ["paid","confirmed","received","completed","settled"].includes(o.payment?.status);
    const done = trip.done || ["completed","delivered"].includes(o.status);
    const result = (group, message = "", priority = 0, at = start, key = o.status) =>
      ({ group, message, priority, minutes: elapsed(at), key: o.id + ":" + key, id: o.id });
    if (done && o.payment?.method && o.payment.method !== "pix" && !paid) {
      const at = trip.completedAt || o.completedAt || o.updatedAt;
      const late = elapsed(at) >= limits.returns;
      return result("repasse", o.fulfillment === "pickup" ? "Conferir recebimento" :
        "Conferir retorno e repasse", late ? 3 : 1, at, "receipt");
    }
    if (done || ["expired","rejected","cancelled"].includes(o.status)) return result("history");
    const scheduled = o.scheduledFor && ["confirmed","awaiting_payment","awaiting_confirmation"].includes(o.status);
    if (scheduled && lead > now && o.status === "confirmed") return result("scheduled");
    if (["confirmed","awaiting_payment","awaiting_confirmation"].includes(o.status)) {
      const at = Math.max(start, o.status === "confirmed" ? (scheduled ? lead : o.confirmedAt || o.pixConfirmedAt || start) :
        o.status === "awaiting_confirmation" ? o.pixReportedAt || o.updatedAt || start : start);
      const priority = elapsed(at) >= limits.urgent ? 3 : elapsed(at) >= limits.reminder ? 2 : 1;
      const msg = o.status === "confirmed" ? (scheduled ? "Iniciar preparo agendado" : "Iniciar preparo") :
        o.status === "awaiting_confirmation" ? "Conferir Pix na conta" : "Aguardar pagamento";
      return result("new", msg, priority, at);
    }
    if (o.status === "preparing") {
      const remaining = prep - elapsed(o.preparingAt);
      return result("prep", remaining <= 0 ? "Prazo de preparo vencido" :
        remaining <= limits.prepWarning ? "Preparo perto do prazo" : "",
        remaining <= 0 ? 3 : remaining <= limits.prepWarning ? 2 : 0, o.preparingAt);
    }
    if (o.status === "ready") {
      const pickup = o.fulfillment === "pickup";
      return result("ready", pickup ? "Aguardar retirada" : "Chamar motoboy",
        pickup ? 0 : elapsed(o.readyAt) >= limits.ready ? 3 : 1, o.readyAt);
    }
    if (trip.status === "cancelled") return result("trip","Corrida cancelada",3);
    if (trip.arrivedAt && trip.arrivalPhase === "to-pickup" && !trip.picked)
      return result("trip","Motoboy na loja",2,trip.arrivedAt,"arrived");
    const waiting = !trip.acceptedAt && !trip.picked && trip.status !== "run";
    const at = trip.createdAt || o.dispatchedAt;
    return result("trip", waiting ? "Aguardando motoboy" : "",
      waiting && elapsed(at) >= limits.offer ? 3 : 0, at, waiting ? "waiting" : "run");
  }
  /* Grupo visual da tela de Pedidos (grade/quadro): separa aguardando
   * Pix de confirmado, sem mudar as regras de urgência de inspect(). */
  function boardGroup(o, state) {
    if (["history","scheduled","repasse"].includes(state.group)) return state.group;
    if (["awaiting_payment","awaiting_confirmation"].includes(o.status)) return "pix";
    if (o.status === "confirmed") return "confirmed";
    if (o.status === "preparing") return "prep";
    if (o.status === "ready") return "ready";
    return "trip";
  }
  function matches(o, state, filter) {
    if (filter === "scheduled") return !!o.scheduledFor && state.group !== "history";
    if (filter === "active") return state.group !== "history";
    if (filter === "urgent") return state.priority === 3;
    if (filter === "dispatch") return state.group === "ready" ? o.fulfillment !== "pickup" :
      state.group === "trip" && (state.key.endsWith(":waiting") || o.delivery?.status === "cancelled");
    if (filter === "alerts") return state.priority > 0;
    if (["pix","confirmed","prep","ready","trip","repasse","history"].includes(filter))
      return boardGroup(o, state) === filter;
    return state.group === filter;
  }
  // Repetir somente enquanto a mesma etapa continua urgente.
  function reminder(state, previous, now) {
    if (state.priority !== 3 || state.key.endsWith(":awaiting_payment")) return {};
    const same = previous?.key === state.key && previous.priority === 3;
    const since = same ? previous.urgentSince ?? now : now;
    const due = same ? previous.nextReminder ?? now + 5 * minute : now + 5 * minute;
    return {urgentSince: since, nextReminder: now >= due ? now + 5 * minute : due,
      repeat: now >= due, escalated: now - since >= 10 * minute};
  }

  function watchChanges(previous, current) {
    const alerts = [];
    for (const [key,label] of Object.entries({pendingPix:"Pix aguardando conferência",
      waiting:"Preparo não iniciado", overdue:"Preparo atrasado",
      cardRejected:"Cartão recusado", readyDelivery:"Prontos para envio"})) {
      const count = current[key] || 0;
      if (count !== (previous?.[key] || 0)) {
        alerts.push(count ? label + " · " + count : label + " · sem pendências");
      }
    }
    return alerts;
  }
  function commercial({period,comparison,origins}) {
    if (!comparison || ![7,30].includes(period?.days)) return null;
    const {orders,days,revenueCents} = period;
    const lead = (origins || []).reduce((best,row) =>
      row.revenueCents > (best?.revenueCents || 0) ? row : best, null);
    return {
      daily: Math.round(revenueCents / days),
      delta: orders - comparison.previousOrders,
      cancellations: orders ? comparison.cancelled / orders : null,
      channel: revenueCents && lead ? {origin:lead.origin,share:lead.revenueCents/revenueCents} : null
    };
  }
  // Resumo da conta do motoboy para o card do dashboard: só corridas
  // concluídas, separando hoje, dias anteriores vencidos (ainda em
  // aberto) e informado aguardando confirmação do motoboy.
  function courierAccount(orders, payments, now = Date.now()) {
    const done = (orders || []).filter(o => o && o.status === "done");
    const today = payments.dayKey(now);
    const total = payments.summary(done, now);
    const todaySummary = payments.summary(
      done.filter(o => payments.completedDay(o) === today), now);
    const overdueOpen = done.filter(o =>
      payments.paymentState(o) === "pending" &&
      payments.completedDay(o) && payments.completedDay(o) < today);
    return {
      openCount: total.openCount, open: total.open,
      todayOpenCount: todaySummary.openCount, todayOpen: todaySummary.open,
      overdueCount: overdueOpen.length,
      overdue: Math.round(overdueOpen.reduce(
        (sum, o) => sum + Number(o.fee || 0), 0) * 100) / 100,
      reportedCount: total.reportedCount, reported: total.reported,
    };
  }
  const api = { commercial, reminder, watchChanges, inspect, matches, boardGroup, labels, defaults, courierAccount };
  if (typeof module !== "undefined") module.exports = api;
  else root.OrderDesk = api;
})(globalThis);
