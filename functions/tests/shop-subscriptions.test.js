"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { project, defaults } = require("../shop-subscriptions");
const admin = {uid:"adm", token:{admin:true}};
const owner = {uid:"store1", token:{}};
const now = Date.UTC(2026, 0, 10, 12);
const day = 86400000;
function setup() {
  const data = {storefronts:{store1:{name:"Loja A",approvalStatus:"approved"}, store2:{name:"Loja B",approvalStatus:"approved"}},
    profiles:{stores:{store1:{accessStatus:"approved"},store2:{accessStatus:"blocked"}}}};
  const db = {ref(path) {
    const get = () => structuredClone(path.split("/").reduce((a,k) => a?.[k],data) ?? null);
    return {
      once:async () => ({val:get}),
      transaction:async update => {
        assert.equal(path,"shopSubscriptions");
        let v = update(null);
        if (v !== undefined && get()) v = update(get());
        if (v !== undefined) data[path] = structuredClone(v);
        return {committed:v !== undefined, snapshot:{val:get}};
      },
    };
  }};
  const shop = createShop(db, () => now);
  const call = (action,input={},auth=admin) => shop(auth,{action,input});
  const assign = (options={}) => call("adminAssignSubscription", {revision:0,uid:"store1",
    reason:"Piloto", planId:"profissional",days:0,discount:0,duration:0,exempt:false,founder:false,...options});
  return {call,assign,data};
}
test("assinaturas exigem administrador e o lojista só vê sua própria condição", async () => {
  const {data,call,assign} = setup();
  for (const action of ["adminSubscriptions","adminSavePlan","adminSubscriptionRecord","adminAssignSubscription"])
    for (const auth of [owner,null]) await assert.rejects(call(action,{},auth),/administrador/);
  await assert.rejects(call("mySubscription",{},null),/Entre/);
  await assert.rejects(call("mySubscription",{},{uid:"store2"}),/bloqueado/);
  const empty = await call("mySubscription",{},owner);
  assert.equal(empty.billing,false);
  assert.equal(empty.unrestricted,true);
  assert.equal(empty.current.cents,0);
  assert.equal(data.shopSubscriptions,undefined);
  await assign({uid:"store2"});
  const mine = await call("mySubscription",{uid:"store2"},owner);
  assert.deepEqual(mine,empty);
  assert.equal(mine.stores,undefined);
});
test("catálogo editável, preços preservados, revisão concorrente e downgrade sem perda",async () => {
  const {data,call,assign} = setup();
  const original = structuredClone(data.storefronts);
  await assign({discount:10});
  const save = (id, plan, revision=1) => call("adminSavePlan",{revision,id,plan,reason:"Preço"});
  await assert.rejects(save("inicial",{...defaults.inicial,cents:50}),/gratuito/);
  await assert.rejects(save("premium",{...defaults.premium,features:{}}),/Recurso/);
  await save("profissional",{...defaults.profissional,cents:3990});
  await assert.rejects(assign({revision:1}),/painel mudou/);
  assert.equal((await call("adminSubscriptions")).monthlyCents,2691);
  await save("",{...defaults.premium,name:"Especial"},2);
  assert.equal((await call("adminSubscriptions")).plans.plano_3.name,"Especial");
  await assign({revision:3,planId:"inicial"});
  assert.equal((await call("mySubscription",{},owner)).current.cents,0);
  assert.deepEqual(data.storefronts,original);
  assert.equal(data.shopSubscriptions.history.r4.before.discount,10);
  assert.equal(data.shopSubscriptions.history.r4.by,admin.uid);
});
test("Fundador oferece 90 dias, 12 meses promocionais e reserva única com limite de 5",async () => {
  const {data,assign} = setup();
  const offer = {planId:"premium",founder:true};
  await assign(offer);
  const c = data.shopSubscriptions.stores.store1;
  assert.equal(project(c,now + 90*day - 1).cents,0);
  assert.equal(project(c,now + 90*day).cents,2990);
  assert.equal(project(c,Date.UTC(2027,3,10,12)).cents,4990);
  await assert.rejects(assign({...offer,revision:1}),/esgotada/);
  for(let i=0;i<4;i++) data.shopSubscriptions.founders["f"+i] = now;
  await assert.rejects(assign({...offer,uid:"store2",revision:1}),/esgotada/);
});
test("período, isenção e fim da simulação", async () => {
  const {data,assign,call} = setup();
  await assert.rejects(assign({days:30,duration:20}),/Duração/);
  await assert.rejects(assign({discount:101}),/Desconto/);
  await assert.rejects(assign({uid:"ausente"}),/Loja/);
  await assign({days:1,duration:3});
  const c = data.shopSubscriptions.stores.store1;
  assert.equal(project(c,now).cents,0);
  assert.equal(project(c,now+day).cents,2990);
  assert.equal(project(c,now+3*day).cents,0);
  await assign({exempt:true,revision:1});
  assert.equal((await call("adminSubscriptions")).monthlyCents,0);
  await assign({planId:"",revision:2});
  assert.equal((await call("mySubscription",{},owner)).current.phase,"Sem adesão");
});
test("conferência manual separa meses, rejeita data inválida e não duplica valores",async () => {
  const {call} = setup();
  const input = {revision:0,uid:"store1",period:"2026-02",tokens:301,received:2990,due:28,reason:"Conferência"};
  await assert.rejects(call("adminSubscriptionRecord",{...input,due:29}),/Dia inexistente/);
  await call("adminSubscriptionRecord",input);
  await call("adminSubscriptionRecord",{...input,revision:1});
  const feb = await call("adminSubscriptions",{period:"2026-02"});
  assert.equal(feb.received,2990);
  assert.equal(feb.tokens,301);
  assert.equal(feb.monthlyCents,0);
  assert.equal((await call("adminSubscriptions")).received,0);
});

