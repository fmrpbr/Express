"use strict";
/* Vitrine Express Delivery: lojas reais aprovadas, pedidos e perfil do
 * cliente neste aparelho. Dados do cliente só aparecem com prova segura:
 * sessão do cliente no aparelho. Código e telefone servem só para o pedido. */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brl = (c) => c == null ? "" : `R$ ${(c / 100).toFixed(2).replace(".", ",")}`;
const norm = (s) => String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const SHOP_URL = "https://southamerica-east1-express-entregas-2-testes.cloudfunctions.net/shop";
const TOKEN_PREFIX = "express-delivery-cliente-";
const EXPRESS_TOKEN_KEY = "express-delivery-cliente-express";

async function callShop(action, input = {}) {
  const r = await fetch(SHOP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: { action, input } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error?.message || "indisponível agora");
  return j.result;
}

/* Ícones modernos em SVG (traço), sem emoji como ícone principal. */
const ICON = {
  restaurantes: '<path d="M7 3v8M4.5 3v4a2.5 2.5 0 0 0 5 0V3M7 11v10M17 3c-1.8 1.6-2.6 4-2.6 6.4 0 2 .9 3.1 2.6 3.1V21"/>',
  farmacias: '<rect x="3" y="8" width="18" height="8" rx="4" transform="rotate(-45 12 12)"/><path d="m8.5 8.5 7 7"/>',
  pets: '<circle cx="6" cy="10" r="1.8"/><circle cx="10.5" cy="6.5" r="1.8"/><circle cx="15.5" cy="6.5" r="1.8"/><circle cx="19" cy="10.5" r="1.8"/><path d="M12 11c3 0 5.5 2.4 5.5 5 0 1.8-1.4 3-3.2 3-1 0-1.5-.4-2.3-.4s-1.3.4-2.3.4c-1.8 0-3.2-1.2-3.2-3 0-2.6 2.5-5 5.5-5Z"/>',
  bebidas: '<path d="M6 3h12l-1.2 18a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8Z"/><path d="M6.7 9h10.6M14 3l2.5-1"/>',
  mercados: '<path d="M3 4h2l2.4 12.2A2 2 0 0 0 9.4 18h8.9a2 2 0 0 0 2-1.6L22 8H6"/><circle cx="10" cy="21" r="1"/><circle cx="18" cy="21" r="1"/>',
  acai: '<path d="M4 11h16a8 8 0 0 1-16 0Z"/><path d="M8 11c0-3 2-5 4.5-5.5M13 5.5c1.8-.8 3.8.2 4.5 2"/>',
  hamburguer: '<path d="M4 10a8 6 0 0 1 16 0Z"/><path d="M3 14c2 1.6 4-1.4 6 0s4-1.4 6 0 4-1.4 6 0M5 18h14a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3Z"/>',
  pizzas: '<path d="M4 5c5-2 11-2 16 0L12 20Z"/><circle cx="10" cy="9" r="1.4"/><circle cx="14.5" cy="12" r="1.4"/>',
  doces: '<path d="M5 21h14l-1.5-8h-11Z"/><path d="M7 13a5 5 0 1 1 10 0M12 5.5V3"/>',
  assistencia: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  bag: '<path d="M6 8h12l-1 12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2Z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6"/>',
  chev: '<path d="m9 5 7 7-7 7"/>',
  pin: '<path d="M12 21s-7-5.5-7-11a7 7 0 1 1 14 0c0 5.5-7 11-7 11Z"/><circle cx="12" cy="10" r="2.6"/>',
  ticket: '<path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 1 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 1 0 0-4Z"/><path d="M13 7v2M13 11v2M13 15v2"/>',
  heart: '<path d="M12 20.5S4 15.5 4 9.8A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 2.8c0 5.7-8 10.7-8 10.7Z"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z"/><path d="m9 12 2 2 4-4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  chat: '<path d="M21 12a9 9 0 0 1-13.2 8L3 21l1.1-4.6A9 9 0 1 1 21 12Z"/>',
  truck: '<path d="M3 7h11v10H3zM14 10h4l3 3v4h-7z"/><circle cx="7" cy="19" r="1.8"/><circle cx="17" cy="19" r="1.8"/>',
};
const iconKey = (category) => {
  const key = norm(category).replace(/[^a-z]/g, "");
  const map = {
    restaurantes: "restaurantes", restaurante: "restaurantes",
    farmacias: "farmacias", farmacia: "farmacias",
    pets: "pets", petshop: "pets", bebidas: "bebidas",
    mercados: "mercados", mercado: "mercados", acai: "acai",
    hamburguer: "hamburguer", lanches: "hamburguer",
    pizzas: "pizzas", pizzaemassas: "pizzas", doces: "doces",
    eletronicos: "assistencia", assistenciatecnica: "assistencia", marmitas: "restaurantes",
    acaiesobremesas: "acai",
  };
  return map[key] || "bag";
};
const iconFor = category => ICON[iconKey(category)];
const svg = (paths) => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;

const CATEGORIES = ["Restaurantes", "Farmácias", "Pets", "Bebidas", "Mercados",
  "Açaí", "Hambúrguer", "Pizzas", "Doces", "Assistência Técnica"];

let stores = [];
let filter = "";
let category = "";
let profilesLoaded = null; // [{slug, token, store, profile, expressOffers, crossStore}]

const logo = (st) => st.logoUrl
  ? `<img class="logo" src="${esc(st.logoUrl)}" alt="" loading="lazy">`
  : `<span class="avatar" aria-hidden="true">${esc((st.name || "?").slice(0, 2).toUpperCase())}</span>`;

/* Retirada/pagamentos resumidos da loja (marketplace do servidor;
 * sem os campos, nada é inventado). */
