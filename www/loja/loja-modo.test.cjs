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

test("pendente/bloqueada/inexistente são estados próprios, não demonstração", () => {
  const pending = Modo.storefrontErrorState({
    code: "functions/failed-precondition",
    message: "Esta loja foi criada e está aguardando aprovação da Express. Ainda não recebe pedidos.",
    details: { storeStatus: "pending" },
  });
  assert.equal(pending.kind, "pending");
  assert.match(pending.title, /aguardando aprovação/);
  assert.match(pending.message, /foi criada e está aguardando aprovação/);
  // Backend antigo sem details: a mensagem também distingue.
  assert.equal(Modo.storefrontErrorState({
    code: "functions/failed-precondition",
    message: "Esta loja foi criada e está aguardando aprovação da Express. Ainda não recebe pedidos.",
  }).kind, "pending");
  const blocked = Modo.storefrontErrorState({
    code: "functions/failed-precondition",
    message: "Esta loja está bloqueada na Express e não recebe pedidos no momento.",
    details: { storeStatus: "blocked" },
  });
  assert.equal(blocked.kind, "blocked");
  const missing = Modo.storefrontErrorState({ code: "functions/not-found" });
  assert.equal(missing.kind, "not-found");
  assert.match(missing.title, /não encontrado/);
  assert.equal(Modo.storefrontErrorState({ code: "functions/invalid-argument" }).kind,
    "not-found");
  // fallbackNotice não manda pendente/inexistente para a demonstração.
  assert.doesNotMatch(Modo.fallbackNotice({
    code: "functions/failed-precondition", details: { storeStatus: "pending" },
  }), /demonstração/);
  assert.doesNotMatch(Modo.fallbackNotice({ code: "functions/not-found" }),
    /demonstração/);
});

test("erro de rede/serviço volta para demonstração identificada, nunca loja fingida", () => {
  for (const code of ["functions/unimplemented",
    "functions/unavailable", "functions/internal", undefined]) {
    const error = code ? { code } : new Error("rede");
    assert.equal(Modo.storefrontErrorState(error).kind, "unavailable");
    assert.match(Modo.fallbackNotice(error), /demonstração/);
  }
});

test("lojista pendente: o que falta configurar antes de vender", () => {
  assert.deepEqual(Modo.missingSetup({}), [
    "catálogo com produtos", "forma de pagamento", "horários de funcionamento"]);
  assert.deepEqual(Modo.missingSetup({
    productCount: 3, pixConfigured: true, hours: { 1: { open: "10:00", close: "22:00" } },
  }), []);
  assert.deepEqual(Modo.missingSetup({ productCount: 1, pixConfigured: false, hours: null }),
    ["forma de pagamento", "horários de funcionamento"]);
  assert.equal(Modo.approvalStatusLabel("pending"), "Aguardando aprovação");
  assert.equal(Modo.approvalStatusLabel("blocked"), "Bloqueada");
  assert.equal(Modo.approvalStatusLabel("approved"), "Aprovada");
});

