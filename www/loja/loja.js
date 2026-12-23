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

/* Grupos de montagem do açaí de exemplo (mesmo modelo do backend shop:
 * tamanho escolha 1 obrigatório; cobertura/frutas/complementos até N,
 * grátis ou com adicional). */
const acaiGroupsDemo = () => ([
  { id: "tamanho", name: "Tamanho", min: 1, max: 1, options: [
    { id: "300ml", name: "300 ml", price: 0, available: true },
    { id: "500ml", name: "500 ml", price: 5, available: true },
    { id: "700ml", name: "700 ml", price: 9, available: true },
  ] },
  { id: "cobertura", name: "Cobertura", min: 0, max: 2, options: [
    { id: "leite-ninho", name: "Leite ninho", price: 0, available: true },
    { id: "leite-condensado", name: "Leite condensado", price: 0, available: true },
    { id: "nutella", name: "Nutella", price: 4, available: true },
    { id: "ovomaltine", name: "Ovomaltine", price: 3.5, available: true },
  ] },
  { id: "frutas", name: "Frutas", min: 0, max: 3, options: [
    { id: "banana", name: "Banana", price: 0, available: true },
    { id: "morango", name: "Morango", price: 3, available: true },
    { id: "kiwi", name: "Kiwi", price: 3, available: false },
    { id: "manga", name: "Manga", price: 0, available: true },
  ] },
  { id: "complementos", name: "Complementos", min: 0, max: 3, options: [
    { id: "granola", name: "Granola", price: 0, available: true },
    { id: "pacoca", name: "Paçoca", price: 2, available: true },
    { id: "amendoim", name: "Amendoim", price: 0, available: true },
    { id: "confete", name: "Confete", price: 2.5, available: true },
  ] },
]);

let products = [
  { id: 8, cat: "Açaí", name: "Açaí montável", desc: "Monte do seu jeito: tamanho, cobertura, frutas e complementos. Exemplo.", price: 18, available: true, hue: 275, initials: "AÇ", optionGroups: acaiGroupsDemo() },
  { id: 1, cat: "Marmitas", name: "Marmita executiva", desc: "Arroz, feijão, frango grelhado, legumes e salada. Serve 1 pessoa.", price: 22.9, available: true, hue: 8, initials: "ME" },
  { id: 2, cat: "Marmitas", name: "Marmita fit", desc: "Arroz integral, tilápia, brócolis e purê de abóbora.", price: 26.9, available: true, hue: 145, initials: "MF" },
  { id: 3, cat: "Lanches", name: "Sanduíche natural", desc: "Frango desfiado, cenoura, alface e maionese da casa no pão integral.", price: 14.5, available: true, hue: 36, initials: "SN" },
  { id: 4, cat: "Lanches", name: "Tapioca de queijo e presunto", desc: "Massa fina, queijo minas, presunto e orégano.", price: 16.0, available: true, hue: 48, initials: "TQ" },
  { id: 5, cat: "Bebidas", name: "Suco natural 500 ml", desc: "Laranja, maracujá ou abacaxi com hortelã, feito na hora.", price: 10.0, available: true, hue: 24, initials: "SU" },
  { id: 6, cat: "Bebidas", name: "Água mineral 500 ml", desc: "Com ou sem gás.", price: 4.0, available: false, hue: 200, initials: "AG" },
  { id: 7, cat: "Sobremesas", name: "Pudim de leite", desc: "Fatia generosa com calda de caramelo.", price: 9.9, available: true, hue: 32, initials: "PU" },
];
let nextId = 100;
let cart = []; // linhas { lineId, productId, qty, options:[{groupId,optionId}], note }
let nextLineId = 1;
let mode = "demo"; // "demo" | "real" — só vira "real" após getStorefront OK
let realStore = null;
let realOrder = null; // { code, phone } do pedido real criado
let lastRequest = null; // { fingerprint, requestId } p/ retry idempotente
let trackTimer = null;
let activeCat = "Tudo";
let storeOpen = true;

