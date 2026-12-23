"use strict";
/* Loja própria Express — dois modos, degradável:
 * - Demonstração (padrão, sem ?loja=<slug>): dados simulados identificados,
 *   sem backend e sem Pix real. É o protótipo original, intacto.
 * - Loja real (?loja=<slug>, ou /loja/<slug> se o hosting entregar a página
 *   nesse caminho): catálogo/pedido/Pix via Function callable `shop`
 *   (contrato em docs/LOJA-PROPRIA-BACKEND.md, PR #23 — depende do deploy
 *   dele). Loja não encontrada, backend indisponível ou erro de rede voltam
 *   para a demonstração identificada, nunca para uma loja fingida.
 * Preço/total exibidos são prévia; o valor que vale é o do servidor. */
const money = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (v) => String(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

let products = [
  { id: 1, cat: "Marmitas", name: "Marmita executiva", desc: "Arroz, feijão, frango grelhado, legumes e salada. Serve 1 pessoa.", price: 22.9, available: true, hue: 8, initials: "ME" },
  { id: 2, cat: "Marmitas", name: "Marmita fit", desc: "Arroz integral, tilápia, brócolis e purê de abóbora.", price: 26.9, available: true, hue: 145, initials: "MF" },
  { id: 3, cat: "Lanches", name: "Sanduíche natural", desc: "Frango desfiado, cenoura, alface e maionese da casa no pão integral.", price: 14.5, available: true, hue: 36, initials: "SN" },
  { id: 4, cat: "Lanches", name: "Tapioca de queijo e presunto", desc: "Massa fina, queijo minas, presunto e orégano.", price: 16.0, available: true, hue: 48, initials: "TQ" },
  { id: 5, cat: "Bebidas", name: "Suco natural 500 ml", desc: "Laranja, maracujá ou abacaxi com hortelã, feito na hora.", price: 10.0, available: true, hue: 24, initials: "SU" },
  { id: 6, cat: "Bebidas", name: "Água mineral 500 ml", desc: "Com ou sem gás.", price: 4.0, available: false, hue: 200, initials: "AG" },
  { id: 7, cat: "Sobremesas", name: "Pudim de leite", desc: "Fatia generosa com calda de caramelo.", price: 9.9, available: true, hue: 32, initials: "PU" },
];
let nextId = 100;
const cart = new Map(); // productId (string) -> qty, nos dois modos
let mode = "demo"; // "demo" | "real" — só vira "real" após getStorefront OK
let realStore = null;
let realOrder = null; // { code, phone } do pedido real criado
let lastRequest = null; // { fingerprint, requestId } p/ retry idempotente
let trackTimer = null;
let activeCat = "Tudo";
let storeOpen = true;

let orders = [
  { code: "EXP-LOJA-1042", client: "Mariana · Guanabara", items: "1× Marmita executiva, 1× Suco natural", total: 39.8, status: "Aguardando Pix", stage: 0 },
  { code: "EXP-LOJA-1041", client: "Carlos · Centro", items: "2× Tapioca de queijo e presunto", total: 39.0, status: "Em preparo", stage: 2 },
  { code: "EXP-LOJA-1040", client: "Ana · Jequitibá", items: "1× Marmita fit, 1× Pudim de leite", total: 43.8, status: "Saiu para entrega", stage: 3 },
];
const stages = ["Aguardando Pix", "Pix confirmado", "Em preparo", "Pronto · chamar motoboy", "Saiu para entrega", "Entregue"];
const stageAction = ["Confirmar Pix recebido", "Começar preparo", "Marcar pronto", "Chamar motoboy Express", "Confirmar entrega", "Concluído"];

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._timer); toast._timer = setTimeout(() => { t.hidden = true; }, 3200);
}

/* ---------- Cliente ---------- */
function categories() { return ["Tudo", ...new Set(products.map((p) => p.cat))]; }

function renderChips() {
  $("#chips").innerHTML = categories().map((c) =>
    `<button type="button" class="chip ${c === activeCat ? "active" : ""}" data-cat="${esc(c)}" aria-pressed="${c === activeCat}">${esc(c)}</button>`).join("");
  document.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => { activeCat = b.dataset.cat; renderChips(); renderCatalog(); }));
}