test("comparação somente leitura usa a loja autenticada e diferencia teto técnico e comercial", async () => {
  const {call,data} = setup();
  data.catalogs = {store1:{products:Object.fromEntries(Array.from({length:32},(_,i) => ["p"+i,{available:false}]))}};
  data.shopCoupons = {store1:{expired:{endsAt:now-1},spent:{maxUses:2,usedCount:2}}};
  data.shopPromotions = {store1:{promo:{type:"combo",active:true}}};
  data.storefronts.store1.loyalty = {enabled:true};
  const before = structuredClone(data);
  const view = await call("myPlanReview",{uid:"store2"},owner);
  assert.equal(view.usage.products,32);
  assert.equal(view.current.limit,500);
  assert.equal(view.options.find(x=>x.id==="inicial").excess,2);
  assert.deepEqual(view.options.find(x=>x.id==="inicial").missing,["schedule","loyalty","promos","combos"]);
  assert.deepEqual(view.options.find(x=>x.id==="premium").missing,[]);
  assert.deepEqual(data,before);
  await assert.rejects(call("adminPlanReview",{uid:"store1"},owner),/administrador/);
  await assert.rejects(call("myPlanReview",{},null),/Entre/);
});

test("benefícios individuais ampliam a simulação, têm histórico e não alteram outras lojas", async () => {
  const {call,assign,data} = setup();
  const input = {uid:"store1",revision:0,features:["schedule"],products:60,unlimited:false,reason:"Parceria"};
  await assert.rejects(call("adminPlanGrants",input,owner),/administrador/);
  await assert.rejects(call("adminPlanGrants",{...input,features:["admin"]}),/Recurso/);
  await assert.rejects(call("adminPlanGrants",{...input,products:501}),/Limite/);
  await call("adminPlanGrants",input);
  await assign({revision:1,planId:"inicial"});
  const review = () => call("myPlanReview",{},owner);
  assert.equal((await review()).current.limit,60);
  assert.deepEqual((await review()).current.missing,[]);
  assert.equal((await call("adminPlanReview",{uid:"store2"})).options.find(p=>p.id==="inicial").limit,30);
  await assert.rejects(call("adminPlanGrants",input),/painel mudou/);
  await call("adminPlanGrants",{...input,revision:2,products:0,unlimited:true});
  assert.equal((await review()).current.limit,500);
  await call("adminPlanGrants",{...input,revision:3,products:0,features:[]});
  assert.equal((await review()).current.limit,30);
  assert.equal(data.shopSubscriptions.history.r4.before.unlimited,true);
  assert.equal((await call("mySubscription",{},owner)).unrestricted,true);
});

