"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createChatBridge } = require("../chat-bridge");

function fakeDb(data) {
  const node = path => path.split("/").reduce((acc, part) => acc?.[part], data) ?? null;
  const ensure = path => path.split("/").reduce((acc, part) => (acc[part] ??= {}), data);
  return {
    ref: path => ({
      once: async () => ({ val: () => node(path) }),
      set: async value => {
        const parts = path.split("/"); const last = parts.pop();
        ensure(parts.join("/"))[last] = value;
      },
      update: async value => { Object.assign(ensure(path), value); },
      remove: async () => {
        const parts = path.split("/"); const last = parts.pop();
        delete ensure(parts.join("/"))[last];
      },
      orderByChild: field => ({
        equalTo: value => ({
          once: async () => ({
            val: () => Object.fromEntries(
              Object.entries(node(path) || {}).filter(([, item]) => item?.[field] === value)),
          }),
        }),
      }),
    }),
  };
}

const NOW = Date.parse("2026-12-23T15:00:00-03:00");
const base = {
  profiles: { stores: { loja1: { name: "Loja Um", accessStatus: "approved" } } },
  config: {},
  orders: {
    pedido1: {
      storeId: "loja1", orderCode: "EXP-0001", status: "open", fee: 7,
      paid: false, created: NOW, clientNeighborhood: "Guanabara",
    },
    pedido2: { storeId: "outraLoja", status: "open", fee: 7 },
  },
};
const auth = { uid: "loja1" };

test("quote prices from server tariffs without writing", async () => {
  const bridge = createChatBridge(fakeDb(base), () => NOW);
  const result = await bridge(auth, { action: "quote", input: { clientNeighborhood: "Guanabara" } });
  assert.equal(result.fee, 7);
  assert.equal(result.baseFee, 7);
  assert.ok(result.zones.length > 1);
});

test("quote adds urgency with the R$ 3,00 minimum", async () => {
  const bridge = createChatBridge(fakeDb(base), () => NOW);
  const result = await bridge(auth, { action: "quote", input: { urgencyCents: 500 } });
  assert.equal(result.fee, 12);
  await assert.rejects(
    bridge(auth, { action: "quote", input: { urgencyCents: 100 } }),
    /mínimo é de R\$ 3,00/);
});

test("quote refuses a neighborhood priced in another zone", async () => {
  const bridge = createChatBridge(fakeDb(base), () => NOW);
  await assert.rejects(
    bridge(auth, { action: "quote", input: { clientNeighborhood: "Coqueiral" } }),
    /região correspondente/);
  const result = await bridge(auth, {
    action: "quote",
    input: { clientNeighborhood: "Coqueiral", selectedZone: "Coqueiral (Bairros)" },
  });
  // Sem config no banco, vale a tabela padrão do código; em produção a
  // cotação usa o plano tarifário vigente gravado em config/.
  assert.equal(result.fee, 50);
});

test("orderStatus only exposes the store's own orders", async () => {
  const bridge = createChatBridge(fakeDb(base), () => NOW);
  const result = await bridge(auth, { action: "orderStatus", input: { orderId: "pedido1" } });
  assert.equal(result.orderCode, "EXP-0001");
  assert.equal(result.status, "open");
  await assert.rejects(
    bridge(auth, { action: "orderStatus", input: { orderId: "pedido2" } }),
    /não encontrado/);
});

test("bridge requires an approved store and rejects unknown actions", async () => {
  const bridge = createChatBridge(fakeDb(base), () => NOW);
  await assert.rejects(bridge(null, { action: "quote", input: {} }), /Entre na sua conta/);
  await assert.rejects(
    bridge({ uid: "desconhecida" }, { action: "quote", input: {} }),
    /não encontrado/);
  await assert.rejects(
    bridge(auth, { action: "cancelOrder", input: {} }),
    /não suportada/);
});

test("createOrder requires confirmation and requestId, then reuses saveOrder", async () => {
  const calls = [];
  const execute = async (who, command) => {
    calls.push({ who, command });
    return { orderId: "pedido9", orderCode: "EXP-0009" };
  };
  const bridge = createChatBridge(fakeDb(base), () => NOW, execute);
  const input = {
    client: "Maria", phone: "27999990001", clientStreet: "Rua Macacita",
    clientNumber: "10", clientNeighborhood: "Guanabara", notes: "um celular",
  };
  await assert.rejects(
    bridge(auth, { action: "createOrder", input: { ...input, requestId: "req-1" } }),
    /confirme antes de publicar/);
  await assert.rejects(
    bridge(auth, { action: "createOrder", input: { ...input, confirmed: true } }),
    /Operação inválido/);
  const result = await bridge(auth, {
    action: "createOrder",
    input: { ...input, confirmed: true, requestId: "req-1", expectedFee: 7 },
  });
  assert.equal(result.orderCode, "EXP-0009");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command.action, "saveOrder");
  assert.equal(calls[0].command.requestId, "req-1");
  assert.equal(calls[0].command.input.city, "Aracruz");
  assert.equal(calls[0].command.input.serviceDate, "2026-12-23");
  assert.equal(calls[0].command.input.expectedFee, 7);
});

