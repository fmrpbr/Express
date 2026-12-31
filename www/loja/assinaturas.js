"use strict";
window.ShopSubscriptions = function (panel, {admin, call, esc, toast, active}) {
  const root = document.createElement("div");
  panel.replaceChildren(root);
  const alive = () => active() && root.isConnected;
  const brl = cents => (cents / 100).toLocaleString("pt-BR", {style:"currency", currency:"BRL"});
  const date = ms => new Date(ms).toLocaleDateString("pt-BR", {timeZone:"America/Sao_Paulo"});
  const cents = value => Math.round(Number(value) * 100);
  const option = (id, label) => '<option value="' + esc(id) + '">' + esc(label) + '</option>';
  const field = (name, label, value, max, step = 1, min = 0) =>
    `<label>${label}<input required name="${name}" type="number" inputmode="${step === 1 ? "numeric" : "decimal"}"
      min="${min}" step="${step}" max="${max}" value="${value}"></label>`;
  const check = (name, label, checked) =>
    `<label class="sub-check"><input type="checkbox" name="${name}" ${checked ? "checked" : ""}>${label}</label>`;
  const choices = (name, label, list, current) =>
    `<label>${label}<select name="${name}">${list.map(x =>
      `<option ${current === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>`;
  const save = title => `<label>Motivo do registro<input name="reason" required maxlength="160" placeholder="Sem dados pessoais"></label>
    <button type="submit" class="btn-primary">${title}</button><p role="alert"></p>`;
  let data, uid = "", period, busy = false;
  const dateTime = ms => new Date(ms).toLocaleString("pt-BR",
    {timeZone:"America/Sao_Paulo", day:"2-digit", month:"2-digit", year:"numeric",
     hour:"2-digit", minute:"2-digit"});
  const trialLine = c => {
    const t = c.trial;
    if (!t) return "";
    if (t.phase === "expired") return `<span><strong>Teste encerrado em ${dateTime(t.trialEnd)}.</strong>
      Novos pedidos ficam pausados até a escolha do plano; pedidos em andamento continuam acessíveis.</span>`;
    const left = t.phase === "lastDay" ? "Último dia do teste"
      : t.daysRemaining === 1 ? "Falta 1 dia" : "Faltam " + t.daysRemaining + " dias";
    return `<span>Plano em teste: <strong>${esc(t.planName)}</strong> · termina em
      ${dateTime(t.trialEnd)} · <strong>${left}</strong></span>`;
  };
  const summary = c => `<div class="sub-current"><b>${c.founder ? "★ Fundador · " : ""}${esc(c.name)}</b>
    <span>${esc(c.phase)} · ${brl(c.cents)}/mês em simulação</span>
    ${c.commercialState ? `<span>Estado comercial: <strong>${esc(c.commercialState.label)}</strong>${c.commercialState.acceptsOrders ? "" : " · novos pedidos pausados"}</span>` : ""}
    ${c.discount ? "<span>Desconto de " + c.discount + "%</span>" : ""}
    ${trialLine(c)}
    ${!c.trial && c.trialEnd ? "<span>Fim do teste em " + date(c.trialEnd) + "</span>" : ""}
    ${c.promoCents != null ? "<span>Oferta de " + brl(c.promoCents) + "/mês até " + date(c.promoEnd) + "</span>" : ""}
    ${c.regularCents !== undefined && c.regularCents !== c.cents ? "<span>Preço mensal após a oferta · " + brl(c.regularCents) + "</span>" : ""}
    ${c.end ? "<span>Fim do período em " + date(c.end) + "</span>" : ""}
    ${c.monthly ? "<span>Mensalidade do mês: " + esc(c.monthly.status) +
      (c.monthly.expected != null ? " · previsto " + brl(c.monthly.expected) : "") +
      " · recebido " + brl(c.monthly.received) +
      (c.monthly.balance ? " · saldo " + brl(c.monthly.balance) : "") + "</span>" : ""}
    ${c.ai ? `<span>IA do mês: <strong>${c.ai.used}${c.ai.quota == null ? "" : "/"+c.ai.quota}</strong> operações · IA paga desligada</span>` : ""}</div>`;
  const notes = new Map([
    ["descriptions","IA local em português quando disponível. Nos demais aparelhos, sugestões por regras."],
    ["analysis","Usa indicadores da loja. IA local quando disponível ou sugestões por regras."],
    ["recovery","Sacola no mesmo aparelho por 24 horas, com autorização. Sem disparos automáticos."],
    ["import","Importação por CSV com revisão antes de salvar."],
    ["tables","QR por comanda, até 200 mesas e 80 linhas por comanda. Recebimento presencial."],
    ["payments","Os meios disponíveis dependem da configuração da loja. Pix manual desativado."],
    ["campaigns","Exige autorização para ofertas. O envio é feito pelo lojista."],
  ]);
  function featureList(entries) {
    return `<ul class="sub-benefits">${entries.map(([id,name])=>
      `<li>${esc(name)}${notes.has(id) ? ` <span>${esc(notes.get(id))}</span>` : ""}</li>`
    ).join("")}</ul>`;
  }
  const featuredOf = (p,id) => p.featured ?? p.highlights ??
    ({inicial:2,profissional:5,premium:10})[id] ?? 2;
  const limits = (p,id) => [
    p.products ? Math.min(p.products,data.ceiling) : data.ceiling,
    Math.min(p.photos,5),p.staff,featuredOf(p,id)
  ];
  const activationNote = () => {
    if (!data.activation) return "";
    const labels = {commercialization:"Comercialização",newTrials:"Novos testes",
      restrictions:"Restrições",autoClose:"Fechamento automático",billing:"Cobrança",
      weeklyFee:"Taxa semanal",delinquencySuspension:"Suspensão por atraso",
      paidAI:"IA paga",autoCampaigns:"Campanhas automáticas"};
    const rows = Object.entries(labels).map(([key,label]) =>
      label + ": " + (data.activation[key] ? "ativada" : "desativada")).join(" · ");
    return `<p><strong>Chaves de ativação (somente leitura)</strong><br>${esc(rows)}</p>`;
  };
  function bindComparison() {
    const box = root.querySelector("#sub-compare");
    if (!box) return;
    const [from,to] = box.querySelectorAll("select");
    const result = box.querySelector("[role=status]");
    to.selectedIndex = 1;
    const draw = () => {
      if (from.value===to.value) {
        result.textContent="Escolha dois planos diferentes.";
        return;
      }
      const a=data.plans[from.value], b=data.plans[to.value];
      const delta=b.cents-a.cents;
      const left=limits(a,from.value), right=limits(b,to.value);
      const change=(title,items,open)=>items.length ?
        `<details ${open?"open":""}><summary>${title} (${items.length})</summary>${featureList(items)}</details>` : "";
      result.innerHTML=`
        <p><strong>${delta ? brl(Math.abs(delta))+(delta>0?" a mais":" a menos")+" por mês" : "Mesmo preço mensal"}</strong><br>
        ${brl(a.cents)} → ${brl(b.cents)} · preços de tabela, sem descontos ou isenções.</p>
        <div class="sub-meters">${["Produtos","Fotos por produto","Acessos","Destaques"].map((label,i)=>
          `<div class="sub-meter">${label}<b>${left[i]} → ${right[i]}</b></div>`).join("")}</div>
        <p>Suporte · ${esc(a.support)} → ${esc(b.support)}<br>IA · ${esc(a.ai)} → ${esc(b.ai)}</p>
        ${change("Entram",data.benefits.filter(([id])=>!a.features[id] && b.features[id]),true)}
        ${change("Saem",data.benefits.filter(([id])=>a.features[id] && !b.features[id]),true)}
        ${change("Em comum",data.benefits.filter(([id])=>a.features[id] && b.features[id]),false)}
        <small>Os números consideram o teto técnico atual. Benefícios individuais e uso da loja aparecem em Comparar limites e recursos.</small>`;
    };
    from.onchange=to.onchange=draw;
    draw();
  }
  function planCard([id,p]) {
    const features = data.benefits.filter(([fid]) => p.features[fid]);
    return `<article class="panel"><h3>${esc(p.name)}</h3><strong class="sub-price">${brl(p.cents)}<small> / mês</small></strong>
      <p>${p.products ? p.products + " produtos" : "Produtos conforme condição especial"} · ${p.photos} ${p.photos === 1 ? "foto" : "fotos"} por produto · ${p.staff} ${p.staff === 1 ? "acesso" : "acessos"} · ${featuredOf(p,id)} destaques</p>
      <p>IA · ${esc(p.ai)}<br>Suporte · ${esc(p.support)}</p>
      <details><summary>${features.length} recursos no plano</summary>
        ${featureList(features)}</details></article>`;
  }
  function editPlan(id) {
    if (!id && data.capacity?.remaining === 0) {
      root.querySelector("#sub-editor").textContent = "Catálogo completo. Escolha um plano existente para editar.";
      return;
    }
    const p = data.plans[id] || {...data.plans.inicial, name:""};
    root.querySelector("#sub-editor").innerHTML = `
      <form data-task="adminSavePlan">
        <label>Nome do plano<input name="title" value="${esc(p.name)}" required maxlength="40"></label>
        <div class="sub-fields">
          ${field("price","Mensalidade (R$)",(p.cents/100).toFixed(2),id === "inicial" ? 0 : 9999.99,0.01)}
          ${field("products","Produtos ativos (0 = condição especial)",p.products,100000)}
          ${field("photos","Fotos por item",p.photos,100,1,1)}
          ${field("staff","Acessos",p.staff,10000,1,1)}
          ${field("featured","Produtos em destaque",featuredOf(p,id),500)}
          ${choices("ai","IA",["Sem IA","Limitada","Avançada"],p.ai)}
          ${choices("support","Suporte",["Normal","Preferencial","Prioritário"],p.support)}
        </div>
        <details><summary>Recursos do plano</summary>
          ${data.benefits.map(([k,v]) => check(k,esc(v),p.features[k])).join("")}</details>
        <small>As alterações valem para novas atribuições. Condições existentes são preservadas.</small>
        ${save(id ? "Salvar plano" : "Criar plano")}
      </form>`;
  }
  function bindReview() {
    const box = root.querySelector("#plan-review");
    const selected = uid;
    box.ontoggle = async () => {
      if (!box.open || box.dataset.loaded) return;
      const view = box.querySelector("div");
      box.dataset.loaded = "1";
      view.textContent = "Consultando as configurações da loja…";
      try {
        const result = await call(admin ? "adminPlanReview" : "myPlanReview", admin ? {uid:selected} : {});
        if (!alive() || !box.isConnected || selected !== uid) return;
        const {usage, grants, current, options, ceiling} = result;
        const labels = new Map(data.benefits);
        const names = ids => ids.map(id => esc(labels.get(id))).join(", ");
        view.innerHTML = `
          <p>Simulação sem cobrança. Nenhum pedido, acesso ou produto será alterado.</p>
          <label>Comparar com<select id="compare-plan">${option("", "Condição atual · " + current.name)}
            ${options.map(p => option(p.id,p.name)).join("")}</select></label>
          <div class="plan-result" role="status"></div>
          <small>${usage.activeProducts != null ? `O plano conta os produtos ativos. O catálogo conserva ${usage.products} produtos ao todo.` : "A simulação inclui os produtos pausados."} O proprietário ocupa um acesso. Hoje o catálogo aceita até ${ceiling} produtos e até cinco fotos por produto. Convites só contam após o aceite. A verificação não mede uso de mesas, IA, importação ou sacolas. Confira esses recursos antes de decidir.</small>
          ${grants.features?.length ? "<p>Benefícios extras · " + names(grants.features) + "</p>" : ""}
          ${admin ? `<details><summary>Benefícios individuais</summary>
            <form data-task="adminPlanGrants">
              <p>Valem para todas as simulações desta loja, mesmo após trocar o plano. Para restaurar o padrão, use zero e desmarque as opções.</p>
              ${field("products","Mínimo de vagas para produtos",grants.products || 0,ceiling)}
              ${field("staff","Mínimo de acessos",grants.staff || 0,10000)}
              ${field("photos","Mínimo de fotos por produto",grants.photos || 0,100)}
              ${field("featured","Mínimo de destaques",grants.featured ?? grants.highlights ?? 0,500)}
              ${check("unlimited","Sem limite comercial de produtos",grants.unlimited)}
              <details><summary>Recursos adicionais</summary>
                ${data.benefits.map(([k,v]) => check(k,esc(v),grants.features?.includes(k))).join("")}</details>
              ${save("Salvar benefícios")}
            </form></details>` : ""}
        `;
        const selector = view.querySelector("select");
        selector.onchange = () => {
          const p = options.find(x => x.id === selector.value) || current;
          const meter = (label,q,note) => `<div class="sub-meter">
            <span>${label}</span><b>${q.used}${q.limit == null ? "" : " de " + q.limit}</b>
            ${q.limit == null ? "" : `<progress value="${Math.min(q.used,q.limit)}" max="${q.limit}" aria-label="${label}"></progress>`}
            <small>${q.excess ? `<strong>${q.excess} acima do previsto</strong> · ` : ""}${note}</small></div>`;
          const diff = (label,ids) => ids?.length ? `<details><summary>${label} (${ids.length})</summary>
            ${featureList(data.benefits.filter(([id])=>ids.includes(id)))}</details>` : "";
          if (!p.quotas) {
            view.querySelector(".plan-result").textContent = "Atualize a página para consultar os novos limites.";
            return;
          }
          const {products, staff, photos, featured} = p.quotas;
          view.querySelector(".plan-result").innerHTML = `
            <strong>${p.compatible && !p.withInvites.excess ? "Uso medido dentro dos limites" : "Pontos para revisar"}</strong>
            <div class="sub-meters">
              ${meter(usage.activeProducts != null ? "Produtos ativos" : "Produtos",products,p.commercial == null ? "Sem limite comercial" : products.remaining+" vagas disponíveis")}
              ${meter("Acessos",staff,usage.pending+" convite(s) pendente(s)")}
              ${meter("Fotos por produto",photos,usage.photographed+" produto(s) com foto")}
              ${featured ? meter("Destaques",featured,"produtos com estrela") : ""}
            </div>
            ${p.withInvites.excess > staff.excess ? `<p>Com todos os convites aceitos, seriam ${p.withInvites.used} acessos para ${staff.limit} vagas.</p>` : ""}
            ${p.missing.length ? `<p><b>Em uso fora do plano</b> · ${names(p.missing)}</p>` : ""}
            ${diff("Recursos configurados",usage.configured)}
            ${diff("Entrariam na proposta",p.added)}
            ${diff("Sairiam da proposta",p.removed)}`;
        };
        selector.onchange();
        const unlimited = view.querySelector("[name=unlimited]");
        if (unlimited) {
          unlimited.onchange = () => { view.querySelector("[name=products]").disabled = unlimited.checked; };
          unlimited.onchange();
        }
      } catch {
        delete box.dataset.loaded;
        view.textContent = "Consulta indisponível. Feche e abra a comparação para tentar novamente.";
      }
    };
  }
  const review = '<details id="plan-review"><summary>Uso atual, limites e recursos</summary><div></div></details>';

  const trialDates = t => t?.trialEnd
    ? dateTime(t.start || t.trialEnd - 30 * 86400000) + " até " + dateTime(t.trialEnd) +
      (Date.now() >= t.trialEnd ? " (vencido)" : " (vigente)")
    : "sem período de teste registrado";
  const storeLine = s => `<b>${esc(s.name)}</b> · /${esc(s.slug || "")}` +
    (s.address ? " · " + esc(s.address) : "") + (s.city ? " · " + esc(s.city) : "") +
    `<br>Teste: ${trialDates(s.trial)}` +
    (s.contract ? `<br>Contrato atual: ${esc(s.contract.planName || s.contract.planId || "")}` +
      (s.contract.founder ? " · Fundador" : "") + (s.contract.exempt ? " · Isenção" : "") : "");
  function trialReviewBox(s) {
    const pending = (data.trialReviews || []).find(r => r.uid === s.uid);
    return `<section class="panel" id="trial-review">
      <h3>Teste de 30 dias ${pending ? "a revisar" : "· conferência manual"}</h3>
      ${pending ? `<p role="alert">${esc(pending.reasonLabel)}.` +
        (pending.status === "postponed" ? " Revisão adiada" +
          (pending.postponedAt ? " em " + dateTime(pending.postponedAt) : "") +
          (pending.postponeReason ? ": " + esc(pending.postponeReason) : "") + "." : "") +
        ` O direito fica pendente até a decisão; nenhum período novo é concedido antes.</p>` : ""}
      <p>Cadastro atual<br>${storeLine({name:s.name, slug:s.slug, address:s.address,
        trial:s.trial, contract:null})}</p>
      <p>Nome e endereço servem só para localizar o cadastro anterior. CNPJ válido,
        sozinho, não prova que é o mesmo estabelecimento. Vincular aplica só o
        período anterior: não transfere propriedade, clientes, pedidos, catálogo,
        saldo nem permissões, e não dá acesso à outra loja. Contrato vigente,
        Fundador, isenções, pedidos e Entregas são preservados.</p>
      <label>Buscar cadastro anterior por nome, endereço ou slug
        <input id="trial-search" maxlength="80" placeholder="Ex.: nome parecido ou rua"></label>
      <button type="button" class="btn-ghost" data-trial-search>Buscar</button>
      <div id="trial-candidates" role="status">
        ${pending?.previous?.length ? "<p>Localizado pelo sistema:</p>" +
          pending.previous.map(c => `<label><input type="radio" name="trial-previous"
            value="${esc(c.uid)}" data-trial-end="${c.trial?.trialEnd || ""}">
            ${storeLine(c)}</label>`).join("") : ""}
      </div>
      <fieldset><legend>Decisão</legend>
        <label><input type="radio" name="trial-decision" value="link"> Vincular cadastro anterior — usar o período anterior, sem novo teste</label>
        <label><input type="radio" name="trial-decision" value="distinct"> Primeiro cadastro — conceder 30 dias a partir da decisão (ou manter o período próprio)</label>
        ${pending ? `<label><input type="radio" name="trial-decision" value="postpone"> Revisar depois — manter pendente</label>` : ""}
      </fieldset>
      <label>Motivo da decisão (obrigatório)<input id="trial-reason" required maxlength="160"
        placeholder="Sem dados pessoais"></label>
      <button type="button" class="btn-primary" data-trial-confirm>Conferir antes de confirmar</button>
      <div id="trial-confirmation" role="status"></div>
    </section>`;
  }
  function bindTrialReview(s) {
    const box = root.querySelector("#trial-review");
    if (!box) return;
    const pending = (data.trialReviews || []).find(r => r.uid === s.uid);
    const version = pending ? pending.version : (s.trialReviewVersion || 0);
    let candidates = pending?.previous || [];
    let decisionId = null;
    box.querySelector("[data-trial-search]").onclick = async () => {
      const out = box.querySelector("#trial-candidates");
      const query = box.querySelector("#trial-search").value.trim();
      out.textContent = "Buscando…";
      try {
        const result = await call("adminTrialCandidates", {uid:s.uid, query});
        if (!alive() || !box.isConnected) return;
        candidates = result.candidates;
        out.innerHTML = candidates.length ? candidates.map(c =>
          `<label><input type="radio" name="trial-previous" value="${esc(c.uid)}"
            data-trial-end="${c.trial?.trialEnd || ""}">${storeLine(c)}</label>`).join("")
          : "<p>Nenhum cadastro encontrado com essa busca.</p>";
      } catch (e) { out.textContent = e.message || "Busca indisponível."; }
    };
    box.querySelector("[data-trial-confirm]").onclick = () => {
      const decision = box.querySelector("[name=trial-decision]:checked")?.value;
      const reason = box.querySelector("#trial-reason").value.trim();
      const chosen = box.querySelector("[name=trial-previous]:checked");
      const previous = candidates.find(c => c.uid === chosen?.value);
      const out = box.querySelector("#trial-confirmation");
      if (!decision) { out.textContent = "Escolha a decisão."; return; }
      if (!reason) { out.textContent = "Informe o motivo da decisão."; return; }
      if (decision === "link" && !previous?.trial?.trialEnd) {
        out.textContent = "Selecione o cadastro anterior com período registrado."; return;
      }
      decisionId = decisionId || (crypto.randomUUID ? crypto.randomUUID()
        : "decisao-" + Date.now() + "-" + Math.random().toString(36).slice(2));
      const effect = decision === "link"
        ? "O teste deste cadastro passa a ser " + trialDates(previous.trial) +
          ", sem novo período. Se já venceu, novos pedidos do Delivery ficam pausados até a escolha do plano; pedidos em andamento e Entregas continuam."
        : decision === "distinct"
        ? (s.trial?.trialEnd ? "O período próprio atual é mantido: " + trialDates(s.trial) + "."
          : "Serão concedidos 30 dias a partir da confirmação.")
        : "Nada muda agora: o direito continua pendente e o caso volta à lista de revisão.";
      out.innerHTML = `<div class="panel"><h4>Confirmar decisão</h4>
        <p>Cadastro atual<br>${storeLine({name:s.name, slug:s.slug, address:s.address, trial:s.trial, contract:null})}</p>
        ${previous && decision === "link" ? `<p>Cadastro anterior<br>${storeLine(previous)}</p>` : ""}
        <p><strong>Efeito:</strong> ${esc(effect)}</p>
        <p>Motivo: ${esc(reason)}</p>
        <button type="button" class="btn-primary" data-trial-save>Confirmar</button>
        <button type="button" class="btn-ghost" data-trial-cancel>Cancelar</button>
        <p role="alert"></p></div>`;
      out.querySelector("[data-trial-cancel]").onclick = () => out.replaceChildren();
      out.querySelector("[data-trial-save]").onclick = async e => {
        const button = e.currentTarget;
        if (button.disabled) return;
        button.disabled = true;
        try {
          await call("adminTrialReviewDecision", {uid:s.uid, decision, reason,
            decisionId, expectedVersion:version,
            previousUid: decision === "link" ? previous.uid : undefined,
            expectedTrialEnd: decision === "link" ? previous.trial.trialEnd : undefined});
          if (alive()) { toast("Decisão registrada."); await load(); }
        } catch (err) {
          out.querySelector("[role=alert]").textContent =
            err.message || "Não foi possível registrar. Atualize o painel.";
          button.disabled = false;
        }
      };
    };
  }
  function bindTrialExtend(s) {
    const box = root.querySelector("#trial-extend");
    if (!box) return;
    let decisionId = null;
    box.querySelector("[data-extend-confirm]").onclick = () => {
      const days = Number(box.querySelector("#extend-days").value);
      const reason = box.querySelector("#extend-reason").value.trim();
      const out = box.querySelector("#extend-confirmation");
      if (!Number.isInteger(days) || days < 1 || days > 90) {
        out.textContent = "Informe de 1 a 90 dias."; return;
      }
      if (!reason) { out.textContent = "Informe o motivo da prorrogação."; return; }
      decisionId = decisionId || (crypto.randomUUID ? crypto.randomUUID()
        : "prorrogacao-" + Date.now() + "-" + Math.random().toString(36).slice(2));
      const newEnd = Math.max(Date.now(), s.trial.trialEnd) + days * 86400000;
      out.innerHTML = `<div class="panel"><h4>Confirmar prorrogação</h4>
        <p><b>${esc(s.name)}</b> · teste até ${dateTime(s.trial.trialEnd)} passa a
        terminar em <strong>${dateTime(newEnd)}</strong> (+${days} dias), sem
        mensalidade nem taxa no período.</p>
        <p>Motivo: ${esc(reason)}</p>
        <button type="button" class="btn-primary" data-extend-save>Confirmar prorrogação</button>
        <button type="button" class="btn-ghost" data-extend-cancel>Cancelar</button>
        <p role="alert"></p></div>`;
      out.querySelector("[data-extend-cancel]").onclick = () => out.replaceChildren();
      out.querySelector("[data-extend-save]").onclick = async e => {
        const button = e.currentTarget;
        if (button.disabled) return;
        button.disabled = true;
        try {
          await call("adminExtendTrial", {uid:s.uid, days, reason, decisionId,
            expectedTrialEnd:s.trial.trialEnd});
          if (alive()) { toast("Teste prorrogado."); await load(); }
        } catch (err) {
          out.querySelector("[role=alert]").textContent =
            err.message || "Não foi possível prorrogar. Atualize o painel.";
          button.disabled = false;
        }
      };
    };
  }
  function trialPendencies() {
    const rows = data.trialReviews || [];
    if (!rows.length) return "";
    return `<div class="panel"><h3>Testes de 30 dias a revisar (${rows.length})</h3>
      ${rows.map(r => `<button type="button" class="sub-due" data-shop="${esc(r.uid)}">
        <b>${esc(r.store.name)}</b><span>${esc(r.reasonLabel)}` +
        (r.status === "postponed" ? " · revisão adiada" : "") +
        ` · teste atual: ${trialDates(r.store.trial)}</span></button>`).join("")}</div>`;
  }
  function editStore() {
    const s = data.stores.find(x => x.uid === uid);
    const slot = root.querySelector("#sub-store");
    if (!s) { slot.replaceChildren(); return; }
    const r = s.record;
    slot.innerHTML = `${summary({...s.current, commercialState:s.commercialState})}
      ${s.trial?.trialEnd && !s.planId ? `<section class="panel" id="trial-extend">
        <h3>Prorrogar teste gratuito</h3>
        <p>Período atual: ${trialDates(s.trial)}. A prorrogação soma dias a partir
        do fim atual (ou de hoje, se já venceu), sem mensalidade nem taxa no teste,
        e fica registrada com motivo. Não cria teste novo nem altera contrato.</p>
        <label>Dias de prorrogação (1 a 90)<input id="extend-days" type="number"
          inputmode="numeric" min="1" max="90" value="7"></label>
        <label>Motivo (obrigatório)<input id="extend-reason" maxlength="160"
          placeholder="Sem dados pessoais"></label>
        <button type="button" class="btn-primary" data-extend-confirm>Conferir antes de prorrogar</button>
        <div id="extend-confirmation" role="status"></div>
      </section>` : ""}
      ${trialReviewBox(s)}
      <details><summary>Definir nova condição</summary>
      <form data-task="adminAssignSubscription">
        <p>Substitui a condição anterior a partir de hoje. Para retirar a simulação, selecione Sem adesão.</p>
        <label>Plano<select name="planId">${option("","Sem adesão")}${planOptions()}</select></label>
        ${!s.usedFounder && availableFounders() > 0 ? check("founder","Fundador · Premium por 90 dias grátis e 12 meses por até R$ 29,90/mês") : ""}
        <fieldset class="sub-fields">
          ${field("days","Teste em dias",0,365)}
          ${field("duration","Dias totais (0 sem fim)",0,3650)}
          ${field("discount","Desconto (%)",0,100)}
          ${check("exempt","Isenção total")}
        </fieldset>
        ${save("Salvar condição")}
      </form></details>
      <details><summary>Conferência mensal · ${esc(data.period)}</summary>
        <form data-task="adminSubscriptionRecord">
          <p>Registro manual de totais externos. Não emite cobranças. Ao atualizar, informe o total do mês.</p>
          ${field("due","Dia de vencimento (0 sem data)",r?.due || 0,31)}
          ${field("grace","Carência em dias (0 a 30)",r?.grace || 0,30)}
          <small>O valor previsto fica registrado ao salvar e será recalculado se o dia mudar. A carência não bloqueia a loja.</small>
          ${field("received","Recebido (R$)",((r?.received || 0)/100).toFixed(2),999999.99,0.01)}
          ${field("tokens","Tokens de IA",r?.tokens || 0,1000000000)}
          ${save("Registrar conferência")}
        </form>
        <form data-task="adminConfirmMonthlyPayment">
          <p>Confirmar pagamento da mensalidade (Pix ou manual). Cobrança automática desativada; a confirmação é administrativa e fica auditada.</p>
          ${field("amount","Valor pago (R$)","0.00",999999.99,0.01)}
          <label>Forma<select name="method"><option value="pix">Pix</option><option value="manual">Manual</option></select></label>
          ${save("Confirmar pagamento")}
        </form></details>`;
    const f = slot.querySelector("[data-task=adminAssignSubscription]");
    const plan = f.elements.planId;
    plan.value = s.planId;
    const founder = f.elements.founder;
    const toggle = () => {
      if (founder?.checked) plan.value = "premium";
      plan.disabled = !!founder?.checked;
      f.querySelector("fieldset").disabled = !!founder?.checked || !plan.value;
    };
    plan.onchange = toggle;
    if (founder) founder.onchange = toggle;
    toggle();
    bindTrialReview(s);
    bindTrialExtend(s);
    slot.insertAdjacentHTML("beforeend",review);
    bindReview();
  }
  function planOptions() {
    return Object.entries(data.plans).map(([id,p]) => option(id,p.name)).join("");
  }
  // Durante a publicação, a revisão anterior da API ainda pode omitir o limite.
  const founderLimit = () => data.founderLimit ?? 5;
  const availableFounders = () => Math.max(0, founderLimit() - data.founders);
  function trials() {
    // Inclui o teste gratuito sem contrato (commercialTrial), que antes
    // não aparecia nesta lista.
    const end = s => s.current.trialEnd || (!s.planId && s.trial?.trialEnd) || null;
    const stores = data.stores.filter(s => end(s) && !s.current.exempt)
      .sort((a,b) => end(a) - end(b));
    if (!stores.length) return "";
    return `<details><summary>Testes em andamento (${stores.length})</summary>
      ${stores.map(s => `<button type="button" class="sub-due" data-shop="${esc(s.uid)}">
        <b>${esc(s.name)}</b><span>Até ${date(end(s))}</span></button>`).join("")}</details>`;
  }
  function statementText(r) {
    return [r.date ? r.date.split("-").reverse().join("/") : r.period, r.status,
      r.expected==null ? "Sem referência" : "Previsto "+brl(r.expected),
      "Recebido "+brl(r.received), r.balance ? "Saldo "+brl(r.balance) : "",
      r.grace && r.until ? "Carência até "+r.until.split("-").reverse().join("/") : ""]
      .filter(Boolean).map(esc).join(" · ");
  }
  // 4.0.6: dashboard administrativo comercial consolidado. Somente
  // leitura, derivado no servidor; cobrança e chaves seguem desligadas.
  function dashboard() {
    const d = data.dashboard;
    if (!d) return `<div class="sub-grid">
      <div class="panel">Projeção mensal atual<strong>${brl(data.monthlyCents)}</strong></div>
      <div class="panel">Fundadores<strong>${data.founders} · limite ${founderLimit()}</strong>
        <small>${availableFounders() ? "Vagas restantes · " + availableFounders() : "Vagas esgotadas"}</small></div></div>`;
    const line = rows => rows.map(r => esc(r.label || r.name) + " " + r.count).join(" · ") || "—";
    return `<div class="sub-grid">
      <div class="panel">Lojas<strong>${d.approved} aprovadas · ${d.stores} no total</strong>
        <small>${line(d.byState)}</small></div>
      <div class="panel">Planos contratados<strong>${line(d.byPlan)}</strong>
        <small>Projeção mensal ${brl(data.monthlyCents)} em simulação</small></div>
      <div class="panel">Testes gratuitos<strong>${d.trials.active} em andamento</strong>
        <small>${d.trials.expiring7} vencendo em até 7 dias · ${d.trials.awaitingChoice} aguardando escolha · ${d.trials.reviewsPending} revisão(ões) pendente(s)</small></div>
      <div class="panel">Mensalidade do mês<strong>${brl(d.monthly.received)} recebidos</strong>
        <small>Previsto ${brl(d.monthly.expected)} · saldo ${brl(d.monthly.balance)} · ${d.monthly.attention} a revisar</small></div>
      <div class="panel">Taxa semanal R$ 1,00<strong>${brl(d.weekly.dueCents)} a vencer/vencida</strong>
        <small>${d.weekly.active} loja(s) ativa(s) · vencida ${brl(d.weekly.overdueCents)} · paga no mês ${brl(d.weekly.paidMonthCents)} · ${d.weekly.deliveries} entregas faturadas</small></div>
      <div class="panel">Condições especiais<strong>Fundadores ${d.conditions.founders} · limite ${d.conditions.founderLimit}</strong>
        <small>${d.conditions.founderRemaining ? "Vagas restantes · " + d.conditions.founderRemaining : "Vagas esgotadas"} · isentas ${d.conditions.exempt} · com desconto ${d.conditions.discounted} · benefícios individuais ${d.conditions.grants}</small></div>
    </div>
    ${d.attention.length ? `<details class="panel" open><summary>Precisa de atenção (${d.attention.length})</summary>
      ${d.attention.map(s => `<button type="button" class="sub-due" data-attention-shop="${esc(s.uid)}">
        <b>${esc(s.name)}</b><span>${s.reasons.map(esc).join(" · ")}</span></button>`).join("")}</details>`
      : `<p>Nenhuma pendência comercial no momento.</p>`}`;
  }
  function calendar() {
    const rows = data.stores.filter(s=>s.record).sort((a,b)=>a.record.due-b.record.due);
    if (!rows.length) return "<p>Nenhum registro neste mês.</p>";
    const attention = rows.filter(s=>s.statement?.attention ?? true);
    const balance = rows.reduce((sum,s)=>sum+(s.statement?.balance || 0),0);
    return `<details><summary>Conferência mensal (${rows.length}) · ${attention.length} a revisar</summary>
      <p>Saldo simulado com referência · ${brl(balance)}. Registros manuais, sem cobrança ou bloqueio.</p>
      ${rows.map(s=>`<button type="button" class="sub-due" data-shop="${esc(s.uid)}">
        <b>${esc(s.name)}</b><span>${s.statement ? statementText(s.statement) : brl(s.record.received)+" registrados"}</span></button>`).join("")}</details>`;
  }
  function bindHistory() {
    const box = root.querySelector("#sub-history");
    box.ontoggle = async()=>{
      if (!box.open || box.dataset.loaded) return;
      box.dataset.loaded="1";
      const out=box.querySelector("div");
      out.textContent="Consultando registros…";
      try {
        const {history}=await call("mySubscription",{history:true});
        if (!alive() || !box.isConnected) return;
        out.innerHTML=history.map(r=>`<p>${statementText(r)}</p>`).join("") ||
          "<p>Sem registros nos últimos 12 meses.</p>";
      } catch {
        delete box.dataset.loaded;
        out.textContent="Consulta indisponível. Reabra para tentar novamente.";
      }
    };
  }
  function bindChoice() {
    const button = root.querySelector("[data-choose-plan]");
    if (!button) return;
    const box = root.querySelector("#sub-choice");
    button.onclick = async () => {
      button.disabled = true;
      try {
        const offer = await call("previewPlanChoice",{});
        if (!alive()) return;
        if (offer.resume) {
          await call("choosePlan",{choiceId:offer.resume});
          return load();
        }
        const change = offer.mode === "change";
        box.innerHTML = `${change ? `<p>Plano atual: <b>${esc(offer.current.name)}</b> · ${brl(offer.current.cents)}/mês em simulação. A troca passa a valer imediatamente após a confirmação, sem nova degustação e sem alterar a taxa semanal.</p>` : ""}
          <label>${change ? "Novo plano" : "Plano"}<select>${offer.plans.map(p=>option(p.id,p.name+" · "+brl(p.cents)+"/mês")).join("")}</select></label>
          <div data-products></div>
          ${(offer.notes || []).map(n=>`<p>${esc(n)}</p>`).join("")}
          <p>Após o teste, a taxa de R$ 1,00 por entrega depende da habilitação e do aceite semanal da loja. Esta escolha registra o plano em homologação.</p>
          <label><input type="checkbox" data-accept> Concordo com o plano, o preço mensal e a seleção de produtos.</label>
          <button type="button" class="btn-primary" data-save-choice>${change ? "Confirmar troca" : "Confirmar escolha"}</button>
          <button type="button" class="btn-ghost" data-cancel-choice>Cancelar</button>
          <p role="status"></p>`;
        box.querySelector("[data-cancel-choice]").onclick = () => {
          box.replaceChildren();
          button.disabled = false;
        };
        const list = box.querySelector("[data-products]");
        const select = box.querySelector("select");
        const save = box.querySelector("[data-save-choice]");
        const accept = box.querySelector("[data-accept]");
        const current = () => offer.plans.find(p=>p.id===select.value);
        const ids = () => offer.items.length <= current().limit ? offer.items.map(p=>p.id) :
          Array.from(list.querySelectorAll("input:checked"),el=>el.value);
        function update() {
          const count = ids().length;
          save.disabled = !accept.checked || count > current().limit;
          list.querySelector("output").textContent = count+(count===1 ? " ativo · " : " ativos · ")+(offer.items.length-count)+" para arquivar";
        }
        function products() {
          const limit = current().limit;
          accept.checked = false;
          list.innerHTML = `<p>${change ? esc(offer.current.name)+" → <b>"+esc(current().name)+"</b> · " : ""}${brl(current().cents)}/mês em simulação${current().listCents !== current().cents ? " (tabela "+brl(current().listCents)+")" : ""}.</p><p>Limite de ${limit} produtos ativos. Os arquivados ficam salvos no cardápio${offer.archivedCount ? ` (${offer.archivedCount} já arquivado(s) pelo plano; após ampliar, reative em Cardápio)` : ""}.</p><p>O plano exibe até ${current().photos} foto(s) por produto, permite ${current().staff} acesso(s), incluindo o titular, e ${current().featured ?? "—"} destaque(s). Fotos que ficarão guardadas: ${current().excessPhotos}. Funcionários com acesso suspenso: ${current().excessStaff}. Destaques acima do limite: ${current().excessFeatured ?? 0} (as estrelas ficam guardadas; retire uma para destacar outro).</p>` +
            (offer.items.length > limit ? '<fieldset><legend>Selecione quais produtos manter ativos</legend><button type="button" class="btn-ghost" data-clear-selection>Limpar seleção</button>'+
              offer.items.map(p=>`<label><input type="checkbox" value="${esc(p.id)}" checked> ${esc(p.name)}</label>`).join("")+'</fieldset>' : "") +
            '<output aria-live="polite"></output>';
          update();
        }
        list.onclick = e => {
          if (!e.target.closest("[data-clear-selection]")) return;
          list.querySelectorAll("input:checked").forEach(el=>{ el.checked = false; });
          accept.checked = false;
          update();
        };
        list.onchange = () => { accept.checked = false; update(); };
        accept.onchange = update;
        select.onchange = products;
        products();
        save.onclick = async () => {
          const plan = current();
          box.inert = true;
          try {
            await call("choosePlan",{planId:plan.id,version:plan.version,activeIds:ids(),
              terms:offer.terms,accepted:accept.checked});
            if (alive()) { toast(change ? "Plano alterado." : "Plano registrado."); await load(); }
          } catch (e) {
            box.querySelector("[role=status]").textContent = e.message || "Atualize e confira a escolha.";
            button.disabled = false;
          } finally { box.inert = false; }
        };
      } catch (e) {
        box.textContent = e.message || "Atualize para conferir a escolha.";
        button.disabled = false;
      }
    };
  }
  // 4.0.11 "Meu plano": próximo passo, limites e recursos incluídos do
  // plano efetivo (derivados no servidor). Somente leitura.
  function myPlanCard() {
    const m = data.myPlan;
    if (!m) return "";
    const labels = new Map(data.benefits);
    const limit = (label,value,suffix="") =>
      `<div class="sub-meter">${label}<b>${value == null ? "Sem limite comercial" : value + suffix}</b></div>`;
    return `<section class="panel" id="my-plan"><h3>Meu plano · ${esc(m.name)}</h3>
      <p><strong>${esc(m.nextStep.title)}</strong><br>${esc(m.nextStep.detail)}</p>
      <div class="sub-meters">
        ${limit("Produtos ativos",m.limits.products)}
        ${limit("Fotos por produto",m.limits.photos)}
        ${limit("Acessos",m.limits.staff)}
        ${limit("Destaques",m.limits.featured)}
        ${limit("IA no mês",m.limits.aiQuota," operações")}
      </div>
      <p>${m.support ? "Suporte · " + esc(m.support) + "<br>" : ""}${m.ai ? "IA · " + esc(m.ai) + "<br>" : ""}Comissão · 0% · cobrança desativada nesta etapa</p>
      <details><summary>${m.features.length} recursos incluídos</summary>
        ${featureList(data.benefits.filter(([id]) => m.features.includes(id)))}
        ${m.grants.length ? "<p>Benefícios individuais · " +
          m.grants.map(id => esc(labels.get(id))).join(", ") + "</p>" : ""}
      </details></section>`;
  }
  function render() {
    root.innerHTML = `<h2>${admin ? "Planos e assinaturas" : "Meu plano"}</h2>
      <div class="sub-note"><strong>Cobrança desativada · 0% de comissão</strong>
      <p>Os limites comerciais estão em simulação. O assistente local consulta as permissões do plano. Corridas e taxas de pagamento são separadas.</p>${activationNote()}</div>
      ${admin ? `${dashboard()}
      ${trialPendencies()}
      <div class="panel"><h3>Gestão por loja</h3>
        <label>Mês de conferência<input type="month" id="sub-period" value="${esc(data.period)}"></label>
        <p>Registros manuais · ${brl(data.received)} recebidos · ${data.tokens} tokens de IA</p>
        ${calendar()}
        ${trials()}
        <label>Estabelecimento<select id="sub-select">${option("","Selecionar loja")}
        ${data.stores.map(s => option(s.uid,s.name + " · " + s.slug + " · " + s.current.name)).join("")}</select></label>
        <div id="sub-store"></div></div>
      <details class="panel"><summary>Criar ou editar plano</summary>
        ${data.capacity ? `<p>${data.capacity.used} de ${data.capacity.limit} planos cadastrados · ${data.capacity.remaining} vagas</p>` : ""}
        <label>Catálogo<select id="sub-plan">${option("","Novo plano")}${planOptions()}</select></label>
        <div id="sub-editor"></div></details>
      <details class="panel"><summary>Últimas alterações</summary>
        ${data.changes.map(e => `<p>${dateTime(e.at)} · <b>${esc(e.label)}</b><br>${esc(e.reason)}` +
          (e.by ? "<br>Registrado por " + esc(e.by) : "") +
          (e.trialReview?.trialEnd ? "<br>Prazo do teste: " + trialDates({start:e.trialReview.trialStart, trialEnd:e.trialReview.trialEnd}) : "") +
          "</p>").join("") || "<p>Nenhuma alteração.</p>"}</details>`
        : summary(data.current) + myPlanCard() + (data.current.phase === "Aguardando escolha" ? '<button type="button" class="btn-primary" data-choose-plan>Escolher meu plano</button><section id="sub-choice"></section>' :
          data.current.canChange ? '<button type="button" class="btn-primary" data-choose-plan>Alterar plano</button><section id="sub-choice"></section>' : "") + '<details id="sub-history"><summary>Histórico financeiro · 12 meses</summary><p>Simulação e registros manuais. Sem débito automático.</p><div role="status"></div></details>' + review}
      <h3>Planos previstos</h3><p>Hoje cada loja pode cadastrar até ${data.ceiling} produtos com até cinco fotos por item. Os limites dos planos são simulados.</p>
      ${Object.keys(data.plans).length>1 ? `<details class="panel" id="sub-compare">
        <summary>Comparar dois planos</summary>
        <div class="sub-fields"><label>De<select>${planOptions()}</select></label>
          <label>Para<select>${planOptions()}</select></label></div>
        <div role="status"></div></details>` : ""}
      <div class="sub-grid">${Object.entries(data.plans).map(planCard).join("")}</div>
      <button type="button" class="btn-ghost" data-reload>Atualizar</button>`;
    bindComparison();
    if (!admin) { bindChoice(); bindHistory(); bindReview();
      const box = root.querySelector("#plan-review");
      if (box) { box.open = true; box.dispatchEvent(new Event("toggle")); }
      return; }
    const select = root.querySelector("#sub-select");
    select.value = uid;
    root.querySelectorAll("[data-shop],[data-attention-shop]").forEach(button => {
      button.onclick = () => {
        select.value = button.dataset.shop || button.dataset.attentionShop;
        select.onchange();
        select.focus();
        select.scrollIntoView({block:"center"});
      };
    });
    select.onchange = () => { uid = select.value; editStore(); };
    root.querySelector("#sub-period").onchange = e => { period = e.target.value || undefined; load(); };
    root.querySelector("#sub-plan").onchange = e => editPlan(e.target.value);
    editStore();
    editPlan("");
  }
  async function load() {
    root.innerHTML = '<p role="status">Consultando planos…</p>';
    try {
      data = await call(admin ? "adminSubscriptions" : "mySubscription", period ? {period} : {});
      if (alive()) render();
    } catch {
      if (alive()) root.innerHTML = '<p role="alert">Não foi possível consultar os planos.</p><button class="btn-ghost" type="button" data-reload>Tentar novamente</button>';
    }
  }
  root.onclick = e => { if (!busy && e.target.closest("[data-reload]")) load(); };
  root.onsubmit = async e => {
    e.preventDefault();
    if (!admin || busy || !alive()) return;
    const f = e.target, action = f.dataset.task;
    const v = Object.fromEntries(new FormData(f));
    const input = {revision:data.revision, reason:v.reason, period:data.period};
    if (action === "adminSavePlan") {
      input.id = root.querySelector("#sub-plan").value;
      input.plan = {name:v.title, cents:cents(v.price), products:+v.products, photos:+v.photos,
        staff:+v.staff, featured:Number(v.featured || 0), highlights:Number(v.featured || 0),
        ai:v.ai, support:v.support,
        features:Object.fromEntries(data.benefits.map(([k]) => [k,!!v[k]]))};
    } else if (action === "adminPlanGrants") {
      Object.assign(input,{uid, staff:+v.staff,photos:+v.photos,featured:Number(v.featured || 0),
        highlights:Number(v.featured || 0),products:Number(v.products || 0), unlimited:!!v.unlimited,
        features:data.benefits.map(([id]) => id).filter(id => !!v[id])});
    } else if (action === "adminAssignSubscription") {
      Object.assign(input,{uid, planId:f.elements.planId.value, founder:!!v.founder,
        discount:Number(v.discount || 0), exempt:!!v.exempt, days:Number(v.days || 0), duration:Number(v.duration || 0)});
      if (!confirm("Substituir a condição desta loja sem cobrar ou restringir o acesso?")) return;
    } else if (action === "adminConfirmMonthlyPayment") {
      Object.assign(input,{uid, amount:cents(v.amount), method:v.method,
        due:+((data.stores.find(s=>s.uid===uid)?.record?.due) || 10),
        decisionId:"pay-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,10)});
      if (!confirm("Confirmar o recebimento desta mensalidade?")) return;
    } else Object.assign(input,{uid, received:cents(v.received), tokens:+v.tokens, due:+v.due, grace:+v.grace});
    busy = true;
    root.inert = true;
    try {
      await call(action,input);
      if (alive()) { toast("Registro salvo. Cobrança desativada."); await load(); }
    } catch (err) {
      f.querySelector("[role=alert]").textContent = err.message || "Falha ao salvar. Atualize o painel.";
    } finally { busy = false; root.inert = false; }
  };
  load();
};
