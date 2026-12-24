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
  assert.match(js, /data-export/);
  assert.match(js, /data-delete/);
});
