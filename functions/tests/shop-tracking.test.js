"use strict";

// Rastreio visível da loja própria: cliente (link/chat/Muse, por
// código+telefone) e lojista (dashboard) veem o link da corrida sem
// envio automático e sem vazar endereço/telefone.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { fakeMercadoPagoFetch, confirmAutomaticPayment } = require("./shop-fixture.cjs");
const Tariffs = require("../tariffs");

function fakeDb(data) {
  const parts = path => String(path || "").split("/").filter(Boolean);
  const node = path => parts(path).reduce((acc, part) => acc?.[part], data) ?? null;
  const ensure = path => parts(path).reduce((acc, part) => (acc[part] ??= {}), data);
  const setAt = (path, value) => {
    const list = parts(path);
    if (!list.length) return;
    const last = list.pop();
    if (value === null || value === undefined) delete ensure(list.join("/"))[last];
    else ensure(list.join("/"))[last] = structuredClone(value);
  };
  const query = (path, field, value) => ({
    once: async () => {
      const entries = Object.entries(node(path) || {})
        .filter(([, item]) => item?.[field] === value);
      return { val: () => structuredClone(Object.fromEntries(entries)) };
    },
  });
  return {
    data,
    ref: path => ({
      once: async () => ({ val: () => structuredClone(node(path)) }),
      set: async value => setAt(path, value),
      update: async values => {
        for (const [child, value] of Object.entries(values)) {
          setAt(parts(path).length ? `${path}/${child}` : child, value);
        }
      },
      remove: async () => setAt(path, null),
      transaction: async update => {
        const actual = structuredClone(node(path));
        let next = update(null);
        if (next === undefined) {
          return { committed: false, snapshot: { val: () => structuredClone(node(path)) } };
        }
        if (actual !== null) {
          next = update(actual);
          if (next === undefined) {
            return { committed: false, snapshot: { val: () => structuredClone(node(path)) } };
          }
        }
        setAt(path, next);
        return { committed: true, snapshot: { val: () => structuredClone(node(path)) } };
      },
      orderByChild: field => ({ equalTo: value => query(path, field, value) }),
    }),
  };
}

const NOW = Date.parse("2026-12-23T15:00:00-03:00");
const allWeek = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map(day => [String(day), { open: "08:00", close: "22:00" }]));
const customer = {
  name: "Maria Exemplo", phone: "(27) 99999-0001", street: "Rua das Flores",
  number: "10", complement: "", reference: "Perto da praça",
};

function setup({ trackingFails = false } = {}) {
  const data = {
    profiles: { stores: {
      loja1: { name: "Loja Exemplo", accessStatus: "approved", city: "Aracruz" },
      loja2: { name: "Outra Loja", accessStatus: "approved", city: "Aracruz" },
    } },
    config: {},
    storefronts: { loja1: {
      slug: "loja-exemplo", name: "Loja Exemplo", whatsapp: "27999990000",
      hours: allWeek, paused: false, prepMinutes: 30, minOrderCents: 0,
      areas: [Tariffs.SEDE], cityId: "aracruz", city: "Aracruz",
      approvalStatus: "approved", createdAt: NOW, updatedAt: NOW,
    } },
    shopMercadoPago: { loja1: { accessToken: "APP_USR-bom-token-1234", publicKey: "APP_USR-publica-1234", enabled: true, nickname: "LOJAEXEMPLO" } },
    storefrontPix: { loja1: {
      key: "loja-exemplo@exemplo.invalid", receiverName: "Loja Exemplo LTDA",
      city: "Aracruz", updatedAt: NOW, updatedBy: "loja1",
    } },
    shopSlugs: { "loja-exemplo": "loja1" },
    catalogs: { loja1: {
      categories: { cat1: { name: "Lanches", order: 1, active: true } },
      products: { prod1: { categoryId: "cat1", name: "X-Exemplo",
        description: "", priceCents: 2500, photoUrl: "", available: true, order: 1 } },
    } },
    orders: {},
  };
  let now = NOW;
  let tokenSeq = 0;
  const calls = [];
  // Mesmo contrato do orderCommand real: saveOrder cria a corrida open;
  // tracking gera/reaproveita token de 24h só para corrida open/run.
  const execute = async (auth, command) => {
    calls.push({ auth, command });
    if (command.action === "saveOrder") {
      data.orders.corrida1 = { orderCode: "EXP-CORRIDA1", status: "open",
        storeId: auth.uid, picked: false };
      return { ok: true, orderId: "corrida1" };
    }
    if (command.action === "tracking") {
      if (trackingFails) {
        const error = new Error("indisponível"); error.code = "unavailable";
        throw error;
      }
      const order = data.orders[command.orderId];
      assert.equal(auth.uid, order.storeId);
      assert.ok(["open", "run"].includes(order.status));
      if (!order.trackingToken || order.trackingExpiresAt <= now) {
        tokenSeq += 1;
        order.trackingToken = String(tokenSeq).padStart(64, "a");
        order.trackingExpiresAt = now + 86400000;
      }
      return { ok: true, orderId: command.orderId,
        token: order.trackingToken, storeDisplayName: "Loja Exemplo" };
    }
    throw new Error(`ação inesperada ${command.action}`);
  };
  const mp = fakeMercadoPagoFetch();
  const shop = createShop(fakeDb(data), () => now, execute, null, { mercadoPagoFetch: mp.fetchImpl });
  return { data, shop, mp, confirmPaid: orderId => confirmAutomaticPayment(shop, mp, data, orderId), calls, setNow: value => { now = value; },
    trackingCalls: () => calls.filter(c => c.command.action === "tracking").length };
}

