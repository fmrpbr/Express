"use strict";
(function(root) {
  const time = ms => new Date(ms).toLocaleString("pt-BR", {
    timeZone:"America/Sao_Paulo",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"
  });
  const ended = o => root.LojaModo.isTerminal(o) ||
    ["cancelled","route_cancelled"].includes(o.delivery?.status);
  function link(o, now = Date.now()) {
    const d = o.delivery;
    return !d || ended(o) || o.fulfillment === "pickup" ||
      (d.trackingExpiresAt && d.trackingExpiresAt <= now) ? "" : root.LojaModo.trackingUrlOf(o);
  }
  function arrival(route, now = Date.now()) {
    if (route?.phase !== "to-delivery" || !Number.isFinite(route.seconds) || route.seconds < 0) return "";
    for (const [at, limit] of [[route.calculatedAt,100000],[route.locationAt,120000]]) {
      if (!Number.isFinite(at) || now-at > limit || at-now > 60000) return "";
    }
    return "Chegada em cerca de " + Math.max(1,Math.ceil(route.seconds/60)) + " min";
  }
  function summary(o,now = Date.now()) {
    const pickup = o.fulfillment === "pickup";
    const d = o.delivery;
    if (root.LojaModo.isTerminal(o)) {
      if (d?.done || ["completed","delivered"].includes(o.status))
        return pickup ? "Pedido retirado" : "Pedido entregue";
      return o.message || "Pedido encerrado";
    }
    if (d && !pickup) {
      if (ended(o)) return "Corrida cancelada · consulte a loja";
      if (d.arrivedAt && d.arrivalPhase === "to-delivery") return "O motoboy chegou";
      if (d.picked) return "A caminho do seu endereço";
      if (d.status === "run") return "Motoboy a caminho da loja";
      return "Aguardando motoboy";
    }
    if (o.status === "ready") return pickup ? "Pronto para retirar" : "Pedido pronto";
    if (o.status === "preparing" && o.preparingAt > 0 && o.prepMinutes > 0) {
      const until = o.preparingAt + o.prepMinutes * 60000;
      return until > now ? "Preparo previsto até " + time(until) : "Preparo além do previsto";
    }
    if (o.scheduledFor && o.status === "confirmed")
      return (pickup ? "Retirada agendada · " : "Entrega agendada · ") + time(o.scheduledFor);
    return o.message || o.updates?.latest?.label || "Pedido recebido";
  }

  // Uma consulta de rota por minuto no acompanhamento aberto. Sem persistir token ou coordenadas.
  const routes = new WeakMap();
  const expiryTimers = new WeakMap();
  async function estimate(o, node, box) {
    const url = link(o);
    const d = o.delivery;
    if (!url || !d.picked || d.arrivalPhase === "to-delivery" && d.arrivedAt ||
        location.origin !== "https://www.expressentregas.com.br") return;
    const now = Date.now();
    const trip = d.orderId || d.orderCode;
    let lastRoute = routes.get(box);
    if (!lastRoute || lastRoute.code !== o.code || lastRoute.trip !== trip || now-lastRoute.at >= 60000) {
      lastRoute = {code:o.code,trip,at:now,request:fetch("/rastreio/rota", {
        method:"POST", redirect:"error", referrerPolicy:"no-referrer", credentials:"omit", headers:{"Content-Type":"application/json"}, cache:"no-store",
        body:JSON.stringify({token:url.split("#track=")[1]}), signal:AbortSignal.timeout(12000)
      }).then(r=>r.ok ? r.json() : null).then(data=>{
        const {phase,seconds,locationAt,calculatedAt} = data?.estimate || {};
        return {phase,seconds,locationAt,calculatedAt};
      }).catch(()=>null)};
      routes.set(box,lastRoute);
    }
    const route = await lastRoute.request;
    const text = arrival(route);
    if (!text || !node.isConnected || !link(o)) return;
    node.textContent = text;
    setTimeout(()=>{ if(node.isConnected) node.textContent=""; },
      Math.max(0, Math.min(route.calculatedAt+100000, route.locationAt+120000)-Date.now()));
  }

  function render(box,o) {
    const d = o.delivery;
    clearTimeout(expiryTimers.get(box));
    const title = summary(o);
    const events = o.updates?.events || [];
    const url = link(o);
    const old = box.dataset.event;
    const latest = o.updates?.latest;
    const key = [o.code, latest?.id, o.status, d?.status, d?.picked, d?.arrivalPhase].join("/");
    const changed = old && old !== key && box.dataset.code === o.code;
    if (!url || box.dataset.code !== o.code) routes.delete(box);
    box.dataset.code = o.code;
    box.dataset.event = key;
    box.hidden = false;
    box.innerHTML = '<div class="journey-head"><small></small><strong></strong><span></span><b></b></div>' +
      '<p class="journey-change" role="status"></p><ol class="journey-list"></ol><div class="journey-map"></div>';
    const header = box.firstElementChild;
    header.querySelector("small").textContent = o.fulfillment === "pickup" ? "Retirada na loja" : "Entrega";
    header.querySelector("strong").textContent = title;
    header.querySelector("span").textContent = !ended(o) && d?.courierFirstName && d.status === "run"
      ? "Motoboy · " + d.courierFirstName : o.storeName || "";
    if (d?.orderCode && o.fulfillment !== "pickup")
      header.querySelector("span").textContent += " · Corrida " + d.orderCode;
    estimate(o,header.querySelector("b"),box).catch(()=>{});
    const note = box.querySelector(".journey-change");
    if (changed) note.textContent = "Atualização · " + (latest?.type === "cancelled" ? title : latest?.label || title);
    const list = box.querySelector("ol");
    for (const event of events) {
      const li = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = event.type === "cancelled" && o.status !== "cancelled" ? "Corrida cancelada" : event.label;
      const stamp = document.createElement("time");
      stamp.textContent = time(event.at);
      li.append(label,stamp);
      list.append(li);
    }
    list.lastElementChild?.setAttribute("aria-current","step");
    if (url) {
      const a = document.createElement("a");
      a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
      a.textContent = "Acompanhar entrega no rastreio";
      box.querySelector(".journey-map").append(a);
      const expires = d.trackingExpiresAt;
      if (expires) {
        a.addEventListener("click",event=>{
          if (Date.now() >= expires) { event.preventDefault(); a.remove(); }
        });
        if (expires-Date.now() <= 60000)
          expiryTimers.set(box,setTimeout(()=>a.remove(),Math.max(0,expires-Date.now())));
      }
    }
    const footer = document.createElement("small");
    footer.textContent = (root.LojaModo.isTerminal(o) ? "Encerrado" : "Atualizado") + " · " + time(Date.now());
    box.append(footer);
    return changed;
  }
  const api = {arrival,link,summary,render};
  if (typeof module !== "undefined") module.exports = api;
  else root.DeliveryJourney = api;
})(typeof module !== "undefined" ? {LojaModo:require("./loja-modo")} : window);
