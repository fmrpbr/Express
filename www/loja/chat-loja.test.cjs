"use strict";
/* Testes da lógica do chat da loja (busca no catálogo real, montagem,
 * estados da loja, payloads). Rodar: node --test www/loja/chat-loja.test.cjs */
const test = require("node:test");
const assert = require("node:assert/strict");
const Chat = require("./chat-loja.js");

const categories = [
  { id: "acai", name: "Açaí" },
  { id: "lanches", name: "Lanches" },
];
const products = [
  { id: "acai-montavel", categoryId: "acai", name: "Açaí montável",
    description: "Monte do seu jeito", priceCents: 1800, available: true,
    optionGroups: [
      { id: "tamanho", name: "Tamanho", min: 1, max: 1, options: [
        { id: "300", name: "300 ml", priceCents: 0, available: true },
        { id: "500", name: "500 ml", priceCents: 500, available: true },
      ] },
      { id: "frutas", name: "Frutas", min: 0, max: 2, options: [
        { id: "banana", name: "Banana", priceCents: 0, available: true },
        { id: "morango", name: "Morango", priceCents: 300, available: true },
        { id: "kiwi", name: "Kiwi", priceCents: 300, available: false },
      ] },
    ] },
  { id: "acai-tradicional", categoryId: "acai", name: "Açaí tradicional",
    description: "", priceCents: 1500, available: true, optionGroups: [] },
  { id: "x-burger", categoryId: "lanches", name: "X-Burger",
    description: "Pão, carne e queijo", priceCents: 2200, available: true,
    optionGroups: [] },
  { id: "esgotado", categoryId: "lanches", name: "Sanduíche natural",
    description: "", priceCents: 1200, available: false, optionGroups: [] },
];

test("texto livre acha produto real com quantidade, sem inventar", () => {
  const one = Chat.matchProducts(products, categories, "quero 2 x-burger");
  assert.equal(one.kind, "one");
  assert.equal(one.qty, 2);
  assert.equal(one.matches[0].id, "x-burger");
  const words = Chat.matchProducts(products, categories, "dois açaí montável");
  assert.equal(words.kind, "one");
  assert.equal(words.qty, 2);
  // Fora do cardápio: nenhum item é inventado.
  const none = Chat.matchProducts(products, categories, "quero pizza de calabresa");
  assert.equal(none.kind, "none");
  assert.deepEqual(none.matches, []);
  // Produto indisponível não entra na conversa.
  const gone = Chat.matchProducts(products, categories, "sanduíche natural");
  assert.equal(gone.kind, "none");
});

test("ambiguidade pergunta com opções em vez de chutar", () => {
  const many = Chat.matchProducts(products, categories, "quero um açaí");
  assert.equal(many.kind, "many");
  assert.deepEqual(many.matches.map((p) => p.id).sort(),
    ["acai-montavel", "acai-tradicional"]);
});

test("intenções da conversa guiada", () => {
  assert.equal(Chat.parseIntent("ver cardápio"), "menu");
  assert.equal(Chat.parseIntent("minha sacola"), "cart");
  assert.equal(Chat.parseIntent("finalizar pedido"), "checkout");
  assert.equal(Chat.parseIntent("já paguei"), "paid");
  assert.equal(Chat.parseIntent("quero avaliar meu pedido"), "review");
  assert.equal(Chat.parseIntent("como está meu pedido?"), "track");
  assert.equal(Chat.parseIntent("remarcar o horário"), "reschedule");
  assert.equal(Chat.parseIntent("cancelar meu pedido"), "cancel");
  assert.equal(Chat.parseIntent("quanto é a taxa de entrega?"), "delivery");
  assert.equal(Chat.parseIntent("quero um x-burger"), null);
  assert.equal(Chat.isYes("sim"), true);
  assert.equal(Chat.isYes("pode confirmar"), true);
  assert.equal(Chat.isYes("talvez"), false);
  assert.equal(Chat.isNo("não"), true);
});

