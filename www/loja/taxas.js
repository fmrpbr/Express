"use strict";
(function(){
  const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const cash=cents=>(cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
  const date=iso=>iso.split("-").reverse().join("/");
  const stamp=ms=>new Date(ms).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
  const days=["Domingo","Segunda-feira","Terça-feira","Quarta-feira","Quinta-feira","Sexta-feira","Sábado"];
  const statuses={open:"Em formação",due:"Vence hoje",overdue:"Vencida",reported:"Aguardando conferência",review:"Revisar pagamento",paid:"Paga",waived:"Isenta"};
  const labels={enable:"Habilitação",disable:"Desativação",accept:"Aceite da loja",weekday:"Novo dia",report:"Informado",confirm:"Confirmado",review:"Devolvido para revisão",waive:"Isenção"};
  const button=(op,text,primary=false)=>`<button type="button" class="${primary?"wf-primary":""}" data-wf="${op}">${text}</button>`;
  let request,dialog;
  function close(){dialog?.close();dialog?.remove();dialog=null;}
  function payment(key,code,holder,cents){
    let qr="";
    try {qr=window.LojaQr.svg(code,220).replace("QR Code do link da loja","QR Code de pagamento Pix");} catch { /* chave disponível */ }
    return `<section class="wf-pix"><strong>${esc(holder)} · ${cash(cents)}</strong>
      <p>Confira o titular e o valor no banco antes de pagar.</p>
      <div class="wf-qr">${qr}</div>
      <code>${esc(key)}</code>
      <div class="wf-tools">${button("copy-key","Copiar chave")}${button("copy-code","Pix Copia e Cola",true)}</div>
      <details><summary>Ver código Pix</summary><code>${esc(code)}</code></details></section>`;
  }
  function billHtml(b,d,admin){
    const pending=["due","overdue","review"].includes(b.status);
    const actions=admin && (pending||b.status==="reported") ?
      button("confirm","Confirmar crédito",true)+(b.status==="reported"?button("review","Pedir revisão"):"")+button("waive","Isentar fatura") :
      !admin && pending && b.brCode ? payment(d.receiver,b.brCode,"Dimension Solutions LTDA",b.cents)+button("report","Já paguei • informar à Express"):"";
    return `<details class="wf-bill" data-bill="${b.txid}">
      <summary><strong>${date(b.due)} · ${cash(b.cents)}</strong> <span class="wf-${b.status}">${statuses[b.status]}</span></summary>
      <p>${b.lines.length} entrega(s) · Vencimento em ${date(b.due)}</p>
      ${b.updated?`<p>Última movimentação em ${stamp(b.updated)}</p>`:""}
      ${b.reason?`<p>${esc(b.reason)}</p>`:""}
      ${b.status==="reported"?"<p>Pagamento informado. Aguarde a conferência antes de fazer outro Pix.</p>":""}
      <details><summary>Conferir corridas</summary>${b.lines.map(l=>`<div class="wf-line"><span>#${esc(l.code)} · ${l.origin}<small>${stamp(l.completed)}</small></span><b>${cash(l.cents)}</b></div>`).join("")}</details>
      <div class="wf-tools">${actions}</div></details>`;
  }
  function setup(d,admin){
    const status=d.active?"Ativa":d.enabled?"Aguardando aceite da loja":"Desativada";
    const receiver=admin?`<details><summary>Pix empresarial da Express · todas as lojas</summary>
      ${d.receiver?`<p>Dimension Solutions LTDA</p><code>${esc(d.receiver)}</code><p>Alterações de chave exigem revisão de segurança.</p>`:
        `<p>Cadastro único. Entre novamente se a sessão tiver mais de 10 minutos. Confira no banco se a chave pertence à Dimension Solutions LTDA, CNPJ 67.731.179/0001-28.</p>
        <label>Chave Pix empresarial<input autocomplete="off" id="wf-key" maxlength="77"></label>
        <label>Repita a chave<input autocomplete="off" id="wf-repeat" maxlength="77"></label>
        <label>Confirme o CNPJ da Express<input id="wf-cnpj" inputmode="numeric" maxlength="18"></label>
        ${button("receiver","Cadastrar chave da Express")}`}
    </details>`:"";
    const toggle=d.enabled?button("disable","Desativar só nesta loja"):
      d.exempt?"<p>A loja está em período gratuito ou tem uma condição de isenção.</p>":d.receiver?button("enable","Habilitar só nesta loja",true):"<p>Cadastre o Pix empresarial antes de habilitar.</p>";
    const merchant=d.enabled && !d.change?`<label>Dia de pagamento semanal<select id="wf-day">
      <option value="">Escolha o dia</option>${days.map((day,i)=>`<option value="${i}" ${d.weekday===i?"selected":""}>${day}</option>`).join("")}</select></label>
      ${d.active?`<p>A mudança vale a partir do próximo fechamento.</p>${button("weekday","Agendar novo dia")}`:
        `<label><input type="checkbox" id="wf-accept"> Aceito pagar à Express R$ 1,00 por entrega elegível concluída, uma vez por semana via Pix manual.</label>
        ${button("accept","Aceitar e iniciar",true)}`}`:"";
    return `<section class="wf-info"><strong>R$ 1,00 por entrega · ${status}</strong>
      <p>Delivery e Entregas, inclusive dinheiro e maquininha. Uma taxa por destino concluído. Retiradas e cancelamentos ficam de fora. Sem desconto automático nas vendas ou no pagamento do motoboy.</p>
      <p>${d.active?`Início em ${stamp(d.since)}. Pagamento toda semana · ${days[d.weekday]}. Próximo vencimento em ${date(d.next)}. Inclui entregas até a véspera, no horário de Brasília.`:
        "A cobrança só começa após habilitação e aceite da loja. Só entram novas corridas. Faturas anteriores permanecem disponíveis."}</p>
      ${d.change?`<p>Dia a partir de ${date(d.change.day)} · ${days[d.change.weekday]}</p>`:""}
      ${admin?toggle:merchant}</section>${receiver}`;
  }
  function render(body,d,admin){
    const sum=statuses=>d.bills.filter(b=>statuses.includes(b.status)).reduce((n,b)=>n+b.cents,0);
    body.innerHTML=`<h3>${esc(d.name)}</h3>
      ${setup(d,admin)}
      <div class="wf-stats">${[["A pagar",["due","overdue","review"]],["Em formação",["open"]],["Informado",["reported"]]].map(([label,states])=>`<div>${label}<strong>${cash(sum(states))}</strong></div>`).join("")}</div>
      <h3>Faturas semanais</h3>${d.bills.length?d.bills.map(b=>billHtml(b,d,admin)).join(""):"<p>Nenhuma entrega faturada.</p>"}
      ${d.bills.length?button("csv","Exportar demonstrativo CSV"):""}
      ${admin&&d.events.length?`<details><summary>Últimas alterações</summary>${d.events.map(e=>`<p>${stamp(e.at)} · ${labels[e.op]} ${e.due?date(e.due):""} ${days[e.weekday]||""} ${esc(e.reason)}</p>`).join("")}</details>`:""}`;
  }
  function download(d){
    const rows=[["Vencimento","Situação","Corrida","Origem","Conclusão","Centavos"]];
    for(const b of d.bills) for(const l of b.lines) rows.push([b.due,statuses[b.status],"#"+l.code,l.origin,stamp(l.completed),l.cents]);
    const csv=rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(";")).join("\r\n");
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob(["\ufeff",csv],{type:"text/csv;charset=utf-8"}));
    a.download="taxas-express.csv";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  }
  function open(btn){
    close();
    const admin=btn.hasAttribute("data-fee-store");
    const scope=admin?{storeUid:btn.dataset.feeStore}:{};
    const courier=btn.hasAttribute("data-fee-ids");
    const el=dialog=document.createElement("dialog");
    el.className="wf-modal";
    el.setAttribute("aria-labelledby","wf-title");
    el.innerHTML=`<header><h2 id="wf-title">${courier?"Pix do motoboy":"Taxas Express"}</h2>${button("close","Fechar")}</header>
      <div class="wf-body"><p>Consultando…</p></div><footer><span role="status"></span>${button("view","Atualizar")}</footer>`;
    document.body.append(el);
    el.addEventListener("close",()=>{el.remove();if(dialog===el)dialog=null;});
    el.showModal();
    const body=el.querySelector(".wf-body"),note=el.querySelector("[role=status]");
    let busy=false,data;
    async function run(op,target){
      if(op==="close") return close();
      if(busy) return;
      const b=data?.bills?.find(item=>item.txid===target?.closest("[data-bill]")?.dataset.bill);
      const input={operation:op,...scope};
      note.textContent="";
      try{
        if(op==="csv") return download(data);
        if(op.startsWith("copy-")){
          await navigator.clipboard.writeText(op==="copy-key"?data.receiver:(b||data).brCode);
          note.textContent="Copiado. Confira os dados no banco.";return;
        }
        if(courier){
          input.operation="courierPix";input.ids=btn.dataset.feeIds.split(",");
          input.cents=Math.round(Number(btn.dataset.amount)*100);
        }else if(op!=="view"){
          input.revision=data.revision;
          if(op==="receiver"){
            input.pix=el.querySelector("#wf-key").value.trim();
            input.confirm=el.querySelector("#wf-repeat").value.trim();
            input.cnpj=el.querySelector("#wf-cnpj").value.replace(/\D/g,"");
            if(!confirm("Conferiu a titularidade no banco? Esta chave será usada por todas as lojas habilitadas.")) return;
          }else if(["enable","disable"].includes(op)){
            if(!confirm((op==="enable"?"Habilitar a taxa semanal de R$ 1,00 por entrega para ":"Interromper novas taxas para ")+data.name+"?")) return;
          }else if(["accept","weekday"].includes(op)){
            const day=el.querySelector("#wf-day").value;
            if(!day || (op==="accept"&&!el.querySelector("#wf-accept").checked)) throw Error("Escolha o dia e confira o aceite.");
            input.weekday=Number(day);input.version=data.version;
            if(!confirm("Confirmar pagamento semanal · "+days[input.weekday]+"?")) return;
          }else if(b){
            input.txid=b.txid;input.cents=b.cents;
            if(op!=="report"){
              input.reason=prompt(op==="confirm"?"Confira o extrato bancário e informe o identificador do crédito.":"Informe o motivo para a loja.");
              if(!input.reason)return;
            }
            if(!confirm(target.textContent+" · "+data.name+" · "+date(b.due)+" · "+cash(b.cents)+"?"))return;
          }
        }
        busy=true;body.inert=true;note.textContent="Consultando…";
        data=await request(input);
        if(dialog!==el)return;
        if(courier) body.innerHTML=`<p>${data.count} corrida(s). Após pagar, feche esta tela e toque em “Paguei via Pix”.</p>`+
          payment(data.receiver,data.brCode,data.holder,data.cents);
        else render(body,data,admin);
        note.textContent=op==="view"?"":"Atualizado.";
        body.scrollTop=0;
      }catch(e){note.textContent=e.message||"Não foi possível consultar. Atualize e confira antes de repetir.";}
      finally{busy=false;body.inert=false;}
    }
    el.onclick=e=>{const target=e.target.closest("[data-wf]");if(target)run(target.dataset.wf,target);};
    run("view");
  }
  document.addEventListener("click",e=>{
    const btn=e.target.closest("[data-weekly]");
    if(btn && request){e.preventDefault();open(btn);}
  });
  window.ExpressWeekly={connect:fn=>{request=fn;},close};
  window.addEventListener("pagehide",close);
})();
