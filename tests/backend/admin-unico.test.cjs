"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("painel do administrador único existe com todas as áreas", () => {
  const html = read("www/admin/index.html");
  const js = read("www/admin/admin.js");
  assert.match(html, /Painel do Administrador/);
  assert.match(html, /noindex, nofollow/);
  for (const id of ["visao", "lojistas", "motoboys", "lojas", "pedidos",
    "pagamentos", "suporte", "planos", "cidades", "integracoes",
    "clientes", "links", "sistema"])
    assert.ok(js.includes(`id: "${id}"`), id);
  assert.match(js, /claims\?\.admin === true/);
  assert.match(js, /cityManagers/);
  assert.doesNotMatch(js, /setInterval|onValue/); // sem polling
});

test("entradas admin antigas redirecionam para /admin", () => {
  const entregas = read("www/index.html");
  assert.match(entregas, /adminEmbedView/);
  assert.match(entregas, /location\.replace\("\/admin\/"\)/);
  const loja = read("www/loja/loja.js");
  assert.match(loja, /Painel do Administrador/);
  assert.doesNotMatch(loja, /\/loja\/\?admin=aprovacoes/);
  const central = read("www/central/central-logica.js");
  assert.match(central, /\.\.\/admin\//);
  assert.doesNotMatch(central, /\?admin=aprovacoes/);
});

test("abas embutidas isoladas sem piscar login ou visão do cliente", () => {
  const admin = read("www/admin/admin.js");
  assert.match(admin, /registry-stores/);
  assert.match(admin, /registry-couriers/);
  assert.match(admin, /express-admin-embed-ready/);
  assert.match(admin, /embed-loading/);
  const entregas = read("www/index.html");
  assert.match(entregas, /admin-embed-pending:not\(\.admin-embed-ready\) body\{visibility:hidden\}/);
  assert.match(entregas, /only !== 'courier'/);
  assert.match(entregas, /only !== 'store'/);
  const lojaHtml = read("www/loja/index.html");
  assert.match(lojaHtml, /admin-embed-pending:not\(\.admin-embed-ready\) body\{visibility:hidden\}/);
  const loja = read("www/loja/loja.js");
  assert.match(loja, /express-admin-embed-ready/);
});
