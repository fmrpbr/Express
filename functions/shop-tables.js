"use strict";
const {randomBytes} = require("node:crypto");
const randomId = () => randomBytes(16).toString("hex");
const day = time => new Date(time-10800000).toISOString().slice(0,10);
const rows = t => Object.values(t.lines || {});
const total = t => rows(t).reduce((sum,i)=>sum+(i.state==="rejected"?0:i.amount),0);
const actions = {accept:["waiting","preparing","prepare"],reject:["waiting","rejected","prepare"],
  ready:["preparing","ready","prepare"],serve:["ready","served","serve"]};
const rights = {owner:["prepare","serve","cash","open"], manager:["prepare","serve","cash"],
  kitchen:["prepare"],attendant:["serve"],cashier:["cash","serve"]};
function view(t,role,grantsOverride) {
  const grants = grantsOverride || rights[role] || [];
  const guest = role==="guest", money = guest || grants.includes("cash");
  const items = rows(t).filter(i=>role!=="kitchen" || ["waiting","preparing","ready"].includes(i.state))
    .sort((a,b)=>a.at-b.at).map(i=>({
      id:i.id,name:i.name,qty:i.qty,options:i.options||[],note:i.note,state:i.state,at:i.at,
      steps:Object.keys(actions).filter(k=>actions[k][0]===i.state && grants.includes(actions[k][2])),
      ...(money?{amount:i.amount}:{})
    }));
  return {number:t.number,items,revision:t.revision,opened:t.opened,
    help:!!t.help,bill:!!t.bill,closed:t.closed||null,grants,
    ...(money?{total:total(t),method:t.method||""}:{}),
    ...(role==="owner" && !t.closed?{token:t.token}:{})};
}
function createTables({read,transact,approvedStore,storefrontBySlug,slugFromInput,catalogView,normalizeRequestedItems,
  priceItemOptions,fail,clock,intIn,sha256,MAX_TOTAL_CENTS,commercialPlan}) {
  async function list(uid,role,grantsOverride) {
    if (!rights[role] && !grantsOverride?.length) return [];
    return Object.values(await read("catalogs/"+uid+"/tables")||{})
      .filter(t=>t && (role==="owner" || !t.closed)).map(t=>view(t,role,grantsOverride))
      .filter(t=>role!=="kitchen" || t.items.length).sort((a,b)=>a.number-b.number);
  }
  async function handle(auth,input={},staff) {
    const {step}=input;
    const guest=["menu","status","send","help","bill"].includes(step);
    const role=staff?.role || (guest?"guest":"owner");
    const uid=staff?.storeUid || (guest?(await storefrontBySlug(slugFromInput(input))).storeUid:(await approvedStore(auth)).uid);
    const store=await read("storefronts/"+uid);
    fail(store?.approvalStatus==="approved" && store.slug,"Loja indisponível.");
    if (guest) await approvedStore({uid});
    const root="catalogs/"+uid;
    const now=clock(),grants=staff?.grants || rights[role]||[];
    if(step==="receipts"){
      fail(role==="owner","Sem acesso ao fechamento.","permission-denied");
      const date=input.date || day(now);
      fail(typeof date==="string" && /^\d{4}-\d{2}-\d{2}$/.test(date),"Data inválida.");
      const current=Object.values(await read(root+"/tables")||{}).filter(t=>t?.closed && day(t.closed)===date);
      const archived=await read("shopTableReceipts/"+uid+"/"+date)||{};
      for(const t of current)archived[t.id]=t;
      const receipts=Object.values(archived).map(t=>view(t,"guest")).sort((a,b)=>b.closed-a.closed);
      return {date,receipts,total:receipts.reduce((sum,t)=>sum+t.total,0)};
    }
    if (step==="list") return {slug:store.slug,tables:await list(uid,role,staff?.grants)};
    const number=intIn(input.number,1,200,"Mesa"), path=root+"/tables/"+number;

    const verify=t=>fail(t && !t.closed && input.token===t.token && typeof t.token==="string",
      "Comanda encerrada ou QR Code inválido.","permission-denied");
    if (guest) {
      const current=await read(path);
      verify(current);
      if(step==="status") return {table:view(current,"guest")};
    }
    if (step==="menu") {
      const catalog=await read(root);
      const table=catalog.tables?.[number];
      verify(table);
      const {products,categories}=catalogView(catalog,true);
      return {store:store.name,table:view(table,"guest"),categories,
        products:products.map(({id,name,categoryId,description,priceCents,optionGroups})=>
          ({id,name,categoryId,description,priceCents,optionGroups}))};
    }
    if (step==="open") {
      fail(role==="owner","Apenas o proprietário abre mesas.","permission-denied");
      // Abrir mesa nova exige o recurso; comanda já aberta continua
      // (consultar, enviar, atender, fechar e recibos não são barrados).
      if (commercialPlan) {
        const plan = await commercialPlan(uid);
        fail(!plan || plan.features.has("tables"),
          "Seu plano não inclui QR Code para mesas.", "failed-precondition");
      }
      const receipt=await read(path);
      if (receipt?.closed) {
        const {token,...history}=receipt;
        const archive=await transact("shopTableReceipts/"+uid+"/"+day(receipt.closed)+"/"+receipt.id,
          prior=>prior?undefined:history);
        fail(archive.value?.id===receipt.id,"Não foi possível preservar a comanda anterior.");
      }
      const id=randomId(),token=randomId();
      const result=await transact(path,t=>{
        fail(!t || (t.closed && t.id===receipt?.id && t.revision===input.revision),
          "Mesa alterada ou já aberta. Atualize o painel.");
        return {number,id,token,opened:now,revision:randomId(),openedBy:auth.uid};
      });
      fail(result.committed,"Atualize as mesas.");
      return {ok:true};
    }
    const change = (t,catalog) => {
      if(guest) verify(t);
      else fail(t && !t.closed && t.revision===input.revision,"Comanda alterada. Atualize antes de continuar.");
      if(step==="help" || step==="bill") {
        if(t[step]) return undefined;
        t[step]=true;
      } else if(step==="send") {
        fail(typeof input.requestId==="string" && /^[a-f0-9]{32}$/.test(input.requestId),"Envio inválido.");
        const requested=normalizeRequestedItems(input);
        const digest=sha256(JSON.stringify(requested));
        const previous=t.requests?.[input.requestId];
        if(previous) {
          fail(previous===digest,"Solicitação já utilizada.");
          return undefined;
        }
        fail(!t.bill && rows(t).length+requested.length<=80,"Conta em fechamento ou limite atingido. Chame o atendimento.");
        fail(!t.lastSent || now-t.lastSent>=3000,"Aguarde alguns segundos antes de pedir novamente.");
        t.lines ||= {};
        let amount=0;
        for(const item of requested) {
          const product=catalog.products?.[item.productId],category=catalog.categories?.[product?.categoryId];
          fail(!item.comboId && product && category && category.active!==false && product.available!==false &&
            Number.isSafeInteger(product.priceCents) && product.priceCents>0,"Produto indisponível. Atualize o cardápio.");
          const {options,optionsTotalCents}=priceItemOptions(product,item.options);
          const id=randomId(),subtotal=(product.priceCents+optionsTotalCents)*item.qty;
          amount+=subtotal;
          t.lines[id]={id,productId:item.productId,name:product.name,qty:item.qty,note:item.note,
            options:options.map(o=>o.name),amount:subtotal,state:"waiting",at:now};
        }
        fail(input.amount===amount && total(t)<=MAX_TOTAL_CENTS,"Valor alterado. Revise o cardápio e o total.");
        t.lastSent=now;
        (t.requests ||= {})[input.requestId]=digest;
      } else if(Object.hasOwn(actions,step)) {
        const [from,to,grant]=actions[step];
        fail(grants.includes(grant),"Ação não permitida.","permission-denied");
        const line=t.lines?.[input.line];
        fail(line?.state===from,"Item atualizado. Consulte a mesa novamente.");
        if(step==="accept") {
          const product=catalog.products?.[line.productId];
          fail(product && product.available!==false,"Produto indisponível. Recuse o item.");
          const entry=catalog.inventory?.items?.[line.productId];
          if(entry?.enabled) {
            fail(entry.quantity>=line.qty,"Estoque insuficiente para iniciar o preparo.");
            entry.quantity-=line.qty;
            entry.revision=(entry.revision||0)+1;
          }
        }
        line.state=to;
        line[to]={by:auth.uid,at:now};
      } else if(step==="attended" || step==="resume") {
        fail(grants.includes("serve"),"Ação não permitida.","permission-denied");
        t[step==="attended"?"help":"bill"]=false;
      } else if(step==="close") {
        fail(grants.includes("cash"),"Somente o caixa ou responsável.","permission-denied");
        fail(rows(t).every(i=>["served","rejected"].includes(i.state)),"Ainda há itens pendentes.");
        fail(input.amount===total(t) && (input.amount===0 ? input.method==="empty" :
          ["cash","pix","card"].includes(input.method)),"Confira o valor recebido e a forma de pagamento.");
        t.closed=now;t.method=input.method;t.closedBy=auth.uid;t.total=total(t);
        delete t.token;
      } else fail(false,"Operação inválida.");
      t.revision=randomId();
      return t;
    };
    // Somente a inclusão e o início de preparo precisam de catálogo e saldo na mesma transação.
    if(step==="send" || step==="accept") {
      await transact(root,catalog=>{
        const updated=change(catalog?.tables?.[number],catalog);
        if(updated) return catalog;
      });
    } else await transact(path,t=>change(t));
    return {ok:true};
  }
  return {list,handle};
}
module.exports={createTables};