test("rótulo de funcionamento reflete pausa/horário/Pix do servidor", () => {
  const base = { openNow: true, paused: false, pixConfigured: true, areas: [{ zone: "Sede" }] };
  assert.equal(Modo.acceptingLabel(base), "Aberta agora");
  assert.equal(Modo.acceptingLabel({ ...base, paused: true }), "Loja pausada");
  assert.equal(Modo.acceptingLabel({ ...base, openNow: false }), "Loja fechada");
  assert.equal(Modo.acceptingLabel({ ...base, pixConfigured: false }), "Pagamento não configurado");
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

test("horários agrupados: dias iguais viram uma linha limpa", () => {
  const segSab = { open: "10:30", close: "22:00" };
  assert.deepEqual(Modo.hoursGroupedRows({
    1: segSab, 2: segSab, 3: segSab, 4: segSab, 5: segSab, 6: segSab,
  }), [
    { label: "Segunda a sábado", value: "10:30–22:00" },
    { label: "Domingo", value: "Fechada" },
  ]);
  assert.deepEqual(Modo.hoursGroupedRows(null), []);
  assert.deepEqual(Modo.hoursGroupedRows({
    1: { open: "09:00", close: "18:00" },
    2: { open: "09:00", close: "20:00" },
  })[0], { label: "Segunda", value: "09:00–18:00" });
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

test("dashboard: dinheiro pt-BR vira centavos e volta para o campo", () => {
  assert.equal(Modo.parseMoneyToCents("22,90"), 2290);
  assert.equal(Modo.parseMoneyToCents("22.90"), 2290);
  assert.equal(Modo.parseMoneyToCents("1.234,56"), 123456);
  assert.equal(Modo.parseMoneyToCents("R$ 10"), 1000);
  assert.equal(Modo.parseMoneyToCents("abc"), null);
  assert.equal(Modo.parseMoneyToCents(""), null);
  assert.equal(Modo.centsToInput(2290), "22,90");
  assert.equal(Modo.centsToInput(0), "");
});

test("dashboard: link da loja usa ?loja=<slug> e slug sai do nome", () => {
  assert.equal(Modo.storeLink("sabor-da-lu", "https://www.expressentregas.com.br"),
    "https://www.expressentregas.com.br/loja/?loja=sabor-da-lu");
  assert.equal(Modo.storeLink("inválido!", "https://x"), "");
  assert.equal(Modo.slugifyName("Sabor da Lú Marmitas"), "sabor-da-lu-marmitas");
});

test("dashboard: horários formulário <-> servidor, fechado some do objeto", () => {
  const rows = Modo.hoursToRows({ 1: { open: "10:30", close: "22:00" } });
  assert.equal(rows[0].label, "Segunda");
  assert.equal(rows[0].closed, false);
  assert.equal(rows[6].label, "Domingo");
  assert.equal(rows[6].closed, true);
  const ok = Modo.rowsToHours(rows);
  assert.deepEqual(ok.hours, { 1: { open: "10:30", close: "22:00" } });
  assert.match(Modo.rowsToHours(rows.map((r) => ({ ...r, closed: true }))).error, /pelo menos um dia/);
  const bad = rows.map((r) => ({ ...r }));
  bad[0] = { ...bad[0], closed: false, open: "22:00", close: "22:00" };
  assert.match(Modo.rowsToHours(bad).error, /Segunda/);
});

test("dashboard: status do pedido define rótulo e ações do lojista", () => {
  assert.deepEqual(Modo.orderStatusMeta({ status: "awaiting_confirmation" }).actions,
    ["confirmPix", "rejectOrder"]);
  assert.equal(Modo.orderStatusMeta({ status: "preparing" }).label, "Em preparo");
  assert.deepEqual(Modo.orderStatusMeta({ status: "ready" }).actions, ["callCourier"]);
  assert.equal(Modo.orderStatusMeta({ status: "dispatched", delivery: { done: true } }).label, "Entregue");
  assert.equal(Modo.orderMatchesFilter({ status: "awaiting_payment" }, "aguardando"), true);
  assert.equal(Modo.orderMatchesFilter({ status: "dispatched", delivery: { done: true } }, "encerrados"), true);
  assert.equal(Modo.orderMatchesFilter({ status: "preparing" }, "aguardando"), false);
});

test("dashboard: CSV com ;, cabeçalho e preço pt-BR; linha ruim vira erro", () => {
  const { rows, errors } = Modo.parseCsvCatalog(
    "nome;categoria;preço;descrição\nMarmita executiva;Marmitas;22,90;Serve 1 pessoa\nSem preço;Marmitas;\nSuco;Bebidas;10,00");
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { name: "Marmita executiva", category: "Marmitas",
    priceCents: 2290, description: "Serve 1 pessoa" });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Linha 3/);
  const comma = Modo.parseCsvCatalog('"Combo, casal",Combos,"49,90"');
  assert.equal(comma.rows[0].name, "Combo, casal");
  assert.equal(comma.rows[0].priceCents, 4990);
});

test("dashboard: cupom percentual/fixo, datas e validações", () => {
  const pct = Modo.buildCouponInput({ code: " bemvindo10 ", type: "percent", value: "10",
    minOrder: "30,00", startsAt: "", endsAt: "", maxUses: "", active: true });
  assert.deepEqual(pct.input, { code: "BEMVINDO10", type: "percent", value: 10, scope: "products",
    minOrderCents: 3000, startsAt: null, endsAt: null, maxUses: null, active: true });
  const fixed = Modo.buildCouponInput({ code: "ENTREGA5", type: "fixed", value: "5,00",
    minOrder: "", maxUses: "50" });
  assert.equal(fixed.input.value, 500);
  assert.equal(fixed.input.maxUses, 50);
  assert.match(Modo.buildCouponInput({ code: "x", type: "percent", value: "10" }).error, /Código/);
  assert.match(Modo.buildCouponInput({ code: "ABC", type: "percent", value: "95" }).error, /90%/);
  assert.equal(Modo.couponLabel({ type: "percent", value: 10 }, (v) => `R$ ${v}`), "10% de desconto nos produtos");
  assert.equal(Modo.pauseUntilFrom(30, 1000), 1000 + 30 * 60000);
});

test("upload de imagem mostra a mensagem real do servidor, não genérico", () => {
  const msg = Modo.imageUploadErrorMessage;
  assert.equal(msg({ code: "functions/permission-denied",
    message: "Acesso pendente, reprovado ou bloqueado. Aguarde a aprovação." }),
    "Acesso pendente, reprovado ou bloqueado. Aguarde a aprovação.");
  assert.match(msg({ code: "functions/failed-precondition",
    message: "O armazenamento de imagens ainda não foi habilitado para a Express. Avise o suporte para habilitar e tente de novo." }),
    /armazenamento de imagens ainda não foi habilitado/);
  assert.match(msg({ code: "functions/invalid-argument",
    message: "Envie uma imagem JPG, PNG ou WebP de até 512 KB após a compressão." }),
    /JPG, PNG ou WebP/);
  assert.match(msg({ code: "functions/unavailable",
    message: "Não foi possível salvar a imagem agora. Tente novamente em instantes." }),
    /Tente novamente/);
  // Rede/SDK sem mensagem do servidor: aviso de conexão, sem inglês cru.
  assert.match(msg({ code: "functions/unavailable", message: "unavailable" }), /Confira a conexão/);
  assert.match(msg(new Error("Failed to fetch")), /Confira a conexão/);
  assert.match(msg({ message: "imagem-grande" }), /muito grande/);
  assert.match(msg({ code: "functions/permission-denied", message: "permission-denied" }),
    /aguardando aprovação/);
});

test("aprovações: erro de revisão nunca vira toast 404 com loja na fila", () => {
  const notFound = { code: "functions/not-found",
    message: "Loja própria não encontrada. [404]" };
  const still = Modo.adminReviewErrorMessage(notFound, true);
  assert.match(still, /continua na fila/);
  assert.doesNotMatch(still, /404|não encontrada/);
  assert.match(Modo.adminReviewErrorMessage(notFound, false),
    /não está mais na fila/);
  assert.match(Modo.adminReviewErrorMessage(
    { code: "functions/permission-denied" }, true), /administrador/);
  // Toast genérico também limpa código técnico cru.
  assert.equal(Modo.cleanErrorMessage(notFound), "Loja própria não encontrada.");
  assert.doesNotMatch(Modo.cleanErrorMessage(new Error("unavailable")),
    /unavailable/);
});

test("estrutura mobile: card de aprovação contido e sacola oculta fora do cliente", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "loja.css"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  // [hidden] vence o display:flex da barra da sacola (causa da sacola
  // sobre a visão do lojista mesmo com 0 itens).
  assert.match(css, /\[hidden\]\{display:none!important\}/);
  // Card empilhado, sem linha flex que empurre botões para fora da tela.
  assert.match(css, /\.approval-card\{display:flex;flex-direction:column;[^}]*min-width:0;max-width:100%/);
  assert.match(css, /\.approval-actions\{display:flex;flex-wrap:wrap/);
  assert.match(css, /\.approval-actions button\{flex:1 1 140px;min-height:48px\}/);
  assert.match(css, /\.approval-info small\{[^}]*overflow-wrap:anywhere\}/);
  assert.match(js, /class="approval-card"/);
  assert.match(js, /class="approval-actions"/);
  assert.doesNotMatch(js, /merchant-item"><span class="grow">\s*<strong>\$\{esc\(s\.name/);
  // Sacola só na visão do cliente; lojista e tela de estado escondem.
  assert.match(js, /\$\("#cart-bar"\)\.hidden = merchant \|\| cartTotals\(\)\.count === 0/);
  assert.match(js, /bar\.hidden = count === 0 \|\| !\$\("#view-cliente"\)\.offsetParent/);
});

test("abrir dashboard/aprovações com pendente não dispara toast de erro", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const body = (name, next) => js.slice(js.indexOf(`async function ${name}`),
    js.indexOf(next));
  // Carregamentos são silenciosos: erro vira aviso na tela, não toast.
  for (const [name, next] of [
    ["loadAdminStores", "let screenLease"],
    ["refreshRealData", "const DEMO_ORDER_NEXT"],
    ["loadRealDashboard", "function initDashboard"],
  ]) {
    const fn = body(name, next);
    assert.ok(fn.length > 100, name);
    assert.doesNotMatch(fn, /\btoast\(/, `${name} não pode toastar ao carregar`);
    assert.doesNotMatch(fn, /dashError\(/, `${name} não pode dashError ao carregar`);
  }
  // Revisão usa a mensagem coerente com a fila atualizada.
  assert.match(js, /adminReviewErrorMessage\(error, stillListed\)/);
});

test("loja real aprovada incompleta: checklist com abas, sem virar protótipo", () => {
  const missing = Modo.setupMissing({
    productCount: 0, pixConfigured: false, hours: null, areas: [{ zone: "Sede" }],
  });
  assert.deepEqual(missing.map((i) => i.id), ["produtos", "pix", "horarios"]);
  assert.deepEqual(missing.map((i) => i.section), ["catalogo", "pix", "horarios"]);
  assert.deepEqual(Modo.setupMissing({
    productCount: 2, pixConfigured: true,
    hours: { 1: { open: "09:00", close: "18:00" } }, areas: [{ zone: "Sede" }],
  }), []);
});

test("cliente de loja real incompleta vê aviso claro, sem exemplo", () => {
  const notice = Modo.customerSetupNotice({
    name: "RePhone", acceptingOrders: false, products: [],
    pixConfigured: false, hours: null, areas: [{ zone: "Sede" }],
  });
  assert.match(notice, /RePhone ainda está terminando a configuração/);
  assert.match(notice, /ainda não recebe pedidos/);
  assert.doesNotMatch(notice, /exemplo|protótipo|demonstração/i);
  assert.equal(Modo.customerSetupNotice({
    name: "Loja pronta", acceptingOrders: true, products: [{}],
    pixConfigured: true, hours: { 1: { open: "09:00", close: "18:00" } },
    areas: [{ zone: "Sede" }],
  }), "");
});

test("login igual ao Express: porta de entrada sem seletor de perfil", () => {
  assert.equal(Modo.loginGate({ slug: "rephone", user: null }), "public");
  assert.equal(Modo.loginGate({ user: { uid: "u1" } }), "dashboard");
  assert.equal(Modo.loginGate({ user: null }), "login");
  assert.equal(Modo.loginGate({ user: null, demoChosen: true }), "demo");
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  // Mesma identidade do painel e nenhum seletor lojista/motoboy/admin.
  assert.match(html, /href="\.\.\/login\.css"/);
  assert.match(html, /id="login-screen" class="login-screen shop-login"/);
  assert.match(html, /Lojista e administrador entram pela mesma tela/);
  assert.doesNotMatch(html, /data-login-role|btn-login-store|btn-login-courier/);
  assert.match(html, /id="shop-toggle-password"[^>]*aria-label="Mostrar senha"/);
  assert.match(html, /Esqueceu sua senha\?/);
  assert.match(html, /Ver a demonstração/);
  assert.match(js, /sendPasswordResetEmail/);
  assert.match(js, /browserLocalPersistence/);
  assert.match(js, /showShopLogin\(\)/);
});

test("erros de login em português simples, sem vazar existência da conta", () => {
  assert.match(Modo.authErrorMessage({ code: "auth/invalid-credential" }),
    /E-mail ou senha incorretos/);
  assert.equal(Modo.authErrorMessage({ code: "auth/user-not-found" }),
    Modo.authErrorMessage({ code: "auth/wrong-password" }));
  assert.match(Modo.authErrorMessage({ code: "auth/too-many-requests" }),
    /Muitas tentativas/);
  assert.match(Modo.authErrorMessage({ code: "auth/network-request-failed" }),
    /Sem conexão/);
  assert.match(Modo.passwordRecoveryMessage(), /Se essa conta estiver cadastrada/);
});

test("logo/capa: quadro fixo contido e recorte central no upload", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "loja.css"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  // Logo quadrada fixa, contida: imagem vertical não estica nem sobrepõe.
  assert.match(css, /\.store-logo\{[^}]*width:84px;height:84px;aspect-ratio:1\/1;overflow:hidden;position:relative/);
  assert.match(css, /\.store-logo img\{position:absolute;inset:0;[^}]*object-fit:cover;object-position:center/);
  // Capa tratada como fundo ambiente: imagem suavizada atrás de véu,
  // sem letras gigantes cortadas competindo com a logo.
  assert.match(css, /\.hero-cover\{height:148px;[^}]*overflow:hidden/);
  assert.match(css, /\.hero-cover::before\{[^}]*background-image:var\(--hero-cover-image,none\);background-size:cover;[^}]*filter:blur\(3px\)/);
  assert.match(css, /\.hero-card\{display:grid;grid-template-columns:84px minmax\(0,1fr\)/);
  assert.ok(js.includes('metric(free ? "Entrega" : "Entrega desde", free ? "Grátis" : money(fee / 100)'));
  assert.ok(js.includes('metric("Mínimo", money(store.minOrderCents / 100))'));
  assert.ok(js.includes('metric("Preparo", store.prepMinutes'));
  assert.ok(js.includes('<dt>Formas aceitas</dt><dd>${esc(paySummary)}'));
  assert.doesNotMatch(js, /entrega, conforme a área/);
  assert.match(css, /\.info-rows>div\{display:flex;justify-content:space-between/);
  // Botão do chat compacto em pílula, com área segura do aparelho.
  assert.match(css, /\.chat-fab\{position:fixed;[^}]*env\(safe-area-inset-bottom\)[^}]*border-radius:999px/);
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /<details class="store-info" id="store-info" hidden>\s*<summary>Horários, entrega e pagamento<\/summary>/);
  assert.doesNotMatch(html, /id="hero-note"/);
  assert.doesNotMatch(js, /hero-note|Horários: \$\{hours\}/);
  // Prévia fiel: logo quadrada, capa panorâmica.
  assert.match(css, /\.img-preview img\{width:76px;height:76px;aspect-ratio:1\/1/);
  assert.match(css, /\.img-preview img\.cover\{width:150px;height:60px;aspect-ratio:5\/2\}/);
  // Upload recorta no centro: logo/produto 800×800, capa 1600×640.
  assert.match(js, /kind === "cover" \? \{ w: 1600, h: 640 \} : \{ w: 800, h: 800 \}/);
  assert.match(js, /drawImage\(bitmap, sx, sy, sw, sh, 0, 0, canvas\.width, canvas\.height\)/);
  assert.match(js, /recortada no centro em formato quadrado/);
  assert.match(js, /recortada no centro em formato panorâmico/);
});

test("quatro funções: origem, agendamento no payload e filtro de agendados", () => {
  assert.equal(Modo.originFromUrl("?loja=rephone&origem=Instagram"), "instagram");
  assert.equal(Modo.originFromUrl("?loja=rephone"), "direto");
  assert.equal(Modo.originFromUrl("?origem=com espaço!"), "direto");
  assert.match(Modo.originLink("rephone", "whatsapp", "https://www.expressentregas.com.br"),
    /loja=rephone&origem=whatsapp/);
  const input = Modo.buildCreateOrderInput({
    slug: "rephone", requestId: "r1",
    cart: [{ productId: "p1", qty: 1 }],
    form: { nome: "Maria", telefone: "27999990001", rua: "Rua A", numero: "1",
      bairroNome: "Centro", zona: "Sede e Bairros (Padrão)",
      scheduledFor: 123456789, origin: "balcao" },
  });
  assert.equal(input.scheduledFor, 123456789);
  assert.equal(input.origin, "balcao");
  assert.equal(Modo.orderMatchesFilter(
    { status: "confirmed", scheduledFor: 999 }, "agendados"), true);
  assert.equal(Modo.orderMatchesFilter(
    { status: "cancelled", scheduledFor: 999 }, "agendados"), false);
  assert.equal(Modo.orderStatusMeta({ status: "cancelled" }).label, "Cancelado");
  assert.equal(Modo.isTerminal({ status: "cancelled" }), true);
  const fs = require("node:fs");
  const path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(js, /setInterval\(beep, 4000\)/);
  assert.match(js, /Imprimir comanda/);
  assert.match(js, /80mm auto/);
  assert.match(html, /data-panel="divulgacao"/);
  assert.doesNotMatch(html, /name="quando" value="agendar"/); // UI removida 2026-12-25; payload/dashboard seguem
});

test("pedir pelo Muse: instrução com código/link e rótulo de origem", () => {
  const instruction = Modo.museInstruction(
    "rephone", "RePhone", "https://www.expressentregas.com.br");
  assert.match(instruction, /Código da loja: rephone/);
  assert.match(instruction, /loja=rephone&origem=muse/);
  assert.match(instruction, /confirmando itens, entrega ou retirada, forma de pagamento e total antes de criar/);
  assert.equal(Modo.museInstruction("slug inválido!", "Loja"), "");
  assert.equal(Modo.originLabel("muse"), "Muse (conversa)");
  assert.equal(Modo.originLabel("loja-chat"), "Chat da loja");
  assert.equal(Modo.originLabel("instagram"), "Instagram");
  const fs = require("node:fs");
  const path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(js, /Pedir pelo Muse/);
  assert.match(js, /promo-copy-muse/);
  assert.match(js, /\["muse", "Muse \(conversa\)"\]/);
  assert.match(html, /id="muse-box"/);
  assert.match(html, /id="muse-open">Pedir pelo Muse/);
});

test("botão Pedir pelo Muse detecta aparelho e loja oficial", () => {
  const android = Modo.museAppTarget(
    "Mozilla/5.0 (Linux; Android 14; SM-A155M) AppleWebKit/537.36 Chrome/120 Mobile");
  assert.equal(android.platform, "android");
  assert.match(android.storeUrl, /play\.google\.com\/store\/apps\/details\?id=com\.facebook\.aura/);
  const iphone = Modo.museAppTarget(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15");
  assert.equal(iphone.platform, "ios");
  assert.match(iphone.storeUrl, /apps\.apple\.com\/br\/app\/muse-from-meta\/id6760173601/);
  // iPad recente se anuncia como Mac, mas tem toque.
  assert.equal(Modo.museAppTarget(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", 5).platform, "ios");
  assert.equal(Modo.museAppTarget(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", 0).platform, "other");
  assert.equal(Modo.museAppTarget(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64)").storeUrl,
    "https://ai.meta.com/muse/download/");
  const fs = require("node:fs");
  const path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  // Um toque copia e abre a loja do aparelho; nenhum esquema inventado.
  assert.match(js, /museAppTarget\(navigator\.userAgent/);
  assert.match(js, /Instrução copiada ✓ Abrindo a/);
  assert.ok(!/hatch:\/\/|muse:\/\//.test(js));
});

test("chat visível na loja real aprovada, mesmo incompleta", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const ui = fs.readFileSync(path.join(__dirname, "chat-loja-ui.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  // applyRealStore entrega a loja ao chat (era a causa do botão sumido).
  const apply = js.slice(js.indexOf("function applyRealStore"));
  assert.match(apply, /ExpressLojaChat\.setStore\(store\)/);
  // Rede de segurança na interface e rótulo visível do botão.
  assert.match(ui, /setInterval/);
  assert.match(ui, /Pedir no chat/);
  assert.match(ui, /fab\.hidden = !S\.store \|\| sheetOpen/);
  // Cache velho não segura a versão sem o botão.
  assert.match(html, /chat-loja-ui\.js\?v=/);
  assert.match(html, /loja\.js\?v=/);
});

test("rastreio visível: link oficial, rótulos da corrida e botão do lojista", () => {
  const url = "https://www.expressentregas.com.br/rastreio/#track=" + "a".repeat(64);
  assert.equal(Modo.trackingUrlOf({ delivery: { trackingUrl: url } }), url);
  assert.equal(Modo.trackingUrlOf({ trackingUrl: url }), url);
  // URL fora do formato oficial nunca vira link clicável.
  assert.equal(Modo.trackingUrlOf({ delivery: { trackingUrl: "https://exemplo.com/#track=" + "a".repeat(64) } }), "");
  assert.equal(Modo.trackingUrlOf({ delivery: { trackingUrl: "javascript:alert(1)" } }), "");
  assert.equal(Modo.trackingUrlOf({ delivery: { trackingUrl: url + "extra" } }), "");
  assert.equal(Modo.trackingUrlOf(null), "");
  assert.equal(Modo.trackingUrlOf({ delivery: null }), "");

  assert.equal(Modo.deliveryStatusLabel(null), "");
  assert.match(Modo.deliveryStatusLabel({ status: "open" }), /aguardando um motoboy aceitar/);
  assert.match(Modo.deliveryStatusLabel({ status: "run", picked: false }), /aceitou, a caminho da loja/);
  assert.match(Modo.deliveryStatusLabel({ status: "run", picked: true }), /coletou, a caminho do cliente/);
  assert.equal(Modo.deliveryStatusLabel({ status: "done", done: true }), "entregue");
  assert.match(Modo.deliveryStatusLabel({ status: "cancelled" }), /cancelada/);

  assert.equal(Modo.canSendTracking({ delivery: { status: "open" } }), true);
  assert.equal(Modo.canSendTracking({ delivery: { status: "run", picked: true } }), true);
  assert.equal(Modo.canSendTracking({ delivery: { status: "done", done: true } }), false);
  assert.equal(Modo.canSendTracking({ delivery: { status: "cancelled" } }), false);
  assert.equal(Modo.canSendTracking({ delivery: null }), false);
  assert.equal(Modo.canSendTracking(null), false);

  const fs = require("node:fs");
  const path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const ui = fs.readFileSync(path.join(__dirname, "chat-loja-ui.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  // Dashboard: código da corrida + botão + copiar/WhatsApp, sem envio automático.
  assert.match(js, /Corrida Express:/);
  assert.match(js, /Enviar rastreio ao cliente/);
  assert.match(js, /callShop\("trackingMessage"/);
  assert.match(js, /Copiar link/);
  assert.match(js, /Abrir WhatsApp com mensagem pronta/);
  assert.match(js, /Nada é enviado automaticamente/);
  // Cliente pelo link: caixa de rastreio clicável na tela de acompanhamento.
  assert.match(html, /id="journey"/);
  assert.match(fs.readFileSync(path.join(__dirname,"acompanhamento.js"),"utf8"), /Acompanhar entrega no rastreio/);
  assert.match(js, /DeliveryJourney\.render/);
  assert.match(fs.readFileSync(path.join(__dirname,"acompanhamento.js"),"utf8"), /LojaModo\.trackingUrlOf\(o\)/);
  // Chat da loja: link clicável na conversa.
  assert.match(ui, /showTracking\(order\)/);
  assert.match(ui, /Acompanhar entrega no rastreio/);
  // Cache velho não segura a página sem rastreio.
  assert.match(html, /loja\.js\?v=marketing-admin-ops-push-alertas-journey-help-pedidos-grade-quadro-1-priv32-filas33-comercial-monitor-compact331/);
});

test("dashboard mostra consulta e último aviso visto pelo cliente", () => {
  const fmt = () => "23/12 20:40";
  assert.equal(Modo.customerNoticeLabel({}, fmt), "");
  assert.match(Modo.customerNoticeLabel(
    { customerNotice: { lastCheckedAt: null } }, fmt),
    /ainda não consultou/);
  assert.equal(Modo.customerNoticeLabel({ customerNotice: {
    lastCheckedAt: 1, lastChannel: "loja-chat",
    lastSeenLabel: "Motoboy coletou" } }, fmt),
    "cliente consultou os avisos às 23/12 20:40 pelo chat da loja" +
    " · último aviso visto: Motoboy coletou");
  assert.match(Modo.customerNoticeLabel({ customerNotice: {
    lastCheckedAt: 1, lastChannel: "muse", lastSeenLabel: null } }, fmt),
    /pelo Muse$/);
  const fs = require("node:fs");
  const path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  assert.match(js, /Avisos ao cliente:/);
  assert.match(js, /customerNoticeLabel\(order, fmtDateTime\)/);
});

test("dashboard logado tem atalho Entregas Express — Pedir motoboy (nova aba)", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "loja.css"), "utf8");
  // Contêiner dentro da visão do lojista, antes da navegação das abas;
  // nada dele na página pública do cliente (antes de #view-lojista).
  const lojista = html.indexOf('id="view-lojista"');
  const box = html.indexOf('id="dash-express"');
  assert.ok(lojista > -1 && box > lojista && box < html.indexOf('id="dash-nav"'));
  assert.doesNotMatch(html.slice(0, lojista), /dash-express|Pedir motoboy/);
  // Só lojista/administrador logado: demonstração/carregando/negado = vazio.
  assert.match(js, /function renderDashExpressLink\(\) \{[\s\S]*?if \(dash\.mode !== "real"\) \{ box\.innerHTML = ""; return; \}/);
  assert.match(js, /renderDashExpressLink\(\); renderDashNav\(\)/);
  // Link oficial, nova aba sem perder o dashboard, rótulo e explicação.
  assert.match(js, /href="https:\/\/www\.expressentregas\.com\.br\/entregas\/" target="_blank" rel="noopener"/);
  assert.match(js, /aria-label="Entregas Express — Pedir motoboy \(nova aba\)"/);
  assert.match(js, /dados das entregas, o botão vermelho Pedir motoboy, as cotações e o histórico — mesma conta deste dashboard/);
  // O link antigo de Configurações segue a mesma regra (só logado).
  assert.doesNotMatch(js, /Abrir o painel Express/);
  assert.match(css, /\.dash-head-btn\{/);
  // Cache velho não segura a página sem o atalho.
  assert.match(html, /loja\.css\?v=experience-3\.0-alpha3/);
  assert.match(html, /loja\.js\?v=marketing-admin-ops-push-alertas-journey-help-pedidos-grade-quadro-1-priv32-filas33-comercial-monitor-compact331/);
});


/* Regressão 2026-12-23: Fabio entrou com o login da loja e a visão do
 * cliente continuou mostrando a loja de exemplo. A prévia do cliente
 * logado nasce só dos dados reais da conta. */
const myStoreReal = {
  storefront: {
    name: "RePhone Assistência", slug: "rephone",
    description: "Tela, bateria e conectores em Aracruz.",
    logoUrl: "https://example.com/logo.png",
    coverUrl: "https://example.com/capa.png",
    approvalStatus: "approved", paused: false,
    hours: { 0: { open: "00:00", close: "23:59" }, 1: { open: "00:00", close: "23:59" },
      2: { open: "00:00", close: "23:59" }, 3: { open: "00:00", close: "23:59" },
      4: { open: "00:00", close: "23:59" }, 5: { open: "00:00", close: "23:59" },
      6: { open: "00:00", close: "23:59" } },
    prepMinutes: 40, minOrderCents: 2000,
    areas: ["Sede e Bairros (Padrão)"],
  },
  pix: { configured: true, keyMasked: "***1234" },
  mercadoPago: { connected: true, enabled: true, cardReady: true },
  paymentMethods: [{ method: "pix", label: "Pix automático", enabled: true }],
  categories: [
    { id: "cat1", name: "Serviços", active: true },
    { id: "cat2", name: "Oculta", active: false },
  ],
  products: [
    { id: "p1", categoryId: "cat1", name: "Troca de tela", description: "Com garantia",
      priceCents: 25000, available: true, photoUrl: "https://example.com/tela.png" },
    { id: "p2", categoryId: "cat1", name: "Pausado", priceCents: 1000, available: false },
    { id: "p3", categoryId: "cat2", name: "De categoria oculta", priceCents: 1000, available: true },
  ],
  zones: [
    { zone: "Sede e Bairros (Padrão)", deliveryFeeCents: 700 },
    { zone: "Coqueiral", deliveryFeeCents: 2500 },
  ],
};

test("login real: prévia do cliente é a loja real, nunca a de exemplo", () => {
  const store = Modo.ownerPreviewStore(myStoreReal, Date.UTC(2026, 11, 23, 15, 0));
  assert.equal(store.name, "RePhone Assistência");
  assert.equal(store.description, "Tela, bateria e conectores em Aracruz.");
  assert.equal(store.logoUrl, "https://example.com/logo.png");
  assert.equal(store.coverUrl, "https://example.com/capa.png");
  assert.deepEqual(store.products.map((p) => p.id), ["p1"]);
  assert.deepEqual(store.areas, [{ zone: "Sede e Bairros (Padrão)", deliveryFeeCents: 700 }]);
  assert.equal(store.acceptingOrders, true);
  assert.equal(Modo.acceptingLabel(store), "Aberta agora");
  const catalog = Modo.mapCatalog(store);
  assert.equal(catalog[0].name, "Troca de tela");
  assert.equal(catalog[0].price, 250);
  assert.doesNotMatch(JSON.stringify(store), /Sabor da Lú|Marmita executiva/);
});

test("loja real incompleta/pendente: prévia real com aviso, sem exemplo", () => {
  const pending = Modo.ownerPreviewStore({
    ...myStoreReal,
    storefront: { ...myStoreReal.storefront, approvalStatus: "pending" },
    pix: { configured: false }, products: [],
  }, Date.UTC(2026, 11, 23, 15, 0));
  assert.equal(pending.name, "RePhone Assistência");
  assert.equal(pending.acceptingOrders, false);
  assert.equal(Modo.acceptingLabel(pending), "Aguardando aprovação");
  assert.match(Modo.customerSetupNotice(pending), /terminando a configuração/);
  assert.doesNotMatch(JSON.stringify(pending), /Sabor da Lú/);
});

test("conta sem loja: prévia vazia/checklist, nunca exemplo", () => {
  assert.equal(Modo.ownerPreviewStore({ storefront: null, products: [] }), null);
  assert.equal(Modo.ownerPreviewStore({ store: { name: "" } }), null);
  assert.equal(Modo.customerPreviewKind(
    { dashMode: "real", hasStorefront: false }), "empty");
  assert.equal(Modo.customerPreviewKind(
    { dashMode: "real", hasStorefront: true, adminOnly: true }), "empty");
});

test("demonstração só sem login e com escolha explícita", () => {
  assert.equal(Modo.customerPreviewKind({ dashMode: "demo" }), "login");
  assert.equal(Modo.customerPreviewKind(
    { dashMode: "demo", demoChosen: true }), "demo");
  // Logado/carregando/negado nunca cai na demonstração, mesmo se ela
  // tinha sido escolhida antes do login.
  for (const dashMode of ["loading", "denied", "error"]) {
    assert.notEqual(Modo.customerPreviewKind(
      { dashMode, demoChosen: true }), "demo");
  }
  assert.equal(Modo.customerPreviewKind(
    { dashMode: "real", demoChosen: true, hasStorefront: true }), "real");
  assert.equal(Modo.customerPreviewKind(
    { slug: "rephone", dashMode: "demo", demoChosen: true }), "public");
  // Porta de entrada: sessão persistente vai ao painel; sair volta ao login.
  assert.equal(Modo.loginGate({ user: { uid: "u1" }, demoChosen: true }), "dashboard");
  assert.equal(Modo.loginGate({ user: null, demoChosen: false }), "login");
});

test("página não pisca exemplo: HTML neutro e sincronização ligada", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  assert.doesNotMatch(html, /Sabor da Lú|sabor-da-lu/);
  assert.match(html, /id="demo-banner" role="note" hidden/);
  assert.match(html, /id="store-name">Carregando…</);
  // Login carrega myStore e sincroniza o cliente; sair volta ao login.
  assert.match(js, /function syncCustomerPreview\(\)/);
  assert.match(js, /Modo\.ownerPreviewStore\(dash\)/);
  assert.match(js, /dash\.mode = "real";\n    applyMyStore\(data\);/);
  assert.match(js, /async function signOutDash\(\) \{\n  \/\/ Sair volta para o login/);
  assert.match(js, /shopDemoChosen = false;\n  const fb = initFirebase\(\);/);
  // Sem slug, nada de demo/taxas demo antes da sessão decidir.
  assert.doesNotMatch(js, /\} else loadDemoZones\(\);/);
  assert.match(js, /if \(!shopDemoChosen\) return; \/\/ logado usa/);
  // Logado negado/erro não tem atalho para a demonstração.
  assert.doesNotMatch(js, /back-to-demo/);
  // Prévia do lojista não cria pedido.
  assert.match(js, /mode === "preview"[\s\S]*?nenhum pedido é criado aqui/);
  assert.match(html, /loja-modo\.js\?v=marketing-journey-help-1/);
});

test("dashboard da loja: botão só logado e pedidos atualizam sozinhos", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  assert.match(html, /id="dashboard-store-btn"[^>]*hidden/);
  assert.match(html, /Dashboard da loja/);
  assert.match(js, /dash\?\.mode === "real" &&\s*!Modo\.slugFromUrl/);
  assert.match(js, /dashboard-store-btn"\)\?\.addEventListener\("click"/);
  assert.match(js, /setDashSection\("pedidos"\)/);
  assert.match(js, /shopOrderPollTimer = setInterval\(tick, 15000\)/);
  assert.match(js, /visibilitychange/);
  assert.match(js, /Pedidos e status atualizam automaticamente a cada 15 segundos/);
  assert.match(js, /ordersUpdatedAt = Date\.now\(\)/);
  assert.match(html, /loja\.js\?v=marketing-admin-ops-push-alertas-journey-help-pedidos-grade-quadro-1-priv32-filas33-comercial-monitor-compact331/);
});

test("identidade Express Delivery com sacola; entregas seguem Express Entregas", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const logo = fs.readFileSync(path.join(__dirname, "express-delivery-logo.svg"), "utf8");
  const cadastro = fs.readFileSync(path.join(__dirname, "..", "..", "marketing", "index.html"), "utf8");
  assert.match(html, /<title>Express Delivery/);
  assert.match(html, /rel="icon"[^>]*parceiros-32\.png/);
  assert.match(html, /EXPRESS DELIVERY/);
  assert.match(html, /Express <span>Delivery<\/span>/);
  assert.match(html, /Entrega pela <strong>Express Entregas<\/strong>/);
  assert.match(logo, /<svg/);
  assert.doesNotMatch(html, /ENTREGAS · ARACRUZ/);
  assert.match(js, /Express Delivery — sua loja/);
  assert.match(cadastro, /Express Delivery é a loja e os pedidos; Express Entregas é a entrega/);
  assert.match(cadastro, /Sua empresa vende\.<br>Sua cidade compra\.<br><em>O Express conecta\.<\/em>/);
  assert.match(cadastro, /DUAS SOLUÇÕES · UM ECOSSISTEMA/);
  assert.match(cadastro, /href="\.\.\/entregas\/\?cadastro=lojista"/);
  assert.match(cadastro, /href="\.\.\/entregas\/\?cadastro=motoboy"/);
  assert.match(cadastro, /href="\.\.\/loja\/vitrine\/"/);
  assert.match(cadastro, /href="\.\.\/central\/"/);
  assert.match(cadastro, /\.\.\/login-entrega\.webp/);
  assert.match(cadastro, /\.\.\/login-motoboy\.webp/);
  assert.doesNotMatch(cadastro, /Express Rotas|Total ilustrativo|Recolha e devolução|DESTAQUE · EXPRESS DELIVERY/);
});


test("base de clientes: aceite único no cadastro, sem caixinhas, e aba Clientes", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  for (const name of ["consentReuse", "consentStoreOffers", "consentExpressOffers", "consentCrossStore"]) {
    assert.doesNotMatch(html, new RegExp(`name="${name}"`));
  }
  assert.doesNotMatch(html, /Guardar meus dados \(opcional\)/);
  assert.match(js, /consent: pendingConsent/);
  assert.match(html, /data-panel="clientes"/);
  assert.match(js, /\["clientes", "Clientes"\]/);
  assert.doesNotMatch(js, /exportCustomers|recordCustomerOutreach|customer-search/);
  assert.match(js, /customerMetrics/);
  assert.match(js, /customerProfile/);
  assert.doesNotMatch(js, /Repetir último pedido/); // só no Meu perfil
  const input = Modo.buildCreateOrderInput({
    slug: "loja", requestId: "r1", cart: [{ productId: "p1", qty: 1 }],
    form: { nome: "Maria", telefone: "27999990001", rua: "Rua A", numero: "1",
      bairroNome: "Centro", zona: "Sede", consent: { reuse: true } },
  });
  assert.deepEqual(input.customerConsent, {
    explicit: true, reuse: true, storeOffers: false, expressOffers: false,
    crossStore: false,
  });
});

test("endereços nomeados, GPS como sugestão e endereço Express pelo perfil", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  // Sem caixa entre lojas no checkout: escolha é no Meu perfil.
  assert.doesNotMatch(html, /name="consentCrossStore"/);
  // GPS só no toque do botão, nunca ao abrir a página/checkout.
  assert.match(html, /id="gps-btn"[^>]*>Usar minha localização/);
  assert.equal((js.match(/getCurrentPosition/g) || []).length, 1);
  assert.match(js, /gps-btn.*addEventListener\("click"/s);
  assert.doesNotMatch(js, /watchPosition/);
  // Sugestão do OpenStreetMap é editável e sem coordenada no payload.
  const suggestion = Modo.gpsSuggestionFromNominatim({ address: {
    road: "Rua das Flores", house_number: "10", suburb: "Guanabara",
    city: "Aracruz" } });
  assert.deepEqual(suggestion, { street: "Rua das Flores", number: "10",
    neighborhood: "Guanabara", city: "Aracruz",
    display: "Rua das Flores, 10, Guanabara" });
  assert.equal(Modo.gpsSuggestionFromNominatim({ address: {} }), null);
  assert.equal(Modo.matchZoneForNeighborhood("Coqueiral",
    [{ zone: "Sede e Bairros (Padrão)" }, { zone: "Coqueiral (Bairros)" }]),
    "Coqueiral (Bairros)");
  assert.equal(Modo.matchZoneForNeighborhood("Guanabara",
    [{ zone: "Sede e Bairros (Padrão)" }]), null);
  // Bairro da sede liga na zona Sede do servidor; Cupido nunca sozinho.
  assert.equal(Modo.zoneForNeighborhood("Guanabara",
    ["Sede e Bairros (Padrão)"]), "Sede e Bairros (Padrão)");
  assert.equal(Modo.zoneForNeighborhood("Valle Verde",
    ["Sede e Bairros (Padrão)"]), "Sede e Bairros (Padrão)");
  assert.equal(Modo.zoneForNeighborhood("Barra do Riacho",
    ["Sede e Bairros (Padrão)", "Barra do Riacho"]),
    "Barra do Riacho");
  assert.equal(Modo.zoneForNeighborhood("Cupido",
    ["Cupido até o viaduto", "Cupido após o viaduto"]), null);
  assert.equal(Modo.zoneForNeighborhood("Bairro Novo Qualquer",
    ["Sede e Bairros (Padrão)"]), null);
  assert.ok(Modo.ARACRUZ_NEIGHBORHOODS.includes("Valle Verde"));
  assert.ok(!Modo.SEDE_NEIGHBORHOODS.includes("Barra do Riacho"));
  assert.equal(Modo.SEDE_NEIGHBORHOODS.length, 26);
  // CEP primeiro: sugestão editável, erro vira null (lista/GPS assumem).
  assert.deepEqual(Modo.cepSuggestionFromViaCep({
    logradouro: "Rua Professor Lobo", bairro: "Centro",
    localidade: "Aracruz" }),
    { street: "Rua Professor Lobo", neighborhood: "Centro",
      city: "Aracruz", display: "Rua Professor Lobo, Centro, Aracruz" });
  assert.equal(Modo.cepSuggestionFromViaCep({ erro: true }), null);
  assert.match(html, /id="register-cep"/);
  assert.match(html, /id="address-cep"/);
  assert.match(html, /id="bairros-aracruz"/);
  assert.match(html, /list="bairros-aracruz"/);
  assert.match(js, /viacep\.com\.br/);
  assert.match(js, /Entregar em:/);
  const input = Modo.buildCreateOrderInput({
    slug: "loja", requestId: "r2", cart: [{ productId: "p1", qty: 1 }],
    form: { nome: "Maria", telefone: "27999990001", rua: "Rua A",
      numero: "1", bairroNome: "Centro", zona: "Sede",
      addressId: "addr_1", addressLabel: "Casa", addressMakePrimary: true,
      consent: { reuse: true, crossStore: true } },
  });
  assert.equal(input.addressLabel, "Casa");
  assert.equal(input.addressMakePrimary, true);
  assert.equal(input.customerConsent.crossStore, true);
  assert.doesNotMatch(JSON.stringify(input), /lat|lng|latitude/);
  assert.equal(Modo.addressSummary({ label: "Casa", street: "Rua A",
    number: "1", neighborhood: "Centro" }), "Casa · Rua A, 1 · Centro");
});

test("dashboard app: Pedidos primeiro, barra inferior e Mais com link/conta/config", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "loja.css"), "utf8");
  // Topo enxuto aprovado: marca, loja, cidade/status e botões discretos.
  assert.match(html, /dash-wordmark[\s\S]*?<strong>Express Delivery<\/strong><\/p>/); assert.ok(!html.includes("3.0 Experience"));
  assert.match(html, /id="dash-store-status"/);
  assert.match(html, /Ver como cliente/);
  assert.match(js, /"view-customer": \(\) => setView\(false\)/);
  // Prévia isolada: sem navegação da vitrine, saída só pelo dashboard.
  const experienceCss = fs.readFileSync(path.join(__dirname, "experience.css"), "utf8");
  assert.match(html, /id="merchant-preview-bar"[\s\S]*?Voltar ao dashboard/);
  assert.match(js, /function syncMerchantPreview/);
  assert.match(js, /merchantPreview = !merchant && dash\?\.mode === "real"/);
  assert.match(js, /#merchant-preview-back[\s\S]*?setView\(true\)/);
  assert.match(js, /Prévia isolada: use Voltar ao dashboard para sair/);
  assert.match(experienceCss, /body\.merchant-preview \.customer-nav/);
  assert.match(experienceCss, /\.merchant-preview-bar\{position:fixed/);
  // Barra inferior na ordem aprovada; conteúdo do antigo Mais dentro
  // do menu do lojista, no mesmo estilo das páginas úteis e suporte.
  assert.match(js, /\["pedidos", "Pedidos"\], \["catalogo", "Cardápio"\], \["clientes", "Clientes"\]/);
  assert.match(js, /\["relatorios", "Relatórios"\], \["menu", "Menu"\]/);
  assert.match(js, /DASH_MORE = \["visao", "loja", "horarios", "pix", "entrega", "cupons"/);
  assert.doesNotMatch(html, /data-panel="mais"|id="more-menu"|id="more-links"/);
  assert.match(js, /<h3>Todos os links<\/h3>/);
  assert.match(js, /site \+ "\/entregas\/","Express Entregas"/);
  assert.doesNotMatch(js, /site \+ "\/","Express Entregas"/);
  for (const rota of ["/central/", "/loja/", "/loja/vitrine/", "/cadastro/",
    "/motoboys/", "/delivery/", "/download/", "/lojista/", "/rastreio/",
    "/ajuda/", "/termos/", "/privacidade/"])
    assert.ok(js.includes(`site + "${rota}"`), rota);
  assert.match(js, /"Abrir minha loja"/);
  // Admin antigo desativado (Fabio, 2026-12-29): só o Painel do Administrador.
  assert.match(js, /<h3>Administração<\/h3>[\s\S]*?site \+ "\/admin\/","Painel do Administrador"/);
  assert.doesNotMatch(js, /site \+ "\/loja\/\?admin=/);
  assert.match(js, /data-action="copy-link"/);
  assert.match(js, /data-action="share-link"/);
  assert.match(js, /<h3>Conta<\/h3>[\s\S]*?data-action="sign-out"/);
  assert.match(css, /\.dash-nav\{position:fixed/);
  // Pedidos primeiro também na demonstração; resumo e botão principal.
  assert.match(js, /section: "pedidos"/);
  for (const label of ["Novos", "Em preparo", "Prontos", "Em entrega", "Agendados", "Concluídos"]) {
    assert.match(js, new RegExp(`"${label}"`));
  }
  assert.match(js, /ORDER_PRIMARY_ACTION/);
  assert.match(js, /order-primary/);
  assert.match(js, /Imprimir comanda/);
  assert.equal(Modo.orderMatchesFilter({ status: "ready" }, "prontos"), true);
  assert.equal(Modo.orderMatchesFilter({ status: "ready" }, "preparo"), false);
  assert.match(html, /loja\.css\?v=experience-3\.0-alpha3/);
  assert.match(html, /loja\.js\?v=marketing-admin-ops-push-alertas-journey-help-pedidos-grade-quadro-1-priv32-filas33-comercial-monitor-compact331/);
});

test("desconto/preço de entrega da loja: prévia do cliente, motoboy cheio", () => {
  const money = (v) => `R$ ${v.toFixed(2).replace(".", ",")}`;
  assert.equal(Modo.customerDeliveryFeeCents({ type: "free" }, 700, 1000), 0);
  assert.equal(Modo.customerDeliveryFeeCents(
    { type: "percent", value: 50, minOrderCents: 6000 }, 700, 5000), 700);
  assert.equal(Modo.customerDeliveryFeeCents(
    { type: "percent", value: 50, minOrderCents: 6000 }, 700, 6000), 350);
  assert.equal(Modo.customerDeliveryFeeCents(
    { type: "price", value: 1000 }, 700, 5000), 1000);
  assert.equal(Modo.deliveryDiscountLabel(
    { type: "free", minOrderCents: 5000 }, money),
    "Entrega grátis em pedidos a partir de R$ 50,00 em produtos");
  assert.deepEqual(Modo.buildDeliveryDiscountInput(
    { type: "price", value: "5,00", minOrder: "" }).input,
    { type: "price", value: 500, minOrderCents: 0, passExtraPercent: 0 });
  assert.ok(Modo.buildDeliveryDiscountInput(
    { type: "percent", value: "150" }).error);
  assert.equal(Modo.couponLabel(
    { type: "fixed", value: 300, scope: "delivery" }, money),
    "R$ 3,00 de desconto na entrega");
  const fs = require("node:fs");
  const path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  assert.match(js, /Motoboy recebe \(total\)/);
  assert.match(js, /Preço de entrega para o cliente/);
  assert.match(js, /data-courier-fee-cents/);
});

test("retirada/pagamento: dinheiro + MP, métodos e taxa clara", () => {
  const money = (v) => `R$ ${v.toFixed(2).replace(".", ",")}`;
  assert.deepEqual(Modo.enabledPaymentMethods({}).map((m) => m.method), []);
  assert.equal(Modo.normalizePickup(null).enabled, false);
  const store = {
    pickup: { enabled: true, instructions: "Retire no balcão", minutes: 20 },
    paymentMethods: [
      { method: "credit", label: "Cartão de crédito online", enabled: true,
        feePercentBps: 499, installmentFeePercentBps: 100,
        feeFixedCents: 0, feePayer: "customer", maxInstallments: 12,
        releaseDays: 30, feeText: "" },
      { method: "cash", label: "Dinheiro", enabled: true },
      { method: "pix", label: "Pix automático", enabled: true,
        feePercentBps: 99, feeFixedCents: 0, feePayer: "store",
        releaseDays: 0 },
    ],
  };
  assert.deepEqual(Modo.enabledPaymentMethods(store).map((m) => m.method),
    ["cash", "pix", "credit"]);
  assert.equal(Modo.paymentSummaryText(store),
    "Dinheiro · Pix · Cartão de crédito");
  assert.deepEqual(Modo.enabledPaymentMethods(store).map((m) => m.label),
    ["Dinheiro", "Pix", "Cartão de crédito"]);
  const credit = Modo.enabledPaymentMethods(store)[2];
  const cash = Modo.enabledPaymentMethods(store)[0];
  assert.equal(Modo.paymentFeePreviewCents(cash, 10000), 0);
  assert.match(Modo.paymentFeeText(cash, money), /sem taxa de processamento/);
  assert.match(Modo.paymentFeeText(credit, money, 3),
    /6,99%.*taxa de processamento.*30 dias.*3x/);
  assert.equal(Modo.paymentFeePreviewCents(credit, 10000, 3), 752);
  assert.equal(Modo.paymentFeePreviewCents(
    { ...credit, feePayer: "store" }, 10000, 3), 0);
  assert.match(Modo.paymentFeeText({ ...credit, feePayer: "store" }, money),
    /absorvida pela loja/);
  assert.equal(Modo.acceptingLabel({ openNow: true, paused: false,
    areas: [], pickup: store.pickup,
    paymentMethods: store.paymentMethods }), "Aberta agora");
});

test("createOrder retirada/cartão: sem endereço/troco, com parcelas", () => {
  const form = { nome: "Maria", telefone: "(27) 99999-0000", rua: "Rua A",
    numero: "10", complemento: "", referencia: "", bairroNome: "Centro",
    zona: "Sede", observacao: "", fulfillment: "pickup",
    paymentMethod: "credit", installments: 3, changeForCents: 5000,
    cupom: "bemvindo10" };
  const input = Modo.buildCreateOrderInput({ slug: "loja-x",
    requestId: "r1", cart: [{ productId: "p1", qty: 1 }], form });
  assert.equal(input.fulfillment, "pickup");
  assert.equal(input.paymentMethod, "credit");
  assert.equal(input.installments, 3);
  assert.equal(input.changeForCents, undefined);
  assert.equal(input.neighborhood, undefined);
  assert.equal(input.selectedZone, undefined);
  assert.equal(input.customer.street, "");
  const quote = Modo.buildQuoteCartInput({ slug: "loja-x",
    cart: [{ productId: "p1", qty: 1 }], form });
  assert.equal(quote.fulfillment, "pickup");
  assert.equal(quote.installments, 3);
  assert.equal(quote.changeForCents, undefined);
  assert.equal(quote.customer, undefined);
});

test("status retirada/pagamento na entrega: ações e rótulos sem Pix", () => {
  const money = (v) => `R$ ${v.toFixed(2).replace(".", ",")}`;
  const pickupReady = { status: "ready", fulfillment: "pickup",
    totalCents: 3000, payment: { method: "cash", label: "Dinheiro",
      feeCents: 0, changeForCents: 5000, changeCents: 2000,
      collectBy: "store", status: "pending" } };
  const meta = Modo.orderStatusMeta(pickupReady);
  assert.equal(meta.label, "Pronto para retirada");
  assert.deepEqual(meta.actions,
    ["markPickedUp", "confirmOnDeliveryPayment", "rejectOrder"]);
  assert.equal(Modo.orderActionLabel("markReady",
    { fulfillment: "pickup" }), "Pronto para retirada");
  assert.equal(Modo.customerPaymentInstruction(pickupReady, money),
    "Pague R$ 30,00 em dinheiro na retirada. Troco para R$ 50,00 (troco de R$ 20,00).");
  assert.equal(Modo.statusStep(pickupReady), 3);
  assert.equal(Modo.orderStatusMeta({ status: "completed",
    fulfillment: "pickup", payment: { method: "pix", status: "paid" } }).label,
    "Retirado");
  assert.equal(Modo.isTerminal({ status: "completed" }), true);
  const confirmed = Modo.orderStatusMeta({ status: "confirmed",
    fulfillment: "delivery",
    payment: { method: "credit", status: "pending", collectBy: "courier" } });
  assert.equal(confirmed.label, "Confirmado · pagar na entrega");
  assert.doesNotMatch(confirmed.label, /Pix/);
  const dispatched = Modo.orderStatusMeta({ status: "dispatched",
    fulfillment: "delivery",
    payment: { method: "cash", status: "pending", collectBy: "courier" } });
  assert.deepEqual(dispatched.actions, ["confirmOnDeliveryPayment"]);
  assert.equal(Modo.orderActionLabel("confirmOnDeliveryPayment",
    { fulfillment: "delivery",
      payment: { method: "cash", collectBy: "courier" } }),
    "Confirmar recebimento do motoboy");
  // Pago: sem botão de confirmar de novo.
  assert.deepEqual(Modo.orderStatusMeta({ status: "completed",
    fulfillment: "pickup",
    payment: { method: "cash", status: "paid" } }).actions, []);
});

test("dashboard: payloads de retirada e taxas automáticas", () => {
  assert.deepEqual(Modo.buildPickupInput(
    { enabled: true, instructions: " Balcão ", minutes: "25" }).input,
    { enabled: true, instructions: "Balcão", minutes: 25 });
  const built = Modo.buildPaymentConfigInput({
    pix: { enabled: true, percent: "0,99", fixed: "", feePayer: "store" },
    credit: { enabled: true, percent: "4,99", installmentPercent: "1,00",
      fixed: "", feePayer: "customer", maxInstallments: "12",
      releaseDays: "30" },
  });
  assert.deepEqual(built.input.pix, { enabled: true, feePercentBps: 99,
    feeFixedCents: 0, feePayer: "store", releaseDays: 0 });
  assert.deepEqual(built.input.credit, { enabled: true,
    feePercentBps: 499, feeFixedCents: 0, feePayer: "customer",
    releaseDays: 30, maxInstallments: 12,
    installmentFeePercentBps: 100 });
  assert.ok(Modo.buildPaymentConfigInput({
    pix: { enabled: false }, credit: { enabled: false } }).error);
  assert.ok(Modo.buildPaymentConfigInput({
    pix: { enabled: true, percent: "101" } }).error);
  assert.ok(Modo.buildPaymentConfigInput({
    credit: { enabled: true, releaseDays: "7" } }).error);
});


test("fidelidade: configuração, rótulo, progresso e payload do pedido", () => {
  const moneyFn = (v) => `R$ ${v.toFixed(2).replace(".", ",")}`;
  assert.deepEqual(Modo.buildLoyaltyInput({
    enabled: true, ordersRequired: "5", benefitType: "fixed",
    value: "8,00", benefitValidityDays: "30", minOrder: "40,00",
  }).input, { enabled: true, ordersRequired: 5, benefitType: "fixed",
    value: 800, giftDescription: "", benefitValidityDays: 30,
    minOrderCents: 4000 });
  assert.ok(Modo.buildLoyaltyInput({ ordersRequired: 1 }).error);
  assert.ok(Modo.buildLoyaltyInput({ ordersRequired: 5,
    benefitType: "gift", giftDescription: "", benefitValidityDays: 30 }).error);
  const cfg = { enabled: true, ordersRequired: 5, benefitType: "percent",
    value: 10, benefitValidityDays: 30, minOrderCents: 0 };
  assert.match(Modo.loyaltyLabel(cfg, moneyFn), /A cada 5 pedidos concluídos/);
  assert.match(Modo.loyaltyLabel(cfg, moneyFn), /não acumula com cupom/);
  assert.equal(Modo.loyaltyLabel({ enabled: false }, moneyFn), "");
  assert.match(Modo.loyaltyProgressText(
    { enabled: true, progress: 3, ordersRequired: 5, benefitType: "percent",
      value: 10, benefits: [] }, moneyFn), /3 de 5 pedidos concluídos/);
  const input = Modo.buildCreateOrderInput({
    slug: "loja-x", requestId: "r1",
    cart: [{ productId: "p1", qty: 1 }],
    form: { nome: "Maria", telefone: "27999990000", rua: "Rua A",
      numero: "10", bairroNome: "Centro", zona: "Sede",
      loyaltyCode: "fid-abc123-def4", customerToken: "token-1",
      useLoyalty: false },
  });
  assert.equal(input.loyaltyCode, "FID-ABC123-DEF4");
  assert.equal(input.customerToken, "token-1");
  assert.equal(input.useLoyalty, false);
  const quote = Modo.buildQuoteCartInput({
    slug: "loja-x", cart: [{ productId: "p1", qty: 1 }],
    form: { bairroNome: "Centro", zona: "Sede", customerToken: "token-1" },
  });
  assert.equal(quote.customerToken, "token-1");
  assert.equal(quote.customer, undefined);
});

test("fidelidade: dashboard, checkout e comanda têm a seção/linhas", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  assert.match(html, /data-panel="fidelidade"/);
  assert.match(html, /id="loyalty-box"/);
  assert.match(html, /name="fidelidadeCodigo"/);
  assert.match(html, /id="tot-loyalty-row"/);
  assert.match(js, /renderFidelidade/);
  assert.match(js, /Fidelidade \(custo da loja\)/);
  assert.match(js, /loyaltyOrderLine/);
  assert.match(js, /não acumula com cupom/);
});

test("promoções: catálogo com preço promocional e combo comprável", () => {
  const products = Modo.mapCatalog({
    categories: [{ id: "c1", name: "Lanches" }],
    products: [{ id: "p1", categoryId: "c1", name: "X-Exemplo",
      priceCents: 2500, originalPriceCents: 2500, promoPriceCents: 2000,
      promoDiscountCents: 500, available: true,
      promotion: { id: "promo1", name: "20% OFF", type: "discount",
        label: "20% OFF" } }],
    combos: [{ id: "combo1", name: "Combo casal", available: true,
      priceCents: 3000, originalPriceCents: 3500, savingsCents: 500,
      items: [{ productId: "p1", qty: 1, name: "X-Exemplo" }] }],
  });
  assert.equal(products[0].id, "combo:combo1");
  assert.equal(products[0].cat, "Combos e promoções");
  assert.equal(products[0].price, 35);
  assert.equal(products[0].promoPrice, 30);
  assert.equal(products[1].price, 25);
  assert.equal(products[1].promoPrice, 20);
  const input = Modo.buildCreateOrderInput({
    slug: "loja-x", requestId: "r1",
    cart: [{ productId: "combo:combo1", qty: 1 },
      { productId: "p1", qty: 2 }],
    form: { nome: "Maria", telefone: "27999990000", rua: "Rua A",
      numero: "10", bairroNome: "Centro", zona: "Sede" },
  });
  assert.deepEqual(input.items, [{ comboId: "combo1", qty: 1 },
    { productId: "p1", qty: 2 }]);
});

test("promoções: prévia da sacola (desconto, combo e leve X pague Y)", () => {
  const products = [
    { id: "p1", price: 25, promoPrice: 20 },
    { id: "combo:c1", price: 35, promoPrice: 30 },
    { id: "p2", price: 10, promoPrice: null,
      promotion: { id: "bx", type: "buy_x_pay_y", buyQty: 3, payQty: 2 } },
  ];
  assert.equal(Modo.promotionPreviewCents(
    [{ productId: "p1", qty: 2 }, { productId: "combo:c1", qty: 1 }],
    products), 1500);
  assert.equal(Modo.promotionPreviewCents(
    [{ productId: "p2", qty: 3 }], products), 1000);
  assert.equal(Modo.promotionPreviewCents(
    [{ productId: "p2", qty: 2 }], products), 0);
});

test("promoções: payload do dashboard validado", () => {
  const combo = Modo.buildPromotionInput({
    type: "combo", name: "Combo casal", price: "34,90",
    items: [{ productId: "p1", qty: 1 }, { productId: "p2", qty: 0 }],
    weekdays: [5, 6, 6], startTime: "18:00", endTime: "22:00",
    maxUses: "50", active: true,
  });
  assert.deepEqual(combo.input.items, [{ productId: "p1", qty: 1 }]);
  assert.equal(combo.input.priceCents, 3490);
  assert.deepEqual(combo.input.weekdays, [5, 6]);
  assert.equal(combo.input.maxUses, 50);
  assert.ok(Modo.buildPromotionInput({
    type: "buy_x_pay_y", name: "X", scope: "product", productId: "p1",
    buyQty: 2, payQty: 2 }).error);
  assert.ok(Modo.buildPromotionInput({
    type: "discount", name: "X", scope: "category",
    valueType: "percent", value: "20" }).error);
  const discount = Modo.buildPromotionInput({
    type: "discount", name: "Happy hour", scope: "all",
    valueType: "fixed", value: "5,00", startTime: "18:00", endTime: "",
  });
  assert.ok(discount.error); // janela pela metade
  assert.equal(Modo.promotionSummary(
    { type: "buy_x_pay_y", buyQty: 3, payQty: 2 },
    (v) => `R$ ${v}`), "Leve 3 pague 2");
});

test("sacola enxuta: revisão separada do formulário", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "loja.css"), "utf8");
  // Etapa 1: itens, resumo curto e Continuar; formulário fora dela.
  const cartStep = html.split('id="step-cart"')[1].split('id="step-checkout"')[0];
  assert.match(cartStep, /id="cart-items"/);
  assert.match(cartStep, /id="sum-total"/);
  assert.match(cartStep, /id="cart-continue"/);
  assert.doesNotMatch(cartStep, /id="delivery-form"|consent-box|payment-box/);
  // Etapa 2: formulário com voltar para a sacola.
  const checkoutStep = html.split('id="step-checkout"')[1].split('id="step-pix"')[0];
  assert.match(checkoutStep, /id="checkout-back"/);
  assert.match(checkoutStep, /id="delivery-form"/);
  assert.match(js, /openSheet\("checkout"\)/);
  assert.match(js, /Finalizar pedido/);
  assert.match(js, /cart-thumb/);
  assert.match(js, /cart-detail/);
  assert.match(css, /\.sheet-foot\{position:sticky/);
  assert.match(html, /loja\.css\?v=experience-3\.0-alpha3/);
  assert.match(html, /loja\.js\?v=marketing-admin-ops-push-alertas-journey-help-pedidos-grade-quadro-1-priv32-filas33-comercial-monitor-compact331/);
});

test("fluxo carrinho/checkout/endereços organizado por etapas", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const cartStep = html.split('id="step-cart"')[1].split('id="step-checkout"')[0];
  assert.match(cartStep, /id="cart-store-name"/);
  assert.match(cartStep, /Preferências/);
  assert.match(cartStep, /Mensagem para a loja/);
  assert.match(cartStep, /Adicionar cupom/);
  assert.match(cartStep, /Total do pedido/);
  assert.match(cartStep, /id="cart-continue"/);
  const checkoutStep = html.split('id="step-checkout"')[1].split('id="step-address"')[0];
  assert.match(checkoutStep, /Entregar em/);
  assert.match(checkoutStep, /id="pickup-toggle"/);
  assert.match(checkoutStep, /Retirar no local/);
  assert.match(checkoutStep, /Forma de pagamento/);
  assert.match(checkoutStep, /Total do pedido/);
  assert.match(checkoutStep, /Fazer pedido/);
  assert.doesNotMatch(checkoutStep, /id="delivery-address-fields"/);
  const addressStep = html.split('id="step-address"')[1].split('id="step-pix"')[0];
  assert.match(addressStep, /id="address-choices"/);
  assert.match(addressStep, /Adicionar novo endereço/);
  assert.match(addressStep, /id="address-confirm"[^>]*>Confirmar</);
  assert.match(addressStep, /form="delivery-form" name="rua"/);
  assert.match(js, /openSheet\("address"\)/);
  assert.match(js, /"Entregar em"/);
  assert.match(js, /Fazer pedido/);
  assert.match(js, /Adicionar item/);
  assert.match(html, /loja\.css\?v=experience-3\.0-alpha3/);
  assert.match(html, /loja\.js\?v=marketing-admin-ops-push-alertas-journey-help-pedidos-grade-quadro-1-priv32-filas33-comercial-monitor-compact331/);
});

test("checkout só essencial: cupom uma vez no carrinho, sem agendar", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "loja.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "loja.css"), "utf8");
  // Carrinho mantém tudo, incluindo cupom e fidelidade.
  const cartStep = html.split('id="step-cart"')[1].split('id="step-checkout"')[0];
  assert.match(cartStep, /Preferências/);
  assert.match(cartStep, /Mensagem para a loja/);
  assert.equal((cartStep.match(/Adicionar cupom/g) || []).length, 1);
  assert.match(cartStep, /id="loyalty-box"/);
  assert.match(cartStep, /Total do pedido/);
  assert.match(cartStep, /id="cart-continue"/);
  // Finalizar só: endereço, pagamento, total e botão (nome/WhatsApp
  // só se faltarem; consentimento uma vez segue sem poluir).
  const checkoutStep = html.split('id="step-checkout"')[1].split('id="step-address"')[0];
  assert.match(checkoutStep, /Entregar em/);
  assert.match(checkoutStep, /id="pickup-toggle"/);
  assert.match(checkoutStep, /Forma de pagamento/);
  assert.match(checkoutStep, /Total do pedido/);
  assert.match(checkoutStep, /Fazer pedido/);
  assert.match(checkoutStep, /id="contact-fields"/);
  assert.doesNotMatch(checkoutStep, /Adicionar cupom|checkout-coupon|Agendar para depois|id="schedule-box"|name="quando"/);
  // Cupom do carrinho sincroniza para o pedido; agendamento não é
  // mais oferecido nesta tela, sem quebrar backend/dashboard.
  assert.match(checkoutStep, /<input type="hidden" name="cupom">/);
  assert.match(js, /scheduledFor: null/);
  assert.doesNotMatch(js, /checkout-coupon|#schedule-box/);
  assert.match(css, /\.payment-row input\[type="radio"\]\{width:20px/);
  assert.match(html, /loja\.css\?v=experience-3\.0-alpha3/);
  assert.match(html, /loja\.js\?v=marketing-admin-ops-push-alertas-journey-help-pedidos-grade-quadro-1-priv32-filas33-comercial-monitor-compact331/);
});

test("painel mantém alterações isoladas e aceita horários indexados por dia", () => {
  const hours = [null, { open: "10:00", close: "21:00" }];
  assert.deepEqual(Modo.buildStorePayload({ hours, prepMinutes: 0 }),
    { hours: { 1: hours[1] }, prepMinutes: 0 });
  assert.deepEqual(Modo.buildStorePayload({ pauseUntil: null }), { pauseUntil: null });
  assert.deepEqual(Modo.buildStorePayload({ areas: [], minOrderCents: 0 }), { minOrderCents: 0 });
  assert.deepEqual(Modo.buildStorePayload({ areas: ["Centro"] }), { areas: ["Centro"] });
  assert.deepEqual(Modo.buildStorePayload({ schedulingEnabled: false }), { schedulingEnabled: false });
});

test("retirada respeita limites do servidor sem cortar instruções", () => {
  const instructions = "a".repeat(300);
  assert.deepEqual(Modo.buildPickupInput({ enabled: true, instructions, minutes: "480" }).input,
    { enabled: true, instructions, minutes: 480 });
  assert.match(Modo.buildPickupInput({ instructions: instructions + "b" }).error, /300/);
  for (const minutes of [-1, 481, 1.5, "abc"]) assert.ok(Modo.buildPickupInput({ minutes }).error);
});

test("configuração automática preserva taxa, prazo e parcelas", () => {
  const rows = {
    cash: { enabled: true, returnPolicy: "automatic", percent: "9,99" },
    pix: { enabled: true, percent: "0,99", feePayer: "store" },
    credit: { enabled: true, percent: "3,99", installmentPercent: "1,50",
      feePayer: "customer", maxInstallments: "6", releaseDays: "30" },
  };
  const { input } = Modo.buildPaymentConfigInput(rows);
  const saved = Modo.normalizePaymentConfig(input);
  assert.equal(saved.pix.feePercentBps, 99);
  assert.equal(saved.pix.feePayer, "store");
  assert.equal(saved.credit.feePercentBps, 399);
  assert.equal(saved.credit.installmentFeePercentBps, 150);
  assert.equal(saved.credit.maxInstallments, 6);
  assert.equal(saved.credit.releaseDays, 30);
  assert.equal(saved.cash.enabled, true);
  assert.equal(saved.cash.returnPolicy, "automatic");
  assert.equal(saved.cash.feePercentBps, 0);
  assert.equal(saved.debit, undefined);
});

test("progresso do mínimo usa centavos e limita a barra ao valor da loja", () => {
  assert.deepEqual(Modo.minimumProgress(null, 100), {target:0, value:0, missing:0});
  assert.deepEqual(Modo.minimumProgress(1500, 1499), {target:1500, value:1499, missing:1});
  for (const subtotal of [1500, 2000])
    assert.deepEqual(Modo.minimumProgress(1500, subtotal), {target:1500, value:1500, missing:0});
});

test("sacola local limita dados, validade e opções",()=>{
  const option = {groupId:"g",optionId:"op"};
  const line = {productId:"a",qty:2,options:[option],note:"não armazenar",phone:"nao",price:4};
  const saved = Modo.cartSnapshot([line],100);
  assert.deepEqual(saved.lines,[{productId:"a",qty:2,options:[option]}]);
  const catalog = [{id:"a",optionGroups:[{id:"g",min:1,max:1,options:[{id:"op"}]}]}];
  assert.equal(Modo.recoverCart(saved,catalog,101).length,1);
  assert.equal(Modo.recoverCart(saved,catalog,100+86400000).length,0);
  catalog[0].optionGroups[0].options[0].available=false;
  assert.equal(Modo.recoverCart(saved,catalog,101).length,0);
  assert.equal(Modo.recoverCart(saved,[],101).length,0);
});

test("vitrine respeita autorização por sacola, expiração e lojas publicadas",()=>{
  const saved = Modo.cartSnapshot([{productId:"p",qty:2}],100);
  const prefix = "express.delivery.bag.v1.";
  const db = new Map();
  const storage = {getItem:k=>db.get(k),removeItem:k=>db.delete(k)};
  const stores = ["loja-a","loja-b","loja-c"].map(slug=>({slug}));
  db.set(prefix+"loja-a",JSON.stringify(saved));
  db.set(prefix+"loja-b","{");
  db.set(prefix+"loja-c",JSON.stringify({...saved,showInMarket:true}));
  db.set(prefix+"loja-d",JSON.stringify({...saved,showInMarket:true}));
  assert.deepEqual(Modo.savedBags(storage,stores,101),[
    {store:stores[2],key:prefix+"loja-c",count:2,expires:saved.expires}
  ]);
  assert.deepEqual(Modo.savedBags(storage,stores,saved.expires),[]);
  assert.equal(db.has(prefix+"loja-c"),false);
  assert.equal(db.has(prefix+"loja-d"),true);
  assert.deepEqual(Modo.savedBags({getItem(){throw Error()}},stores,101),[]);
});
test("Pix manual não pode ser ativado no painel e preserva pedidos anteriores",()=>{
  assert.equal(Modo.normalizePaymentConfig(null).pix.mode,undefined);
  const {input}=Modo.buildPaymentConfigInput({pix:{enabled:true,mode:"manual",percent:"0,99",feePayer:"customer"}});
  assert.equal(input.pix.mode,undefined);
  assert.equal(input.pix.feePercentBps,99);
  const store={paymentMethods:[{method:"pix",provider:"manual",label:"Pix manual",enabled:true,feePercentBps:99,feePayer:"customer"}]};
  const pix=Modo.enabledPaymentMethods(store)[0];
  assert.equal(pix.automatic,false);
  assert.equal(pix.provider,"manual");
  assert.equal(Modo.paymentSummaryText(store),"Pix");
  assert.equal(Modo.paymentFeePreviewCents(pix,10700),0);
  assert.match(Modo.paymentFeeText(pix),/conferência manual/);
  const order={status:"awaiting_confirmation",payment:{method:"pix",provider:"manual",label:"Pix manual"}};
  assert.deepEqual(Modo.orderStatusMeta(order).actions,["confirmPix","rejectOrder"]);
  assert.equal(Modo.orderActionLabel("confirmPix",order),"Confirmar Pix recebido");
});
