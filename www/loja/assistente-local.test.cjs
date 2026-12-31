const test=require("node:test");
const assert=require("node:assert/strict");
const A=require("./assistente-local.js");
const input=A.description({name:"Café",details:"200 ml; sem açúcar",phone:"privado"});
test("descrição exige fatos e não inventa atributos",()=>{
  assert.throws(()=>A.description({name:"Café"}));
  assert.throws(()=>A.description({details:"Quente"}));
  assert.equal(input.draft,"Café — 200 ml, sem açúcar.");
  assert.ok(!JSON.stringify(input).includes("privado"));
});
test("análise usa agregados, sem cadastros, e trata ausência de vendas",()=>{
  const a=A.analysis({period:{revenueCents:0,orders:0},comparison:{previousCents:1000},customer:"privado"},
    [{description:"",supplier:"privado"},{available:false}]);
  assert.equal(a.facts.incomplete,1);
  assert.match(a.draft,/caiu/);
  assert.match(a.draft,/sem foto/);
  assert.ok(!JSON.stringify(a).includes("privado"));
});
test("sem modelo instalado ou resposta válida usa regras sem download",async()=>{
  let started=false;
  for(const state of ["unavailable","downloadable","downloading"]){
    const answer=await A.suggest(input,{availability:async()=>state,create(){started=true;}});
    assert.equal(answer.ai,false);
  }
  assert.equal(started,false);
  assert.equal((await A.suggest(input,{availability:async()=>{throw Error()}})).ai,false);
});
test("modelo local recebe apenas os fatos e libera a sessão mesmo em erro",async()=>{
  let closed=0;
  for(const text of ["Sugestão","a".repeat(501),null]){
    const result=await A.suggest(input,{availability:async()=>"available",create:async()=>({
      prompt:async prompt=>{assert.ok(!prompt.includes("privado"));if(!text)throw Error();return text;},
      destroy:()=>closed++
    })});
    assert.equal(result.ai,text==="Sugestão");
  }
  assert.equal(closed,3);
});
test("tons e categoria organizam só os fatos, com título na mesma geração",()=>{
  const base={name:"Açaí montável",category:"Açaí",details:"500 ml; banana; leite ninho; 500 ML"};
  const curto=A.description({...base,tone:"curto"});
  assert.equal(curto.draft,"Açaí montável — 500 ml, banana, leite ninho.");
  assert.equal(curto.title,"Açaí montável 500 ml");
  assert.equal(curto.facts.kind,"gelado");
  assert.match(A.description({...base,tone:"vendedor"}).draft,/Monte do seu jeito/);
  assert.match(A.description({...base,tone:"premium"}).draft,/valoriza os detalhes informados/);
  assert.equal(A.description({...base,tone:"inventado"}).facts.tone,"curto");
  for(const tone of A.TONES){
    const d=A.description({...base,tone});
    assert.ok(d.draft.length<=400);
    assert.ok(!/grátis|promoção|garantia/i.test(d.draft));
  }
  assert.match(A.panel("descriptions"),/data-tone/);
  assert.match(A.panel("descriptions"),/data-apply-title/);
});
test("análise prioriza até três ações com canal, pico e líder incompleto",()=>{
  const a=A.analysis({period:{days:30,revenueCents:1120840,orders:264,paidOrders:264,
      avgTicketCents:4245,promotionOrders:41,promotionDiscountCents:18450,
      topProducts:[{name:"Açaí montável",qty:141,revenueCents:423000}]},
    comparison:{previousCents:900000,cancelled:12,peakHour:19},
    origins:[{origin:"instagram",visits:214,orders:31,revenueCents:118900}]},
    [{name:"Açaí montável",description:"",photoUrl:""}]);
  assert.equal(a.draft.split("\n").length,3);
  assert.match(a.draft,/1\. O faturamento subiu/);
  assert.match(a.draft,/sem descrição e foto/);
  assert.match(a.draft,/19h/);
  assert.equal(a.facts.channel.origin,"instagram");
});
test("modelo local que inventa número cai para as regras",async()=>{
  const invented=await A.suggest(input,{availability:async()=>"available",create:async()=>({
    prompt:async()=>"Café de 999 ml por apenas 1 real.",destroy:()=>{}
  })});
  assert.equal(invented.ai,false);
  assert.equal(invented.text,input.draft);
  const faithful=await A.suggest(input,{availability:async()=>"available",create:async()=>({
    prompt:async()=>"Café de 200 ml, sem açúcar.",destroy:()=>{}
  })});
  assert.equal(faithful.ai,true);
});
