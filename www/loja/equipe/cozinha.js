"use strict";
(function(root) {
  const central = typeof module === "object" ? require("../central.js") : root.OrderDesk;
  const minute = 60000;
  function duration(ms) {
    const total = Math.max(0,Math.floor(ms/1000));
    return [Math.floor(total/3600),Math.floor(total/60)%60,total%60]
      .slice(total < 3600 ? 1 : 0).map(v=>String(v).padStart(2,"0")).join(":");
  }
  function inspect(order,now) {
    const prep = (order.prepMinutes ?? 30)*minute;
    const start = order.confirmedAt || order.createdAt;
    const lead = order.scheduledFor ? order.scheduledFor-prep : start;
    const state = central.inspect({...order,fulfillment:order.pickup?"pickup":"delivery"},{},now);
    if (state.group === "scheduled") {
      return {order,lane:"later",rank:0,deadline:lead,label:"Iniciar em",time:duration(lead-now)};
    }
    if (order.status === "ready") {
      const at = order.readyAt || start;
      return {order,lane:"ready",rank:state.priority,deadline:at,
        label:order.pickup ? "Aguarda retirada" : "Aguarda motoboy",time:duration(now-at)};
    }
    if (order.status === "confirmed") {
      return {order,lane:"queue",rank:state.priority,deadline:lead+prep,
        label:state.priority === 3 ? "Início atrasado" : "Na fila",time:duration(now-Math.max(start,lead))};
    }
    const deadline = order.scheduledFor || (order.preparingAt || start)+prep;
    const remaining = deadline-now;
    const rank = remaining <= 0 ? 3 : remaining <= central.defaults.prepWarning*minute ? 2 : 0;
    return {order,lane:"prep",rank,deadline,label:remaining <= 0 ? "Atraso" : "Restam",time:duration(Math.abs(remaining))};
  }
  function plan(orders,now) {
    const lanes = {queue:[],prep:[],ready:[],later:[]};
    for (const o of orders) {
      if (!["confirmed","preparing","ready"].includes(o.status)) continue;
      const item = inspect(o,now);
      lanes[item.lane].push(item);
    }
    for (const list of Object.values(lanes)) list.sort((a,b)=>b.rank-a.rank ||
      a.deadline-b.deadline || a.order.createdAt-b.order.createdAt || a.order.id.localeCompare(b.order.id));
    return lanes;
  }
  function alerts(lanes) {
    const keys = new Set();
    for (const {order,lane,rank} of [...lanes.queue,...lanes.prep,...lanes.ready]) {
      if (lane === "queue") keys.add(order.id+":new");
      if (rank === 3 || (lane === "prep" && rank === 2)) keys.add(order.id+":"+lane+":"+rank);
    }
    return keys;
  }
  const api = {plan,alerts,duration};
  if (typeof module === "object") module.exports = api;
  else root.Kitchen = api;
})(globalThis);
