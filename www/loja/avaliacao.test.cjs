"use strict";
/* Testes da avaliação pós-entrega (helpers puros da página).
 * Rodar: node --test www/loja/avaliacao.test.cjs */
const test = require("node:test");
const assert = require("node:assert/strict");
const Rv = require("./avaliacao.js");

test("nota só aparece com avaliação real", () => {
  assert.equal(Rv.ratingText(null), null);
  assert.equal(Rv.ratingText({ count: 0, average: null }), null);
  assert.equal(Rv.ratingText({ count: 1, average: 5 }), "5,0 · 1 avaliação");
  assert.equal(Rv.ratingText({ count: 12, average: 4.83 }),
    "4,8 · 12 avaliações");
  assert.equal(Rv.ratingLineHtml({ count: 0, average: null }), "");
  assert.match(Rv.ratingLineHtml({ count: 0, average: null },
    "sem avaliações ainda"), /sem avaliações ainda/);
  assert.match(Rv.ratingLineHtml({ count: 3, average: 4.33 }),
    /4,3 · 3 avaliações/);
});

test("formulário: motoboy só quando houve entrega", () => {
  const delivery = Rv.formHtml(
    { hasCourier: true, courierFirstName: "Carlos" }, "Loja Exemplo");
  assert.match(delivery, /Nota da loja \(Loja Exemplo\)/);
  assert.match(delivery, /Nota do motoboy \(Carlos\)/);
  assert.match(delivery, /uma única vez/);
  assert.match(delivery, /Não coloque telefone nem endereço/);
  const pickup = Rv.formHtml({ hasCourier: false }, "Loja Exemplo");
  assert.doesNotMatch(pickup, /Nota do motoboy/);
  assert.equal((pickup.match(/data-rv-star=/g) || []).length, 5);
  assert.equal((delivery.match(/data-rv-star=/g) || []).length, 10);
});

test("validação exige estrelas da loja e do motoboy", () => {
  assert.equal(Rv.validate({ hasCourier: true },
    { storeStars: 0, courierStars: 5 }).ok, false);
  assert.match(Rv.validate({ hasCourier: true },
    { storeStars: 5, courierStars: 0 }).message, /motoboy/);
  const ok = Rv.validate({ hasCourier: true }, {
    storeStars: 5, storeComment: " ótimo ",
    courierStars: 4, courierComment: "rápido",
  });
  assert.deepEqual(ok.input, { storeStars: 5, storeComment: "ótimo",
    courierStars: 4, courierComment: "rápido" });
  const pickup = Rv.validate({ hasCourier: false },
    { storeStars: 3, courierStars: 5 });
  assert.equal(pickup.ok, true);
  assert.equal("courierStars" in pickup.input, false);
});

test("comentários públicos sem nome e com escape", () => {
  assert.equal(Rv.publicCommentsHtml({ count: 0, average: null }, []), "");
  const html = Rv.publicCommentsHtml({ count: 2, average: 4.5 },
    [{ stars: 5, comment: "<script>alert(1)</script> muito bom" }]);
  assert.match(html, /Avaliações de clientes/);
  assert.match(html, /4,5 · 2 avaliações/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test("dashboard: média, distribuição, motoboy interno e moderação", () => {
  const html = Rv.dashboardHtml({
    summary: { count: 3, average: 3.33,
      distribution: { "1": 1, "2": 0, "3": 0, "4": 1, "5": 1 } },
    courierSummary: { count: 3, average: 3.33 },
    reviews: [{
      orderId: "ped1", orderCode: "CODIGO1", kind: "delivery",
      at: Date.parse("2026-12-25T20:00:00-03:00"),
      store: { stars: 1, comment: "ofensa", commentHidden: true,
        hiddenAt: Date.parse("2026-12-25T21:00:00-03:00"),
        hiddenReason: "ofensa" },
      courier: { stars: 5, comment: "ótimo", commentHidden: false,
        courierFirstName: "Carlos",
        courierRating: { count: 3, average: 3.33 } },
    }],
  });
  assert.match(html, /3,3 · 3 avaliações/);
  assert.match(html, /Motoboys \(nota interna/);
  assert.match(html, /Não aparece na vitrine/);
  assert.match(html, /Comentário ocultado/);
  assert.match(html, /A nota continua na média/);
  assert.match(html, /data-rv-moderate="ped1"/);
  assert.match(html, /Reexibir comentário/);
  assert.match(html, /Ocultar comentário/);
  const empty = Rv.dashboardHtml({ summary: { count: 0, average: null },
    courierSummary: { count: 0, average: null }, reviews: [] });
  assert.match(empty, /Sem avaliações ainda/);
});

test("enviado mostra as notas uma única vez", () => {
  const html = Rv.submittedHtml({
    store: { stars: 5, comment: "ótimo", commentHidden: false },
    courier: { stars: 4, comment: "", commentHidden: false },
  });
  assert.match(html, /Obrigado pela avaliação/);
  assert.match(html, /Loja:/);
  assert.match(html, /Motoboy:/);
});