test("montagem respeita grupos, limites e adicionais", () => {
  const [acai] = products;
  const [tamanho, frutas] = acai.optionGroups;
  assert.equal(Chat.groupRule(tamanho), "escolha 1 (obrigatório)");
  assert.equal(Chat.validGroupSelection(tamanho, []).ok, false);
  assert.equal(Chat.validGroupSelection(tamanho, ["500"]).ok, true);
  assert.equal(Chat.validGroupSelection(frutas, ["banana", "morango", "kiwi"]).ok, false);
  // max 1 troca a escolha; acima do máximo não entra.
  assert.deepEqual(Chat.toggleOption(tamanho, ["300"], "500").selected, ["500"]);
  const full = Chat.toggleOption(frutas, ["banana", "morango"], "kiwi");
  assert.deepEqual(full.selected, ["banana", "morango"]);
  assert.match(full.message, /até 2/);
  assert.deepEqual(Chat.toggleOption(frutas, ["banana"], "banana").selected, []);
  // Prévia: base + adicional do tamanho, vezes quantidade.
  const options = [
    { groupId: "tamanho", optionId: "500" },
    { groupId: "frutas", optionId: "banana" },
  ];
  assert.equal(Chat.linePreviewCents(acai, options, 2), 4600);
  assert.deepEqual(Chat.optionNames(acai, options), ["500 ml", "Banana"]);
  // Opção citada no texto; indisponível não é oferecida.
  assert.equal(Chat.matchOption(frutas, "com banana, por favor")?.id, "banana");
  assert.equal(Chat.matchOption(frutas, "com kiwi"), null);
});

test("loja incompleta/pausada/fechada explica e não finge pedido", () => {
  const incomplete = Chat.storeChatState({
    name: "RePhone", products: [], pixConfigured: false, hours: null,
    areas: [], openNow: true, paused: false,
  });
  assert.equal(incomplete.canOrderNow, false);
  assert.equal(incomplete.canSchedule, false);
  assert.deepEqual(incomplete.missing, [
    "produtos no cardápio", "forma de pagamento (Dinheiro ou Mercado Pago)",
    "horários de funcionamento", "áreas de entrega ou retirada",
  ]);
  assert.match(Chat.storeBlockMessage(incomplete), /ainda não recebe pedidos/);

  const base = {
    name: "Loja", products, pixConfigured: true,
    paymentMethods: [{ method: "pix", enabled: true }],
    hours: { 3: { open: "08:00", close: "22:00" } },
    areas: [{ zone: "Sede", deliveryFeeCents: 700 }],
    scheduling: { enabled: true, leadMinutes: 60, maxDays: 7 },
  };
  const open = Chat.storeChatState({ ...base, openNow: true, paused: false });
  assert.equal(open.canOrderNow, true);
  const closed = Chat.storeChatState({ ...base, openNow: false, paused: false });
  assert.equal(closed.canOrderNow, false);
  assert.equal(closed.scheduleOnly, true);
  assert.match(Chat.storeBlockMessage(closed), /agendar/);
  const paused = Chat.storeChatState({ ...base, openNow: true, paused: true });
  assert.equal(paused.canOrderNow, false);
  assert.equal(paused.canSchedule, false);
  assert.match(Chat.storeBlockMessage(paused), /pausou/);
});

test("endereço, telefone e agendamento por texto", () => {
  assert.deepEqual(Chat.parseAddress("Rua das Flores, 10"),
    { street: "Rua das Flores", number: "10" });
  assert.deepEqual(Chat.parseAddress("Av. Central 250"),
    { street: "Av. Central", number: "250" });
  assert.equal(Chat.parseAddress("perto da praça"), null);
  assert.equal(Chat.validPhone("(27) 99999-0001"), true);
  assert.equal(Chat.validPhone("9999"), false);
  const now = new Date(2026, 11, 23, 15, 0).getTime();
  const tomorrow = Chat.parseScheduleText("amanhã 19h", now);
  assert.equal(new Date(tomorrow).getDate(), 24);
  assert.equal(new Date(tomorrow).getHours(), 19);
  assert.equal(Chat.parseScheduleText("semana que vem", now), null);
});