function qtyControl(p) {
  const q = cart.get(p.id) || 0;
  if (q === 0 && !p.available) return `<button class="add-btn" disabled>Indisponível</button>`;
  if (q === 0 && !storeOpen) return `<button class="add-btn" disabled>${esc(mode === "real" ? window.LojaModo.acceptingLabel(realStore) : "Loja pausada")}</button>`;
  if (q === 0) return `<button class="add-btn" data-add="${p.id}">Adicionar</button>`;
  const canAdd = p.available && storeOpen;
  return `<span class="qty"><button data-dec="${p.id}" aria-label="Diminuir ${esc(p.name)}">−</button><strong>${q}</strong><button data-add="${p.id}" aria-label="Aumentar ${esc(p.name)}" ${canAdd ? "" : "disabled"}>+</button></span>`;
}

function renderCatalog() {
  const term = norm($("#search").value.trim());
  const visible = products.filter((p) =>
    (activeCat === "Tudo" || p.cat === activeCat) &&
    (!term || norm(p.name + " " + p.desc).includes(term)));
  const groups = [...new Set(visible.map((p) => p.cat))];
  $("#catalog").innerHTML = groups.map((cat) => `
    <h2 class="cat-title">${esc(cat)}</h2>
    <div class="product-grid">${visible.filter((p) => p.cat === cat).map((p) => `
      <article class="product ${p.available ? "" : "unavailable"}">
        <div class="product-info"><h3>${esc(p.name)}</h3><p>${esc(p.desc)}</p>
          <span class="product-price">${money(p.price)}</span>${qtyControl(p)}</div>
        <div class="product-thumb" style="background:linear-gradient(140deg,hsl(${p.hue} 72% 46%),hsl(${p.hue + 28} 78% 58%))" aria-hidden="true">${p.photoUrl ? `<img src="${esc(p.photoUrl)}" alt="" loading="lazy">` : esc(p.initials)}</div>
      </article>`).join("")}</div>`).join("");
  $("#catalog-empty").hidden = visible.length > 0;
  document.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => changeQty(b.dataset.add, 1)));
  document.querySelectorAll("[data-dec]").forEach((b) => b.addEventListener("click", () => changeQty(b.dataset.dec, -1)));
  renderCartBar();
}

function changeQty(id, delta) {
  id = String(id);
  const q = (cart.get(id) || 0) + delta;
  if (q <= 0) cart.delete(id); else cart.set(id, q);
  renderCatalog();
  if (!$("#checkout").hidden && !$("#step-cart").hidden) renderCart();
}

function cartTotals() {
  let count = 0, subtotal = 0;
  cart.forEach((q, id) => { const p = products.find((x) => String(x.id) === id); if (q && p) { count += q; subtotal += q * p.price; } });
  const area = $("#bairro").selectedOptions[0];
  const delivery = mode === "real"
    ? (Number(area?.dataset.feeCents) || 0) / 100
    : Number($("#bairro").value);
  return { count, subtotal, delivery, total: subtotal + delivery };
}

function renderCartBar() {
  const { count, subtotal } = cartTotals();
  const bar = $("#cart-bar");
  bar.hidden = count === 0 || !$("#view-cliente").offsetParent;
  $("#cart-bar-count").textContent = count === 1 ? "1 item" : `${count} itens`;
  $("#cart-bar-total").textContent = money(subtotal);
}

function renderCart() {
  const items = [...cart.entries()].map(([id, q]) => ({ p: products.find((x) => String(x.id) === id), q })).filter((x) => x.p);
  $("#cart-items").innerHTML = items.length
    ? items.map(({ p, q }) => `<li><span>${q}× ${esc(p.name)}</span><strong>${money(q * p.price)}</strong></li>`).join("")
    : "<li>Sua sacola está vazia.</li>";
  const t = cartTotals();
  $("#tot-products").textContent = money(t.subtotal);
  $("#tot-delivery").textContent = money(t.delivery);
  $("#tot-grand").textContent = money(t.total);
}

