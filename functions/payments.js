/* Mesmas regras de apresentação no navegador e no backend. Sem dados externos. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ExpressPayments = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  function paymentState(order) {
    if (order.paid === true) return "confirmed"; // Preserva o histórico anterior à V2 financeira.
    return order.paymentStatus === "reported" ? "reported" : "pending";
  }
  function dayKey(value) {
    if (!Number.isFinite(Number(value)) || Number(value) <= 0) return "";
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(Number(value)));
    const get = name => parts.find(p => p.type === name).value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  }
  function completedDay(order) { return dayKey(order.completed || order.created); }
  function isOverdue(order, now = Date.now()) {
    const day = completedDay(order);
    return order.status === "done" && paymentState(order) !== "confirmed" && !!day && day < dayKey(now);
  }
  // Estados da conta do motoboy: "open" (em aberto, lojista ainda não
  // pagou/informou), "reported" (pago e informado, aguardando confirmação
  // do motoboy) e "confirmed" (pago e confirmado pelo motoboy).
  function summary(orders, now = Date.now()) {
    const done = orders.filter(o => o.status === "done");
    const result = { count: done.length, total: 0, received: 0, pending: 0, open: 0, openCount: 0, reported: 0, reportedCount: 0, confirmed: 0, confirmedCount: 0, overdue: 0, overdueCount: 0 };
    for (const order of done) {
      const cents = Math.round(Number(order.fee || 0) * 100);
      result.total += cents;
      const state = paymentState(order);
      if (state === "confirmed") { result.received += cents; result.confirmed += cents; result.confirmedCount++; }
      else {
        result.pending += cents;
        if (state === "reported") { result.reported += cents; result.reportedCount++; }
        else { result.open += cents; result.openCount++; }
        if (isOverdue(order, now)) { result.overdue += cents; result.overdueCount++; }
      }
    }
    for (const field of ["total", "received", "pending", "open", "reported", "confirmed", "overdue"]) result[field] /= 100;
    return result;
  }
  // Conta acumulada por dia + loja + motoboy, separando os estados.
  function accounts(orders, now = Date.now()) {
    const groups = new Map();
    for (const order of orders) {
      if (order.status !== "done") continue;
      const day = completedDay(order);
      const id = `${day}:${order.storeId || ""}:${order.courierId || ""}`;
      if (!groups.has(id)) groups.set(id, { id, day, storeId: order.storeId || "", storeName: order.storeName || "", courierId: order.courierId || "", courierName: order.courierName || "", orders: [] });
      groups.get(id).orders.push(order);
    }
    return [...groups.values()].map(group => ({ ...group, totals: summary(group.orders, now) }))
      .sort((a, b) => b.day.localeCompare(a.day) || a.courierName.localeCompare(b.courierName));
  }
  // Minutos até o encerramento da loja (horários do Delivery, fuso local).
  // Sem horário configurado retorna null: nenhum lembrete é inventado.
  function minutesToClose(hours, now = Date.now()) {
    if (!hours || !Object.keys(hours).length) return null;
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
    const get = name => parts.find(p => p.type === name).value;
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
    const minutes = Number(get("hour")) * 60 + Number(get("minute"));
    const toMinutes = value => { const [h, m] = String(value).split(":").map(Number); return h * 60 + m; };
    const today = hours[String(weekday)] || hours[weekday];
    if (today?.open && today?.close) {
      const open = toMinutes(today.open), close = toMinutes(today.close);
      if (close > open) return close - minutes;
      if (minutes >= open) return close + 1440 - minutes; // vira a madrugada
    }
    const yesterday = hours[String((weekday + 6) % 7)] || hours[(weekday + 6) % 7];
    if (yesterday?.open && yesterday?.close) {
      const open = toMinutes(yesterday.open), close = toMinutes(yesterday.close);
      if (close <= open && minutes < close + 360) return close - minutes;
    }
    return null;
  }
  // Nível do lembrete de pagamento do dia: 60 (1h antes), 30/15/0
  // (insistente) e pos1, pos2... (de hora em hora após o fechamento,
  // até 6h depois). Null fora dessas janelas.
  function reminderLevel(hours, now = Date.now()) {
    const left = minutesToClose(hours, now);
    if (left === null || left > 60) return null;
    if (left > 30) return "60";
    if (left > 15) return "30";
    if (left > 0) return "15";
    if (left === 0) return "0";
    const hoursAfter = Math.ceil(-left / 60);
    return hoursAfter <= 6 ? "pos" + hoursAfter : null;
  }
  function normalizePix(input) {
    if (!input || typeof input !== "object") throw new Error("Informe os dados do Pix.");
    const type = input.type;
    const holder = typeof input.holder === "string" ? input.holder.trim().toLocaleUpperCase("pt-BR") : "";
    let key = typeof input.key === "string" ? input.key.trim() : "";
    if (!holder || holder.length > 120) throw new Error("Informe o nome do titular, com até 120 caracteres.");
    if (type === "cpf" || type === "cnpj") {
      if (!/^[\d.\-/ ]+$/.test(key)) throw new Error("Chave CPF/CNPJ inválida.");
      key = key.replace(/\D/g, "");
      if (key.length !== (type === "cpf" ? 11 : 14) || /^(\d)\1+$/.test(key)) throw new Error("Confira os dígitos da chave CPF/CNPJ.");
    } else if (type === "email") {
      key = key.toLowerCase();
      if (key.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) throw new Error("Informe um e-mail Pix válido.");
    } else if (type === "phone") {
      if (!/^\+?[\d ()-]+$/.test(key)) throw new Error("Telefone Pix inválido.");
      const international = key.startsWith("+");
      key = key.replace(/\D/g, "");
      if (!international && (key.length === 10 || key.length === 11)) key = "55" + key;
      key = "+" + key;
      if (!/^\+[1-9]\d{9,14}$/.test(key)) throw new Error("Informe o telefone Pix com DDD ou código do país.");
    } else if (type === "random") {
      key = key.toLowerCase();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) throw new Error("Informe uma chave aleatória Pix válida.");
    } else throw new Error("Selecione o tipo da chave Pix.");
    return { type, key, holder };
  }
  return { paymentState, dayKey, completedDay, isOverdue, summary, accounts, minutesToClose, reminderLevel, normalizePix };
});