test("payloads: cotação sem preço e pedido com canal/origem do chat", () => {
  const cart = [{ productId: "acai-montavel", qty: 1, note: "",
    options: [{ groupId: "tamanho", optionId: "500" }] }];
  const quote = Chat.buildQuoteInput({
    slug: "loja-exemplo", cart, neighborhood: "Guanabara",
    zone: "Sede e Bairros", couponCode: "bemvindo10", scheduledFor: null,
  });
  assert.equal(quote.couponCode, "BEMVINDO10");
  assert.equal(JSON.stringify(quote).includes("priceCents"), false);

  const create = Chat.buildCreateInput({
    slug: "loja-exemplo", requestId: "chat-req-1", cart,
    customer: { name: "Maria", phone: "(27) 99999-0001",
      street: "Rua das Flores", number: "10", complement: "", reference: "" },
    neighborhood: "Guanabara", zone: "Sede e Bairros",
    couponCode: "", scheduledFor: null, notes: "sem açúcar",
  });
  assert.equal(create.channel, "loja-chat");
  assert.equal(create.origin, "loja-chat");
  assert.equal(create.confirmed, true);
  assert.equal(create.customer.phone, "27999990001");
  assert.equal(JSON.stringify(create).includes("priceCents"), false);
});

test("avisos de status: polling sem duplicar e notificação com permissão", () => {
  assert.equal(Chat.NOTICE_POLL_MS, 45000);
  const events = [
    { id: "pix_confirmed:1", type: "pix_confirmed", label: "Pix confirmado",
      message: "Pedido X: Pix confirmado pela loja." },
    { id: "picked_up:2", type: "picked_up", label: "Motoboy coletou",
      message: "Pedido X: coletou.\nAcompanhe a entrega pelo rastreio: https://www.expressentregas.com.br/rastreio/#track=" + "a".repeat(64) },
    { id: "picked_up:2", type: "picked_up", label: "Motoboy coletou", message: "dup" },
  ];
  assert.deepEqual(
    Chat.newNoticeEvents(events, ["pix_confirmed:1"]).map((e) => e.id),
    ["picked_up:2"]);
  assert.deepEqual(Chat.newNoticeEvents(events,
    ["pix_confirmed:1", "picked_up:2"]), []);
  // Só verifica com chat aberto, pedido conhecido e não encerrado.
  const order = { code: "ABC12345", phone: "27999990001" };
  assert.equal(Chat.shouldPollNotices({ open: true, order, terminal: false }), true);
  assert.equal(Chat.shouldPollNotices({ open: false, order, terminal: false }), false);
  assert.equal(Chat.shouldPollNotices({ open: true, order, terminal: true }), false);
  assert.equal(Chat.shouldPollNotices({ open: true, order: null }), false);
  assert.deepEqual(Chat.buildUpdatesInput(order, "123:3:pix_confirmed:123",
    ["pix_confirmed:123"]),
    { code: "ABC12345", phone: "27999990001", channel: "loja-chat",
      since: "123:3:pix_confirmed:123", ackEventIds: ["pix_confirmed:123"] });
  const note = Chat.noticeNotification(events[1], "Loja Exemplo");
  assert.equal(note.title, "Loja Exemplo · Motoboy coletou");
  assert.ok(!note.body.includes("#track="));
  assert.equal(note.tag, "express-loja-picked_up:2");
  // Interface: polling para ao fechar/encerrar e pede permissão sem
  // prometer push com a página fechada.
  const fs = require("node:fs");
  const path = require("node:path");
  const ui = fs.readFileSync(path.join(__dirname, "chat-loja-ui.js"), "utf8");
  assert.match(ui, /callShop\("orderUpdates"/);
  assert.match(ui, /stopNoticePolling\(true\)/);
  assert.match(ui, /Notification\.requestPermission/);
  assert.match(ui, /Ativar avisos neste aparelho/);
  assert.match(ui, /Se fechar a página/);
});

test("chat: endereços nomeados, GPS sob demanda e sem perguntar consentimentos", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const ui = fs.readFileSync(path.join(__dirname, "chat-loja-ui.js"), "utf8");
  assert.match(ui, /Usar minha localização/);
  assert.equal((ui.match(/getCurrentPosition/g) || []).length, 1);
  assert.doesNotMatch(ui, /watchPosition/);
  assert.match(ui, /crossStoreSuggestion/);
  assert.doesNotMatch(ui, /Usar meu último endereço em outras lojas da Express/);
  assert.match(ui, /askConsents/);
  assert.doesNotMatch(ui, /Guardar meus dados \(opcional\)/);
  assert.match(ui, /consent: null/);
  const input = Chat.buildCreateInput({
    slug: "loja", requestId: "r1", cart: [{ productId: "p1", qty: 1 }],
    customer: { name: "Maria", phone: "27999990001", street: "Rua A",
      number: "1" },
    neighborhood: "Centro", zone: "Sede", addressLabel: "Trabalho",
    addressMakePrimary: true,
    consent: { reuse: true, crossStore: true },
  });
  assert.equal(input.addressLabel, "Trabalho");
  assert.deepEqual(input.customerConsent, { explicit: true, reuse: true,
    storeOffers: false, expressOffers: false, crossStore: true });
  const semConsent = Chat.buildCreateInput({
    slug: "loja", requestId: "r2", cart: [{ productId: "p1", qty: 1 }],
    customer: { name: "Maria", phone: "27999990001", street: "Rua A",
      number: "1" },
    neighborhood: "Centro", zone: "Sede",
  });
  assert.equal(semConsent.customerConsent, undefined);
});

