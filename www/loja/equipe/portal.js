"use strict";
(() => {
  const $ = selector => document.querySelector(selector);
  const desk = $("#workspace"), access = $("#access"), login = $("#login"), exit = $("#exit");
  const notice = message => { $("#notice").textContent = message; };
  const esc = value => String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const slug = new URLSearchParams(location.search).get("loja");
  let token = new URLSearchParams(location.hash.slice(1)).get("convite");
  if (token) history.replaceState(null,"",location.pathname+location.search);
  if (!slug) return notice("Abra o link do portal enviado pela loja.");
  const fb = window.ExpressFirebase, config = window.EXPRESS_FIREBASE_CONFIG;
  if (!fb || !config?.apiKey || config.projectId !== "express-entregas-2-testes")
    return notice("Serviço indisponível. Confira a conexão e recarregue.");
  const app = fb.initializeApp(config,"delivery-equipe");
  const auth = fb.getAuth(app);
  const callable = fb.httpsCallable(fb.getFunctions(app,"southamerica-east1"),"shop",{timeout:20000});
  const call = async (action,input={}) => (await callable({action,input:{slug,...input}})).data;
  const statuses = {confirmed:"Confirmado",preparing:"Em preparo",ready:"Pronto",dispatched:"Em entrega",
    awaiting_payment:"Aguardando Pix",awaiting_confirmation:"Conferir Pix"};
  const commands = {markPreparing:"Iniciar preparo",markReady:"Marcar pronto",markPickedUp:"Confirmar retirada",
    confirmPix:"Confirmar recebimento Pix",confirmOnDeliveryPayment:"Confirmar recebimento"};
  const format = value => new Date(value).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"});
  const money = cents => (cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
  let generation = 0, busy = false, granted = false, previous = "", dirty = false;
  function ticket(o) {
    return `<article><h2>#${esc(o.code)} · ${o.pickup ? "Retirada" : "Entrega"}</h2>
      <small>${format(o.createdAt)}</small>
      ${o.scheduledFor ? "<b>Agendado para " + format(o.scheduledFor) + "</b>" : ""}
      <div><span class="badge ${o.status==="ready"?"ready":""}">${esc(statuses[o.status])}</span></div>
      <ul>${o.items.map(i=>`<li><b>${i.qty} × ${esc(i.name)}</b>
        <small>${[...i.options,...i.components].map(esc).join(" · ")}</small>
        ${i.note ? "<small>Obs. "+esc(i.note)+"</small>" : ""}</li>`).join("")}</ul>
      ${o.total != null ? "<b>"+esc(o.method)+" · "+money(o.total)+"</b>" : ""}
      ${o.steps.map(step=>`<button data-order="${esc(o.id)}" data-step="${esc(step)}">${commands[step]}</button>`).join("")}
    </article>`;
  }
  function render(d) {
    desk.innerHTML = `<div class="row"><div><h1>${esc(d.store)}</h1><p>${esc(d.name)} · ${esc(d.role)}</p></div>
      <button class="secondary" data-refresh>Atualizar</button></div>
      ${d.orders ? `<h2>Pedidos · ${d.orders.length}</h2><small>Atualização a cada 15 segundos. A loja chama o motoboy pelo painel do titular.</small>
        <div class="grid">${d.orders.map(ticket).join("") || "<p>Nenhum pedido para sua função.</p>"}</div>` : ""}
      ${d.stock ? `<h2>Estoque</h2><div class="grid">${d.stock.map(s=>`<article>
        <h2>${esc(s.name)}</h2><p>Mínimo · ${s.minimum} un.</p>
        <form data-id="${esc(s.id)}" data-revision="${s.revision}">
        <label>Saldo livre<input type="number" required min="0" max="100000000" inputmode="numeric" value="${s.quantity}" name="quantity"></label>
        <button>Salvar saldo</button></form></article>`).join("") || "<p>Nenhum produto com controle ativo.</p>"}</div>` : ""}`;
  }
  async function refresh(automatic=false) {
    if (busy || !auth.currentUser) return;
    const request = generation;
    busy = true;
    try {
      const d = await call("teamDesk");
      if (request !== generation) return;
      const current = JSON.stringify(d);
      if (automatic && dirty && d.role === desk.dataset.role) {
        if (previous !== current) notice("Há alterações na loja. Salve o saldo ou atualize a tela.");
        return;
      }
      if (!automatic || current !== previous) render(d);
      desk.dataset.role = d.role;
      granted = true;
      previous = current;
      dirty = false;
      notice("");
    } catch (err) {
      if (request !== generation) return;
      granted = false;
      previous = "";
      desk.innerHTML = '<button data-refresh>Consultar novamente</button>';
      notice(err.message || "Acesso indisponível.");
    } finally { if (request === generation) busy = false; }
  }
  async function change(action,input) {
    if (busy || !auth.currentUser) return;
    const request = generation;
    desk.inert = busy = true;
    try {
      await call(action,input);
      if (request !== generation) return;
      if (action === "teamAccept") token = null;
      busy = false;
      await refresh();
    } catch (err) {
      if (request === generation) notice(err.message || "Atualize a tela e confira.");
    } finally { if (request === generation) desk.inert = busy = false; }
  }
  login.onsubmit = async e => {
    e.preventDefault();
    const create = e.submitter === $("#register");
    login.inert = true;
    try {
      await (create ? fb.createUserWithEmailAndPassword : fb.signInWithEmailAndPassword)(
        auth,login.elements.email.value.trim(),login.elements.password.value);
    } catch { notice(create ? "Confira o e-mail e a senha. Se já possui conta, use Entrar." : "Não foi possível entrar. Confira o e-mail e a senha."); }
    finally { login.elements.password.value = ""; login.inert = false; }
  };
  $("#recover").onclick = async () => {
    if (!login.elements.email.reportValidity()) return;
    try { await fb.sendPasswordResetEmail(auth,login.elements.email.value.trim()); }
    catch { /* Mesma orientação para contas não cadastradas. */ }
    notice("Se houver conta para esse e-mail, confira a caixa de entrada e o spam.");
  };
  exit.onclick = () => fb.signOut(auth);
  desk.oninput = () => { dirty = true; };
  desk.onsubmit = e => {
    e.preventDefault();
    const f = e.target;
    change("teamStock",{id:f.dataset.id,revision:Number(f.dataset.revision),quantity:Number(f.elements.quantity.value)});
  };
  desk.onclick = e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-refresh")) return refresh();
    if (b.hasAttribute("data-accept")) return change("teamAccept",{token});
    if (!b.dataset.step) return;
    if (!["markPreparing","markReady"].includes(b.dataset.step) &&
      !confirm(b.textContent+"? Confira o pagamento e o número do pedido.")) return;
    change("teamOrder",{orderId:b.dataset.order,step:b.dataset.step});
  };
  fb.onAuthStateChanged(auth,user=>{
    generation++;
    busy = granted = dirty = desk.inert = false;
    previous = "";
    desk.replaceChildren();
    access.hidden = !!user;
    exit.hidden = desk.hidden = !user;
    $("#register").hidden = !token;
    notice("");
    if (!user) return;
    if (token) {
      desk.innerHTML = `<article><h2>Convite · ${esc(slug)}</h2><p>Conta · ${esc(user.email)}</p><button data-accept>Aceitar convite</button></article>`;
    } else refresh();
  });
  setInterval(()=>{ if (granted && !document.hidden) refresh(true); },15000);
  document.addEventListener("visibilitychange",()=>{ if (granted && !document.hidden) refresh(true); });
})();