function paymentSummary(st) {
  const methods = Array.isArray(st.paymentMethods) ? st.paymentMethods
    : st.paymentConfig
      ? Object.entries(st.paymentConfig)
          .filter(([, cfg]) => cfg?.enabled === true)
          .map(([method]) => ({ method }))
      : [];
  const parts = [];
  for (const m of methods) {
    const short = m.method === "pix" ? "Pix"
      : m.method === "cash" ? "Dinheiro"
      : ["debit", "credit"].includes(m.method) ? "Cartão na maquininha" : "";
    if (short && !parts.includes(short)) parts.push(short);
  }
  return parts.join(" · ");
}
function meta(st) {
  const state = st.acceptingOrders
    ? '<span class="open">Aberta agora</span>'
    : `<span class="closed">${st.paused ? "Pausada" : "Fechada agora"}</span>`;
  const parts = [esc(st.category), state];
  const rating = window.LojaAvaliacao?.ratingLineHtml(st.rating);
  if (rating) parts.push(rating);
  if (st.prepMinutes) parts.push(`${st.prepMinutes} min`);
  const dd = st.deliveryDiscount;
  if (st.freeDelivery) parts.push("entrega grátis");
  else if (dd && dd.type !== "none" && dd.minOrderCents) {
    const what = dd.type === "free" ? "entrega grátis"
      : dd.type === "price" ? `entrega por ${brl(dd.value)}`
      : dd.type === "percent" ? `${dd.value}% off na entrega`
      : `${brl(dd.value)} off na entrega`;
    parts.push(`${what} a partir de ${brl(dd.minOrderCents)}`);
  } else if (st.minDeliveryFeeCents != null) {
    parts.push(st.minDeliveryFeeCents === 0 ? "entrega grátis"
      : `entrega a partir de ${brl(st.minDeliveryFeeCents)}`);
  }
  if (st.hasPromotion && st.promotionLabel) {
    parts.push(`<span class="promo-badge">${esc(st.promotionLabel)}</span>`);
  }
  if (st.pickup?.enabled) {
    parts.push(`<span class="pickup-badge">Retirada no local${st.pickup.minutes ? ` · ~${st.pickup.minutes} min` : ""}</span>`);
  }
  const payments = paymentSummary(st);
  if (payments) parts.push(esc(payments));
  return parts.join(" · ");
}

function rail(el, list) {
  el.innerHTML = list.length
    ? list.map((st) => `<a class="store" href="${esc(st.link)}">${logo(st)}<b>${esc(st.name)}</b><small>${meta(st)}</small></a>`).join("")
    : '<p class="muted">Nenhuma loja aprovada ainda.</p>';
}

const FAV_KEY = "express-delivery-favoritas";
function favoriteSlugs() {
  try { return JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); }
  catch { return []; }
}
function toggleFavorite(slug) {
  const list = favoriteSlugs();
  const next = list.includes(slug)
    ? list.filter((x) => x !== slug) : [slug, ...list].slice(0, 30);
  try { localStorage.setItem(FAV_KEY, JSON.stringify(next)); } catch { /* ok */ }
  return next;
}

function deliveryArea(st) {
  if ($("bairro").selectedIndex <= 0) return null;
  return st.areas?.find(a => a.zone === $("bairro").value);
}
function listedFee(st) {
  return $("bairro").selectedIndex > 0 && st.areas
    ? deliveryArea(st)?.deliveryFeeCents : st.minDeliveryFeeCents;
}