test("chat: retirada e pagamento automático nos payloads", () => {
  const store = {
    pickup: { enabled: true, instructions: "Balcão", minutes: 20 },
    paymentMethods: [
      { method: "pix", label: "Pix automático", enabled: true,
        feePercentBps: 99, feeFixedCents: 0, feePayer: "customer",
        releaseDays: 0 },
      { method: "credit", label: "Cartão de crédito online", enabled: true,
        feePercentBps: 499, installmentFeePercentBps: 100,
        feeFixedCents: 0, feePayer: "customer", maxInstallments: 12,
        releaseDays: 0 },
    ],
  };
  assert.equal(Chat.parseFulfillment("quero retirar na loja", store), "pickup");
  assert.equal(Chat.parseFulfillment("entrega em casa", store), "delivery");
  assert.equal(Chat.parsePaymentMethod("pago no cartão de crédito", store), "credit");
  assert.equal(Chat.parsePaymentMethod("dinheiro", store), null);
  assert.equal(Chat.parsePaymentMethod("débito", store), null);
  assert.match(Chat.paymentFeeText(Chat.paymentMethodsOf(store)[1], 3),
    /6,99%.*taxa de processamento/);
  const quote = Chat.buildQuoteInput({ slug: "loja-x",
    cart: [{ productId: "p1", qty: 1 }], neighborhood: "Centro",
    zone: "Sede", fulfillment: "pickup", paymentMethod: "credit",
    installments: 3, changeForCents: 5000 });
  assert.equal(quote.fulfillment, "pickup");
  assert.equal(quote.neighborhood, undefined);
  assert.equal(quote.selectedZone, undefined);
  assert.equal(quote.installments, 3);
  assert.equal(quote.changeForCents, undefined);
  const input = Chat.buildCreateInput({ slug: "loja-x", requestId: "r1",
    cart: [{ productId: "p1", qty: 1 }],
    customer: { name: "Maria", phone: "27999990000", street: "Rua A",
      number: "10" },
    neighborhood: "Centro", zone: "Sede", fulfillment: "pickup",
    paymentMethod: "credit", installments: 3, changeForCents: 5000 });
  assert.equal(input.customer.street, "");
  assert.equal(input.neighborhood, undefined);
  assert.equal(input.installments, 3);
  assert.equal(input.changeForCents, undefined);
  const state = Chat.storeChatState({ name: "Loja", products: [{}],
    pixConfigured: false, hours: { 1: { open: "10:00", close: "22:00" } },
    areas: [], pickup: { enabled: true },
    paymentMethods: [{ method: "pix", enabled: true }],
    openNow: true, paused: false });
  assert.equal(state.complete, true);
});

