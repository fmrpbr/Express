"use strict";
/* Vitrine Express Delivery: lojas reais aprovadas, pedidos e perfil do
 * cliente neste aparelho. Dados do cliente só aparecem com prova segura:
 * token consentido por loja guardado no aparelho, ou código do pedido +
 * telefone. Telefone sozinho nunca libera perfil nem pedidos. */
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
};
const iconFor = (category) => {
  const key = norm(category).replace(/[^a-z]/g, "");
  const map = {
    restaurantes: "restaurantes", restaurante: "restaurantes",
    farmacias: "farmacias", farmacia: "farmacias",
    pets: "pets", petshop: "pets", bebidas: "bebidas",
    mercados: "mercados", mercado: "mercados", acai: "acai",
    hamburguer: "hamburguer", lanches: "hamburguer",
    pizzas: "pizzas", pizzaemassas: "pizzas", doces: "doces",
    assistenciatecnica: "assistencia", marmitas: "restaurantes",
    acaiesobremesas: "acai",
  };
  return ICON[map[key]] || ICON.bag;
};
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

function meta(st) {
  const state = st.acceptingOrders
    ? '<span class="open">Aberta agora</span>'
    : `<span class="closed">${st.paused ? "Pausada" : "Fechada agora"}</span>`;
  const parts = [esc(st.category), state];
  if (st.prepMinutes) parts.push(`${st.prepMinutes} min`);
  if (st.minDeliveryFeeCents != null) {
    parts.push(`entrega a partir de ${brl(st.minDeliveryFeeCents)}`);
  }
  return parts.join(" · ");
}

function rail(el, list) {
  el.innerHTML = list.length
    ? list.map((st) => `<a class="store" href="${esc(st.link)}">${logo(st)}<b>${esc(st.name)}</b><small>${meta(st)}</small></a>`).join("")
    : '<p class="muted">Nenhuma loja aprovada ainda.</p>';
}