async function dispatchedOrder(shop, data, confirmPaid) {
  const created = await shop(null, { action: "createOrder", input: {
    slug: "loja-exemplo", requestId: "req-rastreio-1",
    items: [{ productId: "prod1", qty: 1 }],
    customer, neighborhood: "Guanabara", notes: "",
  } });
  const orderId = Object.keys(data.shopOrders)[0];
  await confirmPaid(orderId);
  return { created, orderId };
}

test("cliente vê link de rastreio no acompanhamento sem pedir ao lojista", async () => {
  const { data, shop, trackingCalls, confirmPaid } = setup();
  const { created, orderId } = await dispatchedOrder(shop, data, confirmPaid);

  // Antes da corrida: sem link e sem gerar nada.
  const before = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });
  assert.equal(before.delivery, null);
  assert.doesNotMatch(before.statusMessage, /rastreio/);
  await assert.rejects(
    shop({ uid: "loja1" }, { action: "trackingMessage", input: { orderId } }),
    /ainda não tem corrida/);

  await shop({ uid: "loja1" }, { action: "markReady", input: { orderId } });

  // Listagem do dashboard é só leitura: código visível, nenhum link
  // gerado para a lista inteira.
  const listed = await shop({ uid: "loja1" }, { action: "listOrders", input: {} });
  assert.equal(listed.orders[0].delivery.orderCode, "EXP-CORRIDA1");
  assert.equal(listed.orders[0].delivery.status, "open");
  assert.equal(listed.orders[0].delivery.trackingUrl, null);
  assert.equal(trackingCalls(), 0);

  // Cliente por código+telefone: link gerado e clicável na mensagem,
  // sem rua/número/telefone na resposta pública.
  const status = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });
  assert.match(status.delivery.trackingUrl,
    /^https:\/\/www\.expressentregas\.com\.br\/rastreio\/#track=[a-f0-9]{64}$/);
  assert.match(status.statusMessage, /Acompanhe a entrega pelo rastreio: https:\/\//);
  assert.ok(status.statusMessage.includes(status.delivery.trackingUrl));
  const publicJson = JSON.stringify(status);
  assert.ok(!publicJson.includes("Rua das Flores"));
  assert.ok(!publicJson.includes("99999"));
  assert.equal(trackingCalls(), 1);

  // Segunda consulta reaproveita o mesmo link, sem gerar outro.
  const again = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });
  assert.equal(again.delivery.trackingUrl, status.delivery.trackingUrl);
  assert.equal(trackingCalls(), 1);

  // Telefone errado continua "não encontrado" e não gera link novo.
  await assert.rejects(shop(null, { action: "orderStatus",
    input: { code: created.code, phone: "(27) 98888-0002" } }), /não encontrado/);
});