test("chat: código FID- vira fidelidade e token entra na cotação/pedido", () => {
  assert.deepEqual(Chat.splitCouponLoyalty("fid-abc123-def4"),
    { couponCode: "", loyaltyCode: "FID-ABC123-DEF4" });
  assert.deepEqual(Chat.splitCouponLoyalty("bemvindo10"),
    { couponCode: "BEMVINDO10", loyaltyCode: "" });
  const quote = Chat.buildQuoteInput({ slug: "loja-x",
    cart: [{ productId: "p1", qty: 1 }], neighborhood: "Centro",
    zone: "Sede", couponCode: "FID-ABC123-DEF4",
    customerToken: "token-1" });
  assert.equal(quote.loyaltyCode, "FID-ABC123-DEF4");
  assert.equal(quote.couponCode, undefined);
  assert.equal(quote.customerToken, "token-1");
  const input = Chat.buildCreateInput({ slug: "loja-x", requestId: "r1",
    cart: [{ productId: "p1", qty: 1 }],
    customer: { name: "Maria", phone: "27999990000", street: "Rua A",
      number: "10" },
    neighborhood: "Centro", zone: "Sede", customerToken: "token-1" });
  assert.equal(input.customerToken, "token-1");
});

test("chat: combo no cardápio, preço promocional e payload comboId", () => {
  const store = {
    categories: [{ id: "c1", name: "Lanches" }],
    products: [{ id: "p1", categoryId: "c1", name: "X-Exemplo",
      priceCents: 2500, promoPriceCents: 2000, available: true,
      promotion: { id: "promo1", name: "20% OFF", type: "discount",
        label: "20% OFF" } }],
    combos: [{ id: "combo1", name: "Combo casal", available: true,
      priceCents: 3000, originalPriceCents: 3500,
      items: [{ productId: "p1", qty: 1, name: "X-Exemplo" }] }],
  };
  const catalog = Chat.catalogWithCombos(store);
  assert.equal(catalog[0].id, "combo:combo1");
  assert.equal(Chat.categoriesWithCombos(store)[0].name,
    "Combos e promoções");
  assert.match(Chat.priceLabel(catalog[1]),
    /de R\$ 25,00 por R\$ 20,00 \(economia de R\$ 5,00\) · 20% OFF/);
  assert.equal(Chat.linePreviewCents(catalog[0], [], 2), 6000);
  const quote = Chat.buildQuoteInput({ slug: "loja-x",
    cart: [{ productId: "combo:combo1", qty: 1 }],
    neighborhood: "Centro", zone: "Sede" });
  assert.deepEqual(quote.items, [{ comboId: "combo1", qty: 1 }]);
  const match = Chat.matchProducts(catalog,
    Chat.categoriesWithCombos(store), "quero o combo casal");
  assert.equal(match.kind, "one");
  assert.equal(match.matches[0].id, "combo:combo1");
});