function render() {
  const q = norm($("busca").value);
  const list = stores.filter((st) =>
    (!q || norm(`${st.name} ${st.category} ${(st.categories || []).join(" ")}`).includes(q)) &&
    (!category || norm(`${st.category} ${(st.categories || []).join(" ")}`).includes(norm(category))) &&
    (filter !== "abertas" || st.acceptingOrders) &&
    (filter !== "ofertas" || st.productCount > 0));
  const ord = $("ordenar").value;
  list.sort((a, b) => ord === "nome" ? a.name.localeCompare(b.name)
    : ord === "taxa" ? (a.minDeliveryFeeCents ?? 1e9) - (b.minDeliveryFeeCents ?? 1e9)
    : ord === "tempo" ? (a.prepMinutes ?? 999) - (b.prepMinutes ?? 999)
    : Number(b.acceptingOrders) - Number(a.acceptingOrders) || b.productCount - a.productCount);
  $("lista").innerHTML = list.length
    ? list.map((st) => `<a class="card" href="${esc(st.link)}">${logo(st)}
        <span class="card-body"><h3>${esc(st.name)}</h3>
        <span class="meta">${meta(st)}</span>
        ${st.description ? `<span class="desc">${esc(st.description)}</span>` : ""}
        </span><span class="chev">${svg(ICON.chev)}</span></a>`).join("")
    : `<p class="muted">Nenhuma loja real aprovada encontrada${category ? ` em ${esc(category)}` : ""}. Novas lojas aparecem aqui após aprovação.</p>`;
  document.querySelectorAll("[data-filter]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.filter === filter)));
  document.querySelectorAll("[data-cat]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.cat === category)));
}

/* ---------- Pedidos e perfil do cliente ---------- */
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
    <p class="order-status" aria-live="polite"></p>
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
  const orders = profiles
    .filter((p) => p.profile.lastOrder?.code)
    .sort((a, b) => (b.profile.lastOrder.at || 0) - (a.profile.lastOrder.at || 0));
  box.innerHTML = orders.length
    ? orders.map((p) => orderCard({
        slug: p.slug, storeName: p.store?.name,
        order: p.profile.lastOrder, phone: p.profile.phone,
      })).join("")
    : `<div class="empty"><div class="icon">${svg(ICON.bag)}</div>
       <strong>Nenhum pedido guardado neste aparelho</strong><br>
       Quando você pedir e permitir guardar seus dados na loja, o último pedido aparece aqui.
       Para acompanhar um pedido feito sem guardar, use o código + telefone abaixo.</div>`;
}

async function trackInto(card, code, phone) {
  const out = card.querySelector(".order-status");
  out.textContent = "Consultando situação…";
  try {
    const view = await callShop("orderStatus", { code, phone, channel: "vitrine" });
    const tracking = view.delivery?.trackingUrl;
    out.innerHTML = `<span class="status">${esc(view.message || view.status)}</span>` +
      (tracking ? ` · <a href="${esc(tracking)}" target="_blank" rel="noopener">Abrir rastreio</a>` : "");
  } catch (error) {
    out.textContent = error.message || "Não foi possível consultar agora.";
  }
}

function consentPill(label, granted) {
  return `<p class="consent"><span>${esc(label)}</span>
    <span class="pill${granted ? "" : " off"}">${granted ? "Permitido" : "Não permitido"}</span></p>`;
}

async function renderPerfil() {
  const box = $("perfil-conteudo");
  box.innerHTML = '<p class="muted">Buscando seu perfil neste aparelho…</p>';
  const profiles = await loadProfiles();
  if (!profiles.length) {
    box.innerHTML = `<div class="empty"><div class="icon">${svg(ICON.user)}</div>
      <strong>Nenhum perfil guardado neste aparelho</strong><br>
      Ao pedir em uma loja, você pode permitir guardar nome, telefone e endereços
      para os próximos pedidos. Sem essa permissão, nada fica guardado e o pedido
      funciona igual, acompanhado pelo código + telefone na aba Pedidos.</div>`;
    return;
  }
  const first = profiles[0].profile;
  box.innerHTML = `
    <article class="profile-card">
      <h3>Olá, ${esc((first.name || "").split(" ")[0])}!</h3>
      <p>${esc(first.name)} · ${esc(first.phone)}</p>
      <p>Dados guardados somente nas lojas abaixo, com a sua permissão. Cada loja vê só a própria base.</p>
    </article>
    ${profiles.map((p) => `
    <article class="profile-card" data-profile-slug="${esc(p.slug)}">
      <h3>${esc(p.store?.name || p.slug)}</h3>
      ${p.profile.summary ? `<p>${p.profile.summary.orders} pedido(s) guardado(s)${p.profile.summary.lastOrderAt ? ` · último em ${esc(fmtDate(p.profile.summary.lastOrderAt))}` : ""}</p>` : ""}
      ${(p.profile.addresses || []).length ? `<div class="address-list">${p.profile.addresses.map((a) =>
        `<div class="address"><strong>${esc(a.label || "Outro")}${a.isPrimary ? " · principal" : ""}</strong><br>
         ${esc(a.street)}, ${esc(a.number)}${a.complement ? ` · ${esc(a.complement)}` : ""} · ${esc(a.neighborhood)}</div>`).join("")}</div>`
        : "<p>Nenhum endereço guardado nesta loja.</p>"}
      ${consentPill("Guardar dados nesta loja", p.profile.consents?.reuse?.granted)}
      ${consentPill("Ofertas desta loja", p.profile.consents?.storeOffers?.granted)}
      ${consentPill("Ofertas da Express Delivery", p.expressOffers?.granted)}
      ${consentPill("Reaproveitar endereço entre lojas", p.crossStore?.granted)}
      <div class="btn-row">
        <a class="btn-soft" href="../?loja=${encodeURIComponent(p.slug)}&origem=vitrine">Abrir loja</a>
        <button type="button" class="btn-soft" data-export>Baixar meus dados</button>
        <button type="button" class="btn-soft" data-delete>Apagar meus dados</button>
      </div>
      <p class="profile-msg" aria-live="polite"></p>
    </article>`).join("")}`;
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
    try {
      const z = await callShop("deliveryZones", {});
      $("bairro").innerHTML = "<option>Aracruz</option>" +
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
    $("atalhos").innerHTML = cats.slice(0, 8)
      .map((c) => `<button type="button" data-cat="${esc(c)}" aria-pressed="false">${esc(c)}</button>`).join("");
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
  if (filterBtn) { filter = filterBtn.dataset.filter; render(); return; }

  const trackBtn = e.target.closest("[data-track]");
  if (trackBtn) {
    const card = trackBtn.closest("[data-order-code]");
    trackInto(card, card.dataset.orderCode, card.dataset.orderPhone);
    return;
  }

  const profileCard = e.target.closest("[data-profile-slug]");
  if (profileCard && (e.target.closest("[data-export]") || e.target.closest("[data-delete]"))) {
    const slug = profileCard.dataset.profileSlug;
    const entry = (profilesLoaded || []).find((p) => p.slug === slug);
    const msg = profileCard.querySelector(".profile-msg");
    if (!entry) return;
    try {
      if (e.target.closest("[data-export]")) {
        const data = await callShop("exportCustomerData",
          { slug, customerToken: entry.token });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob(
          [JSON.stringify(data, null, 2)], { type: "application/json" }));
        a.download = "meus-dados-express-delivery.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        msg.textContent = "Arquivo com seus dados baixado.";
      } else {
        if (!window.confirm("Apagar seus dados guardados nesta loja, sair das ofertas e apagar o reaproveitamento entre lojas? Pedidos encerrados ficam anonimizados.")) return;
        await callShop("deleteCustomerProfile", { slug, customerToken: entry.token });
        try {
          localStorage.removeItem(TOKEN_PREFIX + slug);
          localStorage.removeItem(EXPRESS_TOKEN_KEY);
        } catch { /* ok */ }
        profilesLoaded = null;
        renderPerfil();
      }
    } catch (error) {
      msg.textContent = error.message || "Não foi possível concluir agora.";
    }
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

$("busca").addEventListener("input", render);
$("ordenar").addEventListener("change", render);
$("pedido-busca").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  const code = String(data.get("codigo") || "").trim();
  const phone = String(data.get("telefone") || "").trim();
  const box = $("pedido-busca-resultado");
  box.innerHTML = '<p class="muted">Consultando…</p>';
  try {
    const view = await callShop("orderStatus", { code, phone, channel: "vitrine" });
    const tracking = view.delivery?.trackingUrl;
    box.innerHTML = `<p><span class="status">${esc(view.storeName || "Loja")} · ${esc(view.code)}</span><br>
      ${esc(view.message || view.status)}${view.totalCents != null ? ` · ${brl(view.totalCents)}` : ""}
      ${tracking ? `<br><a href="${esc(tracking)}" target="_blank" rel="noopener">Abrir rastreio</a>` : ""}</p>`;
  } catch (error) {
    box.innerHTML = `<p class="muted">${esc(error.message || "Pedido não encontrado. Confira código e telefone.")}</p>`;
  }
});

load();
