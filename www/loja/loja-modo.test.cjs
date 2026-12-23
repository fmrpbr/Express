"use strict";
/* Testes da lógica de modo da loja própria (demo x real).
 * Rodar: node --test www/loja/loja-modo.test.cjs
 * Não é carregado pela página; só valida slug/fallback/payload/status. */
const test = require("node:test");
const assert = require("node:assert/strict");
const Modo = require("./loja-modo.js");

test("sem slug na URL => demonstração (null)", () => {
  assert.equal(Modo.slugFromUrl("", "/loja/"), null);
  assert.equal(Modo.slugFromUrl("", "/loja/index.html"), null);
  assert.equal(Modo.slugFromUrl("?outra=1", "/loja/"), null);
});

test("slug por query ?loja= ativa o modo real", () => {
  assert.equal(Modo.slugFromUrl("?loja=sabor-da-lu", "/loja/"), "sabor-da-lu");
  assert.equal(Modo.slugFromUrl("?loja=Sabor-Da-Lu", "/loja/"), "sabor-da-lu");
});

test("slug por caminho /loja/<slug> é aceito se a página for entregue nele", () => {
  assert.equal(Modo.slugFromUrl("", "/loja/sabor-da-lu"), "sabor-da-lu");
  assert.equal(Modo.slugFromUrl("?loja=outra-loja", "/loja/sabor-da-lu"), "outra-loja");
});

test("slug inválido/reservado não ativa loja real", () => {
  assert.equal(Modo.slugFromUrl("?loja=../admin", "/loja/"), null);
  assert.equal(Modo.slugFromUrl("?loja=-ab", "/loja/"), null);
  assert.equal(Modo.slugFromUrl("?loja=ab-", "/loja/"), null);
  assert.equal(Modo.slugFromUrl("?loja=cadastro", "/loja/"), null);
  assert.equal(Modo.slugFromUrl("?loja=loja%20com%20espaco", "/loja/"), null);
});

test("falha do backend volta para demonstração identificada, nunca loja fingida", () => {
  for (const code of ["functions/not-found", "functions/unimplemented",
    "functions/unavailable", "functions/internal", undefined]) {
    const notice = Modo.fallbackNotice(code ? { code } : new Error("rede"));
    assert.match(notice, /demonstração/);
  }
  assert.match(Modo.fallbackNotice({ code: "functions/not-found" }), /Não encontramos/);
});

test("rótulo de funcionamento reflete pausa/horário/Pix do servidor", () => {
  const base = { openNow: true, paused: false, pixConfigured: true, areas: [{ zone: "Sede" }] };
  assert.equal(Modo.acceptingLabel(base), "Aberta agora");
  assert.equal(Modo.acceptingLabel({ ...base, paused: true }), "Loja pausada");
  assert.equal(Modo.acceptingLabel({ ...base, openNow: false }), "Loja fechada");
  assert.equal(Modo.acceptingLabel({ ...base, pixConfigured: false }), "Pix não configurado");
});

test("catálogo real: preço em centavos vira prévia, foto só https", () => {
  const [p] = Modo.mapCatalog({
    categories: [{ id: "c1", name: "Marmitas" }],
    products: [{ id: "p1", categoryId: "c1", name: "Marmita", description: "x",
      priceCents: 2290, available: true, photoUrl: "http://inseguro.exemplo/f.jpg" }],
  });
  assert.equal(p.id, "p1");
  assert.equal(p.cat, "Marmitas");
  assert.equal(p.price, 22.9);
  assert.equal(p.photoUrl, "");
});

test("createOrder não manda preço; manda itens, cliente, bairro e zona", () => {
  const input = Modo.buildCreateOrderInput({
    slug: "sabor-da-lu", requestId: "req-1",
    cart: new Map([["p1", 2]]),
    form: { nome: " Maria ", telefone: "(27) 99999-0000", rua: "Rua A", numero: "10",
      complemento: "", referencia: "", bairroNome: "Guanabara",
      zona: "Sede e Bairros (Padrão)", observacao: "sem cebola" },
  });
  assert.deepEqual(input.items, [{ productId: "p1", qty: 2 }]);
  assert.equal(input.customer.phone, "27999990000");
  assert.equal(input.neighborhood, "Guanabara");
  assert.equal(JSON.stringify(input).includes("price"), false);
});

test("requestId: retry do mesmo payload reusa; payload novo ganha id novo", () => {
  let n = 0;
  const gen = () => `req-${++n}`;
  const a = Modo.requestIdFor({ slug: "x", items: [1] }, null, gen);
  const retry = Modo.requestIdFor({ slug: "x", items: [1] }, a, gen);
  const changed = Modo.requestIdFor({ slug: "x", items: [2] }, a, gen);
  assert.equal(retry.requestId, a.requestId);
  assert.notEqual(changed.requestId, a.requestId);
});

test("status do servidor mapeia para a linha do tempo", () => {
  assert.equal(Modo.statusStep({ status: "awaiting_payment" }), 0);
  assert.equal(Modo.statusStep({ status: "awaiting_confirmation" }), 0);
  assert.equal(Modo.statusStep({ status: "confirmed" }), 1);
  assert.equal(Modo.statusStep({ status: "preparing" }), 2);
  assert.equal(Modo.statusStep({ status: "ready" }), 2);
  assert.equal(Modo.statusStep({ status: "dispatched" }), 3);
  assert.equal(Modo.statusStep({ status: "dispatched", delivery: { done: true } }), 4);
  assert.equal(Modo.isTerminal({ status: "expired" }), true);
  assert.equal(Modo.isTerminal({ status: "preparing" }), false);
});

test("horários do servidor viram resumo legível", () => {
  assert.equal(Modo.hoursSummary(null), "");
  assert.equal(Modo.hoursSummary({ 1: { open: "10:30", close: "22:00" } }), "seg 10:30–22:00");
});

test("mapCatalog e createOrder carregam opções de montagem", () => {
  const Modo = require("./loja-modo.js");
  const products = Modo.mapCatalog({
    categories: [{ id: "c1", name: "Açaí" }],
    products: [{ id: "acai", categoryId: "c1", name: "Açaí", priceCents: 1800,
      optionGroups: [{ id: "tamanho", name: "Tamanho", min: 1, max: 1,
        options: [{ id: "500ml", name: "500 ml", priceCents: 500 }] }] }],
  });
  assert.equal(products[0].optionGroups[0].options[0].price, 5);
  const input = Modo.buildCreateOrderInput({
    slug: "loja", requestId: "r1",
    cart: [{ productId: "acai", qty: 1, note: "sem açúcar",
      options: [{ groupId: "tamanho", optionId: "500ml" }] }],
    form: { nome: "Maria", telefone: "27999990001", rua: "Rua A", numero: "10",
      bairroNome: "Guanabara", zona: "Sede e Bairros (Padrão)" },
  });
  assert.deepEqual(input.items, [{ productId: "acai", qty: 1, note: "sem açúcar",
    options: [{ groupId: "tamanho", optionId: "500ml" }] }]);
});
