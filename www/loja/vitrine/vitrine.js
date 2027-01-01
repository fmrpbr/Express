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
    method: "POST", keepalive: action === "trackVisit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: { action, input } }),
    ...(window.AbortSignal?.timeout
      ? {signal:AbortSignal.timeout(action==="marketplace"?12000:15000)} : {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw Object.assign(new Error(j.error?.message || "indisponível agora"),
    {code:String(j.error?.status || "").toLowerCase().replaceAll("_","-")});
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

let stores = [];
let filter = "";
let category = "";
let profilesLoaded = null; // [{slug, token, store, profile, expressOffers, crossStore}]

const logo = (st) => st.logoUrl
  ? `<img class="logo" src="${esc(st.logoUrl)}" alt="Logo de ${esc(st.name)}" loading="lazy">`
  : `<span class="avatar" aria-hidden="true">${esc((st.name || "?").slice(0, 2).toUpperCase())}</span>`;

/* Retirada/pagamentos resumidos da loja (marketplace do servidor;
 * sem os campos, nada é inventado). */
function paymentSummary(st) {
  const methods = Array.isArray(st.paymentMethods) ? st.paymentMethods : [];
  const parts = [];
  for (const m of methods) {
    if (m.enabled === false) continue;
    const short = m.method === "cash" ? "Dinheiro"
      : m.method === "pix" ? "Pix"
      : m.method === "credit" ? "Cartão de crédito"
      : m.method === "debito" ? "Cartão de débito" : "";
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
  try { const list = JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); return Array.isArray(list) ? list : []; }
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

const recentKey = "express-delivery-ultimas";
function recentSlugs() {
  try {
    const saved = JSON.parse(localStorage.getItem(recentKey));
    if (Array.isArray(saved)) return [...new Set(saved.filter(s=>typeof s==="string"))].slice(0,8);
  } catch { /* Navegação privada. */ }
  return [];
}
function recentStores() {
  const box = $("ultimas-sec");
  const recent = recentSlugs().map(slug=>stores.find(s=>s.slug===slug)).filter(Boolean);
  box.hidden = !recent.length || !$("active-search").hidden;
  if (box.hidden) box.open = false;
  $("recent-count").textContent = recent.length;
  $("ultimas").innerHTML = recent.map(st=>`<a href="${esc(st.link)}">
    ${logo(st)}<span><strong>${esc(st.name)}</strong><small>${st.acceptingOrders?"Aberta agora":"Não aceita pedidos agora"}</small></span>
    <span aria-hidden="true">›</span></a>`).join("");
}
$("clear-recent").onclick = ()=>{
  if (!confirm("Limpar as lojas visitadas neste aparelho? Seus pedidos e favoritos serão mantidos.")) return;
  try { localStorage.removeItem(recentKey); recentStores(); }
  catch { alert("Não foi possível limpar o histórico neste aparelho."); }
};
window.addEventListener("pageshow",event=>{if(event.persisted) recentStores();});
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

let bagExpiry;
function renderSavedBags() {
  const box = $("saved-bags");
  if (!box || !window.LojaModo?.savedBags) return;
  clearTimeout(bagExpiry);
  let bags = [];
  try { bags = window.LojaModo.savedBags(localStorage,stores,Date.now()); } catch { /* bloqueado */ }
  box.hidden = !bags.length;
  const body = box.querySelector("div");
  body.replaceChildren();
  if (!bags.length) {
    box.querySelector("summary").textContent = "";
    box.open = false;
    return;
  }
  box.querySelector("summary").textContent = bags.length===1
    ? "Continuar pedido · "+bags[0].store.name : bags.length+" sacolas salvas neste aparelho";
  for (const {store,key,expires,count} of bags) {
    const row = document.createElement("div");
    row.className = "relationship-row";
    const link = document.createElement("a");
    link.href = "/loja/?loja="+encodeURIComponent(store.slug)+"&origem=vitrine#resume-bag";
    link.style.overflowWrap = "anywhere";
    const until = new Date(expires).toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
    link.textContent = store.name+" · "+count+(count===1?" item":" itens");
    const info = document.createElement("small");
    info.style.display = "block";
    info.textContent = "Revisar até "+until;
    link.append(info);
    const remove = document.createElement("button");
    remove.className = "btn-soft";
    remove.textContent = "Apagar";
    remove.setAttribute("aria-label","Apagar sacola de "+store.name);
    remove.onclick = () => {
      try { localStorage.removeItem(key); renderSavedBags(); }
      catch { window.alert("Não foi possível apagar a sacola neste aparelho."); }
    };
    row.append(link,remove);
    body.append(row);
  }
  bagExpiry = setTimeout(renderSavedBags,Math.max(1,bags.at(-1).expires-Date.now()));
}
window.addEventListener("pageshow",renderSavedBags);
window.addEventListener("storage",e=>{
  if (!e.key || e.key.startsWith("express.delivery.bag.v1.")) renderSavedBags();
});

const eventsSent = new Set();
function measure(card, metric) {
  const {slug, origin} = card.dataset;
  const key = [slug,origin,metric,Math.floor((Date.now()-10800000)/86400000)].join("/");
  if (eventsSent.has(key)) return;
  try {
    let visitorId = localStorage.getItem("express-loja-visitante");
    if (!visitorId) {
      visitorId = crypto.randomUUID();
      localStorage.setItem("express-loja-visitante",visitorId);
    }
    eventsSent.add(key);
    callShop("trackVisit",{slug,origin,visitorId,metric}).catch(()=>eventsSent.delete(key));
  } catch { /* A navegação funciona mesmo sem armazenamento. */ }
}
const visibleHighlight = typeof IntersectionObserver === "function" && new IntersectionObserver(entries=>{
  for (const entry of entries) if (entry.isIntersecting && entry.intersectionRatio >= .5 && !document.hidden)
    measure(entry.target,"views");
},{threshold:.5});
function cityHighlights(list, featured, enabled) {
  const rail = $("city-rail");
  visibleHighlight?.disconnect?.();
  const ads = enabled ? list.filter(st=>st.sponsoredUntil > Date.now() && st.acceptingOrders && st.productCount) : [];
  if (ads.length) ads.push(...ads.splice(0,Math.floor(Date.now()/900000)%ads.length));
  const cards = featured && !ads.includes(featured) ? [featured,...ads] : ads;
  $("city-highlights").hidden = !cards.length;
  rail.innerHTML = cards.map(st=>{
    const origin = ads.includes(st) ? "patrocinado" : "destaque";
    return `<a class="city-card" data-slug="${esc(st.slug)}" data-origin="${origin}"
      href="/loja/?loja=${encodeURIComponent(st.slug)}&amp;origem=${origin}">
      <span class="city-photo">${st.coverUrl ? `<img alt="" src="${esc(st.coverUrl)}" loading="lazy">` : ""}
        <b>${ads.includes(st) ? "Patrocinado" : "Destaque"}${st.hasPromotion ? " · Com oferta" : ""}</b></span>
      <span class="city-name">${logo(st)}<strong>${esc(st.name)}</strong></span>
      <span class="meta">${cardInfo(st)}</span></a>`;
  }).join("");
  for (const card of rail.children) {
    visibleHighlight?.observe?.(card);
    card.onclick = ()=>measure(card,"clicks");
  }
}
let rotationSlot = -1;
function render() {
  const q = norm($("busca").value.trim());
  const list = stores.filter((st) =>
    (!q || norm(`${st.name} ${st.products || ""} ${st.category} ${(st.categories || []).join(" ")}`).includes(q)) &&
    matchesCategory(st) &&
    (filter !== "abertas" || st.acceptingOrders) &&
    (filter !== "ofertas" || st.hasPromotion || st.freeDelivery));
  const ord = $("ordenar").value;
  const sort = $("ordenar");
  sort.closest(".chips").classList.toggle("sorted", ord !== "relevancia");
  $("sort-label").textContent = ord === "relevancia" ? "Ordenar" : sort.selectedOptions[0].textContent;
  const summary = $("active-search");
  summary.hidden = !(q || filter || category || ord !== "relevancia");
  summary.querySelector("span").textContent = [list.length === 1 ? "1 loja" : list.length + " lojas", category].filter(Boolean).join(" · ");
  recentStores();
  $("merchant-invite").hidden = !summary.hidden || !stores.length;
  const score = st => st.rating?.count > 0 && Number.isFinite(st.rating.average) ? st.rating.average : -1;
  const free = st => listedFee(st) === 0 || (st.freeDelivery && ($("bairro").selectedIndex <= 0 || Boolean(deliveryArea(st))));
  list.sort((a, b) => ord === "gratis" ? Number(free(b)) - Number(free(a))
    : ord === "avaliacao" ? score(b)-score(a) || (b.rating?.count||0)-(a.rating?.count||0) || a.name.localeCompare(b.name,"pt-BR")
    : ord === "nome" ? a.name.localeCompare(b.name)
    : ord === "taxa" ? (listedFee(a) ?? 1e9) - (listedFee(b) ?? 1e9)
    : ord === "tempo" ? (a.prepMinutes ?? 999) - (b.prepMinutes ?? 999)
    : Number(b.acceptingOrders) - Number(a.acceptingOrders) || b.productCount - a.productCount);
  // Uma vaga por intervalo de 15 minutos, respeitando a busca e as ordenações explícitas.
  const eligible = list.filter(s=>s.spotlight && s.acceptingOrders && s.productCount)
    .sort((a,b)=>a.slug.localeCompare(b.slug));
  const featured = ord==="relevancia" && !q && eligible.length
    ? eligible[Math.floor(Date.now()/900000)%eligible.length] : null;
  if (featured) list.unshift(...list.splice(list.indexOf(featured),1));
  rotationSlot = Math.floor(Date.now()/900000);
  cityHighlights(list,featured,ord==="relevancia" && !q);
  recommendations(list, q);
  $("lista").innerHTML = list.length
    ? list.map((st) => `<div class="card">${logo(st)}
        <a class="card-main" href="${esc(st.link)}"><span class="card-body"><h3>${esc(st.name)}</h3>
        <span class="desc">${st===featured ? "<b>Destaque · </b>" : ""}${esc(st.description || st.category)}</span>
        <span class="meta">${cardInfo(st)}</span>
        </span><span class="tag" data-kind="${iconKey(st.category)}">${svg(iconFor(st.category))}${esc(st.category)}</span></a>
        <button type="button" class="fav-btn${favoriteSlugs().includes(st.slug) ? " on" : ""}"
          data-fav="${esc(st.slug)}" aria-pressed="${favoriteSlugs().includes(st.slug)}"
          aria-label="Favoritar ${esc(st.name)}">${svg(ICON.heart)}</button>
        <span class="chev">${svg(ICON.chev)}</span></div>`).join("")
    : stores.length && filter === "abertas" && !q && !category
      ? `<div class="state-box"><strong>Nenhuma loja aberta agora em Aracruz</strong><p>As lojas aprovadas aparecem aqui com o horário de funcionamento. Tem uma loja na cidade?</p><a class="btn state-cta" href="/cadastro/">Cadastrar minha loja</a></div>`
      : stores.length
        ? `<div class="state-box"><strong>Nenhuma loja encontrada${category ? ` em ${esc(category)}` : ""}</strong><p>Tente outra busca ou categoria.</p></div>`
        : `<div class="state-box"><strong>Nenhuma loja aberta agora em Aracruz</strong><p>Novas lojas aparecem aqui após aprovação. Tem uma loja na cidade?</p><a class="btn state-cta" href="/cadastro/">Cadastrar minha loja</a></div>`;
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
  if (slug === "@conta" && accountProfile) {
    return { slug, token: accountToken(),
      profile: accountProfile, store: { name: "Conta Express Delivery" } };
  }
  return slug === CENTRAL ? centralProfile : profilesLoaded?.find(x => x.slug === slug);
}
async function saveAddresses(entry, addresses) {
  if (entry.slug === "@conta") {
    const result = await callAccount("update", {
      accountToken: accountToken(), deviceId: accountDeviceId(),
      expressToken: expressToken(), addresses,
    });
    accountProfile = result.account;
    if (result.expressToken) {
      try { localStorage.setItem(EXPRESS_TOKEN_KEY, result.expressToken); }
      catch { /* ok */ }
    }
    return result;
  }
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
  accountProfile = null;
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


/* Conta do cliente da plataforma (Fabio, 2026-12-26): celular +
 * senha fora do pedido, aparelho reconhecido por identificador
 * aleatório deste navegador. SMS do Firebase só em aparelho não
 * reconhecido, recuperação de senha e reivindicação de cadastro
 * rápido já existente. Sem conta Google. */
const ACCOUNT_TOKEN_KEY = "express-delivery-conta-cliente";

let accountProfile = null;
let legacyProfile = null;
let accountSmsContext = null;
function accountDeviceId() { return window.DeliverySession.deviceId(); }

function accountToken() {
  try { return localStorage.getItem(ACCOUNT_TOKEN_KEY) || ""; }
  catch { return ""; }
}
const accountPhone = (value) => String(value || "").replace(/\D/g, "")
  .replace(/^55(?=\d{10,11}$)/, "");
function accountStatus(message = "") {
  const el = $("account-status");
  if (el) el.textContent = message;
}
async function callAccount(operation, input = {}) {
  return callShop("customerAccount", { operation, ...input });
}
function accountStoreProofs() {
  return deviceTokens().map(({ slug, token }) =>
    ({ slug, customerToken: token }));
}
function saveAccountResult(result) {
  if (!result?.account) return result;
  accountProfile = result.account;
  try {
    if (result.accountToken) {
      localStorage.setItem(ACCOUNT_TOKEN_KEY, result.accountToken);
    }
    if (result.expressToken) {
      localStorage.setItem(EXPRESS_TOKEN_KEY, result.expressToken);
    }
    for (const store of result.stores || []) {
      localStorage.setItem(TOKEN_PREFIX + store.slug, store.customerToken);
    }
    const favorites = [...new Set([...(result.account.favorites || []),
      ...favoriteSlugs()])].slice(0, 30);
    localStorage.setItem(FAV_KEY, JSON.stringify(favorites));
  } catch { /* sessão continua nesta página */ }
  profilesLoaded = null;
  centralProfile = null;
  return result;
}
async function loadAccountProfile() {
  const token = accountToken();
  if (!token) { accountProfile = null; return null; }
  if (accountProfile) return accountProfile;
  try {
    const result = await callAccount("session", {
      accountToken: token, deviceId: accountDeviceId(),
      expressToken: expressToken(),
    });
    if (result.expressToken) {
      try { localStorage.setItem(EXPRESS_TOKEN_KEY, result.expressToken); }
      catch { /* ok */ }
    }
    accountProfile = result.account;
    return accountProfile;
  } catch (error) {
    if (error.code==="unauthenticated" && accountToken()===token) {
      window.DeliverySession.clear();
      if (!accountToken()) location.replace("./?aba=perfil");
    }
    accountProfile = null;
    return null;
  }
}
function setAccountTab(tab) {
  document.querySelector(".account-tabs").hidden = false;
  document.querySelectorAll("[data-account-tab]").forEach((button) => {
    if (button.closest(".account-tabs")) {
      button.setAttribute("aria-selected", String(button.dataset.accountTab === tab));
    }
  });
  $("account-login-form").hidden = tab !== "login";
  $("account-register-form").hidden = tab !== "register";
  $("account-reset-form").hidden = tab !== "reset";
  if (tab !== "sms") $("account-sms").hidden = true;
}
function showAccountSms(context, message) {
  accountSmsContext = context;
  $("account-auth").hidden = false;
  document.querySelector(".account-tabs").hidden = true;
  $("account-session").hidden = true;
  $("account-login-form").hidden = true;
  $("account-register-form").hidden = true;
  $("account-reset-form").hidden = true;
  $("account-sms").hidden = false;
  $("account-sms-text").textContent = message ||
    "Enviaremos um código ao celular cadastrado.";
  $("account-sms-code").value = "";
  accountStatus("");
}
async function renderAccount(legacy = null) {
  const authBox = $("account-auth");
  const sessionBox = $("account-session");
  if (!authBox || !sessionBox) return null;
  const profile = await loadAccountProfile();
  if (!profile) {
    // Cadastro antigo (modelo anterior) reconhecido neste aparelho:
    // a sessao original valida quem e, entao nao parece deslogado
    // nem pede Entrar/Criar conta. So oferece criar a senha vinculada
    // ao celular ja cadastrado (Fabio, 2026-12-26).
    if (legacy?.name && legacy?.phone) {
      legacyProfile = legacy;
      authBox.hidden = true;
      sessionBox.hidden = false;
      $("account-intro").textContent =
        "Você já está reconhecido neste aparelho pelo seu cadastro. " +
        "Crie uma senha para entrar com celular e senha em qualquer aparelho.";
      sessionBox.innerHTML = `
    <div class="account-session-head">
      <span class="profile-avatar" aria-hidden="true">${esc(initials(legacy.name))}</span>
      <span class="profile-who"><strong>${esc(legacy.name)}</strong>
      <small>${esc(maskPhone(legacy.phone))} · cadastro reconhecido neste aparelho</small></span>
    </div>
    <form id="account-legacy-password-form" class="account-form">
      <label>E-mail<input name="email" required type="email" autocomplete="email" placeholder="seuemail@exemplo.com"></label>
      <label>Crie uma senha<input name="password" required type="password" minlength="8" autocomplete="new-password" placeholder="Pelo menos 8 caracteres"></label>
      <label>Repita a senha<input name="passwordConfirm" required type="password" minlength="8" autocomplete="new-password" placeholder="Repita a senha"></label>
      <details class="more-info account-terms">
        <summary>Ler os termos antes de aceitar</summary>
        <p>Ao tocar em <strong>Aceitar e criar senha</strong>, sua senha fica vinculada ao celular já cadastrado e vale para todas as lojas, com os mesmos consentimentos do Meu perfil. Você pode alterar consentimentos, trocar a senha ou apagar a conta aqui.</p>
      </details>
      <button class="btn" type="submit">Aceitar e criar senha</button>
    </form>
    <button type="button" id="account-logout" class="btn-soft">Remover acesso deste navegador</button>`;
      return null;
    }
    legacyProfile = null;
    authBox.hidden = false;
    document.querySelector(".account-tabs").hidden = false;
    sessionBox.hidden = true;
    sessionBox.innerHTML = "";
    $("account-intro").textContent =
      "Entre com celular e senha ou crie sua conta fora do pedido. " +
      "Ela vale para todas as lojas e guarda nome e endereço para " +
      "finalizar mais rápido.";
    return null;
  }
  legacyProfile = null;
  authBox.hidden = true;
  sessionBox.hidden = false;
  $("account-intro").textContent =
    "Conta vinculada ao seu celular e reconhecida neste aparelho.";
  const consent = profile.consent || {};
  const primary = (profile.addresses || []).find((a) => a.isPrimary) ||
    profile.addresses?.[0];
  const switchAccount = (name, label) => `<label class="switch-row">
    <span class="switch-label">${esc(label)}</span>
    <input type="checkbox" class="switch" data-account-consent="${name}"
      ${consent[name] ? "checked" : ""} aria-label="${esc(label)}"></label>`;
  sessionBox.innerHTML = `
    <div class="account-session-head">
      <span class="profile-avatar" aria-hidden="true">${esc(initials(profile.name))}</span>
      <span class="profile-who"><strong>${esc(profile.name)}</strong>
      <small>${esc(maskPhone(profile.phone))} · conta Express Delivery</small>
      ${primary ? `<small>${esc(primary.street)}, ${esc(primary.number)} · ${esc(primary.neighborhood)}</small>` : ""}</span>
    </div>
    <div>
      ${switchAccount("reuse", "Guardar meus dados para pedir mais rápido")}
      ${switchAccount("storeOffers", "Receber ofertas das lojas no WhatsApp")}
      ${switchAccount("expressOffers", "Receber ofertas da Express Delivery no WhatsApp")}
      ${switchAccount("crossStore", "Usar meu endereço Express entre lojas")}
    </div>
    <details class="more-info">
      <summary>Trocar minha senha</summary>
      <form id="account-password-form" class="account-form">
        <label>Senha atual<input name="currentPassword" required type="password" autocomplete="current-password"></label>
        <label>Nova senha<input name="password" required type="password" minlength="8" autocomplete="new-password"></label>
        <label>Repita a nova senha<input name="passwordConfirm" required type="password" minlength="8" autocomplete="new-password"></label>
        <button class="btn" type="submit">Trocar senha</button>
      </form>
    </details>
    <button class="btn-soft" type="button" id="account-logout">Sair da conta neste aparelho</button>`;
  return profile;
}
function fillAccountZones(areas) {
  const select = $("account-zone");
  if (!select || !Array.isArray(areas)) return;
  const current = select.value;
  select.innerHTML = '<option value="">Escolha a região</option>' +
    areas.map((area) => `<option value="${esc(area.zone)}">${esc(area.zone)}</option>`).join("");
  if ([...select.options].some((option) => option.value === current)) {
    select.value = current;
  }
  const list = $("bairros-conta");
  if (list && window.LojaModo?.ARACRUZ_NEIGHBORHOODS) {
    list.innerHTML = window.LojaModo.ARACRUZ_NEIGHBORHOODS
      .map((name) => `<option value="${esc(name)}">`).join("");
  }
}
function accountAddressFromForm(form) {
  const data = new FormData(form);
  const address = {
    label: "Casa",
    street: String(data.get("street") || "").trim(),
    number: String(data.get("number") || "").trim(),
    complement: String(data.get("complement") || "").trim(),
    reference: String(data.get("reference") || "").trim(),
    neighborhood: String(data.get("neighborhood") || "").trim(),
    zone: String(data.get("zone") || "").trim(),
    isPrimary: true,
  };
  const any = [address.street, address.number, address.neighborhood]
    .some(Boolean);
  if (!any) return null;
  if (!address.street || !address.number || !address.neighborhood ||
      !address.zone) {
    throw new Error("Confira o endereço: rua, número, bairro e região.");
  }
  return address;
}
function applyAccountAddressSuggestion(suggestion) {
  const form = $("account-register-form");
  if (!form || !suggestion) return "";
  const set = (name, value) => {
    if (value && form.elements[name]) form.elements[name].value = value;
  };
  set("street", suggestion.street);
  set("number", suggestion.number);
  set("neighborhood", suggestion.neighborhood);
  const zones = [...($("account-zone")?.options || [])]
    .map((option) => option.value).filter(Boolean);
  const zone = window.LojaModo?.zoneForNeighborhood(
    suggestion.neighborhood, zones);
  if (zone) $("account-zone").value = zone;
  renderAccountAddressSummary();
  return zone || "";
}
function renderAccountAddressSummary() {
  const form = $("account-register-form");
  const summary = $("account-address-summary");
  if (!form || !summary) return;
  const street = form.elements.street.value.trim();
  const number = form.elements.number.value.trim();
  const neighborhood = form.elements.neighborhood.value.trim();
  summary.textContent = street
    ? `Entregar em: ${street}${number ? `, ${number}` : ""}` +
      `${neighborhood ? ` · ${neighborhood}` : ""} — está certo?`
    : "";
}
async function lookupAccountCep() {
  const input = $("account-cep");
  const status = $("account-address-status");
  const cep = input.value.replace(/\D/g, "").slice(0, 8);
  input.value = cep.length > 5 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep;
  if (cep.length !== 8) return;
  status.textContent = "Buscando seu CEP…";
  try {
    const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`,
      { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("cep");
    const suggestion = window.LojaModo?.cepSuggestionFromViaCep(
      await response.json());
    if (!suggestion) throw new Error("cep");
    const zone = applyAccountAddressSuggestion(suggestion);
    status.textContent = `${suggestion.display}. Confira e complete o número. ` +
      (suggestion.city && !/aracruz/i.test(suggestion.city)
        ? "Este CEP não é de Aracruz — confira antes de continuar. " : "") +
      (zone ? "Região selecionada; a taxa vem do servidor."
        : /cupido/i.test(suggestion.neighborhood || "")
          ? "No Cupido, escolha até ou após o viaduto."
          : "Escolha a região correspondente ao bairro.");
    $("account-register-form").elements.number.focus();
  } catch {
    status.textContent = "Não encontrei esse CEP. Use sua localização ou " +
      "escolha o bairro na lista — funciona igual.";
  }
}
async function useAccountLocation() {
  const status = $("account-address-status");
  if (!navigator.geolocation) {
    status.textContent = "Localização indisponível. Preencha o endereço manualmente.";
    return;
  }
  status.textContent = "Pedindo sua localização… você pode negar e preencher manualmente.";
  let position;
  try {
    position = await new Promise((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject,
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }));
  } catch (error) {
    status.textContent = error?.code === 1
      ? "Você negou a localização — sem problema. Preencha manualmente."
      : "Não consegui obter sua localização. Preencha manualmente.";
    return;
  }
  try {
    const { latitude, longitude } = position.coords;
    const response = await fetch(
      "https://nominatim.openstreetmap.org/reverse?format=jsonv2" +
      `&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}` +
      "&zoom=18&addressdetails=1", { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("reverse");
    const suggestion = window.LojaModo?.gpsSuggestionFromNominatim(
      await response.json());
    if (!suggestion) throw new Error("suggestion");
    const zone = applyAccountAddressSuggestion(suggestion);
    status.textContent =
      `Sugestão pela sua localização: ${suggestion.display || "bairro identificado"} ` +
      "(© OpenStreetMap). Confira rua, número, bairro e região — " +
      (zone ? "região selecionada. " : "escolha a região. ") +
      "A coordenada não foi guardada.";
  } catch {
    status.textContent = "Obtive a localização, mas não consegui transformar " +
      "em rua/bairro. Preencha manualmente — a coordenada não foi guardada.";
  }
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

function historyMatch(entry, query, favorites) {
  if (favorites && !favorites.includes(entry.slug)) return false;
  const fields = [entry.storeName,entry.slug,entry.order.code,...(entry.order.items || []).map(i=>i.name)];
  return fields.some(value => norm(value || "").includes(query));
}

function orderCard({ slug, storeName, order, phone }) {
  const items = (order.items || []).map((i) => `${i.qty}× ${i.name}`).join(", ");
  return `<article class="order-card" data-order-code="${esc(order.code)}" data-order-phone="${esc(phone || "")}">
    <h3>${esc(storeName || slug)}</h3>
    <p><span class="status">${esc(order.code)}</span>${order.at || order.createdAt ? ` · ${esc(fmtDate(order.at || order.createdAt))}` : ""}${order.totalCents != null ? ` · ${brl(order.totalCents)}` : ""}</p>
    ${items ? `<p class="repeat-items">${esc(items)}</p>` : ""}
    ${order.fulfillment === "pickup" ? `<p><span class="pickup-badge">Retirada no local</span></p>` : ""}
    ${order.payment?.method || order.payment?.label ? `<p class="muted">Pagamento: ${esc({cash:"Dinheiro",pix:"Pix",credit:"Cartão de crédito",debito:"Cartão de débito",debit:"Cartão de débito"}[order.payment.method] || String(order.payment.label).replace("Pix automático","Pix").replace("Cartão online","Cartão de crédito").replace("Cartão de crédito online","Cartão de crédito"))}</p>` : ""}
    <div class="order-status"></div>
    <div class="order-review" hidden></div>
    <div class="btn-row">
      <button type="button" class="btn-soft" data-track>Acompanhar</button>
      <a class="btn-soft" href="/loja/?loja=${encodeURIComponent(slug)}&origem=vitrine">Pedir de novo</a>
      ${items ? '<button type="button" class="btn-soft" data-copy-items>Copiar itens</button>' : ""}
    </div>
    <div class="muted" role="status" data-copy-feedback>
    </div>
  </article>`;
}

let historyRequest = 0;
async function renderPedidos() {
  const request = ++historyRequest;
  const box = $("pedidos-lista");
  $("history-tools").hidden = true;
  $("history-warning").hidden = true;
  box.innerHTML = '<p class="muted">Buscando seus pedidos neste aparelho…</p>';
  const profiles = await loadProfiles();
  if (request !== historyRequest) return;
  const orders = profiles.flatMap((p) =>
    (p.profile.orders?.length ? p.profile.orders
      : (p.profile.lastOrder ? [p.profile.lastOrder] : []))
      .map((order) => ({ slug: p.slug, storeName: p.store?.name,
        order, phone: p.profile.phone })))
    .sort((a, b) => (b.order.at || b.order.createdAt || 0) - (a.order.at || a.order.createdAt || 0));
  const incomplete = profiles.length < deviceTokens().length;
  $("history-warning").hidden = !incomplete;
  if (incomplete && !orders.length) { box.replaceChildren(); return; }
  box.innerHTML = orders.length
    ? orders.map(orderCard).join("")
    : `<div class="empty"><div class="icon">${svg(ICON.bag)}</div>
       <strong>Nenhum pedido guardado neste aparelho</strong><br>
       Quando você pedir e permitir guardar seus dados na loja, seu histórico aparece aqui.
       Para acompanhar um pedido feito sem guardar, use o código + telefone abaixo.</div>`;
  if (!orders.length) return;
  const query = $("history-query"), fav = $("history-fav");
  $("history-tools").hidden = false;
  function filterHistory() {
    const term = norm(query.value.trim());
    const favorites = fav.getAttribute("aria-pressed") === "true" ? favoriteSlugs() : null;
    let count = 0;
    orders.forEach((entry,index)=>{
      const match = historyMatch(entry,term,favorites);
      box.children[index].hidden = !match;
      if (match) count++;
    });
    $("history-count").textContent = count ? count + " de " + orders.length + " pedidos" : "Nenhum resultado. Tente limpar os filtros.";
  }
  query.oninput = filterHistory;
  fav.onclick = () => {
    fav.setAttribute("aria-pressed", String(fav.getAttribute("aria-pressed") !== "true"));
    filterHistory();
  };
  $("history-reset").onclick = () => {
    query.value = "";
    fav.setAttribute("aria-pressed","false");
    filterHistory();
  };
  filterHistory();
}

$("history-retry").onclick = () => { profilesLoaded = null; renderPedidos(); };
document.addEventListener("click", async event => {
  const button = event.target.closest("[data-copy-items]");
  if (!button) return;
  const card = button.closest(".order-card");
  const feedback = card.querySelector("[data-copy-feedback]");
  try {
    await navigator.clipboard.writeText(card.querySelector(".repeat-items").textContent);
    feedback.textContent = "Itens copiados. Confira opções e preços atuais na loja.";
  } catch {
    feedback.textContent = "Selecione o texto dos itens acima para copiar.";
  }
});

let currentTrack;
async function watchCustomerOrder(out, code, phone, card) {
  const state = {out};
  if (currentTrack) {
    clearTimeout(currentTrack.timer);
    if (currentTrack.out.isConnected && !currentTrack.done)
      currentTrack.pause();
  }
  state.pause = () => {
    const info = state.body ? out.lastElementChild : out;
    info.textContent = "Consulta pausada · acompanhe novamente para atualizar";
  };
  currentTrack = state;
  out.textContent = "Consultando situação…";
  const active = () => {
    if (currentTrack !== state || !out.isConnected) return false;
    if (!out.closest("[hidden]")) return true;
    state.pause();
    return false;
  };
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
        const pay = view.payment || {};
        out.querySelector(".order-pay").textContent = terminal ? "" : [
          window.LojaModo.customerPaymentInstruction(view,n=>brl(Math.round(n*100))),
          pay.method === "credit" &&
            ["awaiting_payment","awaiting_confirmation"].includes(view.status)
            ? "Conclua o cartão no formulário seguro da página da loja." : "",
          view.fulfillment === "pickup" && view.pickupInstructions
        ].filter(Boolean).join(" · ");
        const info = out.lastElementChild;
        info.textContent = "";
        if (card && terminal) window.LojaAvaliacao?.mountTrack(
          card.querySelector(".order-review"),view,{callShop,code,phone,channel:"perfil",
            toast:msg=>{info.textContent=msg;}});
        if (terminal) { state.done = true; return; }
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
  // Conta nova ou cadastro antigo reconhecido: a tela da conta decide
  // depois de saber quem este aparelho ja reconhece.
  await renderAccount(centralProfile?.profile || profiles[0]?.profile || null);
  const recoverStores = $("recover-stores");
  if (recoverStores) recoverStores.innerHTML = centralProfile ? profiles.filter(p =>
    p.profile.phone === centralProfile.profile.phone && p.profile.consents?.reuse?.granted)
    .map(p => `<label class="switch-row"><input type="checkbox" data-recover-store="${esc(p.slug)}">
      <span>Incluir ${esc(p.store.name)}</span></label>`).join("") : "";
  const choices = localChoices();
  const favs = favoriteSlugs();
  if (!accountProfile && !token && !profiles.length && !choices.length && !favs.length) {
    box.innerHTML = `<div class="empty"><div class="icon">${svg(ICON.user)}</div>
      <strong>Nenhum perfil guardado neste aparelho</strong><br>
      Crie sua conta acima com celular e senha, ou ao pedir em uma loja
      você escolhe uma única vez o que quer guardar.
      Sem essa permissão, nada fica guardado e o pedido funciona igual,
      acompanhado pelo código + telefone na aba Pedidos.</div>`;
    return;
  }
  const first = accountProfile || centralProfile?.profile || profiles[0]?.profile;
  const accountBook = accountProfile && !centralProfile
    ? [addressEntry("@conta")] : [];
  const addressBooks = centralProfile
    ? [centralProfile, ...profiles] : [...accountBook, ...profiles];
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
      link: `/loja/?loja=${encodeURIComponent(slug)}&origem=vitrine` });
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
        ${accountProfile || centralProfile ? '<button data-sync-favorites class="btn-soft">Salvar favoritas na conta Express</button>' : '<p class="muted">Favoritas ficam guardadas só neste aparelho.</p>'}</div>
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
function showView(name, navigate = true) {
  if (navigate) {
    const next = new URL(location.href);
    if (name === "inicio") next.searchParams.delete("aba");
    else next.searchParams.set("aba", name);
    if (next.href !== location.href) history.pushState(null, "", next);
  }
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

async function loadZones(city) {
  try {
    const z = await callShop("deliveryZones", {});
    $("bairro").innerHTML = "<option>" + esc(city) + "</option>" +
      (z.areas || []).map((a) => `<option>${esc(a.zone)}</option>`).join("");
    fillAccountZones(z.areas || []);
  } catch { /* localização continua Aracruz */ }
}

async function load() {
  $("lista").innerHTML = '<div class="skeleton" role="status" aria-label="Carregando lojas de Aracruz"><span></span><span></span><span></span></div>';
  try {
    const d = await callShop("marketplace", {});
    stores = d.stores || [];
    renderSavedBags();
    const city = d.cityName || "Aracruz";
    $("titulo-lojas").textContent = "Lojas em " + city;
    $("bairro").options[0].textContent = city;
    render();
    const queue = [...stores];
    Promise.all([loadDetails(queue), loadDetails(queue)]).then(render);
    loadZones(city);
    $("atalhos").innerHTML = ["Restaurantes", "Farmácias", "Pets", "Eletrônicos", "Mercado"]
      .map((c) => `<button type="button" data-cat="${esc(c)}" aria-pressed="false">${svg(c === "Restaurantes" ? ICON.hamburguer : iconFor(c))}${esc(c)}</button>`).join("");
    render();
  } catch {
    $("lista").innerHTML = `<div class="state-box" role="alert"><strong>Não foi possível carregar as lojas agora</strong><p>Confira sua conexão e tente novamente.</p><button type="button" class="btn state-cta" data-retry-vitrine>Tentar novamente</button></div>`;
    $("ultimas-sec").hidden = true;
  }
}

document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-retry-vitrine]")) { load(); return; }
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
  if (e.target.closest("[data-sync-favorites]") &&
      (accountProfile || centralProfile)) {
    const favorites = [...new Set([...favoriteSlugs(), ...(centralProfile.profile.favorites || [])])];
    if (favorites.length > 30) { alert("O perfil aceita até 30 favoritas."); return; }
    if (!confirm("Combinar as favoritas deste aparelho com as do perfil Express?")) return;
    try {
      if (accountProfile) {
        const result = await callAccount("update", {
          accountToken: accountToken(), deviceId: accountDeviceId(),
          expressToken: expressToken(), favorites,
        });
        accountProfile = result.account;
      } else {
        await callShop("updateExpressProfile", { expressToken: centralProfile.token, favorites });
      }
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
        account: accountProfile || null,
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
    const accountPassword = accountProfile
      ? window.prompt("Digite a senha da conta para apagar definitivamente:") : "";
    if (accountProfile && !accountPassword) return;
    try {
      if (deviceTokens().length !== (profilesLoaded || []).length) {
        throw new Error("Há perfis indisponíveis. Confira sua sessão antes de apagar a conta.");
      }
      const hadAccount = Boolean(accountProfile);
      if (hadAccount) {
        // Senha conferida primeiro: se estiver errada, nada é apagado.
        await callAccount("delete", {
          accountToken: accountToken(), deviceId: accountDeviceId(),
          password: accountPassword,
        });
        accountProfile = null;
      }
      for (const entry of profilesLoaded || []) {
        try {
          await callShop("deleteCustomerProfile",
            { slug: entry.slug, customerToken: entry.token });
        } catch (error) {
          // Perfis vinculados já foram apagados com a conta.
          if (!hadAccount) throw error;
        }
        try { localStorage.removeItem(TOKEN_PREFIX + entry.slug); } catch { /* ok */ }
      }
      if (!hadAccount && expressToken()) await stopSharing();
      try {
        localStorage.removeItem(ACCOUNT_TOKEN_KEY);
        localStorage.removeItem(EXPRESS_TOKEN_KEY);
        localStorage.removeItem(FAV_KEY);
        for (const { slug } of localChoices()) {
          localStorage.removeItem(CHOICE_PREFIX + slug);
        }
      } catch { /* ok */ }
      window.DeliverySession.clear();
      location.replace("./?aba=perfil");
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
      if (slug) localStorage.setItem(recentKey,JSON.stringify([slug,...recentSlugs().filter(s=>s!==slug)].slice(0,8)));
    } catch { /* ok */ }
  }
});

$("bairro").addEventListener("change", render);
$("clear-search").onclick = $("todas").onclick = () => {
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
      if (accountProfile) {
        const result = await callAccount("update", {
          accountToken: accountToken(), deviceId: accountDeviceId(),
          expressToken: expressToken(), name: nome,
        });
        accountProfile = result.account;
        if (centralProfile) {
          await callShop("updateExpressProfile", { expressToken: centralProfile.token, name: nome });
        }
      } else if (centralProfile) {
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


/* Eventos da conta celular + senha. */
async function finishAccountResult(result, message) {
  saveAccountResult(result);
  accountSmsContext = null;
  accountStatus(message || "Conta conectada neste aparelho.");
  await renderPerfil();
  accountStatus(message || "Conta conectada neste aparelho.");
}
document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-retry-vitrine]")) { load(); return; }
  const tab = e.target.closest("[data-account-tab]");
  if (tab) { setAccountTab(tab.dataset.accountTab); accountStatus(""); return; }
  if (e.target.closest("#account-forgot")) {
    setAccountTab("reset"); accountStatus(""); return;
  }
  if (e.target.closest("#account-gps")) { useAccountLocation(); return; }
  if (e.target.closest("#account-logout")) {
    const button = e.target.closest("#account-logout");
    const token = accountToken();
    if (!token && !confirm("Remover os acessos locais, sacolas e favoritos deste navegador? Para voltar ao cadastro antigo, pode ser preciso confirmar seu celular por SMS.")) return;
    button.disabled = true;
    let confirmed = false;
    try {
      const result = token ? await callAccount("logout", {
        accountToken:token, deviceId:accountDeviceId()
      }) : {loggedOut:true};
      confirmed = result.loggedOut === true;
    } catch { /* Encerrar localmente mesmo sem rede. */ }
    if (accountToken() === token) {
      const cleared = window.DeliverySession.clear();
      if (!cleared) window.alert("Limpeza local incompleta. Feche o navegador e confira os dados do site.");
      else if (!confirmed) window.alert("Saída local concluída. A revogação no servidor não foi confirmada.");
    }
    location.replace("./?aba=perfil");
    return;
  }
  if (e.target.closest("#account-sms-send")) {
    if (!accountSmsContext) return;
    const button = e.target.closest("#account-sms-send");
    button.disabled = true;
    accountStatus("Enviando código SMS…");
    try {
      if (!window.ExpressCustomerSms) throw new Error("SMS indisponível agora.");
      await window.ExpressCustomerSms.sendCode(accountSmsContext.phone);
      accountStatus("Código enviado. Confira o SMS do celular cadastrado.");
      $("account-sms-code").focus();
    } catch (error) {
      accountStatus(error.message || "Não foi possível enviar o SMS.");
    } finally { button.disabled = false; }
    return;
  }
  if (e.target.closest("#account-sms-confirm")) {
    if (!accountSmsContext) return;
    const button = e.target.closest("#account-sms-confirm");
    button.disabled = true;
    accountStatus("Confirmando código…");
    try {
      if (!window.ExpressCustomerSms) throw new Error("SMS indisponível agora.");
      const result = await window.ExpressCustomerSms.confirmCode(
        $("account-sms-code").value, accountSmsContext.input);
      await finishAccountResult(result,
        "Celular confirmado. Conta conectada neste aparelho.");
    } catch (error) {
      accountStatus(error.message || "Código não confirmado. Confira e tente de novo.");
    } finally { button.disabled = false; }
  }
});
document.addEventListener("change", async (e) => {
  const toggle = e.target.closest("[data-account-consent]");
  if (!toggle || !accountProfile) return;
  const name = toggle.dataset.accountConsent;
  toggle.disabled = true;
  try {
    const result = await callAccount("update", {
      accountToken: accountToken(), deviceId: accountDeviceId(),
      expressToken: expressToken(),
      consent: { [name]: toggle.checked },
    });
    accountProfile = result.account;
    if (name === "crossStore" && !toggle.checked) {
      try { localStorage.removeItem(EXPRESS_TOKEN_KEY); } catch { /* ok */ }
      centralProfile = null;
    }
    if (result.expressToken) {
      try { localStorage.setItem(EXPRESS_TOKEN_KEY, result.expressToken); }
      catch { /* ok */ }
    }
    profilesLoaded = null;
    await renderPerfil();
    accountStatus("Preferência atualizada.");
  } catch (error) {
    toggle.checked = !toggle.checked;
    accountStatus(error.message || "Não foi possível atualizar agora.");
  } finally { toggle.disabled = false; }
});
document.addEventListener("submit", async (e) => {
  const form = e.target;
  if (!["account-login-form", "account-register-form",
    "account-reset-form", "account-password-form",
    "account-legacy-password-form"].includes(form.id)) return;
  e.preventDefault();
  const data = new FormData(form);
  const button = form.querySelector('[type="submit"]');
  if (button) button.disabled = true;
  accountStatus("");
  try {
    if (form.id === "account-password-form") {
      const password = String(data.get("password") || "");
      if (password !== String(data.get("passwordConfirm") || "")) {
        throw new Error("As senhas não conferem.");
      }
      const result = await callAccount("changePassword", {
        accountToken: accountToken(), deviceId: accountDeviceId(),
        currentPassword: String(data.get("currentPassword") || ""),
        password,
      });
      await finishAccountResult(result,
        "Senha trocada. Outros aparelhos foram desconectados.");
      return;
    }
    const loginId = String(data.get("login") || "").trim();
    const phone = form.id === "account-legacy-password-form"
      ? accountPhone(legacyProfile?.phone)
      : form.id === "account-login-form" && loginId.includes("@")
        ? "" : accountPhone(data.get("phone") || loginId);
    const password = String(data.get("password") || "");
    if (form.id === "account-login-form") {
      const input = { operation: "confirmSmsLogin", phone,
        deviceId: accountDeviceId(), stores: accountStoreProofs() };
      const result = await callAccount("login", {
        ...(loginId.includes("@") ? { email: loginId } : { phone }),
        password, deviceId: accountDeviceId(),
        expressToken: expressToken(), stores: accountStoreProofs(),
      });
      if (result.requiresSms) {
        input.challenge = result.challenge;
        showAccountSms({ phone, input },
          "Aparelho não reconhecido. Para proteger sua conta, " +
          "confirme o código SMS enviado ao celular cadastrado.");
        return;
      }
      await finishAccountResult(result, "Bem-vindo de volta.");
      return;
    }
    if (password !== String(data.get("passwordConfirm") || "")) {
      throw new Error("As senhas não conferem.");
    }
    if (form.id === "account-register-form" ||
        form.id === "account-legacy-password-form") {
      const legacy = form.id === "account-legacy-password-form";
      const address = legacy ? null : accountAddressFromForm(form);
      const input = { operation: "register",
        name: legacy ? legacyProfile.name
          : String(data.get("name") || "").trim(), phone, password,
        email: String(data.get("email") || "").trim(),
        deviceId: accountDeviceId(), consentAccepted: true,
        expressToken: expressToken(), stores: accountStoreProofs(),
        favorites: favoriteSlugs(),
        ...(address ? { addresses: [address] } : {}) };
      const result = await callAccount("register", input);
      if (result.requiresSms) {
        showAccountSms({ phone, input },
          "Já existe um cadastro rápido neste celular. Para vincular " +
          "à sua conta com segurança, confirme o código SMS.");
        return;
      }
      await finishAccountResult(result, legacy
        ? "Senha criada e vinculada ao seu celular."
        : "Conta criada. Bem-vindo à Express Delivery.");
      return;
    }
    const input = { operation: "resetPassword", phone, password,
      deviceId: accountDeviceId(), stores: accountStoreProofs() };
    showAccountSms({ phone, input },
      "Enviaremos um código ao celular cadastrado para trocar a senha.");
    if (!window.ExpressCustomerSms) throw new Error("SMS indisponível agora.");
    accountStatus("Enviando código SMS…");
    await window.ExpressCustomerSms.sendCode(phone);
    accountStatus("Código enviado. Confira o SMS do celular cadastrado.");
    $("account-sms-code").focus();
  } catch (error) {
    accountStatus(error.message || "Não foi possível concluir agora.");
  } finally { if (button) button.disabled = false; }
});
$("account-cep")?.addEventListener("input", lookupAccountCep);
$("account-register-form")?.addEventListener("input", (e) => {
  if (["street", "number", "neighborhood"].includes(e.target.name)) {
    renderAccountAddressSummary();
  }
  if (e.target.name === "neighborhood") {
    const zones = [...($("account-zone")?.options || [])]
      .map((option) => option.value).filter(Boolean);
    const zone = window.LojaModo?.zoneForNeighborhood(e.target.value, zones);
    if (zone) $("account-zone").value = zone;
  }
});

function restoreView() {
  const aba = new URLSearchParams(location.search).get("aba");
  showView((aba === "perfil" || aba === "pedidos" || aba === "lojas") ? aba : "inicio", false);
}
window.addEventListener("popstate", restoreView);
if (new URLSearchParams(location.search).has("aba")) restoreView();
load();

window.DeliverySession.watch(()=>location.replace("./?aba=perfil"));

function rotateHighlights() {
  if (document.hidden || !stores.length) return;
  const now = Date.now();
  const expired = stores.filter(s=>s.sponsoredUntil && s.sponsoredUntil <= now);
  for (const store of expired) store.sponsoredUntil = 0;
  if (expired.length || rotationSlot !== Math.floor(now/900000)) render();
}
document.addEventListener("visibilitychange",rotateHighlights);
setInterval(rotateHighlights,30000);
