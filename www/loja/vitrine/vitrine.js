const $=id=>document.getElementById(id), esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const brl=c=>c==null?"":`R$ ${(c/100).toFixed(2).replace(".",",")}`;
const ICONS=[["Restaurantes","🍽️"],["Farmácias","💊"],["Pets","🐾"],["Bebidas","🥤"],["Mercados","🛒"],["Açaí","🍨"],["Hambúrguer","🍔"],["Pizzas","🍕"],["Doces","🍰"],["Assistência Técnica","📱"]];
let stores=[],filter="",category="";
const norm=s=>String(s||"").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
function avatar(st){return st.logoUrl?`<img src="${esc(st.logoUrl)}" alt="">`:`<span class="avatar">${esc(st.name.slice(0,2).toUpperCase())}</span>`}
function meta(st){return `${esc(st.category)} · <span class="${st.acceptingOrders?"open":"closed"}">${st.acceptingOrders?"Aberta agora":st.paused?"Pausada":"Fechada agora"}</span>${st.prepMinutes?` · ${st.prepMinutes} min`:""}${st.minDeliveryFeeCents!=null?` · entrega a partir de ${brl(st.minDeliveryFeeCents)}`:""}`}
function rail(el,list){el.innerHTML=list.length?list.map(st=>`<a class="store" href="${esc(st.link)}">${avatar(st)}<b>${esc(st.name)}</b><br><small>${meta(st)}</small></a>`).join(""):`<p class="muted">Nenhuma loja aprovada ainda.</p>`}
function render(){
 const q=norm($("busca").value);
 let list=stores.filter(st=>(!q||norm(st.name+" "+st.category+" "+st.categories.join(" ")).includes(q))&&(!category||norm(st.category+" "+st.categories.join(" ")).includes(norm(category)))&&(filter!=="abertas"||st.acceptingOrders)&&(filter!=="ofertas"||st.productCount>0));
 const ord=$("ordenar").value;
 list.sort((a,b)=>ord==="nome"?a.name.localeCompare(b.name):ord==="taxa"?(a.minDeliveryFeeCents??1e9)-(b.minDeliveryFeeCents??1e9):ord==="tempo"?(a.prepMinutes??999)-(b.prepMinutes??999):Number(b.acceptingOrders)-Number(a.acceptingOrders)||b.productCount-a.productCount);
 $("lista").innerHTML=list.length?list.map(st=>`<a class="card" href="${esc(st.link)}">${avatar(st)}<span><h3>${esc(st.name)}</h3><span>${meta(st)}</span><br><span class="muted">${esc(st.description||"")}</span></span></a>`).join("")
 :`<p class="muted">Nenhuma loja real aprovada encontrada${category?` em ${esc(category)}`:""}. Novas lojas aparecem aqui após aprovação.</p>`;
}
async function load(){
 try{
  const r=await fetch("https://southamerica-east1-express-entregas-2-testes.cloudfunctions.net/shop",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({data:{action:"marketplace",input:{}}})});
  const j=await r.json(); if(!r.ok||j.error) throw new Error(j.error?.message||"indisponível");
  const d=j.result; stores=d.stores||[];
  try{const z=await (await fetch("https://southamerica-east1-express-entregas-2-testes.cloudfunctions.net/shop",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({data:{action:"deliveryZones",input:{}}})})).json();
  $("bairro").innerHTML="<option>Aracruz</option>"+(z.result?.areas||[]).map(a=>`<option>${esc(a.zone)}</option>`).join("")}catch{}
  $("banner").innerHTML=`<h1>${esc(d.banner.title)}</h1><p>${esc(d.banner.subtitle)}</p><a href="${esc(d.banner.ctaUrl)}">${esc(d.banner.ctaLabel)}</a>`;
  rail($("top"),stores.slice(0,10));
  const last=JSON.parse(localStorage.getItem("express-delivery-ultimas")||"[]");
  const ultimas=stores.filter(st=>last.includes(st.slug));
  if(ultimas.length){$("ultimas-sec").hidden=false;rail($("ultimas"),ultimas)}
  const cats=[...new Set([...ICONS.map(x=>x[0]),...(d.categories||[])])];
  $("atalhos").innerHTML=cats.slice(0,8).map(c=>`<button data-cat="${esc(c)}">${esc(c)}</button>`).join("");
  $("categorias").innerHTML=cats.map(c=>`<button class="cat" data-cat="${esc(c)}"><span>${(ICONS.find(x=>x[0]===c)||[])[1]||"🛍️"}</span>${esc(c)}</button>`).join("");
  render();
 }catch(e){$("lista").innerHTML=`<p class="muted">Vitrine indisponível agora. Tente recarregar em instantes.</p>`;rail($("top"),[])}
}
document.addEventListener("click",e=>{const c=e.target.closest("[data-cat]"),f=e.target.closest("[data-filter]");
 if(c){category=category===c.dataset.cat?"":c.dataset.cat;render();document.getElementById("lojas").scrollIntoView({behavior:"smooth"})}
 if(f){filter=f.dataset.filter;render()}
 const a=e.target.closest('a[href*="loja="]'); if(a){const slug=new URL(a.href).searchParams.get("loja");
  const last=[slug,...JSON.parse(localStorage.getItem("express-delivery-ultimas")||"[]").filter(x=>x!==slug)].slice(0,8);
  localStorage.setItem("express-delivery-ultimas",JSON.stringify(last))}});
$("busca").addEventListener("input",render);$("ordenar").addEventListener("change",render);
load();