function cardInfo(st) {
  const rating = window.LojaAvaliacao?.ratingLineHtml(st.rating);
  const open = st.acceptingOrders;
  const zone = $("bairro").selectedIndex > 0 ? $("bairro").value : "";
  const area = deliveryArea(st);
  const fee = listedFee(st);
  const delivery = zone && st.areas && !area ? "Sem entrega neste bairro"
    : fee === 0 || st.freeDelivery ? "Entrega grátis"
    : fee == null ? "" : ("Entrega " + (area ? "" : "a partir de ") + brl(fee));
  const day = new Intl.DateTimeFormat("en-US", {
    weekday: "short", timeZone: "America/Sao_Paulo"
  }).format(new Date());
  const hours = st.hours?.[["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].indexOf(day)];
  const times = [rating, Number(st.prepMinutes) > 0 && esc(st.prepMinutes) + " min de preparo",
    Number(st.deliveryMinutes) > 0 && esc(st.deliveryMinutes) + " min de entrega"].filter(Boolean);
  return `<span class="status ${open ? "open" : "closed"}">${open ? "Aberta agora" : st.paused ? "Pausada" : st.openNow ? "Indisponível" : "Fechada agora"}</span>
    ${hours?.open && hours.close ? esc(hours.open + " – " + hours.close) : ""}
    ${times.length ? '<span class="times">' + times.join(" · ") + "</span>" : ""}
    ${delivery ? '<span class="fee">' + svg(ICON.truck) + esc(delivery) + "</span>" : ""}
    ${st.minOrderCents > 0 ? '<span class="card-minimum">Mínimo ' + brl(st.minOrderCents) + "</span>" : ""}
    ${st.hasPromotion && st.promotionLabel ? '<span class="promo-badge">' + esc(st.promotionLabel) + "</span>" : ""}`;
}

// A vitrine resumida não contém os nomes dos produtos nem os horários.
async function loadDetails(queue) {
  while (queue.length) {
    const st = queue.shift();
    try {
      const info = await callShop("getStorefront", { slug: st.slug });
      st.hours = info.hours;
      st.areas = info.areas;
      st.menu = info.products || [];
      st.products = (info.products || []).map(item => item.name).join(" ");
      if (typeof info.acceptingOrders === "boolean") st.acceptingOrders = info.acceptingOrders;
    } catch { /* conserva o resumo público */ }
  }
}

function matchesCategory(st) {
  const tags = [st.category, ...(st.categories || [])].map(norm);
  const aliases = { restaurantes: /restaurante|marmita|lanche|pizza|hamburguer/,
    farmacias: /farmacia|drogaria/, pets: /pet/, eletronicos: /eletronic|assistencia tecnica|celular/,
    mercado: /mercado/ };
  return !category || tags.some(t => aliases[norm(category)]?.test(t) || t.includes(norm(category)));
}

function recommendations(list, query) {
  const favs = favoriteSlugs();
  const chosen = list.filter(st => favs.includes(st.slug));
  $("personal").hidden = Boolean(query || category || filter || !chosen.length);
  if (!$("personal").hidden) rail($("favorites-rail"), chosen);
  const box = $("compare");
  box.hidden = true;
  if (query.length < 2) return;
  const matches = list.flatMap(st => (st.menu || [])
    .filter(p => p.available !== false && norm(p.name).includes(query) && Number.isInteger(p.priceCents))
    .map(p => ({ st, name: p.name, price: p.promoPriceCents ?? p.priceCents })))
    .sort((a,b) => a.price - b.price).slice(0, 5);
  if (!matches.length) return;
  box.hidden = false;
  box.innerHTML = `<strong>Muse · comparar produtos</strong>
    <p class="muted">Preço inicial do cardápio, sem adicionais e entrega. Confira a quantidade e as opções na loja.</p>
    ${matches.map(({ st, name, price }) => `<a class="relationship-row" href="${esc(st.link)}">
      <span>${esc(name)}<small>${esc(st.name)} · ${st.acceptingOrders ? "Aberta" : "Indisponível"}</small></span>
      <b>${brl(price)}</b></a>`).join("")}`;
}

function render() {
  const q = norm($("busca").value.trim());
  const list = stores.filter((st) =>
    (!q || norm(`${st.name} ${st.products || ""} ${st.category} ${(st.categories || []).join(" ")}`).includes(q)) &&
    matchesCategory(st) &&
    (filter !== "abertas" || st.acceptingOrders) &&
    (filter !== "ofertas" || st.hasPromotion || st.freeDelivery));
  const ord = $("ordenar").value;
  const free = st => listedFee(st) === 0 || (st.freeDelivery && ($("bairro").selectedIndex <= 0 || Boolean(deliveryArea(st))));
  list.sort((a, b) => ord === "gratis" ? Number(free(b)) - Number(free(a))
    : ord === "nome" ? a.name.localeCompare(b.name)
    : ord === "taxa" ? (listedFee(a) ?? 1e9) - (listedFee(b) ?? 1e9)
    : ord === "tempo" ? (a.prepMinutes ?? 999) - (b.prepMinutes ?? 999)
    : Number(b.acceptingOrders) - Number(a.acceptingOrders) || b.productCount - a.productCount);
  recommendations(list, q);
  $("lista").innerHTML = list.length
    ? list.map((st) => `<div class="card">${logo(st)}
        <a class="card-main" href="${esc(st.link)}"><span class="card-body"><h3>${esc(st.name)}</h3>
        <span class="desc">${esc(st.description || st.category)}</span>
        <span class="meta">${cardInfo(st)}</span>
        </span><span class="tag" data-kind="${iconKey(st.category)}">${svg(iconFor(st.category))}${esc(st.category)}</span></a>
        <button type="button" class="fav-btn${favoriteSlugs().includes(st.slug) ? " on" : ""}"
          data-fav="${esc(st.slug)}" aria-pressed="${favoriteSlugs().includes(st.slug)}"
          aria-label="Favoritar ${esc(st.name)}">${svg(ICON.heart)}</button>
        <span class="chev">${svg(ICON.chev)}</span></div>`).join("")
    : `<p class="muted">Nenhuma loja real aprovada encontrada${category ? ` em ${esc(category)}` : ""}. Novas lojas aparecem aqui após aprovação.</p>`;
  document.querySelectorAll("[data-filter]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.filter === filter && (filter || !category))));
  document.querySelectorAll("[data-cat]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.cat === category)));
}

/* ---------- Pedidos e perfil do cliente ---------- */
let centralProfile = null;
function expressToken() {
  try { return localStorage.getItem(EXPRESS_TOKEN_KEY) || ""; } catch { return ""; }
}
const CENTRAL = "@express";
function addressEntry(slug) {
  return slug === CENTRAL ? centralProfile : profilesLoaded?.find(x => x.slug === slug);
}
async function saveAddresses(entry, addresses) {
  if (entry.slug === CENTRAL) {
    return callShop("updateExpressProfile", { expressToken: entry.token, addresses });
  }
  return callShop("updateCustomerProfile", { slug: entry.slug, customerToken: entry.token, addresses });
}
async function stopSharing() {
  await callShop("revokeCrossStore", { expressToken: expressToken() });
  localStorage.removeItem(EXPRESS_TOKEN_KEY);
  for (const { slug, choice } of localChoices()) saveLocalChoice(slug, { ...choice, crossStore: false });
  centralProfile = null;
}

function deviceTokens() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(TOKEN_PREFIX) || key === EXPRESS_TOKEN_KEY) continue;
      const token = localStorage.getItem(key);
      if (token) out.push({ slug: key.slice(TOKEN_PREFIX.length), token });
    }
  } catch { /* aparelho sem armazenamento */ }
  return out;
}

async function loadProfiles() {
  if (profilesLoaded) return profilesLoaded;
  const tokens = deviceTokens();
  const results = await Promise.all(tokens.map(async ({ slug, token }) => {
    try {
      const result = await callShop("customerProfile", { slug, customerToken: token });
      return result?.profile ? { slug, token, ...result } : null;
    } catch { return null; }
  }));
  profilesLoaded = results.filter(Boolean);
  return profilesLoaded;
}

const fmtDate = (ms) => ms
  ? new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
  : "";

function orderCard({ slug, storeName, order, phone }) {
  const items = (order.items || []).map((i) => `${i.qty}× ${i.name}`).join(", ");
  return `<article class="order-card" data-order-code="${esc(order.code)}" data-order-phone="${esc(phone || "")}">
    <h3>${esc(storeName || slug)}</h3>
    <p><span class="status">${esc(order.code)}</span>${order.at || order.createdAt ? ` · ${esc(fmtDate(order.at || order.createdAt))}` : ""}${order.totalCents != null ? ` · ${brl(order.totalCents)}` : ""}</p>
    ${items ? `<p>${esc(items)}</p>` : ""}
    ${order.fulfillment === "pickup" ? `<p><span class="pickup-badge">Retirada no local</span></p>` : ""}
    ${order.payment?.label ? `<p class="muted">Pagamento: ${esc(order.payment.label)}</p>` : ""}
    <div class="order-status"></div>
    <div class="order-review" hidden></div>
    <div class="btn-row">
      <button type="button" class="btn-soft" data-track>Acompanhar</button>
      <a class="btn-soft" href="../?loja=${encodeURIComponent(slug)}&origem=vitrine">Pedir de novo</a>
    </div>
  </article>`;
}

async function renderPedidos() {
  const box = $("pedidos-lista");
  box.innerHTML = '<p class="muted">Buscando seus pedidos neste aparelho…</p>';
  const profiles = await loadProfiles();
  const orders = profiles.flatMap((p) =>
    (p.profile.orders?.length ? p.profile.orders
      : (p.profile.lastOrder ? [p.profile.lastOrder] : []))
      .map((order) => ({ slug: p.slug, storeName: p.store?.name,
        order, phone: p.profile.phone })))
    .sort((a, b) => (b.order.at || 0) - (a.order.at || 0));
  box.innerHTML = orders.length
    ? orders.map(orderCard).join("")
    : `<div class="empty"><div class="icon">${svg(ICON.bag)}</div>
       <strong>Nenhum pedido guardado neste aparelho</strong><br>
       Quando você pedir e permitir guardar seus dados na loja, seu histórico aparece aqui.
       Para acompanhar um pedido feito sem guardar, use o código + telefone abaixo.</div>`;
}