test("retorno Pix confirmado: verificação rápida só aguardando Pix", () => {
  // 5 s aguardando Pix com a aba visível; espaçado nos demais casos
  // (aba oculta inclusive) para custo só quando necessário.
  assert.equal(Chat.NOTICE_PIX_POLL_MS, 5000);
  assert.equal(Chat.noticePollDelay({ awaitingPix: true, hidden: false }), 5000);
  assert.equal(Chat.noticePollDelay({ awaitingPix: true, hidden: true }), 45000);
  assert.equal(Chat.noticePollDelay({ awaitingPix: false, hidden: false }), 45000);
  assert.equal(Chat.noticePollDelay(), 45000);
  assert.equal(Chat.awaitingPixStatus("awaiting_payment"), true);
  assert.equal(Chat.awaitingPixStatus("awaiting_confirmation"), true);
  assert.equal(Chat.awaitingPixStatus("confirmed"), false);
  assert.equal(Chat.awaitingPixStatus("preparing"), false);
  // Aviso claro na conversa, sem comprovante nem refresh manual.
  assert.match(
    Chat.noticeText({ type: "pix_confirmed", message: "x" }, "ABC12345"),
    /^Pix confirmado ✓ Pedido ABC12345: pagamento recebido pela loja/);
  assert.equal(
    Chat.noticeText({ type: "preparing", message: "Em preparo." }, "ABC12345"),
    "Em preparo.");
  // Interface do chat: acelera aguardando Pix, verifica ao voltar da
  // aba do banco e explica a confirmação automática do Mercado Pago.
  const fs = require("node:fs");
  const path = require("node:path");
  const ui = fs.readFileSync(path.join(__dirname, "chat-loja-ui.js"), "utf8");
  assert.match(ui, /noticePollDelay/);
  assert.match(ui, /visibilitychange/);
  assert.match(ui, /provider === "mercadopago"/);
  assert.match(ui, /confirmação é automática/);
  assert.match(ui, /Se fechar a página, volte e toque em Acompanhar pedido/);
  // Tela do Pix/acompanhamento (loja.js): verifica já na tela do Pix,
  // troca sozinha para "Pix confirmado" e pausa com a aba oculta.
  const loja = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  assert.match(loja, /function scheduleTrackPoll/);
  assert.match(loja, /awaitingPaymentOrder\(trackOrderView\) && !document\.hidden \? 5000 : 30000/);
  assert.match(loja, /Pagamento confirmado ✓/);
  assert.match(loja, /payment\?\.provider === "mercadopago"/);
  assert.match(loja, /não precisa avisar nem enviar comprovante/);
  // Cache: página aponta para a versão nova dos três scripts.
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /loja\.js\?v=marketing-admin-ops-push-alertas-journey-help-pedidos-grade-quadro-1-priv32-filas33-comercial-monitor-compact331/);
  assert.match(html, /chat-loja\.js\?v=marketing-1/);
  assert.match(html, /chat-loja-ui\.js\?v=dinheiro-mp-cartao-1/);
});

test("chat dinheiro: reconhece, troco no payload e sem taxa", () => {
  const store = { paymentMethods: [
    { method: "cash", enabled: true, label: "Dinheiro" },
    { method: "pix", enabled: true, label: "Pix automático" },
  ] };
  assert.equal(Chat.parsePaymentMethod("quero pagar em dinheiro", store), "cash");
  assert.match(Chat.paymentFeeText(store.paymentMethods[0]),
    /sem taxa de processamento/);
  const quote = Chat.buildQuoteInput({ slug: "loja-x",
    cart: [{ productId: "p1", qty: 1 }], neighborhood: "Centro",
    zone: "Sede", paymentMethod: "cash", changeForCents: 5000 });
  assert.equal(quote.paymentMethod, "cash");
  assert.equal(quote.changeForCents, 5000);
  const create = Chat.buildCreateInput({ slug: "loja-x", requestId: "r1",
    cart: [{ productId: "p1", qty: 1 }],
    customer: { name: "Maria", phone: "27999990001",
      street: "Rua A", number: "1" },
    neighborhood: "Centro", zone: "Sede", paymentMethod: "cash",
    changeForCents: 5000 });
  assert.equal(create.changeForCents, 5000);
  assert.match(Chat.customerPaymentInstruction({
    totalCents: 4200, fulfillment: "delivery",
    payment: { method: "cash", changeForCents: 5000, changeCents: 800 },
  }), /em dinheiro na entrega\. Troco para/);
});