test("quinta vaga permitida e sexta bloqueada sem alterar contratos ou histórico", async () => {
  const {data,assign,call} = setup();
  data.shopSubscriptions = {revision:0, founders:{a:now,b:now,c:now,d:now}};
  const offer = {planId:"premium",founder:true};
  await assign(offer);
  const report = await call("adminSubscriptions");
  assert.equal(report.founderLimit,5);
  assert.equal(report.founders,5);
  assert.equal(report.billing,false);
  for (const count of [5,6]) {
    if (count === 6) data.shopSubscriptions.founders.legacy = now;
    const before = structuredClone(data.shopSubscriptions);
    await assert.rejects(assign({...offer,uid:"store2",revision:1}),/esgotada/);
    assert.deepEqual(data.shopSubscriptions,before);
    assert.equal((await call("adminSubscriptions")).founders,count);
  }
  await assign({uid:"store2",revision:1,exempt:true});
  assert.equal(data.shopSubscriptions.stores.store2.exempt,true);
  assert.equal(data.shopSubscriptions.stores.store1.founder,true);
  assert.equal((await call("adminSubscriptions")).founders,6);
});

test("simulação 3.5 conta proprietário e acessos distintos e não expõe dados da equipe",async()=>{
  const {data,call,assign}=setup();
  data.shopTeam={store1:{members:{
    a:{uid:"u1",status:"active",role:"kitchen",email:"private@example.invalid"},
    b:{uid:"u1",status:"active",role:"manager"},
    c:{uid:"u2",status:"revoked"},d:{status:"pending",expires:now+1},
    e:{status:"pending",expires:now},f:{uid:"store1",status:"active"}
  }}};
  data.shopDeliveryCampaigns={store1:{end:now+1}};
  data.catalogs={store1:{products:{p:{photoUrl:"private",available:false},q:{}},
    inventory:{items:{p:{enabled:true},q:{enabled:false},removed:{enabled:true}}}}};
  await assign({planId:"inicial"});
  const before=structuredClone(data);
  const view=await call("myPlanReview",{uid:"store2"},owner);
  assert.equal(view.simulation,true);
  assert.equal(view.usage.staff,2);
  assert.equal(view.usage.pending,1);
  assert.equal(view.usage.tracked,1);
  assert.equal(view.usage.photos,1);
  assert.equal(view.current.quotas.staff.excess,1);
  assert.equal(view.current.withInvites.excess,2);
  assert.deepEqual(view.current.missing,["schedule","stock","campaigns","roles","kitchen"]);
  assert.equal(view.current.compatible,false);
  const premium=view.options.find(o=>o.id==="premium");
  assert.equal(premium.compatible,true);
  assert.equal(premium.added.length,18);
  assert.deepEqual(premium.removed,[]);
  assert.doesNotMatch(JSON.stringify(view),/private|u1/);
  assert.deepEqual(data,before);
});

test("vagas individuais preservadas por painel anterior e sem reduzir o plano",async()=>{
  const {call,assign}=setup();
  await assign({planId:"inicial"});
  const input={uid:"store1",features:[],products:0,unlimited:false,reason:"Exceção",revision:1};
  await assert.rejects(call("adminPlanGrants",{...input,staff:10001}),/Acessos/);
  await assert.rejects(call("adminPlanGrants",{...input,photos:-1}),/Fotos/);
  await call("adminPlanGrants",{...input,staff:2,photos:2});
  await call("adminPlanGrants",{...input,revision:2});
  const v=await call("myPlanReview",{},owner);
  assert.equal(v.current.quotas.staff.limit,2);
  assert.equal(v.current.quotas.photos.limit,2);
  assert.equal(v.options.find(x=>x.id==="premium").quotas.staff.limit,10);
  await call("adminPlanGrants",{...input,revision:3,staff:0,photos:0});
  assert.equal((await call("myPlanReview",{},owner)).current.quotas.staff.limit,1);
});

