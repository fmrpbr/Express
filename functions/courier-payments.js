"use strict";
// Controle de pagamentos ao motoboy: as entregas concluídas acumulam na
// conta do dia por loja+motoboy. O lojista paga tudo no mesmo dia (Pix ou
// dinheiro) e informa; o motoboy confirma o recebimento. Este módulo só
// enfileira os lembretes de fechamento (1h antes e insistente a partir de
// 30min) dentro do agendador já existente, sem custo novo de leitura:
// trabalha sobre o estado que o processPushReminders já carrega.
const Payments = require("./payments");

function put(state, path, value) {
  const parts = path.split("/");
  let node = state;
  for (const part of parts.slice(0, -1)) node = node[part] ||= {};
  if (value === null) delete node[parts.at(-1)];
  else node[parts.at(-1)] = value;
}

// Enfileira no máximo um lembrete por loja/dia/nível. Retorna quantos
// lembretes novos foram criados. Só lembra quem tem valor em aberto
// (ainda não pago/informado) de entregas concluídas hoje ou antes.
function queuePaymentReminders(state, now = Date.now()) {
  const today = Payments.dayKey(now);
  const openByStore = new Map();
  for (const order of Object.values(state.orders || {})) {
    if (order.status !== "done" || Payments.paymentState(order) !== "pending") continue;
    const entry = openByStore.get(order.storeId) || { count: 0, cents: 0, couriers: new Set() };
    entry.count++;
    entry.cents += Math.round(Number(order.fee || 0) * 100);
    if (order.courierId) entry.couriers.add(order.courierId);
    openByStore.set(order.storeId, entry);
  }
  let queued = 0;
  for (const [storeId, entry] of openByStore) {
    const hours = state.storefronts?.[storeId]?.hours;
    const level = Payments.reminderLevel(hours, now);
    if (!level) continue;
    const marker = `paymentReminders/${storeId}/${today}_${level}`;
    const parts = marker.split("/");
    if (state[parts[0]]?.[parts[1]]?.[parts[2]]) continue;
    put(state, marker, { at: now, level, count: entry.count, amount: entry.cents / 100 });
    put(state, `pushUpdates/payment_reminder_${storeId}_${today}_${level}`, {
      action: "courier-payment-reminder",
      level,
      count: entry.count,
      amount: entry.cents / 100,
      recipients: [storeId],
      createdAt: now,
      expiresAt: now + 3600000,
    });
    queued++;
  }
  return queued;
}

module.exports = { queuePaymentReminders };