function openSheet(step) {
  $("#sheet-backdrop").hidden = false; $("#checkout").hidden = false;
  ["cart", "pix", "track"].forEach((s) => { $("#step-" + s).hidden = s !== step; });
  $("#sheet-title").textContent = step === "cart" ? "Sua sacola" : step === "pix" ? "Pagar com Pix" : "Acompanhar pedido";
  if (step === "cart") renderCart();
  $("#sheet-close").focus();
}
function closeSheet() {
  $("#sheet-backdrop").hidden = true; $("#checkout").hidden = true;
  if (trackTimer) { clearInterval(trackTimer); trackTimer = null; }
}

/* QR decorativo de demonstração (não é um código Pix válido). */
(function drawQr() {
  let seed = 42; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  $("#qr-grid").innerHTML = Array.from({ length: 144 }, (_, i) => {
    const x = i % 12, y = Math.floor(i / 12);
    const corner = (x < 3 && y < 3) || (x > 8 && y < 3) || (x < 3 && y > 8);
    return `<i class="${corner || rnd() > 0.52 ? "on" : ""}"></i>`;
  }).join("");
})();

let trackStep = 0;
function renderTimeline() {
  document.querySelectorAll("#timeline li").forEach((li) => {
    const s = +li.dataset.step;
    li.className = s < trackStep ? "done" : s === trackStep ? "current" : "";
  });
  if (mode !== "real") {
    $("#track-advance").disabled = trackStep >= 4;
    $("#track-advance").textContent = trackStep >= 4 ? "Pedido entregue (exemplo)" : "Simular próximo passo";
  }
}

/* ---------- Lojista ---------- */
function renderOrders() {
  $("#orders-count").textContent = `${orders.filter((o) => o.stage < 5).length} em andamento`;
  $("#orders").innerHTML = orders.map((o, i) => `
    <article class="order-card">
      <header><strong>${esc(o.code)}</strong><span class="order-status ${o.stage >= 1 ? "ok" : ""}">${stages[o.stage]}</span></header>
      <p>${esc(o.client)}</p><p>${esc(o.items)}</p>
      <p>Total no Pix: <strong>${money(o.total)}</strong> (produtos + entrega)</p>
      <div class="order-actions">
        <button class="btn-soft" data-order="${i}" ${o.stage >= 5 ? "disabled" : ""}>${stageAction[o.stage]}</button>
        ${o.stage === 0 ? `<button class="btn-ghost" data-refuse="${i}">Recusar</button>` : ""}
      </div>
    </article>`).join("") || "<p class='fine'>Nenhum pedido no momento.</p>";
  document.querySelectorAll("[data-order]").forEach((b) => b.addEventListener("click", () => {
    const o = orders[+b.dataset.order];
    o.stage = Math.min(5, o.stage + 1);
    toast(o.stage === 4 ? "Motoboy chamado: oferta enviada aos motoboys online (simulação)." : `Pedido ${o.code}: ${stages[o.stage]}.`);
    renderOrders();
  }));
  document.querySelectorAll("[data-refuse]").forEach((b) => b.addEventListener("click", () => {
    const [o] = orders.splice(+b.dataset.refuse, 1);
    toast(`Pedido ${o.code} recusado. No produto, o cliente recebe o motivo no WhatsApp.`);
    renderOrders();
  }));
}

function renderMerchantCatalog() {
  $("#merchant-catalog").innerHTML = products.map((p) => `
    <div class="merchant-item">
      <div class="product-thumb" style="background:linear-gradient(140deg,hsl(${p.hue} 72% 46%),hsl(${p.hue + 28} 78% 58%))" aria-hidden="true">${esc(p.initials)}</div>
      <span class="grow"><strong>${esc(p.name)}</strong><small>${esc(p.cat)} · ${money(p.price)}</small></span>
      <label class="toggle-row">
        <input type="checkbox" data-avail="${p.id}" aria-label="Disponibilidade de ${esc(p.name)}" ${p.available ? "checked" : ""}><span class="toggle" aria-hidden="true"></span>
      </label>
    </div>`).join("");
  document.querySelectorAll("[data-avail]").forEach((c) => c.addEventListener("change", () => {
    const p = products.find((x) => String(x.id) === c.dataset.avail);
    p.available = c.checked;
    toast(`${p.name} ${p.available ? "voltou ao cardápio" : "foi pausado no cardápio"}.`);
    renderCatalog();
  }));
}

