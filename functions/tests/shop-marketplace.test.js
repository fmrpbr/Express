"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { fakeMercadoPagoFetch } = require("./shop-fixture.cjs");
// Banco falso mínimo de leitura.
const fakeDb = data => ({ ref: path => ({ once: async () => ({
  val: () => structuredClone(path.split("/").filter(Boolean)
    .reduce((acc, part) => acc?.[part], data) ?? null) }) }) });
const NOW = Date.parse("2026-12-23T15:00:00-03:00");
test("vitrine só lista loja aprovada, sem Pix/telefone", async () => {
  const shop = createShop(fakeDb({
    config: {},
    storefronts: {
      a: { slug: "rephone", name: "RePhone", category: "Assistência Técnica",
        approvalStatus: "approved", phone: "27999999999" },
      b: { slug: "pendente", name: "Pendente", approvalStatus: "pending" },
      c: { slug: "bloqueada", name: "Bloqueada", approvalStatus: "blocked" },
    },
    catalogs: { a: { categories: {}, products: {} } },
    storefrontPix: { a: { key: "segredo@exemplo.invalid" } },
  }), () => NOW);
  const result = await shop(null, { action: "marketplace", input: {} }, null);
  assert.equal(result.stores.length, 1);
  assert.equal(result.stores[0].slug, "rephone");
  assert.equal(result.stores[0].link, "/loja/?loja=rephone&origem=vitrine");
  assert.ok(!JSON.stringify(result).includes("segredo"));
  assert.ok(!JSON.stringify(result).includes("27999999999"));
  assert.ok(result.banner.title);
});
