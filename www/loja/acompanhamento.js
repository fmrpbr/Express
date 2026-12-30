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
        const {phase,seconds,locationAt,calculatedAt,destination} = data?.estimate || {};
        return {phase,seconds,locationAt,calculatedAt,destination};
      }).catch(()=>null)};
      routes.set(box,lastRoute);
    }
    const route = await lastRoute.request;
    const state = sessions.get(box);
    const dest = route?.destination;
    if (state?.url === url && node.isConnected && route?.phase==="to-delivery" &&
        Number.isFinite(dest?.lat) && Math.abs(dest.lat)<=85 && Number.isFinite(dest.lng) && Math.abs(dest.lng)<=180) {
      state.destination = dest;
      if (state.last) draw(state,root.L,state.last);
    }
    const text = arrival(route);
    if (!text || !node.isConnected || !link(o)) return;
    node.textContent = text;
    setTimeout(()=>{ if(node.isConnected) node.textContent=""; },
      Math.max(0, Math.min(route.calculatedAt+100000, route.locationAt+120000)-Date.now()));
  }

  const sessions = new WeakMap();
  const base = typeof document !== "undefined" && document.currentScript?.src;
  let assets;
  function mapAssets() {
    if (!assets) {
      const add = file => new Promise((resolve,reject)=>{
        const css = file.endsWith(".css");
        const el = document.createElement(css ? "link" : "script");
        el.onload = resolve;
        el.onerror = reject;
        if (css) el.rel = "stylesheet";
        el[css ? "href" : "src"] = new URL(file,base).href;
        document.head.append(el);
      });
      assets = Promise.all([add("leaflet/leaflet.css"),add("leaflet/leaflet.js"),
        root.ExpressFirebase || add("../vendor/firebase.bundle.js")]).then(()=>{
        const fb = root.ExpressFirebase;
        const config = root.EXPRESS_FIREBASE_CONFIG;
        const local = location.hostname==="127.0.0.1" && config?.useEmulators === true &&
          config.projectId==="demo-express-entregas-browser";
        if (!local && (config?.projectId !== "express-entregas-2-testes" ||
            config.databaseURL !== "https://express-entregas-2-testes-default-rtdb.firebaseio.com"))
          throw Error("Rastreio indisponível");
        // Conexão pública independente da sessão do lojista.
        const db = fb.getDatabase(fb.initializeApp(config,"delivery-tracking"));
        if (local) fb.connectDatabaseEmulator(db,"127.0.0.1",9000);
        return {fb,db,L:root.L};
      });
    }
    return assets;
  }
  function activeTrip(o,now=Date.now()) {
    const d = o.delivery;
    return d?.status === "run" && d.picked === true && !d.done &&
      d.trackingExpiresAt > now && link(o,now) || "";
  }
  function freshPoint(data,now=Date.now()) {
    const p = data?.location;
    return data?.status === "run" && data.phase === "to-delivery" && data.revoked === false &&
      Number.isFinite(data.expiresAt) && data.expiresAt > now &&
      Number.isFinite(p?.lat) && Math.abs(p.lat)<=85 && Number.isFinite(p.lng) && Math.abs(p.lng)<=180 &&
      Number.isFinite(p.updatedAt) && p.updatedAt <= now+60000 && p.updatedAt >= now-120000 ? p : null;
  }
  function clearMap(state) {
    state.map?.remove();
    state.map = state.marker = state.line = state.target = null;
    state.last = null;
    state.canvas.hidden = true;
  }
  function draw(state,L,p) {
    const point = L.latLng(p.lat,p.lng);
    if (!state.map) {
      state.canvas.hidden = false;
      state.map = L.map(state.canvas,{scrollWheelZoom:false,attributionControl:false}).setView(point,16);
      L.control.attribution({prefix:false}).addTo(state.map);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
        maxZoom:19,referrerPolicy:"strict-origin-when-cross-origin",
        attribution:'© <a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(state.map);
      state.line = L.polyline([],{weight:5,color:"#d94600"}).addTo(state.map);
      state.marker = L.circleMarker(point,{radius:9,color:"#fff",weight:3,fillColor:"#c23d00",fillOpacity:1})
        .bindTooltip("Motoboy",{permanent:true,direction:"top",offset:[0,-10]}).addTo(state.map);
      state.map.on("dragstart zoomstart",()=>{state.follow=false;});
      state.follow = true;
    }
    const dest = state.destination;
    if (dest && !state.target) {
      state.target = L.circleMarker([dest.lat,dest.lng],{radius:8,color:"#fff",fillColor:"#087653",fillOpacity:1})
        .bindTooltip("Destino",{permanent:true,direction:"bottom",offset:[0,8]}).addTo(state.map);
      state.map.fitBounds([point,state.target.getLatLng()],{padding:[40,48],maxZoom:16,animate:false});
      state.follow = true;
    }
    if (!state.last || p.updatedAt > state.last.updatedAt) {
      if (state.last && p.updatedAt-state.last.updatedAt>120000) state.line.setLatLngs([]);
      state.line.setLatLngs([...state.line.getLatLngs().slice(-299),point]);
      state.marker.setLatLng(point);
      if (state.follow) state.map.panInside(point,{padding:[50,55],animate:false});
      state.last = p;
    }
    state.note.textContent = "GPS · "+time(state.last.updatedAt)+" · Trajeto observado nesta tela";
  }
  function liveMap(box,o) {
    const url = activeTrip(o);
    let state = sessions.get(box);
    if (state && (state.url !== url || state.code !== o.code)) { state.stop(); state = null; }
    if (!url) return;
    if (state) {
      box.firstElementChild.after(state.panel);
      state.map?.invalidateSize({pan:false});
      return;
    }
    const panel = document.createElement("section");
    panel.className = "trip-live";
    panel.innerHTML = '<div><strong>Entrega em tempo real</strong><button type="button">Centralizar</button></div>'+
      '<div class="trip-canvas" aria-label="Mapa do trajeto do motoboy" hidden></div><small>Buscando posição…</small>';
    box.firstElementChild.after(panel);
    state = {panel,url,code:o.code,canvas:panel.querySelector(".trip-canvas"),note:panel.querySelector("small")};
    sessions.set(box,state);
    panel.querySelector("button").onclick = ()=>{
      if (state.map) { state.map.panTo(state.marker.getLatLng()); state.follow=true; }
    };
    let unsubscribe,timer,expiry;
    state.stop = ()=>{
      clearInterval(timer); clearTimeout(expiry);
      unsubscribe?.();
      clearMap(state);
      panel.remove();
      sessions.delete(box);
      document.removeEventListener("visibilitychange",check);
      root.removeEventListener("pagehide",state.stop);
    };
    function check() {
      if (!panel.isConnected || box.closest("[hidden]") || !activeTrip(o)) return state.stop();
      if (document.hidden || (state.last && Date.now()-state.last.updatedAt>120000)) {
        clearMap(state);
        state.note.textContent = "Aguardando nova posição do motoboy.";
      }
    }
    document.addEventListener("visibilitychange",check);
    root.addEventListener("pagehide",state.stop);
    timer = setInterval(check,2000);
    expiry = setTimeout(state.stop,Math.min(2147483647,o.delivery.trackingExpiresAt-Date.now()));
    mapAssets().then(({fb,db,L})=>{
      if (sessions.get(box)!==state) return;
      unsubscribe = fb.onValue(fb.ref(db,"publicTracking/"+url.split("#track=")[1]),snap=>{
        if (sessions.get(box)!==state) return;
        const data = snap.val();
        if (data?.status !== "run" || data.revoked !== false || !(data.expiresAt>Date.now()) ||
            (data.orderCode && o.delivery.orderCode && data.orderCode!==o.delivery.orderCode)) return state.stop();
        const p = freshPoint(data);
        if (data.phase!=="to-delivery") {
          clearMap(state);
          panel.hidden = true;
          return;
        }
        panel.hidden = false;
        if (!p || p.updatedAt < (data.pickedAt || 0) || document.hidden) {
          clearMap(state);
          state.note.textContent="Aguardando posição atualizada do motoboy.";
          return;
        }
        draw(state,L,p);
      },state.stop);
    }).catch(()=>{state.note.textContent="Mapa indisponível. Use o link de rastreio abaixo.";});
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
    if (!url || box.dataset.code !== o.code || sessions.get(box)?.url !== url) routes.delete(box);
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
    liveMap(box,o);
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
  const api = {arrival,link,summary,render,activeTrip,freshPoint};
  if (typeof module !== "undefined") module.exports = api;
  else root.DeliveryJourney = api;
})(typeof module !== "undefined" ? {LojaModo:require("./loja-modo")} : window);