test("lojista obtém mensagem pronta e WhatsApp, sem envio automático", async () => {
  const { data, shop, confirmPaid } = setup();
  const { created, orderId } = await dispatchedOrder(shop, data, confirmPaid);
  await shop({ uid: "loja1" }, { action: "markReady", input: { orderId } });
  data.orders.corrida1.status = "run"; // motoboy aceitou

  const info = await shop({ uid: "loja1" },
    { action: "trackingMessage", input: { orderId } });
  assert.equal(info.deliveryOrderCode, "EXP-CORRIDA1");
  assert.equal(info.deliveryStatus, "run");
  assert.match(info.trackingUrl, /\/rastreio\/#track=[a-f0-9]{64}$/);
  assert.ok(info.message.includes(created.code));
  assert.ok(info.message.includes("EXP-CORRIDA1"));
  assert.ok(info.message.includes(info.trackingUrl));
  // Mensagem pronta sem endereço/telefone do cliente.
  assert.ok(!info.message.includes("Rua das Flores"));
  assert.ok(!info.message.includes("99999"));
  assert.ok(info.whatsappUrl.startsWith("https://wa.me/5527999990001?text="));
  assert.equal(decodeURIComponent(info.whatsappUrl.split("?text=")[1]), info.message);
  assert.ok(info.trackingExpiresAt > NOW);

  // Outra loja e visitante não acessam o rastreio do pedido alheio.
  await assert.rejects(
    shop({ uid: "loja2" }, { action: "trackingMessage", input: { orderId } }),
    /não encontrado/);
  await assert.rejects(
    shop(null, { action: "trackingMessage", input: { orderId } }),
    /Entre na sua conta/);
});

test("link expirado regenera na corrida ativa e some na encerrada", async () => {
  const { data, shop, setNow, trackingCalls, confirmPaid } = setup();
  const { created, orderId } = await dispatchedOrder(shop, data, confirmPaid);
  await shop({ uid: "loja1" }, { action: "markReady", input: { orderId } });
  const first = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });

  // 25h depois, corrida ainda ativa: link novo, validade renovada.
  data.orders.corrida1.status = "run";
  data.orders.corrida1.picked = true;
  setNow(NOW + 25 * 3600000);
  const renewed = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });
  assert.notEqual(renewed.delivery.trackingUrl, first.delivery.trackingUrl);
  assert.match(renewed.statusMessage, /motoboy já coletou/);
  assert.equal(trackingCalls(), 2);

  // Entregue com link válido: cliente ainda vê o link final, mas o
  // lojista não envia rastreio de corrida encerrada.
  data.orders.corrida1.status = "done";
  const done = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });
  assert.equal(done.delivery.done, true);
  assert.equal(done.delivery.trackingUrl, renewed.delivery.trackingUrl);
  await assert.rejects(
    shop({ uid: "loja1" }, { action: "trackingMessage", input: { orderId } }),
    /não está mais ativa/);

  // Entregue e link expirado: nenhum link inventado/regenerado.
  setNow(NOW + 60 * 3600000);
  const expired = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });
  assert.equal(expired.delivery.trackingUrl, null);
  assert.doesNotMatch(expired.statusMessage, /#track=/);
  assert.equal(trackingCalls(), 2);
});

test("falha ao gerar link não derruba o acompanhamento do cliente", async () => {
  const { data, shop, confirmPaid } = setup({ trackingFails: true });
  const { created, orderId } = await dispatchedOrder(shop, data, confirmPaid);
  await shop({ uid: "loja1" }, { action: "markReady", input: { orderId } });
  const status = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });
  assert.equal(status.status, "dispatched");
  assert.equal(status.delivery.trackingUrl, null);
  await assert.rejects(
    shop({ uid: "loja1" }, { action: "trackingMessage", input: { orderId } }),
    /Não foi possível gerar o link de rastreio/);
});