let orders = [
  { code: "EXP-LOJA-1043", client: "Juliana · Centro", items: "1× Açaí montável [500 ml, Nutella, Banana, Morango, Granola]", total: 38.0, status: "Aguardando Pix", stage: 0 },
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

/* ---------- Sacola por linhas (montagens diferentes = linhas diferentes) ---------- */
const productById = (id) => products.find((x) => String(x.id) === String(id));
const hasOptions = (p) => Array.isArray(p?.optionGroups) && p.optionGroups.length > 0;
function lineOptionsDetail(line) {
  const p = productById(line.productId);
  if (!p) return [];
  return (line.options || []).map((sel) => {
    const group = (p.optionGroups || []).find((g) => g.id === sel.groupId);
    const option = group?.options.find((o) => o.id === sel.optionId);
    return option ? { groupName: group.name, name: option.name, price: option.price || 0 } : null;
  }).filter(Boolean);
}
const lineUnitPrice = (line) => {
  const p = productById(line.productId);
  return p ? p.price + lineOptionsDetail(line).reduce((sum, o) => sum + o.price, 0) : 0;
};
const cartCount = () => cart.reduce((sum, line) => sum + line.qty, 0);
const productCartQty = (id) => cart.filter((l) => String(l.productId) === String(id))
  .reduce((sum, l) => sum + l.qty, 0);

/* ---------- Cliente ---------- */
function categories() { return ["Tudo", ...new Set(products.map((p) => p.cat))]; }

function renderChips() {
  $("#chips").innerHTML = categories().map((c) =>
    `<button type="button" class="chip ${c === activeCat ? "active" : ""}" data-cat="${esc(c)}" aria-pressed="${c === activeCat}">${esc(c)}</button>`).join("");
  document.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => { activeCat = b.dataset.cat; renderChips(); renderCatalog(); }));
}

function qtyControl(p) {
  if (!p.available) return `<button class="add-btn" disabled>Indisponível</button>`;
  if (!storeOpen) return `<button class="add-btn" disabled>${esc(mode === "real" ? window.LojaModo.acceptingLabel(realStore) : "Loja pausada")}</button>`;
  if (hasOptions(p)) {
    const q = productCartQty(p.id);
    return `<button class="add-btn" data-build="${p.id}">${q ? `Montar outro (${q} na sacola)` : "Montar"}</button>`;
  }
  const line = cart.find((l) => String(l.productId) === String(p.id) && !l.options?.length);
  const q = line?.qty || 0;
  if (q === 0) return `<button class="add-btn" data-add="${p.id}">Adicionar</button>`;
  return `<span class="qty"><button data-dec="${p.id}" aria-label="Diminuir ${esc(p.name)}">−</button><strong>${q}</strong><button data-add="${p.id}" aria-label="Aumentar ${esc(p.name)}">+</button></span>`;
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
          <span class="product-price">${hasOptions(p) ? `a partir de ${money(p.price)}` : money(p.price)}</span>${qtyControl(p)}</div>
        <div class="product-thumb" style="background:linear-gradient(140deg,hsl(${p.hue} 72% 46%),hsl(${p.hue + 28} 78% 58%))" aria-hidden="true">${p.photoUrl ? `<img src="${esc(p.photoUrl)}" alt="" loading="lazy">` : esc(p.initials)}</div>
      </article>`).join("")}</div>`).join("");
  $("#catalog-empty").hidden = visible.length > 0;
  document.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => changeQty(b.dataset.add, 1)));
  document.querySelectorAll("[data-dec]").forEach((b) => b.addEventListener("click", () => changeQty(b.dataset.dec, -1)));
  document.querySelectorAll("[data-build]").forEach((b) => b.addEventListener("click", () => openBuilder(b.dataset.build)));
  renderCartBar();
}

function changeQty(id, delta) {
  id = String(id);
  let line = cart.find((l) => String(l.productId) === id && !l.options?.length);
  if (!line && delta > 0) {
    line = { lineId: nextLineId++, productId: id, qty: 0, options: [], note: "" };
    cart.push(line);
  }
  if (line) {
    line.qty += delta;
    if (line.qty <= 0) cart = cart.filter((l) => l !== line);
  }
  renderCatalog();
  if (!$("#checkout").hidden && !$("#step-cart").hidden) renderCart();
}