test("50 planos permitem edição e recusam o 51º sem alteração parcial",async()=>{
  const {data,call}=setup();
  assert.equal((await call("adminSubscriptions")).capacity.remaining,47);
  const save=(revision,id="")=>call("adminSavePlan",{revision,id,reason:"Teste",plan:{...defaults.premium,name:"Extra "+revision}});
  for(let i=0;i<47;i++) await save(i);
  const before=structuredClone(data);
  const info=await call("adminSubscriptions");
  assert.deepEqual(info.capacity,{limit:50,used:50,remaining:0});
  const view=await call("myPlanReview",{},owner);
  assert.equal(view.options.length,50);
  console.log("Comparação de 50 planos em bytes",Buffer.byteLength(JSON.stringify(view)));
  await assert.rejects(save(47),/Limite de planos/);
  assert.deepEqual(data,before);
  await save(47,"plano_1");
  assert.equal(data.shopSubscriptions.revision,48);
});

test("galeria mede o máximo por produto e diferencia as propostas com e sem personalização",async()=>{
  const {data,call}=setup();
  data.catalogs={store1:{products:{p:{photoUrl:"a",gallery:["b","c","d","e"]},q:{photoUrl:"z"}}}};
  Object.assign(data.storefronts.store1,{spotlight:true,accent:"forest"});
  const v=await call("myPlanReview",{},owner);
  assert.equal(v.usage.photos,5);
  assert.equal(v.usage.photographed,2);
  assert.equal(v.options.find(o=>o.id==="profissional").quotas.photos.excess,2);
  assert.equal(v.options.find(o=>o.id==="premium").compatible,true);
  assert.deepEqual(v.options.find(o=>o.id==="profissional").missing,["spotlight","colors"]);
});

test("financeiro usa a data de Brasília, preserva parcial e separa dados das lojas",async()=>{
  const {data,call,assign}=setup();
  await assign();
  data.shopSubscriptions.stores.store1.start=now-40*day;
  data.shopSubscriptions.stores.store1.trialEnd=now-40*day;
  const record={uid:"store1",period:"2026-01",due:8,received:1000,tokens:20,grace:2,reason:"Parcial"};
  await call("adminSubscriptionRecord",{...record,revision:1});
  const mine=async()=> (await call("mySubscription",{history:true,uid:"store2"},owner)).history;
  data.shopSubscriptions.records["2026-01"].store2={due:1,received:100000};
  data.shopSubscriptions.records["2025-01"]={store1:{due:2,received:100}};
  const history=await mine();
  assert.equal(history.length,1);
  assert.equal(history[0].balance,1990);
  assert.equal(history[0].status,"Em carência");
  assert.equal(history[0].until,"2026-01-10");
  assert(!("tokens" in history[0]));
  await assert.rejects(call("mySubscription",{history:true},null));
  await assign({revision:2,exempt:true});
  await call("adminSubscriptionRecord",{...record,revision:3,grace:1});
  const s=(await call("adminSubscriptions")).stores.find(x=>x.uid==="store1").statement;
  assert.equal(s.status,"Em atraso na simulação");
  assert.equal(s.attention,true);
  assert.equal(s.expected,2990);
  await call("adminSubscriptionRecord",{...record,revision:4,received:2990});
  assert.equal((await mine())[0].status,"Valor conferido");
  await assert.rejects(call("adminSubscriptionRecord",{...record,revision:5,grace:31}));
});