let currentTrack;
async function watchCustomerOrder(out, code, phone, card) {
  const state = {};
  if (currentTrack) {
    clearTimeout(currentTrack.timer);
    if (currentTrack.body?.isConnected)
      currentTrack.body.lastElementChild.textContent = "Consulta pausada · acompanhe novamente para atualizar";
  }
  currentTrack = state;
  out.textContent = "Consultando situação…";
  const active = () => currentTrack === state && out.isConnected && !out.closest("[hidden]");
  async function update() {
    if (!active()) return;
    if (!document.hidden) {
      try {
        const view = await callShop("orderStatus", { code, phone, channel: "vitrine",
          ...(state.seen ? {ackEventIds:[state.seen]} : {}) });
        if (!active()) return;
        if (document.hidden) return schedule();
        if (!state.body) {
          out.innerHTML = '<p class="order-identity"></p><section class="journey" aria-label="Andamento do pedido"></section><p class="order-pay"></p><div class="order-help"></div><p class="muted" role="status"></p>';
          state.body = out.querySelector(".journey");
          window.DeliverySupport.mount(out.querySelector(".order-help"),callShop,{order:view,phone});
        }
        if (!state.body.isConnected) return;
        out.querySelector(".order-identity").textContent = card ? "" :
          [view.storeName,view.code,brl(view.totalCents)].filter(Boolean).join(" · ");
        window.DeliveryJourney.render(state.body,view);
        state.seen = view.updates?.latest?.id;
        const terminal = window.LojaModo.isTerminal(view);
        out.querySelector(".order-pay").textContent = terminal ? "" : [
          window.LojaModo.customerPaymentInstruction(view,n=>brl(Math.round(n*100))),
          view.fulfillment === "pickup" && view.pickupInstructions
        ].filter(Boolean).join(" · ");
        const info = out.lastElementChild;
        info.textContent = "";
        if (card && terminal) window.LojaAvaliacao?.mountTrack(
          card.querySelector(".order-review"),view,{callShop,code,phone,channel:"perfil",
            toast:msg=>{info.textContent=msg;}});
        if (terminal) return;
      } catch (error) {
        if (!active()) return;
        if (!state.body) {
          out.textContent = error.message || "Não foi possível consultar agora.";
          return;
        }
        out.lastElementChild.textContent = "Sem atualização. Mostrando o último status disponível.";
      }
    }
    schedule();
  }
  function schedule() { state.timer = setTimeout(update,30000); }
  await update();
}
function trackInto(card,code,phone) {
  return watchCustomerOrder(card.querySelector(".order-status"),code,phone,card);
}

const CHOICE_PREFIX = "express-delivery-consentimento-";
function localChoices() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(CHOICE_PREFIX)) continue;
      const choice = JSON.parse(localStorage.getItem(key) || "null");
      if (choice) out.push({ slug: key.slice(CHOICE_PREFIX.length), choice });
    }
  } catch { /* ok */ }
  return out;
}
function saveLocalChoice(slug, consent) {
  try {
    localStorage.setItem(CHOICE_PREFIX + slug, JSON.stringify({
      reuse: consent.reuse === true,
      storeOffers: consent.storeOffers === true,
      expressOffers: consent.expressOffers === true,
      crossStore: consent.crossStore === true, at: Date.now(),
    }));
  } catch { /* ok */ }
}
const maskPhone = (phone) => {
  const d = String(phone || "").replace(/\D/g, "");
  return d.length >= 4 ? `(${d.slice(0, 2)}) •••••-${d.slice(-4)}` : phone;
};
const initials = (name) => String(name || "?").trim().split(/\s+/)
  .slice(0, 2).map((w) => w[0]).join("").toUpperCase();
function switchRow(slug, name, label, granted, icon) {
  return `<label class="switch-row"><span class="menu-ico">${svg(icon)}</span>
    <span class="switch-label">${esc(label)}</span>
    <input type="checkbox" class="switch" data-consent="${esc(name)}"
      data-consent-slug="${esc(slug)}" ${granted ? "checked" : ""}
      aria-label="${esc(label)}"></label>`;
}
function consentOf(p) {
  return {
    reuse: p.profile.consents?.reuse?.granted === true,
    storeOffers: p.profile.consents?.storeOffers?.granted === true,
    expressOffers: p.expressOffers?.granted === true,
    crossStore: p.crossStore?.granted === true,
  };
}
function addressForm(slug, a, index) {
  const v = a || { label: "Casa", street: "", number: "", complement: "",
    neighborhood: "", isPrimary: false };
  return `<form class="addr-form" data-addr-form="${esc(slug)}" data-addr-index="${index}">
    <strong>${a ? esc(v.label || "Outro") : "Novo endereço"}${v.isPrimary ? " · principal" : ""}</strong>
    <label>Nome do endereço<input name="label" maxlength="30" value="${esc(v.label || "")}" placeholder="Casa, Trabalho…"></label>
    <label>Rua<input name="street" required value="${esc(v.street)}"></label>
    <label>Número<input name="number" required value="${esc(v.number)}"></label>
    <label>Complemento<input name="complement" value="${esc(v.complement || "")}"></label>
    <label>Bairro<input name="neighborhood" required value="${esc(v.neighborhood)}"></label>
    <label class="switch-row"><span class="switch-label">Endereço principal</span>
      <input type="checkbox" class="switch" name="isPrimary" ${v.isPrimary ? "checked" : ""}></label>
    <div class="btn-row"><button class="btn" type="submit">Salvar endereço</button>
    ${a ? `<button class="btn-soft danger" type="button" data-addr-delete="${index}">Apagar</button>` : ""}</div>
  </form>`;
}

