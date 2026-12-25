"use strict";
/* Vitrine reorganizada (2026-12-23): topo só Express Delivery, sem
 * card laranja, ícones SVG e abas Pedidos/Perfil com prova segura.
 * Rodar: node --test www/loja/vitrine/vitrine.test.cjs */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "vitrine.css"), "utf8");
const js = fs.readFileSync(path.join(__dirname, "vitrine.js"), "utf8");

test("topo só Express Delivery, sem subtítulo quebrando linhas", () => {
  assert.match(html, /<strong>Express Delivery<\/strong>/);
  assert.doesNotMatch(html, /Entrega pela Express Entregas/);
  assert.doesNotMatch(js, /Entrega pela Express Entregas/);
});

test("card laranja removido", () => {
  assert.doesNotMatch(html, /class="banner"|<h1>|>Ver lojas</);
  assert.doesNotMatch(css, /\.banner/);
  assert.doesNotMatch(js, /d\.banner/);
});

test("ícones SVG modernos, sem emoji como ícone principal", () => {
  assert.match(html, /<svg viewBox="0 0 24 24"/);
  assert.match(js, /const ICON = \{/);
  assert.doesNotMatch(html + js, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
});

test("cards com logo quadrada sem distorcer e texto contido", () => {
  assert.match(css, /\.card \.logo\{width:76px;height:76px;flex:none;[^}]*object-fit:cover/);
  assert.match(css, /\.store \.logo\{width:72px;height:72px;[^}]*object-fit:cover/);
  assert.match(css, /\.card-body\{min-width:0/);
  assert.match(css, /-webkit-line-clamp:2/);
});

test("abas Pedidos e Perfil existem e usam prova segura", () => {
  assert.match(html, /data-view="pedidos"/);
  assert.match(html, /data-view="perfil"/);
  assert.match(html, /id="view-pedidos"/);
  assert.match(html, /id="view-perfil"/);
  // Perfil/pedidos só com token consentido do aparelho ou código+telefone.
  assert.match(js, /customerProfile", \{ slug, customerToken: token \}/);
  assert.match(js, /orderStatus", \{ code, phone/);
  assert.match(js, /Nenhum pedido guardado neste aparelho/);
  assert.match(js, /Nenhum perfil guardado neste aparelho/);
  assert.match(js, /data-export-all/);
  assert.match(js, /data-delete-account/);
});

test("Meu perfil aprovado: menu, chaves, cupons, favoritas e apagar conta", () => {
  for (const label of ["Meus pedidos", "Endereços salvos",
    "Promoções e cupons", "Lojas favoritas",
    "Privacidade e consentimentos", "Apagar minha conta", "Último pedido"]) {
    assert.match(js, new RegExp(label));
  }
  assert.match(js, /data-consent=/);
  assert.match(js, /updateCustomerProfile/);
  assert.match(js, /efeito imediato/);
  assert.match(js, /data-addr-form/);
  assert.match(js, /data-fav=/);
  assert.match(css, /\.switch:checked\{background:var\(--red\)\}/);
});

test("consentimento uma única vez: bloco some e alteração é no perfil", () => {
  const lojaHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const lojaJs = fs.readFileSync(path.join(__dirname, "..", "loja.js"), "utf8");
  assert.match(lojaHtml, /Guardar meus dados \(opcional\)/);
  assert.match(lojaHtml, /Guardar meus dados nesta loja para pedir mais rápido\./);
  assert.match(lojaHtml, /Você pode mudar ou apagar tudo no seu perfil\./);
  assert.match(lojaHtml, /Entender como usamos seus dados/);
  assert.match(lojaHtml, /id="consent-saved-note" hidden/);
  assert.doesNotMatch(lojaHtml, /name="consentReuse" checked/);
  assert.match(lojaJs, /express-delivery-consentimento-/);
  assert.match(lojaJs, /consentChosen/);
  assert.match(lojaJs, /vitrine\/\?aba=perfil/);
});

test("vitrine: selo de retirada e pagamentos resumidos", () => {
  assert.match(js, /Retirada no local/);
  assert.match(js, /pickup-badge/);
  assert.match(js, /paymentSummary/);
  assert.match(js, /Cartão na maquininha/);
  assert.match(css, /\.pickup-badge/);
});


test("vitrine: Meu perfil mostra fidelidade com progresso e código", () => {
  assert.match(js, /Fidelidade/);
  assert.match(js, /pedidos concluídos para ganhar/);
  assert.match(js, /Benefício disponível/);
  assert.match(js, /válido até/);
  assert.match(js, /não acumula com cupom/);
});

test("navegação simples: lojas primeiro, secundário recolhido, cliente nunca preso", () => {
  // Vitrine: lista de lojas antes de categorias/top/últimas (recolhidos)
  assert.ok(html.indexOf('id="lista"') < html.indexOf('id="categorias"'));
  assert.match(html, /<details class="more-info">\s*<summary>Categorias, top lojas/);
  assert.match(html, /Sobre a Express Delivery e área do lojista/);
  assert.match(js, /aba === "lojas"/);
  // Loja: marca volta à vitrine, barra do cliente, saídas no acompanhamento
  const lojaHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(lojaHtml, /class="brand" href="vitrine\/"/);
  assert.match(lojaHtml, /class="customer-nav"/);
  assert.match(lojaHtml, /vitrine\/\?aba=pedidos/);
  assert.match(lojaHtml, /Ver outras lojas/);
  assert.match(lojaHtml, /id="track-reorder"/);
  assert.match(lojaHtml, /Cupom, fidelidade e observação \(opcional\)/);
  assert.match(lojaHtml, /Agendar para depois \(opcional\)/);
  assert.doesNotMatch(lojaHtml, /class="brand" href="#"/);
});