test("financeiro não atribui atraso a fundador em teste, isenção ou mês sem referência",async()=>{
  for (const options of [{planId:"premium",founder:true},{exempt:true},{days:15}]){
    const {call,assign}=setup();
    await assign(options);
    const r={uid:"store1",received:0,tokens:0,due:15,reason:"Conferência"};
    await call("adminSubscriptionRecord",{...r,period:"2026-01",revision:1});
    await call("adminSubscriptionRecord",{...r,period:"2025-12",revision:2});
    const {history}=await call("mySubscription",{history:true},owner);
    assert.equal(history[0].expected,0);
    assert.equal(history[1].expected,null);
    assert.equal(history[1].status,"Conferir referência");
  }
});

test("recorrência isolada recusa credenciais reais e nunca envia cartão",async()=>{
  const {run}=require("../../scripts/test_recorrencia41.cjs");
  let calls=0;
  const mock=async(url,options)=>{
    calls++;
    const payload=JSON.parse(options.body);
    assert.equal(payload.status,"pending");
    assert(!("card_token_id" in payload));
    return {ok:true,json:async()=>payload};
  };
  const sandbox={MP_TEST_TOKEN:"TEST-local",MP_TEST_BUYER:"buyer@testuser.com"};
  await assert.rejects(run({...sandbox,MP_TEST_TOKEN:"APP_USR-local"},mock));
  await assert.rejects(run({...sandbox,MP_TEST_BUYER:"buyer@example.org"},mock));
  assert.equal(calls,0);
  assert(await run(sandbox,mock));
});

test("4.0.1 limites 30/150/450, destaques, legado sem featured e chaves desligadas", async () => {
  const {call,data} = setup();
  assert.deepEqual(
    [defaults.inicial,defaults.profissional,defaults.premium]
      .map(p=>[p.cents,p.products,p.photos,p.staff,p.featured,p.highlights]),
    [[0,30,1,1,2,2],[2990,150,3,3,5,5],[4990,450,5,10,10,10]]);
  const mine = await call("mySubscription",{},owner);
  const adminView = await call("adminSubscriptions");
  const expectedKeys = ["commercialization","newTrials","restrictions","autoClose",
    "billing","weeklyFee","delinquencySuspension","paidAI","autoCampaigns"];
  for (const view of [mine,adminView]) {
    assert.deepEqual(Object.keys(view.activation),expectedKeys);
    assert.ok(Object.values(view.activation).every(v=>v===false));
  }
  assert.ok(Object.values(
    (await call("mySubscription",{history:true},owner)).activation)
    .every(v=>v===false));
  // Plano gravado antes da 4.0.1: products=0 e sem featured.
  const legacy = structuredClone(defaults.profissional);
  legacy.products = 0; delete legacy.featured; delete legacy.highlights;
  const legacyPremium = structuredClone(defaults.premium);
  legacyPremium.products = 0;
  data.shopSubscriptions = {revision:0,plans:{inicial:defaults.inicial,
    profissional:legacy,premium:legacyPremium}};
  const read = await call("mySubscription",{},owner);
  assert.equal(read.plans.inicial.products,30);
  assert.equal(read.plans.profissional.products,150);
  assert.equal(read.plans.premium.products,450);
  assert.equal(read.plans.profissional.featured,5);
  // Cliente antigo salva omitindo featured/products: preserva e normaliza.
  const {featured,highlights,products,...oldPlan} = legacy;
  await call("adminSavePlan",{revision:0,id:"profissional",reason:"Legado",
    plan:oldPlan});
  assert.equal(data.shopSubscriptions.plans.profissional.products,150);
  assert.equal(data.shopSubscriptions.plans.profissional.featured,5);
  // Exceção de destaques auditada; cliente antigo omitindo preserva.
  const grants = {uid:"store1",features:[],products:0,unlimited:false,
    staff:0,photos:0,featured:7,reason:"Parceria"};
  await call("adminPlanGrants",{...grants,revision:1});
  assert.equal(data.shopSubscriptions.grants.store1.featured,7);
  assert.equal(data.shopSubscriptions.history.r2.before,null);
  const {featured:omit,...oldGrants} = grants;
  await call("adminPlanGrants",{...oldGrants,revision:2,products:40});
  assert.equal(data.shopSubscriptions.grants.store1.featured,7);
  assert.equal(data.shopSubscriptions.history.r3.before.featured,7);
  const review = await call("myPlanReview",{},owner);
  assert.equal(review.current.quotas.featured.limit,10); // sem contrato: integral
  assert.equal(review.options.find(p=>p.id==="inicial").quotas.featured.limit,7);
  assert.equal(review.options.find(p=>p.id==="profissional").quotas.products.limit,150);
  assert.equal(review.options.find(p=>p.id==="premium").quotas.products.limit,450);
  await assert.rejects(call("adminPlanGrants",
    {...grants,revision:3,featured:501}),/Destaques/);
});