async function renderPerfil() {
  const box = $("perfil-conteudo");
  box.innerHTML = '<p class="muted">Buscando seu perfil neste aparelho…</p>';
  const profiles = await loadProfiles();
  centralProfile = null;
  const token = expressToken();
  if (token) {
    try {
      const profile = await callShop("expressProfile", { expressToken: token });
      centralProfile = { slug: CENTRAL, token, profile, store: { name: "Express Delivery · entre lojas" } };
    } catch { /* Exibe aviso e mantém a sessão para nova tentativa. */ }
  }
  $("recover-stores").innerHTML = centralProfile ? profiles.filter(p =>
    p.profile.phone === centralProfile.profile.phone && p.profile.consents?.reuse?.granted)
    .map(p => `<label class="switch-row"><input type="checkbox" data-recover-store="${esc(p.slug)}">
      <span>Incluir ${esc(p.store.name)}</span></label>`).join("") : "";
  const choices = localChoices();
  const favs = favoriteSlugs();
  if (!token && !profiles.length && !choices.length && !favs.length) {
    box.innerHTML = `<div class="empty"><div class="icon">${svg(ICON.user)}</div>
      <strong>Nenhum perfil guardado neste aparelho</strong><br>
      Ao pedir em uma loja, você escolhe uma única vez o que quer guardar.
      Sem essa permissão, nada fica guardado e o pedido funciona igual,
      acompanhado pelo código + telefone na aba Pedidos.</div>`;
    return;
  }
  const first = centralProfile?.profile || profiles[0]?.profile;
  const addressBooks = centralProfile ? [centralProfile, ...profiles] : profiles;
  const allOrders = profiles.flatMap((p) =>
    (p.profile.orders?.length ? p.profile.orders
      : (p.profile.lastOrder ? [p.profile.lastOrder] : []))
      .map((order) => ({ slug: p.slug, storeName: p.store?.name,
        order, phone: p.profile.phone })))
    .sort((a, b) => (b.order.at || 0) - (a.order.at || 0));
  const allCoupons = profiles.flatMap((p) =>
    (p.coupons || []).map((c) => ({ ...c, slug: p.slug,
      storeName: p.store?.name || p.slug })));
  // Fidelidade por loja (progresso só com consentimento de guardar
  // dados naquela loja; benefício com código e validade).
  const loyaltyStores = profiles
    .filter((p) => p.loyalty && (p.loyalty.enabled ||
      (p.loyalty.benefits || []).length))
    .map((p) => ({ slug: p.slug, storeName: p.store?.name || p.slug,
      loyalty: p.loyalty }));
  const offers = profiles.filter(p => p.highlightedCoupon);
  const loyaltyBenefitCount = loyaltyStores.reduce(
    (sum, entry) => sum + (entry.loyalty.benefits || []).length, 0);
  const favStores = favs.map((slug) =>
    stores.find((st) => st.slug === slug) || { slug, name: slug,
      link: `../?loja=${encodeURIComponent(slug)}&origem=vitrine` });
  const menuRow = (icon, label, badge) =>
    `<summary><span class="menu-ico">${svg(icon)}</span>
      <span class="menu-label">${esc(label)}</span>
      ${badge ? `<span class="badge">${badge}</span>` : ""}
      <span class="chev">${svg(ICON.chev)}</span></summary>`;
  box.innerHTML = `
    ${token && !centralProfile ? '<p role="status">Cadastro Express indisponível. Confira sua sessão e tente novamente.</p>' : ""}
    ${first ? `<article class="profile-head">
      <span class="profile-avatar" aria-hidden="true">${esc(initials(first.name))}</span>
      <span class="profile-who"><strong>${esc(first.name)}</strong>
      <small>${esc(maskPhone(first.phone))}</small></span>
      <details class="edit-name"><summary class="btn-soft">Editar</summary>
        <form data-name-form><label>Seu nome
          <input name="nome" required value="${esc(first.name)}"></label>
          <button class="btn" type="submit">Salvar nome</button></form>
      </details>
    </article>` : ""}
    <div class="menu-card">
      <details class="menu-item club">${menuRow(ICON.ticket, "Express Club", offers.length + loyaltyBenefitCount || "")}
        <div class="menu-body"><p>Benefícios das lojas, sem mensalidade. Consulte códigos e regras em Fidelidade e Promoções.</p>
        ${offers.map(p => `<div class="coupon"><strong>${esc(p.store.name)} · oferta para você</strong>
          <span class="coupon-code">${esc(p.highlightedCoupon.code)}
            <button type="button" class="btn-soft" data-copy-coupon="${esc(p.highlightedCoupon.code)}">Copiar</button></span></div>`).join("")}
        ${loyaltyStores.map(({storeName,loyalty}) => `<div class="coupon"><strong>${esc(storeName)}</strong>
          ${loyalty.enabled ? `<progress max="${Number(loyalty.ordersRequired) || 1}" value="${Number(loyalty.progress) || 0}"></progress>` : ""}
          <span>${esc(loyalty.message || "")}</span>
          ${(loyalty.benefits || []).map(b => `<span>${esc(b.benefitLabel)} · vence em ${esc(fmtDate(b.expiresAt))}</span>`).join("")}</div>`).join("")}
        ${!offers.length && !loyaltyStores.length ? "<p>Nenhum benefício disponível no momento.</p>" : ""}</div>
      </details>
      <details class="menu-item">${menuRow(ICON.bag, "Meus pedidos", allOrders.length || "")}
        <div class="menu-body">${allOrders.length
          ? allOrders.map(orderCard).join("")
          : "<p>Nenhum pedido guardado. Peça em uma loja e permita guardar para ver o histórico aqui.</p>"}</div>
      </details>
      <details class="menu-item">${menuRow(ICON.pin, "Endereços salvos", "")}
        <div class="menu-body">${addressBooks.length ? addressBooks.map((p) => `
          <h4>${esc(p.store?.name || p.slug)}</h4>
          ${(p.profile.addresses || []).map((a, i) =>
            `<details class="addr-item"><summary><strong>${esc(a.label || "Outro")}${a.isPrimary ? " · principal" : ""}</strong><br>
              ${esc(a.street)}, ${esc(a.number)}${a.complement ? ` · ${esc(a.complement)}` : ""} · ${esc(a.neighborhood)}</summary>
              ${addressForm(p.slug, a, i)}</details>`).join("")}
          ${(p.profile.addresses || []).length < 5
            ? `<details class="addr-item"><summary>Adicionar endereço</summary>
               ${addressForm(p.slug, null, -1)}</details>` : "<p>Limite de 5 endereços nesta loja.</p>"}
          `).join("") : "<p>Nenhum endereço guardado. Eles aparecem aqui quando você permite guardar nesta loja.</p>"}
        </div>
      </details>
      <details class="menu-item">${menuRow(ICON.ticket, "Promoções e cupons", allCoupons.length || "")}
        <div class="menu-body">${allCoupons.length ? allCoupons.map((c) => `
          <div class="coupon"><strong>${esc(c.storeName)}</strong>
            <span>${c.type === "percent" ? `${c.value}% de desconto` : `${brl(c.value)} de desconto`}
            ${c.minOrderCents ? ` · pedido mínimo ${brl(c.minOrderCents)}` : ""}
            ${c.endsAt ? ` · até ${esc(fmtDate(c.endsAt))}` : ""}</span>
            <span class="coupon-code">${esc(c.code)}
              <button type="button" class="btn-soft" data-copy-coupon="${esc(c.code)}">Copiar</button></span>
          </div>`).join("")
          : "<p>Nenhuma promoção ativa nas suas lojas agora. Quando uma loja criar um cupom, ele aparece aqui.</p>"}
        </div>
      </details>
      <details class="menu-item">${menuRow(ICON.ticket, "Fidelidade", loyaltyBenefitCount || "")}
        <div class="menu-body">${loyaltyStores.length ? loyaltyStores.map(({ storeName, loyalty }) => `
          <div class="coupon"><strong>${esc(storeName)}</strong>
            <span>${esc(loyalty.message || "")}</span>
            ${loyalty.enabled ? `<span>${loyalty.progress || 0} de ${loyalty.ordersRequired} pedidos concluídos para ganhar ${esc(loyalty.benefitLabel || "o benefício")}</span>` : ""}
            ${(loyalty.benefits || []).map((b) => `
            <span>Benefício disponível: <strong>${esc(b.benefitLabel || "")}</strong>${b.minOrderCents ? ` · pedido mínimo ${brl(b.minOrderCents)}` : ""} · válido até ${esc(fmtDate(b.expiresAt))}. Aplicado automaticamente no fechamento desta loja, ou use o código no chat/Muse (não acumula com cupom).</span>
            <span class="coupon-code">${esc(b.code)}
              <button type="button" class="btn-soft" data-copy-coupon="${esc(b.code)}">Copiar</button></span>`).join("")}
          </div>`).join("")
          : "<p>Nenhuma loja sua tem fidelidade ativa agora. Quando tiver, seu progresso aparece aqui — ele só conta com a permissão de guardar seus dados naquela loja.</p>"}
        </div>
      </details>
      <details class="menu-item">${menuRow(ICON.heart, "Lojas favoritas", favStores.length || "")}
        <div class="menu-body">${favStores.length ? favStores.map((st) => `
          <div class="fav-row"><a href="${esc(st.link)}"><strong>${esc(st.name)}</strong></a>
            <button type="button" class="fav-btn on" data-fav="${esc(st.slug)}"
              aria-pressed="true" aria-label="Remover ${esc(st.name)} das favoritas">${svg(ICON.heart)}</button></div>`).join("")
          : "<p>Toque no coração de uma loja para guardá-la aqui, neste aparelho.</p>"}
        ${centralProfile ? '<button data-sync-favorites class="btn-soft">Salvar favoritas no perfil Express</button>' : '<p class="muted">Favoritas ficam guardadas só neste aparelho.</p>'}</div>
      </details>
    </div>
    <div class="menu-card">
      <div class="menu-item static">
        <p class="menu-title"><span class="menu-ico">${svg(ICON.shield)}</span>
          <span class="menu-label">Privacidade e consentimentos</span></p>
        <p class="muted">Seu cadastro é da Express Delivery, não de cada loja. Escolha aqui uma única vez e mude quando quiser, com efeito imediato — o checkout não pergunta de novo. A loja vê os dados do pedido.</p>
        ${profiles.map((p) => { const c = consentOf(p); return `
          <h4>${esc(p.store?.name || p.slug)}</h4>
          ${switchRow(p.slug, "reuse", "Guardar meus dados nesta loja para pedir mais rápido", c.reuse, ICON.user)}
          ${switchRow(p.slug, "inApp", "Receber destaques no Express Club por 12 meses com base nos pedidos guardados", p.inAppOffers, ICON.ticket)}
          ${switchRow(p.slug, "storeOffers", "Receber ofertas desta loja no WhatsApp", c.storeOffers, ICON.chat)}`; }).join("")}
        ${profiles.length ? (() => { const c = consentOf(profiles[0]); return `
          <h4>Express Delivery</h4>
          ${switchRow(profiles[0].slug, "expressOffers", "Receber ofertas da Express Delivery no WhatsApp", c.expressOffers, ICON.truck)}
          ${switchRow(profiles[0].slug, "crossStore", "Usar meu endereço Express entre lojas", Boolean(centralProfile), ICON.pin)}`; })()
          : choices.map(({ slug, choice }) => `
          <h4>${esc(slug)} (neste aparelho)</h4>
          ${switchRow(slug, "reuse", "Guardar meus dados nesta loja para pedir mais rápido", choice.reuse, ICON.user)}
          ${switchRow(slug, "storeOffers", "Receber ofertas desta loja no WhatsApp", choice.storeOffers, ICON.chat)}
          ${switchRow(slug, "expressOffers", "Receber ofertas da Express Delivery no WhatsApp", choice.expressOffers, ICON.truck)}
          `).join("")}
        ${!profiles.length && centralProfile ? switchRow(CENTRAL, "crossStore", "Usar meu endereço Express entre lojas", true, ICON.pin) : ""}
        <p class="profile-msg" aria-live="polite"></p>
        ${addressBooks.length ? `<div class="btn-row">
          <button type="button" class="btn-soft" data-export-all>Baixar meus dados</button>
        </div>` : ""}
      </div>
    </div>
    <div class="menu-card">
      <button type="button" class="delete-account" data-delete-account>
        <span class="menu-ico">${svg(ICON.trash)}</span> Apagar minha conta</button>
      <p class="muted delete-note">Apaga dados guardados, consentimentos, endereços e favoritas deste aparelho. Pedidos encerrados ficam anonimizados.</p>
    </div>
    ${allOrders.length ? `<h3 class="last-title">Último pedido</h3>
      ${orderCard(allOrders[0])}` : ""}`;
}

