"use strict";
window.ShopTeam = function(panel,{call,esc,toast,active}) {
  const root = document.createElement("div");
  panel.replaceChildren(root);
  const alive = () => active() && root.isConnected;
  const titles = {suspended:"Suspenso pelo plano",active:"Ativo",pending:"Convite pendente",expired:"Expirado",revoked:"Revogado"};
  const events = {teamPrioritize:"Vaga priorizada",teamInvite:"Convite criado",teamRole:"Função alterada",teamGrants:"Permissões alteradas",teamRevoke:"Acesso revogado",teamAccept:"Convite aceito"};
  const portal = slug => new URL("./equipe/?loja="+encodeURIComponent(slug),location.href).href;
  let data, busy = false, link = "";
  function roles(selected) {
    return Object.entries(data.roles).map(([id,r]) =>
      `<option value="${esc(id)}" ${selected === id ? "selected" : ""}>${esc(r.label)}</option>`).join("");
  }
  function card(m) {
    return `<article class="panel"><h3>${esc(m.name)}</h3><p>${esc(m.email)}</p>
      <b>${esc(data.roles[m.role].label)} · ${titles[m.status]}</b>
      ${m.status === "pending" ? "<p>Expira em "+new Date(m.expires).toLocaleString("pt-BR")+"</p>" : ""}
      ${m.status === "active" ? `<form data-team="teamRole" data-id="${esc(m.id)}">
        <label>Alterar função<select name="role">${roles(m.role)}</select></label>
        <button class="btn-soft">Salvar função</button></form>
      <form data-team="teamGrants" data-id="${esc(m.id)}">
        <fieldset><legend>Permissões deste funcionário${m.customGrants ? " (personalizadas)" : ""}</legend>
        ${Object.entries(data.grantLabels || {}).map(([id,label]) =>
          `<label><input type="checkbox" name="grants" value="${esc(id)}" ${(m.grants || []).includes(id) ? "checked" : ""}> ${esc(label)}</label>`).join("")}
        </fieldset>
        ${data.customRoles ? '<button class="btn-soft">Salvar permissões</button>'
          : "<p>Permissões personalizadas são do Premium; vale a função acima.</p>"}
      </form>` : ""}
      ${m.status === "suspended" && data.staffSeats > 0 ? `<button type="button" class="btn-soft" data-prioritize="${esc(m.id)}">Manter este acesso ativo</button>` : ""}
      <button type="button" data-revoke="${esc(m.id)}" class="btn-ghost">${["active","suspended"].includes(m.status)?"Revogar acesso":"Cancelar convite"}</button></article>`;
  }
  function render() {
    const members = data.members.filter(m=>m.status !== "revoked");
    root.innerHTML = `<div class="panel-head"><h2>Equipe</h2><button type="button" class="btn-ghost" data-refresh>Atualizar</button></div>
      <p>Convide cada pessoa com seu próprio e-mail. Nunca compartilhe a senha da loja.</p>
      ${data.staffSeats != null ? `<p>Vagas para funcionários: ${data.staffSeats}. O titular mantém acesso. Vínculos suspensos voltam a funcionar quando houver vaga.</p>` : ""}
      <div class="panel"><h3>Novo convite</h3>
      <form data-team="teamInvite"><label>Nome<input required name="name" maxlength="70" autocomplete="off"></label>
        <label>E-mail individual<input required name="email" type="email" maxlength="254" autocomplete="off"></label>
        <label>Função<select name="role">${roles("kitchen")}</select></label>
        <details><summary>Permissões de cada função</summary>
          <p>Cozinha · Ver itens e iniciar ou concluir o preparo.</p>
          <p>Atendente · Preparo e entrega de retiradas já pagas.</p>
          <p>Caixa · Confirmar recebimentos e finalizar retiradas.</p>
          <p>Estoquista · Conferir e ajustar saldos de produtos controlados.</p>
          <p>Gerente · Todas as operações acima. Gestão da equipe, financeiro e dados de clientes ficam com o titular.</p>
        </details>
        <button class="btn-primary">Gerar convite</button></form></div>
      <div data-link ${link?"":"hidden"}><b>Convite válido por 48 horas</b>
        <p>Envie o link diretamente à pessoa indicada. Ele só aparece nesta tela e funciona uma vez.</p>
        <input readonly aria-label="Convite individual" value="${esc(link)}"><button class="btn-soft" data-copy>Copiar convite</button></div>
      <p role="alert"></p>
      <h3>Acessos e convites · ${members.length}</h3>
      <div class="team-grid">${members.map(card).join("") || "<p>Nenhum vínculo aberto.</p>"}</div>
      <details class="panel"><summary>Últimas alterações</summary>${data.history.map(h=>
        `<p>${esc(h.name)} · ${events[h.action]} · ${esc(data.roles[h.role].label)}<br>${new Date(h.at).toLocaleString("pt-BR")}</p>`).join("")}</details>
      <label>Portal para quem já aceitou o convite<input readonly value="${esc(portal(data.slug))}"></label>`;
    root.querySelector("[data-refresh]").onclick = () => { link = ""; load(); };
    root.querySelector("[data-copy]").onclick = async () => {
      try { await navigator.clipboard.writeText(link); toast("Convite copiado."); }
      catch { root.querySelector("[data-link] input").select(); toast("Selecione Copiar no aparelho."); }
    };
    root.querySelectorAll("[data-revoke]").forEach(b=>b.onclick=()=>{
      if (confirm("Encerrar este vínculo com a loja?")) change("teamRevoke",{id:b.dataset.revoke});
    });
    root.querySelectorAll("[data-prioritize]").forEach(b=>b.onclick=()=>{
      if (confirm("Ativar este funcionário e suspender o acesso de menor prioridade?")) change("teamPrioritize",{id:b.dataset.prioritize});
    });
    if (link) root.querySelector("[data-link]").scrollIntoView({block:"center"});
  }
  async function change(action,input) {
    if (!alive() || busy) return;
    root.inert = busy = true;
    try {
      const result = await call(action,{...input,revision:data.revision});
      link = result.token ? portal(result.slug)+"#convite="+result.token : "";
      if (alive()) await load();
    } catch (err) {
      const msg = root.querySelector("[role=alert]");
      msg.textContent = err.message || "Atualize e tente novamente.";
      msg.scrollIntoView({block:"center"});
    } finally { root.inert = busy = false; }
  }
  root.onsubmit = e => {
    e.preventDefault();
    const form = e.target;
    const input = Object.fromEntries(new FormData(form));
    if (form.dataset.team === "teamGrants")
      input.grants = [...form.querySelectorAll('input[name="grants"]:checked')]
        .map(box => box.value);
    if (form.dataset.id) input.id = form.dataset.id;
    change(form.dataset.team,input);
  };
  async function load() {
    root.innerHTML = '<p role="status">Consultando equipe…</p>';
    try { data = await call("teamList",{}); if (alive()) render(); }
    catch {
      root.innerHTML = '<p>Confira o cadastro da loja e tente novamente.</p><button class="btn-ghost">Atualizar</button>';
      root.querySelector("button").onclick = load;
    }
  }
  load();
};
