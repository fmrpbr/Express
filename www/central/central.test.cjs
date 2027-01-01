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

test("motoboy cai direto na área dele; admin vê só o Painel do Administrador", () => {
  assert.equal(areasFor({ courier: {} }).redirect, "../entregas/");
  assert.deepEqual(areasFor({ admin: true }).cards.map((c) => [c.id, c.href]),
    [["admin", "../admin/"]]);
  assert.equal(areasFor({}).kind, "none");
});

test("erro de login não vaza existência da conta", () => {
  assert.equal(authErrorMessage({ code: "auth/user-not-found" }),
    authErrorMessage({ code: "auth/wrong-password" }));
});

test("página central: login único, sem seletor de perfil, noindex", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /Central do/);
  assert.match(html, /name="robots" content="noindex, nofollow"/);
  assert.doesNotMatch(html, /data-login-role|btn-login-store|btn-login-courier/);
  assert.match(html, /Dimension Solutions LTDA · CNPJ 67\.731\.179\/0001-28/);
  assert.match(html, /og:title" content="Express Parceiros — Sua loja vendendo e entregando em Aracruz 🏪"/);
  assert.match(html, /og:description" content="Loja própria, pedidos, Pix e cartão direto para você e motoboy no mesmo sistema\. Nos testes, participar é grátis: você paga só a corrida, direto ao motoboy\. Cadastre sua loja!"/);
  assert.match(html, /og:image" content="https:\/\/www\.expressentregas\.com\.br\/icons\/parceiros-512\.png"/);
  assert.match(html, /twitter:title" content="Express Parceiros — Sua loja vendendo e entregando em Aracruz 🏪"/);
  assert.match(html, /twitter:image" content="https:\/\/www\.expressentregas\.com\.br\/icons\/parceiros-512\.png"/);
});

test("raiz é a vitrine, /entrar/ é o login e painel Entregas tem entrada própria", async () => {
  const {buildApp} = await import("../../scripts/build-app.mjs");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "central-"));
  try {
    await buildApp("central",dir);
    await buildApp("entregas",dir);
    const raiz = fs.readFileSync(path.join(dir,"index.html"),"utf8");
    assert.ok(raiz.includes('<link rel="canonical" href="https://www.expressentregas.com.br/">'));
    assert.ok(raiz.includes("Express Delivery"));
    assert.ok(!raiz.includes('id="central-login"'));
    assert.ok(fs.readFileSync(path.join(dir,"entrar/index.html"),"utf8")
      .includes('id="central-login"'));
    assert.ok(fs.readFileSync(path.join(dir,"entregas/index.html"),"utf8").includes('id="login-screen"'));
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test("todos os links: grupos completos e minha loja só com slug real", () => {
  const sem = linksFor({});
  assert.deepEqual(sem.map((g) => g.title), ["Áreas", "Páginas públicas", "Suporte"]);
  const hrefs = sem.flatMap((g) => g.links.map((l) => l.href));
  for (const h of ["../central/", "../entregas/", "../loja/", "../",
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