function cartTotals() {
  let count = 0, subtotal = 0;
  cart.forEach((line) => { count += line.qty; subtotal += line.qty * lineUnitPrice(line); });
  const area = $("#bairro").selectedOptions[0];
  // Taxa sempre vinda do servidor (data-fee-cents), nunca de lista fixa.
  const delivery = area?.dataset.feeCents !== undefined
    ? Number(area.dataset.feeCents) / 100 : 0;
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
  const items = cart.map((line) => ({ line, p: productById(line.productId) })).filter((x) => x.p);
  $("#cart-items").innerHTML = items.length
    ? items.map(({ line, p }) => {
        const choices = lineOptionsDetail(line)
          .map((o) => `${esc(o.name)}${o.price ? ` (+${money(o.price)})` : ""}`).join(", ");
        return `<li class="cart-line">
          <div class="cart-line-head"><span>${line.qty}× ${esc(p.name)}</span><strong>${money(line.qty * lineUnitPrice(line))}</strong></div>
          ${choices ? `<p class="choices">${choices}</p>` : ""}
          ${line.note ? `<p class="choices">Obs.: ${esc(line.note)}</p>` : ""}
          <div class="cart-line-actions">
            <span class="qty"><button type="button" data-line-dec="${line.lineId}" aria-label="Diminuir">−</button><strong>${line.qty}</strong><button type="button" data-line-inc="${line.lineId}" aria-label="Aumentar">+</button></span>
            ${hasOptions(p) ? `<button type="button" class="link-btn" data-line-edit="${line.lineId}">Editar montagem</button>` : ""}
            <button type="button" class="link-btn" data-line-remove="${line.lineId}">Remover</button>
          </div></li>`;
      }).join("")
    : "<li>Sua sacola está vazia.</li>";
  document.querySelectorAll("[data-line-inc]").forEach((b) => b.addEventListener("click", () => changeLineQty(+b.dataset.lineInc, 1)));
  document.querySelectorAll("[data-line-dec]").forEach((b) => b.addEventListener("click", () => changeLineQty(+b.dataset.lineDec, -1)));
  document.querySelectorAll("[data-line-remove]").forEach((b) => b.addEventListener("click", () => {
    cart = cart.filter((l) => l.lineId !== +b.dataset.lineRemove);
    renderCatalog(); renderCart();
  }));
  document.querySelectorAll("[data-line-edit]").forEach((b) => b.addEventListener("click", () => {
    const line = cart.find((l) => l.lineId === +b.dataset.lineEdit);
    if (line) openBuilder(line.productId, line);
  }));
  const t = cartTotals();
  $("#tot-products").textContent = money(t.subtotal);
  $("#tot-delivery").textContent = money(t.delivery);
  $("#tot-grand").textContent = money(t.total);
}

function changeLineQty(lineId, delta) {
  const line = cart.find((l) => l.lineId === lineId);
  if (!line) return;
  line.qty += delta;
  if (line.qty <= 0) cart = cart.filter((l) => l !== line);
  renderCatalog(); renderCart();
}

