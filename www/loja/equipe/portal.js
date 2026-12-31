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
  let boardOrders = [], lastLayout = "", lastAlerts = null, syncTime = 0, syncTick = 0;
  let audio, sound = false, focused = false, offline = false;
  const serverNow = () => syncTime + (performance.now()-syncTick);
  function beep() {
    if (!sound || document.hidden || audio?.state !== "running") return;
    const osc = audio.createOscillator(), gain = audio.createGain(), at = audio.currentTime;
    osc.frequency.value = 820;
    gain.gain.setValueAtTime(0,at);
    gain.gain.linearRampToValueAtTime(.13,at+.01);
    gain.gain.exponentialRampToValueAtTime(.001,at+.28);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at+.3);
  }
  function controls() {
    const toggle = $("#kds-audio"), full = $("#kds-full");
    if (!toggle || !full) return;
    toggle.textContent = sound ? "Silenciar" : "Ativar som";
    toggle.setAttribute("aria-pressed",String(sound));
    full.textContent = focused ? "Sair da tela cheia" : "Tela cheia";
    full.setAttribute("aria-pressed",String(focused));
  }
  async function toggleAudio() {
    try {
      if (!sound) {
        audio ||= new (window.AudioContext || window.webkitAudioContext)();
        await audio.resume();
      }
      sound = !sound;
      controls();
      beep();
    } catch { notice("O navegador não liberou o som. Os avisos visuais continuam ativos."); }
  }
  function focusMode(on) {
    focused = on;
    document.body.classList.toggle("kds-focus",on);
    controls();
    if (!on && document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  }
  function resetBoard() {
    focusMode(false);
    sound = false;
    lastAlerts = null;
    lastLayout = "";
    boardOrders = [];
  }
  document.addEventListener("fullscreenchange",()=>focusMode(!!document.fullscreenElement));
  document.addEventListener("keydown",e=>{if (e.key === "Escape" && focused) focusMode(false);});
  function positions() {
    return Array.from(desk.querySelectorAll(".lane"),lane=>lane.scrollTop);
  }
  function tick(force=false, saved=positions()) {
    const area = $("#kds-columns");
    if (!area || document.hidden || offline) return;
    const lanes = Kitchen.plan(boardOrders,serverNow());
    const keys = Kitchen.alerts(lanes);
    if (lastAlerts && [...keys].some(key=>!lastAlerts.has(key))) beep();
    lastAlerts = keys;
    const items = Object.values(lanes).flat();
    const layout = JSON.stringify(items.map(i=>[i.order.id,i.lane,i.rank]));
    if (force || layout !== lastLayout) {
      lastLayout = layout;
      const names = {queue:"A iniciar",prep:"Em preparo",ready:"Prontos"};
      const late = items.filter(i=>i.rank===3).length;
      $("#kds-alert").textContent = late ? "Atenção · "+late+" em atraso" : "Sem atrasos";
      $("#kds-alert").classList.toggle("late",!!late);
      const open = area.querySelector("details")?.open;
      $("#kds-jump").innerHTML = Object.entries(names).map(([lane,label])=>
        `<button type="button" data-jump="${lane}">${label} · ${lanes[lane].length}</button>`).join("");
      area.innerHTML = Object.entries(names).map(([lane,name])=>
        `<section class="lane ${lane}"><h2>${name} <span>${lanes[lane].length}</span></h2>
        ${lanes[lane].map(i=>ticket(i.order,i)).join("") || "<p>Nenhum pedido</p>"}</section>`).join("") +
        (lanes.later.length ? `<details ${open?"open":""}><summary>Agendados · ${lanes.later.length}</summary>
          <div class="grid">${lanes.later.map(i=>ticket(i.order,i)).join("")}</div></details>` : "");
      area.querySelectorAll(".lane").forEach((lane,i)=>{lane.scrollTop = saved[i] || 0;});
    }
    area.querySelectorAll("[data-clock]").forEach((el,index)=>{
      const i = items[index];
      el.textContent = i.label+" · "+i.time;
    });
    $("#kds-sync").textContent = performance.now()-syncTick > 30000 ? "Aguardando atualização" :
      "Atualizado às "+new Date(syncTime).toLocaleTimeString("pt-BR",{timeZone:"America/Sao_Paulo"});
  }
  setInterval(()=>tick(),1000);
  function board(d) {
    const other = d.orders.filter(o=>!["confirmed","preparing","ready"].includes(o.status));
    return `<div class="kds-controls"><b>Cozinha</b><span id="kds-alert" role="status"></span>
      <button type="button" class="secondary" id="kds-audio"></button>
      <button type="button" id="kds-full"></button>
      <nav id="kds-jump" aria-label="Ir para a etapa"></nav></div>
      <small id="kds-sync"></small>
      <div id="kds-columns"></div>
      <small>O titular chama o motoboy. Atualização a cada 15 segundos.</small>
      ${other.length ? `<h2>Pagamentos · ${other.length}</h2><div class="grid">${other.map(o=>ticket(o)).join("")}</div>` : ""}`;
  }
  function ticket(o,item) {
    return `<article class="${item ? "kds-ticket rank-"+item.rank : ""}"><h2>#${esc(o.code)} · ${o.pickup ? "Retirada" : "Entrega"}</h2>
      <small>${format(o.createdAt)}</small>
      ${o.scheduledFor ? "<b>Agendado para " + format(o.scheduledFor) + "</b>" : ""}
      ${item ? '<strong data-clock></strong>' : `<div><span class="badge ${o.status==="ready"?"ready":""}">${esc(statuses[o.status])}</span></div>`}
      <ul>${o.items.map(i=>`<li><b>${i.qty} × ${esc(i.name)}</b>
        <small>${[...i.options,...i.components].map(esc).join(" · ")}</small>
        ${i.note ? "<small>Obs. "+esc(i.note)+"</small>" : ""}</li>`).join("")}</ul>
      ${o.total != null ? "<b>"+esc(o.method)+" · "+money(o.total)+"</b>" : ""}
      ${item?.lane === "later" ? "" : o.steps.map(step=>`<button data-order="${esc(o.id)}" data-step="${esc(step)}">${commands[step]}</button>`).join("")}
    </article>`;
  }
  function render(d) {
    const saved = positions();
    const expanded = $("#kds-columns details")?.open;
    lastLayout = "";
    desk.innerHTML = `<div class="row"><div><h1>${esc(d.store)}</h1><p>${esc(d.name)} · ${esc(d.role)}</p></div>
      <button class="secondary" data-refresh>Atualizar</button></div>
      ${window.ShopTables.board(d.tables || [])}
      ${d.canPrepare ? board(d) : d.orders ? `<h2>Pedidos · ${d.orders.length}</h2><small>Atualização a cada 15 segundos. A loja chama o motoboy pelo painel do titular.</small>
        <div class="grid">${d.orders.map(o=>ticket(o)).join("") || "<p>Nenhum pedido para sua função.</p>"}</div>` : ""}
      ${d.stock ? `<h2>Estoque</h2><div class="grid">${d.stock.map(s=>`<article>
        <h2>${esc(s.name)}</h2><p>Mínimo · ${s.minimum} un.</p>
        <form data-id="${esc(s.id)}" data-revision="${s.revision}">
        <label>Saldo livre<input type="number" required min="0" max="100000000" inputmode="numeric" value="${s.quantity}" name="quantity"></label>
        <button>Salvar saldo</button></form></article>`).join("") || "<p>Nenhum produto com controle ativo.</p>"}</div>` : ""}`;
    if (d.canPrepare) {
      boardOrders = d.orders;
      controls();
      tick(true,saved);
      if (expanded && $("#kds-columns details")) $("#kds-columns details").open = true;
    } else resetBoard();
  }
  async function refresh(automatic=false) {
    if (busy || !auth.currentUser) return;
    const request = generation;
    busy = true;
    try {
      const d = await call("teamDesk");
      if (request !== generation) return;
      offline = false;
      syncTime = d.serverAt || Date.now();
      syncTick = performance.now();
      const current = JSON.stringify({...d,serverAt:undefined});
      if (automatic && previous && dirty && d.role === desk.dataset.role) {
        if (d.canPrepare && JSON.stringify(boardOrders) !== JSON.stringify(d.orders)) {
          boardOrders = d.orders;
          tick(true);
        }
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
      if (granted && ["functions/unavailable","functions/deadline-exceeded"].includes(err.code)) {
        offline = true;
        notice("Sem atualização. Tentando reconectar…");
        if ($("#kds-sync")) $("#kds-sync").textContent = "Fila desatualizada · reconectando";
        desk.querySelectorAll("[data-order], form button").forEach(b=>{b.disabled=true;});
        previous = "";
        return;
      }
      resetBoard();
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
    if (b.dataset.tableStep) return window.ShopTables.act(b,input=>change("teamTable",input));
    if (b.dataset.jump) {
      const lane = desk.querySelector(".lane."+b.dataset.jump);
      lane.scrollTop = 0;
      lane.scrollIntoView({block:"start"});
      return;
    }
    if (b.id === "kds-audio") return toggleAudio();
    if (b.id === "kds-full") {
      if (focused) return focusMode(false);
      focusMode(true);
      document.documentElement.requestFullscreen?.().catch(()=>{});
      return;
    }
    if (b.hasAttribute("data-refresh")) return refresh();
    if (b.hasAttribute("data-accept")) return change("teamAccept",{token});
    if (!b.dataset.step) return;
    if (!["markPreparing","markReady"].includes(b.dataset.step) &&
      !confirm(b.textContent+"? Confira o pagamento e o número do pedido.")) return;
    change("teamOrder",{orderId:b.dataset.order,step:b.dataset.step});
  };
  fb.onAuthStateChanged(auth,user=>{
    resetBoard();
    offline = false;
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