test("4.0.4 confirmação de mensalidade idempotente, parcial, estorno e visão do titular",async()=>{
  const {data,call,assign}=setup();
  await assign();
  data.shopSubscriptions.stores.store1.start=now-40*day;
  data.shopSubscriptions.stores.store1.trialEnd=now-40*day;
  const pay={uid:"store1",period:"2026-01",amount:1000,method:"pix",due:8,
    decisionId:"pay-1",reason:"Pix conferido"};
  await assert.rejects(call("adminConfirmMonthlyPayment",{...pay,revision:1},owner),/administrador/);
  await call("adminConfirmMonthlyPayment",{...pay,revision:1});
  await call("adminConfirmMonthlyPayment",{...pay,revision:2});
  let mine=await call("mySubscription",{},owner);
  assert.equal(mine.current.monthly.received,1000);
  assert.equal(mine.current.monthly.expected,2990);
  assert.equal(mine.current.monthly.balance,1990);
  assert.equal(mine.current.monthly.payments.length,1);
  await call("adminConfirmMonthlyPayment",{...pay,amount:1990,decisionId:"pay-2",revision:3});
  mine=await call("mySubscription",{},owner);
  assert.equal(mine.current.monthly.status,"Valor conferido");
  await call("adminReverseMonthlyPayment",{uid:"store1",period:"2026-01",decisionId:"pay-2",reason:"Estorno",revision:4});
  await call("adminReverseMonthlyPayment",{uid:"store1",period:"2026-01",decisionId:"pay-2",reason:"Estorno",revision:5});
  mine=await call("mySubscription",{},owner);
  assert.equal(mine.current.monthly.received,1000);
  assert.equal(mine.current.monthly.payments.find(p=>p.id==="pay-2").reversed,true);
  assert.equal(mine.activation.billing,false);
});

test("4.0.6 dashboard administrativo comercial consolida estados, testes, mensalidade e taxa",async()=>{
  const {data,call,assign}=setup();
  await assign(); // store1 Profissional
  data.shopSubscriptions.stores.store1.start=now-40*day;
  data.shopSubscriptions.stores.store1.trialEnd=now-40*day;
  // store2 em teste vencendo em 3 dias, sem contrato
  data.storefronts.store2.commercialTrial={start:now-27*day,trialEnd:now+3*day};
  // mensalidade de janeiro em atraso na simulação (venceu dia 8, hoje dia 10)
  data.shopSubscriptions.records={"2026-01":{store1:{due:8,tokens:0,received:1000,grace:0,expected:2990}}};
  // taxa semanal ativa com fatura vencida e uma paga no mês
  data.expressWeeklyFees={store1:{revision:1,enabled:true,
    windows:{w:{start:now-60*day,weekday:1}},
    rows:{a:{code:"A",completed:now-20*day,origin:"Delivery",due:"2025-12-29",cents:100},
          b:{code:"B",completed:now-5*day,origin:"Delivery",due:"2026-01-05",cents:100}},
    payments:{"2026-01-05":{status:"paid",at:now-4*day}}}};
  const before=structuredClone(data);
  const report=await call("adminSubscriptions");
  const d=report.dashboard;
  assert.equal(d.stores,2);
  assert.equal(d.approved,2);
  assert.deepEqual(d.byPlan,[{id:"profissional",name:"Profissional",count:1}]);
  assert.equal(d.byState.find(s=>s.id==="teste").count,1);
  assert.equal(d.byState.find(s=>s.id==="profissional").count,1);
  assert.equal(d.trials.active,1);
  assert.equal(d.trials.expiring7,1);
  assert.equal(d.trials.awaitingChoice,0);
  assert.equal(d.monthly.expected,2990);
  assert.equal(d.monthly.received,1000);
  assert.equal(d.monthly.balance,1990);
  assert.equal(d.monthly.attention,1);
  assert.equal(d.weekly.enabled,1);
  assert.equal(d.weekly.active,1);
  assert.equal(d.weekly.overdueCents,100);
  assert.equal(d.weekly.dueCents,100);
  assert.equal(d.weekly.paidMonthCents,100);
  assert.equal(d.weekly.deliveries,2);
  assert.equal(d.conditions.founderLimit,5);
  const att1=d.attention.find(s=>s.uid==="store1");
  assert.ok(att1.reasons.some(r=>/Mensalidade/.test(r)));
  assert.ok(att1.reasons.some(r=>/Taxa semanal vencida/.test(r)));
  const att2=d.attention.find(s=>s.uid==="store2");
  assert.ok(att2.reasons.some(r=>/Teste termina em 3 dias/.test(r)));
  // somente leitura: nada gravado, cobrança desligada
  assert.deepEqual(data,before);
  assert.equal(report.activation.billing,false);
  await assert.rejects(call("adminSubscriptions",{},owner),/administrador/);
});

