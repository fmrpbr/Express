"use strict";
/* Loja própria Express — modos, degradável:
 * - Sem slug e sem login: tela de login; a demonstração identificada
 *   (dados de exemplo, sem Pix real) é escolha explícita.
 * - Sem slug e logado: dashboard direto na loja real da conta e visão
 *   do cliente sincronizada com ela (prévia do lojista) — ou estado
 *   vazio/checklist se a conta ainda não tem loja. Nunca exemplo.
 * - Loja real (?loja=<slug>, ou /loja/<slug> se o hosting entregar a
 *   página nesse caminho): catálogo/pedido/Pix via Function callable
 *   `shop` (contrato em docs/LOJA-PROPRIA-BACKEND.md). Loja pendente/
 *   bloqueada ou link inexistente têm tela própria; só backend
 *   indisponível/erro de rede volta para a demonstração identificada.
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
  { id: "combo:demo-combo-1", comboId: "demo-combo-1", isCombo: true, cat: "Combos e promoções", name: "Combo marmita + suco (exemplo)", desc: "1x Marmita executiva, 1x Suco natural 500 ml · preço fechado de exemplo.", price: 32.9, promoPrice: 27.9, promoDiscountCents: 500, promotion: { id: "demo-combo-1", name: "Combo marmita + suco (exemplo)", type: "combo", label: "Combo" }, available: true, featured: true, hue: 150, initials: "CB" },
  { id: 1, cat: "Marmitas", name: "Marmita executiva", desc: "Arroz, feijão, frango grelhado, legumes e salada. Serve 1 pessoa.", price: 22.9, promoPrice: 18.32, promoDiscountCents: 458, promotion: { id: "demo-promo-1", name: "20% na marmita (exemplo)", type: "discount", label: "20% OFF" }, available: true, hue: 8, initials: "ME" },
  { id: 2, cat: "Marmitas", name: "Marmita fit", desc: "Arroz integral, tilápia, brócolis e purê de abóbora.", price: 26.9, available: true, hue: 145, initials: "MF" },
  { id: 3, cat: "Lanches", name: "Sanduíche natural", desc: "Frango desfiado, cenoura, alface e maionese da casa no pão integral.", price: 14.5, available: true, hue: 36, initials: "SN" },
  { id: 4, cat: "Lanches", name: "Tapioca de queijo e presunto", desc: "Massa fina, queijo minas, presunto e orégano.", price: 16.0, available: true, hue: 48, initials: "TQ" },
  { id: 5, cat: "Bebidas", name: "Suco natural 500 ml", desc: "Laranja, maracujá ou abacaxi com hortelã, feito na hora.", price: 10.0, promotion: { id: "demo-promo-2", name: "Suco leve 3 pague 2 (exemplo)", type: "buy_x_pay_y", label: "Leve 3 pague 2", buyQty: 3, payQty: 2 }, available: true, hue: 24, initials: "SU" },
  { id: 6, cat: "Bebidas", name: "Água mineral 500 ml", desc: "Com ou sem gás.", price: 4.0, available: false, hue: 200, initials: "AG" },
  { id: 7, cat: "Sobremesas", name: "Pudim de leite", desc: "Fatia generosa com calda de caramelo.", price: 9.9, available: true, hue: 32, initials: "PU" },
];
let cart = []; // linhas { lineId, productId, qty, options:[{groupId,optionId}], note }
let nextLineId = 1;
let mode = "preview"; // "demo" | "real" (link público) | "preview" (logado/carregando, sem exemplo)
let realStore = null;
let realOrder = null; // { code, phone } do pedido real criado
let lastSeenNoticeId = null; // último aviso de status mostrado na tela
let lastRequest = null; // { fingerprint, requestId } p/ retry idempotente
let savedCustomer = null; // perfil consentido desta loja (token do aparelho)
let contactSaved = false; // nome/WhatsApp vieram do perfil: fora do checkout
let trackTimer = null;
let trackPolling = false; // verificação de status em andamento
let realPixProvider = null; // "mercadopago" (automático)
let activeCat = "Tudo";
let storeOpen = true;
let storeDeliveryDiscount = { type: "none", value: 0, minOrderCents: 0 };
/* Retirada/pagamento escolhidos no fechamento + última cotação do
 * servidor (quoteCart) para cupom/taxa exatos antes de fechar. */
let checkoutFulfillment = "delivery";
let pendingConsent = null; // aceite único do cadastro rápido, vai no pedido
let checkoutPaymentMethod = "pix";
let checkoutInstallments = 1;
let checkoutChangeForCents = 0;
let lastQuote = null; // { key, quote }
let quoteTimer = null;
let quotePendingKey = "";
let cardBrickController = null;
let merchantPreview = false; // prévia isolada do lojista (sem sair para a vitrine)
let mercadoPagoSdkPromise = null;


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
  if (!storeOpen) return `<button class="add-btn" disabled>${esc((mode === "real" || mode === "preview") ? window.LojaModo.acceptingLabel(realStore) : "Loja pausada")}</button>`;
  if (hasOptions(p)) {
    const q = productCartQty(p.id);
    return `<button class="add-btn" data-build="${p.id}">${q ? `Personalizar (${q} na sacola)` : "Personalizar"}</button>`;
  }
  const line = cart.find((l) => String(l.productId) === String(p.id) && !l.options?.length);
  const q = line?.qty || 0;
  if (q === 0) return `<button class="add-btn" data-add="${p.id}" aria-label="Adicionar item"><span aria-hidden="true">+</span> Adicionar</button>`;
  return `<span class="qty"><button data-dec="${p.id}" aria-label="Diminuir ${esc(p.name)}">−</button><strong>${q}</strong><button data-add="${p.id}" aria-label="Aumentar ${esc(p.name)}">+</button></span>`;
}

/* Demonstração identificada: aplica as promoções de exemplo ativas
 * na prévia do cliente (combo comprável, preço riscado, selo leve X
 * pague Y). Loja real recebe isso pronto do servidor. */
function applyDemoPromotions(mapped) {
  const promos = (dash?.promotions || []).filter((p) => p.active !== false);
  if (!promos.length) return mapped;
  const annotated = mapped.map((p) => {
    let out = p;
    for (const promo of promos) {
      const applies = promo.type !== "combo" && (promo.scope === "all" ||
        (promo.scope === "product" && String(promo.productId) === String(p.dashId)) ||
        (promo.scope === "category" && String(promo.categoryId) === String(p.categoryId)));
      if (!applies) continue;
      if (promo.type === "discount") {
        const discountCents = promo.valueType === "percent"
          ? Math.floor(Math.round(p.price * 100) * promo.value / 100)
          : Math.min(promo.value, Math.round(p.price * 100));
        out = { ...out, promoPrice: (Math.round(p.price * 100) - discountCents) / 100,
          promoDiscountCents: discountCents,
          promotion: { id: promo.id, name: promo.name, type: "discount",
            label: promo.label || "Desconto" } };
      } else if (!out.promotion) {
        out = { ...out, promotion: { id: promo.id, name: promo.name,
          type: "buy_x_pay_y", label: promo.label || `Leve ${promo.buyQty} pague ${promo.payQty}`,
          buyQty: promo.buyQty, payQty: promo.payQty } };
      }
    }
    return out;
  });
  const combos = promos.filter((p) => p.type === "combo").map((c) => ({
    id: `combo:${c.id}`, comboId: c.id, isCombo: true,
    cat: "Combos e promoções", name: c.name,
    desc: [c.description, (c.items || []).map((i) => `${i.qty}x ${i.name}`).join(", ")]
      .filter(Boolean).join(" · "),
    price: (c.originalPriceCents || 0) / 100,
    promoPrice: (c.priceCents || 0) / 100,
    promoDiscountCents: c.savingsCents || 0,
    promotion: { id: c.id, name: c.name, type: "combo", label: "Combo" },
    available: true, featured: true, hue: 150, initials: "CB", optionGroups: [],
  }));
  return [...combos, ...annotated];
}
/* Preço do produto com promoção vigente: original riscado, preço
 * promocional e economia; leve X pague Y vai como selo. */
function productPriceHtml(p) {
  const badge = p.promotion
    ? ` <span class="badge-promo">${esc(p.promotion.label || "Promoção")}</span>` : "";
  if (p.promoPrice !== null && p.promoPrice !== undefined &&
      p.promoPrice < p.price) {
    return `<span class="product-price"><s>${money(p.price)}</s> ` +
      `<strong>${money(p.promoPrice)}</strong>${badge}` +
      `<small class="promo-save">economia de ${money(p.price - p.promoPrice)}</small></span>`;
  }
  return `<span class="product-price">${hasOptions(p) ? `a partir de ${money(p.price)}` : money(p.price)}${badge}</span>`;
}
const storeColors = {berry:["Cereja","#a32043"],ocean:["Oceano","#075781"],forest:["Floresta","#116044"],plum:["Ameixa","#683489"],coffee:["Café","#70412d"]};
function paintCatalog(key) {
  const catalog = $("#view-cliente");
  const color = Object.hasOwn(storeColors,key) && storeColors[key][1];
  catalog.style.setProperty("--store-accent",color || "");
  catalog.classList.toggle("store-painted",!!color);
}
function productPhotos(p) {
  return [...new Set([p.photoUrl,...(p.gallery || [])].filter(Boolean))].slice(0,5);
}
function showGallery(product) {
  const photos = productPhotos(product);
  const box = document.createElement("dialog");
  box.className = "product-photos";
  box.setAttribute("aria-label",product.name);
  box.innerHTML = `<form method="dialog"><strong>${esc(product.name)}</strong><button aria-label="Fechar" class="btn-ghost">×</button></form>
    <img referrerpolicy="no-referrer" alt=""><div><button class="btn-soft" aria-label="Foto anterior">‹</button>
    <span aria-live="polite"></span><button class="btn-soft" aria-label="Próxima foto">›</button></div>`;
  let index = 0;
  function move(delta) {
    index = (index + delta + photos.length) % photos.length;
    const img = box.querySelector("img");
    img.src = photos[index];
    img.alt = product.name + " · foto " + (index + 1);
    box.querySelector("span").textContent = (index+1)+" de "+photos.length;
  }
  box.querySelectorAll("div button").forEach((b,i)=>b.onclick=()=>move(i?1:-1));
  box.onkeydown = e=>{ if (e.key==="ArrowLeft") move(-1); if (e.key==="ArrowRight") move(1); };
  box.onclose = ()=>box.remove();
  document.body.append(box);
  move(0);
  box.showModal();
}
function renderCatalog() {
  const term = norm($("#search").value.trim());
  const visible = products.filter((p) =>
    (activeCat === "Tudo" || p.cat === activeCat) &&
    (!term || norm(p.name + " " + p.desc).includes(term)));
  const groups = [...new Set(visible.map((p) => p.cat))];
  $("#catalog").innerHTML = groups.map((cat) => `
    <h2 class="cat-title">${esc(cat)}</h2>
    <div class="product-grid">${[...visible.filter((p) => p.cat === cat)].sort((a, b) => (b.featured === true) - (a.featured === true)).map((p) => `
      <article class="product ${p.available ? "" : "unavailable"}">
        <div class="product-info"><h3>${esc(p.name)}${p.featured ? ' <span class="badge-featured">destaque</span>' : ""}</h3><p>${esc(p.desc)}</p>
          ${productPriceHtml(p)}${qtyControl(p)}</div>
        ${productPhotos(p).length ? `<button type="button" class="product-thumb photo-open" data-photos="${esc(String(p.id))}" aria-label="Ampliar fotos de ${esc(p.name)}"><img src="${esc(productPhotos(p)[0])}" referrerpolicy="no-referrer" alt="" loading="lazy">${productPhotos(p).length>1 ? `<span>1 / ${productPhotos(p).length}</span>` : ""}</button>`
          : `<div class="product-thumb item-placeholder" aria-hidden="true">${itemIcon(p)}</div>`}
      </article>`).join("")}</div>`).join("");
  $("#catalog").querySelectorAll("[data-photos]").forEach(b=>b.onclick=()=>{
    const item=visible.find(p=>String(p.id)===b.dataset.photos);
    if (item) showGallery(item);
  });
  const empty = $("#catalog-empty");
  empty.hidden = visible.length > 0;
  if (!visible.length) {
    empty.textContent = (mode === "real" || mode === "preview") && !products.length
      ? "Esta loja ainda não cadastrou produtos. Volte em breve ou fale direto com a loja."
      : "Nenhum item encontrado. Tente outra busca.";
  }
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

/* Configuração vigente da loja na tela: demonstração usa a config de
 * exemplo do dashboard demo (identificada); loja real/prévia usa a do
 * servidor. Sem config (backend antigo): só Pix + entrega. */
function checkoutStoreConfig() {
  if (mode === "demo") return dash?.store || null;
  return realStore;
}
function checkoutPickup() {
  return window.LojaModo.normalizePickup(checkoutStoreConfig()?.pickup);
}
function checkoutMethods() {
  return window.LojaModo.enabledPaymentMethods(checkoutStoreConfig() || {});
}
function selectedPaymentMethod() {
  const methods = checkoutMethods();
  return methods.find((m) => m.method === checkoutPaymentMethod) ||
    methods[0] || { method: "pix", label: "Pix", feePercentBps: 0,
      feeFixedCents: 0, feePayer: "store", feeText: "" };
}
function selectedChangeForCents() {
  if (checkoutPaymentMethod !== "cash") return 0;
  const raw = String($("#change-for")?.value || "").trim()
    .replace(/[^0-9,.-]/g, "").replace(".", "").replace(",", ".");
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : 0;
}
function selectedInstallments() {
  const method = selectedPaymentMethod();
  if (method.method !== "credit") return 1;
  return Math.min(method.maxInstallments || 1,
    Math.max(1, Math.round(Number(checkoutInstallments) || 1)));
}
function couponCodeTyped() {
  return String(document.querySelector('#delivery-form [name="cupom"]')
    ?.value || "").trim().toUpperCase();
}
/* Fidelidade no fechamento: benefício automático quando o cliente
 * está reconhecido pelo token do aparelho (savedCustomer), ou pelo
 * código gerado digitado. Quem valida/recarrega é o servidor. */
function loyaltyCodeTyped() {
  return String(document.querySelector(
    '#delivery-form [name="fidelidadeCodigo"]')?.value || "")
    .trim().toUpperCase();
}
function loyaltyUseChecked() {
  return document.querySelector("#use-loyalty")?.checked !== false;
}
function checkoutCustomerToken() {
  const slug = realStore?.slug;
  return slug ? storedToken(customerTokenKey(slug)) : "";
}
function renderLoyaltyBox() {
  const box = $("#loyalty-box");
  if (!box) return;
  const cfg = Modo.normalizeLoyalty(checkoutStoreConfig()?.loyalty);
  const mine = savedCustomer?.loyalty || null;
  const benefits = mine?.benefits || [];
  box.hidden = !(cfg.enabled || benefits.length);
  if (box.hidden) return;
  const text = $("#loyalty-text");
  if (text) {
    text.textContent = mine
      ? Modo.loyaltyProgressText(mine, money)
      : `${Modo.loyaltyLabel(cfg, money)} Se você já aceitou guardar ` +
        "seus dados nesta loja neste aparelho, seu progresso e " +
        "benefício aparecem aqui e no Meu perfil.";
  }
  const useRow = $("#loyalty-use-row");
  if (useRow) useRow.hidden = !benefits.length;
}
/* Desconto de cupom na prévia: só na demonstração (cupons de exemplo
 * conhecidos). Na loja real quem diz é a cotação do servidor. */
function demoCouponDiscountCents(subtotalCents, deliveryCents) {
  if (mode !== "demo") return { products: 0, delivery: 0 };
  const code = couponCodeTyped();
  const coupon = (dash?.coupons || []).find((c) =>
    c.active !== false && String(c.code).toUpperCase() === code);
  if (!coupon || subtotalCents < (coupon.minOrderCents || 0)) {
    return { products: 0, delivery: 0 };
  }
  const base = coupon.scope === "delivery" ? deliveryCents : subtotalCents;
  const value = coupon.type === "fixed"
    ? Math.min(coupon.value, base)
    : Math.round(base * coupon.value / 100);
  return coupon.scope === "delivery"
    ? { products: 0, delivery: value } : { products: value, delivery: 0 };
}
function quoteKey() {
  return JSON.stringify({
    cart: cart.map((l) => [l.productId, l.qty, l.options, l.note]),
    fulfillment: checkoutFulfillment, payment: checkoutPaymentMethod,
    installments: selectedInstallments(), changeForCents: selectedChangeForCents(), coupon: couponCodeTyped(),
    loyaltyCode: loyaltyCodeTyped(), useLoyalty: loyaltyUseChecked(),
    hasToken: Boolean(checkoutCustomerToken()),
    zone: checkoutFulfillment === "pickup" ? ""
      : document.querySelector("#bairro")?.value || "",
    neighborhood: checkoutFulfillment === "pickup" ? ""
      : document.querySelector("#bairro-nome")?.value || "",
  });
}
/* Cotação real (quoteCart) com debounce: cupom, taxa da forma de
 * pagamento e total exatos do servidor antes de fechar. Falha mantém
 * a prévia local e avisa que o servidor confirma na criação. */
function scheduleQuote() {
  if (mode !== "real" || !callShop || !cart.length) return;
  if (document.querySelector("#checkout")?.hidden) return;
  if (checkoutFulfillment === "delivery" &&
      !document.querySelector("#bairro")?.value) return;
  const key = quoteKey();
  if (lastQuote?.key === key || quotePendingKey === key) return;
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(async () => {
    if (mode !== "real" || !cart.length || quoteKey() !== key) return;
    quotePendingKey = key;
    try {
      const formEl = document.querySelector("#delivery-form");
      const data = new FormData(formEl);
      const quote = await callShop("quoteCart",
        window.LojaModo.buildQuoteCartInput({
          slug: realStore.slug, cart,
          form: {
            fulfillment: checkoutFulfillment,
            paymentMethod: checkoutPaymentMethod,
            installments: selectedInstallments(),
            changeForCents: selectedChangeForCents(),
            bairroNome: String(data.get("bairroNome") || ""),
            zona: document.querySelector("#bairro").value,
            cupom: couponCodeTyped(),
            loyaltyCode: loyaltyCodeTyped(),
            customerToken: checkoutCustomerToken(),
            useLoyalty: loyaltyUseChecked(),
            scheduledFor: null,
          },
        }));
      if (quoteKey() === key) {
        if (Number.isSafeInteger(quote.minOrderCents) && realStore &&
            quote.minOrderCents !== realStore.minOrderCents) {
          realStore.minOrderCents = quote.minOrderCents;
          $("#store-facts").innerHTML = storeFactsHtml(realStore);
        }
        lastQuote = { key, quote };
        renderCart();
      }
    } catch (error) {
      if (quoteKey() === key) {
        const note = $("#totals-note");
        note.hidden = false;
        note.textContent = error?.message || "Cotação indisponível. Tente novamente antes de confirmar.";
      }
      console.warn("quoteCart falhou.", error?.code || error);
    } finally {
      if (quotePendingKey === key) quotePendingKey = "";
    }
  }, 350);
}

function cartTotals() {
  let count = 0, subtotal = 0;
  cart.forEach((line) => { count += line.qty; subtotal += line.qty * lineUnitPrice(line); });
  const pickup = checkoutFulfillment === "pickup" && checkoutPickup().enabled;
  const area = $("#bairro").selectedOptions[0];
  // Valor cheio sempre vindo do servidor (data-courier-fee-cents),
  // nunca de lista fixa. Cliente paga com o desconto/preço da loja
  // (prévia; servidor recalcula). Motoboy recebe o valor cheio.
  // Retirada: entrega zero, sem motoboy.
  const courierFee = pickup ? 0
    : area?.dataset.courierFeeCents !== undefined
      ? Number(area.dataset.courierFeeCents) : null;
  const subtotalCents = Math.round(subtotal * 100);
  let deliveryCents = pickup ? 0 : courierFee === null ? 0
    : Modo.customerDeliveryFeeCents(storeDeliveryDiscount, courierFee,
        subtotalCents);
  const coupon = demoCouponDiscountCents(
    Math.max(0, subtotalCents -
      window.LojaModo.promotionPreviewCents(cart, products)), deliveryCents);
  deliveryCents = Math.max(0, deliveryCents - coupon.delivery);
  let discountCents = coupon.products;
  let loyaltyDiscountCents = 0;
  let loyaltyGift = "";
  let loyaltyNotAppliedReason = "";
  let promotionDiscountCents =
    window.LojaModo.promotionPreviewCents(cart, products);
  const method = selectedPaymentMethod();
  let paymentFeeCents = window.LojaModo.paymentFeePreviewCents(method,
    Math.max(0, subtotalCents - promotionDiscountCents - coupon.products) +
      deliveryCents, selectedInstallments());
  let totalCents = Math.max(0,
    subtotalCents - promotionDiscountCents - coupon.products) +
    deliveryCents + paymentFeeCents;
  let quoted = false;
  if (mode === "real" && lastQuote?.key === quoteKey() && lastQuote.quote) {
    const q = lastQuote.quote;
    if (q.totalCents != null && Number.isFinite(Number(q.totalCents))) {
      quoted = true;
      totalCents = Number(q.totalCents);
      paymentFeeCents = Number(q.paymentFeeCents ??
        q.payment?.feeCents ?? paymentFeeCents) || 0;
      if (Number.isFinite(Number(q.deliveryFeeCents))) {
        deliveryCents = Number(q.deliveryFeeCents);
      }
      const quoteDiscount = Number(q.couponProductDiscountCents ??
        q.discountCents);
      if (Number.isFinite(quoteDiscount)) discountCents = quoteDiscount;
      loyaltyDiscountCents = Number(q.loyaltyDiscountCents) || 0;
      loyaltyGift = q.loyalty?.type === "gift"
        ? (q.loyalty.giftDescription || "") : "";
      loyaltyNotAppliedReason = q.loyaltyNotAppliedReason || "";
      if (Number.isFinite(Number(q.promotionDiscountCents))) {
        promotionDiscountCents = Number(q.promotionDiscountCents);
      }
    }
  }
  return { count, subtotal, subtotalCents, pickup,
    delivery: deliveryCents / 100, deliveryCents,
    courierFeeCents: courierFee,
    deliveryDiscountCents: courierFee === null || pickup ? 0
      : courierFee - deliveryCents,
    discountCents, loyaltyDiscountCents, loyaltyGift,
    loyaltyNotAppliedReason, promotionDiscountCents,
    paymentFeeCents, method, quoted,
    totalCents, total: totalCents / 100 };
}

/* Entrega/retirada + formas de pagamento do fechamento, conforme a
 * loja: retirada só aparece se ativada; endereço/GPS/salvos somem na
 * retirada; taxa de cada forma aparece antes de fechar. */
function syncCheckoutOptions() {
  const pickup = checkoutPickup();
  const methods = checkoutMethods();
  if (!pickup.enabled && checkoutFulfillment === "pickup") {
    checkoutFulfillment = "delivery";
  }
  if (methods.length &&
      !methods.some((m) => m.method === checkoutPaymentMethod)) {
    checkoutPaymentMethod = methods[0].method;
  }
  const pickupRow = $("#fulfillment-pickup-row");
  if (pickupRow) pickupRow.hidden = !pickup.enabled;
  const pickupToggle = $("#pickup-toggle");
  if (pickupToggle) pickupToggle.checked = checkoutFulfillment === "pickup";
  document.querySelectorAll("[data-cart-fulfillment]").forEach((btn) => {
    const isPickupBtn = btn.dataset.cartFulfillment === "pickup";
    btn.setAttribute("aria-pressed",
      String(checkoutFulfillment === btn.dataset.cartFulfillment));
    btn.disabled = isPickupBtn && !pickup.enabled;
    btn.title = isPickupBtn && !pickup.enabled
      ? "Esta loja não oferece retirada no local" : "";
  });
  const switchNote = $("#cart-fulfillment-note");
  if (switchNote) switchNote.textContent = checkoutFulfillment === "pickup"
    ? `Retirada no local, sem taxa de entrega${pickup.minutes ? ` · pronto em ~${pickup.minutes} min` : ""}.`
    : pickup.enabled ? "Entrega com motoboy Express; a taxa é confirmada pelo bairro."
      : "Esta loja trabalha só com entrega.";
  const registerAddress = $("#register-address");
  if (registerAddress) registerAddress.hidden = checkoutFulfillment === "pickup";
  const deliverRow = $("#deliver-to-row");
  if (deliverRow) deliverRow.hidden = checkoutFulfillment === "pickup";
  renderDeliverTo();
  document.querySelectorAll('input[name="fulfillment"]').forEach((radio) => {
    radio.checked = radio.value === checkoutFulfillment;
  });
  const isPickup = checkoutFulfillment === "pickup";
  const pickupNote = $("#fulfillment-pickup-note");
  if (pickupNote) {
    pickupNote.textContent = pickup.enabled
      ? `Sem taxa de entrega${pickup.minutes
          ? ` · pronto em ~${pickup.minutes} min` : ""}` : "";
  }
  const instructions = $("#pickup-instructions");
  if (instructions) {
    instructions.hidden = !(isPickup && pickup.instructions);
    instructions.textContent = pickup.instructions;
  }
  const addressFields = $("#delivery-address-fields");
  if (addressFields) addressFields.hidden = isPickup;
  const form = $("#delivery-form");
  if (form) {
    // Endereço fica na etapa "Entregar em": validação manual ao
    // confirmar/fazer pedido (required esconderia o campo do cliente).
    for (const name of ["rua", "numero", "bairroNome", "bairro"]) {
      const el = form.elements[name];
      if (el) el.required = false;
    }
  }
  renderContactFields();
  const box = $("#payment-methods");
  if (box) {
    box.innerHTML = (methods.length ? methods.map((m) => {
      const fee = m.method === "cash" ? "sem taxa de processamento"
        : m.provider === "manual" ? "Sem taxa" : window.LojaModo.paymentFeeText(
        m, money, m.method === "credit" ? selectedInstallments() : 1);
      const when = m.method === "cash"
        ? (isPickup ? "pague na retirada" : "pague na entrega")
        : m.method === "pix"
          ? m.provider === "manual" ? "confirmação pela loja" : "pague agora, direto para a loja, confirmação automática"
          : "pague online agora, confirmação automática";
      const installments = m.method === "credit" &&
          checkoutPaymentMethod === "credit" && (m.maxInstallments || 1) > 1
        ? `<label class="installments-row">Parcelas
            <select id="checkout-installments">
              ${Array.from({ length: m.maxInstallments }, (_, i) => i + 1)
                .map((n) => `<option value="${n}" ${n === selectedInstallments() ? "selected" : ""}>${n}x</option>`)
                .join("")}
            </select></label>`
        : m.method === "credit" && checkoutPaymentMethod === "credit"
          ? `<p class="fine">Cartão à vista (1x) nesta loja.</p>` : "";
      return `<label class="radio-row payment-row">
        <input type="radio" name="paymentMethod" value="${esc(m.method)}"
          ${m.method === checkoutPaymentMethod ? "checked" : ""}>
        <span><strong>${esc(m.label)}</strong>
        <small>${esc(when)} · ${esc(fee)}</small></span></label>${installments}`;
    }).join("")
      : `<p class="fine">Esta loja ainda não configurou Dinheiro nem conectou o Mercado Pago e não recebe pedidos novos agora.</p>`);
    const select = $("#checkout-installments");
    if (select) select.addEventListener("change", () => {
      checkoutInstallments = Number(select.value) || 1;
      lastQuote = null;
      syncCheckoutOptions();
      renderCart();
    });
  }
  const changeRow = $("#change-row");
  if (changeRow) {
    changeRow.hidden = checkoutPaymentMethod !== "cash";
    if (changeRow.hidden) {
      $("#needs-change").checked = false;
      $("#change-input").hidden = true;
      $("#change-for").value = "";
    }
  }
  const fine = $("#payment-fine");
  if (fine) fine.textContent = methods.length
    ? checkoutPaymentMethod === "cash" ? "" : "Confira o valor e o beneficiário antes de pagar."
    : "";
  const submit = $("#checkout-submit");
  if (submit && !submit.disabled) submit.textContent = "Fazer pedido";
}

// O cliente escolhe guardar esta sacola. Não salva observações ou dados de contato.
let bagKey = "", lastBag = "", showBagInMarket = false;
function discardBag() {
  $("#remember-items").checked = false;
  $("#resume-bag").hidden = true;
  lastBag = "";
  try { if (bagKey) localStorage.removeItem(bagKey); } catch { /* armazenamento restrito */ }
}
function updateBag() {
  if (!bagKey || mode !== "real" || realStore?.recovery === false) return;
  if (cart.length) $("#resume-bag").hidden = true;
  if (!$("#remember-items").checked) return;
  if (!cart.length) return discardBag();
  try {
    const snapshot = Modo.cartSnapshot(cart,Date.now());
    if (showBagInMarket) snapshot.showInMarket = true;
    const contents = JSON.stringify(snapshot.lines);
    if (contents === lastBag) return;
    localStorage.setItem(bagKey,JSON.stringify(snapshot));
    lastBag = contents;
  } catch {
    discardBag();
    toast("Não foi possível guardar a sacola neste aparelho.");
  }
}
function readBag() {
  try {
    const snapshot = JSON.parse(localStorage.getItem(bagKey));
    const lines = Modo.recoverCart(snapshot,products,Date.now());
    if (lines.length) {
      const count = lines.reduce((sum,line)=>sum+line.qty,0);
      $("#bag-title").textContent = "Sacola salva · " + count + (count===1?" item":" itens");
      return {lines,showInMarket:snapshot.showInMarket === true,removed:snapshot.lines.length-lines.length};
    }
  } catch { /* sem dados utilizáveis */ }
  discardBag();
  return null;
}
function offerBag(slug) {
  bagKey = slug ? "express.delivery.bag.v1."+slug : "";
  lastBag = "";
  $("#remember-items").checked = false;
  // Sem o recurso no plano, não oferece nem apaga a sacola já salva.
  $("#resume-bag").hidden = !bagKey || realStore?.recovery === false || !readBag();
}
$("#remember-items").onchange = e => {
  showBagInMarket = e.target.checked;
  if (showBagInMarket) updateBag(); else discardBag();
};
$("#discard-items").onclick = discardBag;
window.addEventListener("storage", event => {
  if (!bagKey || mode !== "real" || (event.key !== null && event.key !== bagKey)) return;
  // Uma aba que perdeu a autorização não deve recriar a sacola descartada.
  $("#remember-items").checked = false;
  lastBag = "";
  $("#resume-bag").hidden = !!cart.length || !readBag();
});
$("#resume-items").onclick = () => {
  if (mode !== "real" || cart.length) return;
  const saved = readBag();
  if (!saved) return toast("A sacola expirou ou os itens ficaram indisponíveis.");
  showBagInMarket = saved.showInMarket;
  lastBag = showBagInMarket ? JSON.stringify(Modo.cartSnapshot(saved.lines,Date.now()).lines) : "";
  cart = saved.lines.map(line=>({...line,lineId:nextLineId++}));
  $("#remember-items").checked = showBagInMarket;
  renderCatalog();
  openSheet("cart");
  if (saved.removed) toast("Itens indisponíveis foram retirados. Confira a sacola.");
};
function renderCartBar() {
  updateBag();
  const { count, subtotalCents, promotionDiscountCents } = cartTotals();
  const subtotal = (subtotalCents - (promotionDiscountCents || 0)) / 100;
  const bar = $("#cart-bar");
  if (count > Number(bar.dataset.count || 0) && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    bar.animate?.([{opacity:.65},{opacity:1}], {duration:260});
  }
  $("#bag-feedback").textContent = count > Number(bar.dataset.count || 0)
    ? "Item adicionado. " + count + (count === 1 ? " item" : " itens") + " na sacola." : "";
  bar.dataset.count = count;
  bar.hidden = count === 0 || !$("#view-cliente").offsetParent;
  $("#cart-bar-count").textContent = count === 1 ? "1 item" : `${count} itens`;
  $("#cart-bar-total").textContent = money(subtotal);
}

function renderDeliverTo() {
  const el = $("#deliver-to-summary");
  if (!el) return;
  const form = $("#delivery-form");
  const get = (n) => String(form?.elements?.[n]?.value || "").trim();
  const street = get("rua"), number = get("numero"), hood = get("bairroNome");
  const label = get("addressLabelCustom") || get("addressLabel");
  el.textContent = street
    ? `${label ? `${label} · ` : ""}${street}${number ? `, ${number}` : ""}${hood ? ` · ${hood}` : ""}`
    : "Informar endereço de entrega";
}
function syncCartFlowFields() {
  const form = $("#delivery-form");
  const msg = $("#cart-message"), cup = $("#cart-coupon");
  if (msg && document.activeElement !== msg)
    msg.value = form?.elements?.observacao?.value || "";
  if (cup && document.activeElement !== cup)
    cup.value = form?.elements?.cupom?.value || "";
  const mv = $("#cart-message-value");
  if (mv) mv.textContent = msg?.value.trim() ? "Adicionada" : "Opcional";
  const code = (cup?.value || form?.elements?.cupom?.value || "").trim().toUpperCase();
  const cv = $("#cart-coupon-value"); if (cv) cv.textContent = code;
}
function cartMinimum(totals = cartTotals()) {
  const quote = mode === "real" && lastQuote?.key === quoteKey() ? lastQuote.quote : null;
  return window.LojaModo.minimumProgress(quote?.minOrderCents ?? checkoutStoreConfig()?.minOrderCents,
    quote?.itemsTotalCents ?? totals.subtotalCents);
}
function addMoreProducts() {
  closeSheet();
  $("#catalog-heading").scrollIntoView({ block: "start" });
}
function renderMinimum(totals) {
  const { target, value, missing } = cartMinimum(totals);
  const box = $("#cart-minimum");
  box.hidden = !target || !totals.count;
  const remaining = "Faltam " + money(missing / 100) + " em produtos";
  if (!box.hidden) {
    box.classList.toggle("reached", !missing);
    $("#minimum-label").textContent = missing ? remaining : "Pedido mínimo atingido";
    $("#minimum-hint").textContent = "Mínimo de " + money(target / 100) + " antes dos descontos, sem frete ou taxas.";
    $("#minimum-bar").max = target;
    $("#minimum-bar").value = value;
  }
  $("#cart-add-more").hidden = Boolean(missing && totals.count);
  $("#checkout-minimum").hidden = !missing;
  $("#checkout-minimum").textContent = remaining + " · Adicionar itens";
  const submit = $("#checkout-submit");
  if (!submit.dataset.sending) submit.disabled = !!missing;
  return missing;
}

function renderCart() {
  $("#save-bag").hidden = mode !== "real" || !bagKey || !cart.length ||
    realStore?.recovery === false;
  const storeLine = $("#cart-store-name");
  const shopImage = $("#store-logo img");
  const bagLogo = $("#bag-logo");
  if (shopImage && bagLogo.firstChild?.src !== shopImage.src) bagLogo.replaceChildren(shopImage.cloneNode());
  if (!shopImage) bagLogo.replaceChildren();
  if (storeLine) storeLine.textContent = $("#store-name")?.textContent || "";
  syncCartFlowFields(); renderDeliverTo();
  const items = cart.map((line) => ({ line, p: productById(line.productId) })).filter((x) => x.p);
  suggestProducts(items);
  $("#cart-items").innerHTML = items.length
    ? items.map(({ line, p }) => {
        const choices = lineOptionsDetail(line)
          .map((o) => `${esc(o.name)}${o.price ? ` (+${money(o.price)})` : ""}`).join(", ");
        const thumb = `<span class="cart-thumb" style="background:linear-gradient(140deg,hsl(${p.hue} 72% 46%),hsl(${p.hue + 28} 78% 58%))" aria-hidden="true">${p.photoUrl ? `<img src="${esc(p.photoUrl)}" alt="">` : itemIcon(p)}</span>`;
        const detail = [choices, line.note ? `Obs.: ${esc(line.note)}` : ""].filter(Boolean).join(" · ");
        return `<li class="cart-line">
          ${thumb}
          <div class="cart-line-main">
            <div class="cart-line-head"><span>${esc(p.name)}</span><strong>${money(line.qty * lineUnitPrice(line))}</strong></div>
            ${p.promotion && p.promoPrice != null && p.promoPrice < p.price ? `<p class="choices promo-note">Promoção · −${money((p.price - p.promoPrice) * line.qty)}</p>` : ""}
            ${detail ? (detail.length > 90
              ? `<details class="cart-detail"><summary>Montagem</summary><p class="choices">${detail}</p></details>`
              : `<p class="choices">${detail}</p>`) : ""}
            <div class="cart-line-actions">
              <span class="qty"><button type="button" data-line-dec="${line.lineId}" aria-label="Diminuir">−</button><strong>${line.qty}</strong><button type="button" data-line-inc="${line.lineId}" aria-label="Aumentar">+</button></span>
              ${hasOptions(p) ? `<button type="button" class="link-btn" data-line-edit="${line.lineId}">Editar</button>` : ""}
              <button type="button" class="link-btn cart-remove" data-line-remove="${line.lineId}" aria-label="Remover ${esc(p.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg></button>
            </div>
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
  const promoRow = $("#tot-promo-row");
  if (promoRow) {
    promoRow.hidden = !t.promotionDiscountCents;
    $("#tot-promo").textContent =
      `− ${money((t.promotionDiscountCents || 0) / 100)}`;
  }
  const discountRow = $("#tot-discount-row");
  if (discountRow) {
    discountRow.hidden = !t.discountCents;
    $("#tot-discount").textContent = `− ${money(t.discountCents / 100)}`;
  }
  const loyaltyRow = $("#tot-loyalty-row");
  if (loyaltyRow) {
    loyaltyRow.hidden = !t.loyaltyDiscountCents && !t.loyaltyGift;
    $("#tot-loyalty-label").textContent = t.loyaltyGift
      ? `Fidelidade: brinde ${t.loyaltyGift}` : "Fidelidade (custo da loja)";
    $("#tot-loyalty").textContent = t.loyaltyGift
      ? "grátis" : `− ${money(t.loyaltyDiscountCents / 100)}`;
  }
  renderLoyaltyBox();
  $("#tot-delivery-label").textContent = t.pickup ? "Retirada no local" : "Entrega";
  $("#tot-delivery").textContent = t.pickup ? "Grátis (retirada)"
    : t.courierFeeCents && t.delivery === 0
      ? "Grátis" : money(t.delivery);
  const feeRow = $("#tot-payment-fee-row");
  if (feeRow) {
    const storePays = t.method.feePayer === "store" &&
      (t.method.feePercentBps || t.method.feeFixedCents);
    feeRow.hidden = !t.paymentFeeCents && !storePays;
    $("#tot-payment-fee-label").textContent = t.method.method === "cash"
      ? "Retorno do motoboy"
      : `Taxa de processamento · ${t.method.label}`;
    $("#tot-payment-fee").textContent = storePays && !t.paymentFeeCents
      ? "por conta da loja" : money(t.paymentFeeCents / 100);
  }
  $("#tot-grand-label").textContent = checkoutPaymentMethod === "credit"
    ? `Total no cartão em ${selectedInstallments()}x`
    : checkoutPaymentMethod === "cash" ? "Total em dinheiro"
    : checkoutPaymentMethod === "debito" ? "Total no débito" : "Total no Pix";
  $("#tot-grand").textContent = money(t.total);
  const note = $("#totals-note");
  if (note) {
    const coupon = couponCodeTyped();
    const loyaltyPending = loyaltyCodeTyped() ||
      (savedCustomer?.loyalty?.benefits?.length && loyaltyUseChecked());
    const loyaltyReason = mode === "real" && t.quoted &&
      t.loyaltyNotAppliedReason;
    const welcome = t.quoted && lastQuote?.quote?.firstOrderOnly;
    note.hidden = !(welcome || loyaltyReason ||
      (mode === "real" && (coupon || loyaltyPending || checkoutPaymentMethod === "credit") && !t.quoted));
    note.textContent = note.hidden ? ""
      : welcome ? "Cupom exclusivo do primeiro pedido por telefone nesta loja. Elegibilidade confirmada ao finalizar."
      : loyaltyReason ? `Fidelidade: ${t.loyaltyNotAppliedReason}`
      : "Cupom, benefício de fidelidade e taxa final são confirmados pelo servidor ao cotar/fechar; o total acima é prévia.";
  }
  // Resumo enxuto da sacola (etapa 1): só subtotal, descontos já
  // aplicados, entrega/retirada e total. Valores do servidor quando
  // cotados; sem bairro, a entrega é confirmada na finalização.
  const sumDiscount = (t.promotionDiscountCents || 0) +
    (t.discountCents || 0) + (t.loyaltyDiscountCents || 0);
  if ($("#sum-products")) $("#sum-products").textContent = money(t.subtotal);
  if ($("#sum-discount-row")) {
    $("#sum-discount-row").hidden = !sumDiscount && !t.loyaltyGift;
    $("#sum-discount").textContent = t.loyaltyGift && !sumDiscount
      ? `brinde: ${t.loyaltyGift}` : `− ${money(sumDiscount / 100)}`;
  }
  if ($("#sum-delivery-label")) {
    $("#sum-delivery-label").textContent = t.pickup
      ? "Retirada no local" : "Entrega";
    $("#sum-delivery").textContent = t.pickup ? "Grátis"
      : t.courierFeeCents === null ? "a confirmar"
      : t.delivery === 0 ? "Grátis" : money(t.delivery);
  }
  if ($("#sum-payment-row")) {
    $("#sum-payment-row").hidden = !t.paymentFeeCents;
    $("#sum-payment").textContent = money(t.paymentFeeCents / 100);
  }
  if ($("#sum-total")) $("#sum-total").textContent = money(t.total);
  const sumNote = $("#sum-note");
  if (sumNote) {
    sumNote.hidden = t.pickup || t.courierFeeCents !== null;
    sumNote.textContent = "A taxa de entrega é confirmada ao informar seu bairro.";
  }
  const missing = renderMinimum(t);
  const submitBtn = $("#checkout-submit");
  if (submitBtn && !submitBtn.disabled)
    submitBtn.textContent = t.count ? `Fazer pedido · ${money(t.total)}` : "Fazer pedido";
  const cont = $("#cart-continue");
  if (cont) {
    cont.disabled = t.count === 0;
    cont.textContent = t.count === 0 ? "Sacola vazia"
      : missing ? "Adicionar mais produtos"
      : `Continuar · ${money(t.total)}`;
  }
  scheduleQuote();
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
  $("#builder-base").textContent = p.promoPrice != null && p.promoPrice < p.price
    ? `promoção: a partir de ${money(p.promoPrice)} (era ${money(p.price)})`
    : p.promotion ? `a partir de ${money(p.price)} · ${p.promotion.label}`
    : `a partir de ${money(p.price)}`;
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
  ["cart", "register", "checkout", "address", "pix", "card", "track"].forEach((s) => { $("#step-" + s).hidden = s !== step; });
  $("#sheet-title").textContent = step === "cart" ? "Sua sacola"
    : step === "register" ? "Cadastro rápido"
    : step === "checkout" ? "Finalizar pedido"
    : step === "address" ? "Entregar em"
    : step === "pix" ? "Pagar com Pix"
    : step === "card" ? "Pagar com cartão de crédito" : "Acompanhar pedido";
  $("#checkout").scrollTop = 0;
  if (["cart", "register", "checkout", "address"].includes(step)) { syncCheckoutOptions(); renderCart(); }
  $("#sheet-close").focus();
}
function closeSheet() {
  $("#sheet-backdrop").hidden = true; $("#checkout").hidden = true; $("#builder").hidden = true; builder = null;
  if (trackTimer) { clearTimeout(trackTimer); trackTimer = null; }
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
let trackOrderView = null; // {fulfillment, payment, pickupInstructions}
function renderTimeline() {
  $("#journey").hidden = mode !== "real";
  $("#track-help").hidden = mode !== "real";
  $("#timeline").hidden = mode === "real";
  const pickup = trackOrderView?.fulfillment === "pickup";
  const payMethod = trackOrderView?.payment?.method || "pix";
  const steps = pickup
    ? [["Pedido recebido", "A loja foi avisada."],
       ["Pagamento confirmado",
        trackOrderView?.payment?.provider === "mercadopago" ||
          payMethod === "pix" || ["credit","debito"].includes(payMethod)
          ? "Preparo liberado." : "Você paga na retirada."],
       ["Em preparo", "Quase lá."],
       ["Pronto para retirada", "Pode buscar na loja."],
       ["Retirado", "Bom apetite!"]]
    : [["Pedido recebido", "A loja foi avisada."],
       ["Pagamento confirmado",
        trackOrderView?.payment?.provider === "mercadopago" ||
          payMethod === "pix" || ["credit","debito"].includes(payMethod)
          ? "Preparo liberado." : "Você paga na entrega."],
       ["Em preparo", "Quase lá."],
       ["Saiu para entrega", "Motoboy Express a caminho, com rastreio."],
       ["Entregue", "Bom apetite!"]];
  const timeline = $("#timeline");
  if (timeline && mode !== "real") {
    timeline.innerHTML = steps.map(([title, sub], i) =>
      `<li data-step="${i}"><strong>${esc(title)}</strong><span>${esc(sub)}</span></li>`
    ).join("");
  }
  document.querySelectorAll("#timeline li").forEach((li) => {
    const step = +li.dataset.step;
    li.className = step < trackStep ? "done" : step === trackStep ? "current" : "";
  });
  const paymentBox = $("#track-payment");
  if (paymentBox && trackOrderView) {
    const instruction = window.LojaModo.customerPaymentInstruction(
      trackOrderView, money);
    const pickupText = pickup
      ? (trackOrderView.pickupInstructions ||
          checkoutPickup().instructions || "") : "";
    paymentBox.hidden = Modo.isTerminal(trackOrderView) || (!instruction && !pickupText);
    $("#track-payment-text").textContent = instruction;
    const pickupEl = $("#track-pickup-text");
    pickupEl.hidden = !pickupText;
    pickupEl.textContent = pickupText
      ? `Retirada: ${pickupText}` : "";
  }
  if (mode !== "real") {
    $("#track-advance").disabled = trackStep >= 4;
    $("#track-advance").textContent = trackStep >= 4
      ? (pickup ? "Pedido retirado (exemplo)" : "Pedido entregue (exemplo)")
      : "Simular próximo passo";
  }
}


/* Base de clientes consentida: token aleatório por loja no aparelho;
 * servidor guarda só hash. Sem token, telefone sozinho não libera dados.
 * Endereços nomeados (Casa/Trabalho/Outro, até 5, um principal) nesta
 * loja e, só com consentimento Express separado, sugestão do último
 * endereço guardado na Express ao entrar em outra loja (token Express
 * do aparelho). GPS só quando o cliente toca no botão. */
const customerTokenKey = (slug) => `express-delivery-cliente-${slug}`;
const EXPRESS_TOKEN_KEY = "express-delivery-cliente-express";
const ACCOUNT_TOKEN_KEY = "express-delivery-conta-cliente";

let accountCustomer = null;
function accountDeviceId() { return window.DeliverySession.deviceId(); }

let crossSuggestion = null; // {name, phone, addresses} com consentimento
let crossWasGranted = false;
let selectedAddressId = null;
let editingAddressId = null;
const storedToken = (keyName) => {
  try { return localStorage.getItem(keyName) || ""; } catch { return ""; }
};
/* Consentimento uma única vez (Fabio, 2026-12-25): quem já escolheu
 * nesta loja não vê o bloco de novo; as escolhas salvas valem e a
 * alteração é só no Meu perfil. O registro local cobre também quem
 * desmarcou tudo (sem perfil no servidor): fica só neste aparelho. */
const consentChoiceKey = (slug) => `express-delivery-consentimento-${slug}`;
let consentChosen = false;
function readConsentChoice(slug) {
  try {
    const raw = localStorage.getItem(consentChoiceKey(slug));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch { return null; }
}
function saveConsentChoice(slug, consent) {
  if (!slug) return;
  try {
    localStorage.setItem(consentChoiceKey(slug), JSON.stringify({
      reuse: consent.reuse === true,
      storeOffers: consent.storeOffers === true,
      expressOffers: consent.expressOffers === true,
      crossStore: consent.crossStore === true,
      at: Date.now(),
    }));
  } catch { /* sem storage: perfil no servidor continua valendo */ }
  consentChosen = true;
  applyConsentBox();
}
function applyConsentBox() {
  // Escolha já feita: nenhum bloco nem aviso no checkout; alteração
  // de dados/consentimentos é só no Meu perfil (Fabio, 2026-12-25).
  const box = $("#consent-box");
  if (box) box.hidden = consentChosen;
}
function renderContactFields() {
  const wrap = $("#contact-fields");
  if (!wrap) return;
  const form = $("#delivery-form");
  const filled = Boolean(String(form?.elements?.nome?.value || "").trim() &&
    String(form?.elements?.telefone?.value || "").trim());
  wrap.hidden = contactSaved && filled;
}
function fillAddressForm(address) {
  if (!address) return;
  const form = $("#delivery-form");
  const set = (name, value) => {
    const input = form?.elements?.[name];
    if (input) input.value = value || "";
  };
  set("rua", address.street); set("numero", address.number);
  set("complemento", address.complement); set("referencia", address.reference);
  set("bairroNome", address.neighborhood);
  const labels = window.LojaModo?.ADDRESS_LABELS || ["Casa", "Trabalho", "Outro"];
  if (labels.includes(address.label)) {
    set("addressLabel", address.label); set("addressLabelCustom", "");
  } else {
    set("addressLabel", "Outro"); set("addressLabelCustom", address.label || "");
  }
  const makePrimary = form?.elements?.addressMakePrimary;
  if (makePrimary) makePrimary.checked = address.isPrimary === true;
  if (address.zone && $("#bairro") &&
      [...$("#bairro").options].some((o) => o.value === address.zone)) {
    $("#bairro").value = address.zone;
  }
  selectedAddressId = address.id || null;
  renderCart();
}
function renderAddressChoices() {
  const box = $("#address-choices");
  if (!box) return;
  const own = savedCustomer?.profile?.addresses || [];
  const cross = crossSuggestion?.addresses || [];
  const seen = new Set(own.map((a) =>
    [a.street, a.number, a.neighborhood].join("|").toLowerCase()));
  const suggested = cross.filter((a) =>
    !seen.has([a.street, a.number, a.neighborhood].join("|").toLowerCase()));
  box.hidden = false;
  if (!own.length && !suggested.length) {
    box.innerHTML = `<p class="fine">Nenhum endereço guardado ainda. Adicione um novo abaixo — ele só fica guardado se você permitir no fechamento.</p>`;
    return;
  }
  const summary = (a) => window.LojaModo?.addressSummary(a) ||
    `${a.label || "Outro"} · ${a.street}, ${a.number} · ${a.neighborhood}`;
  box.innerHTML = `<strong>Endereços guardados</strong>
    <p class="fine">Escolha um para preencher (dá para corrigir nos campos abaixo). Confira o endereço sugerido antes de confirmar.</p>
    ${own.map((a) => `<div class="address-choice${a.id === selectedAddressId ? " selected" : ""}">
      <span class="grow">${esc(summary(a))}${a.isPrimary ? " · <strong>principal</strong>" : ""}${a.id === selectedAddressId ? " · <strong>selecionado</strong>" : ""}</span>
      <button class="btn-soft" type="button" data-address-use="${esc(a.id)}">${a.id === selectedAddressId ? "Selecionado" : "Selecionar"}</button>
      <button class="btn-ghost" type="button" data-address-edit="${esc(a.id)}">Editar</button>
      ${a.isPrimary ? "" : `<button class="btn-ghost" type="button" data-address-primary="${esc(a.id)}">Tornar principal</button>`}
      <button class="btn-ghost" type="button" data-address-delete="${esc(a.id)}">Apagar</button>
    </div>`).join("")}
    ${suggested.map((a, i) => `<div class="address-choice">
      <span class="grow">${esc(summary(a))} · <span class="fine">guardado na Express, sugerido com sua permissão</span></span>
      <button class="btn-soft" type="button" data-address-suggested="${i}">Usar este</button>
    </div>`).join("")}
    ${editingAddressId ? `<div class="btn-row">
      <button class="btn-soft" type="button" id="address-save-edit">Salvar alterações do endereço</button>
      <button class="btn-ghost" type="button" id="address-cancel-edit">Cancelar edição</button>
    </div>` : ""}
    ${crossWasGranted ? `<div class="btn-row">
      <button class="btn-ghost" type="button" id="cross-revoke">Revogar reaproveitamento entre lojas</button>
    </div>` : ""}`;
  box.querySelectorAll("[data-address-use]").forEach((b) =>
    b.addEventListener("click", () => {
      fillAddressForm(own.find((a) => a.id === b.dataset.addressUse));
      renderAddressChoices();
      toast("Endereço selecionado. Confira e toque em Confirmar.");
    }));
  box.querySelectorAll("[data-address-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const address = own.find((a) => a.id === b.dataset.addressEdit);
      fillAddressForm(address);
      editingAddressId = address?.id || null;
      renderAddressChoices();
      document.querySelector('#step-address [name="rua"]')?.focus();
      toast("Corrija os campos e toque em Salvar alterações do endereço.");
    }));
  box.querySelectorAll("[data-address-primary]").forEach((b) =>
    b.addEventListener("click", () => saveOwnAddresses(
      own.map((a) => ({ ...a, isPrimary: a.id === b.dataset.addressPrimary })),
      "Endereço principal atualizado.")));
  box.querySelectorAll("[data-address-delete]").forEach((b) =>
    b.addEventListener("click", () => {
      if (!window.confirm("Apagar este endereço guardado nesta loja?")) return;
      saveOwnAddresses(own.filter((a) => a.id !== b.dataset.addressDelete),
        "Endereço apagado.");
    }));
  box.querySelectorAll("[data-address-suggested]").forEach((b) =>
    b.addEventListener("click", () => {
      fillAddressForm(suggested[Number(b.dataset.addressSuggested)]);
      toast("Endereço sugerido preenchido. Confira bairro e região: a taxa é recalculada pelo servidor.");
    }));
  $("#address-save-edit")?.addEventListener("click", () => {
    const data = new FormData($("#delivery-form"));
    const label = String(data.get("addressLabelCustom") || "").trim() ||
      String(data.get("addressLabel") || "Outro");
    saveOwnAddresses(own.map((a) => a.id === editingAddressId ? {
      ...a, label,
      street: String(data.get("rua") || ""), number: String(data.get("numero") || ""),
      complement: String(data.get("complemento") || ""),
      reference: String(data.get("referencia") || ""),
      neighborhood: String(data.get("bairroNome") || ""),
      zone: $("#bairro").value,
      isPrimary: data.get("addressMakePrimary") === "on" || a.isPrimary,
    } : a), "Endereço atualizado.");
    editingAddressId = null;
  });
  $("#address-cancel-edit")?.addEventListener("click", () => {
    editingAddressId = null; renderAddressChoices();
  });
  $("#cross-revoke")?.addEventListener("click", revokeCrossStore);
}
async function saveOwnAddresses(addresses, message) {
  const slug = realStore?.slug;
  const token = storedToken(customerTokenKey(slug));
  if (!slug || !token || !callShop) return;
  try {
    savedCustomer = await callShop("updateCustomerProfile",
      { slug, customerToken: token, expressToken: storedToken(EXPRESS_TOKEN_KEY), addresses });
    renderSavedCustomer(); renderAddressChoices();
    toast(message);
  } catch (error) { toast(error?.message || "Não foi possível salvar agora."); }
}
async function revokeCrossStore() {
  const slug = realStore?.slug;
  const expressToken = storedToken(EXPRESS_TOKEN_KEY);
  if (!slug || !callShop || !expressToken) return;
  if (!window.confirm("Revogar o reaproveitamento entre lojas? Os endereços guardados na Express serão apagados; cada loja mantém só o que você permitiu nela.")) return;
  try {
    await callShop("revokeCrossStore", { slug, expressToken });
    try { localStorage.removeItem(EXPRESS_TOKEN_KEY); } catch { /* ok */ }
    saveConsentChoice(slug, { ...readConsentChoice(slug), crossStore: false });
    crossSuggestion = null; crossWasGranted = false;
    const input = $("#delivery-form")?.elements?.consentCrossStore;
    if (input) input.checked = false;
    renderAddressChoices();
    toast("Reaproveitamento entre lojas revogado.");
  } catch (error) { toast(error?.message || "Não foi possível revogar agora."); }
}
function renderSavedCustomer() {
  // Sem caixa de perfil no checkout: repetir pedido, favoritos, meus
  // dados e apagar ficam só no Meu perfil (Fabio, 2026-12-25). Aqui
  // só atualizamos endereços salvos e o contato já preenchido.
  renderContactFields();
  renderAddressChoices();
}
function addSavedItems(items) {
  let added = 0;
  for (const item of items || []) {
    const product = productById(item.comboId ? `combo:${item.comboId}` : item.productId);
    if (!product?.available) continue;
    cart.push({ lineId: nextLineId++, productId: product.id,
      qty: Math.max(1, Math.min(99, item.qty || 1)),
      options: (item.options || []).map((o) => ({
        groupId: o.groupId, optionId: o.optionId })),
      note: item.note || "" });
    added += 1;
  }
  renderCatalog(); renderCart();
  toast(added ? "Itens adicionados à sacola. Confira preços e montagem antes de confirmar."
    : "Os itens salvos não estão disponíveis agora.");
}
async function loadSavedCustomer(slug) {
  savedCustomer = null; crossSuggestion = null; crossWasGranted = false;
  contactSaved = false;
  consentChosen = false; applyConsentBox();
  selectedAddressId = null; editingAddressId = null;
  renderSavedCustomer();
  if (!slug || !callShop) return;
  accountCustomer = null;
  const accountToken = storedToken(ACCOUNT_TOKEN_KEY);
  if (accountToken) {
    try {
      const result = await callShop("customerAccount", {
        operation: "session", accountToken,
        deviceId: accountDeviceId(),
        expressToken: storedToken(EXPRESS_TOKEN_KEY),
      });
      accountCustomer = result.account;
      if (result.expressToken) {
        try { localStorage.setItem(EXPRESS_TOKEN_KEY, result.expressToken); }
        catch { /* ok */ }
      }
      for (const store of result.stores || []) {
        try {
          localStorage.setItem(customerTokenKey(store.slug),
            store.customerToken);
        } catch { /* ok */ }
      }
    } catch (error) {
      if (error?.code?.endsWith("unauthenticated") && storedToken(ACCOUNT_TOKEN_KEY)===accountToken) {
        window.DeliverySession.clear();
        if (!storedToken(ACCOUNT_TOKEN_KEY)) location.reload();
        return;
      }
      accountCustomer = null;
    }
  }
  const token = storedToken(customerTokenKey(slug));
  const expressToken = storedToken(EXPRESS_TOKEN_KEY);
  const form = $("#delivery-form");
  const set = (name, value) => {
    const input = form?.elements?.[name];
    if (input && value) input.value = value;
  };
  const check = (name, value) => {
    const input = form?.elements?.[name];
    if (input) input.checked = value === true;
  };
  if (accountCustomer) {
    set("nome", accountCustomer.name);
    set("telefone", accountCustomer.phone);
    contactSaved = Boolean(accountCustomer.name && accountCustomer.phone);
    fillAddressForm(accountCustomer.addresses?.find((a) => a.isPrimary) ||
      accountCustomer.addresses?.[0]);
    check("consentReuse", accountCustomer.consent?.reuse);
    check("consentStoreOffers", accountCustomer.consent?.storeOffers);
    check("consentExpressOffers", accountCustomer.consent?.expressOffers);
    check("consentCrossStore", accountCustomer.consent?.crossStore);
    saveConsentChoice(slug, accountCustomer.consent || {});
    renderSavedCustomer(); renderCart();
  }
  if (token) {
    try {
      const result = await callShop("customerProfile",
        { slug, customerToken: token,
          expressToken: storedToken(EXPRESS_TOKEN_KEY),
          accountToken: storedToken(ACCOUNT_TOKEN_KEY),
          accountDeviceId: accountDeviceId() });
      if (!result?.profile) {
        try { localStorage.removeItem(customerTokenKey(slug)); } catch { /* ok */ }
      } else {
        savedCustomer = result;
        const profile = result.profile;
        set("nome", result.crossStore?.name || profile.name); set("telefone", profile.phone);
        contactSaved = Boolean(profile.name && profile.phone);
        fillAddressForm(profile.addresses?.find((a) => a.isPrimary) ||
          profile.addresses?.[0]);
        check("consentReuse", profile.consents?.reuse?.granted);
        check("consentStoreOffers", profile.consents?.storeOffers?.granted);
        check("consentExpressOffers", result.expressOffers?.granted);
        crossWasGranted = result.crossStore?.granted === true;
        check("consentCrossStore", crossWasGranted);
        saveConsentChoice(slug, {
          reuse: profile.consents?.reuse?.granted,
          storeOffers: profile.consents?.storeOffers?.granted,
          expressOffers: result.expressOffers?.granted,
          crossStore: crossWasGranted,
        });
        if (crossWasGranted && result.crossStore?.addresses?.length) {
          crossSuggestion = { name: profile.name, phone: profile.phone,
            addresses: result.crossStore.addresses };
          fillAddressForm(crossSuggestion.addresses[0]);
        }
        renderSavedCustomer(); renderCart();
      }
    } catch (error) {
      if (!error?.code?.endsWith("permission-denied")) return;
      try { localStorage.removeItem(customerTokenKey(slug)); } catch { /* ok */ }
    }
  }
  if (!savedCustomer) {
    const choice = readConsentChoice(slug);
    if (choice) {
      check("consentReuse", choice.reuse);
      check("consentStoreOffers", choice.storeOffers);
      check("consentExpressOffers", choice.expressOffers);
      check("consentCrossStore", false);
      crossWasGranted = false;
      consentChosen = true; applyConsentBox();
    }
  }
  // Outra loja (ou mesma, sem perfil nela): só sugere se houver token
  // Express do aparelho e consentimento entre lojas vigente no servidor.
  if (expressToken && !crossSuggestion && !savedCustomer) {
    try {
      const suggestion = await callShop("crossStoreSuggestion",
        { slug, expressToken });
      if (suggestion?.available) {
        crossSuggestion = suggestion;
        crossWasGranted = true;
        set("nome", suggestion.name); set("telefone", suggestion.phone);
        contactSaved = Boolean(suggestion.name && suggestion.phone);
        fillAddressForm(suggestion.lastAddress);
        check("consentCrossStore", true);
        const status = $("#gps-status");
        if (status) { status.hidden = false; status.textContent =
          "Preenchemos com seu último endereço guardado na Express, com sua permissão. Confira e corrija se precisar — a taxa é recalculada pelo bairro confirmado."; }
      } else {
        crossWasGranted = suggestion?.crossStore?.granted === true;
        check("consentCrossStore", crossWasGranted);
      }
      renderAddressChoices(); renderCart();
    } catch (error) {
      if (!error?.code?.endsWith("permission-denied")) return;
      try { localStorage.removeItem(EXPRESS_TOKEN_KEY); } catch { /* ok */ }
    }
  }
}
/* Endereço CEP primeiro + GPS (Fabio, 2026-12-26): CEP busca
 * rua/bairro (ViaCEP gratuito) e liga à zona do servidor; GPS sugere
 * ao tocar, sem guardar coordenada; lista de bairros com busca é a
 * reserva e bairro fora dela é digitado com região escolhida — loja
 * confirma, tarifa nunca inventada. Cupido: trecho do viaduto é
 * escolha do cliente. */
function fillNeighborhoodList() {
  const list = $("#bairros-aracruz");
  if (list && window.LojaModo?.ARACRUZ_NEIGHBORHOODS) {
    list.innerHTML = window.LojaModo.ARACRUZ_NEIGHBORHOODS
      .map((n) => `<option value="${esc(n)}">`).join("");
  }
}
function addressFields(target) {
  if (target === "register") return {
    street: $("#register-street"), number: $("#register-number"),
    hood: $("#register-neighborhood"), zone: $("#register-zone"),
    status: $("#register-cep-status"), summary: $("#register-address-summary") };
  const form = $("#delivery-form");
  return { street: form?.elements?.rua, number: form?.elements?.numero,
    hood: $("#bairro-nome"), zone: $("#bairro"),
    status: $("#gps-status"), summary: $("#address-summary") };
}
function currentZoneValue(target) {
  return addressFields(target).zone?.value || "";
}
function renderAddressSummary(target) {
  const f = addressFields(target);
  if (!f.summary) return;
  const street = f.street?.value.trim(), number = f.number?.value.trim();
  const hood = f.hood?.value.trim();
  f.summary.textContent = street
    ? `Entregar em: ${street}${number ? `, ${number}` : ""}${hood ? ` · ${hood}` : ""} — está certo? Corrija acima se precisar.`
    : "";
}
function applyAddressSuggestion(suggestion, target) {
  const f = addressFields(target);
  if (suggestion.street && f.street) f.street.value = suggestion.street;
  if (suggestion.number && f.number) f.number.value = suggestion.number;
  if (suggestion.neighborhood && f.hood) f.hood.value = suggestion.neighborhood;
  selectedAddressId = null;
  const zones = [...(f.zone?.options || [])].map((o) => o.value);
  const zone = window.LojaModo?.zoneForNeighborhood(
    suggestion.neighborhood, zones);
  if (zone && f.zone) f.zone.value = zone;
  lastQuote = null;
  renderAddressSummary(target);
  return zone;
}
async function lookupCep(rawCep, target) {
  const f = addressFields(target);
  const cep = String(rawCep || "").replace(/\D/g, "");
  if (cep.length !== 8) return;
  if (f.status) { f.status.hidden = false; f.status.textContent = "Buscando seu CEP…"; }
  try {
    const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`,
      { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("cep");
    const suggestion = window.LojaModo?.cepSuggestionFromViaCep(
      await response.json());
    if (!suggestion) throw new Error("cep-nao-encontrado");
    const zone = applyAddressSuggestion(suggestion, target);
    renderCart();
    if (f.status) f.status.textContent =
      `${suggestion.display}. Confira rua e bairro e complete o número. ` +
      (suggestion.city && !/aracruz/i.test(suggestion.city)
        ? "Este CEP não é de Aracruz — confira antes de continuar. "
        : "") +
      (zone ? "Região de entrega selecionada; a taxa vem do servidor."
        : /cupido/i.test(suggestion.neighborhood || "")
          ? "No Cupido, escolha o trecho: até ou após o viaduto."
          : "Escolha a região correspondente ao bairro.");
    f.number?.focus();
  } catch {
    if (f.status) f.status.textContent =
      "Não encontrei esse CEP. Use sua localização ou escolha o bairro na lista abaixo — funciona igual.";
  }
}
function wireAddressHelpers() {
  fillNeighborhoodList();
  for (const [cepId, target] of [["#register-cep", "register"],
      ["#address-cep", "address"]]) {
    $(cepId)?.addEventListener("input", (e) => {
      const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
      e.target.value = digits.length > 5
        ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
      if (digits.length === 8) lookupCep(digits, target);
    });
  }
  $("#register-gps-btn")?.addEventListener("click",
    () => useMyLocation("register"));
  for (const target of ["register", "address"]) {
    const f = addressFields(target);
    f.hood?.addEventListener("change", () => {
      const zones = [...(f.zone?.options || [])].map((o) => o.value);
      const zone = window.LojaModo?.zoneForNeighborhood(f.hood.value, zones);
      if (zone && f.zone) f.zone.value = zone;
      lastQuote = null; renderAddressSummary(target); renderCart();
    });
    for (const el of [f.street, f.number, f.hood]) {
      el?.addEventListener("input", () => renderAddressSummary(target));
    }
  }
}
/* GPS: permissão só neste toque, nunca ao abrir. A coordenada vai do
 * aparelho ao OpenStreetMap (Nominatim, gratuito) para virar sugestão
 * de rua/bairro; não é enviada nem guardada pela Express. Tudo fica
 * editável e a zona/taxa final é do servidor, pelo bairro confirmado. */
async function useMyLocation(target = "address") {
  const status = target === "register" ? $("#register-cep-status") : $("#gps-status");
  if (status) status.hidden = false;
  const manual = (message) => {
    if (status) status.textContent = message;
    (target === "register" ? $("#register-street")
      : $("#delivery-form")?.elements?.rua)?.focus();
  };
  if (!navigator.geolocation) {
    manual("Localização indisponível neste aparelho. Preencha rua, número e bairro manualmente — funciona igual.");
    return;
  }
  if (status) status.textContent = "Pedindo sua localização… você pode negar e preencher manualmente.";
  let position;
  try {
    position = await new Promise((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject,
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }));
  } catch (error) {
    manual(error?.code === 1
      ? "Você negou a localização — sem problema. Preencha rua, número e bairro manualmente."
      : "Não consegui obter sua localização agora. Preencha rua, número e bairro manualmente.");
    return;
  }
  try {
    const { latitude, longitude } = position.coords;
    const url = "https://nominatim.openstreetmap.org/reverse?format=jsonv2" +
      `&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}` +
      "&zoom=18&addressdetails=1";
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("reverse");
    const suggestion = window.LojaModo?.gpsSuggestionFromNominatim(
      await response.json());
    if (!suggestion) throw new Error("sem sugestão");
    applyAddressSuggestion(suggestion, target);
    const zone = currentZoneValue(target);
    renderCart();
    if (status) status.textContent =
      `Sugestão pela sua localização: ${suggestion.display || "bairro identificado"} (© OpenStreetMap). ` +
      "Confira e corrija rua, número, bairro e região — o GPS pode errar. " +
      (zone ? "Região correspondente selecionada; " : "Escolha a região correspondente ao bairro; ") +
      "a taxa final é recalculada no servidor pelo bairro confirmado. A coordenada não foi guardada.";
    if (!suggestion.number) (target === "register" ? $("#register-number")
      : $("#delivery-form")?.elements?.numero)?.focus();
  } catch {
    manual("Obtive a localização, mas não consegui transformar em rua/bairro agora. Preencha manualmente — a coordenada não foi guardada.");
  }
}
async function exportSavedCustomer() {
  const slug = realStore?.slug;
  const token = storedToken(customerTokenKey(slug));
  if (!slug || !token || !callShop) return;
  try {
    const data = await callShop("exportCustomerData",
      { slug, customerToken: token, expressToken: storedToken(EXPRESS_TOKEN_KEY) });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(
      [JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = "meus-dados-express-delivery.json";
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (error) { toast(error?.message || "Não foi possível baixar seus dados."); }
}
async function deleteSavedCustomer() {
  const slug = realStore?.slug;
  const token = storedToken(customerTokenKey(slug));
  if (!slug || !token || !callShop) return;
  if (!window.confirm("Apagar seu perfil nesta loja? O cadastro compartilhado da Express é separado. Pedidos encerrados ficam anonimizados.")) return;
  try {
    await callShop("deleteCustomerProfile", { slug, customerToken: token, expressToken: storedToken(EXPRESS_TOKEN_KEY) });
    try {
      localStorage.removeItem(customerTokenKey(slug));
      localStorage.removeItem(consentChoiceKey(slug));
    } catch { /* ok */ }
    savedCustomer = null; crossSuggestion = null; crossWasGranted = false;
    consentChosen = false; applyConsentBox();
    renderSavedCustomer();
    ["consentReuse", "consentStoreOffers", "consentExpressOffers",
      "consentCrossStore"].forEach((name) => {
      const input = $("#delivery-form")?.elements?.[name];
      if (input) input.checked = false;
    });
    toast("Seus dados guardados foram apagados.");
  } catch (error) { toast(error?.message || "Não foi possível apagar agora."); }
}

/* ---------- Dashboard do lojista ----------
 * Sem slug e sem sessão: primeiro a tela de login igual à do painel
 * Express (mesma conta Firebase Auth, sem seletor de perfil); a
 * demonstração identificada é escolha explícita. Com login, o sistema
 * identifica lojista x administrador (claim) e carrega dados reais
 * pela Function callable `shop`, salvando de verdade. Erro de
 * permissão mostra aviso claro e não mistura exemplos com a conta.
 * Link público (?loja=) nunca pede login. Taxas sempre do servidor. */
const DASH_SECTIONS = [
  ["visao", "Visão geral"], ["pedidos", "Pedidos"], ["clientes", "Clientes"], ["loja", "Loja"],
  ["horarios", "Horários"], ["catalogo", "Cardápio"], ["estoque", "Estoque"], ["financeiro", "Financeiro"], ["equipe", "Equipe"], ["mesas", "Mesas e comandas"], ["pix", "Pagamentos"],
  ["entrega", "Entrega e retirada"], ["cupons", "Cupons"],
  ["promocoes", "Promoções"], ["fidelidade", "Fidelidade"],
  ["relatorios", "Relatórios"],
  ["divulgacao", "Marketing e divulgação"],
  ["config", "Configurações"], ["assinaturas", "Meu plano"], ["aprovacoes", "Lojas e aprovações"],
];
/* Aprovações só aparece para administrador (claim admin) logado; conta
 * admin sem loja própria vê só essa seção. */
function visibleDashSections() {
  if (dash?.mode === "real" && dash.isAdmin) {
    return dash.adminOnly
      ? DASH_SECTIONS.filter(([id]) => ["aprovacoes","assinaturas"].includes(id))
      : DASH_SECTIONS;
  }
  return DASH_SECTIONS.filter(([id]) => id !== "aprovacoes" && (!["assinaturas","estoque","financeiro","equipe","mesas"].includes(id) || dash?.mode === "real"));
}
/* Barra inferior do app (imagem aprovada por Fabio em 2026-12-24):
 * Pedidos primeiro; o conteúdo do antigo botão "Mais" mora dentro do
 * menu do lojista (botão Menu / hambúrguer), junto das páginas úteis
 * e do suporte, no mesmo estilo. Nenhuma função some. */
const DASH_BOTTOM = [
  ["pedidos", "Pedidos"], ["catalogo", "Cardápio"], ["clientes", "Clientes"],
  ["relatorios", "Relatórios"], ["menu", "Menu"],
];
const DASH_MORE = ["visao", "loja", "horarios", "pix", "entrega", "cupons", "estoque", "financeiro", "equipe", "mesas",
  "promocoes", "fidelidade", "divulgacao", "config", "assinaturas", "aprovacoes"];
const DASH_ICONS = {
  visao: '<path d="M3 12 12 3l9 9M5 10v11h14V10M10 21v-7h4v7"/>',
  loja: '<path d="M3 10l2-6h14l2 6M5 13v8h14v-8M3 10q3 6 6 0 3 6 6 0 3 6 6 0M10 21v-5h4v5"/>',
  horarios: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  pix: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20M6 15h3"/>',
  entrega: '<path d="M2 6h12v11H8M2 17h2M14 10h5l3 4v3h-2M14 17h2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
  retirada: '<path d="M4 8h16l1 13H3L4 8ZM8 10V7a4 4 0 0 1 8 0v3"/>',
  cupons: '<path d="M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6zM14 5v3m0 3v2m0 3v3"/>',
  fidelidade: '<path d="M12 21S2 15 2 8a5 5 0 0 1 10-1 5 5 0 0 1 10 1c0 7-10 13-10 13Z"/>',
  divulgacao: '<path d="M3 9h6l11-5v16L9 15H3zM9 9v6m-4 0 2 6h4l-2-6"/>',
  config: '<path d="M3 6h3m4 0h11M3 12h11m4 0h3M3 18h3m4 0h11"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  pedidos: '<path d="M6 8h15l-1.5 9h-12z"/><path d="M6 8 5 3H2"/><circle cx="9" cy="20" r="1.6"/><circle cx="17" cy="20" r="1.6"/>',
  catalogo: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  clientes: '<circle cx="9" cy="8" r="3.4"/><path d="M3 20c.8-3.4 3.1-5 6-5s5.2 1.6 6 5"/><path d="M16 5.2a3.4 3.4 0 0 1 0 5.9M17.6 15.4c1.8.7 3 2.2 3.4 4.6"/>',
  relatorios: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
  mais: '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  financeiro: '<rect x="2" y="5" width="20" height="14" rx="3"/><circle cx="12" cy="12" r="3"/>',
  equipe: '<circle cx="9" cy="7" r="4"/><path d="M2 21v-3a7 7 0 0 1 14 0v3M17 4a4 4 0 0 1 0 7M19 14q3 1 3 7"/>',
  estoque: '<path d="M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10"/>',
  assinaturas: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h5"/>',
  aprovacoes: '<path d="M4 5h16M4 12h16M4 19h10"/>',
  promocoes: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9z"/><circle cx="7.5" cy="7.5" r="1.6"/>',
};
const dashIcon = (id) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DASH_ICONS[id] || DASH_ICONS.mais}</svg>`;
const pendingApprovalsCount = () =>
  dash?.adminSummary?.pending ?? (dash?.adminStores || []).filter((s) => s.approvalStatus === "pending").length;
const STORE_CATEGORIES = ["Marmitas", "Lanches", "Açaí e sobremesas", "Pizza e massas",
  "Mercado", "Farmácia", "Pet shop", "Bebidas", "Outros"];
let dash = null;
let shopDemoChosen = false;
let shopAuthChecked = false;
let shopOrderPollTimer = null;
let ordersUpdatedAt = null;
let shopKnownOrderIds = null;
function storedOrderView() {
  try { return localStorage.getItem("express-delivery-pedidos-visao") === "quadro" ? "quadro" : "grade"; }
  catch { return "grade"; }
}

const slugId = (name, fallback) => norm(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || fallback;
const centsMoney = (cents) => money((Number(cents) || 0) / 100);
/* Linha de fidelidade do pedido (dashboard/comanda): desconto ou
 * brinde bancado pela loja, separado do cupom. */
function loyaltyOrderLine(order) {
  if (!order?.loyalty) return "";
  return order.loyalty.type === "gift"
    ? `Fidelidade: brinde ${order.loyalty.giftDescription} (custo da loja)`
    : `Fidelidade (custo da loja): − ${centsMoney(order.loyaltyDiscountCents || 0)}`;
}
const isDemoDash = () => dash.mode === "demo";
const demoToast = (msg) => toast(`${msg} (demonstração)`);
function fmtDateTime(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleString("pt-BR",
    { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}
function fmtDate(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString("pt-BR");
}
function toLocalInput(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const dashPanel = (name) => document.querySelector(`[data-panel="${name}"]`);

function demoStats(days) {
  const topProducts = [
    { name: "Açaí montável", qty: days === 30 ? 141 : 34, revenueCents: days === 30 ? 423000 : 102000 },
    { name: "Marmita executiva", qty: days === 30 ? 118 : 27, revenueCents: days === 30 ? 270220 : 61830 },
    { name: "Suco natural 500 ml", qty: days === 30 ? 86 : 19, revenueCents: days === 30 ? 86000 : 19000 },
    { name: "Tapioca de queijo e presunto", qty: days === 30 ? 64 : 15, revenueCents: days === 30 ? 102400 : 24000 },
  ];
  const loyaltyToday = { loyaltyOrders: 1, loyaltyDiscountCents: 450,
    loyaltyGiftOrders: 0 };
  const loyaltyPeriod = { loyaltyOrders: days === 30 ? 18 : 4,
    loyaltyDiscountCents: days === 30 ? 8100 : 1800, loyaltyGiftOrders: 0 };
  const result = {
    origins: [
      { origin: "instagram", visits: 214, orders: 31, paidOrders: 28, revenueCents: 118900, conversionPercent: 14.5 },
      { origin: "whatsapp", visits: 96, orders: 22, paidOrders: 20, revenueCents: 84900, conversionPercent: 22.9 },
      { origin: "balcao", visits: 40, orders: 9, paidOrders: 9, revenueCents: 35600, conversionPercent: 22.5 },
      { origin: "direto", visits: 58, orders: 6, paidOrders: 5, revenueCents: 21030, conversionPercent: 10.3 },
    ],
    today: { orders: 12, awaitingPix: 2, preparing: 3, delivered: 7, revenueCents: 48650,
      pickupOrders: 4, deliveryOrders: 8,
      paymentMethods: [
        { method: "pix", label: "Pix", orders: 7, revenueCents: 30250, feesChargedCents: 0, storeFeeCostCents: 0 },
        { method: "credit", label: "Cartão de crédito", orders: 5, revenueCents: 18400, feesChargedCents: 209, storeFeeCostCents: 0 },
      ] },
    period: days === 30
      ? { days: 30, orders: 264, revenueCents: 1120840, avgTicketCents: 4245, promotionDiscountCents: 18450, promotionOrders: 41, topProducts,
          pickupOrders: 82, deliveryOrders: 182,
          paymentMethods: [
            { method: "pix", label: "Pix", orders: 170, revenueCents: 720000, feesChargedCents: 0, storeFeeCostCents: 0 },
            { method: "credit", label: "Cartão de crédito", orders: 94, revenueCents: 400840, feesChargedCents: 2895, storeFeeCostCents: 0 },
          ] }
      : { days: 7, orders: 68, revenueCents: 289430, avgTicketCents: 4256, promotionDiscountCents: 4320, promotionOrders: 9, topProducts,
          pickupOrders: 21, deliveryOrders: 47,
          paymentMethods: [
            { method: "pix", label: "Pix", orders: 44, revenueCents: 186000, feesChargedCents: 0, storeFeeCostCents: 0 },
            { method: "credit", label: "Cartão de crédito", orders: 24, revenueCents: 103430, feesChargedCents: 820, storeFeeCostCents: 0 },
          ] },
  };
  Object.assign(result.today, loyaltyToday);
  Object.assign(result.period, loyaltyPeriod);
  return result;
}

function demoDashState() {
  const categories = [...new Set(products.map((p) => p.cat))].map((name, i) => ({
    id: `demo-cat-${slugId(name, `cat${i}`)}`, name, order: i, active: true,
  }));
  const catId = (name) => categories.find((c) => c.name === name)?.id || categories[0]?.id;
  const dashProducts = products.filter((p) => !p.isCombo).map((p, i) => ({
    id: `demo-prod-${p.id}`, categoryId: catId(p.cat), name: p.name,
    description: p.desc || "", priceCents: Math.round(p.price * 100),
    photoUrl: p.photoUrl || "", available: p.available !== false,
    order: i, featured: p.id === 8,
    optionGroups: (p.optionGroups || []).map((g) => ({
      id: g.id, name: g.name, min: g.min || 0, max: g.max || 1,
      options: g.options.map((o) => ({
        id: o.id, name: o.name, priceCents: Math.round((o.price || 0) * 100),
        available: o.available !== false,
      })),
    })),
  }));
  const now = Date.now();
  const demoOrders = [
    { id: "demo-ord-1043", code: "EXP-LOJA-1043", status: "awaiting_confirmation",
      createdAt: now - 8 * 60000, neighborhood: "Centro", zone: "Sede e Bairros (Padrão)",
      customer: { name: "Juliana (exemplo)", phone: "27999990001", street: "Rua Exemplo", number: "123", complement: "", reference: "Casa de muro azul" },
      notes: "Sem açúcar, por favor.",
      items: [{ name: "Açaí montável", qty: 1, note: "capricha na granola", lineTotalCents: 3000,
        options: [
          { groupName: "Tamanho", name: "500 ml", priceCents: 500 },
          { groupName: "Cobertura", name: "Nutella", priceCents: 400 },
          { groupName: "Frutas", name: "Banana", priceCents: 0 },
          { groupName: "Frutas", name: "Morango", priceCents: 300 },
          { groupName: "Complementos", name: "Granola", priceCents: 0 },
        ] }],
      itemsTotalCents: 3000, deliveryFeeCents: 700, discountCents: 0, totalCents: 3700, delivery: null },
    { id: "demo-ord-1042", code: "EXP-LOJA-1042", status: "awaiting_payment",
      createdAt: now - 21 * 60000, neighborhood: "Guanabara", zone: "Sede e Bairros (Padrão)",
      customer: { name: "Mariana (exemplo)", phone: "27999990002", street: "Av. Exemplo", number: "45", complement: "Apto 2", reference: "" },
      notes: "",
      items: [
        { name: "Marmita executiva", qty: 1, options: [], lineTotalCents: 2290 },
        { name: "Suco natural 500 ml", qty: 1, options: [], lineTotalCents: 1000 },
      ],
      itemsTotalCents: 3290, deliveryFeeCents: 700, discountCents: 0, totalCents: 3990, delivery: null },
    { id: "demo-ord-1041", code: "EXP-LOJA-1041", status: "preparing",
      createdAt: now - 38 * 60000, neighborhood: "Centro", zone: "Sede e Bairros (Padrão)",
      customer: { name: "Carlos (exemplo)", phone: "27999990003", street: "Rua Exemplo", number: "900", complement: "", reference: "" },
      notes: "",
      items: [{ name: "Tapioca de queijo e presunto", qty: 2, options: [], lineTotalCents: 3200 }],
      itemsTotalCents: 3200, deliveryFeeCents: 700, discountCents: 0, totalCents: 3900, delivery: null },
    { id: "demo-ord-1040", code: "EXP-LOJA-1040", status: "dispatched",
      createdAt: now - 64 * 60000, neighborhood: "Jequitibá", zone: "Sede e Bairros (Padrão)",
      customer: { name: "Ana (exemplo)", phone: "27999990004", street: "Rua Exemplo", number: "12", complement: "", reference: "" },
      notes: "",
      items: [
        { name: "Marmita fit", qty: 1, options: [], lineTotalCents: 2690 },
        { name: "Pudim de leite", qty: 1, options: [], lineTotalCents: 990 },
      ],
      itemsTotalCents: 3680, deliveryFeeCents: 700, discountCents: 0, totalCents: 4380,
      origin: "instagram", scheduledFor: now + 3 * 3600000,
      fulfillment: "delivery",
      payment: { method: "credit", label: "Cartão de crédito",
        provider: "mercadopago", automatic: true, installments: 1,
        feeCents: 131, storeFeeCostCents: 0, feePayer: "customer",
        changeForCents: 0, changeCents: 0, collectBy: "mercadopago", status: "confirmed" },
      paymentFeeCents: 131, courierFeeCents: 700,
      delivery: { orderCode: "EXP-EXEMPLO", status: "run", picked: true, done: false } },
    { id: "demo-ord-1044", code: "EXP-LOJA-1044", status: "ready",
      createdAt: now - 12 * 60000, neighborhood: "", zone: "",
      customer: { name: "Rafael (exemplo)", phone: "27999990005", street: "", number: "", complement: "", reference: "" },
      notes: "",
      items: [{ name: "Marmita executiva", qty: 1, options: [], lineTotalCents: 2290 }],
      itemsTotalCents: 2290, deliveryFeeCents: 0, courierFeeCents: 0,
      discountCents: 0, totalCents: 2290, delivery: null,
      fulfillment: "pickup",
      pickupInstructions: "Retire no balcão e informe o código do pedido (exemplo).",
      payment: { method: "pix", label: "Pix", provider: "mercadopago",
        automatic: true, feeCents: 0, storeFeeCostCents: 0, feePayer: "store",
        changeForCents: 0, changeCents: 0, collectBy: "mercadopago", status: "confirmed" },
      paymentFeeCents: 0 },
  ];
  return {
    mode: "demo", user: null, authAvailable: false, section: "pedidos",
    store: {
      name: "Sabor da Lú", slug: "sabor-da-lu",
      description: "Marmitas, lanches e açaí montável. Loja de exemplo da demonstração.",
      category: "Marmitas", logoUrl: "", coverUrl: "",
      whatsapp: "27999990000", phone: "27999990000",
      pickupAddress: "Rua Exemplo, 123 — Centro, Aracruz (exemplo)",
      hours: { 1: { open: "10:30", close: "22:00" }, 2: { open: "10:30", close: "22:00" },
        3: { open: "10:30", close: "22:00" }, 4: { open: "10:30", close: "22:00" },
        5: { open: "10:30", close: "22:00" }, 6: { open: "10:30", close: "22:00" } },
      prepMinutes: 35, minOrderCents: 1500, areas: [], areasConfigured: true, paused: false, pauseUntil: null,
      deliveryDiscount: { type: "none", value: 0, minOrderCents: 0 },
      loyalty: { enabled: true, ordersRequired: 5, benefitType: "percent",
        value: 10, giftDescription: "", benefitValidityDays: 30,
        minOrderCents: 0 },
      pickup: { enabled: true, minutes: 20,
        instructions: "Retire no balcão e informe o código do pedido (exemplo)." },
      paymentConfig: {
        cash: { enabled: true, feePercentBps: 0, feeFixedCents: 0,
          feePayer: "store", releaseDays: 0, returnPolicy: "delivery" },
        pix: { enabled: true, feePercentBps: 99, feeFixedCents: 0,
          feePayer: "store", releaseDays: 0 },
        credit: { enabled: true, feePercentBps: 399, feeFixedCents: 0,
          feePayer: "customer", releaseDays: 30, maxInstallments: 3,
          installmentFeePercentBps: 100 },
      },
      paymentMethods: [
        { method: "cash", label: "Dinheiro", enabled: true,
          feePercentBps: 0, feeFixedCents: 0, feePayer: "store",
          releaseDays: 0, returnPolicy: "delivery" },
        { method: "pix", label: "Pix", enabled: true,
          feePercentBps: 99, feeFixedCents: 0, feePayer: "store", releaseDays: 0 },
        { method: "credit", label: "Cartão de crédito", enabled: true,
          feePercentBps: 399, feeFixedCents: 0, feePayer: "customer",
          releaseDays: 30, maxInstallments: 3, installmentFeePercentBps: 100 },
      ],
      approvalStatus: "approved",
      schedulingEnabled: true, scheduleLeadMinutes: 60, scheduleMaxDays: 7,
      settings: { notifyNewOrder: true, notifyPix: true, notifyDelivery: true, soundAlert: true },
    },
    pix: { configured: false, automaticOnly: false },
    mercadoPago: { connected: true, enabled: true, cardReady: true,
      nickname: "Sabor da Lú (exemplo)", tokenMasked: "***0000",
      publicKey: "APP_USR-exemplo" },
    categories, products: dashProducts,
    coupons: [
      { id: "demo-cup-1", code: "BEMVINDO10", type: "percent", value: 10,
        minOrderCents: 3000, startsAt: null, endsAt: null, maxUses: null, active: true },
      { id: "demo-cup-2", code: "ENTREGA5", type: "fixed", value: 500,
        minOrderCents: 0, startsAt: null, endsAt: null, maxUses: 50, active: false },
    ],
    loyaltyUsage: { customersWithProgress: 12, benefitsAvailable: 3,
      benefitsUsed: 4, benefitsExpired: 1, discountCents: 1800,
      recentUses: [{ orderCode: "EXP-LOJA-1031", usedAt: now - 86400000,
        benefitLabel: "10% de desconto nos produtos", discountCents: 450 }] },
    zones: [], orders: demoOrders, stats: demoStats(7), statsDays: 7,
    orderFilter: "active", orderSearch: "", orderLimit: 50, expandedOrders: new Set(),
    orderView: storedOrderView(),
    customers: null, customersLoading: false, customersError: false,
    trackingByOrder: {}, openTracking: new Set(),
    promotions: [
      { id: "demo-combo-1", type: "combo", name: "Combo marmita + suco (exemplo)",
        description: "", active: true, weekdays: [], startTime: null, endTime: null,
        startsAt: null, endsAt: null, maxUses: null, usedCount: 0,
        scheduleText: "todos os dias", label: "Combo", priceCents: 2790,
        originalPriceCents: 3290, savingsCents: 500, available: true,
        items: [{ productId: "demo-prod-1", qty: 1, name: "Marmita executiva", priceCents: 2290 },
          { productId: "demo-prod-5", qty: 1, name: "Suco natural 500 ml", priceCents: 1000 }] },
      { id: "demo-promo-1", type: "discount", name: "20% na marmita (exemplo)",
        description: "", active: true, scope: "product", productId: "demo-prod-1",
        valueType: "percent", value: 20, weekdays: [], startTime: null, endTime: null,
        startsAt: null, endsAt: null, maxUses: null, usedCount: 0,
        scheduleText: "todos os dias", label: "20% OFF" },
      { id: "demo-promo-2", type: "buy_x_pay_y", name: "Suco leve 3 pague 2 (exemplo)",
        description: "", active: true, scope: "product", productId: "demo-prod-5",
        buyQty: 3, payQty: 2, weekdays: [], startTime: null, endTime: null,
        startsAt: null, endsAt: null, maxUses: null, usedCount: 0,
        scheduleText: "todos os dias", label: "Leve 3 pague 2" },
    ],
    promotionDraft: null,
    productDraft: null, categoryDraft: null, couponDraft: null,
    importDraft: null, productSearch: "", pixTest: null, alert: null,
    loadingUid: null, isAdmin: false, adminOnly: false,
    adminStores: null, adminError: null, adminLoading: false,
    adminFilter: "pending", adminSearch: "",
  };
}

/* Estado da loja a partir do myStore do servidor (campos novos podem não
 * vir enquanto o backend não é publicado: tudo tem padrão seguro). */
function applyMyStore(data) {
  dash.photoLimit = data?.photoLimit;
  dash.highlights = data?.highlights;
  dash.boost = data?.boost;
  dash.boostOffer = data?.boostOffer;
  const sf = data?.storefront || null;
  dash.store = {
    name: sf?.name || "", slug: sf?.slug || "",
    description: sf?.description || "", category: sf?.category || "",
    accent: sf?.accent || "", spotlight:sf?.spotlight === true,
    logoUrl: sf?.logoUrl || "", coverUrl: sf?.coverUrl || "",
    whatsapp: sf?.whatsapp || "", phone: sf?.phone || "",
    pickupAddress: sf?.pickupAddress || "",
    hours: sf?.hours || null,
    prepMinutes: sf?.prepMinutes ?? 30,
    minOrderCents: sf?.minOrderCents || 0,
    deliveryDiscount: Modo.normalizeDeliveryDiscount(sf?.deliveryDiscount),
    loyalty: Modo.normalizeLoyalty(sf?.loyalty || data?.loyalty),
    pickup: Modo.normalizePickup(sf?.pickup || data?.pickup),
    paymentConfig: Modo.normalizePaymentConfig(
      sf?.paymentConfig || data?.paymentConfig),
    paymentMethods: Array.isArray(sf?.paymentMethods || data?.paymentMethods)
      ? (sf?.paymentMethods || data?.paymentMethods) : null,
    areas: Array.isArray(sf?.areas) ? sf.areas : [],
    areasConfigured: sf?.areasConfigured === true,
    paused: sf?.paused === true,
    pauseUntil: sf?.pauseUntil || null,
    approvalStatus: sf?.approvalStatus || null,
    rating: data?.rating || undefined,
    schedulingEnabled: sf?.schedulingEnabled !== false,
    scheduleLeadMinutes: sf?.scheduleLeadMinutes ?? 60,
    scheduleMaxDays: sf?.scheduleMaxDays ?? 7,
    settings: { notifyNewOrder: true, notifyPix: true, notifyDelivery: true, soundAlert: true,
      ...(sf?.settings || {}) },
  };
  dash.pixSecurity = data?.pix?.securityReady;
  dash.pix = data?.pix?.configured
    ? { configured: true, keyMasked: data.pix.keyMasked || "***",
        receiverName: data.pix.receiverName || "", city: data.pix.city || "" }
    : { configured: false, keyMasked: "", receiverName: "", city: "" };
  dash.mercadoPago = data?.mercadoPago || { connected: false, enabled: false };
  dash.categories = Array.isArray(data?.categories) ? data.categories : [];
  dash.products = (Array.isArray(data?.products) ? data.products : [])
    .map((p) => ({ ...p, featured: p.featured === true,
      optionGroups: Array.isArray(p.optionGroups) ? p.optionGroups : [] }));
  if (data && "campaign" in data) dash.campaign = data.campaign;
  if (Array.isArray(data?.coupons)) dash.coupons = data.coupons;
  if (data?.loyaltyUsage) dash.loyaltyUsage = data.loyaltyUsage;
  dash.promotions = Array.isArray(data?.promotions) ? data.promotions : [];
  dash.combos = Array.isArray(data?.combos) ? data.combos : [];
  if (Array.isArray(data?.zones) && data.zones.length) dash.zones = data.zones;
  dash.hasStorefront = Boolean(sf);
  if (dash.mode === "real") syncCustomerPreview();
}

async function dashSaveStore(overrides, successMsg) {
  if (isDemoDash()) {
    const { settings, ...rest } = overrides;
    Object.assign(dash.store, rest);
    if (rest.paymentConfig) dash.store.paymentMethods = null;
    if (settings) dash.store.settings = { ...dash.store.settings, ...settings };
    syncCustomerPreview();
    demoToast(successMsg);
    return;
  }
  if (!dash.store.name && !overrides.name) {
    toast("Monte a loja primeiro na aba Loja (nome e endereço).");
    setDashSection("loja");
    throw Object.assign(new Error("Loja ainda não montada."), { silent: true });
  }
  const result = await callShop("saveStore", Modo.buildStorePayload(overrides));
  if (result?.storefront !== undefined || result?.categories) applyMyStore(result);
  else Object.assign(dash.store, overrides);
  dash.hasStorefront = Boolean(dash.store.name);
  syncCustomerPreview();
  toast(successMsg);
}

function dashError(error, fallback) {
  if (error?.silent) return;
  console.warn("Dashboard:", error?.code || error);
  toast(Modo.cleanErrorMessage(error, fallback));
}

function storeStatusInfo() {
  const s = dash.store;
  if (s.paused) return { label: "Loja pausada", tone: "bad", open: false };
  if (s.pauseUntil && s.pauseUntil > Date.now()) {
    return { label: `Pausada até ${new Date(s.pauseUntil).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`,
      tone: "warn", open: false };
  }
  if (s.hours && Object.keys(s.hours).length) {
    const now = new Date();
    const toMin = (v) => { const [h, m] = String(v).split(":").map(Number); return h * 60 + m; };
    const minutes = now.getHours() * 60 + now.getMinutes();
    const today = s.hours[String(now.getDay())];
    const yesterday = s.hours[String((now.getDay() + 6) % 7)];
    const openToday = today && ((toMin(today.close) > toMin(today.open) &&
      minutes >= toMin(today.open) && minutes < toMin(today.close)) ||
      (toMin(today.close) <= toMin(today.open) && minutes >= toMin(today.open)));
    const openYesterday = yesterday && toMin(yesterday.close) <= toMin(yesterday.open) &&
      minutes < toMin(yesterday.close);
    if (!openToday && !openYesterday) return { label: "Fechada pelo horário", tone: "warn", open: false };
  }
  return { label: "Aberta para pedidos", tone: "ok", open: true };
}

const dashStoreLink = () => Modo.storeLink(dash.store.slug, location.origin);
const needsAttentionOrder = (o) => orderState(o).priority > 0;
const awaitingCount = () => (dash?.orders || []).filter(needsAttentionOrder).length;
/* Botão de retorno ao dashboard: só conta real logada, sem slug público.
 * Na visão do cliente ele fica visível no topo; o contador mostra pedidos
 * aguardando confirmação, atualizados pela verificação periódica. */
/* Prévia isolada (Fabio, 2026-12-29): lojista logado em "Ver como
 * cliente" rola o cardápio, mas não navega para Início/Lojas/Pedidos/
 * Perfil nem para links externos da vitrine. A única saída é o botão
 * fixo "Voltar ao dashboard". Loja pública (?loja=) e demonstração
 * não entram neste modo. */
function syncMerchantPreview(merchantView) {
  const merchant = merchantView ?? !$("#view-lojista")?.hidden;
  merchantPreview = !merchant && dash?.mode === "real" &&
    !Modo.slugFromUrl(location.search, location.pathname);
  document.body.classList.toggle("merchant-preview", merchantPreview);
  const bar = $("#merchant-preview-bar");
  if (bar) bar.hidden = !merchantPreview;
  for (const el of document.querySelectorAll(
    ".customer-nav, .customer-links, #view-switch, .topbar .brand")) {
    el.toggleAttribute("inert", merchantPreview);
    if (merchantPreview) el.setAttribute("aria-hidden", "true");
    else el.removeAttribute("aria-hidden");
  }
  return merchantPreview;
}
function renderDashboardStoreButton() {
  const btn = $("#dashboard-store-btn");
  if (!btn) return;
  const logged = dash?.mode === "real" &&
    !Modo.slugFromUrl(location.search, location.pathname);
  btn.hidden = !logged || merchantPreview;
  const count = logged ? awaitingCount() : 0;
  const badge = $("#dashboard-store-count");
  if (badge) {
    badge.hidden = count === 0;
    badge.textContent = count ? String(count) : "";
  }
  btn.setAttribute("aria-label", count
    ? `Dashboard da loja, ${count} pedido(s) com pendências`
    : "Dashboard da loja");
}

const merchantHints = {
  visao:"Resumo do dia e pendências", pedidos:"Aceitar, preparar e chamar motoboy",
  catalogo:"Editar produtos, preços, fotos e categorias", estoque:"Conferir saldo e reposição",
  clientes:"Consultar clientes e consentimentos", relatorios:"Acompanhar vendas por período",
  financeiro:"Conferir recebimentos e taxas", equipe:"Gerenciar acessos de funcionários",
  mesas:"Atender mesas e fechar comandas", loja:"Nome, endereço, logotipo e capa",
  horarios:"Abrir, fechar e ajustar tempo de preparo", pix:"Dinheiro, Pix, cartão e Mercado Pago",
  entrega:"Retirada, taxas e regiões atendidas", cupons:"Criar códigos de desconto",
  promocoes:"Ofertas por produto e horário", fidelidade:"Recompensas e benefícios",
  divulgacao:"Compartilhar a loja e campanhas", config:"Som, notificações e alertas de pedidos",
  assinaturas:"Meu plano, limites, benefícios e assinaturas", aprovacoes:"Revisar lojas"
};
function merchantLinks() {
  const dialog = $("#merchant-links");
  const visible = new Map(visibleDashSections());
  const buttons = ids => ids.filter(id => visible.has(id)).map(id => {
    const count = id === "aprovacoes" ? pendingApprovalsCount()
      : id === "pedidos" ? awaitingCount() : 0;
    const active = dash.section === id;
    return `<button type="button" class="${active ? "active" : ""}" data-action="merchant-section" data-section="${id}"${active ? ' aria-current="page"' : ""}>${dashIcon(id)}<span>${esc(visible.get(id))}<small>${esc(merchantHints[id])}</small></span>${count ? `<span class="count">${count}</span>` : ""}</button>`;
  }).join("");
  const link = (href,label,icon,sameTab = false) =>
    `<a href="${esc(href)}"${sameTab ? "" : ' target="_blank" rel="noopener noreferrer"'}>${dashIcon(icon)}${esc(label)}${sameTab ? "" : '<svg class="outbound" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 18 18 6M7 6h11v11"/></svg>'}</a>`;
  const site = "https://www.expressentregas.com.br";
  const storeLink = !dash.adminOnly && dashStoreLink();
  const account = dash.mode === "real" ? `
    <h3>Conta</h3>
    <p class="menu-account">${esc(dash.user?.email || "")}</p>
    <button type="button" data-action="sign-out">${dashIcon("clientes")}Sair</button>` : "";
  const isAdmin = dash.mode === "real" && dash.isAdmin;
  const adminButtons = isAdmin ? `
    <h3>Administração</h3>
    ${link(site + "/admin/","Painel do Administrador","aprovacoes",true)}` : "";
  dialog.querySelector("nav").innerHTML = `
    ${dash.adminOnly ? "" : `<h3>Minha loja</h3>
    ${dash.mode === "real" ? '<button type="button" data-action="account-jump">'+dashIcon("entrega")+'<span>Conta dos motoboys<small>Pagamento de corridas, Pix e lembretes</small></span></button>' : ""}
    ${buttons(["visao","pedidos","catalogo","estoque","clientes","relatorios","financeiro","equipe","mesas"])}
    <h3>Configurar loja</h3>
    ${buttons(["loja","horarios","pix","entrega","cupons","promocoes","fidelidade","divulgacao","config","assinaturas"])}`}
    ${adminButtons}
    ${dash.adminOnly ? "" : `<h3>${dash.mode === "demo" ? "Link da sua loja (exemplo)" : "Link da sua loja"}</h3>
    <p class="menu-link-text">${esc(storeLink ? storeLink.replace(/^https?:\/\//, "") : "Defina o endereço da loja em Menu › Loja")}</p>
    <button type="button" data-action="copy-link">${dashIcon("divulgacao")}Copiar link</button>
    <button type="button" data-action="share-link">${dashIcon("divulgacao")}Compartilhar</button>`}
    ${account}
    <h3>Todos os links</h3>
    ${isAdmin ? `<h4>Administração</h4>
    ${link(site + "/admin/","Painel do Administrador","aprovacoes",true)}` : ""}
    <h4>Áreas</h4>
    ${link(site + "/central/","Central do lojista","config",true)}
    ${link(site + "/entregas/","Express Entregas","entrega",true)}
    ${link(site + "/loja/","Express Delivery (dashboard)","loja",true)}
    ${storeLink ? link(storeLink,"Abrir minha loja","loja") : ""}
    <h4>Páginas públicas</h4>
    ${link(site + "/","Vitrine de lojas","loja")}
    ${link(site + "/cadastro/","Cadastro (lojistas e motoboys)","clientes")}
    ${link(site + "/motoboys/","Motoboys","entrega")}
    ${link(site + "/delivery/","Delivery para clientes","retirada")}
    ${link(site + "/download/","Baixar os aplicativos","divulgacao")}
    ${link(site + "/lojista/","Lojista · Mercado Pago","pix")}
    ${link(site + "/rastreio/","Rastreio de entrega","entrega")}
    <h4>Suporte</h4>
    ${link(site + "/ajuda/","Central de Ajuda","config")}
    ${link("https://wa.me/5527997042327","Suporte por WhatsApp","clientes")}
    ${link(site + "/termos/","Termos de utilização","config")}
    ${link(site + "/privacidade/","Política de privacidade","config")}`;
  const search = $("#merchant-search");
  const nav = dialog.querySelector("nav");
  search.value = "";
  $("#merchant-empty").hidden = true;
  search.oninput = () => {
    const terms = norm(search.value.trim()).split(/\s+/);
    let found = 0;
    let sectionVisible = false, groupVisible = false;
    for (const row of [...nav.children].reverse()) {
      if (row.matches("h3")) {
        row.hidden = !sectionVisible;
        sectionVisible = groupVisible = false;
      } else if (row.matches("h4")) {
        row.hidden = !groupVisible;
        groupVisible = false;
      } else {
        const label = norm(row.textContent);
        row.hidden = !terms.every(term => label.includes(term));
        if (!row.hidden) {
          groupVisible = sectionVisible = true;
          found++;
        }
      }
    }
    $("#merchant-empty").hidden = found > 0;
  };
  dialog.showModal();
  dialog.scrollTop = 0;
}
$("#merchant-links").addEventListener("click", event => {
  if (event.target === event.currentTarget && event.clientX >= event.currentTarget.getBoundingClientRect().right)
    event.currentTarget.close();
});

function renderDashHeader() {
  const demo = isDemoDash();
  const blocked = ["loading", "denied", "error"].includes(dash.mode);
  const hideLinks = blocked;
  $(".merchant-menu-open").hidden = hideLinks;
  if (hideLinks) $("#merchant-links").close();
  $("#dash-eyebrow").textContent = demo
    ? "Demonstração · dados de exemplo"
    : dash.adminOnly ? "Administração Express" : "";
  $("#dash-eyebrow").hidden = !$("#dash-eyebrow").textContent;
  $("#dash-title").textContent = dash.adminOnly
    ? "Lojas da Express"
    : blocked ? "Painel da loja"
    : dash.store.name || "Sua loja";
  /* Cabeçalho do dashboard mostra a logo própria da loja; a marca da
   * plataforma (Parceiros) é só reserva para loja sem logo, conta
   * só-admin ou estado bloqueado. */
  const dashLogo = $(".dash-logo img");
  if (dashLogo) {
    const storeLogo = (!blocked && !dash.adminOnly
      && (Modo.isHttpsUrl(dash.store.logoUrl)
        || /^data:image\//.test(dash.store.logoUrl || "")))
      ? dash.store.logoUrl : "";
    const nextSrc = storeLogo || "../icons/parceiros-192.png";
    if (dashLogo.getAttribute("src") !== nextSrc) dashLogo.src = nextSrc;
    dashLogo.alt = storeLogo ? `Logo de ${dash.store.name || "sua loja"}` : "";
    dashLogo.onerror = () => {
      dashLogo.onerror = null;
      dashLogo.src = "../icons/parceiros-192.png";
    };
  }
  const status = (!blocked && !dash.adminOnly) ? storeStatusInfo() : null;
  const pill = $("#dash-store-status");
  if (pill) {
    pill.hidden = !status;
    pill.textContent = status ? (status.open ? "Aberta" : status.label) : "";
    pill.classList.toggle("closed", Boolean(status && !status.open));
  }
  const subtitle = $("#dash-subtitle");
  subtitle.textContent = demo
    ? ""
    : dash.adminOnly
      ? "Gerencie aprovações, bloqueios e pausas das lojas."
      : dash.mode === "loading"
        ? "Buscando os dados da sua conta no servidor…"
        : blocked
          ? "Entre com uma conta de lojista aprovado ou de administrador da Express."
          : "";
  subtitle.hidden = !subtitle.textContent;
}

function renderDashAuth() {
  const box = $("#dash-auth");
  if (dash.mode === "real") { box.innerHTML = ""; return; }
  if (dash.mode === "loading") {
    box.innerHTML = `<div class="auth-card"><div><strong>Carregando sua loja…</strong>
      <p>Buscando loja, pedidos e vendas no servidor.</p></div></div>`;
    return;
  }
  if (dash.mode === "denied" || dash.mode === "error") { box.innerHTML = ""; return; }
  if (!dash.authAvailable) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `<button class="btn-soft" type="button" data-action="open-login">Entrar na minha conta</button>`;
}

/* Botão discreto Entregas no topo: painel oficial, mesma conta, nova
 * aba. Só lojista/administrador logado — cliente e demonstração não veem.
 * dados das entregas, o botão vermelho Pedir motoboy, as cotações e o histórico — mesma conta deste dashboard. */
function renderDashExpressLink() {
  const box = $("#dash-express");
  if (!box) return;
  if (dash.mode !== "real") { box.innerHTML = ""; return; }
  box.innerHTML = `<a class="dash-head-btn" href="https://www.expressentregas.com.br/entregas/" target="_blank" rel="noopener"
    aria-label="Entregas Express — Pedir motoboy (nova aba)">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5.5" cy="17" r="3.2"/><circle cx="18.5" cy="17" r="3.2"/><path d="M5.5 17 9 10h4l2.5 7M13 10l2-3h2.5M9 10H6.5"/></svg>
    Entregas</a>`;
}

function renderDashAlert() {
  const box = $("#dash-alert");
  if (dash.mode === "denied") {
    box.innerHTML = `<div class="dash-notice error" role="alert">
      <p><strong>Esta conta não é de lojista aprovado na Express.</strong></p>
      <p>${esc(dash.alert || "O acesso ao painel da loja própria é só para lojistas aprovados. Se você já fez o cadastro, aguarde a aprovação ou fale com o suporte.")}</p>
      <p>Nenhum dado da sua conta é mostrado aqui, e os exemplos da demonstração não são da sua loja.</p>
      <div class="btn-row">
        <a class="btn-soft" href="https://wa.me/5527997042327" target="_blank" rel="noopener">Suporte no WhatsApp (27) 99704-2327</a>
        <button class="btn-ghost" type="button" data-action="sign-out">Sair desta conta</button>
      </div></div>`;
    return;
  }
  if (dash.mode === "error") {
    box.innerHTML = `<div class="dash-notice error" role="alert">
      <p><strong>Não foi possível carregar a sua loja agora.</strong></p>
      <p>${esc(dash.alert || "Confira a conexão e tente de novo. Nada foi alterado.")}</p>
      <div class="btn-row">
        <button class="btn-soft" type="button" data-action="retry-real">Tentar de novo</button>
        <button class="btn-ghost" type="button" data-action="sign-out">Sair</button>
      </div></div>`;
    return;
  }
  const notes = [];
  if (dash.mode === "real" && dash.adminOnly) {
    notes.push(`<div class="dash-notice warn"><p><strong>Você entrou como administrador.</strong>
      Esta conta não tem loja própria; use a aba Lojas e aprovações para gerenciar as lojas próprias.</p></div>`);
  } else if (dash.mode === "real" && !dash.hasStorefront) {
    const checklist = [
      { title: "Criar a loja (nome e endereço)", hint: "É o nome e o link que o cliente vai ver", section: "loja" },
      ...Modo.setupChecklist({
        productCount: dash.products.length,
        pixConfigured: dash.pix.configured, hours: dash.store.hours,
        paymentConfigured: Modo.enabledPaymentMethods(dash.store)
          .length > 0,
        pickupEnabled: Modo.normalizePickup(dash.store.pickup).enabled,
        areas: dash.store.areas,
      }),
    ];
    notes.push(`<div class="dash-notice warn"><p><strong>Sua loja ainda não foi montada.</strong>
      Complete o checklist abaixo; o link só recebe pedidos depois da aprovação da loja própria e da configuração completa. A visão do cliente mostra este estado vazio, sem exemplos.</p>
      <ul class="check-list">${checklist.map((item) => `
        <li><span class="check-mark" aria-hidden="true">!</span>
          <span class="grow"><strong>${esc(item.title)}</strong><small>${esc(item.hint)}</small></span>
          <button class="btn-ghost" type="button" data-action="section" data-section="${item.section}">Configurar</button></li>`).join("")}
      </ul></div>`);
  } else if (dash.mode === "real" && dash.store.approvalStatus === "blocked") {
    notes.push(`<div class="dash-notice error"><p><strong>Loja própria bloqueada.</strong>
      O link não recebe pedidos. Fale com a Express para entender e resolver.</p></div>`);
  } else if (dash.mode === "real" && dash.store.approvalStatus &&
      dash.store.approvalStatus !== "approved") {
    const missing = Modo.missingSetup({
      productCount: dash.products.length,
      pixConfigured: dash.pix.configured, hours: dash.store.hours,
      paymentConfigured: Modo.enabledPaymentMethods(dash.store)
        .length > 0,
    });
    notes.push(`<div class="dash-notice warn"><p><strong>Loja própria aguardando aprovação.</strong>
      ${missing.length
        ? `Enquanto a Express não aprova, deixe pronto: ${esc(missing.join(", "))}. O link passa a receber pedidos quando a loja for aprovada e tudo estiver configurado.`
        : "Catálogo, Pix e horários já estão configurados: falta só a aprovação da Express para o link receber pedidos."}</p></div>`);
  }
  else if (dash.mode === "real" && dash.hasStorefront &&
      dash.store.approvalStatus === "approved") {
    const missing = Modo.setupMissing({
      productCount: dash.products.length, hours: dash.store.hours, areas: dash.store.areas,
      pixConfigured: dash.pix.configured,
      paymentConfigured: Modo.enabledPaymentMethods(dash.store).length > 0,
      pickupEnabled: Modo.normalizePickup(dash.store.pickup).enabled,
    });
    if (missing.length) {
      notes.push(`<details class="setup-compact"><summary>Para receber pedidos, configure
        ${missing.map(item=>esc(item.title)).join(" · ")}</summary>
        <ul class="check-list">${missing.map(item=>`
          <li><span class="grow">${esc(item.hint)}</span>
          <button class="btn-ghost" type="button" data-action="section" data-section="${item.section}">Configurar ${esc(item.title)}</button></li>`).join("")}</ul></details>`);
    }
  }
  if (dash.mode === "real" && !dash.adminOnly && dash.section !== "estoque") {
    const low = dash.products.filter(p => p.stock?.enabled && p.stock.quantity <= p.stock.minimum);
    if (low.length) notes.push(`<div class="dash-notice warn"><p>Estoque baixo ou esgotado · ${itemCountLabel(low.length,"produto")}</p>
      <button type="button" class="btn-soft" data-action="section" data-section="estoque">Ver estoque</button></div>`);
  }
  const trial = dash.mode === "real" && !dash.adminOnly ? dash.trialNotice : null;
  if (trial?.warn && dash.section !== "assinaturas") {
    const when = new Date(trial.trialEnd).toLocaleDateString("pt-BR",
      {timeZone:"America/Sao_Paulo"});
    const text = trial.phase === "expired"
      ? "<strong>Seu teste gratuito terminou.</strong> Novos pedidos ficam pausados até escolher o plano; pedidos em andamento continuam acessíveis."
      : trial.phase === "lastDay"
        ? `<strong>Último dia do teste gratuito</strong> do plano ${esc(trial.planName)} (termina em ${when}).`
        : `<strong>Teste gratuito terminando:</strong> faltam ${trial.daysRemaining} dias do plano ${esc(trial.planName)} (termina em ${when}).`;
    notes.push(`<div class="dash-notice warn" data-trial-notice><p>${text}</p>
      <button type="button" class="btn-soft" data-action="section" data-section="assinaturas">${trial.phase === "expired" ? "Escolher meu plano" : "Ver meu plano"}</button></div>`);
  }
  if (dash.alert) notes.push(`<div class="dash-notice warn"><p>${esc(dash.alert)}</p></div>`);
  box.innerHTML = notes.join("");
}

function renderDashNav() {
  const nav = $("#dash-nav");
  const blocked = ["loading", "denied", "error"].includes(dash.mode);
  nav.hidden = blocked;
  document.querySelector(".dash-wrap").hidden = blocked;
  const visible = visibleDashSections().map(([id]) => id);
  const items = dash.adminOnly
    ? [["aprovacoes", "Lojas"], ["menu", "Menu"]]
    : DASH_BOTTOM.filter(([id]) => id === "menu" || visible.includes(id));
  const inMore = DASH_MORE.includes(dash.section);
  nav.innerHTML = items.map(([id, label]) => {
    const active = dash.section === id || (id === "menu" && inMore);
    const count = id === "pedidos" ? awaitingCount()
      : id === "aprovacoes" ? pendingApprovalsCount() : 0;
    const action = id === "menu"
      ? 'data-action="merchant-links" aria-haspopup="dialog" aria-controls="merchant-links"'
      : `data-action="section" data-section="${id}" aria-pressed="${active}"`;
    return `<button type="button" class="dash-tab ${active ? "active" : ""}" ${action}>
      ${dashIcon(id)}<span>${label}</span>${count ? `<span class="count">${count}</span>` : ""}
    </button>`;
  }).join("");
}

function topProductsHtml(topProducts) {
  if (!topProducts?.length) return `<p class="fine">Ainda sem vendas no período.</p>`;
  const max = Math.max(...topProducts.map((p) => p.qty || 0), 1);
  return `<ul class="top-list">${topProducts.map((p) => `
    <li><div class="top-row"><span><strong>${esc(p.name)}</strong>
      <small>${p.qty} vendido(s)</small></span><strong>${centsMoney(p.revenueCents)}</strong></div>
      <div class="bar" aria-hidden="true"><i style="width:${Math.round(((p.qty || 0) / max) * 100)}%"></i></div></li>`).join("")}</ul>`;
}

/* Relatório por forma de pagamento + retirada x entrega (dashboard
 * period/today do servidor). Taxa cobrada do cliente e custo da loja
 * em linhas separadas — nunca misturados com a tarifa do motoboy. */
function paymentReportHtml(bucket) {
  const rows = bucket?.paymentMethods || [];
  const pickup = bucket?.pickupOrders;
  const delivery = bucket?.deliveryOrders;
  if (!rows.length && pickup == null && delivery == null) {
    return `<p class="fine">Sem dados de pagamento/retirada neste período ainda.</p>`;
  }
  return `${pickup != null || delivery != null ? `<div class="dash-grid">
      <div class="stat-card"><span>Retirada no local</span><strong>${pickup || 0}</strong><small>pedido(s)</small></div>
      <div class="stat-card"><span>Entrega</span><strong>${delivery || 0}</strong><small>pedido(s)</small></div>
    </div>` : ""}
    ${rows.length ? `<ul class="top-list">${rows.map((r) => `
      <li><div class="top-row"><span><strong>${esc(r.label || Modo.paymentLabel(r.method))}</strong>
        <small>${r.orders || 0} pedido(s)${r.feesChargedCents ? ` · taxa cobrada do cliente ${centsMoney(r.feesChargedCents)}` : ""}${r.storeFeeCostCents ? ` · custo de taxa da loja ${centsMoney(r.storeFeeCostCents)}` : ""}</small>
        ${r.estimatedNetCents == null ? "" : `<details class="fine"><summary>Detalhes financeiros</summary>
        <p>Frete cobrado · ${centsMoney(r.customerDeliveryCents)}<br>
        Motoboy (valor cheio) · ${centsMoney(r.courierCents)}<br>
        Taxa real Mercado Pago · ${centsMoney(r.actualProcessingFeeCents || 0)}<br>
        Líquido recebido Mercado Pago · ${centsMoney(r.netReceivedCents || 0)}</p>
        <strong>Líquido estimado · ${centsMoney(r.estimatedNetCents)}</strong>
        <p>Vendas menos motoboy e taxa estimada paga pela loja.</p></details>`}</span>
        <strong>${centsMoney(r.revenueCents)}</strong></div></li>`).join("")}</ul>` : ""}`;
}

function renderVisao() {
  const stats = dash.stats;
  const status = storeStatusInfo();
  const awaiting = dash.orders.filter(needsAttentionOrder);
  const checklist = [
    { done: Boolean(dash.store.name && dash.store.slug), title: "Nome e endereço da loja",
      hint: dash.store.slug ? dashStoreLink().replace(/^https?:\/\//, "") : "Defina como o cliente encontra você", section: "loja" },
    { done: dash.products.length > 0, title: "Catálogo com produtos",
      hint: `${dash.products.length} produto(s) cadastrado(s)`, section: "catalogo" },
    { done: Modo.enabledPaymentMethods(dash.store).length > 0,
      title: "Formas de pagamento",
      hint: Modo.paymentSummaryText(dash.store) ||
        "Ative Dinheiro ou conecte o Mercado Pago",
      section: "pix" },
    { done: (dash.store.areasConfigured && dash.store.areas.length > 0) ||
        Modo.normalizePickup(dash.store.pickup).enabled,
      title: "Entrega ou retirada",
      hint: [dash.store.areas.length ? dash.store.areas.join(" · ") : "",
        Modo.normalizePickup(dash.store.pickup).enabled ? "Retirada no local" : ""]
        .filter(Boolean).join(" · ") || "Escolha regiões ou ative a retirada",
      section: "entrega" },
    { done: Boolean(dash.store.hours && Object.keys(dash.store.hours).length),
      title: "Horários de funcionamento",
      hint: Modo.hoursSummary(dash.store.hours) || "Defina quando a loja abre", section: "horarios" },
  ];
  dashPanel("visao").innerHTML = `
    <h2 class="sec-title">Visão geral</h2>
    <p class="sec-sub"><span class="order-status ${status.tone}">${esc(status.label)}</span>
      ${dash.store.prepMinutes ? ` · preparo estimado de ${dash.store.prepMinutes} min` : ""}</p>
    ${stats ? `<div class="dash-grid">
      <div class="stat-card highlight"><span>Faturamento hoje</span><strong>${centsMoney(stats.today.revenueCents)}</strong><small>direto para a loja</small></div>
      <div class="stat-card"><span>Pedidos hoje</span><strong>${stats.today.orders}</strong></div>
      <div class="stat-card"><span>Aguardando Pix</span><strong>${stats.today.awaitingPix}</strong><small>precisam da sua conferência</small></div>
      <div class="stat-card"><span>Em preparo</span><strong>${stats.today.preparing}</strong></div>
      <div class="stat-card"><span>Entregues hoje</span><strong>${stats.today.delivered}</strong></div>
    </div>` : `<div class="dash-notice warn"><p>Os números de hoje estão indisponíveis agora. Pedidos e configurações continuam nas outras abas.</p></div>`}
    <div class="dash-cols">
      <div class="panel"><div class="panel-head"><h2>Precisam de você</h2>
        <button class="btn-ghost" type="button" data-action="section" data-section="pedidos">Ver pedidos</button></div>
        ${awaiting.length ? awaiting.map((o) => `
          <div class="merchant-item"><span class="grow"><strong>${esc(o.code)}</strong>
            <small>${esc(o.customer?.name || "Cliente")} · ${centsMoney(o.totalCents)} · ${fmtDateTime(o.createdAt)}</small></span>
            <span class="order-status warn">${esc(Modo.orderStatusMeta(o).label)}</span></div>`).join("")
          : `<p class="fine">Nenhuma pendência agora.</p>`}
      </div>
      <div class="panel"><div class="panel-head"><h2>Configuração da loja</h2></div>
        <ul class="check-list">${checklist.map((item) => `
          <li class="${item.done ? "done" : ""}"><span class="check-mark" aria-hidden="true">${item.done ? "✓" : "!"}</span>
            <span class="grow"><strong>${item.title}</strong><small>${esc(item.hint)}</small></span>
            <button class="btn-ghost" type="button" data-action="section" data-section="${item.section}">${item.done ? "Editar" : "Configurar"}</button></li>`).join("")}
        </ul></div>
      ${stats?.today?.paymentMethods?.length ? `<div class="panel"><div class="panel-head"><h2>Hoje por pagamento e recebimento</h2></div>
        ${paymentReportHtml(stats.today)}</div>` : ""}
      ${stats ? `<div class="panel"><div class="panel-head"><h2>Últimos ${stats.period.days} dias</h2>
        <button class="btn-ghost" type="button" data-action="section" data-section="relatorios">Relatórios</button></div>
        <div class="dash-grid">
          <div class="stat-card"><span>Pedidos aceitos</span><strong>${stats.period.paidOrders ?? stats.period.orders}</strong><small>${stats.period.orders} no total</small></div>
          <div class="stat-card"><span>Faturamento</span><strong>${centsMoney(stats.period.revenueCents)}</strong></div>
          <div class="stat-card"><span>Ticket médio</span><strong>${centsMoney(stats.period.avgTicketCents)}</strong></div>
        </div>
        <h3 class="sub">Mais pedidos</h3>${topProductsHtml(stats.period.topProducts)}</div>` : ""}
    </div>`;
}

function orderItemOptionsText(item) {
  return (item.options || []).map((o) => {
    if (typeof o === "string") return o;
    const price = o.priceCents ? ` (+${centsMoney(o.priceCents)})` : "";
    return `${o.groupName ? `${o.groupName}: ` : ""}${o.name}${price}`;
  }).join(" · ");
}

/* Painel do rastreio no cartão do pedido: link, copiar e WhatsApp com
 * a mensagem pronta do servidor. Nada é enviado automaticamente — o
 * lojista abre o WhatsApp e confirma o envio lá. Na demonstração o
 * painel é identificado como exemplo, sem link nem WhatsApp falsos. */
function trackingPanelHtml(order) {
  if (!Modo.canSendTracking(order) || !dash.openTracking?.has(String(order.id))) return "";
  if (isDemoDash()) {
    return `<div class="order-tracking"><p><strong>Rastreio (exemplo)</strong></p>
      <p class="fine">Na loja real, aqui aparecem o link de rastreio da corrida
      ${esc(order.delivery.orderCode || "")} para copiar e o botão de WhatsApp com a
      mensagem pronta para o cliente. Nada é enviado automaticamente.</p></div>`;
  }
  const info = dash.trackingByOrder?.[String(order.id)];
  if (!info) return `<div class="order-tracking"><p class="fine">Gerando o link de rastreio…</p></div>`;
  const url = Modo.trackingUrlOf({ trackingUrl: info.trackingUrl });
  if (!url) return `<div class="order-tracking"><p class="fine">Não foi possível gerar o link agora. Toque em Enviar rastreio ao cliente para tentar de novo.</p></div>`;
  return `<div class="order-tracking">
    <p><strong>Rastreio da corrida ${esc(info.deliveryOrderCode || order.delivery.orderCode || "")}</strong>
      ${info.trackingExpiresAt ? `<span class="fine">válido até ${fmtDateTime(info.trackingExpiresAt)}</span>` : ""}</p>
    <p class="promo-link">${esc(url)}</p>
    <div class="btn-row">
      <button type="button" class="btn-soft" data-action="order-tracking-copy" data-id="${esc(order.id)}">Copiar link</button>
      ${info.whatsappUrl ? `<a class="btn-soft" href="${esc(info.whatsappUrl)}" target="_blank" rel="noopener">Abrir WhatsApp com mensagem pronta</a>` : ""}
      <a class="btn-ghost" href="${esc(url)}" target="_blank" rel="noopener">Abrir rastreio</a>
    </div>
    <p class="fine">Nada é enviado automaticamente: confira a mensagem no WhatsApp e toque em enviar. O cliente também vê este link no acompanhamento do pedido.</p>
  </div>`;
}

const customerInitials = (name) => String(name || "Cliente").trim().split(/\s+/)
  .filter((w) => /[A-Za-zÀ-ÿ]/.test(w[0] || "")).slice(0, 2)
  .map((w) => w[0].toUpperCase()).join("") || "C";
/* Ação principal por estado (botão vermelho grande da imagem aprovada);
 * as demais ações seguem secundárias, nada some. */
const ORDER_PRIMARY_ACTION = {
  awaiting_payment: "confirmPix", awaiting_confirmation: "confirmPix",
  confirmed: "markPreparing", preparing: "markReady", ready: "callCourier",
};
function primaryActionFor(order, meta) {
  if (order.status === "ready" && Modo.isPickupOrder(order)) return "markPickedUp";
  if (["completed", "delivered"].includes(order.status) || order.delivery?.done) {
    return meta.actions.includes("confirmOnDeliveryPayment")
      ? "confirmOnDeliveryPayment" : null;
  }
  const wanted = ORDER_PRIMARY_ACTION[order.status];
  return meta.actions.includes(wanted) ? wanted : null;
}
function orderPaymentLine(order) {
  const pay = Modo.orderPayment(order);
  const pickup = Modo.isPickupOrder(order);
  const parts = [pickup ? "Retirada no local" : "Entrega",
    pay.automatic
      ? `${pay.label}${pay.method === "credit" ? ` em ${pay.installments}x` : ""}`
      : pay.method === "pix" ? "Pix direto à loja"
      : `${pay.label} · pagar ${pickup ? "na retirada" : "na entrega"} (pedido antigo)`];
  if (pay.feeText) parts.push(pay.feeText);
  if (pay.feeCents) parts.push(`taxa de processamento ${centsMoney(pay.feeCents)}`);
  if (pay.storeFeeCostCents) {
    parts.push(`custo estimado da loja ${centsMoney(pay.storeFeeCostCents)}`);
  }
  if (pay.actualFeeCents != null) {
    parts.push(`taxa real Mercado Pago ${centsMoney(pay.actualFeeCents)}`);
  }
  if (pay.netReceivedCents != null) {
    parts.push(`líquido recebido ${centsMoney(pay.netReceivedCents)}`);
  }
  if (pay.method === "cash" && pay.changeForCents) {
    parts.push(`troco para ${centsMoney(pay.changeForCents)}` +
      (pay.changeCents ? ` (troco ${centsMoney(pay.changeCents)})` : ""));
  }
  if (!pay.automatic && pay.method !== "pix") {
    parts.push(Modo.paymentIsPaid(order) ? "recebimento confirmado"
      : pay.collectBy === "courier"
        ? `motoboy coleta ${centsMoney(order.totalCents)} do cliente e repassa à loja`
        : `receber ${centsMoney(order.totalCents)} do cliente na retirada`);
  }
  return parts.join(" · ");
}
/* Tela de Pedidos aprovada por Fabio em 2026-12-28: grade de cards
 * compactos (3 colunas em tela larga, 2 em média, 1 no celular) ou
 * quadro agrupado por estado. Detalhes abrem em camada dentro do
 * próprio card, sem empurrar nem desalinhar os outros cards. Todas as
 * ações reais por estado continuam as mesmas do servidor. */
const ORDER_BOARD_COLUMNS = [
  ["pix", "Aguardando Pix"], ["confirmed", "Confirmados"],
  ["prep", "Em preparo"], ["ready", "Prontos"], ["trip", "Em entrega"],
  ["scheduled", "Agendados"], ["repasse", "Repasse pendente"],
  ["history", "Concluídos"],
];
const ORDER_FILTER_PILLS = [
  ["active", "Todos"], ["pix", "Aguardando Pix"],
  ["confirmed", "Confirmados"], ["prep", "Em preparo"],
  ["ready", "Prontos"], ["trip", "Em entrega"],
  ["scheduled", "Agendados"], ["history", "Concluídos"],
];
function orderAgeText(order) {
  if (!order.createdAt) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - order.createdAt) / 60000));
  const age = minutes < 1 ? "agora" : minutes < 60 ? `há ${minutes} min`
    : minutes < 1440 ? `há ${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}min` : ""}`
    : `há ${Math.floor(minutes / 1440)}d`;
  const time = new Date(order.createdAt).toLocaleTimeString("pt-BR",
    { hour: "2-digit", minute: "2-digit" });
  return `${age} · ${time}`;
}
const orderAvatarTone = (name) =>
  [...String(name || "Cliente")].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 6;
const printIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M7 8V3.5h10V8"/><rect x="4" y="8" width="16" height="8" rx="2"/><path d="M7 13h10v7.5H7z"/></svg>';
const eyeIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>';

function orderCardHtml(order) {
  const meta = Modo.orderStatusMeta(order);
  const expanded = dash.expandedOrders.has(order.id);
  const customer = order.customer || {};
  const itemsTotal = order.itemsTotalCents ??
    ((order.totalCents || 0) - (order.deliveryFeeCents || 0) + (order.discountCents || 0));
  const phoneDigits = String(customer.phone || "").replace(/\D/g, "");
  const primary = primaryActionFor(order, meta);
  const secondary = meta.actions.filter((a) => a !== primary);
  const place = Modo.isPickupOrder(order) ? "Retirada no local"
    : (order.neighborhood || order.zone || "");
  const detailPlace = Modo.isPickupOrder(order) ? place
    : [order.neighborhood, order.zone].filter(Boolean).join(" · ");
  const state = orderState(order);
  const status = state.group === "repasse" ? "Repasse pendente" :
    state.group === "trip" ? (order.delivery?.picked ? "Em entrega" : order.delivery?.acceptedAt || order.delivery?.status === "run" ? "Em coleta" : "Em oferta") :
    order.status === "awaiting_confirmation" ? "Pagamento em análise" :
    order.status === "confirmed" ? "Confirmado" : meta.label;
  const timeline = [["Pedido",order.createdAt],["Pagamento informado",order.pixReportedAt],["Confirmado",order.confirmedAt || order.pixConfirmedAt],["Preparo",order.preparingAt],
    ["Pronto",order.readyAt],["Despacho",order.dispatchedAt],["Aceite",order.delivery?.acceptedAt],
    ["Coleta",order.delivery?.pickedAt],["Conclusão",order.delivery?.completedAt || order.completedAt]];
  const items = order.items || [];
  const itemCount = items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  const primaryHtml = primary
    ? `<button type="button" class="btn-primary order-primary" data-action="order-action"
        data-order-action="${primary}" data-id="${esc(order.id)}">${esc(Modo.orderActionLabel(primary, order))}</button>`
    : `<button type="button" class="order-primary order-primary-state" disabled>${esc(status)}</button>`;
  return `<article class="order-card desk-ticket level-${state.priority}${expanded ? " is-expanded" : ""}" data-ticket="${esc(order.id)}">
    <div class="desk-main"${expanded ? " inert" : ""}>
      <div class="desk-card-head">
        <span class="desk-code"><strong>#${esc(order.code || order.id)}</strong>
          <button type="button" class="desk-copy" data-action="order-copy-code"
            data-code="${esc(order.code || order.id)}" aria-label="Copiar código do pedido ${esc(order.code || order.id)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>
          </button></span>
        <span class="desk-status-wrap"><span class="order-status ${meta.tone}">${esc(status)}</span>
          <small>${esc(orderAgeText(order))}</small></span>
      </div>
      <div class="order-customer">
        <span class="order-avatar av-${orderAvatarTone(customer.name)}" aria-hidden="true">${esc(customerInitials(customer.name))}</span>
        <span class="order-customer-text"><strong>${esc(customer.name || "Cliente")}</strong>
          ${place ? `<small><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg>${esc(place)}</small>` : ""}</span>
        ${phoneDigits ? `<a class="desk-phone" href="https://wa.me/55${esc(phoneDigits)}" target="_blank" rel="noopener"
          aria-label="WhatsApp de ${esc(customer.name || "cliente")}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/></svg></a>` : ""}
      </div>
      <div class="desk-items">
        <small>${itemCount} ${itemCount === 1 ? "item" : "itens"} · ${esc(Modo.fulfillmentLabel(order))} · ${esc(Modo.orderPayment(order).label || "Outro")}</small>
        ${items.slice(0, 2).map((item) => `<span>${item.qty}× ${esc(item.name)}</span>`).join("")}
        ${items.length > 2 ? `<span class="desk-items-more">+ ${items.length - 2} ${items.length - 2 === 1 ? "outro item" : "outros itens"}</span>` : ""}
        ${items.length ? "" : `<span>Sem itens registrados</span>`}
      </div>
      ${order.scheduledFor ? `<p class="desk-time">Agendado · ${fmtDateTime(order.scheduledFor)}</p>` : ""}
      ${state.message && (state.priority >= 2 || state.group === "trip") ? `<p class="desk-time">${state.priority === 3 ? "Atenção · " : ""}${esc(state.message)}</p>` : ""}
      <div class="desk-total"><span>Total</span><strong>${centsMoney(order.totalCents)}</strong></div>
      ${primaryHtml}
      <div class="desk-card-foot">
        <button type="button" data-action="order-print" data-id="${esc(order.id)}">${printIcon}Imprimir</button>
        <button type="button" data-action="order-toggle" data-id="${esc(order.id)}"
          aria-expanded="${expanded}">${eyeIcon}Detalhes</button>
      </div>
    </div>
    ${expanded ? `<dialog class="desk-body" aria-label="Detalhes do pedido ${esc(order.code || order.id)}">
    <div class="desk-body-head"><strong>Pedido #${esc(order.code || order.id)} · ${esc(status)}</strong>
      <button type="button" class="desk-close" data-action="order-toggle" data-id="${esc(order.id)}"
        aria-expanded="true" aria-label="Fechar detalhes do pedido ${esc(order.code || order.id)}">×</button></div>
    <div class="order-customer">
      <span class="order-avatar av-${orderAvatarTone(customer.name)}" aria-hidden="true">${esc(customerInitials(customer.name))}</span>
      <span class="order-customer-text"><strong>${esc(customer.name || "Cliente")}</strong>
        ${detailPlace ? `<small>${esc(detailPlace)}</small>` : ""}
        <small>${fmtDateTime(order.createdAt)}${order.origin && order.origin !== "direto" ? ` · Veio de: ${esc(Modo.originLabel(order.origin))}` : ""}</small></span>
    </div>
    <p class="fine">${esc(orderPaymentLine(order))}</p>
    ${order.delivery && !Modo.isPickupOrder(order) ? `<p class="fine">Corrida Express: <strong>${esc(order.delivery.orderCode || "—")}</strong> · ${esc(Modo.deliveryStatusLabel(order.delivery))}</p>` : ""}
    ${order.customerNotice ? `<p class="fine">Avisos ao cliente: ${esc(Modo.customerNoticeLabel(order, fmtDateTime))}.</p>` : ""}
    ${trackingPanelHtml(order)}
    <div class="order-detail">
      <p class="fine">${timeline.filter(([,at]) => at).map(([label,at]) => label + " " + fmtDateTime(at)).join(" · ")}</p>
      <ul class="order-items">${items.map((item) => `
        <li><div class="top-row"><span><strong>${item.qty}× ${esc(item.name)}</strong></span>
          <strong>${centsMoney(item.lineTotalCents)}</strong></div>
          ${item.components?.length ? `<p class="choices">${esc(item.components.map((c) => `${c.qty}x ${c.name}`).join(", "))}</p>` : ""}
          ${item.promotionDiscountCents ? `<p class="choices">Promoção: − ${centsMoney(item.promotionDiscountCents)}</p>` : ""}
          ${orderItemOptionsText(item) ? `<p class="choices">${esc(orderItemOptionsText(item))}</p>` : ""}
          ${item.note ? `<p class="choices">Obs.: ${esc(item.note)}</p>` : ""}</li>`).join("")}</ul>
      <p><strong>Cliente:</strong> ${esc(customer.name || "—")}
        ${phoneDigits ? ` · <a href="https://wa.me/55${esc(phoneDigits)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}</p>
      ${Modo.isPickupOrder(order)
        ? `<p><strong>Retirada no local</strong>${order.pickupInstructions ? ` · ${esc(order.pickupInstructions)}` : ""}</p>`
        : `<p><strong>Entrega:</strong> ${esc([customer.street, customer.number].filter(Boolean).join(", ") || "—")}
        ${customer.complement ? ` · ${esc(customer.complement)}` : ""}
        ${order.neighborhood ? ` · ${esc(order.neighborhood)}` : ""}
        ${customer.reference ? `<br><span class="fine">Referência: ${esc(customer.reference)}</span>` : ""}</p>`}
      <p><strong>Pagamento:</strong> ${esc(orderPaymentLine(order))}</p>
      ${order.notes ? `<p><strong>Observação:</strong> ${esc(order.notes)}</p>` : ""}
      ${order.rejectReason ? `<p><strong>Motivo da recusa:</strong> ${esc(order.rejectReason)}</p>` : ""}
      <dl class="totals">
        <div><dt>Produtos</dt><dd>${centsMoney(itemsTotal)}</dd></div>
        ${order.promotionDiscountCents ? `<div><dt>Promoções${order.promotionsApplied?.length ? ` (${esc(order.promotionsApplied.map((p) => p.name).join(", "))})` : ""}</dt><dd>− ${centsMoney(order.promotionDiscountCents)}</dd></div>` : ""}
        ${(order.couponProductDiscountCents ?? order.discountCents) ? `<div><dt>Desconto (cupom nos produtos)</dt><dd>− ${centsMoney(order.couponProductDiscountCents ?? order.discountCents)}</dd></div>` : ""}
        ${order.loyalty ? `<div><dt>${esc(loyaltyOrderLine(order))}</dt><dd>${order.loyalty.type === "gift" ? "grátis" : `− ${centsMoney(order.loyaltyDiscountCents || 0)}`}</dd></div>` : ""}
        ${Modo.isPickupOrder(order)
          ? `<div><dt>Retirada no local</dt><dd>Grátis</dd></div>`
          : `<div><dt>Entrega cobrada do cliente</dt><dd>${order.deliveryFeeCents === 0 ? "Grátis" : centsMoney(order.deliveryFeeCents)}</dd></div>
        ${order.couponDeliveryDiscountCents ? `<div><dt>Cupom na entrega (custo da loja)</dt><dd>− ${centsMoney(order.couponDeliveryDiscountCents)}</dd></div>` : ""}
        <div><dt>Motoboy: tabela (base)</dt><dd>${centsMoney(order.courierBaseFeeCents ?? order.courierFeeCents ?? order.deliveryFeeCents)}</dd></div>
        ${order.courierExtraCents ? `<div><dt>Extra repassado ao motoboy</dt><dd>+ ${centsMoney(order.courierExtraCents)}</dd></div>` : ""}
        <div><dt>Motoboy recebe (total)</dt><dd>${centsMoney(order.courierFeeCents ?? order.deliveryFeeCents)}</dd></div>
        ${(order.deliveryAdjustmentCents ?? order.deliveryDiscountCents) ? `<div><dt>${(order.deliveryAdjustmentCents ?? 0) < 0 ? "Diferença da entrega que fica com a loja" : "Desconto de entrega da loja"}</dt><dd>${centsMoney(Math.abs(order.deliveryAdjustmentCents ?? order.deliveryDiscountCents))}</dd></div>` : ""}`}
        ${(order.paymentFeeCents ?? Modo.orderPayment(order).feeCents) ? `<div><dt>Taxa de processamento (cliente)</dt><dd>${centsMoney(order.paymentFeeCents ?? Modo.orderPayment(order).feeCents)}</dd></div>` : ""}
        ${Modo.orderPayment(order).storeFeeCostCents ? `<div><dt>Custo estimado de processamento (loja)</dt><dd>${centsMoney(Modo.orderPayment(order).storeFeeCostCents)}</dd></div>` : ""}
        ${Modo.orderPayment(order).method === "cash" && Modo.orderPayment(order).changeForCents ? `<div><dt>Troco para / troco</dt><dd>${centsMoney(Modo.orderPayment(order).changeForCents)} / ${centsMoney(Modo.orderPayment(order).changeCents)}</dd></div>` : ""}
        <div class="grand"><dt>${Modo.orderPayment(order).method === "pix" ? "Total no Pix" : `Total · ${esc(Modo.orderPayment(order).label)}`}</dt><dd>${centsMoney(order.totalCents)}</dd></div>
      </dl></div>
    <div class="order-actions">
      ${primary ? `<button type="button" class="btn-primary order-primary" data-action="order-action"
        data-order-action="${primary}" data-id="${esc(order.id)}">${esc(Modo.orderActionLabel(primary, order))}</button>` : ""}
      <button type="button" class="btn-ghost" data-action="order-print" data-id="${esc(order.id)}">
        ${printIcon}Imprimir comanda</button>
      <button type="button" class="btn-ghost" data-action="order-copy-code" data-code="${esc(order.code || order.id)}">Copiar código</button>
      ${secondary.map((action) => `
        <button type="button" class="${action === "rejectOrder" ? "btn-danger" : "btn-soft"}"
          data-action="order-action" data-order-action="${action}" data-id="${esc(order.id)}">
          ${esc(Modo.orderActionLabel(action, order))}</button>`).join("")}
      ${Modo.canSendTracking(order) ? `<button type="button" class="btn-soft"
          data-action="order-tracking" data-id="${esc(order.id)}"
          aria-expanded="${Boolean(dash.openTracking?.has(String(order.id)))}">Enviar rastreio ao cliente</button>` : ""}
      ${state.priority
        ? `<button type="button" class="btn-ghost" data-action="order-silence" data-id="${esc(order.id)}">Silenciar alerta</button>` : ""}
    </div></dialog>` : ""}
  </article>`;
}

function renderPedidos() {
  const term = norm((dash.orderSearch || "").trim());
  renderInbox();
  const rows = dash.orders.map(o => ({ o, state: orderState(o) }));
  const visibleRows = rows.filter(({o,state}) => OrderDesk.matches(o,state,dash.orderFilter) &&
    (!term || norm([o.code, o.customer?.name, o.customer?.phone, o.neighborhood,
      Modo.fulfillmentLabel(o), Modo.orderPayment(o).label].filter(Boolean).join(" ")).includes(term)))
    .sort((a,b) => dash.orderFilter === "scheduled" ? a.o.scheduledFor - b.o.scheduledFor :
      b.state.priority - a.state.priority || (a.state.priority ? b.state.minutes - a.state.minutes : 0) ||
      (b.o.createdAt || 0) - (a.o.createdAt || 0));
  const view = dash.orderView === "quadro" ? "quadro" : "grade";
  const countFor = (filter) => rows.filter(({o,state}) => OrderDesk.matches(o,state,filter)).length;
  const status = storeStatusInfo();
  const panel = dashPanel("pedidos");
  const oldDrawer = panel.querySelector("dialog.desk-body[open]");
  const drawerScroll = oldDrawer?.scrollTop || 0;
  const focused = panel.contains(document.activeElement) ? document.activeElement : null;
  const anchor = Array.from(panel.querySelectorAll("[data-ticket]")).find(el => el.getBoundingClientRect().bottom > 0);
  const offset = anchor?.getBoundingClientRect().top;
  const boardHtml = () => {
    const grouped = ["active","urgent","dispatch","alerts"].includes(dash.orderFilter);
    const columns = grouped ? [
      ["confirmed","Novos",["pix","confirmed","scheduled"]],
      ["prep","Em preparo",["prep"]],
      ["ready","Prontos",["ready"]],
      ["trip","Em entrega",["trip","repasse"]]
    ] : ORDER_BOARD_COLUMNS.filter(([id]) => id === dash.orderFilter);
    return `<div class="desk-board${grouped ? "" : " single-column"}" role="group" aria-label="Pedidos agrupados por estado">${columns.map(([id,label,groups]) => {
      const cards = grouped ? visibleRows.filter(({o,state}) => groups.includes(OrderDesk.boardGroup(o,state))) : visibleRows;
      return `<section class="desk-column" aria-label="${esc(label)}">
        <header><span class="desk-dot dot-${id}" aria-hidden="true"></span><h3>${esc(label)}</h3>
          <span class="desk-column-count">${cards.length}</span></header>
        <div class="desk-column-cards">${cards.length ? cards.map(({o}) => orderCardHtml(o)).join("")
          : `<p class="desk-column-empty">Nenhum pedido aqui.</p>`}</div></section>`;
    }).join("")}</div>`;
  };
  panel.innerHTML = `
    <div data-account-slot>${courierAccountHtml()}</div>
    <div class="orders-top">
      <div class="orders-heading"><h2 class="sec-title">Pedidos</h2>
        <p>Acompanhe e gerencie os pedidos da sua loja em tempo real.</p></div>
      <div class="orders-store-chip">
        ${Modo.isHttpsUrl(dash.store.logoUrl)
          ? `<img src="${esc(dash.store.logoUrl)}" alt="">`
          : `<span class="order-avatar av-${orderAvatarTone(dash.store.name)}" aria-hidden="true">${esc(customerInitials(dash.store.name || "Loja"))}</span>`}
        <strong>${esc(dash.store.name || "Sua loja")}</strong>
        <span class="order-status ${status.open ? "ok" : "warn"}">${esc(status.open ? "Aberta" : status.label)}</span>
      </div>
      <label class="search-box orders-search"><span class="sr-only">Buscar por pedido, cliente ou telefone</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input type="search" data-input="order-search" value="${esc(dash.orderSearch || "")}"
          placeholder="Buscar pedido, cliente ou telefone…" autocomplete="off"></label>
      <div class="orders-head-actions">
        ${dash.operation && document.fullscreenEnabled ? '<button class="orders-refresh" data-action="desk-fullscreen" type="button">Tela cheia</button>' : ""}
        <button type="button" class="orders-refresh" data-action="desk-mode" aria-pressed="${!!dash.operation}">${dash.operation ? "Sair da operação" : "Modo operação"}</button>
        <button type="button" class="orders-refresh" data-action="refresh-orders" aria-label="Atualizar pedidos">↻</button>
      </div>
    </div>
    ${dash.mode === "real" ? `<div id="order-sync" role="status">${orderSyncHtml()}</div>` : ""}
    <div class="compact-sound">${soundBannerHtml()}</div>
    <div class="orders-toolbar">
      <select aria-label="Filtrar pedidos por estado" id="orders-state">
        ${!ORDER_FILTER_PILLS.some(([id])=>id===dash.orderFilter) ? '<option selected disabled>Filtrar por estado</option>' : ""}
        ${ORDER_FILTER_PILLS.map(([id,label]) => `<option value="${id}" ${dash.orderFilter===id?"selected":""}>${label} (${countFor(id)})</option>`).join("")}
      </select>
    <div class="desk-tabs order-queues" role="group" aria-label="Pendências nos pedidos carregados">
      ${[["urgent","Urgentes"],["dispatch","Sem motoboy"],["repasse","Recebimentos"]].map(([id,label]) =>
        `<button type="button" data-action="order-filter" data-filter="${id}" aria-pressed="${dash.orderFilter === id}">
          <strong>${countFor(id)}</strong> ${label}</button>`).join("")}
    </div>
      <div class="orders-view-toggle" role="group" aria-label="Alternar visualização dos pedidos">
        <button type="button" data-action="order-view" data-view="grade" aria-pressed="${view === "grade"}">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>
          Grade</button>
        <button type="button" data-action="order-view" data-view="quadro" aria-pressed="${view === "quadro"}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="5" height="14" rx="1.5"/></svg>
          Quadro</button>
      </div>
    </div>
    ${dash.orderFilter === "repasse" ? '<p class="orders-live-note">Confira o pagamento e, quando aplicável, a devolução da maquininha.</p>' : ""}
    ${term || dash.orderFilter !== "active" ? `<div class="order-results">
      <span role="status">${visibleRows.length} de ${rows.length} carregados</span>
      <button type="button" data-action="reset-orders">Limpar filtros</button></div>` : ""}
    ${visibleRows.length
      ? view === "quadro" ? boardHtml()
        : `<div class="desk-grid">${visibleRows.map(({o}) => orderCardHtml(o)).join("")}</div>`
      : `<div class="empty-state"><strong>Nenhum pedido aqui</strong>
         ${term ? "Nenhum pedido bate com a busca neste filtro."
           : dash.offline ? "Atualize a conexão para conferir novos pedidos."
           : dash.orderFilter === "history" ? "Pedidos concluídos, recusados ou expirados aparecem aqui."
           : dash.orderFilter !== "active" ? "Nenhum pedido carregado corresponde a este filtro."
           : "Quando um cliente pedir pelo seu link, o pedido aparece nesta lista."}</div>`}
    ${dash.mode === "real" && dash.orders.length >= (dash.orderLimit || 50) && (dash.orderLimit || 50) < 100
      ? `<div class="btn-row"><button class="btn-ghost" type="button" data-action="orders-more">Carregar mais pedidos</button></div>` : ""}`;
  const drawer = panel.querySelector("dialog.desk-body");
  if (drawer && !panel.hidden && !$("#view-lojista").hidden) {
    drawer.showModal();
    drawer.scrollTop = drawerScroll;
    const close = () => drawer.querySelector(".desk-close").click();
    drawer.oncancel = e => { e.preventDefault(); close(); };
    drawer.onclick = e => { if (e.target === drawer && e.clientX < drawer.getBoundingClientRect().left) close(); };
  }
  if (anchor && !panel.hidden && offset < 100) {
    const next = panel.querySelector('[data-ticket="' + CSS.escape(anchor.dataset.ticket) + '"]');
    if (next) window.scrollBy(0, next.getBoundingClientRect().top - offset);
  }
  if (focused?.dataset.input === "order-search") {
    const input = panel.querySelector("[data-input=order-search]");
    input.focus({preventScroll:true});
    input.setSelectionRange(focused.selectionStart,focused.selectionEnd);
  } else if (focused?.dataset.action) {
    const next = [...panel.querySelectorAll("[data-action]")].find(el =>
      el.dataset.action === focused.dataset.action && el.dataset.id === focused.dataset.id &&
      el.dataset.filter === focused.dataset.filter && el.dataset.view === focused.dataset.view &&
      el.dataset.orderAction === focused.dataset.orderAction &&
      !el.closest("[inert]"));
    next?.focus({preventScroll:true});
  }
}

function imageFieldHtml({ name, label, value, cover, kind, productId }) {
  const valid = Modo.isHttpsUrl(value) || /^data:image\//.test(value || "");
  const shown = Modo.isHttpsUrl(value) ? value : "";
  return `<div class="img-field">${label}
    <span class="img-preview">
      ${valid ? `<img class="${cover ? "cover" : ""}" src="${esc(value)}" alt="Prévia de ${esc(label)}" data-preview-for="${name}">`
        : `<span class="placeholder" data-preview-for="${name}">sem imagem</span>`}
      <span class="img-actions">
        <label class="btn-soft img-upload">Enviar imagem
          <input type="file" accept="image/*" hidden data-image-upload="${kind}"
            ${productId ? `data-product-id="${esc(productId)}"` : ""} data-image-name="${name}">
        </label>
        ${valid ? `<button class="btn-ghost" type="button" data-action="image-remove"
          data-kind="${kind}" ${productId ? `data-id="${esc(productId)}"` : ""}
          data-image-name="${name}">Remover</button>` : ""}
        <span class="img-status" data-image-status="${name}" role="status"></span>
      </span>
    </span>
    <label class="img-url">ou cole o endereço https
      <input name="${name}" type="url" inputmode="url" placeholder="https://…"
        value="${esc(shown)}" data-image-input="${name}"></label>
    <small>${kind === "cover"
      ? "A capa é recortada no centro em formato panorâmico (1600×640), igual à prévia. Use uma foto horizontal."
      : kind === "logo"
        ? "A logo é recortada no centro em formato quadrado (800×800), igual à prévia. Prefira imagem quadrada com o desenho no centro."
        : "A foto é recortada no centro em formato quadrado (800×800), igual à prévia."}
      A imagem é comprimida antes de enviar e fica salva na loja.</small>
  </div>`;
}

/* Compressão no cliente: redimensiona mantendo proporção e gera JPEG
 * leve para o upload caber no limite do servidor (512 KB). */
/* Recorte central fiel ao quadro final: logo/produto quadrados,
 * capa panorâmica. Imagem vertical/horizontal nunca estica o cartão. */
async function compressImage(file, kind) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
    .catch(() => createImageBitmap(file));
  const target = kind === "cover" ? { w: 1600, h: 640 } : { w: 800, h: 800 };
  const ratio = target.w / target.h;
  let sw = bitmap.width, sh = bitmap.height;
  if (sw / sh > ratio) sw = Math.round(sh * ratio); else sh = Math.round(sw / ratio);
  const sx = Math.round((bitmap.width - sw) / 2);
  const sy = Math.round((bitmap.height - sh) / 2);
  const scale = Math.min(1, target.w / sw, target.h / sh);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  canvas.getContext("2d").drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.82, 0.7, 0.55]) {
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length <= 680000) return dataUrl;
  }
  throw new Error("imagem-grande");
}

/* Preserva edições ainda não salvas antes de re-renderizar por causa
 * de upload/remoção de imagem (produto e dados da loja). */
function syncDraftsBeforeImageRender(kind) {
  if (kind === "product") { syncProductDraftFromDom(); return; }
  const form = document.querySelector('[data-form="store"]');
  if (!form) return;
  const data = new FormData(form);
  dash.store.spotlight = data.has("spotlight");
  for (const field of ["accent","name", "slug", "category", "description",
      "pickupAddress", "whatsapp", "phone"]) {
    if (data.has(field)) dash.store[field] = String(data.get(field) || "");
  }
}

async function handleImageUpload(input) {
  const kind = input.dataset.imageUpload;
  const name = input.dataset.imageName;
  const productId = input.dataset.productId || null;
  const file = input.files?.[0];
  if (!file) return;
  const status = document.querySelector(`[data-image-status="${name}"]`);
  const setStatus = (text) => { if (status) status.textContent = text; };
  if (!/^image\//.test(file.type)) { toast("Escolha um arquivo de imagem."); return; }
  if (kind === "product" && !productId && !isDemoDash()) {
    toast("Salve o produto primeiro, depois envie a foto."); return;
  }
  syncDraftsBeforeImageRender(kind);
  setStatus("Comprimindo…");
  try {
    const dataUrl = await compressImage(file, kind);
    if (isDemoDash()) {
      if (kind === "product") {
        if (dash.productDraft) dash.productDraft.photoUrl = dataUrl;
        const product = dash.products.find((p) => String(p.id) === String(productId));
        if (product) product.photoUrl = dataUrl;
      } else {
        dash.store[kind === "logo" ? "logoUrl" : "coverUrl"] = dataUrl;
      }
      syncCustomerPreview();
      if (kind === "logo") renderDashHeader();
      renderSection(kind === "product" ? "catalogo" : "loja");
      demoToast("Imagem aplicada na demonstração. Na loja real ela fica salva no servidor.");
      return;
    }
    setStatus("Enviando…");
    const result = await callShop("uploadImage",
      { kind, ...(productId ? { productId } : {}), data: dataUrl });
    if (kind === "product") {
      const product = dash.products.find((p) => String(p.id) === String(productId));
      if (product) product.photoUrl = result.url;
      if (dash.productDraft && String(dash.productDraft.id) === String(productId)) {
        dash.productDraft.photoUrl = result.url;
      }
      renderSection("catalogo");
    } else {
      dash.store[kind === "logo" ? "logoUrl" : "coverUrl"] = result.url;
      renderSection("loja");
    }
    syncCustomerPreview();
    if (kind === "logo") renderDashHeader();
    toast("Imagem salva na loja.");
  } catch (error) {
    console.warn("Upload de imagem:", error?.code || error);
    setStatus("");
    toast(Modo.imageUploadErrorMessage(error));
  } finally {
    input.value = "";
  }
}

async function handleImageRemove(el) {
  const kind = el.dataset.kind;
  const productId = el.dataset.id || null;
  syncDraftsBeforeImageRender(kind);
  if (isDemoDash()) {
    if (kind === "product") {
      if (dash.productDraft) dash.productDraft.photoUrl = "";
      const product = dash.products.find((p) => String(p.id) === String(productId));
      if (product) product.photoUrl = "";
    } else dash.store[kind === "logo" ? "logoUrl" : "coverUrl"] = "";
    syncCustomerPreview();
    if (kind === "logo") renderDashHeader();
    renderSection(kind === "product" ? "catalogo" : "loja");
    demoToast("Imagem removida.");
    return;
  }
  await callShop("removeImage", { kind, ...(productId ? { productId } : {}) });
  if (kind === "product") {
    const product = dash.products.find((p) => String(p.id) === String(productId));
    if (product) product.photoUrl = "";
    if (dash.productDraft) dash.productDraft.photoUrl = "";
    renderSection("catalogo");
  } else {
    dash.store[kind === "logo" ? "logoUrl" : "coverUrl"] = "";
    renderSection("loja");
  }
  syncCustomerPreview();
  if (kind === "logo") renderDashHeader();
  toast("Imagem removida.");
}

function renderLoja() {
  const s = dash.store;
  const status = storeStatusInfo();
  const link = dashStoreLink();
  dashPanel("loja").innerHTML = `
    <h2 class="sec-title">Loja</h2>
    <p class="sec-sub">Como o cliente vê a sua loja e se ela está recebendo pedidos.</p>
    <div class="dash-cols">
      <div class="panel"><div class="panel-head"><h2>Recebimento de pedidos</h2>
        <span class="order-status ${status.tone}">${esc(status.label)}</span></div>
        <label class="toggle-row"><span><strong>Loja aberta</strong>
          <small>Desligue para pausar os pedidos na hora, fora do horário também.</small></span>
          <input type="checkbox" data-change="store-open" ${s.paused ? "" : "checked"}>
          <span class="toggle" aria-hidden="true"></span></label>
        <form class="dash-form" data-form="pause-temp">
          <label>Pausa temporária
            <span class="copy-row">
              <select name="minutes" aria-label="Duração da pausa">
                <option value="30">30 minutos</option>
                <option value="60" selected>1 hora</option>
                <option value="120">2 horas</option>
                <option value="240">4 horas</option>
              </select>
              <button class="btn-soft" type="submit">Pausar por esse tempo</button>
            </span>
            <small>A loja reabre sozinha quando o tempo acabar.</small></label>
        </form>
        ${(s.paused || (s.pauseUntil && s.pauseUntil > Date.now()))
          ? `<div class="btn-row"><button class="btn-primary" type="button" data-action="resume-store">Reabrir agora</button></div>` : ""}
        <h3 class="sub">Link da loja</h3>
        <p class="fine">Divulgue no Instagram, no WhatsApp e na embalagem. É por ele que o cliente pede e paga direto para você.</p>
        <div class="copy-row"><input readonly value="${esc(link || "Defina o endereço abaixo")}" aria-label="Link da loja">
          <button class="btn-ghost" type="button" data-action="copy-link">Copiar</button>
          <button class="btn-ghost" type="button" data-action="share-link">Compartilhar</button></div>
      </div>
      <div class="panel"><div class="panel-head"><h2>Dados da loja</h2></div>
        <form class="dash-form" data-form="store">
          <label>Nome da loja<input name="name" required maxlength="80" value="${esc(s.name)}" placeholder="Ex.: Sabor da Lú"></label>
          <label>Endereço da loja (link)
            <span class="slug-row"><span>…/loja/?loja=</span>
            <input name="slug" value="${esc(s.slug)}" placeholder="sabor-da-lu" autocomplete="off"></span>
            <small>Letras minúsculas, números e hífens. Trocar o endereço muda o link divulgado.</small></label>
          <label>Categoria
            <input name="category" list="store-categories" value="${esc(s.category)}" placeholder="Ex.: Marmitas">
            <datalist id="store-categories">${STORE_CATEGORIES.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
          <label>Descrição<textarea name="description" maxlength="300" placeholder="O que você vende, para quem, o diferencial…">${esc(s.description)}</textarea></label>
          ${imageFieldHtml({ name: "logoUrl", label: "Logo", value: s.logoUrl, kind: "logo" })}
          <label>Cor dos botões do cardápio<select name="accent"><option value="">Laranja Express</option>
            ${Object.entries(storeColors).map(([id,[name]])=>`<option value="${id}" ${s.accent===id?"selected":""}>${name}</option>`).join("")}</select></label>
          <label class="toggle-row"><span>Participar do destaque rotativo<small>${dash.highlights?.rotate === false ? "Disponível no Premium. A preferência fica guardada." : "Sua capa e suas ofertas aparecem em Destaques da cidade. Rodízio a cada 15 minutos entre lojas abertas com produtos e pedidos ativos."}</small></span>
            <input type="checkbox" name="spotlight" ${dash.highlights?.rotate === false ? "disabled" : ""} ${s.spotlight?"checked":""}><span class="toggle"></span></label>
          ${imageFieldHtml({ name: "coverUrl", label: "Foto de capa", value: s.coverUrl, cover: true, kind: "cover" })}
          <label>Endereço de coleta (onde o motoboy retira)
            <input name="pickupAddress" value="${esc(s.pickupAddress)}" placeholder="Rua, número — bairro, Aracruz"></label>
          <div class="form-grid">
            <label>WhatsApp da loja<input name="whatsapp" inputmode="tel" value="${esc(s.whatsapp)}" placeholder="(27) 99999-0000"></label>
            <label>Telefone<input name="phone" inputmode="tel" value="${esc(s.phone)}" placeholder="(27) 99999-0000"></label>
          </div>
          <div class="btn-row"><button class="btn-primary" type="submit">Salvar loja</button></div>
        </form></div>
    </div>`;
}

function renderHorarios() {
  const rows = Modo.hoursToRows(dash.store.hours);
  dashPanel("horarios").innerHTML = `
    <h2 class="sec-title">Horários</h2>
    ${dash.mode === "real" ? `<details class="hours-guide"><summary>Avisos de pagamento ao motoboy</summary>
      <p>O fechamento salvo abaixo define os lembretes de cada dia. Alterar esse horário também muda quando os clientes podem pedir.</p>
      <button type="button" class="btn-soft" data-action="account-jump">Conferir conta e avisos</button></details>` : ""}
    <p class="sec-sub">Fora do horário o cliente vê a loja fechada e não consegue pedir. Fecha menor que abre vira a madrugada (ex.: 18:00–02:00).</p>
    <div class="panel">
      <form class="dash-form" data-form="hours">
        ${rows.map((row) => `
        <div class="hours-row" data-day="${row.day}">
          <span class="day">${row.label}</span>
          <label>Abre<input type="time" name="open-${row.day}" value="${row.open}" ${row.closed ? "disabled" : ""}></label>
          <label>Fecha<input type="time" name="close-${row.day}" value="${row.close}" ${row.closed ? "disabled" : ""}></label>
          <label class="toggle-row closed-toggle"><span>Fechado</span>
            <input type="checkbox" data-change="hours-closed" data-day="${row.day}" ${row.closed ? "checked" : ""}>
            <span class="toggle" aria-hidden="true"></span></label>
        </div>`).join("")}
        <label>Preparo estimado (minutos)
          <input name="prepMinutes" type="number" min="0" max="240" value="${dash.store.prepMinutes ?? 30}">
          <small>Tempo médio entre confirmar o Pix e o pedido ficar pronto. Aparece para o cliente.</small></label>
        <div class="btn-row"><button class="btn-primary" type="submit">Salvar horários</button></div>
      </form>
    </div>`;
}

function categoryName(id) {
  return dash.categories.find((c) => String(c.id) === String(id))?.name || "Sem categoria";
}
function productThumbHtml(p) {
  if (Modo.isHttpsUrl(p.photoUrl)) {
    return `<img class="thumb-img" src="${esc(p.photoUrl)}" alt="" loading="lazy">`;
  }
  const hue = [...String(p.name || "")].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360;
  return `<div class="product-thumb" style="background:linear-gradient(140deg,hsl(${hue} 72% 46%),hsl(${hue + 28} 78% 58%))" aria-hidden="true">${esc(String(p.name || "LO").slice(0, 2).toUpperCase())}</div>`;
}

function itemCountLabel(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function catalogListHtml() {
  const term = norm(dash.productSearch.trim());
  const visible = dash.products.filter((p) =>
    !term || norm(`${p.name} ${p.description || ""} ${categoryName(p.categoryId)}`).includes(term));
  if (!dash.products.length) {
    return `<div class="empty-state"><strong>Nenhum produto ainda</strong>
      Cadastre o primeiro produto ou importe o cardápio de outra plataforma.</div>`;
  }
  if (!visible.length) return `<p class="fine">Nenhum produto encontrado para “${esc(dash.productSearch)}”.</p>`;
  const groups = dash.categories
    .map((cat) => ({ cat, items: visible.filter((p) => String(p.categoryId) === String(cat.id)) }))
    .filter((g) => g.items.length);
  const orphans = visible.filter((p) => !dash.categories.some((c) => String(c.id) === String(p.categoryId)));
  if (orphans.length) groups.push({ cat: { id: "", name: "Sem categoria" }, items: orphans });
  return groups.map(({ cat, items }) => `
    <div class="cat-block"><div class="cat-head"><h3>${esc(cat.name)}</h3>
      <span class="pill">${itemCountLabel(items.length, "produto")}</span></div>
    ${items.map((p) => `
      <div class="merchant-item">
        ${productThumbHtml(p)}
        <span class="grow"><strong>${esc(p.name)}</strong>
          ${p.featured ? `<span class="badge-featured">destaque</span>` : ""}
          <small>${(p.optionGroups?.length) ? `a partir de ${centsMoney(p.priceCents)} · ${p.optionGroups.length} grupo(s) de opções` : centsMoney(p.priceCents)}${p.available === false ? (p.archivedByPlanAt ? " · arquivado pelo plano" : " · pausado") : ""}</small></span>
        <div class="product-controls"><button class="star-btn ${p.featured ? "on" : ""}" type="button" data-action="product-star"
          data-id="${esc(p.id)}" aria-label="${p.featured ? "Tirar destaque de" : "Destacar"} ${esc(p.name)}"
          aria-pressed="${Boolean(p.featured)}">★</button>
        <button class="btn-ghost" type="button" data-action="product-edit" data-id="${esc(p.id)}">Editar</button>
        <label class="toggle-row"><input type="checkbox" data-change="product-available" data-id="${esc(p.id)}"
          aria-label="Disponibilidade de ${esc(p.name)}" ${p.available === false ? "" : "checked"}>
          <span class="toggle" aria-hidden="true"></span></label></div>
      </div>`).join("")}
    </div>`).join("");
}

/* Editor de grupos de opções (montagem tipo açaí), dentro do formulário
 * do produto: tamanho/cobertura/frutas/complementos, mínimo/máximo e
 * adicional por opção. Salva junto com o produto (optionGroups). */
function optionsEditorHtml(groups) {
  return `<div class="options-editor" id="options-editor">
    <h3>Opções de montagem</h3>
    <p class="fine">Grupos que o cliente escolhe ao tocar no produto. Ex.: Tamanho (escolha 1, obrigatório), Cobertura (até 2), Frutas (até 3). Adicional pode ser R$ 0,00 (grátis). Sem grupos, o produto é vendido direto.</p>
    ${groups.map((g, gi) => `
    <div class="editor-group">
      <div class="editor-row">
        <input class="grow" data-g-name="${gi}" value="${esc(g.name)}" aria-label="Nome do grupo" placeholder="Nome do grupo">
        <label>Mín. <input class="small" type="number" min="0" max="20" data-g-min="${gi}" value="${g.min || 0}"></label>
        <label>Máx. <input class="small" type="number" min="1" max="20" data-g-max="${gi}" value="${g.max || 1}"></label>
        <button type="button" class="link-btn" data-action="group-remove" data-gi="${gi}">Remover grupo</button>
      </div>
      ${g.options.map((o, oi) => `
      <div class="editor-row">
        <input class="grow" data-o-name="${gi}:${oi}" value="${esc(o.name)}" aria-label="Nome da opção" placeholder="Opção">
        <label>+ R$ <input class="small" inputmode="decimal" data-o-price="${gi}:${oi}" value="${Modo.centsToInput(o.priceCents) || "0,00"}"></label>
        <label><input type="checkbox" data-o-avail="${gi}:${oi}" ${o.available === false ? "" : "checked"}> disponível</label>
        <button type="button" class="link-btn" data-action="option-remove" data-gi="${gi}" data-oi="${oi}">Remover</button>
      </div>`).join("")}
      <button type="button" class="btn-ghost" data-action="option-add" data-gi="${gi}">+ Opção</button>
    </div>`).join("")}
    <button type="button" class="btn-soft" data-action="group-add">+ Grupo de opções</button>
  </div>`;
}

function syncOptionsDraftFromDom() {
  const draft = dash.productDraft;
  const box = $("#options-editor");
  if (!draft || !box) return;
  draft.optionGroups.forEach((g, gi) => {
    g.name = box.querySelector(`[data-g-name="${gi}"]`)?.value.trim() || g.name;
    g.min = Math.max(0, Math.min(20, parseInt(box.querySelector(`[data-g-min="${gi}"]`)?.value, 10) || 0));
    g.max = Math.max(1, Math.min(20, parseInt(box.querySelector(`[data-g-max="${gi}"]`)?.value, 10) || 1));
    g.options.forEach((o, oi) => {
      o.name = box.querySelector(`[data-o-name="${gi}:${oi}"]`)?.value.trim() || o.name;
      o.priceCents = Modo.parseMoneyToCents(box.querySelector(`[data-o-price="${gi}:${oi}"]`)?.value) || 0;
      o.available = box.querySelector(`[data-o-avail="${gi}:${oi}"]`)?.checked !== false;
    });
  });
}

function syncProductDraftFromDom() {
  const draft = dash.productDraft;
  const form = document.querySelector('[data-form="product"]');
  if (!draft || !form) return;
  const data = new FormData(form);
  draft.name = String(data.get("name") || "");
  draft.categoryId = String(data.get("categoryId") || draft.categoryId);
  draft.priceInput = String(data.get("price") || "");
  draft.description = String(data.get("description") || "");
  draft.gallery = data.getAll("gallery");
  draft.primaryPhoto = String(data.get("primaryPhoto") || "");
  draft.photoUrl = String(data.get("photoUrl") || "");
  draft.available = data.get("available") === "on";
  draft.featured = data.get("featured") === "on";
  draft.order = Math.max(0, parseInt(data.get("order"), 10) || 0);
  syncOptionsDraftFromDom();
}

function validateOptionGroups(groups) {
  const groupIds = new Set();
  for (const g of groups) {
    if (!g.name) return "Há um grupo de opções sem nome.";
    if (g.max < g.min) return `“${g.name}”: o máximo é menor que o mínimo.`;
    if (!g.options.length) return `“${g.name}” está sem opções.`;
    if (g.options.some((o) => !o.name)) return `“${g.name}” tem opção sem nome.`;
    g.id = slugId(g.name, g.id || "grupo");
    if (groupIds.has(g.id)) g.id = `${g.id}-${Math.random().toString(36).slice(2, 6)}`;
    groupIds.add(g.id);
    const optionIds = new Set();
    for (const o of g.options) {
      o.id = slugId(o.name, o.id || "opcao");
      if (optionIds.has(o.id)) o.id = `${o.id}-${Math.random().toString(36).slice(2, 6)}`;
      optionIds.add(o.id);
    }
  }
  return null;
}

function productFormHtml() {
  const d = dash.productDraft;
  if (!d) return "";
  return `<div class="panel" id="product-editor">
    <div class="panel-head"><h2>${d.id ? "Editar produto" : "Novo produto"}</h2></div>
    <form class="dash-form" data-form="product">
      <label>Nome<input name="name" required maxlength="120" value="${esc(d.name)}" placeholder="Ex.: Açaí montável"></label>
      <div class="form-grid">
        <label>Categoria<select name="categoryId" required>
          ${dash.categories.map((c) => `<option value="${esc(c.id)}" ${String(c.id) === String(d.categoryId) ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
        </select></label>
        <label>Preço (R$)<input name="price" required inputmode="decimal" value="${esc(d.priceInput)}" placeholder="22,90">
          <small>${d.optionGroups.length ? "Preço base; adicionais das opções somam na montagem." : "Preço que o cliente paga pelo item."}</small></label>
        <label>Ordem no cardápio<input name="order" type="number" min="0" max="9999" value="${d.order || 0}">
          <small>Menor aparece primeiro.</small></label>
      </div>
      <label>Descrição<textarea name="description" maxlength="500" placeholder="Ingredientes, tamanho, serve quantas pessoas…">${esc(d.description)}</textarea></label>
      ${window.ShopAssistant?.panel("descriptions") || ""}
      <details><summary>Galeria · até 4 fotos extras</summary>
        ${productPhotos(d).length > 1 ? `<label>Foto principal na vitrine<select name="primaryPhoto">
          ${productPhotos(d).map((url,i)=>`<option value="${esc(url)}" ${url===d.primaryPhoto?"selected":""}>Foto ${i+1}</option>`).join("")}
        </select><small>As fotos que excedem o plano ficam salvas para uso posterior.</small></label>` : ""}
        <p class="fine">Cole links HTTPS de fotos próprias. Remova um link para retirar a foto da galeria.</p>
        ${[0,1,2,3].map(i=>`<label>Foto ${i+2}<input type="url" maxlength="500" name="gallery" value="${esc(d.gallery?.[i] || "")}" placeholder="https://"></label>`).join("")}
      </details>
      ${imageFieldHtml({ name: "photoUrl", label: "Foto do produto", value: d.photoUrl, kind: "product", productId: d.id || "" })}
      <div class="form-grid">
        <label class="toggle-row"><span><strong>Disponível</strong><small>Desligue quando acabar.</small></span>
          <input type="checkbox" name="available" ${d.available ? "checked" : ""}><span class="toggle" aria-hidden="true"></span></label>
        <label class="toggle-row"><span><strong>Destaque</strong><small>Aparece em evidência na loja.</small></span>
          <input type="checkbox" name="featured" ${d.featured ? "checked" : ""}><span class="toggle" aria-hidden="true"></span></label>
      </div>
      ${optionsEditorHtml(d.optionGroups)}
      <div class="btn-row">
        <button class="btn-primary" type="submit">Salvar produto</button>
        <button class="btn-ghost" type="button" data-action="product-cancel">Cancelar</button>
        ${d.id ? `<button class="btn-danger" type="button" data-action="product-delete" data-id="${esc(d.id)}">Excluir produto</button>` : ""}
      </div>
    </form></div>`;
}

function categoryFormHtml() {
  const d = dash.categoryDraft;
  if (!d) return "";
  return `<form class="dash-form" data-form="category">
    <div class="form-grid">
      <label>Nome da categoria<input name="name" required maxlength="80" value="${esc(d.name)}" placeholder="Ex.: Marmitas"></label>
      <label>Ordem<input name="order" type="number" min="0" max="9999" value="${d.order || 0}"></label>
      <label class="toggle-row"><span><strong>Ativa</strong><small>Categoria inativa some da loja.</small></span>
        <input type="checkbox" name="active" ${d.active ? "checked" : ""}><span class="toggle" aria-hidden="true"></span></label>
    </div>
    <div class="btn-row"><button class="btn-primary" type="submit">Salvar categoria</button>
      <button class="btn-ghost" type="button" data-action="category-cancel">Cancelar</button></div>
  </form>`;
}

const importSamplesDash = {
  foto: [
    { name: "Açaí montável", category: "Açaí", priceCents: 1800, description: "Monte tamanho, cobertura, frutas e complementos.", optionGroups: null },
    { name: "Marmita de domingo", category: "Marmitas", priceCents: 2790, description: "", optionGroups: null },
    { name: "Vitamina de banana", category: "Bebidas", priceCents: 1100, description: "", optionGroups: null },
  ],
  link: [
    { name: "Combo casal", category: "Combos", priceCents: 4990, description: "", optionGroups: null },
    { name: "Salada caesar", category: "Lanches", priceCents: 1990, description: "", optionGroups: null },
  ],
};

function importHtml() {
  const draft = dash.importDraft;
  return `<details class="import-box" ${draft ? "open" : ""}>
    <summary>Importar cardápio</summary>
    <p>Traga produtos e preços sem recadastrar tudo. A importação entra como rascunho revisável: nada é salvo sem a sua confirmação.${isDemoDash() ? "" : " Foto ou link de outra plataforma: envie para a Muse no chat e ela monta a planilha para importar aqui."}</p>
    <form class="dash-form" data-form="import-csv">
      <label>Planilha CSV (colar ou arquivo)
        <textarea name="csv" placeholder="nome;categoria;preço;descrição&#10;Marmita executiva;Marmitas;22,90;Serve 1 pessoa"></textarea>
        <small>Uma linha por produto, separada por ponto e vírgula ou vírgula. Cabeçalho é opcional.</small></label>
      <div class="btn-row">
        <button class="btn-soft" type="submit">Ler planilha colada</button>
        <label class="btn-ghost" style="display:inline-flex;align-items:center;cursor:pointer">
          Arquivo .csv<input type="file" accept=".csv,.txt,text/csv,text/plain" data-change="import-file" hidden></label>
        ${isDemoDash() ? `<button class="btn-ghost" type="button" data-action="import-sample" data-kind="foto">Foto do cardápio (simulado)</button>
        <button class="btn-ghost" type="button" data-action="import-sample" data-kind="link">Link da loja (simulado)</button>` : ""}
      </div>
    </form>
    ${draft ? `<div id="import-preview">
      <p class="fine">${esc(draft.label)} Confira nomes, categorias e preços antes de confirmar.</p>
      ${draft.errors?.length ? `<div class="dash-notice warn">${draft.errors.map((e) => `<p>${esc(e)}</p>`).join("")}</div>` : ""}
      ${draft.rows.length ? `<table class="import-table"><thead><tr><th>Produto</th><th>Categoria</th><th>Preço (R$)</th><th></th></tr></thead>
      <tbody>${draft.rows.map((r, i) => `<tr>
        <td><input value="${esc(r.name)}" data-import-name="${i}" aria-label="Nome do produto">
          ${r.optionGroups ? `<small>com opções de montagem (tamanho, cobertura, frutas, complementos)</small>` : ""}</td>
        <td><input value="${esc(r.category)}" data-import-cat="${i}" aria-label="Categoria"></td>
        <td class="price"><input value="${Modo.centsToInput(r.priceCents)}" inputmode="decimal" data-import-price="${i}" aria-label="Preço"></td>
        <td><button type="button" class="link-btn" data-action="import-remove" data-i="${i}">Remover</button></td>
      </tr>`).join("")}</tbody></table>
      <div class="btn-row">
        <button class="btn-primary" type="button" data-action="import-confirm">Confirmar importação (${draft.rows.length})</button>
        <button class="btn-ghost" type="button" data-action="import-cancel">Cancelar</button>
      </div>` : `<div class="btn-row"><button class="btn-ghost" type="button" data-action="import-cancel">Fechar</button></div>`}
    </div>` : ""}
  </details>`;
}

function renderCatalogo() {
  dashPanel("catalogo").innerHTML = `
    <div class="panel-head"><h2 class="sec-title">Cardápio</h2>
      ${dash.mode === "real" ? '<button type="button" class="btn-ghost" data-action="section" data-section="estoque">Estoque</button>' : ""}</div>
    <p class="sec-sub">${itemCountLabel(dash.products.length, "produto")} · ${itemCountLabel(dash.categories.length, "categoria")}</p>
    <details class="panel category-panel" ${dash.categoryDraft || !dash.products.length ? "open" : ""}>
      <summary>Gerenciar categorias</summary>
      <div class="panel-head"><h2>Categorias</h2>
        <button class="btn-ghost" type="button" data-action="category-new">+ Nova categoria</button></div>
      ${categoryFormHtml()}
      ${dash.categories.length ? dash.categories.map((c) => `
        <div class="merchant-item"><span class="grow"><strong>${esc(c.name)}</strong>
          <small>${itemCountLabel(dash.products.filter((p) => String(p.categoryId) === String(c.id)).length, "produto")}${c.active === false ? " · inativa" : ""}</small></span>
          <button class="btn-ghost" type="button" data-action="category-edit" data-id="${esc(c.id)}">Editar</button>
          <button class="btn-danger" type="button" data-action="category-delete" data-id="${esc(c.id)}">Excluir</button>
        </div>`).join("") : `<p class="fine">Nenhuma categoria ainda. Crie a primeira para cadastrar produtos.</p>`}
    </details>
    <div class="panel">
      <div class="panel-head"><h2>Produtos</h2>
        <button class="btn-ghost" type="button" data-action="product-new">+ Novo produto</button></div>
      ${dash.products.some(p=>p.archivedByPlanAt) ? `<p class="fine">${dash.products.filter(p=>p.archivedByPlanAt).length} produto(s) arquivado(s) pelo plano, salvos no cardápio. <button type="button" class="btn-ghost" data-action="reactivate-archived">Reativar arquivados</button></p>` : ""}
      ${dash.highlights ? `<p class="fine">★ ${dash.products.filter(p=>p.featured).length} de ${dash.highlights.limit} destaques. Toque na estrela para colocar o produto no início da categoria ou retirar o destaque.</p>` : ""}
      ${importHtml()}
      <label class="search-box"><span class="sr-only">Buscar produto</span>
        <input type="search" placeholder="Buscar no catálogo…" value="${esc(dash.productSearch)}" data-input="product-search"></label>
      <div id="catalog-list">${catalogListHtml()}</div>
    </div>
    ${productFormHtml()}`;
}

function paymentConfigFormHtml() {
  const config = Modo.normalizePaymentConfig(dash.store.paymentConfig);
  const pct = (bps) => bps
    ? (bps / 100).toFixed(2).replace(".", ",") : "";
  const row = (method) => {
    const cfg = config[method];
    return `<fieldset class="dash-fieldset"><legend>${esc(Modo.paymentLabel(method))}</legend>
      <label class="toggle-row"><span><strong>Aceitar ${esc(Modo.paymentLabel(method))}</strong>
        <small>${method === "cash"
          ? "Cliente paga na entrega ou retirada. Sem taxa de processamento."
          : method === "pix"
            ? dash.pix.configured ? "Em pausa enquanto o Pix direto estiver ativo." : "Cliente paga agora e o pedido confirma sozinho."
            : method === "debito" && !dash.mercadoPago?.debitOnline ? "Em homologação. Indisponível para cobranças." : method === "debito" && !dash.mercadoPago?.debitReady ? "Débito ainda não identificado no Mercado Pago. Salve a conexão para verificar." : "Cliente paga online agora. Exige Public Key."}</small></span>
        <input type="checkbox" name="${method}-enabled" ${method==="debito" && !dash.mercadoPago?.debitOnline ? "disabled" : ""} ${cfg.enabled ? "checked" : ""}>
        <span class="toggle" aria-hidden="true"></span></label>
      ${method === "cash" ? `<div class="form-grid">
        <label>Retorno do motoboy no dinheiro<select name="cash-returnPolicy">
          <option value="delivery" ${cfg.returnPolicy === "delivery" ? "selected" : ""}>Incluir na entrega do cliente</option>
          <option value="store" ${cfg.returnPolicy === "store" ? "selected" : ""}>Loja absorve</option>
          <option value="automatic" ${cfg.returnPolicy === "automatic" ? "selected" : ""}>Acréscimo automático no total</option>
        </select><small>Na entrega, o motoboy recebe o dinheiro e retorna para repassar à loja. O valor dele nunca fica abaixo da tabela. Na retirada, não há retorno.</small></label>
      </div>` : `<div class="form-grid">
        <label>Taxa de processamento do seu contrato (%)<input name="${method}-percent" inputmode="decimal"
          value="${pct(cfg.feePercentBps)}" placeholder="0,00">
          <small>Informe a taxa que o Mercado Pago cobra da sua loja neste prazo. A Express não inventa essa taxa.</small></label>
        <label>Taxa fixa (R$)<input name="${method}-fixed" inputmode="decimal"
          value="${Modo.centsToInput(cfg.feeFixedCents)}" placeholder="0,00"></label>
        <label>Quem paga a taxa<select name="${method}-feePayer">
          <option value="store" ${cfg.feePayer === "store" ? "selected" : ""}>Loja absorve</option>
          <option value="customer" ${cfg.feePayer === "customer" ? "selected" : ""}>Repassar ao cliente</option>
        </select><small>Repasse aparece antes de fechar e entra no total.</small></label>
        ${method === "credit" ? `
        <label>Prazo de liberação<select name="credit-releaseDays">
          <option value="0" ${cfg.releaseDays === 0 ? "selected" : ""}>Na hora</option>
          <option value="14" ${cfg.releaseDays === 14 ? "selected" : ""}>14 dias</option>
          <option value="30" ${cfg.releaseDays === 30 ? "selected" : ""}>30 dias</option>
        </select><small>Use a taxa correspondente a este prazo no seu contrato.</small></label>
        <label>Máximo de parcelas<select name="credit-maxInstallments">
          ${Array.from({ length: 12 }, (_, i) => i + 1)
            .map((n) => `<option value="${n}" ${cfg.maxInstallments === n ? "selected" : ""}>${n}x</option>`).join("")}
        </select></label>
        <label>Taxa adicional por parcela extra (%)<input name="credit-installmentPercent" inputmode="decimal"
          value="${pct(cfg.installmentFeePercentBps)}" placeholder="0,00">
          <small>Ex.: 1,00 soma 1% em 2x, 2% em 3x, conforme seu contrato.</small></label>` : `
        <label>Prazo de liberação<input value="Na hora" readonly>
          <small>Pix automático libera na hora.</small></label>`}
      </div>`}
      </fieldset>`;
  };
  return `<div class="panel"><div class="panel-head"><h2>Formas e taxas</h2></div>
    <p class="fine">Dinheiro sem taxa de processamento. Pix/cartão: configure a taxa do seu contrato Mercado Pago por método/prazo/parcelas e escolha absorver ou repassar. A taxa nunca sai do motoboy, que recebe a tarifa cheia da tabela.</p>
    <form class="dash-form" data-form="payment-config">
      ${Modo.PAYMENT_METHOD_IDS.map(row).join("")}
      <div class="btn-row"><button class="btn-primary" type="submit">Salvar pagamentos</button></div>
    </form></div>`;
}
function renderPix() {
  const mp = dash.mercadoPago || { connected: false, enabled: false };
  dashPanel("pix").innerHTML = `
    <h2 class="sec-title">Pagamentos</h2>
    <p class="sec-sub">Escolha como receber. Os pagamentos vão diretamente à loja.</p>
    ${dash.pixSecurity ? `<div class="panel">
      <div class="panel-head"><h2>Pix direto à loja</h2><span class="order-status">${dash.pix.configured ? "Ativo" : "Desativado"}</span></div>
      <p class="fine">Substitui o Pix automático. Confira o depósito na sua conta antes de liberar cada pedido.</p>
      ${dash.pix.configured ? `<p>${esc(dash.pix.receiverName)} · ${esc(dash.pix.keyMasked)}</p>
        <button class="btn-ghost" type="button" data-action="block-direct">Bloquear Pix direto em emergência</button>` : ""}
      <details><summary>${dash.pix.configured ? "Alterar ou desativar" : "Configurar com verificação"}</summary>
        <form class="dash-form" data-form="direct-start">
          <label>Operação<select name="operation"><option value="enable">Cadastrar nova chave</option>${dash.pix.configured ? '<option value="disable">Desativar Pix direto</option>' : ""}</select></label>
          <label>Chave Pix<input name="key" autocomplete="off" maxlength="77" placeholder="CPF, CNPJ, e-mail, +55 ou aleatória"></label>
          <label>Confirme a chave<input name="repeatKey" autocomplete="off" maxlength="77"></label>
          <label>Beneficiário<input name="receiverName" maxlength="25"></label>
          <label>Cidade<input name="city" maxlength="15"></label>
          <label>Senha do proprietário<input type="password" name="password" autocomplete="current-password" required></label>
          <button class="btn-primary" type="submit">1. Revisar e enviar código</button>
        </form></details>
      <form class="dash-form" data-form="direct-confirm" hidden>
        <p class="fine">Confira o beneficiário no e-mail. O código expira em 10 minutos.</p>
        <label>Código de segurança<input name="code" required pattern="[0-9]{8}" inputmode="numeric" autocomplete="one-time-code"></label>
        <button class="btn-primary" type="submit">2. Confirmar alteração</button>
      </form>
    </div>` : ""}
    <div class="panel"><div class="panel-head"><h2>Mercado Pago da loja</h2>
      <span class="order-status ${mp.connected && mp.enabled ? "ok" : "warn"}">${mp.connected ? (mp.enabled ? "Conectado e ativo" : "Conectado e pausado") : "Não conectado"}</span></div>
      <p class="fine">Débito online depende da disponibilidade na conta. Salve a conexão para verificar. Pix confirma sozinho; cartão usa formulário seguro do Mercado Pago e também confirma sozinho quando aprovado.</p>
      <p class="fine"><a href="../lojista/" target="_blank" rel="noopener">Ainda não tem Mercado Pago ou não sabe pegar as credenciais? Abra o passo a passo do lojista</a>.</p>
      ${mp.connected ? `
        <p>Conta: <strong>${esc(mp.nickname || mp.emailMasked || "Mercado Pago")}</strong> · Access Token ${esc(mp.tokenMasked || "***")}</p>
        <p>Cartão online: <strong>${mp.cardReady ? "Public Key cadastrada ✓" : "falta cadastrar a Public Key"}</strong></p>
        <form class="dash-form" data-form="mercado-pago">
          <label>Public Key de produção (para cartão)
            <input name="publicKey" autocomplete="off" placeholder="APP_USR-..." value="${esc(mp.publicKey || "")}">
            <small>Mesma aplicação do Access Token. A Public Key pode aparecer na página da loja; o Access Token continua só no servidor.</small></label>
          <label>Trocar Access Token (opcional)
            <input name="accessToken" autocomplete="off" type="password" placeholder="Deixe vazio para manter o atual">
            <small>Nunca envie Access Token por WhatsApp ou chat.</small></label>
          <div class="btn-row"><button class="btn-primary" type="submit">Salvar credenciais</button></div>
        </form>
        <div class="btn-row">
          <button class="btn-soft" type="button" data-action="mp-test">Gerar teste automático de R$ 0,01</button>
          <button class="btn-ghost" type="button" data-action="mp-toggle">${mp.enabled ? "Pausar pagamentos automáticos" : "Ativar pagamentos automáticos"}</button>
          <button class="btn-ghost" type="button" data-action="mp-disconnect">Desconectar</button>
        </div>
        <p class="fine">Pague o teste de R$ 0,01 com outra conta: a confirmação chega sozinha e fica registrada aqui.</p>`
      : `
        <form class="dash-form" data-form="mercado-pago">
          <label>Access Token de produção
            <input name="accessToken" required autocomplete="off" type="password" placeholder="APP_USR-...">
            <small>Mercado Pago → Suas integrações → sua aplicação → Credenciais de produção → Access Token. Fica só no servidor e nunca é exibido de volta. Não envie por WhatsApp ou chat.</small></label>
          <label>Public Key de produção (para cartão)
            <input name="publicKey" autocomplete="off" placeholder="APP_USR-...">
            <small>Mesma tela de credenciais. Sem ela, só o Pix automático funciona.</small></label>
          <div class="btn-row"><button class="btn-primary" type="submit">Conectar Mercado Pago</button></div>
        </form>`}
      ${dash.pixTest ? `<p class="pix-value">Teste: <strong>${centsMoney(dash.pixTest.amountCents)}</strong>
          · recebedor <strong>${esc(dash.pixTest.receiverName || "Mercado Pago")}</strong></p>
        <label class="pix-copy"><span>Pix copia-e-cola do teste automático</span>
          <span class="pix-copy-row"><input id="pix-test-code" readonly value="${esc(dash.pixTest.brCode)}">
          <button class="btn-ghost" type="button" data-action="copy-pix-test">Copiar</button></span></label>` : ""}
    </div>
    ${paymentConfigFormHtml()}`;
}

function pickupNote(form, text, failed = false) {
  const note = form.querySelector(".save-note");
  note.textContent = text;
  note.hidden = !text;
  note.classList.toggle("failed", failed);
}

function renderEntrega() {
  const s = dash.store;
  const pickup = Modo.normalizePickup(s.pickup);
  dashPanel("entrega").innerHTML = `
    <h2 class="sec-title">Entrega e retirada</h2>
    <p class="sec-sub">Configure como o cliente recebe o pedido.</p>
    <div class="fulfillment-grid">
    <div class="panel pickup-panel">
      <div class="panel-head">
        <h3>${dashIcon("retirada")}Retirada no local</h3>
        <span class="order-status ${pickup.enabled ? "ok" : "warn"}" data-pickup-status>${pickup.enabled ? "Ativada" : "Desativada"}</span>
      </div>
      <form class="dash-form" data-form="pickup-config">
        <label class="toggle-row"><span><strong>Aceitar retirada no local</strong>
          <small>Sem taxa de entrega e sem motoboy.</small></span>
          <input type="checkbox" name="pickupEnabled" ${pickup.enabled ? "checked" : ""}>
          <span class="toggle" aria-hidden="true"></span></label>
        <label>Instruções para o cliente
          <textarea name="pickupInstructions" maxlength="300" rows="3" placeholder="Ex.: retire no balcão e informe o número do pedido.">${esc(pickup.instructions)}</textarea>
          <small>Até 300 caracteres. O cliente vê as instruções antes de finalizar.</small></label>
        <label>Tempo estimado de preparo
          <span class="time-input"><input name="pickupMinutes" type="number" inputmode="numeric" min="0" max="480" step="1" value="${pickup.minutes}" placeholder="20"><span>min</span></span></label>
        <p class="save-note" role="status" hidden></p>
        <button class="btn-primary" type="submit">Salvar retirada</button>
      </form>
    </div>
    <div class="panel delivery-panel">
      <div class="panel-head"><h3>${dashIcon("entrega")}Entrega com motoboy Express</h3></div>
      <p class="fine">Selecione as regiões atendidas. O motoboy recebe a tarifa integral. A loja cobre os descontos oferecidos ao cliente.</p>
      <form class="dash-form" data-form="delivery">
        ${dash.zones.length ? `<div class="zone-list">${dash.zones.map((z) => `
          <label class="zone-row"><input type="checkbox" name="zone" value="${esc(z.zone)}"
            ${s.areas.includes(z.zone) ? "checked" : ""}>
            <span class="grow"><strong>${esc(z.zone)}</strong>
            <small>${s.areas.includes(z.zone) ? "Região atendida" : "Não atendida"}</small></span>
            <span class="zone-fee">${centsMoney(z.deliveryFeeCents)}</span></label>`).join("")}</div>`
          : `<div class="dash-notice warn"><p><strong>Regiões e taxas indisponíveis agora.</strong>
             Não foi possível buscar a tabela vigente no servidor, e nenhuma taxa é inventada aqui.</p>
             <div class="btn-row"><button class="btn-soft" type="button" data-action="reload-zones">Buscar de novo</button></div></div>`}
        <label>Pedido mínimo (produtos, R$)
          <input name="minOrder" inputmode="decimal" value="${Modo.centsToInput(s.minOrderCents)}" placeholder="0,00">
          <small>Vazio ou zero = sem pedido mínimo. A taxa de entrega não entra nessa conta.</small></label>
        <fieldset class="dash-fieldset"><legend>Preço de entrega para o cliente</legend>
          <label>Como cobrar a entrega<select name="deliveryDiscountType">
            <option value="none" ${s.deliveryDiscount?.type === "none" || !s.deliveryDiscount ? "selected" : ""}>Valor cheio da tarifa</option>
            <option value="free" ${s.deliveryDiscount?.type === "free" ? "selected" : ""}>Entrega grátis (loja paga tudo)</option>
            <option value="percent" ${s.deliveryDiscount?.type === "percent" ? "selected" : ""}>Desconto percentual (%)</option>
            <option value="fixed" ${s.deliveryDiscount?.type === "fixed" ? "selected" : ""}>Desconto em reais (R$)</option>
            <option value="price" ${s.deliveryDiscount?.type === "price" ? "selected" : ""}>Preço definido pela loja (R$)</option>
          </select>
          <small>Desconto e diferença são custo da loja. O motoboy sempre vê e recebe o valor cheio da tarifa.</small></label>
          <label>Valor<input name="deliveryDiscountValue" inputmode="decimal"
            value="${s.deliveryDiscount?.type === "percent" ? esc(s.deliveryDiscount.value) : Modo.centsToInput(s.deliveryDiscount?.value)}" placeholder="0">
            <small>Percentual: só o número (50 = metade). Desconto/preço: valor em reais. Preço 0 = grátis.</small></label>
          <label>Vale a partir de (produtos, R$)<input name="deliveryDiscountMinOrder" inputmode="decimal"
            value="${Modo.centsToInput(s.deliveryDiscount?.minOrderCents)}" placeholder="0,00">
            <small>Vazio ou zero = vale em qualquer pedido. Ex.: entrega grátis a partir de R$ 50,00.</small></label>
          <label>Repassar ao motoboy o excedente acima da tabela (%)<input name="deliveryPassExtra" type="number" min="0" max="100" step="1"
            value="${esc(s.deliveryDiscount?.passExtraPercent || 0)}" placeholder="0">
            <small>Se cobrar do cliente acima da tarifa, escolha quanto do excedente vai para o motoboy (0 = nada, 100 = tudo). A tabela é o piso: ele nunca recebe menos que o valor base.</small></label>
          ${Modo.deliveryDiscountLabel(s.deliveryDiscount, money) ? `<p class="fine">Hoje o cliente vê: <strong>${esc(Modo.deliveryDiscountLabel(s.deliveryDiscount, money))}</strong>.</p>` : ""}
        </fieldset>
        <div class="btn-row"><button class="btn-primary" type="submit" ${dash.zones.length || pickup.enabled ? "" : "disabled"}>Salvar entrega</button></div>
      </form>
    </div>
    </div>`;
}

function couponCardHtml(coupon) {
  const validity = [
    coupon.startsAt ? `de ${fmtDate(coupon.startsAt)}` : "",
    coupon.endsAt ? `até ${fmtDate(coupon.endsAt)}` : "",
  ].filter(Boolean).join(" ");
  return `<article class="coupon-card">
    <header><span class="coupon-code">${esc(coupon.code)}</span>
      <span class="order-status ${coupon.active ? "ok" : "bad"}">${coupon.active ? "Ativo" : "Inativo"}</span></header>
    ${coupon.firstOrderOnly ? '<b>Primeiro pedido por telefone nesta loja</b>' : ""}
    <p><strong>${esc(Modo.couponLabel(coupon, money))}</strong>
      ${coupon.minOrderCents ? ` · pedido mínimo de ${centsMoney(coupon.minOrderCents)}` : " · sem pedido mínimo"}</p>
    <p>${validity ? `Validade: ${validity} · ` : "Sem data de validade · "}
      ${coupon.maxUses ? `limite de ${coupon.maxUses} uso(s)${coupon.usedCount != null ? ` (${coupon.usedCount} usado(s))` : ""}` : "usos ilimitados"}</p>
    <div class="order-actions">
      <button class="btn-ghost" type="button" data-action="coupon-edit" data-id="${esc(coupon.id)}">Editar</button>
      <label class="toggle-row"><span>${coupon.active ? "Ativo" : "Inativo"}</span>
        <input type="checkbox" data-change="coupon-active" data-id="${esc(coupon.id)}" ${coupon.active ? "checked" : ""}>
        <span class="toggle" aria-hidden="true"></span></label>
      <button class="btn-danger" type="button" data-action="coupon-delete" data-id="${esc(coupon.id)}">Excluir</button>
    </div></article>`;
}

function couponFormHtml() {
  const d = dash.couponDraft;
  if (!d) return "";
  return `<div class="panel" id="coupon-editor">
    <div class="panel-head"><h2>${d.id ? "Editar cupom" : "Novo cupom"}</h2></div>
    <form class="dash-form" data-form="coupon">
      <div class="form-grid">
        <label>Código<input name="code" required maxlength="30" value="${esc(d.code)}" placeholder="BEMVINDO10" autocomplete="off">
          <small>O cliente digita esse código no pedido.</small></label>
        <label>Desconto em<select name="scope">
          <option value="products" ${d.scope !== "delivery" ? "selected" : ""}>Produtos</option>
          <option value="delivery" ${d.scope === "delivery" ? "selected" : ""}>Entrega (custo da loja)</option>
        </select>
        <small>Cupom de entrega não reduz o que o motoboy recebe: ele sempre ganha o valor cheio.</small></label>
        <label>Tipo de desconto<select name="type">
          <option value="percent" ${d.type === "percent" ? "selected" : ""}>Percentual (%)</option>
          <option value="fixed" ${d.type === "fixed" ? "selected" : ""}>Valor fixo (R$)</option>
        </select></label>
        <label>Desconto<input name="value" required inputmode="decimal" value="${esc(d.valueInput)}" placeholder="10">
          <small>Percentual: só o número (10 = 10%). Fixo: valor em reais.</small></label>
        <label>Pedido mínimo (R$)<input name="minOrder" inputmode="decimal" value="${esc(d.minOrderInput)}" placeholder="30,00"></label>
        <label>Começa em<input name="startsAt" type="datetime-local" value="${esc(d.startsAtInput)}"></label>
        <label>Termina em<input name="endsAt" type="datetime-local" value="${esc(d.endsAtInput)}"></label>
        <label>Limite de usos<input name="maxUses" type="number" min="1" value="${esc(d.maxUsesInput)}" placeholder="Vazio = ilimitado"></label>
        <label class="toggle-row"><span>Somente primeiro pedido<small>Por telefone nesta loja. Pedidos anteriores contam mesmo se cancelados ou expirados.</small></span>
          <input type="checkbox" name="firstOrderOnly" ${d.firstOrderOnly ? "checked" : ""}><span class="toggle"></span></label>
        <label class="toggle-row"><span><strong>Ativo</strong><small>Desligue para pausar o cupom.</small></span>
          <input type="checkbox" name="active" ${d.active ? "checked" : ""}><span class="toggle" aria-hidden="true"></span></label>
      </div>
      <div class="btn-row"><button class="btn-primary" type="submit">Salvar cupom</button>
        <button class="btn-ghost" type="button" data-action="coupon-cancel">Cancelar</button></div>
    </form></div>`;
}

function renderCupons() {
  dashPanel("cupons").innerHTML = `
    <h2 class="sec-title">Cupons</h2>
    <p class="sec-sub">Desconto para atrair cliente pelo seu link, nos produtos ou na entrega. Tudo sai da loja e aparece separado no pedido — o motoboy sempre recebe o valor cheio da entrega.</p>
    <div class="btn-row" style="margin:12px 0">
      <button class="btn-soft" type="button" data-action="coupon-new">+ Novo cupom</button></div>
    ${dash.coupons.length ? dash.coupons.map(couponCardHtml).join("")
      : `<div class="empty-state"><strong>Nenhum cupom ainda</strong>Crie um cupom de boas-vindas para divulgar o link da loja.</div>`}
    ${couponFormHtml()}`;
}

function renderFidelidade() {
  const cfg = Modo.normalizeLoyalty(dash.store.loyalty);
  const usage = dash.loyaltyUsage || {};
  const valueInput = ["percent","cashback"].includes(cfg.benefitType) ? String(cfg.value || "")
    : cfg.benefitType === "fixed" ? Modo.centsToInput(cfg.value) : "";
  dashPanel("fidelidade").innerHTML = `
    <h2 class="sec-title">Fidelidade</h2>
    <p class="sec-sub">A cada X pedidos concluídos (entregues ou retirados), o cliente ganha um benefício de uso único. Só conta quem aceitou guardar os dados nesta loja — sem esse consentimento, nenhum progresso é guardado. O custo é sempre da loja, não acumula com cupom nem com promoção (com promoção no pedido, o benefício fica guardado) e o motoboy sempre recebe o valor cheio da entrega.</p>
    <div class="dash-grid">
      <div class="stat-card"><span>Clientes com progresso</span><strong>${usage.customersWithProgress ?? "—"}</strong></div>
      <div class="stat-card"><span>Benefícios disponíveis</span><strong>${usage.benefitsAvailable ?? "—"}</strong></div>
      <div class="stat-card"><span>Benefícios usados</span><strong>${usage.benefitsUsed ?? "—"}</strong><small>${centsMoney(usage.discountCents || 0)} em desconto bancado pela loja</small></div>
      <div class="stat-card"><span>Benefícios vencidos</span><strong>${usage.benefitsExpired ?? "—"}</strong></div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2>Configuração</h2>
        <span class="order-status ${cfg.enabled ? "ok" : "warn"}">${cfg.enabled ? "Ativa" : "Pausada"}</span></div>
      <form class="dash-form" data-form="loyalty">
        <div class="form-grid">
          <label class="toggle-row"><span><strong>Fidelidade ativa</strong><small>Pausar para de contar pedidos criados durante a pausa; benefício já gerado continua válido até vencer.</small></span>
            <input type="checkbox" name="loyaltyEnabled" ${cfg.enabled ? "checked" : ""}><span class="toggle" aria-hidden="true"></span></label>
          <label>A cada quantos pedidos concluídos<input name="loyaltyOrdersRequired" type="number" min="1" max="50" required value="${esc(cfg.ordersRequired)}">
            <small>Ex.: 5 = no 5º pedido concluído o cliente ganha o benefício.</small></label>
          <label>Benefício<select name="loyaltyBenefitType">
            <option value="cashback" ${cfg.benefitType === "cashback" ? "selected" : ""}>Cashback em crédito na loja (%)</option>
            <option value="percent" ${cfg.benefitType === "percent" ? "selected" : ""}>Desconto percentual nos produtos (%)</option>
            <option value="fixed" ${cfg.benefitType === "fixed" ? "selected" : ""}>Desconto fixo nos produtos (R$)</option>
            <option value="free_delivery" ${cfg.benefitType === "free_delivery" ? "selected" : ""}>Entrega grátis (loja paga a corrida)</option>
            <option value="gift" ${cfg.benefitType === "gift" ? "selected" : ""}>Item/brinde descrito</option>
          </select></label>
          <p class="fine">Cashback de 1% a 90% sobre os produtos após descontos do pedido que completa a meta. Use meta 1 para cada pedido. Crédito de uso único na próxima compra, sem saque ou saldo restante. Outros benefícios exigem ao menos 2 pedidos.</p>
          <label>Valor do benefício<input name="loyaltyValue" inputmode="decimal" value="${esc(valueInput)}" placeholder="10">
            <small>Percentual: só o número (10 = 10%). Fixo: valor em reais. Entrega grátis/brinde: deixe vazio.</small></label>
          <label>Item/brinde (se for brinde)<input name="loyaltyGift" maxlength="120" value="${esc(cfg.giftDescription)}" placeholder="Ex.: 1 pudim"></label>
          <label>Validade do benefício (dias)<input name="loyaltyValidityDays" type="number" min="1" max="365" required value="${esc(cfg.benefitValidityDays)}">
            <small>Depois de gerado, o cliente tem esse prazo para usar.</small></label>
          <label>Pedido mínimo para usar (R$, opcional)<input name="loyaltyMinOrder" inputmode="decimal" value="${esc(Modo.centsToInput(cfg.minOrderCents))}" placeholder="0,00"></label>
        </div>
        ${cfg.enabled ? `<p class="fine">Hoje o cliente vê: <strong>${esc(Modo.loyaltyLabel(cfg, money))}</strong></p>` : ""}
        <div class="btn-row"><button class="btn-primary" type="submit">Salvar fidelidade</button></div>
      </form>
    </div>
    ${(usage.recentUses || []).length ? `<div class="panel">
      <div class="panel-head"><h2>Usos recentes</h2></div>
      ${usage.recentUses.map((u) => `<p class="fine"><strong>${esc(u.orderCode || "Pedido")}</strong> · ${esc(u.benefitLabel || "Benefício")} · ${centsMoney(u.discountCents || 0)} bancado pela loja${u.usedAt ? ` · ${fmtDate(u.usedAt)}` : ""}</p>`).join("")}
    </div>` : ""}`;
}


/* ---------- Combos e promoções programadas (Menu → Promoções) ---------- */
const WEEKDAY_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
function promotionTargetLabel(promo) {
  if (promo.type === "combo") return "itens do cardápio";
  if (promo.scope === "all") return "loja toda";
  if (promo.scope === "category") {
    return dash.categories.find((c) => String(c.id) === String(promo.categoryId))?.name ||
      "categoria";
  }
  return dash.products.find((p) => String(p.id) === String(promo.productId))?.name ||
    "produto";
}
function promotionCardHtml(promo) {
  const validity = [
    promo.startsAt ? `de ${fmtDate(promo.startsAt)}` : "",
    promo.endsAt ? `até ${fmtDate(promo.endsAt)}` : "",
  ].filter(Boolean).join(" ");
  return `<article class="coupon-card">
    <header><span class="coupon-code">${esc(promo.name)}</span>
      <span class="order-status ${promo.active ? "ok" : "bad"}">${promo.active ? "Ativa" : "Pausada"}</span></header>
    <p><strong>${esc(Modo.PROMOTION_TYPE_LABELS[promo.type] || promo.type)}</strong>
      · ${esc(Modo.promotionSummary(promo, money))} · ${esc(promotionTargetLabel(promo))}</p>
    <p>Programação: ${esc(promo.scheduleText || "todos os dias")}${validity ? ` · validade ${validity}` : ""}
      · ${promo.maxUses ? `limite de ${promo.maxUses} uso(s) (${promo.usedCount || 0} usado(s))` : "usos ilimitados"}</p>
    <p>O desconto é custo da loja e aparece separado no pedido. O motoboy sempre recebe o valor cheio da entrega.</p>
    <div class="order-actions">
      <button class="btn-ghost" type="button" data-action="promotion-edit" data-id="${esc(promo.id)}">Editar</button>
      <label class="toggle-row"><span>${promo.active ? "Ativa" : "Pausada"}</span>
        <input type="checkbox" data-change="promotion-active" data-id="${esc(promo.id)}" ${promo.active ? "checked" : ""}>
        <span class="toggle" aria-hidden="true"></span></label>
      <button class="btn-danger" type="button" data-action="promotion-delete" data-id="${esc(promo.id)}">Excluir</button>
    </div></article>`;
}
function promotionFormHtml() {
  const d = dash.promotionDraft;
  if (!d) return "";
  const productOptions = dash.products.map((p) =>
    `<option value="${esc(p.id)}" ${String(d.productId) === String(p.id) ? "selected" : ""}>${esc(p.name)} · ${centsMoney(p.priceCents)}</option>`).join("");
  const categoryOptions = dash.categories.map((c) =>
    `<option value="${esc(c.id)}" ${String(d.categoryId) === String(c.id) ? "selected" : ""}>${esc(c.name)}</option>`).join("");
  const comboItems = dash.products.map((p) => `
    <label class="combo-item-row"><span>${esc(p.name)} <small>${centsMoney(p.priceCents)}</small></span>
      <input type="number" min="0" max="20" name="combo-qty-${esc(p.id)}"
        value="${Number(d.items?.[p.id]) || 0}" aria-label="Quantidade de ${esc(p.name)} no combo"></label>`).join("");
  return `<div class="panel" id="promotion-editor">
    <div class="panel-head"><h2>${d.id ? "Editar promoção" : "Nova promoção"}</h2></div>
    <form class="dash-form" data-form="promotion">
      <div class="form-grid">
        <label>Tipo<select name="type" data-change="promotion-type">
          ${Object.entries(Modo.PROMOTION_TYPE_LABELS).map(([value, label]) =>
            `<option value="${value}" ${d.type === value ? "selected" : ""}>${label}</option>`).join("")}
        </select></label>
        <label>Nome<input name="name" required maxlength="80" value="${esc(d.name)}"
          placeholder="Ex.: Combo casal, Happy hour, Leve 3 pague 2"></label>
        <label>Descrição (opcional)<input name="description" maxlength="200" value="${esc(d.description || "")}"></label>
        ${d.type === "combo" ? `
        <label>Preço fechado do combo (R$)<input name="price" required inputmode="decimal"
          value="${esc(d.priceInput)}" placeholder="34,90">
          <small>Precisa ser menor que a soma dos itens separados.</small></label>
        <div class="combo-items"><strong>Itens do combo</strong>
          <small>Quantidade de cada item; 0 = fora do combo.</small>${comboItems}</div>` : `
        <label>Vale para<select name="scope">
          <option value="product" ${d.scope === "product" ? "selected" : ""}>Um produto</option>
          <option value="category" ${d.scope === "category" ? "selected" : ""}>Uma categoria</option>
          ${d.type === "discount" ? `<option value="all" ${d.scope === "all" ? "selected" : ""}>Loja toda</option>` : ""}
        </select></label>
        <label>Produto<select name="productId">${productOptions}</select></label>
        <label>Categoria<select name="categoryId">${categoryOptions}</select></label>
        ${d.type === "buy_x_pay_y" ? `
        <label>Leve (quantidade)<input name="buyQty" type="number" min="2" max="20" value="${esc(d.buyQty)}"></label>
        <label>Pague (quantidade)<input name="payQty" type="number" min="1" max="19" value="${esc(d.payQty)}">
          <small>Ex.: leve 3 pague 2. A unidade grátis é a mais barata.</small></label>` : `
        <label>Tipo de desconto<select name="valueType">
          <option value="percent" ${d.valueType === "percent" ? "selected" : ""}>Percentual (%)</option>
          <option value="fixed" ${d.valueType === "fixed" ? "selected" : ""}>Valor fixo por unidade (R$)</option>
        </select></label>
        <label>Desconto<input name="value" required inputmode="decimal" value="${esc(d.valueInput)}" placeholder="20">
          <small>Percentual: só o número (20 = 20%). Fixo: valor por unidade.</small></label>`}`}
        <fieldset class="weekday-field"><legend>Dias da semana</legend>
          <small>Nenhum marcado = todos os dias.</small>
          <div class="weekday-row">${WEEKDAY_SHORT.map((label, day) => `
            <label><input type="checkbox" name="weekday" value="${day}"
              ${(d.weekdays || []).includes(day) ? "checked" : ""}> ${label}</label>`).join("")}
          </div></fieldset>
        <label>Começa às<input name="startTime" type="time" value="${esc(d.startTime || "")}">
          <small>Janela de horário opcional, ex.: happy hour 18:00–22:00.</small></label>
        <label>Termina às<input name="endTime" type="time" value="${esc(d.endTime || "")}"></label>
        <label>Validade: começa em<input name="startsAt" type="datetime-local" value="${esc(d.startsAtInput)}"></label>
        <label>Validade: termina em<input name="endsAt" type="datetime-local" value="${esc(d.endsAtInput)}"></label>
        <label>Limite de usos<input name="maxUses" type="number" min="1" value="${esc(d.maxUsesInput)}" placeholder="Vazio = ilimitado">
          <small>Quantos pedidos podem usar esta promoção.</small></label>
        <label class="toggle-row"><span><strong>Ativa</strong><small>Desligue para pausar a promoção.</small></span>
          <input type="checkbox" name="active" ${d.active ? "checked" : ""}><span class="toggle" aria-hidden="true"></span></label>
      </div>
      <div class="btn-row"><button class="btn-primary" type="submit">Salvar promoção</button>
        <button class="btn-ghost" type="button" data-action="promotion-cancel">Cancelar</button></div>
    </form></div>`;
}
function renderPromocoes() {
  const panel = dashPanel("promocoes");
  if (!panel) return;
  panel.innerHTML = `
    <h2 class="sec-title">Promoções</h2>
    <p class="sec-sub">Combos com preço fechado, leve X pague Y e desconto programado por dia e horário. O cliente vê o preço promocional na loja, na vitrine e no chat só quando a promoção está valendo. O desconto sai da loja — o motoboy sempre recebe o valor cheio da entrega.</p>
    <div class="btn-row" style="margin:12px 0">
      <button class="btn-soft" type="button" data-action="promotion-new">+ Nova promoção</button></div>
    ${(dash.promotions || []).length ? dash.promotions.map(promotionCardHtml).join("")
      : `<div class="empty-state"><strong>Nenhuma promoção ainda</strong>Crie um combo ou um happy hour para atrair pedidos nos horários fracos.</div>`}
    ${promotionFormHtml()}`;
}
function openPromotionDraft(promo) {
  dash.promotionDraft = promo ? {
    id: promo.id, type: promo.type, name: promo.name,
    description: promo.description || "",
    scope: promo.scope || "product",
    productId: promo.productId || dash.products[0]?.id || "",
    categoryId: promo.categoryId || dash.categories[0]?.id || "",
    valueType: promo.valueType || "percent",
    valueInput: promo.type === "discount"
      ? (promo.valueType === "fixed" ? Modo.centsToInput(promo.value) : String(promo.value ?? ""))
      : "",
    buyQty: promo.buyQty || 3, payQty: promo.payQty || 2,
    priceInput: promo.type === "combo" ? Modo.centsToInput(promo.priceCents) : "",
    items: Object.fromEntries((promo.items || []).map((i) => [i.productId, i.qty])),
    weekdays: promo.weekdays || [],
    startTime: promo.startTime || "", endTime: promo.endTime || "",
    startsAtInput: toLocalInput(promo.startsAt),
    endsAtInput: toLocalInput(promo.endsAt),
    maxUsesInput: promo.maxUses ?? "", active: promo.active !== false,
  } : {
    id: null, type: "combo", name: "", description: "", scope: "product",
    productId: dash.products[0]?.id || "",
    categoryId: dash.categories[0]?.id || "",
    valueType: "percent", valueInput: "", buyQty: 3, payQty: 2,
    priceInput: "", items: {}, weekdays: [], startTime: "", endTime: "",
    startsAtInput: "", endsAtInput: "", maxUsesInput: "", active: true,
  };
  renderSection("promocoes");
  $("#promotion-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
}
/* Troca de tipo no formulário sem perder o que já foi digitado. */
function syncPromotionDraftFromDom(form) {
  const d = dash.promotionDraft;
  if (!d || !form) return;
  const data = new FormData(form);
  d.type = String(data.get("type") || d.type);
  d.name = String(data.get("name") || "");
  d.description = String(data.get("description") || "");
  if (data.get("scope")) d.scope = String(data.get("scope"));
  if (data.get("productId")) d.productId = String(data.get("productId"));
  if (data.get("categoryId")) d.categoryId = String(data.get("categoryId"));
  if (data.get("valueType")) d.valueType = String(data.get("valueType"));
  if (data.get("value") !== null) d.valueInput = String(data.get("value") || "");
  if (data.get("buyQty")) d.buyQty = Number(data.get("buyQty")) || d.buyQty;
  if (data.get("payQty")) d.payQty = Number(data.get("payQty")) || d.payQty;
  if (data.get("price") !== null) d.priceInput = String(data.get("price") || "");
  d.items = {};
  for (const p of dash.products) {
    const qty = Number(data.get(`combo-qty-${p.id}`)) || 0;
    if (qty > 0) d.items[p.id] = qty;
  }
  d.weekdays = data.getAll("weekday").map(Number);
  d.startTime = String(data.get("startTime") || "");
  d.endTime = String(data.get("endTime") || "");
  d.startsAtInput = String(data.get("startsAt") || "");
  d.endsAtInput = String(data.get("endsAt") || "");
  d.maxUsesInput = String(data.get("maxUses") || "");
  d.active = data.get("active") === "on";
}

function originsHtml(origins) {
  if (!origins?.length) return `<p class="fine">Ainda sem visitas medidas. Divulgue o link com origem na aba Divulgação.</p>`;
  return `<div class="origin-table" role="table" aria-label="Visitas, pedidos e valor por origem">
    <div class="origin-row origin-head" role="row"><span>Origem</span><span>Visitas</span><span>Pedidos</span><span>Valor</span><span>Conversão</span></div>
    ${origins.map((o) => `<div class="origin-row" role="row">
      <span><strong>${esc(Modo.originLabel(o.origin))}</strong></span><span>${o.visits || 0}</span>
      <span>${o.orders || 0}</span><span>${centsMoney(o.revenueCents)}</span>
      <span>${o.conversionPercent == null ? "—" : `${String(o.conversionPercent).replace(".", ",")}%`}</span></div>`).join("")}
  </div><p class="fine">Visita conta uma vez por aparelho/dia em cada origem. Valor é dos pedidos com Pix confirmado.</p>`;
}

const PROMO_ORIGINS = [
  ["instagram", "Instagram"], ["whatsapp", "WhatsApp"], ["balcao", "Balcão / QR na loja"],
  ["google", "Google"], ["panfleto", "Panfleto"], ["muse", "Muse (conversa)"],
  ["loja-chat", "Chat da loja"],
];
const campaignSegments = {
  new: "Novos em 30 dias", second: "Uma compra", regular: "Três compras ou mais",
  inactive30: "Inativos há 30 dias", inactive60: "Inativos há 60 dias", inactive90: "Inativos há 90 dias",
};
function boostHtml() {
  const {boost,boostOffer:offer} = dash;
  if (dash.mode !== "real") return "";
  const status = boost?.pending ? "Solicitação em análise. Aguarde o contato da equipe." :
    boost?.until > Date.now() ? "Patrocinado até " + fmtDateTime(boost.until) : "";
  if (!offer && !status) return "";
  return `<section class="panel"><h3>Impulsionar na cidade</h3>
    ${status || `<p>Card patrocinado por ${offer.days} dia(s) · ${money(offer.priceCents/100)}. Aparece enquanto a loja aceita pedidos. O prazo é corrido e começa na aprovação.</p>
    <button type="button" class="btn-soft" data-action="boost-request">Solicitar sem débito automático</button>`}</section>`;
}
function campaignHtml() {
  const current = dash.campaign;
  const coupons = dash.coupons.filter(c => c.active !== false && !c.firstOrderOnly);
  return `<div class="panel"><div class="panel-head"><h2>Marketing · Express Club</h2></div>
    <p class="fine">Destaque um cupom por até sete dias para clientes que autorizaram ofertas no aplicativo. O público usa o histórico de pedidos guardados. O cupom continua público. Sem disparos externos.</p>
    ${current?.end > Date.now() ? `<p><strong>${esc(current.code)}</strong> · ${esc(campaignSegments[current.segment])} · até ${fmtDate(current.end)}${dash.highlights?.campaigns === false ? " · pausada pelo plano atual, sem exibição aos clientes" : ""}</p>
      <button type="button" class="btn-ghost" data-action="campaign-stop">Encerrar campanha</button>`
      : dash.highlights?.campaigns === false ? "Campanhas disponíveis no Premium."
      : coupons.length ? `<form class="dash-form" data-form="campaign">
      <label>Público<select name="segment">${Object.entries(campaignSegments).map(([key,label]) =>
        `<option value="${key}">${label}</option>`).join("")}</select></label>
      <label>Cupom<select name="code">${coupons.map(c =>
        `<option>${esc(c.code)}</option>`).join("")}</select></label>
      <button type="submit" class="btn-primary">Revisar campanha</button></form>`
      : '<button class="btn-soft" data-action="section" data-section="cupons">Criar cupom</button>'}
    </div>`;
}
function marketingHtml() {
  const m = dash.stats?.marketing;
  const conversion = m?.visits ? (m.linkedOrders*100/m.visits).toLocaleString("pt-BR",{maximumFractionDigits:1})+"%" : "—";
  return `<div class="btn-row">
    <button class="btn-soft" data-action="section" data-section="cupons">Boas-vindas</button>
    <button class="btn-soft" data-action="section" data-section="fidelidade">Cashback</button>
    <button class="btn-soft" data-action="section" data-section="promocoes">Promoções por horário</button>
    </div>
    ${m ? `<section class="panel"><h3>Desempenho · ${dash.stats.period?.days || dash.statsDays} dias</h3>
      <div class="dash-grid">
        <div class="stat-card"><span>Visitas</span><strong>${m.visits}</strong></div>
        <div class="stat-card"><span>Pedidos por visita</span><strong>${conversion}</strong></div>
        <div class="stat-card"><span>Com cupom</span><strong>${m.couponOrders}</strong></div>
        <div class="stat-card"><span>Boas-vindas</span><strong>${m.welcomeOrders}</strong></div>
      </div>
      <p class="fine">${centsMoney(m.couponDiscount)} em cupons nos pedidos confirmados. A conversão usa pedidos de canais com visitas registradas e pode incluir compras repetidas.</p>
    </section>` : ""}`;
}
function renderDivulgacao() {
  const slug = dash.store.slug;
  const selected = dash.promoOrigin || "instagram";
  const link = slug ? Modo.originLink(slug, selected, location.origin) : "";
  const qr = link && window.LojaQr ? window.LojaQr.svg(link, 240) : "";
  dashPanel("divulgacao").innerHTML = `
    <h2 class="sec-title">Marketing e divulgação</h2>
    ${marketingHtml()}
    ${boostHtml()}
    ${campaignHtml()}
    <p class="sec-sub">QR Code e links com origem: você mede visitas, pedidos e valor de cada canal nos Relatórios.</p>
    ${slug ? `<div class="dash-cols">
      <div class="panel"><div class="panel-head"><h2>QR Code da loja</h2></div>
        <label>Canal do QR/link
          <select data-input="promo-origin">
            ${PROMO_ORIGINS.map(([id, label]) => `<option value="${id}" ${id === selected ? "selected" : ""}>${label}</option>`).join("")}
          </select></label>
        <div class="qr-box" id="promo-qr">${qr}</div>
        <p class="promo-link">${esc(link)}</p>
        <div class="btn-row">
          <button class="btn-soft" type="button" data-action="promo-copy">Copiar link</button>
          <button class="btn-soft" type="button" data-action="promo-share">Compartilhar</button>
          <button class="btn-ghost" type="button" data-action="promo-download">Baixar QR</button>
          <button class="btn-ghost" type="button" data-action="promo-print">Imprimir QR</button>
        </div>
        <p class="fine">Imprima e cole no balcão, na embalagem ou no panfleto. Quem escanear cai direto na sua loja.</p>
      </div>
      <div class="panel"><div class="panel-head"><h2>Links por canal</h2></div>
        ${PROMO_ORIGINS.map(([id, label]) => `<div class="merchant-item">
          <span class="grow"><strong>${label}</strong><small>${esc(Modo.originLink(slug, id, location.origin))}</small></span>
          <button class="btn-ghost" type="button" data-action="promo-copy-origin" data-origin="${id}">Copiar</button></div>`).join("")}
        <p class="fine">Use um link em cada lugar: o relatório separa visitas, pedidos e valor por origem.</p>
      </div>
      <div class="panel"><div class="panel-head"><h2>Chat da loja</h2></div>
        <p>Na página pública da sua loja há um botão flutuante com o assistente da loja: o cliente pede conversando ali mesmo, sem instalar nada — cardápio, montagem do item, entrega ou retirada, pagamento e acompanhamento. O pedido cai aqui em Pedidos identificado como <strong>Chat da loja</strong> (alerta sonoro, comanda e agendamento iguais) e entra nos Relatórios nessa origem.</p>
        <p class="fine">Divulgue o link da loja normalmente: quem abrir a página vê o botão do chat. O link com origem Chat da loja (ao lado) serve para medir uma divulgação específica desse canal.</p>
      </div>
      <div class="panel"><div class="panel-head"><h2>Pedir pelo Muse</h2></div>
        <p>Cliente com o Muse instalado pode pedir conversando, sem abrir o link toda vez. Ele cola uma vez no Muse dele a instrução abaixo (código da sua loja: <strong>${esc(slug)}</strong>) e depois pede por texto, áudio ou foto. O Muse monta com seu catálogo e preços reais, confirma itens, entrega ou retirada, pagamento e total com o cliente e o pedido cai aqui em Pedidos, identificado como <strong>Muse (conversa)</strong> — alerta sonoro, comanda e agendamento funcionam igual.</p>
        <p class="promo-link">${esc(Modo.museInstruction(slug, dash.store.name, location.origin))}</p>
        <div class="btn-row">
          <button class="btn-soft" type="button" data-action="promo-copy-muse">Copiar instrução para o cliente</button>
          <button class="btn-ghost" type="button" data-action="promo-copy-origin" data-origin="muse">Copiar link Muse</button>
        </div>
        <p class="fine">Na página da loja o botão Pedir pelo Muse copia a instrução e abre o Muse ou a loja de apps do aparelho (Google Play no Android, App Store no iPhone); o cliente só cola na conversa. Divulgue no balcão, na embalagem e nas redes. O acompanhamento é na conversa do cliente, quando ele perguntar — não há aviso automático no Muse dele nem cadastro novo.</p>
      </div></div>`
    : `<div class="empty-state"><strong>Defina o endereço da loja</strong>Na aba Loja, salve nome e endereço (slug) para gerar o QR e os links.</div>`}`;
}


async function loadCustomers() {
  const state = dash;
  if (state.mode !== "real" || state.adminOnly || !callShop || state.customersLoading) return;
  state.customersLoading = true;
  state.customersError = false;
  renderSection("clientes");
  try {
    const result = await callShop("customerMetrics", {});
    state.customers = result.totals;
  } catch {
    state.customersError = true;
  } finally {
    state.customersLoading = false;
    if (dash === state) renderSection("clientes");
  }
}

function renderClientes() {
  const panel = dashPanel("clientes");
  if (!panel) return;
  if (dash.mode === "real" && !dash.adminOnly && !dash.customers &&
      !dash.customersLoading && !dash.customersError && callShop) {
    return loadCustomers();
  }
  const totals = isDemoDash()
    ? { all: 2, new30: 1, returning: 1, frequent: 1, recent30: 1, inactive60: 0 }
    : dash.customers;
  const card = (label, value, detail, highlight = false) => `
    <div class="stat-card${highlight ? " highlight" : ""}"><span>${label}</span>
      <strong>${esc(String(value ?? "—"))}</strong><small>${detail}</small></div>`;
  const rate = totals?.all ? Math.round(100 * totals.returning / totals.all) + "%" : "—";
  panel.innerHTML = `
    <h2 class="sec-title">Clientes e relacionamento</h2>
    <p class="sec-sub">Indicadores desta loja com base nos pedidos que os clientes autorizaram guardar.</p>
    <div class="panel-head"><h3>Visão geral</h3>
      <button class="btn-ghost" type="button" data-action="customers-refresh"
        ${dash.customersLoading ? "disabled" : ""}>Atualizar</button></div>
    <div role="status">${dash.customersLoading ? "Atualizando indicadores…" :
      dash.customersError ? "Não foi possível atualizar. Tente novamente." : ""}</div>
    <div class="dash-grid">
      ${card("Clientes", totals?.all, "Com histórico nesta loja", true)}
      ${card("Recorrentes", totals?.returning, "2 ou mais pedidos")}
      ${card("Recompra", rate, "Parcela de recorrentes")}
      ${card("Frequentes", totals?.frequent, "3 ou mais pedidos")}
    </div>
    <div class="panel"><div class="panel-head"><h2>Atividade</h2></div>
      <div class="relationship-row"><span>Novos em 30 dias</span><b>${totals?.new30 ?? "—"}</b></div>
      <div class="relationship-row"><span>Com pedido em 30 dias</span><b>${totals?.recent30 ?? "—"}</b></div>
      <div class="relationship-row"><span>Sem pedir há 60 dias</span><b>${totals?.inactive60 ?? "—"}</b></div>
      <p class="fine">Um cliente pode aparecer em mais de um grupo. Pedidos de visitantes sem histórico ficam fora destes indicadores.</p>
    </div>
    <div class="panel"><div class="panel-head"><h2>Privacidade do cliente</h2></div>
      <p class="fine">O cadastro é privado. Consulte os dados necessários para atender cada pedido na aba Pedidos.</p>
      <button type="button" class="btn-soft" data-action="section" data-section="pedidos">Ver pedidos</button>
    </div>`;
}

function salesInsights(stats) {
  const c = stats?.comparison;
  if (!c) return "";
  const delta = stats.period.revenueCents - c.previousCents;
  const change = c.previousCents ? (delta / c.previousCents).toLocaleString("pt-BR",
    { style:"percent", maximumFractionDigits:1, signDisplay:"exceptZero" }) : "Sem base percentual";
  const max = Math.max(1, ...c.trend.map(b => b.revenueCents));
  const best = stats.period.topProducts?.[0];
  return `<div class="panel"><div class="panel-head"><h2>Evolução das vendas</h2>
    <strong class="sales-change">${change}</strong></div>
    <p class="fine">Período anterior · ${centsMoney(c.previousCents)} em ${c.previousOrders} pedidos totais</p>
    <div class="sales-trend" aria-hidden="true">${c.trend.map(b => `<span title="${fmtDate(b.start)} · ${centsMoney(b.revenueCents)}" style="height:${100*b.revenueCents/max}%"></span>`).join("")}</div>
    <details><summary>Receita e pedidos por intervalo de 24 horas</summary>
    ${c.trend.map(b => `<p class="fine">${fmtDate(b.start)} · ${b.orders} pedidos · ${centsMoney(b.revenueCents)}</p>`).join("")}</details>
    <p>Cancelados ou recusados · ${c.cancelled}</p>
    <div class="merchant-tip"><strong>Muse · sugestão da loja</strong>
    <p>${c.peakHour == null ? "Aguardando pedidos para identificar o horário de maior movimento." :
      `O maior volume começou às ${c.peakHour}h, no horário de Brasília. Confira a equipe e o estoque${best ? " de " + esc(best.name) : ""} antes desse horário.`}</p></div>
    </div>`;
}

function commercialHtml(stats) {
  const summary = OrderDesk.commercial(stats);
  if (!summary) return "";
  const percent = value => value.toLocaleString("pt-BR",{style:"percent",maximumFractionDigits:1});
  const {daily,delta,cancellations,channel} = summary;
  return `<section class="panel" id="commercial-summary">
    <div class="panel-head"><h2>Desempenho comercial · ${stats.period.days} dias</h2></div>
    <div class="fin-row"><span>Vendas por dia</span><b>${centsMoney(daily)}</b></div>
    <div class="fin-row"><span>Pedidos vs. período anterior</span><b>${delta > 0 ? "+" : ""}${delta}</b></div>
    <div class="fin-row"><span>Cancelados ou recusados</span><b>${cancellations == null ? "Sem pedidos" : percent(cancellations)}</b></div>
    ${channel ? `<div class="fin-row"><span>Canal líder em vendas</span><b>${esc(Modo.originLabel(channel.origin))} · ${percent(channel.share)}</b></div>` : ""}
    <p class="fine">A média inclui dias sem vendas. A variação e os cancelamentos consideram todos os pedidos.</p>
  </section>`;
}

function renderRelatorios() {
  const stats = dash.stats;
  dashPanel("relatorios").innerHTML = `
    <div class="panel-head"><h2 class="sec-title">Relatórios</h2>
      ${dash.mode === "real" && !dash.adminOnly ? '<button type="button" class="btn-ghost" data-action="section" data-section="financeiro">Financeiro</button>' : ""}</div>
    <p class="sec-sub">Vendas por data do pedido, incluindo pedidos aceitos ainda a receber. Confira os recebimentos no Financeiro.</p>
    <div class="period-toggle" role="group" aria-label="Período do relatório" style="margin:12px 0">
      ${[7, 30].map((days) => `<button type="button" class="${dash.statsDays === days ? "active" : ""}"
        data-action="report-days" data-days="${days}" aria-pressed="${dash.statsDays === days}">Últimos ${days} dias</button>`).join("")}
    </div>
    ${stats ? `<div class="dash-grid">
        <div class="stat-card highlight"><span>Faturamento no período</span><strong>${centsMoney(stats.period.revenueCents)}</strong></div>
        <div class="stat-card"><span>Pedidos aceitos</span><strong>${stats.period.paidOrders ?? stats.period.orders}</strong><small>${stats.period.orders} no total</small></div>
        <div class="stat-card"><span>Ticket médio</span><strong>${centsMoney(stats.period.avgTicketCents)}</strong></div>
        <div class="stat-card"><span>Hoje</span><strong>${stats.today.orders} pedido(s)</strong><small>${centsMoney(stats.today.revenueCents)} · ${stats.today.delivered} entregue(s)</small></div>
        <div class="stat-card"><span>Entrega: motoboys (valor cheio)</span><strong>${centsMoney(stats.period.courierFeesCents || 0)}</strong><small>tabela ${centsMoney(stats.period.courierBaseFeesCents || 0)} + extra repassado ${centsMoney(stats.period.courierExtraCents || 0)} · cliente pagou ${centsMoney(stats.period.customerDeliveryFeesCents || 0)}</small></div>
        <div class="stat-card"><span>Desconto de entrega da loja</span><strong>${centsMoney(stats.period.deliveryDiscountCents || 0)}</strong><small>desconto/preço/cupom bancado pela loja no período</small></div>
        <div class="stat-card"><span>Fidelidade (custo da loja)</span><strong>${centsMoney(stats.period.loyaltyDiscountCents || 0)}</strong><small>${stats.period.loyaltyOrders || 0} pedido(s) com benefício no período${stats.period.loyaltyGiftOrders ? ` · ${stats.period.loyaltyGiftOrders} com brinde` : ""}</small></div>
        <div class="stat-card"><span>Promoções (combos e descontos)</span><strong>${centsMoney(stats.period.promotionDiscountCents || 0)}</strong><small>${stats.period.promotionOrders || 0} pedido(s) com promoção no período · custo da loja</small></div>
      </div>
      ${stats.reportsAdvanced === false
        ? '<div class="panel"><p class="fine">Relatórios avançados (evolução, origens, mais pedidos e exportação) fazem parte do plano Profissional. O básico acima continua no seu plano.</p></div>'
        : `${commercialHtml(stats)}${salesInsights(stats)}`}
      ${window.ShopAssistant?.panel("analysis") || ""}
      <div class="panel"><div class="panel-head"><h2>Por forma de pagamento · retirada x entrega</h2></div>
        ${paymentReportHtml(stats.period)}</div>
      <div class="panel"><div class="panel-head"><h2>Mais pedidos no período</h2></div>
        ${topProductsHtml(stats.period.topProducts)}</div>
      <div class="panel"><div class="panel-head"><h2>De onde vêm os clientes</h2></div>
        ${dash.highlights?.reports ? `<h3>Destaques da cidade</h3>
        ${["destaque","patrocinado"].map(key=>{
          const row = stats.origins?.find(o=>o.origin===key);
          return `<p><strong>${key==="destaque"?"Rotativo":"Patrocinado"}</strong> · ${row?.views||0} visualizações · ${row?.clicks||0} cliques · ${row?.orders||0} pedidos</p>`;
        }).join("")}
        <p class="fine">Visualizações e cliques contam uma vez por aparelho e dia, por tipo de destaque. Pedidos usam a origem do link.</p>` : ""}
        ${originsHtml(stats.origins)}</div>`
      : `<div class="dash-notice warn"><p>Relatórios indisponíveis agora. Tente de novo em instantes.</p>
         <div class="btn-row"><button class="btn-soft" type="button" data-action="refresh-orders">Atualizar</button></div></div>`}
    <div id="dash-reviews"></div>`;
  window.LojaAvaliacao?.mountDashboard($("#dash-reviews"),
    isDemoDash() ? { demo: true } : { callShop, toast });
}

function renderConfig() {
  const settings = dash.store.settings;
  const notifyRow = (key, title, hint) => `
    <label class="toggle-row"><span><strong>${title}</strong><small>${hint}</small></span>
      <input type="checkbox" name="${key}" ${settings[key] ? "checked" : ""}>
      <span class="toggle" aria-hidden="true"></span></label>`;
  dashPanel("config").innerHTML = `
    <h2 class="sec-title">Configurações</h2>
    <p class="sec-sub">Avisos, conta e ajuda.</p>
    <div class="dash-cols">
      <div class="panel"><div class="panel-head"><h2>Notificações</h2></div>
        <form class="dash-form" data-form="settings">
          ${notifyRow("notifyNewOrder", "Novo pedido", "Avisar quando um cliente pedir pelo link.")}
          ${notifyRow("notifyPix", "Cliente informou pagamento", "Avisar para conferir o Pix na conta.")}
          ${notifyRow("notifyDelivery", "Entrega concluída", "Avisar quando o motoboy entregar.")}
          ${notifyRow("soundAlert", "Alerta sonoro de pedido novo", "Toca repetindo, com o painel aberto, até você confirmar, recusar ou silenciar o pedido.")}
          <details><summary>Tempos de alerta em minutos</summary><div class="form-grid">
            ${Object.entries(OrderDesk.labels).map(([key,label])=>`<label>${label}<input name="minute-${key}" type="number" required min="1" max="240" value="${Number(settings.orderMinutes?.[key]) || OrderDesk.defaults[key]}"></label>`).join("")}
          </div></details>
          <div class="btn-row"><button class="btn-soft" type="button" data-action="sound-test">Ativar e testar o som</button></div>
          <p class="fine">O navegador só libera som depois de um toque seu: toque em ativar uma vez ao abrir o painel. Com o painel fechado, o alerta sonoro não toca.</p>
          <p class="fine">Com o painel fechado, avisos de pedidos, Pix, chegada e conclusão dependem de um aparelho cadastrado e da permissão do sistema. Lembretes de prazo funcionam no painel aberto.</p>
          <div class="btn-row"><button class="btn-primary" type="submit">Salvar notificações</button>
          </div>
          ${dash.mode === "real" ? `<div class="push-check">
            <h3>Avisos neste aparelho</h3>
            <p role="status" class="fine">Confira o cadastro ou teste o recebimento neste navegador.</p>
            <div class="btn-row">
              <button class="btn-soft" type="button" data-action="enable-notifications">Ativar</button>
              <button class="btn-ghost" type="button" data-action="check-notifications">Verificar</button>
              <button class="btn-ghost" type="button" data-action="test-notifications">Enviar teste</button>
              <button class="btn-ghost" type="button" data-action="disable-notifications">Desativar</button>
            </div>
          </div>` : ""}
        </form></div>
      <div class="panel"><div class="panel-head"><h2>Pedido agendado</h2></div>
        <form class="dash-form" data-form="scheduling">
          <label class="toggle-row"><span><strong>Aceitar agendamento</strong><small>Cliente escolhe data e hora dentro dos horários da loja.</small></span>
            <input type="checkbox" name="schedulingEnabled" ${dash.store.schedulingEnabled !== false ? "checked" : ""}>
            <span class="toggle" aria-hidden="true"></span></label>
          <label>Antecedência mínima (minutos)
            <input type="number" name="scheduleLeadMinutes" min="15" max="1440" step="5"
              value="${esc(dash.store.scheduleLeadMinutes ?? 60)}"></label>
          <label>Agendar até quantos dias à frente
            <input type="number" name="scheduleMaxDays" min="1" max="30"
              value="${esc(dash.store.scheduleMaxDays ?? 7)}"></label>
          <div class="btn-row"><button class="btn-primary" type="submit">Salvar agendamento</button></div>
        </form></div>
      <div class="panel"><div class="panel-head"><h2>Conta</h2></div>
        ${dash.mode === "real"
          ? `<p>Conectado como <strong>${esc(dash.user?.email || "")}</strong>, a mesma conta do painel Express.</p>
             <div class="btn-row"><button class="btn-ghost" type="button" data-action="sign-out">Sair da conta</button></div>`
          : `<p class="fine">Você está na demonstração. Entre com a conta do painel no topo desta tela para configurar a sua loja de verdade.</p>`}
        <h3 class="sub">Pedir pelo chat com a Muse</h3>
        <p class="fine">No painel da Express você vincula a sua loja ao chat: aí dá para pedir motoboy conversando, sem abrir o painel. Os pedidos da loja própria aparecem aqui e a entrega segue a mesma fila de motoboys.</p>
        ${dash.mode === "real"
          ? `<div class="btn-row"><a class="btn-soft" href="https://www.expressentregas.com.br/entregas/" target="_blank" rel="noopener">Entregas Express — Pedir motoboy</a></div>`
          : ""}
        <h3 class="sub">Suporte</h3>
        <p class="fine">Dúvida sobre a loja, pedidos ou entregas? Fale com a Express.</p>
        <div class="btn-row"><a class="btn-soft" href="https://wa.me/5527997042327" target="_blank" rel="noopener">WhatsApp (27) 99704-2327</a></div>
      </div>
    </div>`;
}

/* Gestão de lojas (só administrador): todas as lojas próprias com
 * filtro por situação e busca; aprovar/bloquear/voltar pendente chama
 * approveStore e pausar/reabrir chama adminSetStorePaused. Nenhum dado
 * de Pix/contato vem do servidor nesta lista. */
function adminMatches(store, filter) {
  if (filter === "paused") return store.approvalStatus === "approved" && store.paused;
  if (filter === "setup") return store.approvalStatus === "approved" &&
    (!store.productCount || !store.hoursConfigured || !store.pixConfigured);
  return filter === "all" || store.approvalStatus === filter;
}

function watchHtml() {
  const watching = dash.opsWatch;
  const log = dash.watchLog || [];
  const unread = log.filter(e => !e.read).length;
  if (!watching?.size && !log.length) return "";
  return `<section class="watch-feed" aria-label="Central de avisos">
    <h3>Avisos da sessão · ${unread} por ler</h3>
    <p class="fine">${watching?.size || 0} de 5 lojas em acompanhamento. Atualização a cada 5 minutos com esta tela visível.</p>
    ${[...(watching || [])].map(([id,item]) => `<button type="button" class="btn-ghost" data-action="ops-watch" data-id="${esc(id)}">Parar · ${esc(item.name)}</button>
      <p class="fine">${item.failed ? "Consulta falhou. Último dado disponível" : "Última consulta"} · ${esc(fmtDateTime(item.ops.at))}</p>`).join("")}
    ${unread ? '<button type="button" class="btn-soft" data-action="watch-read">Marcar como lidos</button>' : ""}
    <div role="log">${log.map(e=>`<p class="${e.read ? "fine" : "watch-new"}">${esc(fmtDateTime(e.at))} · ${esc(e.name)} · ${esc(e.message)}</p>`).join("") || "Sem mudanças registradas."}</div>
  </section>`;
}

function logWatch(item, messages) {
  const log = dash.watchLog ||= [];
  for (const message of messages) log.unshift({name:item.name, message, at:Date.now()});
  log.length = Math.min(40,log.length);
}

function redrawOps() {
  const panel = dashPanel("aprovacoes")?.querySelector(".ops-report");
  if (!panel) return;
  const open = new Set([...panel.querySelectorAll(".ops-store[open]")].map(el=>el.dataset.uid));
  const wrapper = document.createElement("div");
  wrapper.innerHTML = operationsHtml();
  for (const el of wrapper.querySelectorAll(".ops-store")) el.open = open.has(el.dataset.uid);
  if (wrapper.firstElementChild) panel.replaceWith(wrapper.firstElementChild);
}

function toggleWatch(btn) {
  if (!dash.isAdmin || dash.mode !== "real") return;
  const id = btn.dataset.id;
  const watching = dash.opsWatch ||= new Map();
  if (!watching.delete(id)) {
    if (watching.size >= 5) return toast("Pare uma loja antes de acompanhar outra.");
    const store = dash.adminStores.find(s=>s.storeUid === id);
    const ops = dash.opsReports?.get(id)?.ops;
    if (!store || !ops) return;
    const item = {name:store.name || store.slug, ops, due:Math.min(Date.now(),ops.at) + 300000};
    watching.set(id,item);
    logWatch(item,OrderDesk.watchChanges(null,ops));
    startOrderPolling();
  }
  redrawOps();
}

async function pollWatches() {
  const session = dash;
  const active = () => session === dash && session?.isAdmin && session.mode === "real" &&
    session.section === "aprovacoes" && !session.adminLoading && !document.hidden && !$("#view-lojista").hidden;
  if (!active() || !session.opsWatch?.size || session.watchBusy ||
      dashPanel("aprovacoes").querySelector('[data-action="ops-run"]:disabled')) return;
  session.watchBusy = true;
  let changed = false;
  try {
    for (const [id,item] of session.opsWatch) {
      if (!active() || session.opsWatch?.get(id) !== item) break;
      if (Date.now() < item.due) continue;
      item.due = Date.now() + 300000;
      let data;
      try {
        data = await callShop("adminStoreSales",{storeUid:id,operations:true});
      } catch { data = null; }
      if (session !== dash || session.opsWatch?.get(id) !== item) continue;
      changed = true;
      if (!data?.ops) {
        if (!item.failed) logWatch(item,["Consulta indisponível"]);
        item.failed = true;
        continue;
      }
      const messages = OrderDesk.watchChanges(item.ops,data.ops);
      if (item.failed) messages.push("Consulta restabelecida");
      logWatch(item,messages);
      if (messages.length && active()) toast("Novidades na central de avisos.");
      item.failed = false;
      item.ops = data.ops;
      session.opsReports.set(id,data);
    }
  } finally {
    session.watchBusy = false;
    if (changed && active() && !dashPanel("aprovacoes").querySelector('[data-action="ops-run"]:disabled')) redrawOps();
  }
}

function operationsSummary(shops, reports) {
  const rows = shops.map(s=>reports.get(s.storeUid)).filter(r=>r?.ops);
  if (!rows.length) return "";
  const sum = read=>rows.reduce((n,row)=>n+read(row),0);
  const count = key=>rows.every(r=>Number.isInteger(r.ops[key])) ? sum(r=>r.ops[key]) : "—";
  const oldest = rows.reduce((at,r)=>Math.min(at,r.ops.at),Infinity);
  const failed = shops.filter(s=>dash.opsWatch?.get(s.storeUid)?.failed ||
    (!reports.has(s.storeUid) && dash.opsFailed?.has(s.storeUid))).length;
  const metrics = [
    ["Bruto aceito",centsMoney(sum(r=>r.grossCents))],
    ["Aceitos / pedidos",sum(r=>r.accepted)+" / "+sum(r=>r.orders)],
    ["Preparo em atraso",count("overdue")],["Sem iniciar",count("waiting")],
    ["Pix a conferir",count("pendingPix")],["Cartão recusado",count("cardRejected")],
    ["Prontos para envio",count("readyDelivery")],["Despachados",count("dispatched")]
  ];
  return `<div class="admin-kpis" data-ops-summary>${metrics.map(([label,value])=>
    `<div style="overflow-wrap:anywhere">${label}<strong>${esc(String(value))}</strong></div>`).join("")}</div>
    <p class="fine">Consulta mais antiga · ${esc(fmtDateTime(oldest))}. Valores das lojas analisadas, com taxas.</p>
    ${failed ? `<p class="dash-notice warn">${failed} consulta(s) falharam. Dados anteriores podem aparecer nos totais.</p>` : ""}`;
}

function operationsHtml() {
  const shops = (dash.adminStores || []).filter(s => s.approvalStatus === "approved");
  if (!shops.length) return dash.watchLog?.length ? `<div class="panel ops-report">${watchHtml()}</div>` : "";
  const reports = dash.opsReports || new Map();
  const pending = shops.filter(s => !reports.has(s.storeUid));
  const rows = shops.filter(s => reports.has(s.storeUid)).map(store => {
    const data = reports.get(store.storeUid);
    const o = data.ops;
    const warnings = [];
    if (o.cardRejected) warnings.push(o.cardRejected + " com cartão recusado");
    if (o.pendingPix) warnings.push(o.pendingPix + " Pix aguardando conferência");
    if (o.overdue) warnings.push("Preparo atrasado · " + o.overdue);
    if (o.waiting) warnings.push("Preparo não iniciado · " + o.waiting);
    if (o.reportedExpired) warnings.push("Pix expirados após aviso · " + o.reportedExpired);
    if (o.late >= 3) warnings.push("Atrasos recorrentes");
    const change = o.previousGross ? ((data.grossCents / o.previousGross - 1) * 100)
      .toLocaleString("pt-BR",{maximumFractionDigits:1,signDisplay:"exceptZero"}) + "%" : "sem base percentual";
    return {warnings, html:`<details class="ops-store" data-uid="${esc(store.storeUid)}">
      <summary>${esc(store.name || store.slug)}<small>${warnings.join(" · ") || "Sem alertas nos indicadores"}</small></summary>
      <p>Pedidos aceitos · ${data.accepted} de ${data.orders}<br>Entregas · ${data.delivery} &nbsp; Retiradas · ${data.pickup}</p>
      <p>Bruto aceito com taxas <b>${centsMoney(data.grossCents)}</b><br>
        Período anterior ${centsMoney(o.previousGross)} · ${change}</p>
      <p>${o.measured ? "Preparos acima do prazo · " + o.late + " de " + o.measured + " medidos" : "Sem preparos com prazo mensurável"}</p>
      <p>Prontos para envio · ${o.readyDelivery ?? "—"} &nbsp; Despachados · ${o.dispatched ?? "—"}</p>
      <p>Pix expirados sem aviso de pagamento · ${o.expired}</p>
      <small>Consulta em ${esc(fmtDateTime(o.at))}</small>
      <button type="button" class="btn-soft" data-action="ops-watch" data-id="${esc(store.storeUid)}">${dash.opsWatch?.has(store.storeUid) ? "Parar acompanhamento" : "Acompanhar a cada 5 min"}</button>
    </details>`};
  }).sort((a,b) => b.warnings.length - a.warnings.length);
  return `<div class="panel ops-report">
    <div class="panel-head"><h3>Operação · 30 dias</h3></div>
    <p class="fine">Lojas analisadas entre as aprovadas carregadas · ${rows.length} de ${shops.length}${rows.length ? " · " + rows.filter(r=>r.warnings.length).length + " com alertas" : ""}</p>
    <div class="btn-row">
      ${pending.length ? `<button type="button" class="btn-soft" data-action="ops-run">Analisar ${pending.length === 1 ? "1 loja" : Math.min(5,pending.length) + " lojas"}</button>` : ""}
      ${rows.length ? '<button type="button" class="btn-ghost" data-action="ops-reset">Reiniciar análise</button>' : ""}
    </div>
    <p role="status" class="fine"></p>
    ${operationsSummary(shops,reports)}
    ${watchHtml()}
    ${rows.map(r=>r.html).join("")}
    <details><summary>Como interpretar</summary>
      <p class="fine">Cartão recusado conta pedidos ainda aguardando pagamento após recusa. Prontos para envio e despachados excluem retiradas. O traço indica dado indisponível. Os indicadores refletem a última consulta de cada loja.</p>
      <p class="fine">Consulta manual dos pedidos criados nos últimos 30 dias, comparados aos 30 anteriores. O bruto inclui taxas. Três ou mais preparos acima do tempo previsto indicam recorrência. Só entram preparos com prazo positivo, início e conclusão registrados.</p>
      <p class="fine">Alertas após 5 minutos sem iniciar o preparo ou conferir um Pix informado. Agendados respeitam o início previsto. Pix expirado sem aviso pode indicar desistência. Sacolas sem pedido ficam fora da análise.</p>
    </details></div>`;
}

async function runOperations(btn) {
  if (!dash.isAdmin || dash.mode !== "real") return;
  const session = dash;
  const reports = session.opsReports ||= new Map();
  const batch = session.adminStores.filter(s => s.approvalStatus === "approved" &&
    !reports.has(s.storeUid)).sort((a,b) => Number(session.opsFailed?.has(a.storeUid) || false) -
      Number(session.opsFailed?.has(b.storeUid) || false)).slice(0,5);
  btn.disabled = true;
  const panel = btn.closest(".ops-report");
  const status = panel.querySelector('[role="status"]');
  let failed = 0;
  for (const store of batch) {
    if (session !== dash || !btn.isConnected || dash.section !== "aprovacoes") break;
    status.textContent = "Consultando " + store.name + "…";
    try {
      const data = await callShop("adminStoreSales", {storeUid:store.storeUid, operations:true});
      if (!data.ops) throw Error("Indicadores indisponíveis");
      if (session === dash && btn.isConnected) {
        reports.set(store.storeUid,data);
        session.opsFailed?.delete(store.storeUid);
      }
    } catch { failed++; (session.opsFailed ||= new Set()).add(store.storeUid); }
  }
  if (session !== dash || !btn.isConnected) return;
  const wrapper = document.createElement("div");
  wrapper.innerHTML = operationsHtml();
  if (failed) wrapper.querySelector('[role="status"]').textContent =
    failed + " consulta(s) indisponíveis. Tente novamente.";
  panel.replaceWith(wrapper.firstElementChild);
}

function adminFinanceHtml() {
  const info = dash.adminFinance;
  return `<div class="panel admin-money">
    <div class="panel-head"><h3>Assinaturas</h3>
      <button type="button" class="btn-soft" data-action="admin-plans">Gerenciar planos</button></div>
    ${info ? `<div class="admin-kpis">
      <div>Projeção mensal<strong>${centsMoney(info.monthlyCents)}</strong></div>
      <div>Recebido · ${esc(info.month)}<strong>${centsMoney(info.received)}</strong></div>
      <div>Com plano<strong>${info.plans}</strong></div>
      <div>Vencimentos a conferir<strong>${info.review}</strong></div>
    </div><p class="fine">Conferir datas vencidas sem recebimento registrado. Valores lançados manualmente.</p>`
      : '<button type="button" class="btn-ghost" data-action="admin-finance">Consultar resumo mensal</button>'}
    <p class="fine">Simulação · cobrança automática desativada</p></div>`;
}

function adminStoreListHtml() {
  const all = dash.adminStores || [];
  const query = norm(dash.adminSearch || "");
  const stores = all.filter((store) =>
    adminMatches(store, dash.adminFilter) &&
    (!query || norm([store.name, store.slug, store.city, store.category]
      .filter(Boolean).join(" ")).includes(query)));
  if (!stores.length) {
    return `<p class="fine">${all.length
      ? "Nenhuma loja neste filtro ou busca."
      : "Nenhuma loja própria criada ainda."}</p>`;
  }
  return stores.map((store) => {
    const missing = Modo.missingSetup({
      productCount: store.productCount, pixConfigured: store.pixConfigured,
      hours: store.hoursConfigured ? { 1: true } : null,
    });
    const status = store.approvalStatus || "pending";
    const tone = status === "approved" ? "ok" : status === "blocked" ? "bad" : "warn";
    const actions = [];
    if (status !== "approved") actions.push(
      `<button class="btn-soft" type="button" data-action="admin-review"
        data-id="${esc(store.storeUid)}" data-status="approved">Aprovar</button>`);
    if (status === "approved" && store.boost?.pending) {
      for (const op of ["approve","decline"]) actions.push(`<button class="btn-soft" type="button"
        data-action="boost-review" data-id="${esc(store.storeUid)}" data-op="${op}">${op==="approve"?"Liberar":"Recusar"} anúncio</button>`);
    }
    if (status === "approved") actions.push(store.paused
      ? `<button class="btn-soft" type="button" data-action="admin-pause"
          data-id="${esc(store.storeUid)}" data-paused="false">Reabrir loja</button>`
      : `<button class="btn-ghost" type="button" data-action="admin-pause"
          data-id="${esc(store.storeUid)}" data-paused="true">Pausar loja</button>`);
    if (status !== "pending") actions.push(
      `<button class="btn-ghost" type="button" data-action="admin-review"
        data-id="${esc(store.storeUid)}" data-status="pending">Voltar p/ pendente</button>`);
    if (status !== "blocked") actions.push(
      `<button class="btn-danger" type="button" data-action="admin-review"
        data-id="${esc(store.storeUid)}" data-status="blocked">Bloquear</button>`);
    actions.push(`<button class="btn-soft" type="button" data-weekly data-fee-store="${esc(store.storeUid)}">Taxa Express · R$ 1,00</button>`);
    actions.push(`<button class="btn-soft" type="button" data-action="admin-help" data-id="${esc(store.storeUid)}">Atendimento</button>`);
    actions.push(`<button class="btn-soft" type="button" data-action="admin-sales" data-id="${esc(store.storeUid)}">Vendas · 30 dias</button>`);
    actions.push(`<button class="btn-ghost" type="button" data-rv-admin-store="${esc(store.storeUid)}" data-rv-admin-name="${esc(store.name || "")}">Avaliações</button>`);
    return `<article class="approval-card">
      <div class="approval-head">
        <strong class="approval-name">${esc(store.name || "(sem nome)")}</strong>
        <span class="order-status ${tone}">${esc(Modo.approvalStatusLabel(status))}${store.paused ? " · pausada" : ""}</span>
      </div>
      <div class="approval-info">
        <small>${esc([store.slug ? `/${store.slug}` : "", store.city, store.category].filter(Boolean).join(" · "))}${store.createdAt ? ` · criada em ${fmtDate(store.createdAt)}` : ""}</small>
        <details><summary>Configuração e contato</summary>
        <small>${store.productCount || 0} produto(s) · Pix ${store.pixConfigured ? "configurado" : "não configurado"} · horários ${store.hoursConfigured ? "configurados" : "não configurados"} · ${store.areasCount || 0} área(s)${missing.length ? ` · falta: ${esc(missing.join(", "))}` : " · pronta para vender"}</small>
        <small>${esc([store.whatsapp ? `WhatsApp ${store.whatsapp}` : "",
          store.pickupAddress ? `Coleta: ${store.pickupAddress}` : "",
          store.pixReceiverName ? `Pix: ${store.pixReceiverName} (${store.pixKeyMasked || "mascarada"})` : ""]
          .filter(Boolean).join(" · "))}</small>
        </details>
        ${store.rating?.count ? `<small>Avaliação dos clientes: ${esc(window.LojaAvaliacao?.ratingText(store.rating) || "")}</small>` : `<small>Sem avaliações de clientes ainda.</small>`}
        ${store.slug ? `<small><a href="./?loja=${encodeURIComponent(store.slug)}" target="_blank" rel="noopener">Abrir link da loja</a></small>` : ""}
      </div>
      <div class="approval-actions">${actions.join("")}</div>
    </article>`;
  }).join("");
}
function renderAprovacoes() {
  const panel = dashPanel("aprovacoes");
  if (!panel) return;
  if (!(dash.mode === "real" && dash.isAdmin)) { panel.innerHTML = ""; return; }
  const filters = [["pending", "Pendentes"], ["approved", "Aprovadas"],
    ["paused", "Em pausa"], ["setup", "Configuração incompleta"], ["blocked", "Bloqueadas"], ["all", "Todas"]];
  panel.innerHTML = `
    <h2 class="sec-title">Superpainel administrativo</h2>
    ${dash.adminSummary ? `<div class="admin-kpis">${Object.entries({ approved:"Aprovadas", pending:"Pendentes", blocked:"Bloqueadas", paused:"Aprovadas em pausa" }).map(([key,label]) =>
      `<button type="button" data-action="admin-filter" data-filter="${key}"><span>${label}</span><strong>${Number(dash.adminSummary[key])}</strong></button>`).join("")}</div>
    <details class="panel"><summary>Lojas aprovadas por cidade</summary>
      ${Object.entries(dash.adminSummary.cities).map(([city,n]) =>
        `<div class="relationship-row">${esc(city)}<b>${Number(n)}</b></div>`).join("")}</details>` : ""}
    ${operationsHtml()}
    ${adminFinanceHtml()}
    <div class="panel"><div class="panel-head"><h2>Lojas próprias</h2>
      <button class="btn-ghost" type="button" data-action="admin-refresh">Atualizar</button></div>
      <div class="filter-chips" role="group" aria-label="Filtrar lojas por situação">
        ${filters.map(([id, label]) => `<button type="button" class="chip ${dash.adminFilter === id ? "active" : ""}"
          data-action="admin-filter" data-filter="${id}" aria-pressed="${dash.adminFilter === id}">${label}</button>`).join("")}
      </div>
      <label class="search-box"><span class="sr-only">Buscar loja</span>
        <input type="search" data-input="admin-search" value="${esc(dash.adminSearch || "")}"
          placeholder="Buscar loja, cidade ou categoria" autocomplete="off"></label>
      <p class="fine">Busca e filtros nas ${dash.adminStores?.length || 0} lojas carregadas. Configuração incompleta indica falta de produtos, Pix ou horários em lojas aprovadas.</p>
      ${dash.adminNext && !dash.adminLoading ? '<button type="button" class="btn-soft" data-action="admin-more">Carregar mais lojas</button>' : ""}
      <div id="admin-store-list">
      ${dash.adminLoading ? `<p class="fine">Buscando lojas…</p>`
        : dash.adminError ? `<div class="dash-notice error"><p>${esc(dash.adminError)}</p>
            <div class="btn-row"><button class="btn-soft" type="button" data-action="admin-refresh">Tentar de novo</button></div></div>`
        : adminStoreListHtml()}
      </div>
    </div>
    <div id="admin-reviews"></div>`;
  const adminReviews = $("#admin-reviews");
  if (adminReviews && dash.adminReviewsStoreUid) {
    window.LojaAvaliacao?.mountDashboard(adminReviews, {
      callShop, toast, storeUid: dash.adminReviewsStoreUid,
    });
  }
  panel.querySelectorAll("[data-rv-admin-store]").forEach((btn) => {
    btn.addEventListener("click", () => {
      dash.adminReviewsStoreUid = btn.dataset.rvAdminStore;
      renderSection("aprovacoes");
      $("#admin-reviews")?.scrollIntoView({ behavior: "smooth" });
    });
  });
}

const DASH_RENDERERS = {
  visao: renderVisao, pedidos: renderPedidos, clientes: renderClientes, loja: renderLoja,
  horarios: renderHorarios, catalogo: renderCatalogo, pix: renderPix,
  entrega: renderEntrega, cupons: renderCupons,
  promocoes: renderPromocoes, fidelidade: renderFidelidade,
  relatorios: renderRelatorios,
  divulgacao: renderDivulgacao,
  mesas: () => {
    if (dash.mode !== "real" || dash.adminOnly || dash.section !== "mesas") return;
    const session = dash;
    window.ShopTables.owner(dashPanel("mesas"),callShop,()=>session===dash && dash.section==="mesas" && dash.mode==="real");
  },
  equipe: () => {
    if (dash.mode !== "real" || dash.adminOnly || dash.section !== "equipe") return;
    const session = dash;
    window.ShopTeam(dashPanel("equipe"),{call:callShop,esc,toast,
      active:()=>session === dash && dash.mode === "real" && dash.section === "equipe"});
  },
  financeiro: () => {
    if (dash.mode !== "real" || dash.adminOnly || dash.section !== "financeiro") return;
    const session = dash;
    window.ShopFinance(dashPanel("financeiro"),{
      call:callShop, esc, toast, money:centsMoney, parse:Modo.parseMoneyToCents,
      active:() => session === dash && dash.mode === "real" && dash.section === "financeiro",
    });
  },
  estoque: () => {
    if (dash.mode !== "real" || dash.adminOnly || dash.section !== "estoque") return;
    const session = dash;
    window.ShopStock(dashPanel("estoque"), {
      call: callShop, esc, toast, money:centsMoney, parse:Modo.parseMoneyToCents,
      active: () => session === dash && dash.mode === "real" && dash.section === "estoque",
      sync: rows => {
        const stocks = new Map(rows.map(row => [row.id,row.stock]));
        for (const p of dash.products) if (stocks.has(p.id)) p.stock = stocks.get(p.id);
        renderDashAlert();
        syncCustomerPreview();
      },
    });
  },
  assinaturas: () => {
    if (dash.mode !== "real" || dash.section !== "assinaturas") return;
    const session = dash;
    window.ShopSubscriptions(dashPanel("assinaturas"), {
      admin: !!dash.isAdmin, call: callShop, esc, toast,
      active: () => session === dash && dash.mode === "real" && dash.section === "assinaturas",
    });
  },
  config: renderConfig, aprovacoes: renderAprovacoes,
};
function renderSection(name) { DASH_RENDERERS[name]?.(); }
/* Selos de demonstração só no modo demonstração: lojista logado (ou
 * carregando a loja real) nunca vê banner/rodapé de protótipo. */
function syncModeChrome() {
  const demo = Boolean(dash && dash.mode === "demo" && shopDemoChosen);
  if (mode !== "real") $("#demo-banner").hidden = !demo;
  if (demo) {
    $("#footer-line").innerHTML =
      "<strong>Express Delivery</strong> · Aracruz, ES · demonstração da loja, sem valor comercial. Entrega pela Express Entregas.";
  } else if (mode !== "real") {
    $("#footer-line").innerHTML =
      "<strong>Express Delivery</strong> · Aracruz, ES · sua loja, seu cliente, seu pagamento. Entrega pela Express Entregas ou retirada no local.";
  }
}
let helpSession;
function syncStoreHelp() {
  const box = $("#store-help");
  const session = dash;
  box.hidden = dash.mode !== "real" || dash.adminOnly || dash.section !== "pedidos";
  if (helpSession !== dash || dash.mode !== "real" || dash.adminOnly) {
    box.replaceChildren();
    helpSession = null;
  }
  if (!box.hidden && !helpSession) {
    helpSession = dash;
    window.DeliverySupport.mount(box,callShop,{active:()=>session===dash && dash.mode==="real"});
  }
}

function renderDashboard() {
  if (dash.mode !== "real" || dash.adminOnly) dashPanel("mesas")?.replaceChildren();
  if (dash.mode !== "real" || dash.adminOnly) dashPanel("equipe")?.replaceChildren();
  if (dash.mode !== "real" || dash.adminOnly) dashPanel("financeiro")?.replaceChildren();
  if (dash.mode !== "real" || dash.adminOnly) dashPanel("estoque")?.replaceChildren();
  if (dash.mode !== "real") dashPanel("assinaturas")?.replaceChildren();
  syncCustomerPreview();
  syncModeChrome();
  const visible = visibleDashSections().map(([id]) => id);
  const adminParams = new URLSearchParams(location.search);
  const adminDeep = adminParams.get("admin");
  const adminEmbed = adminParams.get("adminEmbed") === "1";
  if (adminEmbed) document.body.classList.add("admin-embed");
  if (dash.mode === "real" && dash.isAdmin && !adminEmbed &&
      window.self === window.top && !window.Capacitor?.isNativePlatform?.() &&
      (dash.adminOnly ||
       ["aprovacoes","assinaturas","operacao","atendimento"].includes(adminDeep))) {
    location.replace("/admin/#" + (adminDeep === "assinaturas" ? "planos"
      : adminDeep === "atendimento" ? "suporte" : "lojas"));
    return;
  }
  if (dash.mode === "real" && dash.isAdmin && !dash.adminDeepApplied &&
      ["aprovacoes","assinaturas","operacao","atendimento"].includes(adminDeep)) {
    dash.adminDeepApplied = true;
    dash.section = adminDeep === "assinaturas" ? "assinaturas" : "aprovacoes";
    if (adminDeep === "operacao" || adminDeep === "atendimento") {
      setTimeout(() => {
        const target = adminDeep === "operacao"
          ? dashPanel("aprovacoes")?.querySelector(".ops-report")
          : dashPanel("aprovacoes")?.querySelector("#admin-store-list");
        target?.scrollIntoView({ block: "start" });
      }, 600);
    }
  }
  if (!visible.includes(dash.section)) {
    dash.section = dash.adminOnly ? "aprovacoes" : "pedidos";
  }
  renderDashHeader(); renderDashAuth(); renderDashAlert(); renderDashExpressLink(); renderDashNav(); syncMerchantPreview(); renderDashboardStoreButton();
  loadTrialNotice();
  DASH_SECTIONS.forEach(([name]) => {
    dashPanel(name).hidden = name !== dash.section || !visible.includes(name);
    if (visible.includes(name)) renderSection(name);
  });
  syncStoreHelp();
  if (adminEmbed && dash.mode === "real" && dash.isAdmin) {
    document.documentElement.classList.add("admin-embed-ready");
    parent.postMessage({ type: "express-admin-embed-ready" }, location.origin);
  }
}
function setDashSection(name) {
  if (name === "pedidos" && dash.courierAccount?.state !== "loading" &&
      Date.now() - (dash.courierAccount?.at || 0) > 30000) loadCourierAccount();
  if (name === "assinaturas") dash.adminFinance = null;
  if (dash.operation && name !== "pedidos") setOperation(false);
  dash.section = name;
  renderDashAlert();
  renderDashNav();
  DASH_SECTIONS.forEach(([section]) => { dashPanel(section).hidden = section !== name; });
  syncStoreHelp();
  renderSection(name);
  window.scrollTo({ top: 0 });
}

/* ---------- Ações do dashboard (delegação) ---------- */
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); }
  catch { toast(text); }
}
async function shareStoreLink() {
  const link = dashStoreLink();
  if (!link) { toast("Defina o endereço da loja na aba Loja antes de compartilhar."); return; }
  if (navigator.share) {
    try {
      await navigator.share({ title: dash.store.name || "Minha loja",
        text: `Peça pelo link da ${dash.store.name || "loja"} e pague direto para a loja:`, url: link });
      return;
    } catch { /* usuário cancelou ou sem suporte: cai para copiar */ }
  }
  copyText(link, isDemoDash() ? "Link de exemplo copiado." : "Link da loja copiado.");
}

async function loadAdminStores(more = false) {
  if (!(dash.mode === "real" && dash.isAdmin) || !callShop) return false;
  const session = dash;
  const request = session.adminRequest = {};
  if (!more) { dash.adminFinance = null; dash.opsFailed = null; }
  dash.adminLoading = true; dash.adminError = null;
  renderSection("aprovacoes");
  try {
    const result = await callShop("listStoreApprovals",
      { approvalStatuses: ["pending", "approved", "blocked"], ...(more ? {after:session.adminNext} : {}) });
    if (session !== dash || request !== dash.adminRequest) return false;
    dash.adminNext = result.next;
    dash.adminSummary = result?.summary;
    const combined = [...(more ? session.adminStores : []), ...(result.stores || [])];
    dash.adminStores = [...new Map(combined.map(store => [store.storeUid, store])).values()];
    const approved = new Map(dash.adminStores.filter(s => s.approvalStatus === "approved")
      .map(s => [s.storeUid,s]));
    for (const [id,item] of dash.opsWatch || []) {
      if (!approved.has(id)) {
        dash.opsWatch.delete(id);
        logWatch(item, ["Acompanhamento encerrado · loja fora da lista aprovada carregada"]);
      } else item.name = approved.get(id).name || approved.get(id).slug;
    }
    for (const [id] of dash.opsReports || []) {
      if (!approved.has(id) || (!more && !dash.opsWatch?.has(id))) dash.opsReports.delete(id);
    }
    return true;
  } catch (error) {
    if (session !== dash || request !== dash.adminRequest) return false;
    console.warn("listStoreApprovals:", error?.code || error);
    dash.adminStores = []; dash.adminNext = dash.adminSummary = null;
    dash.opsReports = dash.opsWatch = null;
    dash.watchLog = [];
    dash.adminError = /permission-denied/.test(error?.code || "")
      ? "Esta conta não tem permissão de administrador para gerenciar lojas."
      : (error?.message || "Não foi possível buscar as lojas agora.");
    return false;
  } finally {
    if (session === dash && request === dash.adminRequest) {
      dash.adminLoading = false;
      renderDashNav(); renderSection("aprovacoes");
    }
  }
}

let screenLease;
document.addEventListener("change", event => {
  if (event.target.id !== "orders-state") return;
  dash.orderFilter = event.target.value;
  dash.expandedOrders.clear();
  renderSection("pedidos");
  $("#orders-state")?.focus({preventScroll:true});
});
async function setOperation(active) {
  if (!active && dash.operation && document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  dash.operation = active;
  if (active) $("#dash-auth").before($("#desk-inbox"));
  else $("#view-lojista .dash-head-actions").prepend($("#desk-inbox"));
  $("#view-lojista").classList.toggle("operating",active);
  if (screenLease) await screenLease.release().catch(()=>{});
  screenLease = null;
  renderPedidos();
  if (active) window.scrollTo(0,0);
  if (active && navigator.wakeLock && !document.hidden) {
    try { screenLease = await navigator.wakeLock.request("screen"); }
    catch { toast("Modo operação ativo. O aparelho pode bloquear a tela."); }
  }
}
function orderState(o) {
  return OrderDesk.inspect(o,{prepMinutes:dash.store.prepMinutes,...dash.store.settings});
}
function alertAllowed(o) {
  const settings = dash.store.settings || {};
  if (o.status === "awaiting_confirmation") return settings.notifyPix !== false;
  if (o.delivery?.done || o.status === "completed" || o.delivery?.arrivalPhase === "to-pickup") return settings.notifyDelivery !== false;
  return settings.notifyNewOrder !== false;
}
function renderInbox() {
  const box = $("#desk-inbox");
  box.hidden = !!dash.adminOnly || !dash.store.slug;
  if (box.hidden) { box.innerHTML = ""; return; }
  const alerts = dash.orders.map(o=>({o,state:orderState(o)})).filter(row=>row.state.priority)
    .sort((a,b)=>b.state.priority-a.state.priority || b.state.minutes-a.state.minutes);
  const history = (dash.alertLog || []).filter(e=>dash.orders.some(o=>o.id===e.id));
  box.innerHTML = `<button type="button" class="desk-bell" data-action="desk-alerts" aria-expanded="${!!dash.inboxOpen}">
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 10a7 7 0 1 1 14 0v5l2 3H3l2-3zM10 21h4"/></svg>
    ${alerts.length ? alerts.length + " pendência" + (alerts.length === 1 ? "" : "s") : "Avisos"}
    <span>${dash.offline ? "Sem atualização" : dash.inboxOpen ? "Fechar" : "Ver avisos"}</span></button>
    ${dash.inboxOpen ? `<div class="desk-notices">
    ${alerts.map(({o,state})=>`<button data-action="desk-go" data-id="${esc(o.id)}">#${esc(o.code)} · ${esc(state.message)} · ${state.minutes} min</button>`).join("") || "Sem pendências."}
    <strong>Últimos avisos desta sessão</strong>
    ${history.map(e=>`<button data-action="desk-go" data-id="${esc(e.id)}">${fmtDateTime(e.at)} · ${esc(e.text)}</button>`).join("") || "Nenhum aviso novo."}</div>` : ""}`;
}
function notifyNewOrders(orders) {
  const current = new Map();
  const messages = [];
  for (const o of orders) {
    const state = orderState(o);
    const previous = shopKnownOrderIds?.get(o.id);
    const done = !!o.delivery?.done || o.status === "completed";
    const reminder = OrderDesk.reminder(state,previous,Date.now());
    current.set(o.id,{...state,done,...reminder});
    if (!shopKnownOrderIds || !alertAllowed(o)) continue;
    let message = "";
    if (previous && done && !previous.done) message = Modo.isPickupOrder(o) ? "Retirada concluída" : "Entrega concluída";
    else if (!previous && !["history","repasse"].includes(state.group)) message = "Novo pedido";
    else if (state.priority && (state.key !== previous?.key || state.priority > previous?.priority)) message = state.message;
    else if (reminder.repeat && !silencedOrders.has(state.key))
      message = (reminder.escalated ? "Prioridade máxima · " : "Lembrete · ") + state.message;
    if (!message) continue;
    const text = "#" + o.code + " · " + message;
    messages.push(text);
    (dash.alertLog ||= []).unshift({id:o.id,at:Date.now(),text});
    dash.alertLog.length = Math.min(40,dash.alertLog.length);
  }
  if (messages.length) toast(messages.length === 1 ? messages[0] : messages.length + " novos avisos de pedidos.");
  shopKnownOrderIds = current;
  updateSoundAlert();
}
let soundCtx = null, soundTimer = null;
const silencedOrders = new Set();
function soundEnabled() {
  return dash?.store?.settings?.soundAlert !== false;
}
function alertingOrders() {
  return (dash?.orders || []).filter(o => {
    const state = orderState(o);
    return alertAllowed(o) && (state.group === "new" || state.priority >= 2) &&
      !silencedOrders.has(state.key);
  });
}
function beep() {
  if (!soundCtx) return;
  const now = soundCtx.currentTime;
  [880, 1174].forEach((freq, i) => {
    const osc = soundCtx.createOscillator(), gain = soundCtx.createGain();
    osc.type = "sine"; osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + i * 0.22);
    gain.gain.exponentialRampToValueAtTime(0.35, now + i * 0.22 + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 0.2);
    osc.connect(gain).connect(soundCtx.destination);
    osc.start(now + i * 0.22); osc.stop(now + i * 0.22 + 0.22);
  });
}
async function enableSound(test = false) {
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) { toast("Este navegador não suporta alerta sonoro."); return false; }
  if (!soundCtx) soundCtx = new AudioCtor();
  await soundCtx.resume().catch(() => {});
  if (test) beep();
  updateSoundAlert();
  return soundCtx.state === "running";
}
function updateSoundAlert() {
  const shouldRing = soundEnabled() && alertingOrders().length > 0;
  if (shouldRing && soundCtx && !soundTimer) {
    beep();
    soundTimer = setInterval(beep, 4000);
  } else if (!shouldRing && soundTimer) {
    clearInterval(soundTimer); soundTimer = null;
  }
}
/* Conta do motoboy no dashboard: leitura pontual das corridas da
 * própria loja (storeOrders/{uid}) ao abrir e ao atualizar manualmente
 * — sem polling novo. O pagamento continua no Entregas (Relatório →
 * Conta do motoboy por dia): lojista informa, motoboy confirma. */
/* Aviso único do teste gratuito: o servidor calcula término e fase; o
 * painel só mostra nos últimos sete dias (ou vencido), sem acumular. */
async function loadTrialNotice() {
  if (dash?.mode !== "real" || dash.adminOnly ||
      ["loading","ready"].includes(dash.trialNoticeState)) return;
  const owner = dash;
  owner.trialNoticeState = "loading";
  try {
    const fb = initFirebase();
    if (!fb?.callShop) throw new Error("indisponível");
    const result = await fb.callShop("mySubscription", {});
    if (dash !== owner) return;
    owner.trialNotice = result?.current?.trial || null;
    owner.trialNoticeState = "ready";
  } catch {
    if (dash !== owner) return;
    owner.trialNoticeState = "error";
  }
  renderDashAlert();
}
async function loadCourierAccount() {
  if (dash?.mode !== "real" || dash.adminOnly || !dash.user?.uid) return;
  const owner = dash;
  const request = {};
  owner.accountRequest = request;
  owner.courierAccount = {state:"loading"};
  const paint = () => {
    const slot = dashPanel("pedidos").querySelector("[data-account-slot]");
    if (slot) slot.innerHTML = courierAccountHtml();
  };
  paint();
  try {
    const fb = initFirebase();
    const payments = window.ExpressPayments;
    if (!fb?.db || !payments || !navigator.onLine) throw new Error("indisponível");
    const [snap, prefs] = await Promise.all([
      fb.get(fb.ref(fb.db, "storeOrders/" + owner.user.uid)),
      fb.get(fb.ref(fb.db, "pushPreferences/" + owner.user.uid + "/alerts")).catch(() => null)
    ]);
    if (dash !== owner || owner.accountRequest !== request) return;
    const orders = Object.values(snap.val() || {}).filter(Boolean);
    const at = Date.now();
    const groups = payments.accounts(orders,at)
      .filter(g => g.totals.openCount || g.totals.reportedCount)
      .map(({day,courierName,totals}) => ({day,courierName,totals}));
    owner.courierAccount = {state:"ready", at, groups,
      alerts:prefs ? prefs.val() !== false : null,
      summary:OrderDesk.courierAccount(orders, payments, at)};
  } catch {
    if (dash !== owner || owner.accountRequest !== request) return;
    owner.courierAccount = {state:"error"};
  }
  paint();
}
function courierAccountHtml() {
  if (dash.mode !== "real" || dash.adminOnly) return "";
  const link = "/entregas/#conta-motoboy";
  const account = dash.courierAccount;
  const refresh = '<button type="button" class="btn-ghost" data-action="account-refresh">Atualizar conta</button>';
  if (!account || account.state === "loading") {
    return '<div class="balance loading" role="status">Conferindo a conta dos motoboys…</div>';
  }
  if (account.state === "error" || !navigator.onLine) {
    return `<div class="balance" role="alert">Conta indisponível. Antes de pagar, confira os registros no Entregas.
      <div class="balance-actions">${refresh}<a href="${link}">Abrir conta</a></div></div>`;
  }
  const s = account.summary;
  const waiting = s.reportedCount > 0;
  const open = s.openCount > 0;
  const hours = dash.store?.hours;
  const left = window.ExpressPayments.minutesToClose(hours);
  const level = window.ExpressPayments.reminderLevel(hours);
  const timing = left == null ? "Sem fechamento previsto neste turno"
    : level && left <= 0 ? "Horário de fechamento atingido"
    : level ? "Fechamento em " + left + " min" : "Fora da janela de lembretes";
  const title = open ? "Motoboys · falta informar" : waiting ? "⏳ Pagamento informado — aguardando confirmação" : "Motoboys · conta em dia";
  const status = open && (s.overdueCount || level) ? "urgent" : open ? "pending" : waiting ? "waiting" : "clear";
  const rides = n => n + (n === 1 ? " corrida" : " corridas");
  /* Sem nada em aberto, o que resta é só confirmação do motoboy:
   * o lojista já pagou/informou, então o card azul não pode pedir
   * pagamento de novo (Fabio, 2026-12-31; PR #158). */
  const stamp = new Date(account.at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",timeZone:"America/Sao_Paulo"});
  return `<section class="balance ${status}" aria-label="Conta dos motoboys">
    <div class="balance-head"><strong>${title}</strong>
      ${open ? `<b>${money(s.open)}</b>` : waiting ? `<b>${money(s.reported)}</b>` : ""}</div>
    ${open ? `<p>${rides(s.openCount)} sem registro de pagamento${s.overdueCount ? " · " + money(s.overdue) + " de dias anteriores" : ""}${level ? " · " + timing : ""}</p>` : ""}
    ${waiting ? `<p>${open ? money(s.reported) + " em " : ""}${rides(s.reportedCount)} aguardando confirmação do motoboy. ${open ? "O valor aguardando confirmação já foi informado." : "Nenhum valor em aberto para pagar. Você já informou o pagamento. Falta só o motoboy confirmar o recebimento no app."}</p>` : ""}
    <div class="balance-actions">
      ${open ? `<a class="balance-review" href="${link}">Conferir e informar</a>` : waiting ? `<a href="${link}">Ver conta</a>` : ""}
      <button type="button" data-action="account-details" aria-expanded="${!!dash.accountOpen}" aria-controls="account-details">${dash.accountOpen ? "Recolher" : "Detalhes e avisos"} ${dash.accountOpen ? "−" : "+"}</button>
    </div>
    <div id="account-details" ${dash.accountOpen ? "" : "hidden"}>
      <p>Consulta às ${stamp} (Brasília). Apenas entregas concluídas. Confira antes de transferir.</p>
      ${account.groups.map(g => `<div class="balance-line"><strong>${esc(g.courierName || "Motoboy")} · ${esc(g.day ? g.day.split("-").reverse().join("/") : "Sem data")}</strong>
        ${g.totals.openCount ? `<span>Sem registro · ${rides(g.totals.openCount)} · ${money(g.totals.open)}</span>` : ""}
        ${g.totals.reportedCount ? `<span>Informado · ${rides(g.totals.reportedCount)} · ${money(g.totals.reported)}</span>` : ""}</div>`).join("")}
      <p>Se já pagou por Pix ou dinheiro, registre no Express Entregas. Só o motoboy confirma o recebimento. Abrir a conta não transfere dinheiro.</p>
      <div class="balance-actions">${refresh}<a href="${link}">Ver conta no Entregas</a></div>
      ${reminderGuide(hours,timing,account.alerts)}
    </div></section>`;
}
function reminderGuide(hours,timing,alerts) {
  const configured = Object.values(hours || {}).some(h => h?.open && h.close);
  return `<div class="reminder-guide"><strong>Lembretes de pagamento</strong>
    <p>${configured ? esc(timing) : "Defina o horário de fechamento para programar os avisos."}</p>
    <p>O sistema verifica a cada 5 minutos se há entregas sem pagamento informado. As janelas começam 60, 30 e 15 minutos antes de fechar, no fechamento e depois, em intervalos de uma hora por até 6 horas. Horário de Brasília.</p>
    <p>${alerts === false ? "Alertas operacionais desativados na conta." : alerts === null ? "Não foi possível consultar a preferência de alertas." : "O recebimento depende da permissão e do dispositivo cadastrado."} Após informar o pagamento, a corrida sai dos próximos lembretes.</p>
    <div class="balance-actions"><button type="button" data-action="section" data-section="horarios">Editar horários</button>
      <a href="/entregas/#push-test">Notificações e som</a></div></div>`;
}
function soundBannerHtml() {
  if (!soundEnabled()) return "";
  const count = alertingOrders().length;
  if (!count) return !soundCtx && dash.mode === "real" ? '<button class="btn-soft" data-action="sound-test">Ativar som dos pedidos</button>' : "";
  return `<div class="dash-notice warn sound-banner"><p><strong>${count} ${count === 1 ? "alerta" : "alertas"}.</strong>
    ${soundCtx ? "Som ativo até atender ou silenciar." :
      "Som desativado."}</p>
    <div class="btn-row">
      ${soundCtx ? "" : `<button class="btn-soft" type="button" data-action="sound-test">Ativar alerta sonoro</button>`}
      <button class="btn-ghost" type="button" data-action="sound-silence-all">Silenciar por agora</button>
    </div></div>`;
}

/* Comanda para impressão do navegador: 80mm (térmica) ou A4. */
function printOrder(order, format = "80mm") {
  const customer = order.customer || {};
  const itemsTotal = order.itemsTotalCents ??
    ((order.totalCents || 0) - (order.deliveryFeeCents || 0) + (order.discountCents || 0));
  const lines = (order.items || []).map((item) => `
    <div class="row"><span>${item.qty}× ${esc(item.name)}</span><span>${centsMoney(item.lineTotalCents)}</span></div>
    ${item.components?.length ? `<div class="sub">${esc(item.components.map((c) => `${c.qty}x ${c.name}`).join(", "))}</div>` : ""}
    ${item.promotionDiscountCents ? `<div class="sub">Promoção: − ${centsMoney(item.promotionDiscountCents)}</div>` : ""}
    ${orderItemOptionsText(item) ? `<div class="sub">${esc(orderItemOptionsText(item))}</div>` : ""}
    ${item.note ? `<div class="sub">Obs.: ${esc(item.note)}</div>` : ""}`).join("");
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
    <title>Comanda ${esc(order.code || "")}</title><style>
    @page { size: ${format === "a4" ? "A4" : "80mm auto"}; margin: ${format === "a4" ? "14mm" : "4mm"}; }
    body { font-family: Arial, sans-serif; color: #111; font-size: ${format === "a4" ? "14px" : "13px"};
      width: ${format === "a4" ? "auto" : "72mm"}; margin: 0 auto; }
    h1 { font-size: 18px; margin: 0 0 2px; text-align: center; }
    .center { text-align: center; } .row { display: flex; justify-content: space-between; gap: 8px; }
    .sub { font-size: 12px; color: #333; margin: 1px 0 4px 10px; }
    hr { border: 0; border-top: 1px dashed #555; margin: 8px 0; }
    .grand { font-size: 17px; font-weight: bold; }
    </style></head><body>
    <h1>${esc(dash.store.name || "Loja")}</h1>
    <div class="center">Pedido <strong>${esc(order.code || order.id)}</strong><br>
    ${fmtDateTime(order.createdAt)}${order.scheduledFor ? `<br><strong>AGENDADO: ${fmtDateTime(order.scheduledFor)}</strong>` : ""}${order.origin && order.origin !== "direto" ? `<br>Origem: ${esc(Modo.originLabel(order.origin))}` : ""}</div>
    <hr><div><strong>Cliente:</strong> ${esc(customer.name || "—")}<br>
    <strong>WhatsApp:</strong> ${esc(customer.phone || "—")}<br>
    ${Modo.isPickupOrder(order)
      ? `<strong>RETIRADA NO LOCAL</strong>${order.pickupInstructions ? `<br>${esc(order.pickupInstructions)}` : ""}`
      : `<strong>Entrega:</strong> ${esc([customer.street, customer.number, customer.complement].filter(Boolean).join(", "))}<br>
    ${esc([order.neighborhood, order.zone].filter(Boolean).join(" · "))}
    ${customer.reference ? `<br>Referência: ${esc(customer.reference)}` : ""}`}
    <br><strong>Pagamento:</strong> ${esc(orderPaymentLine(order))}</div>
    <hr>${lines}<hr>
    <div class="row"><span>Produtos</span><span>${centsMoney(itemsTotal)}</span></div>
    ${order.promotionDiscountCents ? `<div class="row"><span>Promoções${order.promotionsApplied?.length ? ` (${esc(order.promotionsApplied.map((p) => p.name).join(", "))})` : ""}</span><span>− ${centsMoney(order.promotionDiscountCents)}</span></div>` : ""}
    ${(order.couponProductDiscountCents ?? order.discountCents) ? `<div class="row"><span>Desconto (cupom produtos)</span><span>− ${centsMoney(order.couponProductDiscountCents ?? order.discountCents)}</span></div>` : ""}
    ${order.loyalty ? `<div class="row"><span>${esc(loyaltyOrderLine(order))}</span><span>${order.loyalty.type === "gift" ? "grátis" : `− ${centsMoney(order.loyaltyDiscountCents || 0)}`}</span></div>` : ""}
    ${Modo.isPickupOrder(order)
      ? `<div class="row"><span>Retirada no local</span><span>Grátis</span></div>`
      : `<div class="row"><span>Entrega (cliente)</span><span>${order.deliveryFeeCents === 0 ? "Grátis" : centsMoney(order.deliveryFeeCents)}</span></div>
    ${order.couponDeliveryDiscountCents ? `<div class="row"><span>Cupom na entrega (loja)</span><span>− ${centsMoney(order.couponDeliveryDiscountCents)}</span></div>` : ""}
    <div class="row"><span>Motoboy: tabela (base)</span><span>${centsMoney(order.courierBaseFeeCents ?? order.courierFeeCents ?? order.deliveryFeeCents)}</span></div>
    ${order.courierExtraCents ? `<div class="row"><span>Extra repassado ao motoboy</span><span>+ ${centsMoney(order.courierExtraCents)}</span></div>` : ""}
    <div class="row"><span>Motoboy recebe (total)</span><span>${centsMoney(order.courierFeeCents ?? order.deliveryFeeCents)}</span></div>
    ${(order.deliveryAdjustmentCents ?? order.deliveryDiscountCents) ? `<div class="row"><span>${(order.deliveryAdjustmentCents ?? 0) < 0 ? "Diferença que fica com a loja" : "Desconto de entrega da loja"}</span><span>${centsMoney(Math.abs(order.deliveryAdjustmentCents ?? order.deliveryDiscountCents))}</span></div>` : ""}`}
    ${(order.paymentFeeCents ?? Modo.orderPayment(order).feeCents) ? `<div class="row"><span>Taxa de processamento (cliente)</span><span>${centsMoney(order.paymentFeeCents ?? Modo.orderPayment(order).feeCents)}</span></div>` : ""}
    ${Modo.orderPayment(order).storeFeeCostCents ? `<div class="row"><span>Custo estimado de processamento (loja)</span><span>${centsMoney(Modo.orderPayment(order).storeFeeCostCents)}</span></div>` : ""}
    ${Modo.orderPayment(order).method === "cash" && Modo.orderPayment(order).changeForCents ? `<div class="row"><span>Troco para / troco</span><span>${centsMoney(Modo.orderPayment(order).changeForCents)} / ${centsMoney(Modo.orderPayment(order).changeCents)}</span></div>` : ""}
    ${Modo.orderPayment(order).method !== "pix" && !Modo.paymentIsPaid(order) ? `<div class="row"><span>${Modo.orderPayment(order).collectBy === "courier" ? "Motoboy coleta do cliente" : "Receber do cliente"}</span><span>${centsMoney(order.totalCents)}</span></div>` : ""}
    <div class="row grand"><span>${Modo.orderPayment(order).method === "pix" ? "Total no Pix" : `Total · ${esc(Modo.orderPayment(order).label)}`}</span><span>${centsMoney(order.totalCents)}</span></div>
    ${order.notes ? `<hr><div><strong>Observação:</strong> ${esc(order.notes)}</div>` : ""}
    <hr><div class="center">Express Delivery · pagamento direto para a loja · entrega pela Express Entregas ou retirada no local</div>
    <script>window.onload = () => window.print();<\/script></body></html>`;
  const win = window.open("", "_blank", "width=420,height=640");
  if (!win) { toast("Permita janelas pop-up para imprimir a comanda."); return; }
  win.document.write(html); win.document.close();
}

function orderSyncHtml() {
  const last = ordersUpdatedAt ? " · última atualização às " +
    new Date(ordersUpdatedAt).toLocaleTimeString("pt-BR") : "";
  const stale = !ordersUpdatedAt || Date.now() - ordersUpdatedAt >= 45000;
  if (dash.offline || stale || !navigator.onLine) {
    const reason = !navigator.onLine ? "Sem conexão" : "Pedidos sem atualização";
    return `<p class="desk-time">${reason}${last}. Confira a conexão e toque em Atualizar.</p>`;
  }
  return `<p class="orders-live-note"><span class="orders-live-dot" aria-hidden="true"></span>
    <span title="Pedidos e status atualizam automaticamente a cada 15 segundos">Atualização a cada 15 s${last}.</span></p>`;
}

function checkOrderSync() {
  const box = $("#order-sync");
  if (!box || dash?.mode !== "real" || dash.adminOnly) return;
  const html = orderSyncHtml();
  if (box.innerHTML !== html) box.innerHTML = html;
}

async function readOrderList(options) {
  const result = await callShop("listOrders", options);
  if (!Array.isArray(result?.orders)) throw new Error("Lista de pedidos indisponível.");
  return result;
}

function startOrderPolling() {
  if (shopOrderPollTimer) return;
  const tick = () => {
    if (document.hidden) return;
    checkOrderSync();
    if (dash?.opsWatch?.size) pollWatches();
    if (dash?.mode === "demo" && dash.section === "pedidos") renderPedidos();
    if (dash?.mode === "real" && !dash.adminOnly &&
        !Modo.slugFromUrl(location.search, location.pathname)) {
      refreshRealData(true).catch(() => {});
    }
  };
  shopOrderPollTimer = setInterval(tick, 15000);
  window.addEventListener("offline", () => {
    if (dash?.mode === "real" && !dash.adminOnly) dash.offline = true;
    checkOrderSync();
  });
  window.addEventListener("online", tick);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      tick();
      if (dash?.operation && navigator.wakeLock && (!screenLease || screenLease.released))
        navigator.wakeLock.request("screen").then(lease => {
          if (dash?.operation) screenLease = lease;
          else lease.release();
        }).catch(()=>{});
    }
  });
  window.addEventListener("focus", tick);
  const checkAccount = () => {
    if (!document.hidden && dash?.section === "pedidos" && dash.courierAccount?.state !== "loading" &&
        Date.now() - (dash.courierAccount?.at || 0) > 10000) loadCourierAccount();
  };
  window.addEventListener("pageshow", checkAccount);
  window.addEventListener("online", checkAccount);
  window.addEventListener("focus", checkAccount);
  document.addEventListener("visibilitychange", checkAccount);
}
let refreshSequence = 0;
async function refreshRealData(poll = false) {
  if (dash.initializing || (poll && (dash.busyOrder || dash.polling))) return;
  const owner = dash;
  const request = ++refreshSequence;
  if (dash.adminOnly) return loadAdminStores();
  if (poll) owner.polling = true;
  const [ordersResult, statsResult] = await Promise.allSettled([
    readOrderList({ includeActive: true, limit: dash.orderLimit || 50, includeStock:dash.products.some(p => p.stock?.enabled) }),
    poll ? null : callShop("dashboard", { days: dash.statsDays }),
  ]);
  if (poll) owner.polling = false;
  if (dash !== owner || request !== refreshSequence || owner.busyOrder && poll) return;
  dash.offline = ordersResult.status !== "fulfilled";
  if (ordersResult.status === "fulfilled") {
    const levels = new Map((ordersResult.value?.stockLevels || []).map(row => [row.id,row]));
    let changed = false;
    for (const p of dash.products) {
      const level = levels.get(p.id);
      if (level && level.revision > (p.stock?.revision || 0)) {
        p.stock = {...p.stock,...level};
        changed = true;
      }
    }
    if (changed) {
      renderDashAlert();
      if (dash.section === "estoque") dashPanel("estoque").firstElementChild?.dispatchEvent(new Event("stockchange"));
    }
    dash.orders = ordersResult.value?.orders || [];
    ordersUpdatedAt = Date.now();
    notifyNewOrders(dash.orders);
  }
  if (poll && ordersResult.status === "fulfilled" && !dash.statsRefreshing &&
      (!dash.statsAt || Date.now()-dash.statsAt >= 60000)) {
    dash.statsAt = Date.now();
    dash.statsRefreshing = true;
    callShop("dashboard",{days:dash.statsDays}).then(stats=>{
      if (dash !== owner || request !== refreshSequence || stats.period.days !== dash.statsDays) return;
      dash.stats = stats;
      renderSection("visao"); renderSection("relatorios");
    }).catch(()=>{}).finally(()=>{owner.statsRefreshing=false;});
  }
  if (!poll && statsResult.status === "fulfilled" && statsResult.value.period.days === dash.statsDays) dash.stats = statsResult.value;
  if (!poll) loadCourierAccount();
  renderDashNav(); renderDashboardStoreButton(); renderSection("pedidos");
  if (!poll) { renderSection("visao"); renderSection("relatorios"); }
  return ordersResult.status === "fulfilled";
}

const DEMO_ORDER_NEXT = {
  confirmPix: "confirmed", markPreparing: "preparing",
  markReady: "dispatched", callCourier: "dispatched", rejectOrder: "rejected",
  markPickedUp: "completed",
};
async function handleOrderAction(action, orderId, btn) {
  const order = dash.orders.find((o) => String(o.id) === String(orderId));
  if (!order) return;
  if (action === "confirmOnDeliveryPayment" && !window.confirm("Confira o recebimento e o retorno, quando aplicável. Confirmar o repasse de " + centsMoney(order.totalCents) + "?")) return;
  if (action === "confirmPix" && !window.confirm("Confira o Pix de " + centsMoney(order.totalCents) + " na conta da loja. Confirmar o recebimento do pedido " + order.code + "?")) return;
  let reason = "";
  if (action === "rejectOrder") {
    const paid = ["confirmed", "preparing", "ready"].includes(order.status) &&
      Modo.orderPayment(order).method === "pix";
    reason = window.prompt(paid
      ? "Este pedido já teve o Pix confirmado: ao recusar, devolva o valor ao cliente pelo seu banco. Motivo da recusa (o cliente recebe esse aviso):"
      : "Motivo da recusa (o cliente recebe esse aviso):",
      "Não conseguimos atender agora.");
    if (reason === null) return;
  }
  if (isDemoDash()) {
    if (action === "markReady" && Modo.isPickupOrder(order)) {
      order.status = "ready";
      demoToast("Pedido pronto para retirada: o cliente é avisado (exemplo).");
    } else if (action === "confirmOnDeliveryPayment") {
      order.payment = { ...Modo.orderPayment(order), status: "paid" };
      demoToast(`Recebimento confirmado no pedido ${order.code}.`);
    } else {
      order.status = DEMO_ORDER_NEXT[action] || order.status;
      if (action === "markPickedUp" && order.payment) {
        order.payment = { ...order.payment, status: "confirmed" };
      }
      if (action === "rejectOrder") order.rejectReason = reason;
      if (action === "markReady" || action === "callCourier") {
        order.delivery = { orderCode: "EXP-EXEMPLO", status: "open", picked: false, done: false };
        demoToast("Motoboy chamado: oferta enviada aos motoboys online.");
      } else {
        demoToast(`Pedido ${order.code}: ${Modo.orderStatusMeta(order).label}.`);
      }
    }
    updateSoundAlert();
    renderDashNav(); renderSection("pedidos"); renderSection("visao");
    return;
  }
  btn.disabled = true;
  try {
    let updated;
    try {
      updated = await callShop(action,
        { orderId, ...(action === "rejectOrder" ? { reason } : {}) });
    } catch (error) {
      // Tarifa mudou desde o pedido: o lojista decide chamar mesmo assim.
      const feeChanged = !Modo.isPickupOrder(order) &&
        (action === "markReady" || action === "callCourier") &&
        /tarifa|taxa de entrega/i.test(String(error?.message || ""));
      const tooEarly = /cedo para/.test(String(error?.message || ""));
      if (tooEarly && window.confirm(`${error.message}\n\nFazer mesmo assim agora?`)) {
        updated = await callShop(action, { orderId, forceEarly: true });
      } else if (!feeChanged || !window.confirm(
        `${error.message}

Chamar o motoboy mesmo assim, pela tarifa atual?`)) throw error;
      updated = await callShop(action, { orderId, acceptFeeChange: true });
    }
    const updatedOrder = updated?.order || updated;
    if (updatedOrder?.id) {
      dash.orders = dash.orders.map((o) => (String(o.id) === String(updatedOrder.id) ? updatedOrder : o));
    }
    toast(action === "markReady" && Modo.isPickupOrder(order)
      ? "Pedido pronto para retirada."
      : action === "markPickedUp" ? "Pedido marcado como retirado."
      : action === "confirmOnDeliveryPayment" ? "Recebimento confirmado."
      : action === "markReady" || action === "callCourier"
        ? "Motoboy chamado pela Express." : `Pedido ${order.code} atualizado.`);
    renderDashNav(); renderSection("pedidos"); renderSection("visao");
    refreshRealData();
  } catch (error) {
    dashError(error, "Não foi possível atualizar o pedido.");
    btn.disabled = false;
    refreshRealData().catch(() => {});
  }
}

function openProductDraft(product) {
  dash.productDraft = product ? {
    id: product.id, categoryId: product.categoryId, name: product.name,
    description: product.description || "",
    priceInput: Modo.centsToInput(product.priceCents),
    primaryPhoto:product.primaryPhoto || "", gallery:product.gallery || [], photoUrl: product.photoUrl || "", available: product.available !== false,
    featured: product.featured === true, order: product.order || 0,
    optionGroups: structuredClone(product.optionGroups || []),
  } : {
    id: null, categoryId: dash.categories[0]?.id || "", name: "", description: "",
    priceInput: "", photoUrl: "", available: true, featured: false,
    order: dash.products.length, optionGroups: [],
  };
  renderSection("catalogo");
  $("#product-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function saveProductFromForm(form) {
  syncOptionsDraftFromDom();
  const data = new FormData(form);
  const name = String(data.get("name") || "").trim();
  const categoryId = String(data.get("categoryId") || "");
  const priceCents = Modo.parseMoneyToCents(data.get("price"));
  const photoUrl = String(data.get("photoUrl") || "").trim();
  if (!name) { toast("Informe o nome do produto."); return; }
  if (!categoryId) { toast("Crie uma categoria antes de salvar o produto."); return; }
  if (!(priceCents > 0)) { toast("Informe um preço válido, ex.: 22,90."); return; }
  if (photoUrl && !Modo.isHttpsUrl(photoUrl) && !(isDemoDash() && /^data:image\//.test(photoUrl))) { toast("A foto precisa ser um endereço https ou enviada pelo botão."); return; }
  const groupsError = validateOptionGroups(dash.productDraft.optionGroups);
  if (groupsError) { toast(groupsError); return; }
  const payload = {
    ...(dash.productDraft.id ? { id: dash.productDraft.id } : {}),
    categoryId, name, description: String(data.get("description") || "").trim(),
    primaryPhoto:String(data.get("primaryPhoto") || ""),
    gallery:data.getAll("gallery").map(v=>v.trim()).filter(Boolean),
    priceCents, photoUrl, available: data.get("available") === "on",
    featured: data.get("featured") === "on",
    order: Math.max(0, parseInt(data.get("order"), 10) || 0),
    optionGroups: dash.productDraft.optionGroups,
  };
  if (isDemoDash()) {
    const id = payload.id || `demo-prod-${Date.now().toString(36)}`;
    const saved = { ...payload, id };
    dash.products = payload.id
      ? dash.products.map((p) => (String(p.id) === String(id) ? saved : p))
      : [...dash.products, saved];
    dash.productDraft = null;
    syncCustomerPreview(); renderSection("catalogo");
    demoToast(`Produto ${name} salvo. O cliente já vê na demonstração.`);
    return;
  }
  const saved = await callShop("saveProduct", payload);
  const product = { stock:dash.products.find(p => p.id === payload.id)?.stock, ...payload, ...(saved?.id ? saved : {}),
    id: saved?.id || payload.id, featured: saved?.featured ?? payload.featured };
  dash.products = payload.id
    ? dash.products.map((p) => (String(p.id) === String(product.id) ? product : p))
    : [...dash.products, product];
  dash.productDraft = null;
  syncCustomerPreview();
  renderSection("catalogo");
  toast(`Produto ${name} salvo.`);
}

async function quickSaveProduct(product, changes, msg) {
  const updated = { ...product, ...changes };
  if (isDemoDash()) {
    dash.products = dash.products.map((p) => (String(p.id) === String(product.id) ? updated : p));
    syncCustomerPreview(); renderSection("catalogo"); demoToast(msg);
    return;
  }
  try {
    await callShop("saveProduct", {
      id: updated.id, categoryId: updated.categoryId, name: updated.name,
      description: updated.description || "", priceCents: updated.priceCents,
      photoUrl: updated.photoUrl || "", available: updated.available !== false,
      featured: updated.featured === true, order: updated.order || 0,
      optionGroups: updated.optionGroups || [],
    });
    dash.products = dash.products.map((p) => (String(p.id) === String(product.id) ? updated : p));
    syncCustomerPreview();
    renderSection("catalogo"); toast(msg);
  } catch (error) {
    dashError(error); renderSection("catalogo");
  }
}

function openCouponDraft(coupon) {
  dash.couponDraft = coupon ? {
    id: coupon.id, code: coupon.code, type: coupon.type, scope: coupon.scope || "products",
    valueInput: coupon.type === "fixed" ? Modo.centsToInput(coupon.value) : String(coupon.value),
    minOrderInput: Modo.centsToInput(coupon.minOrderCents),
    startsAtInput: toLocalInput(coupon.startsAt), endsAtInput: toLocalInput(coupon.endsAt),
    firstOrderOnly:coupon.firstOrderOnly, maxUsesInput: coupon.maxUses ?? "", active: coupon.active !== false,
  } : { id: null, code: "", type: "percent", valueInput: "", minOrderInput: "",
    startsAtInput: "", endsAtInput: "", maxUsesInput: "", active: true };
  renderSection("cupons");
  $("#coupon-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function reloadMyStore() {
  const data = await callShop("myStore", {});
  applyMyStore(data);
}

const dashActions = {
  "ops-watch": toggleWatch,
  "watch-read": () => { for (const entry of dash.watchLog || []) entry.read = true; redrawOps(); },
  "ops-run": runOperations,
  "ops-reset": () => {
    if (dash.opsWatch?.size && !confirm("Encerrar o acompanhamento e limpar os avisos desta sessão?")) return;
    dash.opsReports = null; dash.opsFailed = null; dash.opsWatch = null; dash.watchLog = [];
    renderSection("aprovacoes");
  },
  "admin-more": () => loadAdminStores(true),
  "admin-plans": () => setDashSection("assinaturas"),
  "admin-finance": async btn => {
    if (!dash.isAdmin || dash.mode !== "real") return;
    const session = dash;
    btn.disabled = true;
    try {
      const data = await callShop("adminSubscriptions", {});
      if (session !== dash || dash.section !== "aprovacoes" || !btn.isConnected) return;
      dash.adminFinance = {
        month: data.period.split("-").reverse().join("/"),
        monthlyCents: data.monthlyCents, received: data.received,
        plans: data.stores.filter(s => s.planId).length,
        review: data.stores.filter(s => s.record?.due && !s.record.received &&
          data.period + "-" + String(s.record.due).padStart(2,"0") < data.today).length,
      };
      renderSection("aprovacoes");
    } finally { btn.disabled = false; }
  },
  "admin-help": btn => {
    if (!dash.isAdmin || dash.mode !== "real") return;
    const session = dash;
    const card = btn.closest(".approval-card");
    let box = card.querySelector(".admin-help");
    if (!box) {
      box = document.createElement("div");
      box.className = "admin-help";
      card.append(box);
      window.DeliverySupport.mount(box,callShop,{storeUid:btn.dataset.id,active:()=>dash===session && dash.isAdmin});
    }
    box.firstElementChild.open = !box.firstElementChild.open;
    if (box.firstElementChild.open) box.scrollIntoView({block:"nearest"});
  },
  "admin-sales": async btn => {
    if (!dash.isAdmin || dash.mode !== "real") return;
    btn.disabled = true;
    try {
      const data = await callShop("adminStoreSales", { storeUid: btn.dataset.id });
      if (!btn.isConnected) return;
      const card = btn.closest(".approval-card");
      const detail = card.querySelector(".sales-detail") || document.createElement("p");
      detail.className = "sales-detail merchant-tip";
      detail.textContent = `Últimos 30 dias · ${data.orders} pedidos, ${data.accepted} aceitos (${data.orders ? Math.round(100 * data.accepted / data.orders) + "%" : "sem pedidos"}). Total bruto dos aceitos com taxas: ${centsMoney(data.grossCents)}. ${data.pickup} retiradas e ${data.delivery} entregas.`;
      card.append(detail);
    } finally { btn.disabled = false; }
  },
  "campaign-stop": async () => {
    if (!confirm("Encerrar o destaque agora? O cupom continuará disponível.")) return;
    if (!isDemoDash()) await callShop("deliveryCampaign", { stop: true });
    dash.campaign = null;
    renderDivulgacao();
  },
  "image-remove": (btn) => handleImageRemove(btn),
  section: (btn) => setDashSection(btn.dataset.section),
  "view-customer": () => setView(false),
  "order-copy-code": (btn) => copyText(btn.dataset.code, "Código do pedido copiado."),
  "copy-link": () => {
    const link = dashStoreLink();
    if (!link) { toast("Defina o endereço da loja na aba Loja."); return; }
    copyText(link, isDemoDash() ? "Link de exemplo copiado." : "Link da loja copiado.");
  },
  "share-link": () => shareStoreLink(),
  "sign-out": async () => { $("#merchant-links").close(); await signOutDash(); },
  "open-login": () => showShopLogin(),
  "check-notifications": btn => checkShopPush(btn),
  "test-notifications": btn => checkShopPush(btn,true),
  "enable-notifications": async (btn) => {
    if (!("Notification" in window && "PushManager" in window && "serviceWorker" in navigator)) {
      toast("Abra em um navegador compatível ou instale o aplicativo na tela inicial."); return;
    }
    const session = dash;
    const box = btn.closest(".push-check");
    const output = box.querySelector('[role="status"]');
    for (const button of box.querySelectorAll("button")) button.disabled = true;
    try {
      if (await Notification.requestPermission() !== "granted") { output.textContent = "Permita notificações nas configurações do navegador e do aparelho."; return; }
      if (session !== dash || !btn.isConnected) return;
      const fb = initFirebase();
      const config = await window.ExpressFirebase.httpsCallable(fb.functions,"notificationTools")({action:"config"});
      const raw = config.data.vapidPublicKey.replace(/-/g,"+").replace(/_/g,"/");
      const key = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
      const reg = await shopWorker();
      const sub = await reg.pushManager.getSubscription() ||
        await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      if (session !== dash || !btn.isConnected) return;
      const deviceId = localStorage.getItem("shop-push-device") || newRequestId();
      localStorage.setItem("shop-push-device",deviceId);
      await shopDeviceCommand("registerWebDevice",{deviceId,endpoint:sub.endpoint,keys:sub.toJSON().keys,enable:true});
      await checkShopPush(btn);
    } catch {
      output.textContent = "Falha ao ativar. Confira a permissão, a conexão e o cadastro do aparelho.";
    } finally {
      for (const button of box.querySelectorAll("button")) button.disabled = false;
    }
  },
  "disable-notifications": async btn => {
    const box = btn.closest(".push-check");
    const output = box.querySelector('[role="status"]');
    for (const button of box.querySelectorAll("button")) button.disabled = true;
    try {
      await disconnectShopPush();
      output.textContent = "Avisos deste painel desativados neste navegador.";
    } catch {
      output.textContent = "Desativação não confirmada. Verifique o cadastro ou bloqueie os avisos no navegador.";
    } finally {
      for (const button of box.querySelectorAll("button")) button.disabled = false;
    }
  },
  "retry-real": () => { if (dash.user) loadRealDashboard(dash.user, true); },
  "admin-refresh": async (btn) => {
    btn.disabled = true;
    const ok = await loadAdminStores();
    toast(ok ? "Lista de aprovações atualizada." : "Não foi possível atualizar agora.");
  },
  "admin-filter": (btn) => { dash.adminFilter = btn.dataset.filter; renderSection("aprovacoes"); },
  "boost-request": async () => {
    const offer = dash.boostOffer;
    if (!offer || !confirm(`Solicitar anúncio por ${money(offer.priceCents/100)} durante ${offer.days} dia(s)? O pagamento será combinado com a equipe.`)) return;
    dash.boost = await callShop("manageBoost",{operation:"request",...offer});
    renderSection("divulgacao");
  },
  "boost-review": async btn => {
    const store = dash.adminStores.find(s=>s.storeUid===btn.dataset.id);
    const {days,priceCents,requestedAt} = store.boost;
    const operation = btn.dataset.op;
    if (!confirm(`${store.name} · ${days} dia(s) · ${money(priceCents/100)}. ${operation==="approve"?"Pagamento conferido? Iniciar agora?":"Recusar anúncio?"}`)) return;
    await callShop("manageBoost",{operation,storeUid:store.storeUid,requestedAt});
    await loadAdminStores();
  },
  "admin-pause": async (btn) => {
    const store = (dash.adminStores || []).find((s) => String(s.storeUid) === btn.dataset.id);
    const paused = btn.dataset.paused === "true";
    if (!window.confirm(`${paused ? "Pausar" : "Reabrir"} a loja ${store?.name || ""}?`)) return;
    btn.disabled = true;
    try {
      await callShop("adminSetStorePaused", { storeUid: btn.dataset.id, paused });
      toast(paused ? `Loja ${store?.name || ""} pausada.` : `Loja ${store?.name || ""} reaberta.`);
      await loadAdminStores();
      if (dash.user?.uid === btn.dataset.id && !dash.adminOnly) {
        await reloadMyStore().catch(() => {});
        renderDashboard();
      }
    } catch (error) {
      dashError(error, "Não foi possível alterar a pausa da loja agora.");
      btn.disabled = false;
    }
  },
  "admin-review": async (btn) => {
    const store = (dash.adminStores || []).find((s) => String(s.storeUid) === btn.dataset.id);
    const status = btn.dataset.status;
    const label = status === "approved" ? "Aprovar" : status === "blocked" ? "Bloquear" : "Voltar para pendente";
    if (!window.confirm(`${label} a loja ${store?.name || ""}${store?.slug ? ` (/${store.slug})` : ""}?`)) return;
    btn.disabled = true;
    try {
      await callShop("approveStore", { storeUid: btn.dataset.id, approvalStatus: status });
      toast(status === "approved"
        ? `Loja ${store?.name || ""} aprovada. O link já pode receber pedidos.`
        : status === "blocked" ? `Loja ${store?.name || ""} bloqueada.`
        : `Loja ${store?.name || ""} voltou para aguardando aprovação.`);
      await loadAdminStores();
      // Aprovou/bloqueou a própria loja: atualiza o aviso do dashboard.
      if (dash.user?.uid === btn.dataset.id && !dash.adminOnly) {
        await reloadMyStore().catch(() => {});
        renderDashboard();
      }
    } catch (error) {
      console.warn("approveStore:", error?.code || error);
      await loadAdminStores();
      const stillListed = (dash.adminStores || [])
        .some((s) => String(s.storeUid) === btn.dataset.id);
      toast(Modo.adminReviewErrorMessage(error, stillListed));
      btn.disabled = false;
    }
  },
  "sound-test": async () => {
    if (await enableSound(true)) toast("Alerta sonoro ativado neste aparelho.");
    else toast("Som indisponível. Confira a permissão do navegador.");
    renderSection("pedidos");
  },
  "sound-silence-all": () => {
    alertingOrders().forEach((o) => silencedOrders.add(orderState(o).key));
    updateSoundAlert(); renderSection("pedidos");
    toast("Alerta silenciado para os pedidos atuais.");
  },
  "order-silence": (btn) => {
    const order = dash.orders.find(o => o.id === btn.dataset.id);
    if (order) silencedOrders.add(orderState(order).key);
    updateSoundAlert(); renderSection("pedidos");
  },
  "order-print": (btn) => {
    const order = dash.orders.find((o) => String(o.id) === String(btn.dataset.id));
    if (order) printOrder(order, window.confirm("Imprimir em impressora térmica 80mm? Cancelar imprime em A4.") ? "80mm" : "a4");
  },
  "order-tracking": async (btn) => {
    const id = String(btn.dataset.id);
    dash.openTracking = dash.openTracking || new Set();
    dash.trackingByOrder = dash.trackingByOrder || {};
    if (dash.openTracking.has(id) && dash.trackingByOrder[id]) {
      dash.openTracking.delete(id);
      renderSection("pedidos");
      return;
    }
    dash.openTracking.add(id);
    renderSection("pedidos");
    if (isDemoDash() || dash.trackingByOrder[id]) return;
    btn.disabled = true;
    try {
      dash.trackingByOrder[id] = await callShop("trackingMessage", { orderId: id });
    } catch (error) {
      dashError(error, "Não foi possível gerar o link de rastreio.");
    } finally {
      renderSection("pedidos");
    }
  },
  "order-tracking-copy": (btn) => {
    const info = dash.trackingByOrder?.[String(btn.dataset.id)];
    const url = Modo.trackingUrlOf({ trackingUrl: info?.trackingUrl });
    if (url) copyText(url, "Link de rastreio copiado.");
  },
  "promo-copy": () => copyText(
    Modo.originLink(dash.store.slug, dash.promoOrigin || "instagram", location.origin),
    "Link de divulgação copiado."),
  "promo-copy-muse": () => copyText(
    Modo.museInstruction(dash.store.slug, dash.store.name, location.origin),
    "Instrução do Muse copiada. Envie para o cliente colar no Muse dele."),
  "promo-copy-origin": (btn) => copyText(
    Modo.originLink(dash.store.slug, btn.dataset.origin, location.origin),
    "Link de divulgação copiado."),
  "promo-share": async () => {
    const link = Modo.originLink(dash.store.slug, dash.promoOrigin || "instagram", location.origin);
    if (navigator.share) {
      try { await navigator.share({ title: dash.store.name, text: `Peça pelo link da ${dash.store.name}:`, url: link }); return; }
      catch { /* cancelou: copia */ }
    }
    copyText(link, "Link de divulgação copiado.");
  },
  "promo-download": () => {
    const link = Modo.originLink(dash.store.slug, dash.promoOrigin || "instagram", location.origin);
    const svg = window.LojaQr?.svg(link, 720);
    if (!svg) { toast("QR indisponível agora."); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    a.download = `qr-${dash.store.slug}-${dash.promoOrigin || "instagram"}.svg`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  },
  "promo-print": () => {
    const link = Modo.originLink(dash.store.slug, dash.promoOrigin || "instagram", location.origin);
    const svg = window.LojaQr?.svg(link, 420);
    const win = window.open("", "_blank", "width=520,height=680");
    if (!win || !svg) { toast("Permita pop-ups para imprimir o QR."); return; }
    win.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>QR ${esc(dash.store.name)}</title>
      <style>body{font-family:Arial,sans-serif;text-align:center;margin:24px}h1{font-size:26px}p{font-size:15px}</style></head>
      <body><h1>${esc(dash.store.name || "Minha loja")}</h1><p>Escaneie e peça pelo link da loja.<br>Pague direto para a loja.</p>
      ${svg}<p>${esc(link)}</p><script>window.onload=()=>window.print();<\/script></body></html>`);
    win.document.close();
  },
  "refresh-orders": async (btn) => {
    if (isDemoDash()) { demoToast("Pedidos atualizados."); renderSection("pedidos"); return; }
    btn.disabled = true;
    const ok = await refreshRealData();
    toast(ok ? "Pedidos atualizados." : "Não foi possível atualizar agora.");
  },
  "account-refresh": () => loadCourierAccount(),
  "account-jump": () => {
    $("#merchant-links").close();
    dash.accountOpen = true;
    setDashSection("pedidos");
    if (dash.courierAccount?.state !== "loading") loadCourierAccount();
    dashPanel("pedidos").querySelector("[data-account-slot]")?.scrollIntoView({block:"center"});
  },
  "account-details": btn => {
    dash.accountOpen = !dash.accountOpen;
    const slot = btn.closest("[data-account-slot]");
    slot.innerHTML = courierAccountHtml();
    slot.querySelector("[data-action=account-details]")?.focus({preventScroll:true});
  },
  "merchant-links": merchantLinks,
  "merchant-section": btn => {
    $("#merchant-links").close();
    setDashSection(btn.dataset.section);
  },
  "merchant-admin-anchor": btn => {
    $("#merchant-links").close();
    setDashSection("aprovacoes");
    const target = btn.dataset.anchor === "operacao"
      ? dashPanel("aprovacoes")?.querySelector(".ops-report")
      : dashPanel("aprovacoes")?.querySelector("#admin-store-list");
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  },
  "desk-fullscreen": () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
  "block-direct": async () => {
    if (!confirm("Bloquear o Pix direto para novos pedidos até revisão de segurança?")) return;
    await callShop("blockDirectPix",{});
    await loadRealDashboard(initFirebase().auth.currentUser,true);
  },
  "desk-mode": () => setOperation(!dash.operation),
  "desk-alerts": () => { dash.inboxOpen = !dash.inboxOpen; renderInbox(); },
  "desk-go": (btn) => {
    const order = dash.orders.find(o => o.id === btn.dataset.id);
    if (!order) return;
    dash.inboxOpen = false;
    dash.orderSearch = "";
    dash.orderFilter = OrderDesk.boardGroup(order, orderState(order));
    dash.expandedOrders = new Set([order.id]);
    setDashSection("pedidos");
    dashPanel("pedidos").querySelector('[data-ticket="' + CSS.escape(order.id) + '"]')?.scrollIntoView({block:"start"});
  },
  "reset-orders": () => {
    dash.orderSearch = "";
    dash.orderFilter = "active";
    dash.expandedOrders.clear();
    renderSection("pedidos");
  },
  "order-filter": (btn) => {
    if (btn.closest(".order-queues")) dash.orderSearch = "";
    dash.orderFilter = btn.dataset.filter; dash.expandedOrders.clear(); renderSection("pedidos"); },
  "order-view": (btn) => {
    dash.orderView = btn.dataset.view === "quadro" ? "quadro" : "grade";
    try { localStorage.setItem("express-delivery-pedidos-visao", dash.orderView); } catch {}
    renderSection("pedidos");
  },
  "orders-more": async () => {
    dash.orderLimit = Math.min(100, (dash.orderLimit || 50) + 50);
    await refreshRealData();
  },
  "order-toggle": (btn) => {
    const id = btn.dataset.id;
    if (dash.expandedOrders.has(id)) dash.expandedOrders.delete(id);
    else dash.expandedOrders = new Set([id]);
    renderSection("pedidos");
  },
  "order-action": async (btn) => {
    const owner = dash;
    if (owner.busyOrder) { toast("Aguarde a atualização do pedido."); return; }
    owner.busyOrder = true;
    try { await handleOrderAction(btn.dataset.orderAction,btn.dataset.id,btn); }
    finally { owner.busyOrder = false; updateSoundAlert(); }
  },
  "resume-store": async (btn) => {
    btn.disabled = true;
    try {
      if (isDemoDash()) {
        dash.store.paused = false; dash.store.pauseUntil = null;
        syncCustomerPreview(); demoToast("Loja reaberta para pedidos.");
      } else {
        if (dash.store.pauseUntil) await dashSaveStore({ pauseUntil: null }, "Pausa encerrada.");
        if (dash.store.paused) {
          await callShop("setPaused", { paused: false });
          dash.store.paused = false;
        }
        toast("Loja reaberta para pedidos.");
      }
      renderDashboard();
    } catch (error) { dashError(error); btn.disabled = false; }
  },
  "category-new": () => {
    dash.categoryDraft = { id: null, name: "", order: dash.categories.length, active: true };
    renderSection("catalogo");
  },
  "category-edit": (btn) => {
    const cat = dash.categories.find((c) => String(c.id) === btn.dataset.id);
    if (cat) dash.categoryDraft = { ...cat, active: cat.active !== false };
    renderSection("catalogo");
  },
  "category-cancel": () => { dash.categoryDraft = null; renderSection("catalogo"); },
  "category-delete": async (btn) => {
    const cat = dash.categories.find((c) => String(c.id) === btn.dataset.id);
    if (!cat || !window.confirm(`Excluir a categoria ${cat.name}?`)) return;
    try {
      if (isDemoDash()) {
        if (dash.products.some((p) => String(p.categoryId) === String(cat.id))) {
          toast("Mova ou exclua os produtos desta categoria antes."); return;
        }
        dash.categories = dash.categories.filter((c) => String(c.id) !== String(cat.id));
        syncCustomerPreview(); demoToast(`Categoria ${cat.name} excluída.`);
      } else {
        await callShop("deleteCategory", { id: cat.id });
        dash.categories = dash.categories.filter((c) => String(c.id) !== String(cat.id));
        syncCustomerPreview();
        toast(`Categoria ${cat.name} excluída.`);
      }
      renderSection("catalogo");
    } catch (error) { dashError(error); }
  },
  "product-new": () => {
    if (!dash.categories.length) { toast("Crie uma categoria antes do primeiro produto."); return; }
    openProductDraft(null);
  },
  "product-edit": (btn) => {
    const product = dash.products.find((p) => String(p.id) === btn.dataset.id);
    if (product) openProductDraft(product);
  },
  "product-cancel": () => { dash.productDraft = null; renderSection("catalogo"); },
  "product-delete": async (btn) => {
    const product = dash.products.find((p) => String(p.id) === btn.dataset.id);
    if (!product || !window.confirm(`Excluir ${product.name} do catálogo?`)) return;
    try {
      if (isDemoDash()) {
        dash.products = dash.products.filter((p) => String(p.id) !== String(product.id));
        syncCustomerPreview(); demoToast(`${product.name} excluído.`);
      } else {
        await callShop("deleteProduct", { id: product.id });
        dash.products = dash.products.filter((p) => String(p.id) !== String(product.id));
        syncCustomerPreview();
        toast(`${product.name} excluído.`);
      }
      dash.productDraft = null;
      renderSection("catalogo");
    } catch (error) { dashError(error); }
  },
  "reactivate-archived": async () => {
    if (isDemoDash()) { demoToast("Reativação disponível na loja real."); return; }
    try {
      const r = await callShop("reactivateArchived", {});
      toast(r.reactivated ? `${r.reactivated} produto(s) reativado(s).${r.remaining ? ` ${r.remaining} continua(m) arquivado(s) pelo limite do plano.` : ""}`
        : "Nenhum arquivado reativado: sem vaga no limite do plano.");
      applyMyStore(await callShop("myStore", {}));
      renderSection("catalogo");
    } catch (error) { dashError(error); }
  },
  "product-star": (btn) => {
    const product = dash.products.find((p) => String(p.id) === btn.dataset.id);
    if (product) quickSaveProduct(product, { featured: !product.featured },
      product.featured ? `${product.name} saiu do destaque.` : `${product.name} em destaque.`);
  },
  "group-add": () => {
    syncProductDraftFromDom();
    dash.productDraft.optionGroups.push({
      id: `grupo-${Date.now().toString(36)}`, name: "Novo grupo", min: 0, max: 1,
      options: [{ id: `opcao-${Date.now().toString(36)}`, name: "Nova opção", priceCents: 0, available: true }],
    });
    renderSection("catalogo");
  },
  "group-remove": (btn) => {
    syncProductDraftFromDom();
    dash.productDraft.optionGroups.splice(+btn.dataset.gi, 1);
    renderSection("catalogo");
  },
  "option-add": (btn) => {
    syncProductDraftFromDom();
    dash.productDraft.optionGroups[+btn.dataset.gi].options.push({
      id: `opcao-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: "Nova opção", priceCents: 0, available: true,
    });
    renderSection("catalogo");
  },
  "option-remove": (btn) => {
    syncProductDraftFromDom();
    dash.productDraft.optionGroups[+btn.dataset.gi].options.splice(+btn.dataset.oi, 1);
    renderSection("catalogo");
  },
  "import-sample": (btn) => {
    const kind = btn.dataset.kind;
    const rows = structuredClone(importSamplesDash[kind]);
    if (kind === "foto") {
      const acai = dash.products.find((p) => p.optionGroups?.length);
      if (acai) rows[0].optionGroups = structuredClone(acai.optionGroups);
    }
    dash.importDraft = { rows, errors: [],
      label: kind === "foto" ? "Prévia da leitura da foto (simulada)."
        : "Prévia da leitura do link (simulada)." };
    renderSection("catalogo");
  },
  "import-remove": (btn) => {
    syncImportDraftFromDom();
    dash.importDraft.rows.splice(+btn.dataset.i, 1);
    renderSection("catalogo");
  },
  "import-cancel": () => { dash.importDraft = null; renderSection("catalogo"); },
  "import-confirm": async (btn) => {
    syncImportDraftFromDom();
    const rows = dash.importDraft.rows;
    const seen = new Set(dash.products.map((p) => norm(p.name)));
    const problems = rows.filter((r) => !r.name || !(r.priceCents > 0) ||
      seen.has(norm(r.name)) || (seen.add(norm(r.name)), false));
    if (problems.length) {
      toast("Confira a prévia: há item sem nome, preço inválido ou produto duplicado. Nada foi importado.");
      return;
    }
    btn.disabled = true;
    try {
      if (isDemoDash()) {
        let created = 0;
        rows.forEach((row) => {
          let cat = dash.categories.find((c) => norm(c.name) === norm(row.category));
          if (!cat) {
            cat = { id: `demo-cat-${slugId(row.category, "outros")}-${Date.now().toString(36)}`,
              name: row.category || "Outros", order: dash.categories.length, active: true };
            dash.categories.push(cat); created += 1;
          }
          dash.products.push({ id: `demo-prod-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            categoryId: cat.id, name: row.name, description: row.description || "Item importado — edite a descrição.",
            priceCents: row.priceCents, photoUrl: "", available: true, featured: false,
            order: dash.products.length, optionGroups: row.optionGroups || [] });
        });
        dash.importDraft = null;
        syncCustomerPreview(); renderSection("catalogo");
        demoToast(`Cardápio importado: ${rows.length} produto(s)${created ? ` e ${created} categoria(s) nova(s)` : ""}.`);
      } else {
        const result = await callShop("importCatalog", { rows: rows.map((r) => ({
          name: r.name, category: r.category, priceCents: r.priceCents,
          ...(r.description ? { description: r.description } : {}),
          ...(r.optionGroups?.length ? { optionGroups: r.optionGroups } : {}),
        })) });
        dash.importDraft = null;
        await reloadMyStore();
        renderSection("catalogo"); renderSection("visao");
        toast(`Importação concluída: ${result?.imported ?? rows.length} produto(s)` +
          `${result?.categoriesCreated ? `, ${result.categoriesCreated} categoria(s) criada(s)` : ""}.`);
      }
    } catch (error) { dashError(error, "A importação não foi concluída."); btn.disabled = false; }
  },
  "copy-pix-test": () => copyText($("#pix-test-code")?.value || "", "Pix de teste copiado."),
  "mp-test": async (btn) => {
    btn.disabled = true;
    try {
      const result = await callShop("mercadoPagoTest", {});
      dash.pixTest = { amountCents: 1, receiverName: "Mercado Pago (automático)",
        brCode: result?.brCode || "" };
      renderSection("pix");
      toast("Teste automático de R$ 0,01 gerado. Pague com outra conta e veja confirmar sozinho.");
    } catch (error) { dashError(error, "Não foi possível gerar o teste no Mercado Pago."); btn.disabled = false; }
  },
  "mp-toggle": async (btn) => {
    btn.disabled = true;
    try {
      dash.mercadoPago = await callShop("setMercadoPagoEnabled",
        { enabled: !dash.mercadoPago?.enabled });
      renderSection("pix");
      toast(dash.mercadoPago.enabled ? "Pagamentos automáticos ativados." : "Pagamentos automáticos pausados. Dinheiro continua se estiver ativado.");
    } catch (error) { dashError(error, "Não foi possível alterar os pagamentos automáticos."); btn.disabled = false; }
  },
  "mp-disconnect": async (btn) => {
    if (!confirm("Desconectar o Mercado Pago? A loja deixa de receber pedidos novos, pois não há pagamento manual.")) return;
    btn.disabled = true;
    try {
      dash.mercadoPago = await callShop("disconnectMercadoPago", {});
      renderSection("pix");
      toast("Mercado Pago desconectado.");
    } catch (error) { dashError(error, "Não foi possível desconectar."); btn.disabled = false; }
  },
  "reload-zones": async (btn) => {
    btn.disabled = true;
    try {
      callShop = callShop || initFirebase()?.callShop;
      const result = await callShop("deliveryZones", {});
      dash.zones = result?.areas || [];
      if (isDemoDash() && !dash.store.areas.length && dash.zones.length) {
        dash.store.areas = [dash.zones[0].zone];
      }
      renderSection("entrega");
      toast(dash.zones.length ? "Regiões e taxas atualizadas do servidor." : "Taxas ainda indisponíveis.");
    } catch (error) { dashError(error, "Taxas indisponíveis agora."); btn.disabled = false; }
  },
  "coupon-new": () => openCouponDraft(null),
  "coupon-edit": (btn) => {
    const coupon = dash.coupons.find((c) => String(c.id) === btn.dataset.id);
    if (coupon) openCouponDraft(coupon);
  },
  "coupon-cancel": () => { dash.couponDraft = null; renderSection("cupons"); },
  "coupon-delete": async (btn) => {
    const coupon = dash.coupons.find((c) => String(c.id) === btn.dataset.id);
    if (!coupon || !window.confirm(`Excluir o cupom ${coupon.code}?`)) return;
    try {
      if (isDemoDash()) {
        dash.coupons = dash.coupons.filter((c) => String(c.id) !== String(coupon.id));
        demoToast(`Cupom ${coupon.code} excluído.`);
      } else {
        await callShop("deleteCoupon", { id: coupon.id });
        dash.coupons = dash.coupons.filter((c) => String(c.id) !== String(coupon.id));
        toast(`Cupom ${coupon.code} excluído.`);
      }
      renderSection("cupons");
    } catch (error) { dashError(error); }
  },
  "promotion-new": () => openPromotionDraft(null),
  "promotion-edit": (btn) => {
    const promo = (dash.promotions || []).find((c) => String(c.id) === btn.dataset.id);
    if (promo) openPromotionDraft(promo);
  },
  "promotion-cancel": () => { dash.promotionDraft = null; renderSection("promocoes"); },
  "promotion-delete": async (btn) => {
    const promo = (dash.promotions || []).find((c) => String(c.id) === btn.dataset.id);
    if (!promo || !window.confirm(`Excluir a promoção ${promo.name}?`)) return;
    try {
      if (isDemoDash()) {
        dash.promotions = dash.promotions.filter((c) => String(c.id) !== String(promo.id));
        syncCustomerPreview();
        demoToast(`Promoção ${promo.name} excluída.`);
      } else {
        await callShop("deletePromotion", { id: promo.id });
        dash.promotions = dash.promotions.filter((c) => String(c.id) !== String(promo.id));
        await reloadMyStore();
        toast(`Promoção ${promo.name} excluída.`);
      }
      renderSection("promocoes");
    } catch (error) { dashError(error); }
  },
  "customers-refresh": async () => { await loadCustomers(); },
  "report-days": async (btn) => {
    const owner = dash;
    const days = +btn.dataset.days;
    const request = owner.reportRequest = Symbol();
    try {
      const stats = isDemoDash() ? demoStats(days) : await callShop("dashboard", { days });
      if (owner !== dash || request !== owner.reportRequest) return;
      if (stats.period.days !== days) throw new Error("Período diferente do solicitado.");
      dash.statsDays = days;
      dash.stats = stats;
      renderSection("relatorios"); renderSection("visao");
    } catch (error) {
      if (owner === dash && request === owner.reportRequest) dashError(error, "Relatório indisponível agora.");
    }
  },
};

function syncImportDraftFromDom() {
  if (!dash.importDraft) return;
  dash.importDraft.rows.forEach((row, i) => {
    row.name = document.querySelector(`[data-import-name="${i}"]`)?.value.trim() || row.name;
    row.category = document.querySelector(`[data-import-cat="${i}"]`)?.value.trim() || row.category;
    row.priceCents = Modo.parseMoneyToCents(
      document.querySelector(`[data-import-price="${i}"]`)?.value) || 0;
  });
}

const dashForms = {
  campaign: async form => {
    const { code, segment } = Object.fromEntries(new FormData(form));
    if (!confirm(`Destacar ${code} para o grupo “${campaignSegments[segment]}” por até sete dias?`)) return;
    dash.campaign = isDemoDash() ? { code, segment, end: Date.now() + 604800000 } :
      (await callShop("deliveryCampaign", { code, segment })).campaign;
    renderDivulgacao();
  },
  store: async (form) => {
    const data = new FormData(form);
    const name = String(data.get("name") || "").trim();
    const slugRaw = String(data.get("slug") || "").trim();
    const slug = slugRaw ? Modo.normalizeSlug(slugRaw) : Modo.slugifyName(name);
    if (!name) { toast("Informe o nome da loja."); return; }
    if (!slug) { toast("Endereço da loja inválido ou reservado. Use letras, números e hífens."); return; }
    const logoUrl = String(data.get("logoUrl") || "").trim() || (isDemoDash() ? dash.store.logoUrl || "" : "");
    const coverUrl = String(data.get("coverUrl") || "").trim() || (isDemoDash() ? dash.store.coverUrl || "" : "");
    if (((logoUrl && !Modo.isHttpsUrl(logoUrl)) || (coverUrl && !Modo.isHttpsUrl(coverUrl))) && !isDemoDash()) {
      toast("Logo e capa precisam ser endereços https."); return;
    }
    const whatsapp = String(data.get("whatsapp") || "").replace(/\D/g, "");
    if (whatsapp && whatsapp.length < 10) { toast("Confira o WhatsApp com DDD."); return; }
    await dashSaveStore({
      name, slug, category: String(data.get("category") || "").trim(),
      description: String(data.get("description") || "").trim(),
      logoUrl, coverUrl, accent:String(data.get("accent")||""),spotlight:dash.highlights?.rotate === false ? undefined : data.has("spotlight"),
      pickupAddress: String(data.get("pickupAddress") || "").trim(),
      whatsapp, phone: String(data.get("phone") || "").replace(/\D/g, ""),
    }, "Loja salva.");
    renderDashboard();
  },
  "pause-temp": async (form) => {
    const minutes = parseInt(new FormData(form).get("minutes"), 10) || 60;
    await dashSaveStore({ pauseUntil: Modo.pauseUntilFrom(minutes) },
      `Loja pausada por ${minutes >= 60 ? `${minutes / 60} hora(s)` : `${minutes} minutos`}.`);
    renderDashboard();
  },
  hours: async (form) => {
    const rows = Modo.WEEK_ORDER;
    const formRows = rows.map((day) => {
      const row = form.querySelector(`[data-day="${day}"]`);
      return { day, closed: row.querySelector("[data-change=hours-closed]").checked,
        open: row.querySelector(`[name="open-${day}"]`).value,
        close: row.querySelector(`[name="close-${day}"]`).value };
    });
    const { hours, error } = Modo.rowsToHours(formRows);
    if (error) { toast(error); return; }
    const prepMinutes = Math.max(0, Math.min(240,
      parseInt(new FormData(form).get("prepMinutes"), 10) || 0));
    await dashSaveStore({ hours, prepMinutes }, "Horários salvos.");
    renderDashboard();
  },
  category: async (form) => {
    const data = new FormData(form);
    const name = String(data.get("name") || "").trim();
    if (!name) { toast("Informe o nome da categoria."); return; }
    const payload = { ...(dash.categoryDraft?.id ? { id: dash.categoryDraft.id } : {}),
      name, order: Math.max(0, parseInt(data.get("order"), 10) || 0),
      active: data.get("active") === "on" };
    if (isDemoDash()) {
      const id = payload.id || `demo-cat-${slugId(name, "cat")}-${Date.now().toString(36)}`;
      const saved = { ...payload, id };
      dash.categories = payload.id
        ? dash.categories.map((c) => (String(c.id) === String(id) ? saved : c))
        : [...dash.categories, saved];
      dash.categoryDraft = null;
      syncCustomerPreview(); renderSection("catalogo");
      demoToast(`Categoria ${name} salva.`);
      return;
    }
    const saved = await callShop("saveCategory", payload);
    const category = { ...payload, ...(saved?.id ? saved : {}), id: saved?.id || payload.id };
    dash.categories = payload.id
      ? dash.categories.map((c) => (String(c.id) === String(category.id) ? category : c))
      : [...dash.categories, category];
    dash.categoryDraft = null;
    syncCustomerPreview();
    renderSection("catalogo");
    toast(`Categoria ${name} salva.`);
  },
  product: (form) => saveProductFromForm(form),
  "import-csv": (form) => {
    const text = String(new FormData(form).get("csv") || "");
    const { rows, errors } = Modo.parseCsvCatalog(text);
    dash.importDraft = { rows: rows.map((r) => ({ ...r, optionGroups: null })),
      errors, label: "Prévia da planilha." };
    renderSection("catalogo");
    if (!rows.length) toast("Nenhum produto válido na planilha. Confira o formato.");
  },
  "mercado-pago": async (form) => {
    const data = new FormData(form);
    const accessToken = String(data.get("accessToken") || "").trim();
    const publicKey = String(data.get("publicKey") || "").trim();
    if (!accessToken && !dash.mercadoPago?.connected) {
      toast("Cole o Access Token do Mercado Pago."); return;
    }
    if (isDemoDash()) { demoToast("Na demonstração o Mercado Pago não é conectado de verdade."); return; }
    try {
      dash.mercadoPago = await callShop("connectMercadoPago",
        { accessToken, publicKey });
      await reloadMyStore().catch(() => {});
      renderSection("pix"); renderSection("visao");
      toast(dash.mercadoPago.cardReady
        ? "Mercado Pago conectado com Pix e cartão online."
        : "Mercado Pago conectado para Pix. Cadastre a Public Key para liberar cartão.");
    } catch (error) { dashError(error, "Não foi possível conectar o Mercado Pago."); }
  },
  "pickup-config": async (form) => {
    const data = new FormData(form);
    const { input, error } = Modo.buildPickupInput({
      enabled: data.get("pickupEnabled") === "on",
      instructions: data.get("pickupInstructions"),
      minutes: data.get("pickupMinutes"),
    });
    if (error) { pickupNote(form, error, true); return; }
    pickupNote(form, "Salvando retirada…");
    const fields = [...form.querySelectorAll("input, textarea")];
    fields.forEach(field => { field.disabled = true; });
    try {
      await dashSaveStore({ pickup: input },
        input.enabled ? "Retirada no local ativada." : "Retirada no local desativada.");
      renderDashboard();
    } catch (err) {
      if (!err.silent) pickupNote(form, Modo.cleanErrorMessage(err,
        "Não foi possível salvar a retirada. Tente novamente."), true);
    } finally {
      fields.forEach(field => { field.disabled = false; });
    }
  },
  "direct-start": async form => {
    const values = Object.fromEntries(new FormData(form));
    const {password,...input} = values;
    form.elements.password.value = "";
    input.disable = input.operation === "disable";
    if (!input.disable && (!input.key || input.key !== input.repeatKey)) return toast("Confira as duas chaves.");
    if (!confirm(input.disable ? "Desativar o Pix direto e voltar às opções configuradas?" :
      "Confira os dados do Pix direto\n"+input.receiverName+" · "+input.city+"\n"+input.key+"\nEnviar código?")) return;
    const fb = initFirebase();
    const owner = fb.auth.currentUser;
    const login = await fb.signInWithEmailAndPassword(fb.auth,owner.email,password);
    if (login.user.uid !== owner.uid) throw new Error("Conta alterada.");
    const {id} = await callShop("startDirectPix",input);
    const panel = dashPanel("pix");
    const next = panel.querySelector('[data-form="direct-confirm"]');
    next.dataset.id = id;
    next.hidden = false;
    form.reset();
    form.closest("details").open = false;
    next.elements.code.focus();
  },
  "direct-confirm": async form => {
    await callShop("confirmDirectPix",{id:form.dataset.id,code:form.elements.code.value});
    toast("Alteração confirmada.");
    await loadRealDashboard(initFirebase().auth.currentUser,true);
  },
  "payment-config": async (form) => {
    const data = new FormData(form);
    const rows = {};
    for (const method of Modo.PAYMENT_METHOD_IDS) {
      rows[method] = {
        enabled: data.get(`${method}-enabled`) === "on",
        percent: data.get(`${method}-percent`),
        fixed: data.get(`${method}-fixed`),
        feePayer: data.get(`${method}-feePayer`),
        releaseDays: data.get(`${method}-releaseDays`),
        maxInstallments: data.get(`${method}-maxInstallments`),
        installmentPercent: data.get(`${method}-installmentPercent`),
        returnPolicy: data.get(`${method}-returnPolicy`),
      };
    }
    const { input, error } = Modo.buildPaymentConfigInput(rows);
    if (error) { toast(error); return; }
    if (!dash.mercadoPago?.connected && !input.cash.enabled && !isDemoDash()) {
      toast("Configuração salva. Ative Dinheiro ou conecte o Mercado Pago para receber pedidos.");
    }
    if (input.credit.enabled && dash.mercadoPago?.connected &&
        !dash.mercadoPago?.cardReady && !isDemoDash()) {
      toast("Cartão ativado, mas falta a Public Key para aparecer ao cliente.");
    }
    await dashSaveStore({ paymentConfig: input },
      "Formas de pagamento salvas.");
    renderDashboard();
  },
  delivery: async (form) => {
    const data = new FormData(form);
    const areas = data.getAll("zone").map(String);
    if (!areas.length && !Modo.normalizePickup(dash.store.pickup).enabled) {
      toast("Escolha pelo menos uma região de entrega ou ative a retirada no local.");
      return;
    }
    const minOrderRaw = String(data.get("minOrder") || "").trim();
    const minOrderCents = minOrderRaw ? Modo.parseMoneyToCents(minOrderRaw) : 0;
    if (minOrderCents === null) { toast("Pedido mínimo inválido."); return; }
    const { input: deliveryDiscount, error: discountError } =
      Modo.buildDeliveryDiscountInput({
        type: data.get("deliveryDiscountType"),
        value: data.get("deliveryDiscountValue"),
        minOrder: data.get("deliveryDiscountMinOrder"),
        passExtraPercent: data.get("deliveryPassExtra"),
      });
    if (discountError) { toast(discountError); return; }
    await dashSaveStore({ areas, minOrderCents, deliveryDiscount }, "Entrega salva.");
    renderDashboard();
  },
  loyalty: async (form) => {
    const data = new FormData(form);
    const { input, error } = Modo.buildLoyaltyInput({
      enabled: data.get("loyaltyEnabled") === "on",
      ordersRequired: data.get("loyaltyOrdersRequired"),
      benefitType: data.get("loyaltyBenefitType"),
      value: data.get("loyaltyValue"),
      giftDescription: data.get("loyaltyGift"),
      benefitValidityDays: data.get("loyaltyValidityDays"),
      minOrder: data.get("loyaltyMinOrder"),
    });
    if (error) { toast(error); return; }
    await dashSaveStore({ loyalty: input }, "Fidelidade salva.");
    renderDashboard();
  },
  coupon: async (form) => {
    const data = new FormData(form);
    const { input, error } = Modo.buildCouponInput({
      id: dash.couponDraft?.id || null,
      code: data.get("code"), type: data.get("type"), value: data.get("value"),
      scope: data.get("scope"),
      minOrder: data.get("minOrder"), startsAt: data.get("startsAt"),
      endsAt: data.get("endsAt"), maxUses: data.get("maxUses"),
      active: data.get("active") === "on",
    });
    if (error) { toast(error); return; }
    input.firstOrderOnly = data.has("firstOrderOnly");
    if (isDemoDash()) {
      const id = input.id || `demo-cup-${Date.now().toString(36)}`;
      const saved = { ...input, id };
      dash.coupons = input.id
        ? dash.coupons.map((c) => (String(c.id) === String(id) ? saved : c))
        : [...dash.coupons, saved];
      dash.couponDraft = null;
      renderSection("cupons");
      demoToast(`Cupom ${input.code} salvo.`);
      return;
    }
    const result = await callShop("saveCoupon", input);
    if (Array.isArray(result?.coupons)) dash.coupons = result.coupons;
    else if (result?.id) {
      dash.coupons = input.id
        ? dash.coupons.map((c) => (String(c.id) === String(result.id) ? { ...input, ...result } : c))
        : [...dash.coupons, { ...input, ...result }];
    } else {
      await reloadMyStore();
    }
    dash.couponDraft = null;
    renderSection("cupons");
    toast(`Cupom ${input.code} salvo.`);
  },
  promotion: async (form) => {
    const data = new FormData(form);
    const items = dash.products
      .map((prod) => ({ productId: prod.id,
        qty: Number(data.get(`combo-qty-${prod.id}`)) || 0 }))
      .filter((i) => i.qty > 0);
    const { input, error } = Modo.buildPromotionInput({
      id: dash.promotionDraft?.id || null,
      type: data.get("type"), name: data.get("name"),
      description: data.get("description"),
      scope: data.get("scope"), productId: data.get("productId"),
      categoryId: data.get("categoryId"),
      valueType: data.get("valueType"), value: data.get("value"),
      buyQty: data.get("buyQty"), payQty: data.get("payQty"),
      price: data.get("price"), items,
      weekdays: data.getAll("weekday").map(Number),
      startTime: data.get("startTime"), endTime: data.get("endTime"),
      startsAt: data.get("startsAt"), endsAt: data.get("endsAt"),
      maxUses: data.get("maxUses"), active: data.get("active") === "on",
    });
    if (error) { toast(error); return; }
    if (isDemoDash()) {
      const id = input.id || `demo-promo-${Date.now().toString(36)}`;
      const originalPriceCents = input.type === "combo"
        ? input.items.reduce((sum, i) => sum + i.qty *
            (dash.products.find((prod) => String(prod.id) === String(i.productId))
              ?.priceCents || 0), 0) : null;
      const saved = { ...input, id,
        label: input.type === "combo" ? "Combo"
          : input.type === "buy_x_pay_y" ? `Leve ${input.buyQty} pague ${input.payQty}`
          : input.valueType === "percent" ? `${input.value}% OFF` : "Desconto",
        scheduleText: [input.weekdays.length
            ? input.weekdays.map((d) => WEEKDAY_SHORT[d].toLowerCase()).join(", ") : "",
          input.startTime ? `${input.startTime}–${input.endTime}` : ""]
          .filter(Boolean).join(" · ") || "todos os dias",
        ...(input.type === "combo" ? { originalPriceCents,
          savingsCents: Math.max(0, originalPriceCents - input.priceCents),
          available: true,
          items: input.items.map((i) => ({ ...i,
            name: dash.products.find((prod) =>
              String(prod.id) === String(i.productId))?.name || "Item",
            priceCents: dash.products.find((prod) =>
              String(prod.id) === String(i.productId))?.priceCents || 0 })) } : {}),
      };
      dash.promotions = input.id
        ? dash.promotions.map((c) => (String(c.id) === String(id) ? saved : c))
        : [...(dash.promotions || []), saved];
      dash.promotionDraft = null;
      syncCustomerPreview();
      renderSection("promocoes");
      demoToast(`Promoção ${input.name} salva.`);
      return;
    }
    const result = await callShop("savePromotion", input);
    if (result?.id) {
      dash.promotions = input.id
        ? dash.promotions.map((c) => (String(c.id) === String(result.id) ? result : c))
        : [...(dash.promotions || []), result];
    }
    dash.promotionDraft = null;
    await reloadMyStore();
    renderSection("promocoes");
    toast(`Promoção ${input.name} salva.`);
  },
  settings: async (form) => {
    const data = new FormData(form);
    const orderMinutes = Object.fromEntries(Object.keys(OrderDesk.defaults).map(key=>[key,Number(data.get("minute-"+key))]));
    if (orderMinutes.urgent < orderMinutes.reminder) { toast("O aviso urgente deve vir após o primeiro lembrete."); return; }
    await dashSaveStore({ settings: {
      orderMinutes,
      notifyNewOrder: data.get("notifyNewOrder") === "on",
      notifyPix: data.get("notifyPix") === "on",
      notifyDelivery: data.get("notifyDelivery") === "on",
      soundAlert: data.get("soundAlert") === "on",
    } }, "Notificações salvas.");
    updateSoundAlert();
    renderSection("config"); renderSection("pedidos");
  },
  scheduling: async (form) => {
    const data = new FormData(form);
    await dashSaveStore({
      schedulingEnabled: data.get("schedulingEnabled") === "on",
      scheduleLeadMinutes: Math.min(1440, Math.max(15,
        parseInt(data.get("scheduleLeadMinutes"), 10) || 60)),
      scheduleMaxDays: Math.min(30, Math.max(1,
        parseInt(data.get("scheduleMaxDays"), 10) || 7)),
    }, "Agendamento salvo.");
    renderSection("config");
  },
};

function bindDashboard() {
  const root = $("#view-lojista");
  root.addEventListener("input", event => {
    const form = event.target.closest('[data-form="pickup-config"]');
    if (!form) return;
    const enabled = form.elements.pickupEnabled.checked;
    const status = form.closest(".pickup-panel").querySelector("[data-pickup-status]");
    status.textContent = enabled ? "Ativada" : "Desativada";
    status.classList.toggle("ok", enabled);
    status.classList.toggle("warn", !enabled);
    const dirty = [...form.querySelectorAll("input, textarea")].some(field =>
      field.type === "checkbox" ? field.checked !== field.defaultChecked : field.value !== field.defaultValue);
    pickupNote(form, dirty ? "Alterações ainda não salvas." : "");
  });
  root.addEventListener("click", (event) => {
    const card = event.target.closest(".desk-main:not([inert])");
    if (card && !event.target.closest("button,a,input,label,select") && !window.getSelection()?.toString()) {
      card.querySelector('[data-action="order-toggle"]').click();
      return;
    }
    const btn = event.target.closest("[data-action]");
    if (!btn || btn.disabled) return;
    const handler = dashActions[btn.dataset.action];
    if (!handler) return;
    Promise.resolve(handler(btn)).catch((error) => dashError(error));
  });
  root.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-form]");
    if (!form) return;
    event.preventDefault();
    const handler = dashForms[form.dataset.form];
    if (!handler) return;
    const submit = form.querySelector("[type=submit]");
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    Promise.resolve(handler(form))
      .catch((error) => dashError(error))
      .finally(() => { if (submit?.isConnected) submit.disabled = false; });
  });
  root.addEventListener("change", async (event) => {
    const upload = event.target.closest("[data-image-upload]");
    if (upload) { await handleImageUpload(upload); return; }
    const promoOrigin = event.target.closest("[data-input=promo-origin]");
    if (promoOrigin) { dash.promoOrigin = promoOrigin.value; renderSection("divulgacao"); return; }
    const el = event.target.closest("[data-change]");
    if (!el) return;
    try {
      if (el.dataset.change === "store-open") {
        const paused = !el.checked;
        if (isDemoDash()) {
          dash.store.paused = paused;
          syncCustomerPreview();
          demoToast(paused ? "Loja pausada: clientes veem o aviso e não conseguem pedir."
            : "Loja reaberta para pedidos.");
        } else {
          await callShop("setPaused", { paused });
          dash.store.paused = paused;
          toast(paused ? "Loja pausada." : "Loja reaberta para pedidos.");
        }
        renderDashboard();
      } else if (el.dataset.change === "product-available") {
        const product = dash.products.find((p) => String(p.id) === el.dataset.id);
        if (product) await quickSaveProduct(product, { available: el.checked },
          `${product.name} ${el.checked ? "voltou ao cardápio" : "foi pausado no cardápio"}.`);
      } else if (el.dataset.change === "coupon-active") {
        const coupon = dash.coupons.find((c) => String(c.id) === el.dataset.id);
        if (!coupon) return;
        if (isDemoDash()) {
          coupon.active = el.checked;
          renderSection("cupons");
          demoToast(`Cupom ${coupon.code} ${el.checked ? "ativado" : "pausado"}.`);
        } else {
          await callShop("saveCoupon", { id: coupon.id, code: coupon.code, type: coupon.type,
            value: coupon.value, minOrderCents: coupon.minOrderCents || 0,
            startsAt: coupon.startsAt || null, endsAt: coupon.endsAt || null,
            maxUses: coupon.maxUses || null, active: el.checked });
          coupon.active = el.checked;
          renderSection("cupons");
          toast(`Cupom ${coupon.code} ${el.checked ? "ativado" : "pausado"}.`);
        }
      } else if (el.dataset.change === "promotion-type") {
        syncPromotionDraftFromDom(el.closest("form"));
        renderSection("promocoes");
      } else if (el.dataset.change === "promotion-active") {
        const promo = (dash.promotions || []).find((c) => String(c.id) === el.dataset.id);
        if (!promo) return;
        if (isDemoDash()) {
          promo.active = el.checked;
          syncCustomerPreview();
          renderSection("promocoes");
          demoToast(`Promoção ${promo.name} ${el.checked ? "ativada" : "pausada"}.`);
        } else {
          await callShop("savePromotion", { id: promo.id, active: el.checked });
          promo.active = el.checked;
          await reloadMyStore();
          renderSection("promocoes");
          toast(`Promoção ${promo.name} ${el.checked ? "ativada" : "pausada"}.`);
        }
      } else if (el.dataset.change === "hours-closed") {
        const row = el.closest(".hours-row");
        row.querySelectorAll("input[type=time]").forEach((input) => { input.disabled = el.checked; });
      } else if (el.dataset.change === "import-file") {
        const file = el.files?.[0];
        if (!file) return;
        const text = await file.text();
        const { rows, errors } = Modo.parseCsvCatalog(text);
        dash.importDraft = { rows: rows.map((r) => ({ ...r, optionGroups: null })),
          errors, label: `Prévia do arquivo ${file.name}.` };
        renderSection("catalogo");
        if (!rows.length) toast("Nenhum produto válido no arquivo. Confira o formato.");
      }
    } catch (error) {
      dashError(error);
      renderDashboard();
    }
  });
  root.addEventListener("input", (event) => {
    const adminSearch = event.target.closest("[data-input=admin-search]");
    if (adminSearch) {
      dash.adminSearch = adminSearch.value;
      const list = $("#admin-store-list");
      if (list) list.innerHTML = adminStoreListHtml();
      return;
    }
    const orderSearch = event.target.closest("[data-input=order-search]");
    if (orderSearch) {
      dash.orderSearch = orderSearch.value;
      const pos = orderSearch.selectionStart;
      renderSection("pedidos");
      const again = document.querySelector("[data-input=order-search]");
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
      return;
    }
    const search = event.target.closest("[data-input=product-search]");
    if (search) {
      dash.productSearch = search.value;
      const list = $("#catalog-list");
      if (list) list.innerHTML = catalogListHtml();
      return;
    }
    const imageInput = event.target.closest("[data-image-input]");
    if (imageInput) {
      const preview = imageInput.closest(".img-field")?.querySelector("[data-preview-for]");
      const value = imageInput.value.trim();
      if (preview && Modo.isHttpsUrl(value)) {
        if (preview.tagName === "IMG") preview.src = value;
        else {
          const img = document.createElement("img");
          img.src = value; img.alt = "Prévia da imagem";
          img.dataset.previewFor = imageInput.dataset.imageInput;
          if (imageInput.name === "coverUrl") img.className = "cover";
          preview.replaceWith(img);
        }
      }
    }
  });
}

/* Visão do cliente sincronizada com a situação da conta — a regra que
 * faltava: logado, o cliente vê a loja REAL do lojista (nome, logo,
 * capa, descrição e produtos do myStore) ou o estado vazio/checklist;
 * a loja de exemplo só aparece sem login e com escolha explícita da
 * demonstração. Link público (?loja=) é dono da própria tela. */
let previewIdentity = null;
/* Bloco "Horários e entrega": linhas limpas dentro do card, recolhido.
 * Antes era um parágrafo único com áreas, os sete dias e avisos
 * misturados — embolado e coberto pelo botão do chat. */
function storeInfoHtml({ areas = [], hours = null, note = "", store = null } = {}) {
  const sections = [];
  if (store) {
    if (store.rating !== undefined && !window.LojaAvaliacao?.ratingText(store.rating)) {
      sections.push("<p>Sem avaliações ainda</p>");
    }
    const loyaltyCfg = Modo.normalizeLoyalty(store.loyalty);
    if (loyaltyCfg.enabled) sections.push(
      `Fidelidade: <strong>a cada ${loyaltyCfg.ordersRequired === 1
        ? "pedido concluído" : loyaltyCfg.ordersRequired + " pedidos concluídos"}, ${esc(Modo.loyaltyBenefitLabel(loyaltyCfg, money))}</strong>`);
  }
  const hourRows = Modo.hoursGroupedRows(hours);
  if (hourRows.length) {
    sections.push(`<h3>Horários</h3><dl class="info-rows">${hourRows.map((r) =>
      `<div><dt>${esc(r.label)}</dt><dd>${esc(r.value)}</dd></div>`).join("")}</dl>`);
  }
  const areaRows = (areas || []).filter((a) => a && a.zone);
  if (areaRows.length) {
    sections.push(`<h3>Entrega</h3><dl class="info-rows">${areaRows.map((a) =>
      `<div><dt>${esc(a.zone)}</dt><dd>${a.deliveryFeeCents === 0 ? "Grátis" : money((a.deliveryFeeCents || 0) / 100)}</dd></div>`).join("")}</dl>`);
  }
  const pickup = store ? Modo.normalizePickup(store.pickup) : null;
  if (pickup?.enabled) {
    sections.push(`<h3>Retirada no local</h3><dl class="info-rows">
      <div><dt>Retirada</dt><dd>Sem taxa de entrega${pickup.minutes ? ` · pronto em ~${pickup.minutes} min` : ""}</dd></div>
      ${pickup.instructions ? `<div><dt>Instruções</dt><dd>${esc(pickup.instructions)}</dd></div>` : ""}
      </dl>`);
  }
  const paySummary = store ? Modo.paymentSummaryText(store) : "";
  if (paySummary) {
    const feeLines = Modo.enabledPaymentMethods(store)
      .filter((m) => m.feePercentBps || m.feeFixedCents)
      .map((m) => `<div><dt>${esc(m.label)}</dt><dd>${esc(m.feeText || Modo.paymentFeeText(m, money))}</dd></div>`)
      .join("");
    sections.push(`<h3>Pagamento</h3><dl class="info-rows">
      <div><dt>Formas aceitas</dt><dd>${esc(paySummary)}</dd></div>${feeLines}</dl>`);
  }
  if (note) sections.push(`<p class="info-note">${esc(note)}</p>`);
  return sections.join("");
}
function setStoreInfo(html) {
  const box = $("#store-info");
  if (!box) return;
  $("#store-info-body").innerHTML = html || "";
  box.hidden = !html;
  if (!html) box.open = false;
}
function setHeroCover(coverUrl) {
  const cover = document.querySelector(".hero-cover");
  if (!cover) return;
  if (Modo.isHttpsUrl(coverUrl) || /^data:image\//.test(coverUrl || "")) {
    cover.style.setProperty("--hero-cover-image",
      `url("${String(coverUrl).replace(/"/g, "")}")`);
    cover.classList.add("has-image");
  } else {
    cover.style.removeProperty("--hero-cover-image");
    cover.classList.remove("has-image");
  }
}
function renderCustomerHero({ name, sub, badge, badgeClosed, logoUrl = "",
    accent = "", coverUrl = "", factsHtml, infoHtml, howNote }) {
  $("#store-name").textContent = name;
  $("#store-sub").textContent = sub;
  const badgeEl = $("#store-status");
  badgeEl.textContent = badge;
  badgeEl.classList.toggle("closed", Boolean(badgeClosed));
  const logo = $("#store-logo");
  if (Modo.isHttpsUrl(logoUrl) || /^data:image\//.test(logoUrl || "")) {
    logo.innerHTML = `<img src="${esc(logoUrl)}" alt="">`;
  } else {
    logo.textContent = String(name || "LO").slice(0, 2).toUpperCase();
  }
  paintCatalog(accent);
  setHeroCover(coverUrl);
  if (factsHtml) $("#store-facts").innerHTML = factsHtml;
  if (infoHtml !== undefined) setStoreInfo(infoHtml);
  if (howNote !== undefined) $("#how-note").textContent = howNote;
}
/* Informações da loja em linhas limpas com ícone (pedido do Fabio,
 * 2026-12-24): fora de cards, como no exemplo — preparo, entrega
 * "a partir de R$ X" (valor real do servidor) e pagamento. */
const FACT_ICONS = {
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  bike: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17" r="3.2"/><circle cx="18.5" cy="17" r="3.2"/><path d="M5.5 17 9 10h4l2.5 7M13 10l2-3h2.5M9 10H6.5"/></svg>',
  pix: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3.5 20.5 12 12 20.5 3.5 12Z"/><path d="M8.2 8.2 12 12l3.8-3.8M8.2 15.8 12 12l3.8 3.8"/></svg>',
  bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1.2 12H6.2L5 8Z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.7l5.8-.8Z"/></svg>',
};
function factLine(icon, html) {
  return `<li><span class="fact-icon fact-${icon}" aria-hidden="true">${FACT_ICONS[icon]}</span><span class="fact-text">${html}</span></li>`;
}
function storeFactsHtml(store) {
  const fees = (store.areas || []).map((a) => a.deliveryFeeCents).filter(Number.isFinite);
  const facts = [];
  const metric = (label,value) => `<li class="store-metric"><span>${label}</span><strong>${esc(value)}</strong></li>`;
  if (store.prepMinutes) facts.push(metric("Preparo", store.prepMinutes + " min"));
  if (fees.length) {
    const fee = Math.min(...fees);
    const free = fees.every(f => f === 0);
    facts.push(metric(free ? "Entrega" : "Entrega desde", free ? "Grátis" : money(fee / 100)));
  }
  if (store.minOrderCents > 0) facts.push(metric("Mínimo", money(store.minOrderCents / 100)));
  const rating = window.LojaAvaliacao?.ratingText(store.rating);
  const pickup = Modo.normalizePickup(store.pickup);
  const badges = [rating && "★ " + rating, pickup.enabled && "Retirada grátis"].filter(Boolean);
  if (badges.length) facts.push(`<li class="store-badges">${esc(badges.join("  ·  "))}</li>`);
  const promo = Modo.deliveryDiscountLabel(store.deliveryDiscount, money);
  if (promo) facts.push(`<li class="store-badges">${esc(promo)}</li>`);
  return facts.join("");
}
const demoFactsHtml = () => [
  factLine("clock", "Tempo estimado: <strong>30–45 min</strong>"),
  factLine("bike", 'Entrega na sede*: <strong id="hero-delivery-fee">…</strong>'),
  ...(Modo.normalizePickup(dash?.store?.pickup).enabled
    ? [factLine("bag", `Retirada no local: <strong>sem taxa · ~${Modo.normalizePickup(dash.store.pickup).minutes || 20} min (exemplo)</strong>`)] : []),
  factLine("pix", `Pagamento: <strong>${esc(Modo.paymentSummaryText(dash?.store || {}) || "direto para a loja")} (exemplo)</strong>`),
].join("");
const EMPTY_FACTS_HTML = factLine("pix", "Pagamento: <strong>direto para a loja</strong>");

function syncCustomerPreview() {
  if (!dash) return;
  const publicSlug = Modo.slugFromUrl(location.search, location.pathname);
  // Link público manda na tela; a única exceção é a degradação
  // identificada para a demonstração quando o serviço está fora do ar.
  const publicDemoFallback = Boolean(publicSlug && shopDemoChosen &&
    dash.mode === "demo");
  syncMerchantPreview();
  if (publicSlug && !publicDemoFallback) return;
  const kind = publicDemoFallback ? "demo" : Modo.customerPreviewKind({
    dashMode: dash.mode, demoChosen: shopDemoChosen,
    hasStorefront: dash.hasStorefront, adminOnly: dash.adminOnly,
  });
  // Trocar de conta/situação limpa sacola e busca: item de exemplo ou de
  // outra loja nunca vaza para a prévia atual.
  const identity = `${kind}:${dash.user?.uid || ""}:${dash.store?.slug || ""}`;
  if (identity !== previewIdentity) {
    previewIdentity = identity;
    cart = []; activeCat = "Tudo";
    const search = $("#search"); if (search) search.value = "";
    closeSheet();
  }
  $("#muse-box").hidden = true;
  const reviewsBox = $("#store-reviews");
  if (reviewsBox) { reviewsBox.hidden = true; reviewsBox.innerHTML = ""; }
  if (window.ExpressLojaChat) window.ExpressLojaChat.setStore(null);

  if (kind === "demo") {
    mode = "demo"; realStore = null;
    showNotice("");
    const catName = new Map(dash.categories.map((c) => [String(c.id), c.name]));
    products = dash.products
      .filter((p) => dash.categories.find((c) => String(c.id) === String(p.categoryId))?.active !== false)
      .map((p) => ({
        dashId: p.id, categoryId: p.categoryId,
        id: /^demo-prod-\d+$/.test(p.id) ? Number(p.id.slice(10)) : p.id,
        featured: p.featured === true,
        cat: catName.get(String(p.categoryId)) || "Cardápio",
        name: p.name, desc: p.description || "", price: p.priceCents / 100,
        gallery:p.gallery || [], available: p.available !== false, photoUrl: (Modo.isHttpsUrl(p.photoUrl) || /^data:image\//.test(p.photoUrl || "")) ? p.photoUrl : "",
        hue: [...p.name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360,
        initials: p.name.slice(0, 2).toUpperCase(),
        optionGroups: (p.optionGroups || []).map((g) => ({
          id: g.id, name: g.name, min: g.min || 0, max: g.max || 1,
          options: g.options.map((o) => ({ id: o.id, name: o.name,
            price: (o.priceCents || 0) / 100, available: o.available !== false })),
        })),
      }));
    products = applyDemoPromotions(products);
    if (!categories().includes(activeCat)) activeCat = "Tudo";
    storeOpen = storeStatusInfo().open;
    renderCustomerHero({
      name: dash.store.name || "Sabor da Lú",
      sub: dash.store.description ||
        "Marmitas e lanches · Centro, Aracruz · loja de exemplo",
      badge: storeOpen ? "Aberta agora" : storeStatusInfo().label,
      badgeClosed: !storeOpen,
      accent:dash.store.accent, logoUrl: dash.store.logoUrl, coverUrl: dash.store.coverUrl,
      factsHtml: demoFactsHtml(),
      infoHtml: storeInfoHtml({ store: dash.store, note: "* Taxas vigentes da Express em Aracruz, buscadas do servidor. A loja, os produtos e as formas de pagamento são de exemplo; o valor final aparece antes de fechar, conforme a região e a forma escolhida." }),
      howNote: "Você compra direto da loja. A Express cuida da entrega. Participação gratuita durante a fase de testes em Aracruz.",
    });
    $("#pix-receiver").textContent = "Sabor da Lú (exemplo)";
    document.title = "Express Delivery — demonstração";
    renderChips(); renderCatalog();
    syncCheckoutOptions();
    if (dash.zones?.length) {
      storeDeliveryDiscount = Modo.normalizeDeliveryDiscount(dash.store.deliveryDiscount);
      applyZones(dash.zones);
      $("#bairro-fine").textContent =
        "A loja é de exemplo, mas as regiões e taxas são as vigentes da Express em Aracruz, buscadas do servidor. Informe o nome do bairro e escolha a região correspondente.";
    }
    return;
  }

  if (kind === "real") {
    const store = Modo.ownerPreviewStore(dash);
    if (store) {
      mode = "preview"; realStore = store;
      products = Modo.mapCatalog(store);
      if (!categories().includes(activeCat)) activeCat = "Tudo";
      storeOpen = store.acceptingOrders;
      const factsHtml = storeFactsHtml(store);
      renderCustomerHero({
        name: store.name,
        sub: store.description || "Peça direto da loja, com entrega Express.",
        badge: Modo.acceptingLabel(store),
        badgeClosed: !store.acceptingOrders,
        accent:store.accent, logoUrl: store.logoUrl, coverUrl: store.coverUrl,
        factsHtml,
        infoHtml: storeInfoHtml({ areas: store.areas, hours: store.hours, store,
          note: "Prévia do lojista: é assim que o cliente vê a sua loja no link público." }),
        howNote: `Você compra direto de ${store.name}: quem vende e recebe é a loja. A Express organiza a entrega.`,
      });
      $("#pix-receiver").textContent = store.name;
      document.title = `${store.name} — prévia da sua loja`;
      const setupNotice = Modo.customerSetupNotice(store);
      showNotice(store.approvalStatus === "blocked"
        ? "Sua loja própria está bloqueada e o link público não recebe pedidos. Fale com a Express."
        : store.approvalStatus && store.approvalStatus !== "approved"
          ? `Sua loja está aguardando aprovação da Express: o link público ainda não recebe pedidos.${setupNotice ? ` ${setupNotice}` : ""}`
          : setupNotice ||
            "Prévia do lojista: confira nome, fotos e cardápio como o cliente vê. Para pedir de verdade, use o link público da loja.");
      renderChips(); renderCatalog();
      if (!products.length) {
        const empty = $("#catalog-empty");
        empty.hidden = false;
        empty.textContent = "Sua loja ainda não tem produtos disponíveis no cardápio. Cadastre na visão do lojista, aba Catálogo.";
      }
      storeDeliveryDiscount = Modo.normalizeDeliveryDiscount(store.deliveryDiscount);
      syncCheckoutOptions();
      applyZones(store.areas);
      $("#bairro-fine").textContent =
        "Informe o nome do bairro e a região correspondente. Na prévia do lojista nenhum pedido é criado.";
      return;
    }
    // Loja sem nome utilizável cai no estado vazio abaixo.
  }

  // login / loading / blocked / empty: nenhum dado de exemplo.
  mode = "preview"; realStore = null; products = []; storeOpen = false;
  const states = {
    login: {
      name: "Express Delivery", badge: "Entre para ver sua loja",
      sub: "Entre com a sua conta Express para ver e configurar a sua loja, ou veja a demonstração.",
      empty: "Entre na sua conta para ver o cardápio da sua loja aqui.",
      notice: "",
    },
    loading: {
      name: "Carregando sua loja…", badge: "Buscando no servidor",
      sub: "Buscando os dados reais da sua conta.",
      empty: "Carregando o cardápio da sua loja…",
      notice: "",
    },
    blocked: {
      name: "Painel da loja", badge: "Acesso não liberado",
      sub: "Esta conta não carregou uma loja própria. Veja o aviso na visão do lojista.",
      empty: "Nenhuma loja para mostrar nesta conta.",
      notice: "",
    },
    empty: dash.adminOnly ? {
      name: "Administração Express", badge: "Conta de administrador",
      sub: "Esta conta não tem loja própria; gerencie as lojas na aba Lojas e aprovações.",
      empty: "Conta de administrador, sem loja própria para mostrar.",
      notice: "",
    } : {
      name: "Sua loja ainda não foi montada", badge: "Criar loja",
      sub: "Crie a loja na visão do lojista, aba Loja (nome e endereço), e complete o checklist para começar a vender.",
      empty: "Nenhum produto ainda: monte a loja e cadastre o cardápio na visão do lojista.",
      notice: "Checklist para vender: criar a loja (nome e endereço) · produtos no catálogo · Pix de recebimento · horários de funcionamento · áreas de entrega. O link passa a receber pedidos depois da aprovação da Express e da configuração completa.",
    },
  };
  const state = states[kind] || states.empty;
  renderCustomerHero({
    name: state.name, sub: state.sub, badge: state.badge, badgeClosed: true,
    factsHtml: EMPTY_FACTS_HTML, infoHtml: "", howNote:
      "Você compra direto da loja. A Express cuida da entrega. Participação gratuita durante a fase de testes em Aracruz.",
  });
  document.title = "Express Delivery — sua loja, seu cliente, seu pagamento";
  showNotice(state.notice);
  renderChips(); renderCatalog();
  const empty = $("#catalog-empty");
  empty.hidden = false;
  empty.textContent = state.empty;
  applyZones([]);
  $("#bairro-fine").textContent = kind === "empty"
    ? "As regiões e taxas aparecem aqui quando a loja estiver montada."
    : "Regiões e taxas vigentes são buscadas do servidor da Express.";
}

/* ---------- Login e dados reais ---------- */
function resetDashToDemo() {
  const section = dash?.section || "visao";
  const zones = dash?.zones || [];
  dash = demoDashState();
  dash.section = section;
  dash.zones = zones;
  const fb0 = initFirebase();
  dash.authAvailable = Boolean(fb0?.auth && fb0.signInWithEmailAndPassword && fb0.onAuthStateChanged);
  if (zones.length && !dash.store.areas.length) dash.store.areas = [zones[0].zone];
  renderDashboard();
  // Taxas da demonstração só quando ela foi escolhida explicitamente.
  if (shopDemoChosen && !dash.zones.length) loadDemoZones();
}

async function checkShopPush(btn, test = false) {
  const session = dash;
  const box = btn.closest(".push-check");
  const output = box.querySelector('[role="status"]');
  const active = () => session === dash && box.isConnected && dash.section === "config";
  const show = text => { if (active()) output.textContent = text; };
  const tools = input => window.ExpressFirebase.httpsCallable(initFirebase().functions,
    "notificationTools")(input).then(r => r.data);
  if (!active() || dash.mode !== "real" || box.dataset.busy) return;
  box.dataset.busy = "1";
  for (const button of box.querySelectorAll("button")) button.disabled = true;
  try {
    if (!("Notification" in window && "PushManager" in window && "serviceWorker" in navigator))
      return show("Use um navegador compatível. No iPhone, instale na tela inicial e abra pelo ícone.");
    if (Notification.permission === "denied")
      return show("Permissão bloqueada. Libere notificações nas configurações do navegador e do aparelho.");
    if (Notification.permission !== "granted") return show("Toque em Ativar para permitir avisos neste aparelho.");
    show("Conferindo o cadastro deste navegador…");
    const reg = await shopWorker();
    const sub = await reg.pushManager.getSubscription();
    const deviceId = localStorage.getItem("shop-push-device");
    if (!sub || !deviceId || (sub.expirationTime && sub.expirationTime <= Date.now()))
      return show("Sem cadastro ativo. Toque em Ativar para registrar este aparelho.");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub.endpoint));
    const id = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
    if (!active()) return;
    const status = await callShop("shopPushStatus",{deviceId,subscriptionId:id});
    if (!status.registered) return show("Cadastro não localizado nesta conta. Toque em Ativar novamente.");
    if (!status.enabled) return show("Avisos desativados nas preferências gerais da conta.");
    const note = status.newOrders ? "" : " Novo pedido está desativado nas preferências salvas.";
    if (!test || !active()) return show("Navegador cadastrado e permissão concedida." + note);
    show("Enviando teste somente para este navegador…");
    const result = await tools({action:"test",category:"update",target:{platform:"web",id}});
    if (!result.eventId) return show("Teste solicitado sem confirmação. Confira o aparelho.");
    let sent = false;
    for (let i = 0; i < 6; i++) {
      await new Promise(resolve => setTimeout(resolve,1500));
      if (!active()) return;
      const visible = await reg.getNotifications?.().catch(()=>[]);
      if (visible?.some(n => n.data?.testEvent === result.eventId))
        return show("O navegador confirmou a exibição do teste. Confira o som no aparelho." + note);
      if (sent) continue;
      const report = await tools({action:"status",eventId:result.eventId});
      const device = report.devices.find(d=>d.platform === "web");
      if (["invalid","failed","cancelled"].includes(device?.status))
        return show("O envio falhou ou foi cancelado. Reative os avisos e confira a permissão.");
      sent = device?.status === "sent";
    }
    show((sent ? "Serviço de envio aceitou o teste. Exibição não confirmada." :
      "Ainda sem confirmação do envio. Confira a conexão e tente novamente em um minuto.") + note);
  } catch (error) {
    show(error?.code?.endsWith("resource-exhausted") ? "Aguarde um minuto entre testes." :
      "Não foi possível verificar o envio. Confira a conexão e reabra o painel.");
  } finally {
    delete box.dataset.busy;
    for (const button of box.querySelectorAll("button")) button.disabled = false;
  }
}

async function shopWorker() {
  const reg = await navigator.serviceWorker.getRegistration(new URL("./",location.href));
  if (!reg?.active?.scriptURL.endsWith("/loja/delivery-sw.js")) throw new Error("Reabra o painel para ativar os avisos.");
  return reg;
}
async function shopDeviceCommand(action,input) {
  const command = window.ExpressFirebase.httpsCallable(initFirebase().functions,"orderCommand");
  return command({action,input,requestId:newRequestId()});
}
async function disconnectShopPush() {
  const deviceId = localStorage.getItem("shop-push-device");
  if (!deviceId) return;
  try {
    const reg = await shopWorker();
    await (await reg.pushManager.getSubscription())?.unsubscribe();
  } finally {
    await shopDeviceCommand("detachPushDevice",{deviceId,platform:"web"});
    localStorage.removeItem("shop-push-device");
  }
}
async function signOutDash() {
  // Sair volta para o login — nunca para a demonstração. Zerar a escolha
  // antes do signOut evita a porta de entrada abrir a demo no caminho.
  if (dash?.operation) await setOperation(false);
  clearInterval(soundTimer); soundTimer = null;
  await disconnectShopPush().catch(()=>{});
  shopDemoChosen = false;
  const fb = initFirebase();
  try { if (fb) await fb.signOut(fb.auth); } catch { /* sessão já encerrada */ }
  // Sair volta para a Central (login único do lojista), nunca para a demo.
  location.replace("/entrar/");
}

/* Estado vazio do modo real: nenhum dado da demonstração aparece
 * enquanto carrega, para admin sem loja ou conta negada. */
function emptyRealDashState() {
  const state = demoDashState();
  state.mode = "loading";
  state.store = { name: "", slug: "", description: "", category: "",
    logoUrl: "", coverUrl: "", whatsapp: "", phone: "", pickupAddress: "",
    hours: null, prepMinutes: 30, minOrderCents: 0, areas: [],
    deliveryDiscount: { type: "none", value: 0, minOrderCents: 0 },
    pickup: { enabled: false, instructions: "", minutes: 0 },
    paymentConfig: Modo.normalizePaymentConfig(null), paymentMethods: null,
    areasConfigured: false, paused: false, pauseUntil: null,
    approvalStatus: null,
    settings: { notifyNewOrder: true, notifyPix: true, notifyDelivery: true } };
  state.pix = { configured: false, keyMasked: "", receiverName: "", city: "" };
  state.categories = []; state.products = []; state.coupons = [];
  state.orders = []; state.stats = null; state.customers = null;
  state.expandedOrders = new Set();
  state.hasStorefront = false;
  return state;
}

async function loadRealDashboard(user, force = false) {
  shopDemoChosen = false; // logado nunca está na demonstração
  if (!force && dash.loadingUid === user.uid && dash.mode === "real") return;
  const keep = { section: dash.section, zones: dash.zones,
    authAvailable: dash.authAvailable, statsDays: dash.statsDays };
  silencedOrders.clear();
  shopKnownOrderIds = null;
  dash = emptyRealDashState();
  const session = dash;
  session.initializing = true;
  ordersUpdatedAt = null;
  updateSoundAlert();
  Object.assign(dash, keep);
  dash.loadingUid = user.uid;
  dash.user = { uid: user.uid, email: user.email || "" };
  dash.mode = "loading"; dash.alert = null;
  dash.isAdmin = false; dash.adminOnly = false;
  hideShopLogin();
  setView(true);
  renderDashboard();
  try {
    const fb = initFirebase();
    callShop = callShop || fb?.callShop;
    if (!callShop) throw Object.assign(new Error("Serviço indisponível neste endereço."),
      { code: "functions/unavailable" });
    // Claim admin decide se a aba Aprovações aparece. A decisão de
    // aprovar continua no servidor (approveStore/listStoreApprovals
    // exigem o claim); aqui é só visibilidade.
    const authUser = typeof user.getIdTokenResult === "function"
      ? user : fb?.auth?.currentUser;
    const [tokenResult, storeResult] = await Promise.allSettled([
      authUser && fb?.getIdTokenResult
        ? fb.getIdTokenResult(authUser) : Promise.resolve(null),
      callShop("myStore", {}),
    ]);
    if (dash !== session) return;
    dash.isAdmin = tokenResult.status === "fulfilled" &&
      tokenResult.value?.claims?.admin === true;
    if (storeResult.status !== "fulfilled") {
      const error = storeResult.reason;
      // Administrador sem loja própria (ou com erro ao carregar a loja)
      // ainda precisa aprovar lojas: abre só a aba Aprovações.
      if (dash.isAdmin) {
        dash.mode = "real"; dash.adminOnly = true; dash.hasStorefront = false;
        dash.section = "aprovacoes";
        renderDashboard();
        await loadAdminStores();
        return;
      }
      throw error;
    }
    const data = storeResult.value;
    dash.mode = "real";
    applyMyStore(data); // já sincroniza a visão do cliente com a loja real
    dash.hasStorefront = Boolean(data?.storefront);
    dash.campaign = data?.campaign;
    dash.coupons = Array.isArray(data?.coupons) ? data.coupons : [];
    if (!dash.zones.length) {
      try {
        const zones = await callShop("deliveryZones", {});
        session.zones = zones?.areas || [];
      } catch { session.zones = []; }
      if (dash !== session) return;
      syncCustomerPreview();
    }
    const [ordersResult, statsResult] = await Promise.allSettled([
      readOrderList({ includeActive: true, limit: dash.orderLimit || 50 }),
      callShop("dashboard", { days: dash.statsDays }),
    ]);
    if (dash !== session) return;
    dash.orders = ordersResult.status === "fulfilled" ? (ordersResult.value?.orders || []) : [];
    dash.stats = statsResult.status === "fulfilled" ? statsResult.value : null;
    if (ordersResult.status !== "fulfilled" || statsResult.status !== "fulfilled") {
      dash.alert = "Pedidos ou relatórios estão indisponíveis agora; as configurações da loja foram carregadas.";
    }
    dash.expandedOrders = new Set();
    shopKnownOrderIds = null;
    ordersUpdatedAt = ordersResult.status === "fulfilled" ? Date.now() : null;
    dash.offline = !ordersUpdatedAt;
    notifyNewOrders(dash.orders);
    startOrderPolling();
    renderDashboard();
    loadCourierAccount();
    loadTrialNotice();
    if (dash.isAdmin) await loadAdminStores();
  } catch (error) {
    if (dash !== session) return;
    console.warn("delivery.store.load_failed");
    const code = String(error?.code || "");
    if (code.includes("permission-denied") || code.includes("unauthenticated")) {
      dash.mode = "denied";
      dash.alert = error?.message || "";
    } else {
      dash.mode = "error";
      dash.alert = error?.message || "";
    }
    renderDashboard();
  } finally {
    session.initializing = false;
  }
}

function setShopAuthFeedback(id, message, kind = "") {
  const box = $(id);
  if (!box) return;
  box.textContent = message || "";
  box.className = `shop-auth-feedback ${kind}`.trim();
}
function showShopLogin() {
  if (Modo.slugFromUrl(location.search, location.pathname)) return;
  const screen = $("#login-screen");
  if (!screen) return;
  screen.hidden = false;
  document.body.classList.add("shop-login-open");
  $("#shop-login-email")?.focus({ preventScroll: true });
}
function hideShopLogin() {
  const screen = $("#login-screen");
  if (screen) screen.hidden = true;
  document.body.classList.remove("shop-login-open");
}
function showShopRecovery(show) {
  $("#shop-login-form").hidden = show;
  $("#shop-login-heading").hidden = show;
  $("#shop-recovery-panel").hidden = !show;
  setShopAuthFeedback("#shop-login-feedback", "");
  setShopAuthFeedback("#shop-recovery-feedback", "");
  if (show) {
    const email = $("#shop-login-email").value.trim();
    if (email) $("#shop-recovery-email").value = email;
    $("#shop-login-password").value = "";
    $("#shop-recovery-email")?.focus({ preventScroll: true });
  } else {
    $("#shop-login-email")?.focus({ preventScroll: true });
  }
}
function bindShopLogin() {
  const form = $("#shop-login-form");
  if (!form || form.dataset.bound) return;
  form.dataset.bound = "1";
  $("#shop-toggle-password").addEventListener("click", () => {
    const input = $("#shop-login-password");
    const visible = input.type === "password";
    input.type = visible ? "text" : "password";
    const btn = $("#shop-toggle-password");
    btn.setAttribute("aria-pressed", String(visible));
    btn.setAttribute("aria-label", visible ? "Ocultar senha" : "Mostrar senha");
    input.focus({ preventScroll: true });
  });
  $("#shop-open-recovery").addEventListener("click", () => showShopRecovery(true));
  $("#shop-recovery-back").addEventListener("click", () => showShopRecovery(false));
  $("#shop-open-demo").addEventListener("click", () => {
    shopDemoChosen = true;
    hideShopLogin();
    resetDashToDemo();
    setView(false);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = $("#shop-login-email").value.trim();
    const password = $("#shop-login-password").value;
    if (!email || !password) {
      setShopAuthFeedback("#shop-login-feedback",
        "Informe o e-mail e a senha da sua conta Express.", "error");
      return;
    }
    const fb = initFirebase();
    if (!fb?.auth || !fb.signInWithEmailAndPassword) {
      setShopAuthFeedback("#shop-login-feedback",
        "O login não está disponível neste endereço agora. Tente de novo em instantes.", "error");
      return;
    }
    const submit = $("#shop-login-submit");
    submit.disabled = true;
    submit.textContent = "Entrando…";
    setShopAuthFeedback("#shop-login-feedback", "");
    try {
      await fb.authReady;
      await fb.signInWithEmailAndPassword(fb.auth, email, password);
      $("#shop-login-password").value = "";
      // onAuthStateChanged identifica lojista/admin e carrega o painel.
    } catch (error) {
      console.warn("Login:", error?.code || "erro");
      setShopAuthFeedback("#shop-login-feedback",
        Modo.authErrorMessage(error), "error");
    } finally {
      submit.disabled = false;
      submit.textContent = "Entrar";
    }
  });
  $("#shop-recovery-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = $("#shop-recovery-email").value.trim();
    if (!email) {
      setShopAuthFeedback("#shop-recovery-feedback",
        "Informe o e-mail da conta.", "error");
      return;
    }
    const fb = initFirebase();
    if (!fb?.auth || !fb.sendPasswordResetEmail) {
      setShopAuthFeedback("#shop-recovery-feedback",
        "A recuperação não está disponível neste endereço agora.", "error");
      return;
    }
    const submit = $("#shop-recovery-submit");
    submit.disabled = true;
    submit.textContent = "Enviando…";
    try {
      await fb.authReady;
      await fb.sendPasswordResetEmail(fb.auth, email);
    } catch (error) {
      // Não vaza se a conta existe; só falha de rede/limite é avisada.
      if (!/user-not-found|invalid-email/.test(error?.code || "")) {
        console.warn("Recuperação:", error?.code || "erro");
        setShopAuthFeedback("#shop-recovery-feedback",
          Modo.authErrorMessage(error), "error");
        submit.disabled = false;
        submit.textContent = "Enviar link de recuperação";
        return;
      }
    }
    setShopAuthFeedback("#shop-recovery-feedback",
      Modo.passwordRecoveryMessage(), "ok");
    submit.disabled = false;
    submit.textContent = "Reenviar link";
  });
}

function initDashboard() {
  dash = demoDashState();
  bindDashboard();
  bindShopLogin();
  renderDashboard();
  // Com slug de loja real a visão do lojista fica oculta: nada de login aqui.
  if (Modo.slugFromUrl(location.search, location.pathname)) {
    hideShopLogin();
    return;
  }
  const fb = initFirebase();
  dash.authAvailable = Boolean(fb?.auth && fb.signInWithEmailAndPassword && fb.onAuthStateChanged);
  renderDashAuth();
  if (!fb) {
    // Sem backend neste endereço: login indisponível avisado na tela e
    // demonstração só se a pessoa escolher — sem fingir login nem demo.
    showShopLogin();
    setShopAuthFeedback("#shop-login-feedback",
      "O login não está disponível neste endereço agora. Você pode ver a demonstração.", "error");
    return;
  }
  // Enquanto a sessão persistente é verificada, a tela fica neutra
  // (carregando), sem piscar demonstração nem login: havendo sessão,
  // onAuthStateChanged abre direto o painel da loja real; sem sessão,
  // a primeira tela é o login e a demonstração é escolha explícita.
  setTimeout(() => {
    if (!shopAuthChecked && !shopDemoChosen) showShopLogin();
  }, 8000);
  fb.authReady.then(() => fb.onAuthStateChanged(fb.auth, (user) => {
    window.ExpressWeekly?.close();
    shopAuthChecked = true;
    const gate = Modo.loginGate({ user, demoChosen: shopDemoChosen });
    if (gate === "dashboard") {
      shopDemoChosen = false;
      hideShopLogin();
      if (dash.mode === "demo" || dash.user?.uid !== user.uid) loadRealDashboard(user);
      else setView(true);
    } else if (gate === "login") {
      if (dash.mode !== "demo") resetDashToDemo();
      else syncCustomerPreview();
      showShopLogin();
    } else {
      hideShopLogin();
      syncCustomerPreview();
    }
  }));
}

/* ---------- Ligações ---------- */
function setView(merchant) {
  if (!merchant && dash?.operation) setOperation(false);
  document.body.classList.toggle("dash-open", merchant);
  $("#view-cliente").hidden = merchant;
  $("#view-lojista").hidden = !merchant;
  $("#tab-cliente").classList.toggle("active", !merchant);
  $("#tab-lojista").classList.toggle("active", merchant);
  $("#tab-cliente").setAttribute("aria-pressed", String(!merchant));
  $("#tab-lojista").setAttribute("aria-pressed", String(merchant));
  $("#cart-bar").hidden = merchant || cartTotals().count === 0;
  syncMerchantPreview(merchant);
  renderDashboardStoreButton();
  window.scrollTo({ top: 0 });
  if (merchant && dash?.mode === "real") refreshRealData();
}
$("#tab-cliente").addEventListener("click", () => setView(false));
$("#tab-lojista").addEventListener("click", () => setView(true));
$("#dashboard-store-btn")?.addEventListener("click", () => {
  setView(true);
  if (dash?.mode === "real" && !dash.adminOnly) setDashSection("pedidos");
});
$("#merchant-preview-back")?.addEventListener("click", () => {
  closeSheet();
  setView(true);
  if (dash?.mode === "real" && !dash.adminOnly) setDashSection("pedidos");
});
document.addEventListener("click", (event) => {
  if (!merchantPreview) return;
  const anchor = event.target.closest?.("a[href]");
  if (!anchor) return;
  event.preventDefault();
  event.stopPropagation();
  toast("Prévia isolada: use Voltar ao dashboard para sair.");
}, true);
$("#search").addEventListener("input", renderCatalog);
/* Cadastro rápido (Fabio, 2026-12-26): sem registro, Continuar na
 * sacola abre nome/celular/endereço (só entrega) + termos com um
 * único botão de aceite englobando tudo; aceitou, volta para a
 * sacola para finalizar. Sem SMS e sem conta Google por enquanto.
 * Quem já tem cadastro (perfil salvo ou aceite já feito com contato
 * preenchido) não vê cadastro de novo. */
function customerRegistered() {
  const form = $("#delivery-form");
  const filled = Boolean(String(form?.elements?.nome?.value || "").trim() &&
    String(form?.elements?.telefone?.value || "").replace(/\D/g, "").length >= 10);
  return filled && (contactSaved || consentChosen || Boolean(pendingConsent));
}
function syncRegisterZone() {
  const source = $("#bairro"), target = $("#register-zone");
  if (!source || !target) return;
  const current = target.value || source.value;
  target.innerHTML = source.innerHTML;
  target.value = [...target.options].some((o) => o.value === current)
    ? current : "";
}
function openRegister() {
  const form = $("#delivery-form");
  const get = (n) => String(form?.elements?.[n]?.value || "");
  $("#register-name").value = get("nome");
  $("#register-phone").value = get("telefone");
  $("#register-street").value = get("rua");
  $("#register-number").value = get("numero");
  $("#register-neighborhood").value = get("bairroNome");
  syncRegisterZone();
  openSheet("register");
  $("#register-name")?.focus({ preventScroll: true });
}
document.querySelectorAll("[data-cart-fulfillment]").forEach((btn) =>
  btn.addEventListener("click", () => {
    if (btn.disabled) return;
    checkoutFulfillment = btn.dataset.cartFulfillment === "pickup"
      ? "pickup" : "delivery";
    lastQuote = null; syncCheckoutOptions(); renderCart();
  }));
$("#register-back")?.addEventListener("click", () => openSheet("cart"));
$("#register-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#register-name").value.trim();
  const phone = $("#register-phone").value.trim();
  if (!name || phone.replace(/\D/g, "").length < 10) {
    toast("Informe seu nome e celular com DDD."); return;
  }
  const form = $("#delivery-form");
  const set = (n, v) => { if (form?.elements?.[n]) form.elements[n].value = v; };
  if (checkoutFulfillment === "delivery") {
    const street = $("#register-street").value.trim();
    const number = $("#register-number").value.trim();
    const hood = $("#register-neighborhood").value.trim();
    const zone = $("#register-zone").value;
    if (!street || !number || !hood) {
      toast("Informe rua, número e bairro para entregar."); return;
    }
    if (!zone) {
      toast("Escolha a região de entrega. Se as taxas não carregarem, tente de novo em instantes.");
      return;
    }
    set("rua", street); set("numero", number); set("bairroNome", hood);
    if ($("#bairro")) $("#bairro").value = zone;
    selectedAddressId = null;
  }
  const password = $("#register-password")?.value || "";
  const email = $("#register-email")?.value.trim() || "";
  if (password && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    toast("Para criar a conta com senha, informe um e-mail válido.");
    return;
  }
  if (password && password.length < 8) {
    toast("A senha precisa ter pelo menos 8 caracteres, ou deixe em branco.");
    return;
  }
  set("nome", name); set("telefone", phone);
  // Aceite único engloba tudo: guardar dados, ofertas da loja,
  // ofertas Express e uso entre lojas. Vai explícito no pedido
  // (customerConsent) e fica registrado neste aparelho; alterar ou
  // apagar depois é no Meu perfil.
  pendingConsent = { reuse: true, storeOffers: true,
    expressOffers: true, crossStore: true };
  contactSaved = true;
  const slug = realStore?.slug;
  if (slug) saveConsentChoice(slug, pendingConsent);
  else consentChosen = true;
  lastQuote = null;
  if (password && callShop) {
    const button = $("#register-accept");
    if (button) button.disabled = true;
    try {
      const address = checkoutFulfillment === "delivery" ? {
        label: "Casa",
        street: $("#register-street").value.trim(),
        number: $("#register-number").value.trim(),
        neighborhood: $("#register-neighborhood").value.trim(),
        zone: $("#register-zone").value,
        isPrimary: true,
      } : null;
      const stores = slug && storedToken(customerTokenKey(slug))
        ? [{ slug, customerToken: storedToken(customerTokenKey(slug)) }] : [];
      const result = await callShop("customerAccount", {
        operation: "register", name, phone, password, email,
        deviceId: accountDeviceId(), consentAccepted: true,
        expressToken: storedToken(EXPRESS_TOKEN_KEY), stores,
        ...(address ? { addresses: [address] } : {}),
      });
      if (result.requiresSms) {
        toast("Cadastro rápido feito. Para vincular a senha a este celular, confirme o SMS no Meu perfil; seu pedido não foi bloqueado.");
      } else if (result.account) {
        accountCustomer = result.account;
        try {
          localStorage.setItem(ACCOUNT_TOKEN_KEY, result.accountToken);
          if (result.expressToken) {
            localStorage.setItem(EXPRESS_TOKEN_KEY, result.expressToken);
          }
          for (const store of result.stores || []) {
            localStorage.setItem(customerTokenKey(store.slug),
              store.customerToken);
          }
        } catch { /* ok */ }
        toast("Conta criada com e-mail e senha. Confira a sacola e finalize.");
      }
    } catch (error) {
      toast(error?.message ||
        "Cadastro rápido feito. Não foi possível criar a senha agora; finalize normalmente e tente no Meu perfil.");
    } finally { if (button) button.disabled = false; }
  } else {
    toast("Cadastro feito. Confira a sacola e finalize.");
  }
  openSheet("cart");
});
$("#cart-bar").addEventListener("click", () => openSheet("cart"));
$("#cart-continue")?.addEventListener("click", () => {
  if (cartTotals().count === 0) { toast("Adicione pelo menos um item."); return; }
  if (cartMinimum().missing) return addMoreProducts();
  if (!customerRegistered()) { openRegister(); return; }
  openSheet("checkout");
  document.querySelector('#delivery-form [name="nome"]')?.focus({ preventScroll: true });
});
$("#cart-add-more")?.addEventListener("click", addMoreProducts);
$("#checkout-minimum").addEventListener("click", addMoreProducts);
$("#checkout-back")?.addEventListener("click", () => openSheet("cart"));
$("#deliver-to-row")?.addEventListener("click", () => openSheet("address"));
$("#address-back")?.addEventListener("click", () => openSheet("checkout"));
$("#address-add-new")?.addEventListener("click", () => {
  const form = $("#delivery-form");
  for (const n of ["rua","numero","complemento","referencia","bairroNome","addressLabelCustom"])
    if (form?.elements?.[n]) form.elements[n].value = "";
  if (form?.elements?.bairro) form.elements.bairro.value = "";
  selectedAddressId = null; editingAddressId = null;
  renderAddressChoices(); renderCart();
  document.querySelector('#step-address [name="rua"]')?.focus();
});
$("#address-confirm")?.addEventListener("click", () => {
  const form = $("#delivery-form");
  const get = (n) => String(form?.elements?.[n]?.value || "").trim();
  if (!get("rua") || !get("numero") || !get("bairroNome")) {
    toast("Informe rua, número e bairro para entregar."); return;
  }
  if (!$("#bairro").value) {
    toast("Escolha a região de entrega. Se as taxas não carregarem, tente de novo em instantes."); return;
  }
  lastQuote = null; openSheet("checkout");
});
$("#pickup-toggle")?.addEventListener("change", (e) => {
  checkoutFulfillment = e.target.checked ? "pickup" : "delivery";
  lastQuote = null; syncCheckoutOptions(); renderCart();
});
for (const [rowId, wrapId, inputId] of [
  ["#cart-message-row", "#cart-message-wrap", "#cart-message"],
  ["#cart-coupon-row", "#cart-coupon-wrap", "#cart-coupon"]]) {
  $(rowId)?.addEventListener("click", () => {
    const wrap = $(wrapId);
    wrap.hidden = !wrap.hidden;
    $(rowId).setAttribute("aria-expanded", String(!wrap.hidden));
    if (!wrap.hidden) $(inputId)?.focus();
  });
}
$("#cart-message")?.addEventListener("input", (e) => {
  const el = $("#delivery-form")?.elements?.observacao;
  if (el) el.value = e.target.value;
  syncCartFlowFields();
});
$("#cart-coupon")?.addEventListener("input", (e) => {
  const el = $("#delivery-form")?.elements?.cupom;
  if (el) el.value = e.target.value;
  lastQuote = null; renderCart();
});
$("#sheet-close").addEventListener("click", closeSheet);
$("#track-reorder")?.addEventListener("click", () => {
  closeSheet();
  document.querySelector(".catalog-wrap")?.scrollIntoView({ behavior: "smooth" });
});
$("#sheet-backdrop").addEventListener("click", closeSheet);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && (!$("#checkout").hidden || !$("#builder").hidden)) closeSheet(); });
$("#bairro").addEventListener("change", renderCart);
document.querySelectorAll('input[name="fulfillment"]').forEach((radio) =>
  radio.addEventListener("change", () => {
    checkoutFulfillment = radio.value === "pickup" ? "pickup" : "delivery";
    lastQuote = null;
    syncCheckoutOptions(); renderCart();
  }));
$("#payment-methods")?.addEventListener("change", (event) => {
  const radio = event.target.closest('input[name="paymentMethod"]');
  if (!radio) return;
  checkoutPaymentMethod = radio.value;
  lastQuote = null;
  syncCheckoutOptions(); renderCart();
});
document.querySelector('#delivery-form [name="cupom"]')
  ?.addEventListener("input", () => { lastQuote = null; renderCart(); });
document.querySelector('#delivery-form [name="fidelidadeCodigo"]')
  ?.addEventListener("input", () => { lastQuote = null; renderCart(); });
document.querySelector("#use-loyalty")
  ?.addEventListener("change", () => { lastQuote = null; renderCart(); });
$("#change-for")?.addEventListener("input", () => {
  lastQuote = null; renderCart();
});
$("#bairro-nome")?.addEventListener("input", () => { lastQuote = null; });
$("#gps-btn")?.addEventListener("click", () => useMyLocation("address"));
wireAddressHelpers();
$("#delivery-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!storeOpen) {
    toast("A loja não está recebendo pedidos agora."); return;
  }
  if (cartTotals().count === 0) { toast("Adicione pelo menos um item."); return; }
  if (cartMinimum().missing) { openSheet("cart"); return; }
  if (!checkoutMethods().length) { toast("Esta loja ainda não configurou uma forma de pagamento."); return; }
  if (checkoutFulfillment === "delivery") {
    const formEl = $("#delivery-form");
    const get = (n) => String(formEl?.elements?.[n]?.value || "").trim();
    if (!get("rua") || !get("numero") || !get("bairroNome") || !$("#bairro").value) {
      toast("Confira o endereço de entrega.");
      openSheet("address"); return;
    }
  }
  if (mode === "preview") {
    toast("Esta é a prévia do lojista: nenhum pedido é criado aqui. Para pedir de verdade, abra o link público da loja.");
    return;
  }
  if (mode === "real") { createRealOrder(e.target); return; }
  // Demonstração identificada: mesmo fluxo, sem pedido/pagamento real.
  const t = cartTotals();
  const method = selectedPaymentMethod();
  trackOrderView = {
    fulfillment: checkoutFulfillment, totalCents: t.totalCents,
    pickupInstructions: checkoutPickup().instructions,
    payment: { method: method.method, label: method.label,
      feeCents: t.paymentFeeCents, feePayer: method.feePayer,
      installments: selectedInstallments(),
      changeForCents: selectedChangeForCents(),
      changeCents: Math.max(0, selectedChangeForCents() - t.totalCents),
      collectBy: method.method === "cash"
        ? (checkoutFulfillment === "pickup" ? "store" : "courier")
        : "mercadopago",
      provider: method.method === "cash" ? null : "mercadopago",
      automatic: method.method !== "cash",
      status: method.method === "cash" ? "pending_on_delivery" : "pending" },
  };
  $("#order-code").textContent = "EXP-LOJA-0001";
  $("#order-code-suffix").textContent = " · exemplo";
  if (method.method === "pix") {
    $("#pix-amount").textContent = money(t.total);
    openSheet("pix");
  } else if (method.method === "credit") {
    $("#card-amount").textContent = money(t.total);
    $("#card-installments").textContent = `em ${selectedInstallments()}x`;
    $("#card-status").textContent =
      "Demonstração: nenhum cartão é pedido nem cobrado aqui.";
    $("#card-payment-brick").innerHTML = "";
    openSheet("card");
  } else {
    trackStep = 1;
    $("#track-message").textContent =
      "Pedido de exemplo confirmado. Nenhum pagamento é feito na demonstração.";
    $("#track-message").hidden = false;
    $("#track-schedule").hidden = true;
    renderTimeline();
    openSheet("track");
  }
});
$("#pix-copy-btn").addEventListener("click", async () => {
  const label = mode === "real" ? "Pix copia-e-cola" : "Código de demonstração";
  try { await navigator.clipboard.writeText($("#pix-code").value); toast(`${label} copiado. Cole no app do seu banco.`); }
  catch { $("#pix-code").select(); toast(`Selecione e copie: ${label}.`); }
});
$("#paid-btn").addEventListener("click", () => {
  if (mode === "real") { reportRealPaid(); return; }
  trackStep = 1; renderTimeline(); openSheet("track");
  toast("Pagamento automático confirmado (simulação).");
});
$("#track-reschedule").addEventListener("click", async () => {
  if (!realOrder || !callShop) return;
  const when = new Date($("#track-reschedule-when").value).getTime();
  if (!Number.isFinite(when)) { toast("Escolha a nova data e hora."); return; }
  try {
    const order = await callShop("rescheduleOrder", { ...realOrder, scheduledFor: when });
    toast("Agendamento remarcado."); showRealTrack(order);
  } catch (error) { toast(error?.message || "Não foi possível remarcar agora."); }
});
$("#track-cancel").addEventListener("click", async () => {
  if (!realOrder || !callShop) return;
  if (!window.confirm("Cancelar este pedido agendado? Se o Pix já foi confirmado, a loja devolve direto para você.")) return;
  try {
    const order = await callShop("cancelScheduled", realOrder);
    toast("Pedido agendado cancelado."); showRealTrack(order);
  } catch (error) { toast(error?.message || "Não foi possível cancelar agora."); }
});
$("#track-pay-card")?.addEventListener("click", () => {
  if (mode === "real" && trackOrderView?.card?.publicKey) {
    showCardPayment(trackOrderView);
  }
});
$("#track-advance").addEventListener("click", () => {
  if (mode === "real") { refreshRealStatus(); return; }
  trackStep = Math.min(4, trackStep + 1); renderTimeline();
});


/* ---------- Loja real (Function `shop`) ---------- */
const Modo = window.LojaModo;
let callShop = null;
window.ExpressWeekly?.connect(input=>callShop("weeklyFees",input));
/* Ponte do chat da loja (chat-loja-ui.js): só loja real aprovada tem
 * chat; a demonstração nunca expõe catálogo/Pix de exemplo para ele. */
window.ExpressLojaChatBridge = {
  getStore: () => (mode === "real" ? realStore : null),
  callShop: (action, input) => (callShop
    ? callShop(action, input)
    : Promise.reject(new Error("Serviço indisponível neste endereço agora."))),
  newRequestId: () => newRequestId(),
  showCardPayment: (order, identity) => {
    realOrder = identity;
    return showCardPayment(order);
  },
};

function showNotice(text) {
  const n = $("#real-notice");
  n.textContent = text || "";
  n.hidden = !text;
}

/* Mesmo padrão do painel (www/index.html): config pública em
 * ../firebase-config.js (window.EXPRESS_FIREBASE_CONFIG, sem segredo) e
 * bundle em ../vendor/firebase.bundle.js (window.ExpressFirebase),
 * httpsCallable na região southamerica-east1. */
let firebaseCtx = null;
function initFirebase() {
  if (firebaseCtx) return firebaseCtx;
  const config = window.EXPRESS_FIREBASE_CONFIG || {};
  const fb = window.ExpressFirebase;
  if (!config.apiKey || !fb?.initializeApp || !fb?.getFunctions || !fb?.httpsCallable) return null;
  const localEmulator = config.useEmulators === true &&
    ["localhost", "127.0.0.1"].includes(location.hostname) &&
    String(config.projectId || "").startsWith("demo-express-entregas");
  if (config.projectId !== "express-entregas-2-testes" && !localEmulator) return null;
  const app = fb.initializeApp(config);
  const functions = fb.getFunctions(app, "southamerica-east1");
  const auth = fb.getAuth ? fb.getAuth(app) : null;
  const db = fb.getDatabase ? fb.getDatabase(app) : null;
  if (localEmulator && db && fb.connectDatabaseEmulator) {
    fb.connectDatabaseEmulator(db, "127.0.0.1", 9000);
  }
  if (localEmulator && fb.connectFunctionsEmulator) {
    fb.connectFunctionsEmulator(functions, "127.0.0.1", 5001);
  }
  if (localEmulator && auth && fb.connectAuthEmulator) {
    fb.connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  }
  const callable = fb.httpsCallable(functions, "shop", { timeout: 20000 });
  // Sessão persistente igual ao painel: continua logado ao reabrir.
  const authReady = auth && fb.setPersistence && fb.browserLocalPersistence
    ? fb.setPersistence(auth, fb.browserLocalPersistence).catch(() => {})
    : Promise.resolve();
  firebaseCtx = {
    app, auth, authReady, functions, db, ref: fb.ref, get: fb.get,
    callShop: async (action, input) => (await callable({ action, input })).data,
    signInWithEmailAndPassword: fb.signInWithEmailAndPassword,
    sendPasswordResetEmail: fb.sendPasswordResetEmail,
    signOut: fb.signOut,
    onAuthStateChanged: fb.onAuthStateChanged,
    getIdTokenResult: fb.getIdTokenResult,
  };
  callShop = firebaseCtx.callShop;
  return firebaseCtx;
}
function initShopCallable() {
  return initFirebase()?.callShop || null;
}

function shopActions(store) {
  const key = "express-delivery-favoritas";
  const favorite = $("#shop-favorite");
  const list = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  };
  const mark = active => {
    favorite.setAttribute("aria-pressed", String(active));
    favorite.setAttribute("aria-label", active ? "Remover dos favoritos" : "Favoritar loja");
  };
  $("#shop-actions").hidden = !store.slug;
  mark(list().includes(store.slug));
  favorite.onclick = () => {
    const saved = list();
    const remove = saved.includes(store.slug);
    const next = remove ? saved.filter(s => s !== store.slug) : [store.slug, ...saved].slice(0,30);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      mark(!remove);
      toast(remove ? "Loja removida dos favoritos" : "Loja salva nos favoritos deste aparelho");
    } catch { toast("Não foi possível salvar neste aparelho."); }
  };
  $("#shop-share").onclick = async () => {
    const url = "https://www.expressentregas.com.br/loja/?loja=" + encodeURIComponent(store.slug);
    try {
      if (navigator.share) await navigator.share({title:store.name, url});
      else {
        await navigator.clipboard.writeText(url);
        toast("Link da loja copiado");
      }
    } catch (error) {
      if (error.name !== "AbortError") window.prompt("Copie o link da loja", url);
    }
  };
}

function itemIcon(p) {
  const type = String(p.cat || "") + " " + p.name;
  const path = /tela|placa|celular|iphone|bateria/i.test(type)
    ? "M7 2h10v20H7z M10 5h4 M11 19h2"
    : /sorvete|açaí|picolé/i.test(type)
      ? "M5 10h14l-7 12z M6 10a6 6 0 0 1 12 0"
      : /pizza|lanche|hambúrguer|burger/i.test(type)
        ? "M3 10a9 7 0 0 1 18 0z M3 14h18 M4 17h16v3H4z"
        : "M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10";
  return `<svg viewBox="0 0 24 24" aria-hidden="true" class="item-icon"><path d="${path}"/></svg>`;
}

function suggestProducts(items) {
  const box = $("#cart-suggestions");
  const candidates = storeOpen && items.length && mode === "real"
    ? products.filter(p => p.available && !hasOptions(p) && !items.some(i => i.p === p))
    : [];
  const related = p => items.some(i => i.p.cat === p.cat);
  const picks = candidates.sort((a,b) => Number(related(b))-Number(related(a))).slice(0,2);
  box.hidden = !picks.length;
  box.querySelector("div").innerHTML = picks.map(p =>
    `<button type="button" data-extra="${esc(p.id)}"><span>${esc(p.name)}</span>${productPriceHtml(p)}<b aria-hidden="true">+</b></button>`).join("");
}

$("#cart-suggestions").addEventListener("click", e => {
  const extra = e.target.closest("[data-extra]");
  if (!extra) return;
  const p = productById(extra.dataset.extra);
  if (storeOpen && p?.available && !hasOptions(p)) changeQty(p.id, 1);
});

const shopDialog = $("#shop-dialog");
$("#store-info summary").addEventListener("click", event => {
  if (!shopDialog.showModal) return;
  event.preventDefault();
  shopDialog.append($("#store-info-body"));
  shopDialog.showModal();
});
shopDialog.addEventListener("close", () => $("#store-info").append($("#store-info-body")));
shopDialog.addEventListener("click", e => {
  if (e.target === shopDialog && e.clientY < shopDialog.getBoundingClientRect().top) shopDialog.close();
});
$("#needs-change").addEventListener("change", event => {
  const field = $("#change-for");
  $("#change-input").hidden = !event.target.checked;
  if (event.target.checked) field.focus();
  else {
    field.value = "";
    field.dispatchEvent(new Event("input", {bubbles:true}));
  }
});

function applyRealStore(store) {
  previewIdentity = `public:${store.slug || ""}`;
  mode = "real";
  realStore = store;
  shopActions(store);
  storeOpen = store.acceptingOrders === true;
  products = Modo.mapCatalog(store);
  cart = [];
  offerBag(store.slug);
  activeCat = "Tudo";
  document.title = `${store.name} — peça pelo link da loja`;
  $("#demo-banner").hidden = true; // banner some só no modo loja real
  $("#store-state").hidden = true;
  $("#view-switch").hidden = true;
  $("#view-lojista").hidden = true;
  $("#view-cliente").hidden = false;
  showNotice(Modo.customerSetupNotice(store));
  $("#store-name").textContent = store.name;
  const badge = $("#store-status");
  badge.textContent = Modo.acceptingLabel(store);
  badge.classList.toggle("closed", !storeOpen);
  $("#store-sub").textContent = store.description || "Peça direto da loja, com entrega Express.";
  paintCatalog(store.accent);
  setHeroCover(store.coverUrl);
  const logo = $("#store-logo");
  if (/^https:\/\//.test(store.logoUrl || "")) {
    logo.innerHTML = `<img src="${esc(store.logoUrl)}" alt="">`;
  } else {
    logo.textContent = String(store.name || "LO").slice(0, 2).toUpperCase();
  }
  $("#store-facts").innerHTML = storeFactsHtml(store);
  const reviewsBox = $("#store-reviews");
  if (reviewsBox) {
    const html = window.LojaAvaliacao?.publicCommentsHtml(
      store.rating, store.recentReviews) || "";
    reviewsBox.innerHTML = html;
    reviewsBox.hidden = !html;
  }
  setStoreInfo(storeInfoHtml({ areas: store.areas, hours: store.hours, store,
    note: "Valores exibidos são prévia; o total que vale é o confirmado ao criar o pedido." }));
  $("#how-note").textContent =
    `Você compra direto de ${store.name}: quem vende e recebe é a loja. A Express organiza a entrega.`;
  const museBox = $("#muse-box");
  if (museBox && store.slug) {
    museBox.hidden = false;
    $("#muse-code").textContent = store.slug;
    const instruction = Modo.museInstruction(store.slug, store.name, location.origin);
    const target = Modo.museAppTarget(navigator.userAgent, navigator.maxTouchPoints);
    $("#muse-copy").onclick = () => copyText(instruction,
      "Instrução copiada. Cole no seu Muse e peça conversando.");
    // Um toque: copia a instrução com o código e abre a loja de apps
    // do aparelho (mostra "Abrir" se o Muse já estiver instalado,
    // "Instalar/Obter" se não). Sem deep link público do Muse, colar
    // na conversa é o passo que resta — avisado na tela antes de sair.
    $("#muse-open").onclick = async () => {
      let copied = false;
      try { await navigator.clipboard.writeText(instruction); copied = true; }
      catch { /* sem permissão de área de transferência: mostra o código */ }
      $("#muse-status").textContent = copied
        ? `Instrução copiada ✓ Abrindo a ${target.storeLabel}: abra o Muse e cole na conversa para pedir.`
        : `Código da loja: ${store.slug}. Abrindo a ${target.storeLabel}: abra o Muse e diga esse código para pedir.`;
      setTimeout(() => {
        if (target.platform === "other") window.open(target.storeUrl, "_blank", "noopener");
        else location.href = target.storeUrl;
      }, 900);
    };
  }
  $("#footer-line").innerHTML =
    `<strong>Express Delivery</strong> · Aracruz, ES · loja ${esc(store.name)} pelo link próprio. Entrega pela Express Entregas.`;
  // Áreas/taxas vêm do servidor; bairro continua texto livre do cliente.
  applyZones(store.areas);
  $("#bairro-fine").textContent =
    "Informe o nome do bairro e a região correspondente. Se a loja não entregar aí, o pedido não é criado e nada é cobrado.";
  renderChips(); renderCatalog();
  // Chat da loja: entregar a loja real aprovada (mesmo incompleta, ele
  // explica o que falta). Sem isto o botão flutuante nunca aparecia.
  syncCheckoutOptions();
  if (window.ExpressLojaChat) window.ExpressLojaChat.setStore(store);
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
  $("#bairro").innerHTML = list.map((a) => {
    const courier = Number(a.courierFeeCents ?? a.deliveryFeeCents);
    const customer = Modo.customerDeliveryFeeCents(
      storeDeliveryDiscount, courier, Number.MAX_SAFE_INTEGER);
    const label = customer === 0 ? "Entrega grátis" : money(customer / 100);
    return `<option value="${esc(a.zone)}" data-fee-cents="${customer}" data-courier-fee-cents="${courier}">${esc(a.zone)} — ${label}</option>`;
  }).join("");
  const sede = list.find((a) => /sede/i.test(a.zone)) || list[0];
  const fee = $("#hero-delivery-fee");
  if (fee) {
    const customer = Modo.customerDeliveryFeeCents(storeDeliveryDiscount,
      Number(sede.courierFeeCents ?? sede.deliveryFeeCents),
      Number.MAX_SAFE_INTEGER);
    fee.textContent = customer === 0 ? "grátis" : money(customer / 100);
  }
  renderCart();
  return true;
}

async function loadDemoZones() {
  if (!shopDemoChosen) return; // logado usa as áreas/taxas da própria loja
  try {
    callShop = callShop || initShopCallable();
    if (!callShop) throw Object.assign(new Error("config"), { code: "functions/unavailable" });
    const result = await callShop("deliveryZones", {});
    if (dash && dash.mode === "demo") {
      dash.zones = result?.areas || [];
      if (!dash.store.areas.length && dash.zones.length) dash.store.areas = [dash.zones[0].zone];
      renderSection("entrega"); renderSection("visao");
    }
    if (!applyZones(result?.areas)) throw new Error("sem zonas");
    $("#bairro-fine").textContent =
      "A loja é de exemplo, mas as regiões e taxas são as vigentes da Express em Aracruz, buscadas do servidor. Informe o nome do bairro e escolha a região correspondente.";
  } catch (error) {
    console.warn("deliveryZones indisponível.", error?.code || error);
    applyZones([]);
  }
}

/* Loja pendente/bloqueada ou link inexistente: tela própria e clara,
 * sem cair na demonstração como se a loja não existisse e sem fingir
 * loja aberta. */
function showStoreState(state, slug) {
  mode = "preview"; realStore = null; storeOpen = false;
  products = []; cart = []; renderChips(); renderCatalog();
  showNotice("");
  $("#demo-banner").hidden = true;
  $("#view-switch").hidden = true;
  $("#view-cliente").hidden = true;
  $("#view-lojista").hidden = true;
  $("#cart-bar").hidden = true;
  $("#store-state-title").textContent = state.title;
  $("#store-state-message").textContent = state.message;
  $("#store-state-slug").textContent = slug
    ? `Endereço acessado: /loja/?loja=${slug}` : "";
  $("#store-state").hidden = false;
  if (window.ExpressLojaChat) window.ExpressLojaChat.setStore(null);
  document.title = `${state.title} — Express Delivery`;
}

async function loadRealStore(slug) {
  showNotice("Carregando a loja…");
  try {
    callShop = initShopCallable();
    if (!callShop) throw Object.assign(new Error("config"), { code: "functions/unavailable" });
    const store = await callShop("getStorefront", { slug });
    if (!store?.name) throw Object.assign(new Error("vazia"), { code: "functions/not-found" });
    applyRealStore(store);
    if (location.hash === "#resume-bag" && !$("#resume-bag").hidden) {
      $("#bag-title").focus();
      $("#resume-bag").scrollIntoView({block:"center"});
    }
    loadSavedCustomer(store.slug).catch(() => {});
    // Visita agregada por origem (hash no servidor, sem dado pessoal).
    let visitorId = "";
    try {
      visitorId = localStorage.getItem("express-loja-visitante") || "";
      if (!visitorId) {
        visitorId = newRequestId();
        localStorage.setItem("express-loja-visitante", visitorId);
      }
    } catch { visitorId = newRequestId(); }
    callShop("trackVisit", { slug, origin: Modo.originFromUrl(location.search), visitorId })
      .catch(() => {});
  } catch (error) {
    const state = Modo.storefrontErrorState(error);
    if (state.kind !== "unavailable") {
      console.warn("Loja real:", state.kind, error?.code || error);
      showStoreState(state, slug);
      return;
    }
    // Erro de rede/serviço: degradação segura para a demonstração
    // identificada, com aviso.
    console.warn("Loja real indisponível; mostrando demonstração.", error?.code || error);
    shopDemoChosen = true;
    resetDashToDemo();
    showNotice(Modo.fallbackNotice(error));
  }
}

function newRequestId() {
  if (window.crypto?.randomUUID) return `loja-${window.crypto.randomUUID()}`;
  return `loja-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

async function createRealOrder(formEl) {
  if ($("#checkout-submit").dataset.sending) return;
  const data = new FormData(formEl);
  const form = {
    nome: String(data.get("nome") || ""), telefone: String(data.get("telefone") || ""),
    rua: String(data.get("rua") || ""), numero: String(data.get("numero") || ""),
    complemento: String(data.get("complemento") || ""), referencia: String(data.get("referencia") || ""),
    bairroNome: String(data.get("bairroNome") || ""), zona: $("#bairro").value,
    fulfillment: checkoutFulfillment,
    paymentMethod: checkoutPaymentMethod,
    installments: selectedInstallments(),
    changeForCents: selectedChangeForCents(),
    cupom: String(data.get("cupom") || ""),
    loyaltyCode: String(data.get("fidelidadeCodigo") || ""),
    customerToken: checkoutCustomerToken(),
    useLoyalty: data.get("useLoyalty") === "on" ||
      !savedCustomer?.loyalty?.benefits?.length,
    observacao: String(data.get("observacao") || ""),
    scheduledFor: null,
    origin: Modo.originFromUrl(location.search),
    addressId: selectedAddressId || "",
    addressLabel: String(data.get("addressLabelCustom") || "").trim() ||
      String(data.get("addressLabel") || "Outro"),
    addressMakePrimary: data.get("addressMakePrimary") === "on",
    // Aceite único do cadastro rápido vai explícito no pedido; sem
    // ele (cliente já cadastrado), o servidor reaproveita a escolha
    // já feita e nunca renova marketing nem revoga a partir daqui.
    consent: pendingConsent,
  };
  if (form.scheduledFor && !Number.isFinite(form.scheduledFor)) {
    toast("Escolha uma data e hora válidas para o agendamento."); return;
  }
  if (form.fulfillment === "delivery" && !form.bairroNome.trim()) { toast("Informe o nome do bairro."); $("#bairro-nome").focus(); return; }
  const slug = Modo.slugFromUrl(location.search, location.pathname);
  const sansId = Modo.buildCreateOrderInput({ slug, requestId: "", cart, form });
  if (form.paymentMethod !== "pix" || form.fulfillment === "delivery") {
    const totals = cartTotals();
    if (!totals.quoted) {
      scheduleQuote();
      toast("Aguarde a cotação da entrega e confira o total antes de confirmar.");
      return;
    }
    sansId.expectedTotalCents = totals.totalCents;
  }
  if (form.paymentMethod === "pix") sansId.pixVersion = checkoutMethods().find(m=>m.method==="pix")?.version || "";
  lastRequest = Modo.requestIdFor(sansId, lastRequest, newRequestId);
  const input = { ...sansId, requestId: lastRequest.requestId,
    expressToken: storedToken(EXPRESS_TOKEN_KEY),
    accountToken: storedToken(ACCOUNT_TOKEN_KEY),
    accountDeviceId: accountDeviceId() };
  const submit = $("#checkout-submit");
  submit.dataset.sending = "1";
  submit.disabled = true; submit.textContent = "Criando pedido…";
  try {
    const order = await callShop("createOrder", input);
    const isPix = (order?.payment?.method || form.paymentMethod) === "pix";
    const isCard = ["credit","debito"].includes(order?.payment?.method || form.paymentMethod);
    if (!order?.code || (isPix && !order?.pix?.brCode) ||
        (isCard && !order?.card?.publicKey)) {
      toast(order?.message || "O pedido não pôde ser criado agora. Nada foi cobrado.");
      return;
    }
    discardBag();
    lastSeenNoticeId = null;
    realOrder = { code: order.code, phone: input.customer.phone };
    if (order.customerProfile?.customerToken && slug) {
      try {
        localStorage.setItem(customerTokenKey(slug),
          order.customerProfile.customerToken);
      } catch { /* aparelho sem storage: o pedido continua acessível */ }
    }
    if (order.customerProfile?.crossStore?.expressToken) {
      try {
        localStorage.setItem(EXPRESS_TOKEN_KEY,
          order.customerProfile.crossStore.expressToken);
      } catch { /* sem storage: o pedido continua acessível */ }
    }
    if (order.customerProfile?.crossStore?.revoked) {
      try { localStorage.removeItem(EXPRESS_TOKEN_KEY); } catch { /* ok */ }
      crossSuggestion = null; crossWasGranted = false;
    }
    if (slug && (order.customerProfile?.customerToken ||
        order.customerProfile?.crossStore?.expressToken)) {
      loadSavedCustomer(slug).catch(() => {});
    }
    if (isCard) {
      trackOrderView = order;
      await showCardPayment(order);
      return;
    }
    if (!isPix) {
      showRealTrack(order);
      return;
    }
    $("#pix-receiver").textContent = order.pix.receiverName || realStore.name;
    $("#pix-intro").firstChild.textContent = "Pague direto para ";
    $("#qr-demo").hidden = true;
    $("#pix-copy-label").textContent = "Pix copia-e-cola da loja";
    $("#pix-code").value = order.pix.brCode;
    $("#pix-amount").textContent = money((order.pix.amountCents ?? order.totalCents) / 100);
    realPixProvider = order.pix.provider || "mercadopago";
    trackOrderView = order;
    const direct = realPixProvider === "manual";
    $("#paid-btn").textContent = direct ? "Já paguei · avisar loja" : "Já paguei · verificar";
    $("#pix-local-qr")?.remove();
    if (window.qrcode) {
      try {
        const qr = window.qrcode(0,"M");
        qr.addData(order.pix.brCode);
        qr.make();
        const image = new Image();
        image.id = "pix-local-qr";
        image.src = qr.createDataURL(5,20);
        image.alt = "QR Code Pix deste pedido";
        image.style.cssText = "display:block;width:min(100%,260px);margin:auto";
        $("#qr-demo").after(image);
      } catch { /* O código copia e cola continua disponível. */ }
    }
    $("#pix-fine").textContent = direct ?
      `Confira o beneficiário ${order.pix.receiverName} e o valor no seu banco. Após pagar, avise a loja e aguarde a conferência. Não pague novamente.` :
      `Pedido ${order.code}. Abra o app do seu banco, escolha Pix copia-e-cola, confira o recebedor (${order.pix.receiverName || realStore.name}) e o valor antes de confirmar. Quem recebe é a loja, não a Express. Depois de pagar, não precisa avisar nem enviar comprovante: a confirmação é automática e esta tela mostra "Pagamento confirmado" em segundos, com a página aberta. Se fechar a página, acompanhe depois com o código do pedido e seu telefone.`;
    openSheet("pix");
    // Já verifica aguardando o Pix (5 s com a página visível): quando
    // o webhook confirmar no servidor, a tela troca sozinha para o
    // acompanhamento com "Pix confirmado", sem refresh manual.
    scheduleTrackPoll();
  } catch (error) {
    // Erro do servidor/rede: nenhum pedido fingido; retry reusa o requestId.
    if (input.expectedTotalCents !== undefined) {
      lastQuote = null;
      renderCart();
    }
    console.warn("createOrder falhou.", error?.code || error);
    toast(error?.message || "Não foi possível criar o pedido agora. Confira os dados e tente de novo — nada foi cobrado.");
  } finally {
    delete submit.dataset.sending;
    submit.disabled = !!cartMinimum().missing;
    syncCheckoutOptions();
  }
}

function loadMercadoPagoSdk() {
  if (window.MercadoPago) return Promise.resolve(window.MercadoPago);
  if (mercadoPagoSdkPromise) return mercadoPagoSdkPromise;
  mercadoPagoSdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://sdk.mercadopago.com/js/v2";
    script.async = true;
    script.onload = () => window.MercadoPago
      ? resolve(window.MercadoPago)
      : reject(new Error("SDK do Mercado Pago indisponível."));
    script.onerror = () => reject(new Error(
      "Não foi possível carregar o formulário seguro do Mercado Pago."));
    document.head.appendChild(script);
  });
  return mercadoPagoSdkPromise;
}

async function showCardPayment(order) {
  trackOrderView = order;
  $("#card-receiver").textContent = order.storeName || realStore?.name || "a loja";
  $("#card-amount").textContent = money(order.totalCents / 100);
  const installments = order.card?.installments ||
    order.payment?.installments || 1;
  $("#card-installments").textContent = `em ${installments}x`;
  $("#card-fee").textContent = order.payment?.feeText
    ? `Taxa de processamento: ${order.payment.feeText}` +
      (order.paymentFeeCents
        ? ` (${money(order.paymentFeeCents / 100)} já incluída no total)` : "")
    : "";
  const status = $("#card-status");
  status.textContent = order.card?.lastError ||
    "Carregando formulário seguro do Mercado Pago…";
  openSheet("card");
  scheduleTrackPoll();
  try {
    if (cardBrickController?.unmount) {
      await cardBrickController.unmount().catch(() => {});
    }
    $("#card-payment-brick").innerHTML = "";
    const MercadoPago = await loadMercadoPagoSdk();
    const mp = new MercadoPago(order.card.publicKey, { locale: "pt-BR" });
    const bricks = mp.bricks();
    cardBrickController = await bricks.create("cardPayment",
      "card-payment-brick", {
        initialization: {
          amount: order.totalCents / 100,
        },
        customization: {
          paymentMethods: {
            maxInstallments: installments,
            minInstallments: installments,
          },
          visual: { style: { theme: "default" } },
        },
        callbacks: {
          onReady: () => {
            status.textContent = order.card?.lastError ||
              "Preencha o cartão no formulário seguro e confirme.";
          },
          onSubmit: async (formData) => {
            status.textContent = "Processando pagamento… não feche esta tela.";
            try {
              const result = await callShop("payCard", {
                ...realOrder,
                requestId: newRequestId(),
                token: formData.token,
                paymentMethodId: formData.payment_method_id,
                issuerId: formData.issuer_id || "",
                installments: Number(formData.installments) || installments,
                payer: formData.payer || {},
              });
              trackOrderView = result;
              const outcome = result.paymentOutcome || {};
              if (outcome.approved) {
                toast("Pagamento confirmado ✓ Seu pedido foi aceito pela loja.");
                showRealTrack(result);
              } else if (outcome.pending) {
                status.textContent = outcome.message ||
                  "Cartão em análise. Aguarde a confirmação automática.";
                scheduleTrackPoll();
              } else {
                status.textContent = outcome.message ||
                  "Cartão recusado. Confira os dados ou tente outro cartão/Pix.";
                toast(status.textContent);
                // Novo token para nova tentativa, sem refazer o pedido.
                await showCardPayment(result);
              }
            } catch (error) {
              status.textContent = error?.message ||
                "Não foi possível processar o cartão agora. Tente outro cartão/Pix.";
              toast(status.textContent);
              throw error;
            }
          },
          onError: (error) => {
            console.warn("Card Payment Brick:", error?.message || error);
            status.textContent =
              "Confira os dados do cartão no formulário seguro e tente de novo.";
          },
        },
      });
  } catch (error) {
    status.textContent = error?.message ||
      "Não foi possível abrir o pagamento com cartão agora. Tente Pix ou fale com a loja.";
  }
}

function showRealTrack(order) {
  const help = $("#track-help");
  if (help.dataset.code !== order.code || !help.firstElementChild) {
    const request = realOrder;
    help.dataset.code = order.code;
    window.DeliverySupport.mount(help,callShop,{order,phone:request?.phone,active:()=>request===realOrder});
  }
  trackOrderView = order;
  trackStep = Modo.statusStep(order);
  $("#order-code").textContent = order.code;
  $("#order-code-suffix").textContent = "";
  const msg = $("#track-message");
  const pagamentoConfirmado = order.pixStatus === "confirmed" &&
    !["rejected", "expired", "cancelled"].includes(order.status);
  msg.textContent = pagamentoConfirmado
    ? `Pagamento confirmado ✓ ${order.message || "Seu pedido foi aceito pela loja."}`
    : (order.message || "");
  msg.hidden = !msg.textContent;
  // Linha do tempo do cliente (acompanhamento): etapas, horários,
  // preparo, retirada e rastreio/chegada quando houver corrida.
  const journeyChanged = window.DeliveryJourney ? window.DeliveryJourney.render($("#journey"), order) : false;
  if (journeyChanged) toast($("#journey .journey-change")?.textContent || "Seu pedido avançou.");
  renderTimeline();
  const payCardBtn = $("#track-pay-card");
  if (payCardBtn) {
    const canPayCard = ["credit","debito"].includes(order.payment?.method) &&
      ["awaiting_payment", "awaiting_confirmation"].includes(order.status) &&
      order.card?.publicKey;
    payCardBtn.hidden = !canPayCard;
    if (canPayCard) {
      $("#track-payment").hidden = false;
      $("#track-payment-text").textContent =
        order.status === "awaiting_confirmation"
          ? "Cartão em análise pelo Mercado Pago. Se precisar tentar de novo, toque abaixo."
          : "Falta concluir o pagamento com cartão no formulário seguro do Mercado Pago.";
    }
  }
  window.LojaAvaliacao?.mountTrack($("#track-review"), order, {
    callShop, toast, channel: "link",
    code: realOrder?.code || order.code, phone: realOrder?.phone || "",
  });
  const scheduleBox = $("#track-schedule");
  if (order.scheduledFor && !Modo.isTerminal(order)) {
    scheduleBox.hidden = false;
    $("#track-schedule-text").textContent =
      `${Modo.isPickupOrder(order) ? "Retirada agendada" : "Entrega agendada"} para ${fmtDateTime(order.scheduledFor)}. A loja prepara perto do horário.`;
    const input = $("#track-reschedule-when");
    const label = scheduleBox.querySelector("label");
    if (label?.firstChild) {
      label.firstChild.textContent = Modo.isPickupOrder(order)
        ? "Remarcar retirada para" : "Remarcar para";
    }
    input.min = toLocalInput(Date.now() + (realStore?.scheduling?.leadMinutes ?? 60) * 60000);
    if (!input.value) input.value = toLocalInput(order.scheduledFor);
  } else scheduleBox.hidden = true;
  const advance = $("#track-advance");
  advance.disabled = Modo.isTerminal(order);
  advance.textContent = Modo.isTerminal(order) ? "Pedido encerrado" : "Atualizar status";
  openSheet("track");
  scheduleTrackPoll();
}

/* Verificação do acompanhamento: 5 s só enquanto aguarda Pix e com
 * a página visível (retorno imediato após a confirmação do Mercado
 * Pago no servidor); nos demais estados, 30 s. Aba oculta pausa (sem
 * custo) e voltar para a aba verifica na hora. Fechar a folha para.
 * Não é push: com a página fechada nenhum aviso chega por aqui. */
function awaitingPixOrder(order) {
  return Boolean(order) &&
    ["awaiting_payment", "awaiting_confirmation"].includes(order.status) &&
    (!order.payment || order.payment.method === "pix");
}
function awaitingPaymentOrder(order) {
  return Boolean(order) &&
    ["awaiting_payment", "awaiting_confirmation"].includes(order.status);
}
function scheduleTrackPoll(delayMs) {
  if (trackTimer) { clearTimeout(trackTimer); trackTimer = null; }
  if (!realOrder || !trackOrderView || Modo.isTerminal(trackOrderView)) return;
  if ($("#checkout").hidden) return;
  const delay = Number.isFinite(delayMs) ? delayMs
    : awaitingPaymentOrder(trackOrderView) && !document.hidden ? 5000 : 30000;
  trackTimer = setTimeout(() => {
    trackTimer = null;
    if (document.hidden) { scheduleTrackPoll(30000); return; }
    refreshRealStatus({ background: true });
  }, delay);
}
document.addEventListener("visibilitychange", () => {
  // Voltou do app do banco: confere já se o Pix caiu.
  if (!document.hidden && realOrder && trackOrderView &&
      !$("#checkout").hidden &&
      (!$("#step-pix").hidden || !$("#step-track").hidden) &&
      !Modo.isTerminal(trackOrderView)) {
    refreshRealStatus({ background: true });
  }
});

async function refreshRealStatus({ background = false } = {}) {
  if (!realOrder || !callShop || trackPolling) return;
  trackPolling = true;
  const previous = trackOrderView;
  try {
    const order = await callShop("orderStatus",
      { ...realOrder, channel: "link",
        ...(lastSeenNoticeId ? { ackEventIds: [lastSeenNoticeId] } : {}) });
    // A tela mostra o estado atual: o aviso mais recente conta como
    // visto na próxima verificação (dashboard do lojista).
    lastSeenNoticeId = order.updates?.latest?.id || lastSeenNoticeId;
    if (order.pix?.provider) realPixProvider = order.pix.provider;
    const pixJustConfirmed = awaitingPaymentOrder(previous) &&
      order.pixStatus === "confirmed";
    if ($("#checkout").hidden) { trackOrderView = order; return; }
    if (!$("#step-pix").hidden && awaitingPixOrder(order)) {
      trackOrderView = order;
      scheduleTrackPoll();
      return;
    }
    if (!$("#step-card").hidden && awaitingPaymentOrder(order) &&
        ["credit","debito"].includes(order.payment?.method)) {
      trackOrderView = order;
      const status = $("#card-status");
      if (status && order.status === "awaiting_confirmation") {
        status.textContent = "Cartão em análise pelo Mercado Pago. Aguarde a confirmação automática.";
      }
      scheduleTrackPoll();
      return;
    }
    if (!$("#step-pix").hidden || !$("#step-card").hidden || !$("#step-track").hidden) {
      showRealTrack(order);
      if (pixJustConfirmed) {
        toast("Pagamento confirmado ✓ Seu pedido foi aceito pela loja.");
      }
    } else {
      trackOrderView = order;
      if (pixJustConfirmed) {
        toast("Pagamento confirmado ✓ Seu pedido foi aceito pela loja.");
      }
    }
  } catch (error) {
    console.warn("orderStatus falhou.", error?.code || error);
    if (!background) {
      toast("Não foi possível atualizar o status agora. Tente de novo em instantes.");
    }
    // Falha de rede na verificação automática: tenta de novo espaçado,
    // sem repetir aviso na tela a cada ciclo.
    if (background) scheduleTrackPoll(15000);
  } finally {
    trackPolling = false;
  }
}

async function reportRealPaid() {
  if (!realOrder || !callShop) return;
  if (trackOrderView?.payment?.method &&
      trackOrderView.payment.method !== "pix") return;
  const btn = $("#paid-btn");
  btn.disabled = true;
  try {
    const order = await callShop("reportPaid", realOrder);
    if (order.pix?.provider) realPixProvider = order.pix.provider;
    toast(order.pixStatus === "confirmed"
      ? "Pagamento confirmado ✓ Seu pedido foi aceito pela loja."
      : realPixProvider === "manual" ? "Loja avisada. Aguarde a conferência." : "A confirmação é automática e aparece aqui em segundos.");
    showRealTrack(order);
  } catch (error) {
    console.warn("reportPaid falhou.", error?.code || error);
    toast(error?.message || "Não foi possível avisar a loja agora. Guarde o código do pedido e tente de novo.");
  } finally {
    btn.disabled = false;
  }
}

renderTimeline(); initDashboard();
/* Com slug: tenta a loja real (pendente/bloqueada/inexistente têm tela
 * própria; erro de rede degrada para a demonstração identificada).
 * Sem slug: demonstração, mas regiões/taxas são buscadas do servidor
 * (deliveryZones) — nunca lista fixa no cliente. */
const lojaSlug = Modo.slugFromUrl(location.search, location.pathname);
const lojaParam = new URLSearchParams(location.search).get("loja");
if (lojaSlug) loadRealStore(lojaSlug);
else if (lojaParam) {
  showStoreState(Modo.storefrontErrorState({ code: "functions/not-found" }),
    lojaParam.slice(0, 60));
}
  // Sem slug: quem decide é a sessão (painel real), o login ou a escolha
  // explícita da demonstração — nada é renderizado como exemplo antes.


window.DeliverySession.watch(()=>{
  if (mode==="real" && !document.body.classList.contains("dash-open")) location.reload();
});

window.ShopAssistant?.install({
  review:async(kind,operationId)=>isDemoDash() ? {allowed:true,quota:null} :
    callShop("useAssistant",{kind,operationId}),
  stats:()=>dash.stats,
  products:()=>dash.products || [],
});
