"use strict";
function financeReview(t) {
  return {
    ticket: t.orders ? Math.round(t.gross / t.orders) : null,
    freightBalance: t.freight - t.courier,
    cards: t.methods.credit + t.methods.debit,
    pix: t.methods.pix
  };
}

function reviewAmount(raw) {
  const value = raw.trim();
  if (!value) return null;
  if (!/^\d{1,12}([.,]\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(/[.,]/);
  return Number(whole) * 100 + Number(fraction.padEnd(2,"0"));
}

function commissionEstimate(gross, rate) {
  const bps = reviewAmount(rate);
  if (bps === null) return null;
  if (!Number.isSafeInteger(bps) || bps > 10000 || !Number.isSafeInteger(gross) || gross < 0) return NaN;
  return Number((BigInt(gross) * BigInt(bps) + 5000n) / 10000n);
}

if (typeof module !== "undefined" && module.exports) module.exports = {financeReview,reviewAmount,commissionEstimate};
else window.ShopFinance = function(panel,{active,call,esc,money,parse,toast}) {
  const root = document.createElement("div");
  const bar = document.createElement("div");
  bar.className="wf-tools";
  bar.innerHTML='<button type="button" class="btn-soft" data-weekly>Taxas Express · fechamento semanal</button><a href="/entregas/#conta-motoboy">Pagar motoboys</a>';
  panel.replaceChildren(bar,root);
  let data, busy = false, monthly = false;
  const alive = () => root.isConnected && active();
  const types = {income:"Outra receita",expense:"Despesa",deposit:"Suprimento",withdrawal:"Sangria"};
  const metric = (label,value) => `<div class="fin-row"><span>${label}</span><b>${value == null ? "Incompleto" : money(value)}</b></div>`;
  const amount = (name,label) => `<label>${label}<input name="${name}" inputmode="decimal" placeholder="0,00" required></label>`;
  const reason = '<label>Motivo<input name="reason" required maxlength="120"></label>';
  const submit = label => `<button type="submit" class="btn-primary">${label}</button><p role="alert"></p>`;
  const brDate = date => date.split("-").reverse().join("/");
  function rows(t) {
    return [
      ["Recebimentos de pedidos",t.gross],["Pix",t.methods.pix],["Dinheiro",t.methods.cash],
      ["Débito",t.methods.debit],["Crédito",t.methods.credit],["Outros meios",t.methods.other],
      ["Frete cobrado já incluído",t.freight],["Adicional de pagamento já incluído",t.passed],
      ["Custo do motoboy",t.courier],["Taxas absorvidas pela loja",t.fees],
      ["Outras receitas",t.income],["Despesas",t.expense],["Saldo antes dos produtos",t.net],
      ["Custo conhecido dos produtos",t.cost],["Resultado estimado",t.profit],
      ["A receber por data do pedido",t.pending],["Cancelados pagos a conferir",t.cancelledPaid],
      ["Maquininha incluída nas taxas absorvidas",t.cardFees],
    ];
  }
  function report() {
    const t = monthly ? data.monthly : data.daily;
    const review = financeReview(t);
    const fields = rows(t);
    const ex = data.express || {commissionCents:0,weekly:{},monthly:null,dueCents:0};
    const expressRows = [
      ["Express · mensalidade do mês (saldo)",ex.monthly?.balance ?? 0],
      ["Express · taxa semanal vencida/hoje",ex.weekly.dueCents || 0],
      ["Express · taxa semanal em formação",ex.weekly.open || 0],
      ["Express · taxa semanal informada",ex.weekly.reported || 0],
      ["Express · total a pagar (mensalidade + taxa)",ex.dueCents || 0],
      ["Comissão Express sobre vendas",ex.commissionCents || 0],
    ];
    const indicators = [
      ...(review.ticket === null ? [] : [["Ticket médio recebido",review.ticket]]),
      ["Saldo do frete",review.freightBalance],
      ["Cartões brutos",review.cards]
    ];
    const entry = (key,label) => `<label>${label}<input data-review="${key}" inputmode="decimal"
      autocomplete="off" placeholder="0,00"></label><div role="status" data-result="${key}"></div>`;
    root.querySelector("#fin-report").innerHTML = `
      <div class="fin-switch"><button type="button" aria-pressed="${!monthly}">Dia</button>
      <button type="button" aria-pressed="${monthly}">Mês</button></div>
      <div class="fin-summary"><span>Resultado estimado · ${monthly ? brDate(data.date).slice(3) : brDate(data.date)}</span>
        <strong>${t.profit == null ? "Custo incompleto" : money(t.profit)}</strong>
        <small>${t.orders} ${t.orders === 1 ? "pedido recebido" : "pedidos recebidos"}</small></div>
      ${t.unknown ? `<p role="status">${t.unknown} pedido(s) sem custo completo. O lucro fica indisponível para evitar uma estimativa inflada.</p>` : ""}
      ${metric(...fields[0])}
      ${indicators.slice(0,2).map(r=>metric(...r)).join("")}
      <details id="fin-review"><summary>Conferir repasses</summary>
        <p>Use o extrato bruto das mesmas vendas, antes de taxas e por data de confirmação. A diferença é o extrato menos o registrado. Liquidações em outras datas podem gerar diferenças.</p>
        ${metric("Pix registrado",review.pix)}
        ${entry("pix","Pix bruto no extrato (R$)")}
        ${metric("Débito e crédito registrados",review.cards)}
        ${entry("cards","Cartões brutos no extrato (R$)")}
        <p>Conferência temporária. Trocar o período ou atualizar limpa os campos. Nenhum lançamento é criado.</p>
      </details>
      <details><summary>Simular comissão</summary>
        <p>Percentual sobre os recebimentos de pedidos, incluindo frete e adicionais. Apenas simulação, sem cobrança ou alteração no caixa.</p>
        ${entry("rate","Comissão hipotética (%)")}
      </details>
      <details><summary>Pagamentos e adicionais</summary>${fields.slice(1,8).map(r=>metric(...r)).join("")}${metric(...fields[17])}</details>
      ${fields.slice(8,15).map(r=>metric(...r)).join("")}
      <details open><summary>Central financeira · fluxos separados</summary>
      <p>Venda é da loja, corrida é do motoboy, processamento é do provedor e mensalidade/taxa semanal são da Express — separados mesmo quitando juntos. Valores da Express não entram no resultado nem no caixa até o pagamento ser registrado.</p>
      ${metric("Venda recebida (loja)",t.gross)}${metric("Corrida (motoboy)",t.courier)}
      ${metric("Processamento absorvido (provedor)",t.fees)}
      ${expressRows.map(r=>metric(...r)).join("")}
      ${ex.monthly?`<p>Mensalidade: ${esc(ex.monthly.status)}${ex.monthly.date?" · vencimento "+brDate(ex.monthly.date):""}.</p>`:"<p>Sem mensalidade registrada neste mês.</p>"}
      <p>Taxa semanal de R$ 1,00 por entrega: ${ex.weekly.active?"ativa":ex.weekly.enabled?"aguardando aceite":"desativada"}.</p></details>
      <details><summary>Valores fora do resultado</summary>${fields.slice(15,17).map(r=>metric(...r)).join("")}
      <p>Confira manualmente os reembolsos de pedidos cancelados.</p></details>
      <p>Recebimentos pela data de confirmação. Custos de produtos pelo cadastro no pedido, sem custos extras das opções. A corrida já inclui o retorno. Confira o extrato da maquininha e lance apenas despesas ainda não descontadas.</p>
      ${data.exportAllowed === false
        ? '<p class="fine">Exportação financeira em CSV faz parte do plano Profissional.</p>'
        : '<button type="button" class="btn-ghost" id="fin-csv">Exportar resumo CSV</button>'}`;
    root.querySelectorAll("[data-review]").forEach(input => {
      input.oninput = () => {
        const key = input.dataset.review;
        const rate = key === "rate";
        const value = rate ? commissionEstimate(t.gross,input.value) : reviewAmount(input.value);
        const out = root.querySelector(`[data-result="${key}"]`);
        if (value === null) { out.textContent = ""; return; }
        if (!Number.isFinite(value)) {
          out.textContent = rate ? "Use de 0 a 100, com até duas casas decimais." : "Informe um valor positivo ou zero, sem separador de milhar.";
          return;
        }
        if (rate) {
          out.innerHTML = metric("Comissão simulada",value) + metric("Recebimentos após comissão",t.gross-value);
          return;
        }
        const diff = value - review[key];
        out.textContent = diff ? money(Math.abs(diff)) + (diff > 0 ? " a mais no extrato" : " a menos no extrato") : "Valores conferem";
      };
    });
    root.querySelectorAll(".fin-switch button").forEach((b,i) => b.onclick = () => {monthly = !!i; report();});
    const csvBtn = root.querySelector("#fin-csv"); if (csvBtn) csvBtn.onclick = () => {
      const period = monthly ? data.date.slice(0,7) : data.date;
      const csv = ["Período;Indicador;Valor (R$)", ...fields.concat(indicators,expressRows).map(([label,v]) =>
        [period,label,v == null ? "Incompleto" : (v/100).toFixed(2).replace(".",",")].join(";"))].join("\r\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["\ufeff",csv],{type:"text/csv;charset=utf-8"}));
      a.download = "financeiro-"+period+".csv";
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    };
  }
  function render() {
    const c = data.closed;
    root.innerHTML = `<div class="panel-head"><h2 class="sec-title">Financeiro</h2><button class="btn-ghost" type="button" id="fin-reload">Atualizar</button></div>
      <label>Data de referência<input id="fin-date" type="date" lang="pt-BR" min="2000-01-01" max="${data.today}" value="${data.date}"></label>
      ${data.changed ? '<p class="fin-warning" role="alert">Os valores mudaram após o fechamento. Confira e reabra o dia para conciliar.</p>' : ""}
      <div class="panel" id="fin-report"></div>
      <h3>Caixa de ${brDate(data.date)}</h3>
      <p>Caixa físico em dinheiro. O fechamento não interrompe vendas.</p>
      ${c ? `<div class="panel"><h3>Fechado</h3>${metric("Abertura",c.opening)}${metric("Esperado",c.expected)}
        ${metric("Contado",c.counted)}${metric("Diferença",c.difference)}
        <details><summary>Reabrir caixa</summary><form data-fin="reopenRegister">${reason}${submit("Reabrir dia")}</form></details></div>` :
      `<details class="panel"><summary>Registrar movimentação</summary>
        <form data-fin="financeEntry">
        <label>Tipo<select name="type">${Object.entries(types).map(([id,v])=>`<option value="${id}">${v}</option>`).join("")}</select></label>
        <label>Descrição<input name="label" maxlength="100" required placeholder="Sem dados pessoais"></label>
        ${amount("amount","Valor (R$)")}
        <label>Origem<select name="cash"><option value="no">Fora do caixa físico</option><option value="yes">Dinheiro do caixa</option></select></label>
        <p>Suprimento e sangria só alteram o dinheiro físico. Para pagar em espécie uma corrida já descontada, use sangria.</p>
        ${submit("Registrar")}</form></details>
      <details class="panel"><summary>Fechar caixa</summary>
        <form data-fin="closeRegister">${metric("Movimento em dinheiro",data.daily.drawer)}
        ${amount("opening","Saldo inicial (R$)")}${amount("counted","Dinheiro contado (R$)")}
        <output></output>${submit("Confirmar fechamento")}</form></details>`}
      <div class="panel"><h3>Movimentações do dia</h3>
      ${data.entries.map(e=>`<article>${metric(esc(e.label),e.amount)}
        <small>${types[e.type]} · ${e.cash ? "Dinheiro" : "Fora do caixa"}</small>
        ${e.voidedAt ? `<p>Estornado · ${esc(e.reason)}</p>` : c ? "" :
          `<details><summary>Estornar</summary><form data-fin="voidFinanceEntry" data-id="${esc(e.id)}">${reason}${submit("Confirmar estorno")}</form></details>`}</article>`).join("") || "<p>Sem lançamentos manuais.</p>"}</div>`;
    report();
    root.querySelector("#fin-reload").onclick = () => load(data.date);
    root.querySelector("#fin-date").onchange = e => { if (e.target.value) load(e.target.value); };
    const entry = root.querySelector("[data-fin=financeEntry]");
    if (entry) entry.elements.type.onchange = () => {
      const fixed = ["deposit","withdrawal"].includes(entry.elements.type.value);
      entry.elements.cash.disabled = fixed;
      if (fixed) entry.elements.cash.value = "yes";
    };
    const close = root.querySelector("[data-fin=closeRegister]");
    if (close) close.oninput = () => {
      const start = parse(close.elements.opening.value), count = parse(close.elements.counted.value);
      const expected = start + data.daily.drawer;
      close.querySelector("output").innerHTML = start == null ? "" : metric("Esperado",expected) +
        (count == null ? "" : metric("Diferença",count-expected));
    };
  }
  async function load(date) {
    root.innerHTML = '<p role="status">Consultando o financeiro…</p>';
    try {
      data = await call("financeReport",date ? {date} : {});
      if (alive()) render();
    } catch {
      if (!alive()) return;
      root.innerHTML = '<p role="alert">Não foi possível consultar os valores.</p><button class="btn-ghost" type="button">Voltar a hoje</button>';
      root.querySelector("button").onclick = () => load();
    }
  }
  root.onsubmit = async e => {
    e.preventDefault();
    if (busy || !alive()) return;
    const f = e.target, action = f.dataset.fin;
    const v = Object.fromEntries(new FormData(f));
    const input = {date:data.date,revision:data.revision,stamp:data.stamp};
    if (v.reason) input.reason = v.reason;
    if (f.dataset.id) input.id = f.dataset.id;
    if (action === "financeEntry") Object.assign(input,{label:v.label,type:v.type,cash:f.elements.cash.value==="yes"});
    for (const k of ["amount","opening","counted"]) if (k in v) {
      input[k] = /^\d+([.,]\d{1,2})?$/.test(v[k].trim()) ? parse(v[k]) : null;
      if (input[k] == null) { f.querySelector("[role=alert]").textContent = "Informe valores como 25,90."; return; }
    }
    busy = root.inert = true;
    try {
      await call(action,input);
      if (alive()) { toast("Registro salvo."); await load(data.date); }
    } catch (error) {
      f.querySelector("[role=alert]").textContent = error.message || "Atualize e confira antes de tentar novamente.";
    } finally { busy = root.inert = false; }
  };
  load();
};
