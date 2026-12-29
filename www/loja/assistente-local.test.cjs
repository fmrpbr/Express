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