/* ---------- Montagem do produto (padrão Aiboo/iFood) ---------- */
let builder = null; // { product, selections: Map groupId->Set optionId, qty, editingLineId }
function openBuilder(productId, editLine = null) {
  const p = productById(productId);
  if (!p || !hasOptions(p)) return;
  const selections = new Map(p.optionGroups.map((g) => [g.id, new Set()]));
  if (editLine) {
    (editLine.options || []).forEach((sel) => selections.get(sel.groupId)?.add(sel.optionId));
  }
  builder = { product: p, selections, qty: editLine?.qty || 1, editingLineId: editLine?.lineId || null };
  $("#builder-title").textContent = editLine ? "Editar montagem" : `Montar ${p.name}`;
  $("#builder-name").textContent = p.name;
  $("#builder-desc").textContent = p.desc || "";
  $("#builder-base").textContent = `a partir de ${money(p.price)}`;
  const thumb = $("#builder-thumb");
  thumb.style.background = `linear-gradient(140deg,hsl(${p.hue} 72% 46%),hsl(${p.hue + 28} 78% 58%))`;
  thumb.innerHTML = p.photoUrl ? `<img src="${esc(p.photoUrl)}" alt="">` : esc(p.initials);
  $("#builder-note").value = editLine?.note || "";
  $("#sheet-backdrop").hidden = false;
  $("#builder").hidden = false;
  renderBuilder();
  $("#builder-close").focus();
}
function closeBuilder() {
  $("#builder").hidden = true;
  if ($("#checkout").hidden) $("#sheet-backdrop").hidden = true;
  builder = null;
}
function builderUnitPrice() {
  if (!builder) return 0;
  let total = builder.product.price;
  builder.product.optionGroups.forEach((g) => {
    builder.selections.get(g.id)?.forEach((optionId) => {
      total += g.options.find((o) => o.id === optionId)?.price || 0;
    });
  });
  return total;
}
function builderMissing() {
  if (!builder) return [];
  return builder.product.optionGroups
    .filter((g) => (builder.selections.get(g.id)?.size || 0) < (g.min || 0))
    .map((g) => g.name);
}
function renderBuilder() {
  if (!builder) return;
  const p = builder.product;
  $("#builder-groups").innerHTML = p.optionGroups.map((g) => {
    const chosen = builder.selections.get(g.id) || new Set();
    const rule = g.max === 1 ? "Escolha 1" : `Escolha até ${g.max}`;
    const count = g.max > 1 ? ` · ${chosen.size}/${g.max}` : "";
    return `<section class="option-group" aria-label="${esc(g.name)}">
      <div class="option-group-head"><h4>${esc(g.name)}</h4>
        <span class="option-rule">${rule}${count} ${g.min > 0 ? '<span class="req">obrigatório</span>' : ""}</span></div>
      ${g.options.map((o) => {
        const selected = chosen.has(o.id);
        const full = !selected && chosen.size >= g.max && g.max > 1;
        const disabled = o.available === false || full;
        return `<button type="button" class="option-row ${selected ? "selected" : ""}"
            data-group="${esc(g.id)}" data-option="${esc(o.id)}"
            aria-pressed="${selected}" ${disabled ? "disabled" : ""}>
          <span class="grow">${esc(o.name)}${o.available === false ? "<small>Acabou</small>" : ""}</span>
          <span class="option-price ${o.price ? "" : "free"}">${o.price ? `+ ${money(o.price)}` : "Grátis"}</span>
          <span class="option-mark ${g.max === 1 ? "radio" : "check"}" aria-hidden="true">${selected ? "✓" : ""}</span>
        </button>`;
      }).join("")}
    </section>`;
  }).join("");
  document.querySelectorAll(".option-row").forEach((b) => b.addEventListener("click", () => {
    const group = p.optionGroups.find((g) => g.id === b.dataset.group);
    const chosen = builder.selections.get(group.id);
    if (group.max === 1) {
      chosen.clear(); chosen.add(b.dataset.option);
    } else if (chosen.has(b.dataset.option)) {
      chosen.delete(b.dataset.option);
    } else if (chosen.size < group.max) {
      chosen.add(b.dataset.option);
    }
    renderBuilder();
  }));
  $("#builder-qty").textContent = builder.qty;
  const missing = builderMissing();
  const add = $("#builder-add");
  add.disabled = missing.length > 0;
  add.textContent = `${builder.editingLineId ? "Salvar montagem" : "Adicionar"} · ${money(builderUnitPrice() * builder.qty)}`;
  $("#builder-hint").textContent = missing.length
    ? `Falta escolher: ${missing.join(", ")}.`
    : "Confira as escolhas e adicione à sacola.";
}
$("#builder-close").addEventListener("click", closeBuilder);
$("#builder-dec").addEventListener("click", () => { if (builder) { builder.qty = Math.max(1, builder.qty - 1); renderBuilder(); } });
$("#builder-inc").addEventListener("click", () => { if (builder) { builder.qty = Math.min(99, builder.qty + 1); renderBuilder(); } });
$("#builder-add").addEventListener("click", () => {
  if (!builder || builderMissing().length) return;
  const options = [];
  builder.selections.forEach((set, groupId) =>
    set.forEach((optionId) => options.push({ groupId, optionId })));
  const line = {
    lineId: builder.editingLineId || nextLineId++,
    productId: String(builder.product.id), qty: builder.qty,
    options, note: $("#builder-note").value.trim(),
  };
  if (builder.editingLineId) {
    cart = cart.map((l) => (l.lineId === line.lineId ? line : l));
  } else {
    cart.push(line);
  }
  const wasEditing = Boolean(builder.editingLineId);
  const productName = builder.product.name;
  closeBuilder();
  renderCatalog();
  if (!$("#checkout").hidden) renderCart();
  toast(wasEditing ? "Montagem atualizada na sacola." : `${line.qty}× ${productName} na sacola.`);
});

