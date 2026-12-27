"use strict";
window.ShopStock = function(panel, {call, active, sync, esc, money, parse, toast}) {
  const root = document.createElement("div");
  panel.replaceChildren(root);
  const alive = () => root.isConnected && active();
  const state = s => !s?.enabled ? "off" : !s.quantity ? "empty" : s.quantity <= s.minimum ? "low" : "ok";
  const labels = {all:"Todos", empty:"Esgotados", low:"Estoque baixo", ok:"Em dia", off:"Sem controle"};
  const norm = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  let products = [], filter = "all", search = "", saving = false;
  const margin = (price,cost) => {
    if (cost == null) return "Custo não informado";
    const diff = price - cost;
    return money(diff) + " por unidade" + (price ? " · Margem " +
      (diff / price).toLocaleString("pt-BR",{style:"percent",maximumFractionDigits:1}) : "");
  };
  function list() {
    const area = root.querySelector(".stock-list");
    const rows = products.filter(p => (filter === "all" || state(p.stock) === filter) &&
      norm(p.name).includes(norm(search.trim())));
    area.innerHTML = rows.map(p => {
      const s = p.stock, status = state(s);
      return `<button class="stock-item" type="button" data-id="${esc(p.id)}">
        <span><b>${esc(p.name)}</b><small>${money(p.priceCents)}${s?.enabled ? " · Mínimo " + s.minimum : ""}</small></span>
        <strong class="stock-${status}">${s?.enabled ? s.quantity + " un." : "Configurar"}</strong>
        ${s?.costCents != null ? `<small>Custo ${money(s.costCents)} · ${margin(p.priceCents,s.costCents)}</small>` : ""}
        ${status === "low" || status === "empty" ? `<small class="stock-${status}">${status === "low" ? "Estoque baixo" : "Esgotado"}</small>` : ""}
      </button>`;
    }).join("") || '<p class="fine">Nenhum produto encontrado.</p>';
    area.onclick = e => {
      const button = e.target.closest("button");
      if (button) edit(products.find(p => p.id === button.dataset.id));
    };
  }
  function render() {
    root.innerHTML = `<div class="panel-head"><h2 class="sec-title">Estoque</h2>
      <button type="button" class="btn-ghost" data-refresh>Atualizar</button></div>
      <p class="sec-sub">O saldo disponível já desconta as reservas de pedidos, inclusive Pix pendentes.</p>
      <div class="stock-filters">${Object.entries(labels).map(([key,label]) =>
        `<button type="button" data-filter="${key}" aria-pressed="${key === filter}">${label} <b>${key === "all" ? products.length :
          products.filter(p => state(p.stock) === key).length}</b></button>`).join("")}</div>
      <label class="search-box"><input type="search" aria-label="Buscar produto" placeholder="Buscar produto…" value="${esc(search)}"></label>
      <div class="stock-list"></div>`;
    root.querySelector("[data-refresh]").onclick = load;
    root.querySelector("input").oninput = e => { search = e.target.value; list(); };
    for (const button of root.querySelectorAll("[data-filter]")) button.onclick = () => {
      filter = button.dataset.filter;
      render();
    };
    list();
  }
  function edit(p) {
    const s = p.stock;
    root.innerHTML = `<button type="button" class="btn-ghost" data-back>‹ Voltar ao estoque</button>
      <form class="panel dash-form"><h2>${esc(p.name)}</h2>
        <label class="stock-check"><input type="checkbox" name="enabled" ${s?.enabled ? "checked" : ""}>Controlar estoque</label>
        <p class="fine">Ao zerar, o produto sai da vitrine. Cancelamento, expiração ou recusa devolvem o saldo.</p>
        <div class="stock-fields">
          <label>Saldo disponível<input type="number" name="quantity" required min="0" max="100000000" step="1" inputmode="numeric" value="${s?.quantity ?? 0}"></label>
          <label>Estoque mínimo<input type="number" name="minimum" required min="0" max="100000000" step="1" inputmode="numeric" value="${s?.minimum ?? 0}"></label>
        </div>
        <p class="fine">Use só o saldo livre. O alerta aparece ao atingir o mínimo.</p>
        <label>Custo unitário (R$)<input name="cost" inputmode="decimal" placeholder="Opcional" value="${s?.costCents == null ? "" : (s.costCents / 100).toFixed(2).replace(".",",")}"></label>
        <div class="stock-margin">Preço base · ${money(p.priceCents)}<strong role="status"></strong>
        <small>Margem bruta estimada antes de descontos, taxas e adicionais.</small></div>
        <p role="alert"></p>
        <button type="submit" class="btn-primary">Salvar estoque</button>
        <button type="button" class="btn-ghost" data-refresh>Recarregar saldos</button>
      </form>`;
    window.scrollTo({top:0});
    root.querySelector("[data-back]").onclick = render;
    root.querySelector("[data-refresh]").onclick = load;
    const form = root.querySelector("form");
    const cost = form.elements.cost;
    const readCost = () => /^\d+([.,]\d{1,2})?$/.test(cost.value.trim()) ? parse(cost.value) : null;
    cost.oninput = () => {
      form.querySelector("[role=status]").textContent = cost.value.trim() && readCost() === null
        ? "Custo inválido" : margin(p.priceCents, readCost());
    };
    cost.oninput();
    form.onsubmit = async e => {
      e.preventDefault();
      if (saving || !alive()) return;
      const error = form.querySelector("[role=alert]");
      const costCents = readCost();
      if (cost.value.trim() && costCents === null) { error.textContent = "Revise o custo unitário."; return; }
      const values = new FormData(form);
      saving = root.inert = true;
      try {
        const stock = await call("saveStock", {id:p.id, revision:s?.revision || 0, enabled:values.has("enabled"),
          quantity:Number(values.get("quantity")), minimum:Number(values.get("minimum")), costCents});
        if (alive()) {
          p.stock = stock;
          sync(products);
          toast("Estoque atualizado.");
          render();
        }
      } catch (err) {
        error.textContent = err.message || "Falha ao salvar. Recarregue os saldos.";
      } finally { saving = root.inert = false; }
    };
  }
  async function load() {
    root.innerHTML = '<p role="status">Consultando estoque…</p>';
    try {
      const response = await call("listStock",{});
      if (!alive()) return;
      products = response.products.sort((a,b) => a.name.localeCompare(b.name,"pt-BR"));
      sync(products);
      render();
    } catch {
      if (!alive()) return;
      root.innerHTML = '<p role="alert">Não foi possível consultar o estoque.</p><button type="button" class="btn-ghost">Tentar novamente</button>';
      root.querySelector("button").onclick = load;
    }
  }
  root.addEventListener("stockchange", () => {
    if (!alive()) return;
    const form = root.querySelector("form");
    if (form) form.querySelector("[role=alert]").textContent =
      "O estoque mudou. Recarregue os saldos antes de editar.";
    else if (!saving) load();
  });
  load();
};