/* ---------- Navegação ---------- */
function showView(name) {
  const target = name === "lojas" ? "inicio" : name;
  for (const view of ["inicio", "pedidos", "perfil"]) {
    $(`view-${view}`).hidden = view !== target;
  }
  document.querySelectorAll("[data-view]").forEach((b) => {
    if (b.dataset.view === name) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  if (name === "lojas") {
    $("lojas").scrollIntoView({ behavior: "smooth" });
  } else {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  if (name === "pedidos") renderPedidos();
  if (name === "perfil") renderPerfil();
}

async function load() {
  try {
    const d = await callShop("marketplace", {});
    stores = d.stores || [];
    const city = d.cityName || "Aracruz";
    $("titulo-lojas").textContent = "Lojas em " + city;
    $("bairro").options[0].textContent = city;
    render();
    const queue = [...stores];
    Promise.all([loadDetails(queue), loadDetails(queue)]).then(render);
    try {
      const z = await callShop("deliveryZones", {});
      $("bairro").innerHTML = "<option>" + esc(city) + "</option>" +
        (z.areas || []).map((a) => `<option>${esc(a.zone)}</option>`).join("");
    } catch { /* localização continua Aracruz */ }
    rail($("top"), stores.slice(0, 10));
    let last = [];
    try { last = JSON.parse(localStorage.getItem("express-delivery-ultimas") || "[]"); } catch { last = []; }
    const ultimas = stores.filter((st) => last.includes(st.slug));
    if (ultimas.length) {
      $("ultimas-sec").hidden = false;
      rail($("ultimas"), ultimas);
    }
    const cats = [...new Set([...CATEGORIES, ...(d.categories || [])])];
    $("atalhos").innerHTML = ["Restaurantes", "Farmácias", "Pets", "Eletrônicos", "Mercado"]
      .map((c) => `<button type="button" data-cat="${esc(c)}" aria-pressed="false">${svg(c === "Restaurantes" ? ICON.hamburguer : iconFor(c))}${esc(c)}</button>`).join("");
    $("categorias").innerHTML = cats.map((c) =>
      `<button type="button" class="cat" data-cat="${esc(c)}" aria-pressed="false">
         <span class="icon">${svg(iconFor(c))}</span>${esc(c)}</button>`).join("");
    render();
  } catch {
    $("lista").innerHTML = '<p class="muted">Vitrine indisponível agora. Tente recarregar em instantes.</p>';
    rail($("top"), []);
  }
}

document.addEventListener("click", async (e) => {
  const viewBtn = e.target.closest("[data-view]");
  if (viewBtn) { showView(viewBtn.dataset.view); return; }

  const catBtn = e.target.closest("[data-cat]");
  if (catBtn) {
    category = category === catBtn.dataset.cat ? "" : catBtn.dataset.cat;
    render();
    $("lojas").scrollIntoView({ behavior: "smooth" });
    return;
  }
  const filterBtn = e.target.closest("[data-filter]");
  if (filterBtn) {
    filter = filterBtn.dataset.filter;
    if (!filter) category = "";
    render();
    return;
  }

  const trackBtn = e.target.closest("[data-track]");
  if (trackBtn) {
    const card = trackBtn.closest("[data-order-code]");
    trackInto(card, card.dataset.orderCode, card.dataset.orderPhone);
    return;
  }

  const favBtn = e.target.closest("[data-fav]");
  if (favBtn) {
    toggleFavorite(favBtn.dataset.fav);
    render();
    if (!$("view-perfil").hidden) renderPerfil();
    return;
  }
  if (e.target.closest("[data-sync-favorites]") && centralProfile) {
    const favorites = [...new Set([...favoriteSlugs(), ...(centralProfile.profile.favorites || [])])];
    if (favorites.length > 30) { alert("O perfil aceita até 30 favoritas."); return; }
    if (!confirm("Combinar as favoritas deste aparelho com as do perfil Express?")) return;
    try {
      await callShop("updateExpressProfile", { expressToken: centralProfile.token, favorites });
      localStorage.setItem(FAV_KEY, JSON.stringify(favorites));
      await renderPerfil();
      render();
      alert("Favoritas salvas no perfil Express.");
    } catch { alert("Não foi possível sincronizar as favoritas."); }
    return;
  }
  const copyBtn = e.target.closest("[data-copy-coupon]");
  if (copyBtn) {
    try { await navigator.clipboard.writeText(copyBtn.dataset.copyCoupon);
      copyBtn.textContent = "Copiado";
    } catch { copyBtn.textContent = copyBtn.dataset.copyCoupon; }
    return;
  }
  if (e.target.closest("[data-export-all]")) {
    try {
      if ((expressToken() && !centralProfile) || deviceTokens().length !== (profilesLoaded || []).length) {
        throw new Error("Não foi possível obter todos os perfis. Confira sua sessão e tente novamente.");
      }
      const data = {
        express: centralProfile?.profile || null,
        stores: await Promise.all((profilesLoaded || []).map(entry =>
          callShop("exportCustomerData", { slug: entry.slug, customerToken: entry.token }))),
      };
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(
        [JSON.stringify(data, null, 2)], { type: "application/json" }));
      a.download = "meus-dados-express-delivery.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (error) { window.alert(error.message || "Não foi possível baixar agora."); }
    return;
  }
  if (e.target.closest("[data-delete-account]")) {
    if (!window.confirm("Apagar minha conta? Dados guardados, consentimentos e endereços serão apagados e pedidos encerrados anonimizados.")) return;
    try {
      if (deviceTokens().length !== (profilesLoaded || []).length) {
        throw new Error("Há perfis indisponíveis. Confira sua sessão antes de apagar a conta.");
      }
      if (expressToken()) await stopSharing();
      for (const entry of profilesLoaded || []) {
        await callShop("deleteCustomerProfile",
          { slug: entry.slug, customerToken: entry.token });
        try { localStorage.removeItem(TOKEN_PREFIX + entry.slug); } catch { /* ok */ }
      }
      try {
        localStorage.removeItem(EXPRESS_TOKEN_KEY);
        localStorage.removeItem(FAV_KEY);
        for (const { slug } of localChoices()) {
          localStorage.removeItem(CHOICE_PREFIX + slug);
        }
      } catch { /* ok */ }
      profilesLoaded = null;
      renderPerfil();
    } catch (error) { window.alert(error.message || "Não foi possível apagar agora."); }
    return;
  }
  const addrDelete = e.target.closest("[data-addr-delete]");
  if (addrDelete) {
    const form = addrDelete.closest("[data-addr-form]");
    const slug = form.dataset.addrForm;
    const entry = addressEntry(slug);
    if (!entry || !window.confirm("Apagar este endereço guardado?")) return;
    const addresses = (entry.profile.addresses || [])
      .filter((_, i) => i !== Number(addrDelete.dataset.addrDelete));
    try {
      await saveAddresses(entry, addresses);
      profilesLoaded = null; renderPerfil();
    } catch (error) { window.alert(error.message || "Não foi possível apagar agora."); }
    return;
  }

  const storeLink = e.target.closest('a[href*="loja="]');
  if (storeLink) {
    try {
      const slug = new URL(storeLink.href).searchParams.get("loja");
      const last = [slug, ...JSON.parse(
        localStorage.getItem("express-delivery-ultimas") || "[]")
        .filter((x) => x !== slug)].slice(0, 8);
      localStorage.setItem("express-delivery-ultimas", JSON.stringify(last));
    } catch { /* ok */ }
  }
});

$("bairro").addEventListener("change", render);
$("todas").onclick = () => {
  $("busca").value = category = filter = "";
  $("ordenar").selectedIndex = 0;
  render();
  showView("lojas");
};
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) {
  $("voz").hidden = false;
  $("voz").onclick = () => {
    const voice = new Speech();
    voice.lang = "pt-BR";
    voice.onresult = event => {
      $("busca").value = event.results[0][0].transcript;
      render();
    };
    voice.onerror = () => $("busca").focus();
    voice.start();
  };
}
$("busca").addEventListener("input", render);
$("ordenar").addEventListener("change", render);
$("pedido-busca").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  const code = String(data.get("codigo") || "").trim();
  const phone = String(data.get("telefone") || "").trim();
  const box = $("pedido-busca-resultado");
  await watchCustomerOrder(box,code,phone);
});