function openSheet(step) {
  $("#sheet-backdrop").hidden = false; $("#checkout").hidden = false;
  ["cart", "pix", "track"].forEach((s) => { $("#step-" + s).hidden = s !== step; });
  $("#sheet-title").textContent = step === "cart" ? "Sua sacola" : step === "pix" ? "Pagar com Pix" : "Acompanhar pedido";
  if (step === "cart") renderCart();
  $("#sheet-close").focus();
}
function closeSheet() {
  $("#sheet-backdrop").hidden = true; $("#checkout").hidden = true; $("#builder").hidden = true; builder = null;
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
      <span class="grow"><strong>${esc(p.name)}</strong><small>${esc(p.cat)} · ${hasOptions(p) ? `a partir de ${money(p.price)} · ${p.optionGroups.length} grupos de opções` : money(p.price)}</small></span>
      <button class="btn-ghost options-btn" type="button" data-options="${p.id}">Opções</button>
      <label class="toggle-row">
        <input type="checkbox" data-avail="${p.id}" aria-label="Disponibilidade de ${esc(p.name)}" ${p.available ? "checked" : ""}><span class="toggle" aria-hidden="true"></span>
      </label>
    </div>`).join("");
  document.querySelectorAll("[data-options]").forEach((b) => b.addEventListener("click", () => openOptionsEditor(b.dataset.options)));
  document.querySelectorAll("[data-avail]").forEach((c) => c.addEventListener("change", () => {
    const p = products.find((x) => String(x.id) === c.dataset.avail);
    p.available = c.checked;
    toast(`${p.name} ${p.available ? "voltou ao cardápio" : "foi pausado no cardápio"}.`);
    renderCatalog();
  }));
}


/* Editor de grupos de opções do lojista: tamanho/cobertura/frutas/
 * complementos, regra mínimo/máximo e adicional por opção. Salvar
 * reflete na hora na visão do cliente; no produto, grava pelo backend
 * (saveProduct com optionGroups, validado no servidor). */
let optionsDraft = null; // { productId, groups }
const slugId = (name, fallback) => norm(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || fallback;
function openOptionsEditor(productId) {
  const p = productById(productId);
  if (!p) return;
  optionsDraft = {
    productId: String(p.id),
    groups: structuredClone(p.optionGroups || []),
  };
  renderOptionsEditor();
  $("#options-editor").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function renderOptionsEditor() {
  const box = $("#options-editor");
  if (!optionsDraft) { box.hidden = true; box.innerHTML = ""; return; }
  const p = productById(optionsDraft.productId);
  box.hidden = false;
  box.className = "options-editor";
  box.innerHTML = `
    <h3>Opções de montagem — ${esc(p.name)}</h3>
    <p class="fine">Grupos que o cliente escolhe ao tocar no produto. Ex.: Tamanho (escolha 1, obrigatório), Cobertura (até 2), Frutas (até 3). Adicional pode ser R$ 0,00 (grátis).</p>
    ${optionsDraft.groups.map((g, gi) => `
    <div class="editor-group">
      <div class="editor-row">
        <input class="grow" data-g-name="${gi}" value="${esc(g.name)}" aria-label="Nome do grupo" placeholder="Nome do grupo">
        <label>Mín. <input class="small" type="number" min="0" max="20" data-g-min="${gi}" value="${g.min || 0}"></label>
        <label>Máx. <input class="small" type="number" min="1" max="20" data-g-max="${gi}" value="${g.max || 1}"></label>
        <button type="button" class="link-btn" data-g-remove="${gi}">Remover grupo</button>
      </div>
      ${g.options.map((o, oi) => `
      <div class="editor-row">
        <input class="grow" data-o-name="${gi}:${oi}" value="${esc(o.name)}" aria-label="Nome da opção" placeholder="Opção">
        <label>+ R$ <input class="small" inputmode="decimal" data-o-price="${gi}:${oi}" value="${String(o.price || 0).replace(".", ",")}"></label>
        <label><input type="checkbox" data-o-avail="${gi}:${oi}" ${o.available === false ? "" : "checked"}> disponível</label>
        <button type="button" class="link-btn" data-o-remove="${gi}:${oi}">Remover</button>
      </div>`).join("")}
      <button type="button" class="btn-ghost" data-o-add="${gi}">+ Opção</button>
    </div>`).join("")}
    <div class="order-actions">
      <button type="button" class="btn-soft" id="editor-add-group">+ Grupo de opções</button>
      <button type="button" class="btn-primary" id="editor-save" style="width:auto;padding:12px 20px">Salvar opções</button>
      <button type="button" class="btn-ghost" id="editor-cancel">Cancelar</button>
    </div>`;
  const sync = () => {
    optionsDraft.groups.forEach((g, gi) => {
      g.name = box.querySelector(`[data-g-name="${gi}"]`).value.trim();
      g.min = Math.max(0, Math.min(20, parseInt(box.querySelector(`[data-g-min="${gi}"]`).value, 10) || 0));
      g.max = Math.max(1, Math.min(20, parseInt(box.querySelector(`[data-g-max="${gi}"]`).value, 10) || 1));
      g.options.forEach((o, oi) => {
        o.name = box.querySelector(`[data-o-name="${gi}:${oi}"]`).value.trim();
        const raw = box.querySelector(`[data-o-price="${gi}:${oi}"]`).value.trim();
        o.price = parseFloat(raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw) || 0;
        o.available = box.querySelector(`[data-o-avail="${gi}:${oi}"]`).checked;
      });
    });
  };
  box.querySelector("#editor-add-group").addEventListener("click", () => {
    sync();
    optionsDraft.groups.push({ id: `grupo-${Date.now().toString(36)}`, name: "Novo grupo", min: 0, max: 1,
      options: [{ id: `opcao-${Date.now().toString(36)}`, name: "Nova opção", price: 0, available: true }] });
    renderOptionsEditor();
  });
  box.querySelectorAll("[data-g-remove]").forEach((b) => b.addEventListener("click", () => {
    sync(); optionsDraft.groups.splice(+b.dataset.gRemove, 1); renderOptionsEditor();
  }));
  box.querySelectorAll("[data-o-add]").forEach((b) => b.addEventListener("click", () => {
    sync();
    optionsDraft.groups[+b.dataset.oAdd].options.push(
      { id: `opcao-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: "Nova opção", price: 0, available: true });
    renderOptionsEditor();
  }));
  box.querySelectorAll("[data-o-remove]").forEach((b) => b.addEventListener("click", () => {
    sync();
    const [gi, oi] = b.dataset.oRemove.split(":").map(Number);
    optionsDraft.groups[gi].options.splice(oi, 1); renderOptionsEditor();
  }));
  box.querySelector("#editor-cancel").addEventListener("click", () => { optionsDraft = null; renderOptionsEditor(); });
  box.querySelector("#editor-save").addEventListener("click", () => {
    sync();
    const problems = [];
    const groupIds = new Set();
    optionsDraft.groups.forEach((g) => {
      if (!g.name) problems.push("grupo sem nome");
      if (g.max < g.min) problems.push(`"${g.name}": máximo menor que o mínimo`);
      if (!g.options.length) problems.push(`"${g.name}" sem opções`);
      if (g.options.some((o) => !o.name || !(o.price >= 0))) problems.push(`"${g.name}" com opção sem nome ou preço inválido`);
      g.id = slugId(g.name, g.id);
      if (groupIds.has(g.id)) g.id = `${g.id}-${Math.random().toString(36).slice(2, 6)}`;
      groupIds.add(g.id);
      const optionIds = new Set();
      g.options.forEach((o) => {
        o.id = slugId(o.name, o.id);
        if (optionIds.has(o.id)) o.id = `${o.id}-${Math.random().toString(36).slice(2, 6)}`;
        optionIds.add(o.id);
      });
    });
    if (problems.length) { toast(`Confira as opções: ${problems[0]}. Nada foi salvo.`); return; }
    p.optionGroups = structuredClone(optionsDraft.groups);
    optionsDraft = null; renderOptionsEditor();
    renderCatalog(); renderMerchantCatalog();
    toast(`Opções de ${p.name} salvas no rascunho. O cliente já vê a montagem nova.`);
  });
}

