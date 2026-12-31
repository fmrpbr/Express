"use strict";
window.ShopTables = (() => {
  const esc = v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const money = n=>(n/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
  const state={waiting:"Aguardando aceite",preparing:"Em preparo",ready:"Pronto",served:"Servido",rejected:"Recusado"};
  const label={accept:"Iniciar preparo",ready:"Marcar pronto",serve:"Servir",reject:"Recusar",
    attended:"Atendido",resume:"Reabrir consumo",close:"Fechar comanda",open:"Nova comanda"};
  const methods={empty:"Sem consumo",cash:"Dinheiro",card:"Cartão presencial",pix:"Pix conferido no banco"};
  const button=(step,id="")=>`<button type="button" data-table-step="${step}" data-line="${esc(id)}" class="${step==="reject"?"light":""}">${label[step]}</button>`;
  const ticket=t=>`<article class="tbl-card" data-num="${t.number}" data-revision="${esc(t.revision)}" data-total="${t.total??0}">
    <div class="tbl-line"><h3>Mesa ${t.number}</h3><small>${t.closed?"Encerrada":new Date(t.opened).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}</small></div>
    ${!t.closed && t.help?`<p class="tbl-warn">Atendimento solicitado ${t.grants.includes("serve")?button("attended"):""}</p>`:""}
    ${!t.closed && t.bill?`<p class="tbl-warn">Conta solicitada ${t.grants.includes("serve")?button("resume"):""}</p>`:""}
    ${t.items.map(i=>`<div class="tbl-item"><div class="tbl-line"><b>${i.qty} × ${esc(i.name)}</b>${i.amount!=null && i.state!=="rejected"?money(i.amount):""}</div>
      <small>${esc(i.options.join(", "))} ${esc(i.note)}</small>
      <span>${state[i.state]}</span><div class="tbl-line">${i.steps.map(k=>button(k,i.id)).join("")}</div></div>`).join("")||"<p>Sem itens</p>"}
    ${t.total!=null?`<div class="tbl-line"><strong>${t.closed?"Recebido":"Total solicitado"}</strong><strong>${money(t.total)}</strong></div>`:""}
    ${t.closed?`<p>${methods[t.method]}</p>${t.grants.includes("open")?button("open"):""}`:t.grants.includes("cash") && t.items.every(i=>["served","rejected"].includes(i.state))?
      `<select aria-label="Recebimento da mesa ${t.number}">${(t.total?["cash","card","pix"]:["empty"]).map(m=>`<option value="${m}">${methods[m]}</option>`).join("")}</select>${button("close")}`:""}
    ${t.token?'<button class="light" type="button" data-qr>Mostrar QR Code</button>':""}</article>`;
  function board(tables) {
    return tables.length?`<section class="tbl"><h2>Comandas · ${tables.length}</h2><div class="tbl-grid">${tables.map(ticket).join("")}</div></section>`:"";
  }
  function act(b,send) {
    const card=b.closest(".tbl-card"),step=b.dataset.tableStep;
    const input={number:Number(card.dataset.num),revision:card.dataset.revision,step,line:b.dataset.line};
    if(step==="close"){
      input.amount=Number(card.dataset.total);
      input.method=card.querySelector("select").value;
      if(!confirm(`Mesa ${input.number} · ${money(input.amount)} · ${methods[input.method]}\n${input.amount?"Confirme o recebimento presencial antes de encerrar.":"Encerrar sem consumo?"}\nO QR Code perderá a validade.`)) return;
    }
    if(step==="reject" && !confirm("Recusar este item e retirar seu valor da comanda?")) return;
    return send(input);
  }
  function qr(table,slug){
    const url=new URL("mesas.html",location.href);
    url.hash=new URLSearchParams({slug,number:table.number,token:table.token});
    const code=window.qrcode(0,"M");
    code.addData(url.href);code.make();
    const dialog=document.createElement("dialog");
    dialog.className="tbl tbl-qr";
    dialog.innerHTML=`<h2>Mesa ${table.number}</h2><p>Escaneie para pedir</p>
      <img src="${code.createDataURL(6,24)}" alt="Código da mesa"><p>Válido até o fechamento. Compartilhe somente com esta mesa.</p>
      <a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">Abrir cardápio</a><form method="dialog"><button>Fechar</button></form>`;
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);dialog.showModal();
  }
  function owner(panel,call,active){
    const root=document.createElement("div");
    panel.replaceChildren(root);
    root.className="tbl";
    root.innerHTML=`<h2>Mesas e comandas</h2><p>Abra a mesa e mostre o QR Code aos clientes. O caixa registra o pagamento presencial. O saldo de estoque baixa ao iniciar o preparo.</p>
      <form class="tbl-line"><label>Mesa <input type="number" min="1" max="200" required placeholder="1 a 200"></label><button>Abrir mesa</button>
      <button type="button" class="light" data-sync>Atualizar</button></form><p role="status"></p><details><summary>Fechamentos presenciais por dia</summary>
      <label>Data <input type="date"></label><button type="button" data-report>Consultar</button>
      <div class="tbl-report"></div></details><div class="tbl-list"></div>`;
    const status=root.querySelector("[role=status]"),list=root.querySelector(".tbl-list");
    let data, busy=false;
    async function sync(input){
      if(busy || !active() || !root.isConnected) return;
      busy=true;
      if(input) root.inert=true;
      try{
        if(input) await call("table",input);
        const next=await call("table",{step:"list"});
        if(!root.isConnected || !active())return;
        if(JSON.stringify(data)!==JSON.stringify(next)){
          data=next;
          list.innerHTML=board(next.tables)||"<p>Nenhuma mesa cadastrada.</p>";
        }
        status.textContent="Atualizado às "+new Date().toLocaleTimeString("pt-BR");
      }catch(e){status.textContent=e.message||"Atualize antes de continuar.";}
      finally{busy=false;root.inert=false;}
    }
    root.querySelector("form").onsubmit=e=>{
      e.preventDefault();
      const number=Number(root.querySelector("input").value);
      const table=data?.tables.find(t=>t.number===number);
      if(table && !table.closed)return qr(table,data.slug);
      sync({step:"open",number,revision:table?.revision||""});
    };
    root.onclick=async e=>{
      const b=e.target.closest("button");
      if(!b)return;
      if(b.hasAttribute("data-report")){
        const dest=root.querySelector(".tbl-report");
        b.disabled=true;
        try{
          const report=await call("table",{step:"receipts",date:root.querySelector("input[type=date]").value});
          if(!active() || !root.isConnected)return;
          root.querySelector("input[type=date]").value=report.date;
          dest.innerHTML=`<p>Recebido no dia · <b>${money(report.total)}</b></p>`+
            report.receipts.map(t=>`<details><summary>Mesa ${t.number} · ${new Date(t.closed).toLocaleTimeString("pt-BR")} · ${money(t.total)}</summary>${ticket(t)}</details>`).join("");
        }catch(e){dest.textContent=e.message;}
        finally{b.disabled=false;}
        return;
      }
      if(b.hasAttribute("data-sync"))return sync();
      if(b.hasAttribute("data-qr"))return qr(data.tables.find(t=>t.number===Number(b.closest("article").dataset.num)),data.slug);
      if(b.dataset.tableStep)act(b,sync);
    };
    sync();
    const timer=setInterval(()=>{
      if(!active() || !root.isConnected)return clearInterval(timer);
      if(!document.hidden && !root.querySelector("select:focus"))sync();
    },10000);
  }
  return {owner,act,board,ticket,money,esc};
})();
