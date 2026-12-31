"use strict";
window.DeliverySupport = (() => {
  const reasons = {delay:"Atraso",wrong:"Pedido incorreto",missing:"Produto faltante",delivery:"Problema na entrega"};
  const names = {open:"Aberto",review:"Em análise",escalated:"Com a administração",resolved:"Resolvido"};
  const roles = {customer:"Cliente",store:"Loja",admin:"Administração"};
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const date = ms => new Date(ms).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"});
  const button = (action,label) => `<button type="button" class="btn-soft" data-help="${action}">${label}</button>`;
  const note = label => `<label>${label}<textarea maxlength="300" rows="3" placeholder="Até 300 caracteres"></textarea></label>
    <small>Não informe telefone, endereço, senhas ou dados bancários. O relato será visível no pedido, na loja e na administração.</small>`;
  function history(t,heading=true) {
    return `${heading ? `<strong>#${esc(t.code)} · ${reasons[t.reason]}</strong>` : ""}
      <ol>${t.history.map(e=>`<li><b>${names[e.status]}</b>
        <small>${roles[e.role]} · ${date(e.at)}</small>${e.message ? `<p>${esc(e.message)}</p>` : ""}</li>`).join("")}</ol>`;
  }

  function mount(box,call,context) {
    const {order,phone,storeUid} = context;
    const customer = !!order;
    const identity = customer ? {code:order.code,phone} : storeUid ? {storeUid} : {};
    const title = customer ? "Ajuda com este pedido" : "Atendimento ao cliente";
    box.innerHTML = `<details class="delivery-help"><summary>${title}</summary>
      <div class="help-body"></div><p role="status"></p></details>`;
    const details = box.firstElementChild;
    const body = details.querySelector(".help-body");
    const feedback = details.lastElementChild;
    const active = () => details.isConnected && (!context.active || context.active());
    let busy = false, loaded = false, ticket, rows=[], next;
    // Evitar descartar rascunhos de outra ocorrência ao trocar de página.
    const drafts = () => Array.from(body.querySelectorAll("textarea")).filter(el=>el.value.trim());
    function customerView(t) {
      ticket = t;
      if (!t) {
        body.innerHTML = `<label>O que aconteceu?<select>
          <option value="">Escolha o motivo</option>
          ${Object.entries(reasons).filter(([k])=>k!=="delivery" || order.fulfillment!=="pickup")
            .map(([key,label])=>`<option value="${key}">${label}</option>`).join("")}
          </select></label>${note("Descreva o problema (opcional)")}
          <p>Um chamado por pedido. Inclua todos os itens afetados.</p>${button("open","Abrir chamado")}`;
        return;
      }
      const escalate = !t.history.some(h=>h.status==="escalated");
      body.innerHTML = history(t) + button("refresh","Atualizar chamado") +
        (escalate ? button("escalated","Pedir ajuda à administração") : "");
    }
    function listView(data) {
      if (box.id === "store-help") details.classList.toggle("no-pending", data.pending === 0 && !data.escalated);
      rows = data.tickets;
      next = data.next;
      details.querySelector("summary").textContent = title + " · " + data.pending + " em aberto" +
        (data.escalated ? " · Administração (" + data.escalated + ")" : "");
      body.innerHTML = button("refresh","Atualizar fila") + (rows.length ? rows.map((t,i)=>{
        const editable = t.status!=="resolved" && (storeUid || t.status!=="escalated");
        return `<details data-row="${i}"><summary>#${esc(t.code)} · ${reasons[t.reason]} · ${names[t.status]}</summary>
          ${history(t,false)}
          ${editable ? note("Resposta ao cliente") +
            (t.status==="open" ? button("review","Iniciar análise") : "") +
            (t.status!=="escalated" && !storeUid ? button("escalated","Encaminhar à administração") : "") +
            button("resolved","Resolver com resposta") : ""}</details>`;
      }).join("") : "<p>Nenhum chamado registrado.</p>") + (next ? button("more","Próxima página") : "");
    }
    async function run(action,btn) {
      if (busy || !active()) return;
      const row = btn?.closest("[data-row]");
      const current = row ? rows[Number(row.dataset.row)] : ticket;
      const message = (row || body).querySelector("textarea")?.value.trim() || "";
      const reason = body.querySelector("select")?.value;
      if (action==="open" && !reason) { feedback.textContent="Selecione o motivo."; return; }
      if (action==="resolved" && !message) { feedback.textContent="Descreva a solução antes de resolver."; return; }
      const change = !["refresh","more"].includes(action);
      if (drafts().some(el=>!change || (row && !row.contains(el))) &&
          !confirm("Descartar as outras respostas ainda não enviadas?")) return;
      if (action==="escalated" && !confirm("Encaminhar o chamado? A administração assumirá a resolução.")) return;
      busy = true;
      feedback.textContent="Aguarde…";
      let saved = false;
      const buttons = details.querySelectorAll("button,textarea,select");
      buttons.forEach(b=>b.disabled=true);
      try {
        if (customer) {
          const result = await call("customerSupport",{...identity,...(change ? {
            status:action,message,...(reason ? {reason} : {}),...(current ? {revision:current.revision} : {})
          } : {})});
          if (!active()) return;
          customerView(result.ticket);
          feedback.textContent = result.existing ? "Já existe um chamado para este pedido." : change ? "Chamado atualizado." : "";
        } else {
          if (change) {
            await call("updateSupport",{...identity,orderId:current.orderId,revision:current.revision,status:action,message});
            saved = true;
            if (!active()) return;
          }
          const data = await call("listSupport",{...identity,...(action==="more" ? {after:next} : {})});
          if (!active()) return;
          listView(data);
          feedback.textContent = change ? "Atendimento atualizado." : "";
        }
        loaded = true;
      } catch(error) {
        if (!active()) return;
        if (saved) {
          // A escrita já terminou. Não oferecer o envio da mesma decisão pela segunda vez.
          body.innerHTML=button("refresh","Atualizar fila");
          feedback.textContent="Alteração salva. Atualize a fila para conferir.";
        } else {
          const code = String(error?.code || "").split("/").pop();
          const denied = ["permission-denied","unauthenticated","not-found"].includes(code);
          if (denied) {
            body.replaceChildren();
            details.querySelector("summary").textContent=title;
            rows=[]; ticket=null; loaded=false;
          }
          feedback.textContent = denied ? "Acesso indisponível. Confira sua sessão ou os dados do pedido." :
            code==="failed-precondition" ? "O chamado mudou. Atualize antes de continuar." :
            "Não foi possível confirmar a operação. Consulte o chamado antes de reenviar.";
          if (customer && change && !body.querySelector('[data-help="refresh"]'))
            body.insertAdjacentHTML("beforeend",button("refresh","Consultar chamado"));
        }
        if (!body.childElementCount) body.innerHTML=button("refresh","Tentar novamente");
      } finally {
        busy=false;
        buttons.forEach(b=>b.disabled=false);
      }
    }
    details.ontoggle = () => { if (details.open && !loaded) run("refresh"); };

    if (!customer && !storeUid) run("refresh");
    details.onclick = event => {
      const btn = event.target.closest("[data-help]");
      if (btn) run(btn.dataset.help,btn);
    };
  }
  return {mount};
})();