test("orderEvents returns only this store's events after the watermark", async () => {
  const data = {
    ...base,
    pushUpdates: {
      pedido1_1: { orderId: "pedido1", action: "saveOrder", status: "open", recipients: ["loja1"], createdAt: NOW },
      pedido1_2: { orderId: "pedido1", action: "accept", status: "run", recipients: ["loja1"], createdAt: NOW + 1000 },
      pedido1_3: { orderId: "pedido1", action: "picked", status: "run", recipients: ["motoboy1"], createdAt: NOW + 2000 },
      pedido2_1: { orderId: "pedido2", action: "accept", status: "run", recipients: ["outraLoja"], createdAt: NOW + 3000 },
    },
  };
  const bridge = createChatBridge(fakeDb(data), () => NOW);
  const all = await bridge(auth, { action: "orderEvents", input: { orderId: "pedido1" } });
  assert.deepEqual(all.events.map(event => event.action), ["saveOrder", "accept"]);
  assert.equal(all.events[1].message, "Motoboy aceitou a corrida.");
  assert.equal(all.lastEventAt, NOW + 1000);
  const fresh = await bridge(auth, {
    action: "orderEvents", input: { orderId: "pedido1", since: NOW + 1000 },
  });
  assert.equal(fresh.events.length, 0);
  await assert.rejects(
    bridge(auth, { action: "orderEvents", input: { orderId: "pedido2" } }),
    /não encontrado/);
});

test("pairing code exchanges once for a scoped chat token", async () => {
  const data = structuredClone(base);
  const bridge = createChatBridge(fakeDb(data), () => NOW);
  const started = await bridge(auth, { action: "pairStart" });
  assert.match(started.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const paired = await bridge(null, { action: "pairComplete", input: { code: started.code } });
  assert.ok(paired.chatToken.length >= 32);
  assert.equal(paired.storeName, "Loja Um");
  await assert.rejects(
    bridge(null, { action: "pairComplete", input: { code: started.code } }), /já usado/);
  const quote = await bridge(null, {
    action: "quote", input: { chatToken: paired.chatToken, clientNeighborhood: "Guanabara" } });
  assert.equal(quote.fee, 7);
  const status = await bridge(auth, { action: "pairStatus" });
  assert.equal(status.linked, true);
});

test("revoking the link kills the chat token immediately", async () => {
  const data = structuredClone(base);
  const bridge = createChatBridge(fakeDb(data), () => NOW);
  const started = await bridge(auth, { action: "pairStart" });
  const paired = await bridge(null, { action: "pairComplete", input: { code: started.code } });
  await bridge(auth, { action: "pairRevoke" });
  await assert.rejects(
    bridge(null, { action: "quote", input: { chatToken: paired.chatToken } }), /desfeito/);
  const status = await bridge(auth, { action: "pairStatus" });
  assert.equal(status.linked, false);
});

test("trackingMessage builds the ready WhatsApp message with tracking link", async () => {
  const data = structuredClone(base);
  data.orders.pedido1.status = "run";
  data.orders.pedido1.phone = "27 99999-0001";
  const execute = async (authArg, command) => {
    assert.equal(command.action, "tracking");
    assert.equal(command.orderId, "pedido1");
    return { ok: true, token: "a".repeat(64), storeDisplayName: "Loja Um" };
  };
  const bridge = createChatBridge(fakeDb(data), () => NOW, execute);
  const result = await bridge(auth, { action: "trackingMessage", input: { orderId: "pedido1" } });
  assert.equal(result.trackingUrl,
    "https://www.expressentregas.com.br/rastreio/#track=" + "a".repeat(64));
  assert.match(result.message, /Acompanhe a entrega do pedido EXP-0001 da Loja Um/);
  assert.ok(result.whatsappUrl.startsWith("https://wa.me/5527999990001?text="));
  await assert.rejects(
    bridge(auth, { action: "trackingMessage", input: { orderId: "pedido2" } }), /não encontrado/);
});