document.addEventListener("change", async (e) => {
  const input = e.target.closest("[data-consent]");
  if (!input) return;
  const slug = input.dataset.consentSlug;
  const name = input.dataset.consent;
  const entry = (profilesLoaded || []).find((x) => x.slug === slug);
  const msg = document.querySelector(".profile-msg");
  if (name === "inApp" && entry) {
    input.disabled = true;
    try {
      await callShop("appOffers", { slug, customerToken: entry.token, enabled: input.checked });
      profilesLoaded = null;
      await renderPerfil();
    } catch {
      input.checked = !input.checked;
      if (msg) msg.textContent = "Não foi possível salvar a escolha.";
    } finally { input.disabled = false; }
    return;
  }
  if (name === "crossStore") {
    input.disabled = true;
    try {
      if (input.checked) {
        const result = await callShop("enableExpressProfile", {
          slug, customerToken: entry.token, crossStore: true,
        });
        localStorage.setItem(EXPRESS_TOKEN_KEY, result.expressToken);
      } else {
        if (!window.confirm("Remover os endereços compartilhados da Express? Os históricos das lojas serão mantidos.")) {
          input.checked = true; return;
        }
        await stopSharing();
      }
      profilesLoaded = null;
      await renderPerfil();
    } catch (error) {
      input.checked = !input.checked;
      if (msg) msg.textContent = error.message || "Não foi possível alterar o compartilhamento.";
    } finally { input.disabled = false; }
    return;
  }
  if (!entry) {
    // Sem perfil no servidor: a escolha vive só neste aparelho.
    const current = localChoices().find((x) => x.slug === slug)?.choice || {};
    saveLocalChoice(slug, { ...current, [name]: input.checked });
    if (msg) msg.textContent = "Escolha salva neste aparelho.";
    return;
  }
  const consent = { ...consentOf(entry), crossStore: Boolean(centralProfile), [name]: input.checked };
  if (name === "reuse" && !input.checked &&
      !window.confirm("Desligar apaga endereços, favoritos e histórico guardados nesta loja. Continuar?")) {
    input.checked = true; return;
  }
  input.disabled = true;
  try {
    await callShop("updateCustomerProfile", {
      slug, customerToken: entry.token,
      consent: { explicit: true, ...consent },
    });
    saveLocalChoice(slug, consent);
    profilesLoaded = null;
    await renderPerfil();
    const next = document.querySelector(".profile-msg");
    if (next) next.textContent = "Consentimento atualizado com efeito imediato.";
  } catch (error) {
    input.checked = !input.checked;
    input.disabled = false;
    if (msg) msg.textContent = error.message || "Não foi possível atualizar agora.";
  }
});

