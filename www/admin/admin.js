"use strict";
/* Painel do Administrador único (Fabio, 2026-12-29): reúne Entregas,
 * Delivery e Central numa experiência só. As telas operacionais reais
 * são reaproveitadas embutidas (adminEmbed=1 esconde a navegação antiga);
 * visão geral, pagamentos, clientes agregados, links e sistema são
 * nativos, com leitura pontual — sem polling. */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? "").replace(/[&<>\"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (v) => Number(v || 0).toLocaleString("pt-BR",
    { style: "currency", currency: "BRL" });
  const entregas = (view) => `../entregas/?adminEmbed=${view}`;
  const delivery = (area) => `../loja/?admin=${area}&adminEmbed=1`;

  const SECTIONS = [
    { id: "visao", label: "Visão geral", desc: "O que precisa de atenção agora, nas duas plataformas.", native: "overview" },
    { id: "lojistas", label: "Lojistas", desc: "Cadastros de lojistas do Entregas: aprovar, bloquear, liberar e excluir.", embed: entregas("registry-stores") },
    { id: "motoboys", label: "Motoboys", desc: "Cadastros de motoboys, disponibilidade e ocupação da equipe.", embed: entregas("registry-couriers"), tabs: [["Cadastros", entregas("registry-couriers")], ["Equipe agora", entregas("dashboard")]] },
    { id: "lojas", label: "Lojas Delivery", desc: "Lojas próprias: aprovações, pausa, configuração, vendas e avaliações.", embed: delivery("aprovacoes"), adminOnly: true },
    { id: "pedidos", label: "Pedidos e corridas", desc: "Todas as corridas e pedidos do Entregas, com filtros e detalhe completo.", embed: entregas("all") },
    { id: "pagamentos", label: "Pagamentos ao motoboy", desc: "Conta consolidada por dia, loja e motoboy. Quem informa é a loja; quem confirma é o motoboy.", native: "payments" },
    { id: "suporte", label: "Suporte", desc: "Atendimento das lojas Delivery e configuração do suporte do Entregas.", embed: delivery("atendimento"), tabs: [["Atendimento Delivery", delivery("atendimento")], ["Suporte Entregas", entregas("support")]] },
    { id: "planos", label: "Planos e assinaturas", desc: "Catálogo de planos, Fundadores e conferência mensal (sem cobrança automática).", embed: delivery("assinaturas"), adminOnly: true },
    { id: "cidades", label: "Cidades e tarifas", desc: "Cidades, gestores locais, propostas de tarifa, taxas e chuva.", embed: entregas("cities"), tabs: [["Cidades", entregas("cities")], ["Taxas e chuva", entregas("rates")], ["Ofertas", entregas("offers")], ["Alertas", entregas("alerts")], ["Cotações", entregas("quotes")], ["Express Rotas", entregas("express-routes")]] },
    { id: "integracoes", label: "Integrações", desc: "iFood/iHub e Anota.ai: vínculos das lojas.", embed: entregas("integrations"), adminOnly: true },
    { id: "clientes", label: "Clientes", desc: "Somente métricas agregadas — nenhum dado pessoal cruzando lojas.", native: "clients" },
    { id: "links", label: "Hub de links", desc: "Localize, abra e copie endereços por público. Compartilhe os links de gestão apenas com pessoas autorizadas.", native: "links" },
    { id: "sistema", label: "Sistema e auditoria", desc: "Saúde das rotas e ações administrativas registradas.", native: "system" },
  ];

  const config = window.EXPRESS_FIREBASE_CONFIG || {};
  const fb = window.ExpressFirebase;
  const localEmulator = config.useEmulators === true &&
    ["localhost", "127.0.0.1"].includes(location.hostname) &&
    String(config.projectId || "").startsWith("demo-express-entregas");
  if (!config.apiKey || !fb?.initializeApp ||
      (config.projectId !== "express-entregas-2-testes" && !localEmulator)) {
    $("#gate-loading").innerHTML = "<h1>Painel do Administrador</h1><p>O login não está disponível neste endereço agora.</p>";
    return;
  }
  const app = fb.initializeApp(config);
  const auth = fb.getAuth(app);
  const db = fb.getDatabase(app);
  if (localEmulator) {
    fb.connectAuthEmulator?.(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    fb.connectDatabaseEmulator?.(db, "127.0.0.1", 9000);
  }
  const authReady = fb.setPersistence && fb.browserLocalPersistence
    ? fb.setPersistence(auth, fb.browserLocalPersistence).catch(() => {})
    : Promise.resolve();

  let me = null; // { user, admin, manager }
  let data = null; // leitura pontual
  let section = (location.hash || "#visao").slice(1);

  const read = async (path, queryFn) => {
    try {
      const snap = await fb.get(queryFn ? queryFn(fb.ref(db, path)) : fb.ref(db, path));
      return snap.exists() ? snap.val() : null;
    } catch { return undefined; }
  };
  const entries = (obj) => Object.entries(obj || {}).map(([id, v]) => ({ id, ...(v || {}) }));

  async function loadData() {
    const owner = me;
    const [stores, couriers, orders, events] = await Promise.all([
      read("profiles/stores"),
      read("profiles/couriers"),
      read("orders", (r) => fb.query(r, fb.orderByChild("created"), fb.limitToLast(1000))),
      me.admin ? read("adminEvents", (r) => fb.query(r, fb.orderByChild("at"), fb.limitToLast(50))) : null,
    ]);
    if (!me || owner !== me) return;
    data = {
      at: new Date().toLocaleTimeString("pt-BR"),
      incomplete: [stores, couriers, orders].includes(undefined),
      stores: entries(stores), couriers: entries(couriers),
      orders: entries(orders), events: entries(events),
    };
  }

  const pending = (list) => list.filter((p) =>
    p.accessStatus && p.accessStatus !== "approved" && p.accessStatus !== "blocked").length;
  const blocked = (list) => list.filter((p) => p.accessStatus === "blocked").length;
  const todayKey = () => window.ExpressPayments.dayKey(Date.now());

  function attention() {
    if (!data || data.incomplete) return {};
    const pay = window.ExpressPayments.summary(data.orders);
    return {
      lojistas: pending(data.stores), motoboys: pending(data.couriers),
      pagamentos: pay.overdueCount,
    };
  }

  function renderNav() {
    const att = attention();
    $("#nav").innerHTML = SECTIONS
      .filter((s) => me.admin || !s.adminOnly)
      .map((s) => {
        const badge = att[s.id] ? `<span class="badge">${att[s.id]}</span>` : "";
        return `<button type="button" data-section="${s.id}" class="${s.id === section ? "active" : ""}">${esc(s.label)}${badge}</button>`;
      }).join("");
  }

  function card(label, value, hint, go, attentionFlag) {
    return `<button type="button" class="card${attentionFlag ? " attention" : ""}" data-go="${go}">
      <small>${esc(label)}</small><b>${esc(value)}</b><span>${esc(hint)}</span></button>`;
  }

  let shop;
  async function subscriptions() {
    if (!shop) {
      const service = fb.getFunctions(app, "southamerica-east1");
      if (localEmulator) fb.connectFunctionsEmulator(service, "127.0.0.1", 5001);
      shop = fb.httpsCallable(service, "shop", {timeout: 20000});
    }
    const {data: report} = await shop({action:"adminSubscriptions", input:{}});
    const plans = new Map();
    let review = 0;
    for (const store of report.stores) {
      const name = store.planId ? store.current.name : "Sem adesão";
      const row = plans.get(name) || {name, count:0, received:0, forecast:0};
      row.count++;
      row.received += store.record?.received ?? 0;
      row.forecast += store.current.cents;
      if (store.statement?.attention) review++;
      plans.set(name, row);
    }
    return {period:report.period, received:report.received, forecast:report.monthlyCents,
      plans:[...plans.values()], review};
  }

  async function management(snapshot) {
    if (!me?.admin || !snapshot || snapshot.incomplete || snapshot.loading) return;
    snapshot.loading = true;
    const update = () => {
      if (snapshot !== data || !me?.admin || section !== "visao") return;
      const open = [...document.querySelectorAll("#native details[open]")].map(el => el.querySelector("summary").textContent);
      render();
      document.querySelectorAll("#native details").forEach(el => { el.open = open.includes(el.querySelector("summary").textContent); });
    };
    subscriptions().then(report => { snapshot.report = report; }, () => {
      snapshot.report = null;
    }).then(update);
    const [presence, connections] = await Promise.all([read("courierPresence"), read("courierConnections")]);
    if (snapshot !== data) return;
    if (presence === undefined || connections === undefined) snapshot.staff = null;
    else {
      const approved = snapshot.couriers.filter(c => !c.accessStatus || c.accessStatus === "approved");
      const {roster, online} = window.ExpressAdmin.team(approved, snapshot.orders, entries(presence), connections || {});
      snapshot.staff = {online, free:roster.filter(c => c.online && c.available && c.slots < 2).length,
        busy:roster.filter(c => c.slots > 0).length};
    }
    update();
  }

  function financeHtml(report) {
    if (!report) return report === null ? '<p role="alert">Assinaturas indisponíveis. Use Atualizar dados para tentar novamente.</p>' : '<p>Consultando assinaturas…</p>';
    return `<div class="metrics">
      <div>Recebido · ${esc(report.period)}<strong>${money(report.received / 100)}</strong></div>
      <div>Projeção mensal<strong>${money(report.forecast / 100)}</strong></div>
      <div>Registros a conferir<strong>${report.review}</strong></div>
    </div>
    <p>Recebimentos lançados manualmente, agrupados pelo plano atual. A projeção é uma simulação.</p>
    ${report.plans.length ? `<details><summary>Conferir valores por plano</summary>
      <table><thead><tr><th>Plano atual</th><th>Lojas</th><th>Recebido</th><th>Projeção</th></tr></thead>
      <tbody>${report.plans.map(p => `<tr><td>${esc(p.name)}</td><td>${p.count}</td><td>${money(p.received/100)}</td><td>${money(p.forecast/100)}</td></tr>`).join("")}</tbody></table>
    </details>` : '<p>Sem lojas para o período.</p>'}`;
  }

  function operationsHtml(ordersToday) {
    const issues = new Map();
    const stores = new Map();
    for (const order of data.orders) {
      for (const issue of window.ExpressAdmin.alerts(order)) {
        const group = issues.get(issue.label) || {...issue, count:0};
        group.count++;
        issues.set(issue.label, group);
      }
    }
    for (const order of ordersToday) {
      if (!order.storeId || order.routeId) continue;
      const row = stores.get(order.storeId) || {name:order.storeName || "Loja sem nome", total:0, done:0, cancelled:0};
      row.total++;
      if (["done","route_done"].includes(order.status)) row.done++;
      if (window.ExpressAdmin.cancelled(order)) row.cancelled++;
      stores.set(order.storeId, row);
    }
    const staff = data.staff;
    return `<section class="panel priorities"><h2>Prioridades da operação</h2>
      ${[...issues.values()].sort((a,b) => a.priority - b.priority).map(i =>
        `<button data-go="${i.kind === "payment" ? "pagamentos" : "pedidos"}"><b>${i.count}</b> ${esc(i.label)} →</button>`).join("") || '<p>Sem alertas de corridas nesta consulta.</p>'}
      ${staff ? `<div class="metrics"><div>Online · últimos 90 s<strong>${staff.online}</strong></div>
        <div>Online com vaga<strong>${staff.free}</strong></div><div>Com corrida<strong>${staff.busy}</strong></div></div>` :
        staff === null ? '<p>Disponibilidade da equipe indisponível.</p>' : '<p>Consultando equipe…</p>'}
      <details><summary>Corridas por loja hoje · ${stores.size} lojas</summary>
      <p>Por data de criação em Brasília. Cada rota conta uma vez, sem suas paradas individuais.</p>
      ${stores.size ? `<table><thead><tr><th>Loja</th><th>Total</th><th>Concluídas</th><th>Canceladas</th></tr></thead>
      <tbody>${[...stores.values()].sort((a,b) => b.total-a.total).map(r => `<tr><td>${esc(r.name)}</td><td>${r.total}</td><td>${r.done}</td><td>${r.cancelled}</td></tr>`).join("")}</tbody></table>` : ''}</details>
    </section>`;
  }

  function overviewHtml() {
    if (!data) return `<div class="panel"><p>Carregando dados…</p></div>`;
    const today = todayKey();
    const ordersToday = data.orders.filter((o) =>
      window.ExpressPayments.dayKey(o.created) === today);
    const open = data.orders.filter((o) =>
      window.ExpressAdmin.liveStatuses.includes(o.status));
    const pay = window.ExpressPayments.summary(data.orders);
    if (me.admin) management(data);
    return `<p class="snapshot">Consulta às ${data.at} · até 1.000 corridas recentes · use Atualizar dados para renovar</p>
      ${me.admin ? operationsHtml(ordersToday) : ""}
      <div class="panel shortcuts"><h2>Express Delivery</h2>
      ${me.admin ? financeHtml(data.report) : ""}
      ${me.admin ? '<button data-go="lojas">Revisar lojas e vendas</button><button data-go="planos">Conferir assinaturas</button><button data-go="suporte">Atendimento Delivery</button>' : 'Gestão restrita ao administrador.'}
      <button data-go="links">Hub de links →</button></div>
      <h2>Express Entregas</h2>

      <div class="cards">
      ${card("Lojistas aguardando", pending(data.stores), `${data.stores.length} cadastrados · ${blocked(data.stores)} bloqueados`, "lojistas", pending(data.stores) > 0)}
      ${card("Motoboys aguardando", pending(data.couriers), `${data.couriers.length} cadastrados · ${blocked(data.couriers)} bloqueados`, "motoboys", pending(data.couriers) > 0)}
      ${card("Corridas hoje", ordersToday.length, `${open.length} em aberto agora`, "pedidos")}
      ${card("Pagamento atrasado", money(pay.overdue), `${pay.overdueCount} corrida(s) de dias anteriores`, "pagamentos", pay.overdueCount > 0)}
      ${card("Em aberto ao motoboy", money(pay.open), `${pay.openCount} corrida(s) sem informar`, "pagamentos")}
      ${card("Aguardando confirmação", money(pay.reported), `${pay.reportedCount} corrida(s) informadas`, "pagamentos")}
    </div>
    `;
  }

  function paymentsHtml() {
    if (!data) return `<div class="panel"><p>Carregando dados…</p></div>`;
    const accounts = window.ExpressPayments.accounts(data.orders).slice(0, 100);
    const stateTag = (t) => t.openCount ? `<span class="tag open">Em aberto ${money(t.open)}</span>`
      : t.reportedCount ? `<span class="tag reported">Informado ${money(t.reported)}</span>`
      : `<span class="tag confirmed">Confirmado ${money(t.confirmed)}</span>`;
    return `<div class="panel"><h2>Conta do motoboy por dia · loja · motoboy</h2>
      <p>Leitura consolidada das últimas corridas concluídas. A loja informa o pagamento e o motoboy confirma — o administrador não dá baixa.</p>
      <table><thead><tr><th>Dia</th><th>Loja</th><th>Motoboy</th><th>Corridas</th><th>Total</th><th>Situação</th></tr></thead>
      <tbody>${accounts.map((a) => `<tr><td>${esc(a.day)}</td><td>${esc(a.storeName || "—")}</td>
        <td>${esc(a.courierName || "—")}</td><td>${a.totals.count}</td><td>${money(a.totals.total)}</td>
        <td>${stateTag(a.totals)}</td></tr>`).join("") || '<tr><td colspan="6">Nenhuma corrida concluída ainda.</td></tr>'}
      </tbody></table></div>`;
  }

  function clientsHtml() {
    if (!data) return `<div class="panel"><p>Carregando dados…</p></div>`;
    const phones = new Set(data.orders.map((o) => String(o.phone || "").replace(/\D/g, "")).filter(Boolean));
    const done = data.orders.filter((o) => o.status === "done").length;
    return `<div class="cards">
      ${card("Clientes atendidos", phones.size, "telefones distintos nas corridas recentes", "clientes")}
      ${card("Entregas concluídas", done, "nas corridas recentes lidas", "pedidos")}
      ${card("Corridas lidas", data.orders.length, "janela de leitura pontual", "pedidos")}
    </div>
    <div class="panel"><h2>Regra de privacidade</h2>
    <p>Não há lista de clientes cruzando lojas. Dados pessoais só aparecem dentro do
    pedido ou do chamado correspondente, como prometido no aceite do cliente.
    Aqui ficam apenas números agregados, sem nome, telefone ou endereço.</p></div>`;
  }

  const groups = {
    Clientes: [
      ["Como comprar", "/delivery/"], ["Encontrar lojas", "/loja/vitrine/"],
    ],
    Lojistas: [
      ["Serviços para lojas", "/cadastro/"], ["Cadastrar loja", "/entregas/?cadastro=lojista"],
      ["Central do lojista", "/central/"], ["Painel Delivery", "/loja/"],
      ["Equipe da loja", "/loja/equipe/"], ["Receber com Mercado Pago", "/lojista/"],
      ["Solicitar motoboy", "/entregas/"],
    ],
    Motoboys: [
      ["Como trabalhar", "/motoboys/"], ["Cadastrar motoboy", "/entregas/?cadastro=motoboy"],
      ["Acessar corridas", "/entregas/"],
    ],
    Suporte: [
      ["Ajuda", "/ajuda/"], ["Aplicativos", "/download/"], ["Termos de uso", "/termos/"],
      ["Privacidade", "/privacidade/"], ["Suporte WhatsApp", "https://wa.me/5527997042327"],
      ["Rastreio · use o link do pedido para acompanhar", "/rastreio/"],
    ],
  };
  const normalize = value => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  function linksHtml() {
    const catalog = { ...groups, Gestão: SECTIONS.filter(s => me.admin || !s.adminOnly)
      .map(s => [s.label, "/admin/#" + s.id]) };
    return `<div class="tools">
      <input type="search" id="find-link" aria-label="Buscar link" placeholder="Buscar por nome ou endereço">
      <select id="audience" aria-label="Filtrar por público"><option value="">Todos os públicos</option>
        ${Object.keys(catalog).map(g => `<option>${g}</option>`).join("")}</select>
      </div><p role="status" id="link-status"></p>
      ${Object.entries(catalog).map(([group, items]) => `
        <section data-group="${group}"><h2>${group}${group === "Gestão" ? " · acesso restrito" : ""}</h2>
          <div class="links">${items.map(([label,path]) => {
            const url = new URL(path, location.origin).href;
            return `<article><a target="_blank" rel="noopener noreferrer" href="${esc(url)}">${esc(label)} ↗<span>${esc(url)}</span></a>
              <button type="button" data-copy aria-label="Copiar link de ${esc(label)}">Copiar link</button></article>`;
          }).join("")}</div></section>`).join("")}`;
  }
  $("#native").addEventListener("input", event => {
    if (!event.target.matches("#find-link,#audience")) return;
    const term = normalize($("#find-link").value.trim());
    const audience = $("#audience").value;
    let count = 0;
    document.querySelectorAll("[data-group]").forEach(group => {
      const before = count;
      group.querySelectorAll("article").forEach(row => {
        row.hidden = Boolean(audience && group.dataset.group !== audience) ||
          !normalize(group.dataset.group + " " + row.querySelector("a").textContent).includes(term);
        if (!row.hidden) count++;
      });
      group.hidden = count === before;
    });
    $("#link-status").textContent = count ? count + " link(s)" : "Nenhum resultado. Mude o público ou a busca.";
  });
  $("#native").addEventListener("click", async event => {
    const button = event.target.closest("[data-copy]");
    if (!button) return;
    const status = $("#link-status");
    const anchor = button.parentElement.querySelector("a");
    try {
      await navigator.clipboard.writeText(anchor.href);
      status.textContent = "Link copiado";
      button.textContent = "Copiado ✓";
      setTimeout(() => { button.textContent = "Copiar link"; }, 2000);
    } catch {
      window.prompt("Copie o endereço", anchor.href);
    }
  });

  function systemHtml() {
    const events = (data?.events || []).slice().sort((a, b) => (b.at || 0) - (a.at || 0));
    return `<div class="panel"><h2>Auditoria — ações administrativas recentes</h2>
      <p>As ações administrativas são registradas no servidor (aprovações, tarifas, cidades,
      avisos). A tela de leitura dessa trilha ainda depende de liberação no backend —
      lacuna conhecida, sem dado inventado aqui.</p>
      <table><thead><tr><th>Quando</th><th>Ação</th><th>Alvo</th></tr></thead><tbody>
      ${events.map((e) => `<tr><td>${e.at ? new Date(e.at).toLocaleString("pt-BR") : "—"}</td>
        <td>${esc(e.action || "—")}</td><td>${esc(e.targetUid || e.cityId || e.alertId || "—")}</td></tr>`).join("")
        || '<tr><td colspan="3">Trilha registrada no servidor; leitura em tela pendente de backend.</td></tr>'}
      </tbody></table></div>
    <div class="panel"><h2>Saúde da plataforma</h2><p id="health">Conferindo rotas…</p></div>`;
  }

  async function checkHealth() {
    const el = $("#health"); if (!el) return;
    const routes = [...new Set(["/", "/admin/", ...Object.values(groups).flat().map(([,path]) => path).filter(path => path.startsWith("/"))])];
    const results = await Promise.all(routes.map(async (r) => {
      try { const res = await fetch(r, { method: "HEAD" }); return `${r} ${res.status}`; }
      catch { return `${r} sem resposta`; }
    }));
    if (el.isConnected) el.textContent = results.join(" · ");
  }

  const NATIVE = { overview: overviewHtml, payments: paymentsHtml,
    clients: clientsHtml, links: linksHtml, system: systemHtml };

  function render() {
    const current = SECTIONS.find((s) => s.id === section && (me.admin || !s.adminOnly)) || SECTIONS[0];
    section = current.id;
    $("#section-title").textContent = current.label;
    $("#section-desc").textContent = current.desc;
    renderNav();
    const native = $("#native"), wrap = $("#embed-wrap");
    if (current.native) {
      wrap.hidden = true; native.hidden = false;
      native.innerHTML = data?.incomplete && ["overview","clients","payments"].includes(current.native)
        ? '<div class="panel" role="alert">Dados incompletos. Confira a conexão e as permissões e use Atualizar.</div><div class="shortcuts"><button data-go="links">Hub de links</button></div>'
        : NATIVE[current.native]();
      if (current.native === "system") checkHealth();
    } else {
      native.hidden = true; wrap.hidden = false;
      const tabs = (current.tabs || []).filter(([, src]) =>
        me.admin || !/adminEmbed=(rates|offers|alerts|quotes|integrations)/.test(src)
          && !src.includes("admin=atendimento"));
      $("#embed-tabs").innerHTML = tabs.map(([label, src], i) =>
        `<button type="button" data-src="${esc(src)}" class="${i === 0 ? "active" : ""}">${esc(label)}</button>`).join("");
      showEmbed(tabs[0]?.[1] || current.embed);
    }
  }

  let embedTimer = null;
  function showEmbed(src, force) {
    const frame = $("#embed"), overlay = $("#embed-loading");
    if (!force && frame.dataset.src === src && frame.dataset.ready === "1") return;
    frame.dataset.src = src; frame.dataset.ready = "";
    frame.classList.add("loading"); overlay.hidden = false;
    clearTimeout(embedTimer);
    embedTimer = setTimeout(() => revealEmbed(), 15000);
    frame.src = src;
  }
  function revealEmbed() {
    clearTimeout(embedTimer);
    const frame = $("#embed");
    frame.dataset.ready = "1"; frame.classList.remove("loading");
    $("#embed-loading").hidden = true;
  }
  addEventListener("message", (e) => {
    if (e.origin === location.origin && e.data?.type === "express-admin-embed-ready") revealEmbed();
  });
  function go(id) { section = id; history.replaceState(null, "", `#${id}`); render(); }
  $("#nav").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-section]"); if (btn) go(btn.dataset.section);
  });
  $("#native").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-go]"); if (btn) go(btn.dataset.go);
  });
  $("#embed-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-src]"); if (!btn) return;
    $("#embed-tabs").querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
    showEmbed(btn.dataset.src);
  });
  $("#refresh").addEventListener("click", async () => {
    $("#feedback").textContent = "";
    await loadData(); if (!me) return; render();
    if (!$("#embed-wrap").hidden && $("#embed").dataset.src) showEmbed($("#embed").dataset.src, true);
  });
  $("#sign-out").addEventListener("click", async () => {
    await fb.signOut(auth).catch(() => {});
    location.replace("../central/");
  });
  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("#login-feedback").textContent = "";
    try {
      await authReady;
      await fb.signInWithEmailAndPassword(auth, $("#email").value.trim(), $("#password").value);
      $("#password").value = "";
    } catch {
      $("#login-feedback").textContent = "E-mail ou senha incorretos, ou conta sem acesso administrativo.";
    }
  });

  let session = 0;
  addEventListener("hashchange", () => {
    section = location.hash.slice(1);
    if (me) render();
  });
  fb.onAuthStateChanged(auth, async (user) => {
    const currentSession = ++session;
    me = null; data = null;
    $("#app").hidden = true;
    $("#native").replaceChildren();
    $("#embed").removeAttribute("src");
    delete $("#embed").dataset.src;
    if (!user) {
      me = null; data = null;
      $("#app").hidden = true; $("#gate").hidden = false;
      $("#gate-loading").hidden = true; $("#login-form").hidden = false;
      return;
    }
    const [token, managed] = await Promise.all([
      fb.getIdTokenResult(user).catch(() => null),
      read(`cityManagers/${user.uid}`),
    ]);
    if (session !== currentSession) return;
    const admin = token?.claims?.admin === true;
    const manager = Boolean(managed && Object.values(managed).some((v) => v === true));
    if (!admin && !manager) {
      $("#app").hidden = true; $("#gate").hidden = false;
      $("#gate-loading").hidden = true; $("#login-form").hidden = false;
      $("#login-feedback").textContent = "Esta conta não possui permissão administrativa.";
      return;
    }
    me = { user, admin, manager };
    $("#who").textContent = `${user.email || ""} · ${admin ? "Administrador" : "Gestor da cidade"}`;
    $("#gate").hidden = true; $("#app").hidden = false;
    render();
    await loadData();
    if (currentSession === session && me && ["visao","clientes","pagamentos","sistema"].includes(section)) render();
  });
})();
