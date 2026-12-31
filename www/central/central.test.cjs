"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { areasFor, linksFor, authErrorMessage } = require("./central-logica.js");

test("lojista aprovado com loja Delivery vê as duas áreas ativas", () => {
  const r = areasFor({ store: { accessStatus: "approved" },
    storefront: { approvalStatus: "approved" } });
  assert.equal(r.kind, "store");
  assert.deepEqual(r.cards.map((c) => [c.id, c.status, c.href]),
    [["entregas", "Ativo", "../entregas/"], ["delivery", "Ativo", "../loja/"]]);
});

test("lojista só no Entregas vê Delivery como ativar, não como erro", () => {
  const r = areasFor({ store: {}, storefront: null });
  assert.equal(r.cards[1].status, "Ainda não ativado nesta conta");
  assert.equal(r.cards[1].cta, "Ativar minha loja");
});

test("lojista pendente não promete Delivery ativo", () => {
  const r = areasFor({ store: { accessStatus: "pending" }, storefront: null });
  assert.match(r.cards[0].status, /Aguardando aprovação/);
  assert.match(r.cards[1].status, /após a aprovação/);
});

test("login direciona por perfil: lojista Delivery, motoboy Entregas, admin Admin", () => {
  assert.equal(areasFor({ courier: {} }).redirect, "../entregas/");
  assert.equal(areasFor({ admin: true }).redirect, "../admin/");
  assert.equal(areasFor({ manager: true }).redirect, "../admin/");
  assert.deepEqual(areasFor({ admin: true }).cards.map((c) => [c.id, c.href]),
    [["admin", "../admin/"]]);
  assert.equal(areasFor({ store: { accessStatus: "approved" } }).redirect, "../loja/");
  assert.equal(areasFor({ store: {} }).redirect, "../loja/");
  // Pendente/bloqueado fica na Central vendo o estado, sem ricochete.
  assert.equal(areasFor({ store: { accessStatus: "pending" } }).redirect, null);
  assert.equal(areasFor({ store: { accessStatus: "blocked" } }).redirect, null);
  assert.equal(areasFor({}).kind, "none");
});

test("erro de login não vaza existência da conta", () => {
  assert.equal(authErrorMessage({ code: "auth/user-not-found" }),
    authErrorMessage({ code: "auth/wrong-password" }));
});

test("entrada pública: caminhos, login único, sem seletor de perfil, noindex na Central", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /<h1 id="public-title">Entregas locais em Aracruz, sem complicação\.<\/h1>/);
  assert.match(html, /Quero pedir nas lojas/);
  assert.match(html, /Sou lojista/);
  assert.match(html, /Sou motoboy/);
  assert.match(html, /Rastrear entrega/);
  assert.match(html, /name="robots" content="noindex, nofollow"/);
  assert.doesNotMatch(html, /data-login-role|btn-login-store|btn-login-courier/);
  assert.match(html, /Dimension Solutions LTDA · CNPJ 67\.731\.179\/0001-28/);
  assert.match(html, /og:title" content="Express em Aracruz — Lojas, lojistas e motoboys"/);
  assert.match(html, /og:description" content="Entregas locais em Aracruz:/);
  assert.match(html, /og:image" content="https:\/\/www\.expressentregas\.com\.br\/icons\/parceiros-512\.png"/);
  assert.match(html, /twitter:title" content="Express em Aracruz — Lojas, lojistas e motoboys"/);
  assert.match(html, /twitter:image" content="https:\/\/www\.expressentregas\.com\.br\/icons\/parceiros-512\.png"/);
});

test("raiz do site abre a vitrine e painel Entregas fica em /entregas/", () => {
  const build = fs.readFileSync(path.join(__dirname, "..", "..", "scripts", "build-browser-phone.mjs"), "utf8");
  assert.ok(build.includes("out+'/entregas'"));
  assert.match(build, /source:'\/loja\/vitrine\/',destination:'\/',type:302/);
  assert.match(build, /loja\/vitrine\/index\.html/);
  assert.ok(fs.readFileSync(path.join(__dirname,'..','loja','vitrine','index.html'),'utf8').includes('rel="canonical" href="https://www.expressentregas.com.br/"'));
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "parceiros.webmanifest"), "utf8"));
  assert.equal(manifest.start_url, "./central/");
});

test("todos os links: grupos completos e minha loja só com slug real", () => {
  const sem = linksFor({});
  assert.deepEqual(sem.map((g) => g.title), ["Áreas", "Páginas públicas", "Suporte"]);
  const hrefs = sem.flatMap((g) => g.links.map((l) => l.href));
  for (const h of ["../central/?ficar=1", "../entregas/", "../loja/", "../loja/vitrine/",
    "../cadastro/", "../motoboys/", "../delivery/", "../download/", "../lojista/",
    "../rastreio/", "../ajuda/", "../termos/", "../privacidade/"])
    assert.ok(hrefs.includes(h), h);
  assert.ok(!hrefs.some((h) => h.includes("?loja=")));
  const adm = linksFor({ admin: true });
  assert.equal(adm[0].title, "Administração");
  assert.deepEqual(adm[0].links.map((l) => l.href), ["../admin/"]);
  const com = linksFor({ storefront: { slug: "rephone" } });
  assert.ok(com[0].links.some((l) => l.label === "Abrir minha loja" &&
    l.href === "../loja/?loja=rephone"));
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /id="central-all-links"/);
});