const importSamples = {
  planilha: [["Suco detox 500 ml", "Bebidas", "12,00"], ["Escondidinho de frango", "Marmitas", "24,90"], ["Bolo de cenoura (fatia)", "Sobremesas", "8,50"]],
  foto: [["Marmita de domingo", "Marmitas", "27,90"], ["Vitamina de banana", "Bebidas", "11,00"]],
  link: [["Combo casal", "Combos", "49,90"], ["Salada caesar", "Lanches", "19,90"]],
};
function showImport(kind) {
  const rows = importSamples[kind];
  const label = { planilha: "planilha de exemplo", foto: "foto do cardápio (leitura simulada)", link: "link da loja (leitura simulada)" }[kind];
  $("#import-preview").hidden = false;
  $("#import-preview").innerHTML = `
    <p class="fine">Prévia da importação por ${label}. Confira nomes e preços — nada entra sem a sua confirmação.</p>
    <table class="import-table"><thead><tr><th>Produto</th><th>Categoria</th><th>Preço (R$)</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td><input value="${esc(r[0])}" aria-label="Nome do produto"></td><td><input value="${esc(r[1])}" aria-label="Categoria"></td><td class="price"><input value="${esc(r[2])}" inputmode="decimal" aria-label="Preço"></td></tr>`).join("")}</tbody></table>
    <div class="order-actions">
      <button class="btn-primary" id="import-confirm" type="button" style="width:auto;padding:13px 22px">Confirmar importação</button>
      <button class="btn-ghost" id="import-cancel" type="button">Cancelar</button>
    </div>`;
  $("#import-cancel").addEventListener("click", () => { $("#import-preview").hidden = true; });
  $("#import-confirm").addEventListener("click", () => {
    const rows = [...document.querySelectorAll("#import-preview tbody tr")].map((tr) => {
      const [name, cat, price] = [...tr.querySelectorAll("input")].map((i) => i.value.trim());
      const value = parseFloat(price.includes(",") ? price.replace(/\./g, "").replace(",", ".") : price);
      return { name, cat, value };
    });
    const seen = new Set(products.map((p) => norm(p.name)));
    const problems = rows.filter((r) => !r.name || !(r.value > 0) || seen.has(norm(r.name)) || (seen.add(norm(r.name)), false));
    if (problems.length) { toast("Confira a prévia: há item sem nome, preço inválido ou produto duplicado. Nada foi importado."); return; }
    rows.forEach(({ name, cat, value }) => {
      products.push({ id: nextId++, cat: cat || "Outros", name, desc: "Item importado — edite a descrição.", price: value, available: true, hue: 210, initials: name.slice(0, 2).toUpperCase() });
    });
    $("#import-preview").hidden = true;
    renderChips(); renderCatalog(); renderMerchantCatalog();
    toast("Cardápio importado para o rascunho da loja (simulação).");
  });
}

/* ---------- Ligações ---------- */
function setView(merchant) {
  $("#view-cliente").hidden = merchant;
  $("#view-lojista").hidden = !merchant;
  $("#tab-cliente").classList.toggle("active", !merchant);
  $("#tab-lojista").classList.toggle("active", merchant);
  $("#tab-cliente").setAttribute("aria-pressed", String(!merchant));
  $("#tab-lojista").setAttribute("aria-pressed", String(merchant));
  $("#cart-bar").hidden = merchant || cartTotals().count === 0;
  window.scrollTo({ top: 0 });
}
$("#tab-cliente").addEventListener("click", () => setView(false));
$("#tab-lojista").addEventListener("click", () => setView(true));
$("#search").addEventListener("input", renderCatalog);
$("#cart-bar").addEventListener("click", () => openSheet("cart"));
$("#sheet-close").addEventListener("click", closeSheet);
$("#sheet-backdrop").addEventListener("click", closeSheet);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#checkout").hidden) closeSheet(); });
$("#bairro").addEventListener("change", renderCart);
$("#delivery-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!storeOpen) { toast(mode === "real" ? "A loja não está recebendo pedidos agora." : "A loja está pausada e não está recebendo pedidos agora."); return; }
  if (cartTotals().count === 0) { toast("Adicione pelo menos um item."); return; }
  if (mode === "real") { createRealOrder(e.target); return; }
  $("#pix-amount").textContent = money(cartTotals().total);
  openSheet("pix");
});
$("#pix-copy-btn").addEventListener("click", async () => {
  const label = mode === "real" ? "Pix copia-e-cola" : "Código de demonstração";
  try { await navigator.clipboard.writeText($("#pix-code").value); toast(`${label} copiado. Cole no app do seu banco.`); }
  catch { $("#pix-code").select(); toast(`Selecione e copie: ${label}.`); }
});
$("#paid-btn").addEventListener("click", () => {
  if (mode === "real") { reportRealPaid(); return; }
  trackStep = 0; renderTimeline(); openSheet("track");
  toast("A loja foi avisada para conferir o Pix (simulação).");
});
$("#track-advance").addEventListener("click", () => {
  if (mode === "real") { refreshRealStatus(); return; }
  trackStep = Math.min(4, trackStep + 1); renderTimeline();
});
$("#copy-link").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText("https://expressentregas.com.br/loja/sabor-da-lu"); toast("Link de exemplo copiado."); }
  catch { toast("Link de exemplo: expressentregas.com.br/loja/sabor-da-lu"); }
});
document.querySelectorAll("[data-hours]").forEach((i) => i.addEventListener("change", () => toast("Horário atualizado no rascunho (simulação).")));
$("#add-product").addEventListener("click", () => {
  products.push({ id: nextId++, cat: "Novidades", name: "Novo produto (edite)", desc: "Descreva o item para o cliente.", price: 10, available: true, hue: 265, initials: "NP" });
  renderChips(); renderCatalog(); renderMerchantCatalog();
  toast("Produto criado no rascunho. No produto, você edita nome, foto e preço.");
});
document.querySelectorAll("[data-import]").forEach((b) => b.addEventListener("click", () => showImport(b.dataset.import)));
$("#store-open").addEventListener("change", (e) => {
  if (mode === "real") return; // visão do lojista é só da demonstração
  storeOpen = e.target.checked;
  const badge = $("#store-status");
  badge.textContent = storeOpen ? "Aberta agora" : "Pausada";
  badge.classList.toggle("closed", !storeOpen);
  renderCatalog();
  toast(storeOpen ? "Loja reaberta para pedidos." : "Loja pausada: clientes veem o aviso e não conseguem pedir.");
});
$("#pix-test").addEventListener("click", () => {
  $("#pix-test-result").textContent = "Simulação: código de R$ 0,01 gerado para a chave da loja. No produto, você confirma se caiu na conta certa antes de abrir.";
});


/* ---------- Loja real (Function `shop`) ---------- */
const Modo = window.LojaModo;
let callShop = null;

function showNotice(text) {
  const n = $("#real-notice");
  n.textContent = text || "";
  n.hidden = !text;
}

/* Mesmo padrão do painel (www/index.html): config pública em
 * ../firebase-config.js (window.EXPRESS_FIREBASE_CONFIG, sem segredo) e
 * bundle em ../vendor/firebase.bundle.js (window.ExpressFirebase),
 * httpsCallable na região southamerica-east1. Só inicializa com slug. */
function initShopCallable() {
  const config = window.EXPRESS_FIREBASE_CONFIG || {};
  const fb = window.ExpressFirebase;
  if (!config.apiKey || !fb?.initializeApp || !fb?.getFunctions || !fb?.httpsCallable) return null;
  const localEmulator = config.useEmulators === true &&
    ["localhost", "127.0.0.1"].includes(location.hostname) &&
    String(config.projectId || "").startsWith("demo-express-entregas");
  if (config.projectId !== "express-entregas-2-testes" && !localEmulator) return null;
  const app = fb.initializeApp(config);
  const functions = fb.getFunctions(app, "southamerica-east1");
  if (localEmulator && fb.connectFunctionsEmulator) {
    fb.connectFunctionsEmulator(functions, "127.0.0.1", 5001);
  }
  const callable = fb.httpsCallable(functions, "shop", { timeout: 20000 });
  return async (action, input) => (await callable({ action, input })).data;
}

function applyRealStore(store) {
  mode = "real";
  realStore = store;
  storeOpen = store.acceptingOrders === true;
  products = Modo.mapCatalog(store);
  cart.clear();
  activeCat = "Tudo";
  document.title = `${store.name} — peça pelo link da loja`;
  $("#demo-banner").hidden = true; // banner some só no modo loja real
  $("#view-switch").hidden = true;
  $("#view-lojista").hidden = true;
  $("#view-cliente").hidden = false;
  showNotice("");
  $("#store-name").textContent = store.name;
  const badge = $("#store-status");
  badge.textContent = Modo.acceptingLabel(store);
  badge.classList.toggle("closed", !storeOpen);
  $("#store-sub").textContent = store.description || "Peça direto da loja, com entrega Express.";
  const logo = $("#store-logo");
  if (/^https:\/\//.test(store.logoUrl || "")) {
    logo.innerHTML = `<img src="${esc(store.logoUrl)}" alt="">`;
  } else {
    logo.textContent = String(store.name || "LO").slice(0, 2).toUpperCase();
  }
  const fees = (store.areas || []).map((a) => a.deliveryFeeCents).filter(Number.isFinite);
  const facts = [];
  if (store.prepMinutes) facts.push(`<li><strong>${esc(store.prepMinutes)} min</strong><span>preparo estimado</span></li>`);
  if (fees.length) facts.push(`<li><strong>a partir de ${money(Math.min(...fees) / 100)}</strong><span>entrega, conforme a área</span></li>`);
  if (store.minOrderCents > 0) facts.push(`<li><strong>${money(store.minOrderCents / 100)}</strong><span>pedido mínimo (produtos)</span></li>`);
  facts.push("<li><strong>Pix direto</strong><span>para a loja</span></li>");
  $("#store-facts").innerHTML = facts.join("");
  const hours = Modo.hoursSummary(store.hours);
  const areasText = (store.areas || [])
    .map((a) => `${a.zone}: ${money((a.deliveryFeeCents || 0) / 100)}`).join(" · ");
  $("#hero-note").textContent = [
    areasText ? `Entrega — ${areasText}.` : "",
    hours ? `Horários: ${hours}.` : "",
    "Valores exibidos são prévia; o total que vale é o confirmado ao criar o pedido.",
  ].filter(Boolean).join(" ");
  $("#how-note").textContent =
    `Você compra direto de ${store.name}: quem vende e recebe o Pix é a loja. A Express organiza a entrega.`;
  $("#footer-line").innerHTML =
    `<strong>Express Entregas</strong> · Aracruz, ES · loja ${esc(store.name)} pelo link próprio.`;
  // Áreas/taxas vêm do servidor; bairro continua texto livre do cliente.
  $("#bairro-label").textContent = "Área de entrega";
  $("#bairro-nome-wrap").hidden = false;
  $("#bairro-nome").required = true;
  $("#bairro").innerHTML = (store.areas || []).map((a) =>
    `<option value="${esc(a.zone)}" data-fee-cents="${Number(a.deliveryFeeCents) || 0}">${esc(a.zone)} — ${money((a.deliveryFeeCents || 0) / 100)}</option>`).join("");
  $("#bairro-fine").textContent =
    "Informe o nome do bairro e a área correspondente. Se a loja não entregar aí, o pedido não é criado e nada é cobrado.";
  renderChips(); renderCatalog();
}

async function loadRealStore(slug) {
  showNotice("Carregando a loja…");
  try {
    callShop = initShopCallable();
    if (!callShop) throw Object.assign(new Error("config"), { code: "functions/unavailable" });
    const store = await callShop("getStorefront", { slug });
    if (!store?.name) throw Object.assign(new Error("vazia"), { code: "functions/not-found" });
    applyRealStore(store);
  } catch (error) {
    // Degradação segura: continua a demonstração identificada, com aviso.
    console.warn("Loja real indisponível; mostrando demonstração.", error?.code || error);
    mode = "demo"; realStore = null; callShop = null;
    showNotice(Modo.fallbackNotice(error));
  }
}

function newRequestId() {
  if (window.crypto?.randomUUID) return `loja-${window.crypto.randomUUID()}`;
  return `loja-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

