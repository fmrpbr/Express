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

test("login único redireciona por perfil sem escolher tipo", () => {
  assert.equal(areasFor({ courier: {} }).redirect, "../entregas/");
  assert.equal(areasFor({ admin: true }).redirect, "../admin/");
  assert.equal(areasFor({ manager: true }).redirect, "../admin/");
  assert.equal(areasFor({ store: { accessStatus: "approved" } }).redirect, "../loja/");
  assert.equal(areasFor({ store: { accessStatus: "pending" } }).redirect, null);
  assert.equal(areasFor({ store: { accessStatus: "blocked" } }).redirect, null);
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
  assert.match(html, /Express <span>Delivery<\/span>/);
  assert.match(html, /O que você vai pedir hoje\?/);
  assert.doesNotMatch(html, /role-nav|Escolha seu perfil/);
  assert.match(html, /loja\/icons\/delivery-192\.png\?v=logo2/);
  assert.match(html, /name="robots" content="noindex, nofollow"/);
  assert.doesNotMatch(html, /data-login-role|btn-login-store|btn-login-courier/);
  assert.match(html, /Entrar na sua conta/);
  assert.match(html, /⌖ Aracruz/);
  assert.match(html, /id="central-toggle-password"/);
  assert.match(html, /Esqueci minha senha/);
  assert.match(html, /Rastrear uma entrega/);
  assert.match(html, /Dimension Solutions LTDA · CNPJ 67\.731\.179\/0001-28/);
  assert.match(html, /og:title" content="Express Delivery — O que você vai pedir hoje\? 🛍️"/);
  assert.match(html, /og:image" content="https:\/\/www\.expressentregas\.com\.br\/loja\/icons\/delivery-512\.png\?v=logo2"/);
  assert.match(html, /twitter:image" content="https:\/\/www\.expressentregas\.com\.br\/loja\/icons\/delivery-512\.png\?v=logo2"/);
  const js = fs.readFileSync(path.join(__dirname, "central.js"), "utf8");
  assert.match(js, /customerAccount/);
  assert.match(js, /confirmSmsLogin/);
  assert.match(html, /id="central-register-form"/);
  assert.match(html, /Aceitar e criar conta/);
  assert.doesNotMatch(html, /href="\.\.\/\?aba=perfil"/);
  assert.match(js, /operation: "register"/);
  // Cadastro em etapas com endereço (Fabio, 2027-01-01)
  for (const id of ["central-register-cep", "central-register-street",
      "central-register-number", "central-register-neighborhood",
      "central-register-complement", "central-register-reference",
      "central-register-gps", "central-register-next",
      "central-register-prev", "central-register-summary",
      "central-register-progress-bar"])
    assert.match(html, new RegExp(`id="${id}"`), id);
  assert.equal((html.match(/data-reg-step=/g) || []).length, 3);
  assert.match(html, /Etapa 1 de 3 · Dados da conta/);
  assert.match(js, /validateRegisterStep/);
  assert.match(js, /showRegisterStep/);
  assert.match(js, /viacep\.com\.br/);
  assert.match(js, /address, stores: \[\]/);
  assert.match(html, /id="central-card-title"/);
  assert.match(js, /"Criar sua conta"/);
  assert.match(html, /Cadastro de cliente com e-mail e senha, válido para todas as lojas/);
  assert.match(js, /\.\.\/\?aba=pedidos/);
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
