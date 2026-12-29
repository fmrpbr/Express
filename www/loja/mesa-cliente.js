"use strict";
(async()=>{
  const {ticket,esc,money}=window.ShopTables;
  const el=id=>document.getElementById(id);
  const query=new URLSearchParams(location.hash.slice(1));
  const session={number:Number(query.get("number")),slug:query.get("slug"),token:query.get("token")};
  if(!session.slug || !session.token || !session.number){
    el("status").textContent="Leia o QR Code atualizado da sua mesa.";
    return;
  }
  const menu=el("menu"),status=el("status"),feedback=el("feedback");
  let products=[],busy=false,revision;
  const pendingKey="table-order-"+session.token;
  async function call(input) {
    const r=await fetch("https://southamerica-east1-express-entregas-2-testes.cloudfunctions.net/shop",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({data:{action:"table",input:{...session,...input}}}),signal:AbortSignal.timeout(18000)
    });
    const data=await r.json();
    if(!r.ok || !data.result) {
      if(data.error?.status==="PERMISSION_DENIED") el("session").hidden=true;
      throw Error(data.error?.message || "Consulte o atendimento.");
    }
    return data.result;
  }
  function selection(){
    let amount=0;
    const items=[];
    menu.querySelectorAll("details").forEach((row,index)=>{
      const qty=Number(row.querySelector("input[type=number]").value);
      if(!qty)return;
      const p=products[index];
      const options=Array.from(row.querySelectorAll("input:checked"),o=>({groupId:o.dataset.group,optionId:o.value}));
      const added=Array.from(row.querySelectorAll("input:checked")).reduce((sum,o)=>sum+Number(o.dataset.price),0);
      amount+=(p.priceCents+added)*qty;
      items.push({productId:p.id,qty,options,note:row.querySelector("input[type=text]").value});
    });
    el("total").textContent="Novo pedido · "+money(amount);
    return {amount,items};
  }
  async function refresh(){
    const d=await call({step:revision?"status":"menu"});
    if(d.store) el("title").textContent=d.store+" · Mesa "+session.number;
    if(!revision){
      products=d.products;
      el("products").innerHTML=products.map(p=>`<details><summary>${esc(p.name)} · ${money(p.priceCents)}</summary>
        <p>${esc(p.description)}</p>
        ${p.optionGroups.map(g=>`<p><b>${esc(g.name)}</b> · ${g.min} a ${g.max}</p>
          ${g.options.map(o=>`<label><input type="checkbox" data-price="${o.priceCents}" data-group="${esc(g.id)}" value="${esc(o.id)}"> ${esc(o.name)} + ${money(o.priceCents)}</label><br>`).join("")}`).join("")}
        <label>Quantidade <input type="number" min="0" max="20" value="0" inputmode="numeric"></label><br>
        <label>Observação <input type="text" maxlength="200" placeholder="Ex. sem cebola"></label></details>`).join("")||"<p>Sem produtos disponíveis.</p>";
      selection();
    }
    if(revision!==d.table.revision)el("ticket").innerHTML=ticket(d.table);
    revision=d.table.revision;
    menu.hidden=el("bill").hidden=d.table.bill;
    el("help").hidden=d.table.help;
    el("session").hidden=false;
    status.textContent="Atualizado às "+new Date().toLocaleTimeString("pt-BR");
  }
  async function run(input){
    if(busy)return;
    busy=true;
    if(input)el("session").inert=true;
    try{
      if(input){
        await call(input);
        if(input.step==="send"){
          menu.reset();selection();feedback.textContent="Enviado. Aguarde o aceite da cozinha.";
          try{sessionStorage.removeItem(pendingKey);}catch{}
          pending=null;
        }
      }
      await refresh();
    }catch(e){status.textContent=e.message;if(input)feedback.textContent=e.message;}
    finally{busy=false;el("session").inert=false;}
  }
  let pending=null;
  try{pending=JSON.parse(sessionStorage.getItem(pendingKey));}catch{}
  menu.oninput=selection;
  menu.onsubmit=e=>{
    e.preventDefault();
    const order=selection();
    if(!order.items.length){feedback.textContent="Escolha uma quantidade.";return;}
    if(!confirm(order.items.map(i=>i.qty+" × "+products.find(p=>p.id===i.productId).name).join("\n")+"\nEnviar por "+money(order.amount)+"?"))return;
    const fingerprint=JSON.stringify(order);
    if(pending?.fingerprint!==fingerprint)pending={fingerprint,id:crypto.randomUUID().replaceAll("-","")};
    try{sessionStorage.setItem(pendingKey,JSON.stringify(pending));}catch{}
    run({...order,step:"send",requestId:pending.id});
  };
  el("help").onclick=()=>run({step:"help"});
  el("bill").onclick=()=>{if(confirm("Solicitar fechamento e pausar novos pedidos desta mesa?"))run({step:"bill"});};
  await run();
  setInterval(()=>{if(!document.hidden && !el("session").hidden)run();},15000);
})();