test("4.0.11 Meu plano deriva plano efetivo, limites, recursos e próximo passo",async()=>{
  const {data,call,assign}=setup();
  // Sem adesão: acesso integral preservado, nada cobrado.
  let mine=await call("mySubscription",{},owner);
  assert.equal(mine.myPlan.name,"Acesso integral");
  assert.equal(mine.myPlan.limits.products,null);
  assert.equal(mine.myPlan.features.length,25);
  assert.equal(mine.myPlan.nextStep.id,"sem-adesao");
  assert.equal(mine.myPlan.billing,false);
  assert.equal(mine.myPlan.commission,0);
  // Profissional com exceção individual de destaques e recurso extra.
  await assign();
  await call("adminPlanGrants",{revision:1,uid:"store1",reason:"Parceria",
    features:["campaigns"],products:0,unlimited:false,staff:0,photos:0,featured:7});
  mine=await call("mySubscription",{},owner);
  assert.equal(mine.myPlan.planId,"profissional");
  assert.equal(mine.myPlan.support,"Preferencial");
  assert.deepEqual([mine.myPlan.limits.products,mine.myPlan.limits.photos,
    mine.myPlan.limits.staff,mine.myPlan.limits.featured,mine.myPlan.limits.aiQuota],
    [150,3,3,7,30]);
  assert.ok(mine.myPlan.features.includes("campaigns"));
  assert.deepEqual(mine.myPlan.grants,["campaigns"]);
  assert.equal(mine.myPlan.nextStep.id,"em-dia");
  // Mensalidade em aberto na simulação vira o próximo passo, sem cobrança.
  data.shopSubscriptions.records={"2026-01":{store1:{due:8,tokens:0,received:0,grace:0,expected:2990}}};
  mine=await call("mySubscription",{},owner);
  assert.equal(mine.myPlan.nextStep.id,"mensalidade");
  assert.equal(mine.activation.billing,false);
  // Teste vencido aguardando escolha: efetivo Inicial e passo de escolher.
  data.shopSubscriptions.stores.store1={commercialDemo:true,planId:"profissional",
    plan:defaults.profissional,start:now-31*day,trialEnd:now-day};
  mine=await call("mySubscription",{},owner);
  assert.equal(mine.current.phase,"Aguardando escolha");
  assert.equal(mine.myPlan.planId,"inicial");
  assert.equal(mine.myPlan.limits.products,30);
  assert.equal(mine.myPlan.nextStep.id,"escolher-plano");
  // Somente leitura: consultar Meu plano não grava nada.
  const before=structuredClone(data);
  await call("mySubscription",{},owner);
  assert.deepEqual(data,before);
});