const importSamples = {
  planilha: [["Açaí montável 300 ml", "Açaí", "18,00", "opcoes"], ["Suco detox 500 ml", "Bebidas", "12,00"], ["Escondidinho de frango", "Marmitas", "24,90"]],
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
    <tbody>${rows.map((r) => `<tr><td><input value="${esc(r[0])}" aria-label="Nome do produto">${r[3] === "opcoes" ? ' <small>com opções de montagem (tamanho, cobertura, frutas, complementos)</small>' : ""}</td><td><input value="${esc(r[1])}" aria-label="Categoria"></td><td class="price"><input value="${esc(r[2])}" inputmode="decimal" aria-label="Preço"></td></tr>`).join("")}</tbody></table>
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
    rows.forEach(({ name, cat, value }, index) => {
      const withOptions = importSamples[kind][index]?.[3] === "opcoes";
      products.push({ id: nextId++, cat: cat || "Outros", name, desc: "Item importado — edite a descrição.", price: value, available: true, hue: 210, initials: name.slice(0, 2).toUpperCase(),
        ...(withOptions ? { optionGroups: acaiGroupsDemo() } : {}) });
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
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && (!$("#checkout").hidden || !$("#builder").hidden)) closeSheet(); });
$("#bairro").addEventListener("change", renderCart);
$("#delivery-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!storeOpen) { toast(mode === "real" ? "A loja não está recebendo pedidos agora." : "A loja está pausada e não está recebendo pedidos agora."); return; }
  if (cartTotals().count === 0) { toast("Adicione pelo menos um item."); return; }
  if (!$("#bairro").value) { toast("Escolha a região de entrega. Se as taxas não carregarem, tente de novo em instantes."); return; }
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
  products.push({ id: nextId++, cat: "Novidades", name: "Novo produto (edite)", desc: "Descreva o item para o cliente.", price: 10, available: true, hue: 265, initials: "NP", optionGroups: [] });
  toast("Produto criado. Use o botão Opções para montar grupos como tamanho e complementos.");
  renderChips(); renderCatalog(); renderMerchantCatalog();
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
 * httpsCallable na região southamerica-east1. */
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
  cart = [];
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
  applyZones(store.areas);
  $("#bairro-fine").textContent =
    "Informe o nome do bairro e a região correspondente. Se a loja não entregar aí, o pedido não é criado e nada é cobrado.";
  renderChips(); renderCatalog();
}