async function createRealOrder(formEl) {
  const data = new FormData(formEl);
  const form = {
    nome: String(data.get("nome") || ""), telefone: String(data.get("telefone") || ""),
    rua: String(data.get("rua") || ""), numero: String(data.get("numero") || ""),
    complemento: String(data.get("complemento") || ""), referencia: String(data.get("referencia") || ""),
    bairroNome: String(data.get("bairroNome") || ""), zona: $("#bairro").value,
    observacao: String(data.get("observacao") || ""),
  };
  if (!form.bairroNome.trim()) { toast("Informe o nome do bairro."); $("#bairro-nome").focus(); return; }
  const slug = Modo.slugFromUrl(location.search, location.pathname);
  const sansId = Modo.buildCreateOrderInput({ slug, requestId: "", cart, form });
  lastRequest = Modo.requestIdFor(sansId, lastRequest, newRequestId);
  const input = { ...sansId, requestId: lastRequest.requestId };
  const submit = $("#checkout-submit");
  submit.disabled = true; submit.textContent = "Criando pedido…";
  try {
    const order = await callShop("createOrder", input);
    if (!order?.code || !order?.pix?.brCode) {
      toast(order?.message || "O pedido não pôde ser criado agora. Nada foi cobrado.");
      return;
    }
    realOrder = { code: order.code, phone: input.customer.phone };
    $("#pix-receiver").textContent = order.pix.receiverName || realStore.name;
    $("#pix-intro").firstChild.textContent = "Pague direto para ";
    $("#qr-demo").hidden = true; // sem lib de QR no projeto: copia-e-cola, sem CDN
    $("#pix-copy-label").textContent = "Pix copia-e-cola da loja";
    $("#pix-code").value = order.pix.brCode;
    $("#pix-amount").textContent = money((order.pix.amountCents ?? order.totalCents) / 100);
    $("#pix-fine").textContent =
      `Pedido ${order.code}. Abra o app do seu banco, escolha Pix copia-e-cola, confira o recebedor (${order.pix.receiverName || realStore.name}) e o valor antes de confirmar. Quem recebe é a loja, não a Express. Depois toque em "Já paguei": a loja confere no banco dela antes de preparar.`;
    openSheet("pix");
  } catch (error) {
    // Erro do servidor/rede: nenhum pedido fingido; retry reusa o requestId.
    console.warn("createOrder falhou.", error?.code || error);
    toast(error?.message || "Não foi possível criar o pedido agora. Confira os dados e tente de novo — nada foi cobrado.");
  } finally {
    submit.disabled = false; submit.textContent = "Continuar para o Pix";
  }
}

