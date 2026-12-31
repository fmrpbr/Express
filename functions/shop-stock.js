"use strict";

const releaseStatuses = ["cancelled", "rejected", "expired"];
const finalStatuses = [...releaseStatuses, "completed", "dispatched"];
const path = uid => `catalogs/${uid}/inventory`;

// Uma única reserva para o carrinho inteiro, incluindo produtos avulsos
// repetidos com opções diferentes e componentes de combos.
function requirements(items) {
  const needs = new Map();
  for (const line of items) {
    for (const part of line.components || [{productId:line.productId, qty:1}]) {
      needs.set(part.productId, (needs.get(part.productId) || 0) + line.qty * part.qty);
    }
  }
  return needs;
}

function createStock({read, transact, clock, fail, approvedStore, key, intIn, commercialPlan}) {
  function check(inventory, items) {
    const tracked = [];
    for (const [id, qty] of requirements(items)) {
      const entry = inventory?.items?.[id];
      if (!entry?.enabled) continue;
      fail(Number.isSafeInteger(entry.quantity) && entry.quantity >= qty,
        "Quantidade indisponível em estoque. Revise os itens do carrinho.");
      tracked.push({id, qty});
    }
    return tracked;
  }

  async function reserve(order, token) {
    const saved = await transact(path(order.storeUid), inventory => {
      fail(inventory && !inventory.holds?.[order.id],
        "Pedido em processamento. Aguarde e consulte novamente.");
      const lines = check(inventory, order.items);
      if (!lines.length) return undefined;
      for (const {id,qty} of lines) {
        const entry = inventory.items[id];
        entry.quantity -= qty;
        entry.revision++;
      }
      inventory.holds ||= {};
      inventory.holds[order.id] = {token, lines, at:clock()};
      return inventory;
    });
    return saved.committed && saved.value?.holds?.[order.id]?.token === token;
  }

  // Conferir o token e retirar a reserva na mesma transação da reposição.
  // Uma tentativa antiga jamais desfaz a reserva de uma nova tentativa.
  async function finish(uid, id, token, restore) {
    await transact(path(uid), inventory => {
      const hold = inventory?.holds?.[id];
      if (!hold || hold.token !== token) return undefined;
      if (restore) for (const {id:productId,qty} of hold.lines) {
        const entry = inventory.items[productId];
        fail(entry, "Produto reservado não encontrado.");
        entry.quantity += qty;
        entry.revision++;
      }
      delete inventory.holds[id];
      return inventory;
    });
  }

  async function settle(order) {
    if (!order?.stockToken || !finalStatuses.includes(order.status) || order.stockSettled) return;
    await finish(order.storeUid,order.id,order.stockToken,releaseStatuses.includes(order.status));
    await transact("shopOrders/" + order.id, current =>
      current?.stockToken === order.stockToken && !current.stockSettled
        ? {...current, stockSettled:true} : undefined);
  }

  async function reconcile(uid, inventory) {
    // Recuperação após interrupção entre a reserva e a gravação do pedido.
    // A janela excede o timeout da função shop. Falha de leitura não libera saldo.
    const old = Object.entries(inventory?.holds || {}).filter(([,h]) => clock()-h.at > 15*60000);
    for (const [id,hold] of old) {
      const order = await read("shopOrders/" + id);
      if (!order || order.stockToken !== hold.token) await finish(uid,id,hold.token,true);
      else await settle(order);
    }
  }

  async function list(auth) {
    const {uid} = await approvedStore(auth);
    const inventory = await read(path(uid));
    await reconcile(uid, inventory);
    const catalog = await read("catalogs/" + uid);
    return {products:Object.entries(catalog?.products || {}).map(([id,p]) => ({
      id, name:p.name, priceCents:p.priceCents, stock:catalog.inventory?.items?.[id] || null,
    }))};
  }

  async function save(auth,input = {}) {
    const {uid} = await approvedStore(auth);
    // Ativar/manter controle exige o recurso; desligar e ler continuam.
    // Reserva/baixa de pedidos em andamento nunca passam por aqui.
    if (input?.enabled === true && commercialPlan) {
      const plan = await commercialPlan(uid);
      fail(!plan || plan.features.has("stock"),
        "Seu plano não inclui controle de estoque.", "failed-precondition");
    }
    const id = key(input?.id,"Produto");
    fail(!Object.hasOwn(Object.prototype,id) && typeof input.enabled === "boolean","Controle inválido.");
    const quantity = intIn(input.quantity,0,100000000,"Quantidade");
    const minimum = intIn(input.minimum,0,100000000,"Estoque mínimo");
    const costCents = input.costCents === null ? null : intIn(input.costCents,0,100000000,"Custo");
    const result = await transact("catalogs/" + uid, catalog => {
      fail(catalog?.products?.[id],"Produto não encontrado.","not-found");
      const inventory = catalog.inventory ||= {};
      const entries = inventory.items ||= {};
      const revision = entries[id]?.revision || 0;
      fail(input.revision === revision,"O estoque mudou. Atualize o saldo antes de salvar.");
      entries[id] = {enabled:input.enabled, quantity, minimum, costCents,
        revision:revision+1, updatedAt:clock()};
      return catalog;
    });
    fail(result.committed && result.value, "Não foi possível atualizar o estoque.");
    return result.value.inventory.items[id];
  }
  return {check, reserve, finish, settle, list, save};
}
module.exports = {createStock, requirements};