/* Seletor de região/taxas: sempre do servidor (deliveryZones ou áreas da
 * loja real). Nunca lista fixa no cliente — foi o erro da demonstração
 * (bairros incompletos e valores divergentes da tabela vigente). */
function applyZones(areas) {
  const list = (Array.isArray(areas) ? areas : [])
    .filter((a) => a && a.zone && Number.isFinite(Number(a.deliveryFeeCents)));
  $("#bairro-label").textContent = "Região de entrega";
  $("#bairro-nome-wrap").hidden = false;
  $("#bairro-nome").required = true;
  if (!list.length) {
    $("#bairro").innerHTML = '<option value="">Taxas indisponíveis agora</option>';
    $("#bairro-fine").textContent =
      "Não foi possível buscar as regiões e taxas vigentes no servidor. Nenhuma taxa é inventada aqui — tente de novo em instantes.";
    const fee = $("#hero-delivery-fee"); if (fee) fee.textContent = "—";
    renderCart();
    return false;
  }
  $("#bairro").innerHTML = list.map((a) =>
    `<option value="${esc(a.zone)}" data-fee-cents="${Number(a.deliveryFeeCents)}">${esc(a.zone)} — ${money(Number(a.deliveryFeeCents) / 100)}</option>`).join("");
  const sede = list.find((a) => /sede/i.test(a.zone)) || list[0];
  const fee = $("#hero-delivery-fee");
  if (fee) fee.textContent = money(Number(sede.deliveryFeeCents) / 100);
  renderCart();
  return true;
}

async function loadDemoZones() {
  try {
    callShop = callShop || initShopCallable();
    if (!callShop) throw Object.assign(new Error("config"), { code: "functions/unavailable" });
    const result = await callShop("deliveryZones", {});
    if (!applyZones(result?.areas)) throw new Error("sem zonas");
    $("#bairro-fine").textContent =
      "A loja é de exemplo, mas as regiões e taxas são as vigentes da Express em Aracruz, buscadas do servidor. Informe o nome do bairro e escolha a região correspondente.";
  } catch (error) {
    console.warn("deliveryZones indisponível.", error?.code || error);
    applyZones([]);
  }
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
    mode = "demo"; realStore = null;
    showNotice(Modo.fallbackNotice(error));
    loadDemoZones();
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
/* Com slug: tenta a loja real e degrada para a demonstração identificada
 * se não der. Sem slug: demonstração, mas regiões/taxas são buscadas do
 * servidor (deliveryZones) — nunca lista fixa no cliente. */
const lojaSlug = Modo.slugFromUrl(location.search, location.pathname);
if (lojaSlug) loadRealStore(lojaSlug); else loadDemoZones();