test("Atendimento exige código e telefone, protege a outra loja e evita duplicação",async()=>{
  const {shop,data,confirmPaid}=setup();
  const {created,orderId}=await dispatchedOrder(shop,data,confirmPaid);
  const order = structuredClone(data.shopOrders[orderId]);
  const open = {code:created.code,phone:customer.phone,status:"open",reason:"missing",message:"Faltou uma unidade"};
  const request = input=>shop(null,{action:"customerSupport",input});
  await assert.rejects(request({...open,phone:"27999999999"}));
  await assert.rejects(request({...open,reason:"other"}));
  await assert.rejects(request({...open,message:"a".repeat(301)}));
  const first=await request(open);
  const duplicate=await request({...open,reason:"wrong"});
  assert.equal(duplicate.existing,true);
  assert.deepEqual(duplicate.ticket,first.ticket);
  assert.equal(duplicate.ticket.history.length,1);
  assert.ok(!JSON.stringify(duplicate).includes(customer.phone));
  const list={action:"listSupport",input:{}};
  await assert.rejects(shop(null,list));
  data.profiles.stores.loja2={accessStatus:"approved"};
  assert.deepEqual((await shop({uid:"loja2"},list)).tickets,[]);
  await assert.rejects(shop({uid:"loja2"},{action:"listSupport",input:{storeUid:"loja1"}}));
  await assert.rejects(shop({uid:"loja2"},{action:"updateSupport",input:{orderId,status:"review",revision:1}}));
  assert.deepEqual(data.shopOrders[orderId],order);
});

test("Atendimento mantém histórico, exige versão atual e reserva a resolução escalada ao administrador",async()=>{
  const {shop,data,confirmPaid}=setup();
  const {created,orderId}=await dispatchedOrder(shop,data,confirmPaid);
  const owner={uid:"loja1"},admin={uid:"gestor",token:{admin:true}};
  const customerCall=input=>shop(null,{action:"customerSupport",
    input:{code:created.code,phone:customer.phone,...input}});
  const change=(status,revision,message)=>shop(owner,{action:"updateSupport",
    input:{orderId,status,revision,message}});
  await customerCall({status:"open",reason:"delay"});
  await change("review",1,"Verificando");
  await assert.rejects(change("resolved",1,"Desatualizada"));
  await assert.rejects(change("resolved",2,""));
  await change("resolved",2,"A entrega chegou.");
  await customerCall({status:"escalated",revision:3});
  await assert.rejects(change("resolved",4,"Loja"),/administração/);
  const query={action:"listSupport",input:{storeUid:"loja1"}};
  assert.equal((await shop(admin,query)).pending,1);
  await shop(admin,{action:"updateSupport",input:{storeUid:"loja1",orderId,status:"resolved",revision:4,message:"Conferido"}});
  assert.equal((await shop(admin,query)).pending,0);
  const {ticket}=await customerCall({});
  assert.deepEqual(ticket.history.map(e=>e.role),["customer","store","store","customer","admin"]);
  assert.ok(ticket.history.every(e=>!e.actor));
  assert.equal(data.shopSupport.loja1[orderId].history.at(-1).actor,"gestor");
  await assert.rejects(customerCall({status:"escalated",revision:5}));
});

test("fila de atendimento prioriza encaminhamentos na administração e pagina sem omitir chamados",async()=>{
  const {shop,data}=setup();
  const admin={uid:"adm",token:{admin:true}};
  data.shopSupport={loja1:Object.fromEntries(Array.from({length:24},(_,i)=>["pedido"+i,{
    code:"TESTE"+i, updatedAt:NOW+i, status:i===0?"escalated":i===23?"resolved":"open",
    revision:1,reason:"missing",history:[{role:"customer",message:"Item",at:NOW,status:"open"}]
  }]))};
  const page=after=>shop(admin,{action:"listSupport",input:{storeUid:"loja1",after}});
  const a=await page();
  const b=await page(a.next);
  assert.equal(a.pending,23);
  assert.equal(a.escalated,1);
  assert.equal(a.tickets[0].status,"escalated");
  assert.equal(b.tickets.at(-1).status,"resolved");
  assert.equal(b.next,null);
  assert.equal(new Set([...a.tickets,...b.tickets].map(t=>t.code)).size,24);
});

test("consultar atendimento não altera um Pix com prazo vencido",async()=>{
  const {shop,data,setNow}=setup();
  const o=await shop(null,{action:"createOrder",input:{slug:"loja-exemplo",requestId:"req-sup-exp",
    items:[{productId:"prod1",qty:1}],customer,neighborhood:"Guanabara"}});
  setNow(NOW+86400000);
  const before=structuredClone(data.shopOrders);
  await shop(null,{action:"customerSupport",input:{code:o.code,phone:customer.phone}});
  assert.deepEqual(data.shopOrders,before);
});
