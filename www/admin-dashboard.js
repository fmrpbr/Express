(function(root,factory){
  const payments=typeof module==='object'&&module.exports?require('../functions/payments'):root.ExpressPayments;
  const api=factory(payments);
  if(typeof module==='object'&&module.exports)module.exports=api;else root.ExpressAdmin=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(payments){
  'use strict';
  const defaults=()=>({store:'',courier:'',period:'all',from:'',to:'',status:'all',payment:'all',alert:'all',search:''});
  const cancelled=o=>['cancelled','cancelado_cotacao','route_cancelled'].includes(o.status);
  const waitingStatuses = ['open', 'route_open', 'return_priority'];
  const liveStatuses = [...waitingStatuses, 'run', 'cotacao', 'cotacao_aceita'];
  function operationOrders(orders, startedAt, scope = 'current') {
    if (!(startedAt > 0)) return scope === 'previous' ? [] : orders;
    return orders.filter(order => (Number(order.created || 0) >= startedAt) === (scope === 'current'));
  }
  function deliveryPeriod(orders, selection = {}, now = Date.now()) {
    const currentMonth = payments.dayKey(now).slice(0, 7);
    const dated = orders.filter(order => order.status === 'done')
      .map(order => ({ order, day: payments.completedDay(order) }));
    const months = [...new Set([currentMonth, ...dated.map(item => item.day.slice(0, 7)).filter(Boolean)])].sort().reverse();
    const month = selection.month === 'all' || /^\d{4}-(0[1-9]|1[0-2])$/.test(selection.month || '') ? selection.month : currentMonth;
    const inMonth = month === 'all' ? dated : dated.filter(item => item.day.startsWith(month));
    const days = [...new Set(inMonth.map(item => item.day).filter(Boolean))].sort().reverse();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(selection.day || '') && (month === 'all' || selection.day.startsWith(month+'-')) ? selection.day : '';
    return {
      currentMonth, month, months, day, days,
      current: dated.filter(item => item.day.startsWith(currentMonth)).map(item => item.order),
      selected: inMonth.filter(item => !day || item.day === day).map(item => item.order)
    };
  }
  const cents=o=>Math.round(Number(o.fee||0)*100);
  const validLocation=(loc,now)=>!!loc&&Number.isFinite(loc.lat)&&Number.isFinite(loc.lng)&&Math.abs(loc.lat)<=90&&Math.abs(loc.lng)<=180&&Number(loc.updatedAt)>0&&Number(loc.updatedAt)<=now+60000;
  function shiftCalendarDay(day, amount) {
    return new Date(Date.parse(day + 'T00:00:00Z') + amount * 86400000).toISOString().slice(0,10);
  }
  function monthWindow(month) {
    const first = month + '-01';
    const next = new Date(first + 'T00:00:00Z');
    next.setUTCMonth(next.getUTCMonth()+1);
    return { first, last: shiftCalendarDay(next.toISOString().slice(0,10), -1) };
  }
  function orderWindow(filters, now) {
    const today = payments.dayKey(now);
    if (filters.period === 'month') return monthWindow(today.slice(0,7));
    const first = filters.period === 'today' ? today : filters.period === '7' ? shiftCalendarDay(today,-6) :
      filters.period === '30' ? shiftCalendarDay(today,-29) : filters.period === 'custom' ? filters.from : '';
    return { first, last: filters.period === 'custom' ? filters.to : filters.period === 'all' ? '' : today };
  }
  function alerts(order,now=Date.now()){
    const result=[];
    if(['open','route_open','return_priority'].includes(order.status)&&(order.requestedAt||order.created)>0&&now-(order.requestedAt||order.created)>=900000)result.push({kind:'waiting',priority:2,label:'Pedido aberto há 15 minutos ou mais'});
    if(order.status==='run'){
      if(!order.picked&&order.accepted>0&&now-order.accepted>=1500000)result.push({kind:'pickup',priority:0,label:'Retirada não registrada há 25 minutos ou mais'});
      if(validLocation(order.location,now)){
        if(now-order.location.updatedAt>120000)result.push({kind:'gps',priority:1,label:'Localização sem atualização há mais de 2 minutos'});
      }else if(order.accepted>0&&now-order.accepted>=120000)result.push({kind:'gps',priority:1,label:'Corrida sem localização válida após 2 minutos'});
    }
    if(payments.isOverdue(order,now))result.push({kind:'payment',priority:3,label:payments.paymentState(order)==='reported'?'Pagamento informado em dia anterior: conferir recebimento':'Pagamento de dia anterior ainda não informado'});
    return result;
  }
  function filterOrders(orders,filters={},now=Date.now()){
    const f={...defaults(),...filters};
    const { first, last } = orderWindow(f, now);
    const search=String(f.search||'').trim().toLocaleUpperCase('pt-BR');
    return orders.filter(o=>{
      if(f.store&&o.storeId!==f.store)return false;
      if(f.courier&&(o.courierId||o.assignedCourierId)!==f.courier)return false;
      const day=payments.dayKey(o.created);
      if((first&&(!day||day<first))||(last&&(!day||day>last)))return false;
      if(f.status==='cancelled'?!cancelled(o):f.status==='quotes'?!['cotacao','cotacao_aceita'].includes(o.status):f.status==='open'?!['open','route_open','return_priority'].includes(o.status):f.status!=='all'&&o.status!==f.status)return false;
      if(f.payment!=='all'&&(o.status!=='done'||payments.paymentState(o)!==f.payment))return false;
      const issues=alerts(o,now);
      if(f.alert==='any'&&!issues.length)return false;
      if(!['all','any'].includes(f.alert)&&!issues.some(x=>x.kind===f.alert))return false;
      if(search&&![o.orderCode,o.id,o.storeName,o.courierName,o.client,o.clientNeighborhood].some(v=>String(v||'').toLocaleUpperCase('pt-BR').includes(search)))return false;
      return true;
    }).sort((a,b)=>Number(b.created||0)-Number(a.created||0)||String(a.id).localeCompare(String(b.id)));
  }
  function overview(orders,now=Date.now()){
    const result={total:orders.filter(o=>!o.routeId||o.status==='done').length,open:0,run:0,done:0,cancelled:0,quotes:0,pending:0,reported:0,confirmed:0,unreportedValue:0,issues:[]};
    for(const order of orders){
      if(order.routeId&&order.status!=='done')continue;
      if(cancelled(order))result.cancelled++;
      else if(['cotacao','cotacao_aceita'].includes(order.status))result.quotes++;
      else if(['route_open','return_priority'].includes(order.status))result.open++;
      else if(['open','run','done'].includes(order.status))result[order.status]++;
      if(order.status==='done'){
        const state=payments.paymentState(order);result[state]++;
        if(state==='pending')result.unreportedValue+=cents(order);
      }
      for(const issue of alerts(order,now))result.issues.push({...issue,order});
    }
    result.unreportedValue/=100;
    result.issues.sort((a,b)=>a.priority-b.priority||Number(a.order.created||0)-Number(b.order.created||0));
    result.finance=payments.summary(orders,now);
    return result;
  }
  function team(couriers,orders,presence=[],connections={},now=Date.now()){
    const roster=couriers.map(courier=>{
      const p=presence.find(p=>p.id===courier.id)||{};
      const sessions=Object.values(connections[courier.id]||{});
      const online=sessions.some(s=>s.lastSeen>0&&s.lastSeen<=now+60000&&now-s.lastSeen<90000);
      const assigned=orders.filter(o=>!o.routeId&&(o.courierId||o.assignedCourierId)===courier.id&&(o.status==='run'||o.status==='cotacao_aceita'||(o.status==='open'&&o.assignedCourierId===courier.id)));
      const locations=assigned.filter(o=>o.status==='run'&&validLocation(o.location,now)).map(o=>o.location).sort((a,b)=>b.updatedAt-a.updatedAt);
      return {id:courier.id,name:courier.name||'Motoboy',online,available:p.availableForWork===true,slots:assigned.reduce((n,o)=>n+(o.kind==='route'?2:1),0),running:assigned.filter(o=>o.status==='run').length,assigned,location:locations[0]||null};
    }).sort((a,b)=>Number(b.online)-Number(a.online)||b.slots-a.slots||a.name.localeCompare(b.name,'pt-BR'));
    return {roster,total:roster.length,online:roster.filter(r=>r.online).length,offline:roster.filter(r=>!r.online).length,zero:roster.filter(r=>r.slots===0).length,one:roster.filter(r=>r.slots===1).length,two:roster.filter(r=>r.slots>=2).length,available:roster.filter(r=>r.online&&r.available&&r.slots<2).length};
  }
  function liveOperation(orders, startedAt, now = Date.now()) {
    const current = operationOrders(orders, startedAt);
    const today = payments.dayKey(now);
    const requested = order => Number(order.requestedAt || order.created || 0);
    const waiting = current.filter(order => !order.routeId && waitingStatuses.includes(order.status))
      .sort((a, b) => requested(a) - requested(b));
    const running = current.filter(order => !order.routeId && order.status === 'run')
      .sort((a, b) => Number(a.accepted || a.created || 0) - Number(b.accepted || b.created || 0));
    const deliveries = current.filter(order => order.status === 'done' && order.kind !== 'route' && payments.completedDay(order) === today)
      .sort((a, b) => Number(b.completed || b.created || 0) - Number(a.completed || a.created || 0));
    const created = current.filter(order => order.kind !== 'route' && order.status !== 'route_draft' && payments.dayKey(order.created) === today).length;
    const quotes = current.filter(order => ['cotacao', 'cotacao_aceita'].includes(order.status)).length;
    return {
      waiting, running, deliveries, created, quotes,
      issues: overview([...waiting, ...running], now).issues,
      finance: payments.summary(deliveries, now)
    };
  }
  return {defaults,filterOrders,overview,alerts,team,validLocation,cancelled,operationOrders,deliveryPeriod,liveOperation,liveStatuses,
    orderWindow,monthWindow,shiftCalendarDay};
});