document.addEventListener("submit", async (e) => {
  const addrForm = e.target.closest("[data-addr-form]");
  const nameForm = e.target.closest("[data-name-form]");
  if (!addrForm && !nameForm) return;
  e.preventDefault();
  try {
    if (nameForm) {
      const nome = String(new FormData(nameForm).get("nome") || "").trim();
      if (centralProfile) {
        await callShop("updateExpressProfile", { expressToken: centralProfile.token, name: nome });
      } else {
        const entry = profilesLoaded[0];
        await callShop("updateCustomerProfile", { slug: entry.slug, customerToken: entry.token, name: nome });
      }
    } else {
      const slug = addrForm.dataset.addrForm;
      const index = Number(addrForm.dataset.addrIndex);
      const entry = addressEntry(slug);
      if (!entry) return;
      const data = new FormData(addrForm);
      const addresses = [...(entry.profile.addresses || [])];
      const address = {
        ...(index >= 0 ? addresses[index] : {}),
        label: String(data.get("label") || "Outro"),
        street: String(data.get("street") || ""),
        number: String(data.get("number") || ""),
        complement: String(data.get("complement") || ""),
        neighborhood: String(data.get("neighborhood") || ""),
        isPrimary: data.get("isPrimary") === "on",
      };
      if (address.isPrimary) addresses.forEach((a, i) => { addresses[i] = { ...a, isPrimary: false }; });
      if (index >= 0) addresses[index] = address;
      else addresses.push(address);
      await saveAddresses(entry, addresses);
    }
    profilesLoaded = null;
    renderPerfil();
  } catch (error) {
    window.alert(error.message || "Não foi possível salvar agora.");
  }
});

const aba = new URLSearchParams(location.search).get("aba");
if (aba === "perfil" || aba === "pedidos" || aba === "lojas") showView(aba);
load();