function showRealTrack(order) {
  trackStep = Modo.statusStep(order);
  $("#order-code").textContent = order.code;
  $("#order-code-suffix").textContent = "";
  const msg = $("#track-message");
  msg.textContent = order.message || "";
  msg.hidden = !order.message;
  renderTimeline();
  const advance = $("#track-advance");
  advance.disabled = Modo.isTerminal(order);
  advance.textContent = Modo.isTerminal(order) ? "Pedido encerrado" : "Atualizar status";
  openSheet("track");
  if (trackTimer) clearInterval(trackTimer);
  if (!Modo.isTerminal(order)) {
    trackTimer = setInterval(refreshRealStatus, 15000);
  }
}

async function refreshRealStatus() {
  if (!realOrder || !callShop) return;
  try {
    const order = await callShop("orderStatus", realOrder);
    if (!$("#checkout").hidden) showRealTrack(order);
  } catch (error) {
    console.warn("orderStatus falhou.", error?.code || error);
    toast("Não foi possível atualizar o status agora. Tente de novo em instantes.");
  }
}

async function reportRealPaid() {
  if (!realOrder || !callShop) return;
  const btn = $("#paid-btn");
  btn.disabled = true;
  try {
    const order = await callShop("reportPaid", realOrder);
    toast("A loja foi avisada para conferir o Pix na conta dela.");
    showRealTrack(order);
  } catch (error) {
    console.warn("reportPaid falhou.", error?.code || error);
    toast(error?.message || "Não foi possível avisar a loja agora. Guarde o código do pedido e tente de novo.");
  } finally {
    btn.disabled = false;
  }
}

renderChips(); renderCatalog(); renderOrders(); renderMerchantCatalog(); renderTimeline();
/* Sem slug: fica a demonstração, sem tocar na rede. Com slug: tenta a
 * loja real e degrada para a demonstração identificada se não der. */
const lojaSlug = Modo.slugFromUrl(location.search, location.pathname);
if (lojaSlug) loadRealStore(lojaSlug);

