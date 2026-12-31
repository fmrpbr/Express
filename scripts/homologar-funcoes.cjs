// Contratos locais das funções com diferenças de dependências. Requer emulador RTDB.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {tmpdir} = require('node:os')
const {createServer} = require('node:http')
const manifest = require('../docs/fontes-firebase.json')
const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST
assert.match(host||'',/^(127\.0\.0\.1|localhost):\d+$/)
const target = fs.readFileSync('docs/RECONCILIACAO.csv','utf8').split('\n')
  .filter(row=>row.includes(',dependências alteradas,')).map(row=>row.split(',')[0])
assert.equal(target.length,30)
assert.ok(target.includes('shop'))

async function exercise(folder,names){
  const fn=require(path.resolve(folder,'index.js'))
  const admin=require('../functions/node_modules/firebase-admin')
  const db=admin.database()
  const results={}
  const event={params:{jobId:'missing',orderId:'missing',alertId:'missing',storeUid:'store',sourceKey:'missing'},
    time:new Date().toISOString(),data:{before:{val:()=>({})},after:{val:()=>({})},val:()=>({expiresAt:1})}}
  const methods={mercadoPagoWebhook:405,declineAndroidOffer:405,publicStoreLogo:405,
    publicArrivalPreference:405,publicDeliveryRoute:405,shopImage:405}
  try{
    assert.equal((await db.ref().get()).exists(),false)
    for(const name of names){
      const f=fn[name]
      assert.equal(typeof f,'function',name)
      if(methods[name]){
        const app=require('../functions/node_modules/express')()
        app.use(require('../functions/node_modules/express').json(),f)
        const server=createServer(app)
        await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
        try{
          const r=await fetch('http://127.0.0.1:'+server.address().port+'/',{
            method:'PUT',signal:AbortSignal.timeout(5000),redirect:'error'})
          assert.equal(r.status,methods[name],name)
          const post={declineAndroidOffer:400,publicArrivalPreference:400,publicStoreLogo:404,
            shopImage:404,publicDeliveryRoute:200,mercadoPagoWebhook:200}
          const second=await fetch('http://127.0.0.1:'+server.address().port+'/',{
            method:name==='shopImage'?'GET':'POST',signal:AbortSignal.timeout(5000),
            ...(name==='shopImage'?{}:{headers:{'Content-Type':'application/json'},body:'{}'})})
          assert.equal(second.status,post[name],name)
          results[name]=[r.status,second.status]
        }finally{server.close()}
      }else if(name.startsWith('on')||['expireShopOrders','pollAnotaOrders','processPushReminders'].includes(name)){
        await f.run(event)
        results[name]='sem trabalho'
      }else{
        await assert.rejects(async()=>f.run({data:{},auth:null}),e=>{
          results[name]=e.code
          assert.ok(['unauthenticated','permission-denied','invalid-argument'].includes(e.code),name+': '+e.code)
          return true
        },name)
      }
    }
    assert.equal((await db.ref().get()).exists(),false)
    if(names.includes('onAlertCreated')){
      const now=Date.now()
      await db.ref().update({
        'profiles/stores/loja':{accessStatus:'approved'},
        'profiles/couriers/entregador':{accessStatus:'approved'},
        'alerts/qa':{senderId:'loja',createdAt:now,expiresAt:now+60000,message:'texto privado'},
      })
      const trigger=()=>fn.onAlertCreated.run({params:{alertId:'qa'}})
      await trigger()
      const first=(await db.ref('pushUpdates/alert_qa').get()).val()
      assert.deepEqual(first.recipients,['entregador'])
      assert.equal(first.action,'operational-alert')
      assert(!JSON.stringify(first).includes('texto privado'))
      await trigger()
      assert.deepEqual((await db.ref('pushUpdates/alert_qa').get()).val(),first)
      await db.ref().update({'profiles/stores/loja':null,'profiles/couriers/entregador':null,
        'alerts/qa':null,'pushUpdates/alert_qa':null,'alertPushLimits/loja':null})
      results.onAlertCreated='alerta idempotente e privado'
    }
    if(names.includes('notificationTools')){
      await db.ref().update({'profiles/stores/loja':{accessStatus:'approved'},
        'profiles/couriers/entregador':{accessStatus:'approved'},
        'pushTestResults/loja/qa':{requestedAt:1,devices:{one:{platform:'android',status:'received'}}}})
      const query=uid=>fn.notificationTools.run({auth:{uid},data:{action:'status',eventId:'qa'}})
      assert.equal((await query('loja')).devices[0].status,'received')
      await assert.rejects(query('entregador'),{code:'not-found'})
      await db.ref().update({'profiles/stores/loja':null,'profiles/couriers/entregador':null,'pushTestResults/loja/qa':null})
      results.notificationTools='status isolado por conta'
    }
    assert.equal((await db.ref().get()).exists(),false)
    return results
  }finally{await Promise.all(admin.apps.map(a=>a.delete()))}
}
async function main(){
  const [folder,...names]=process.argv.slice(2)
  if(folder){
    const result=await exercise(folder,names)
    process.stdout.write('\nRESULT '+JSON.stringify(result)+'\n')
    return
  }
  const rules=await fetch("http://"+host+"/.settings/rules.json?ns=demo-express-entregas-check-default-rtdb",{
    method:"PUT",redirect:"error",headers:{Authorization:"Bearer owner","Content-Type":"application/json"},
    body:fs.readFileSync("database.rules.json")})
  assert.equal(rules.status,200)
  const root=fs.mkdtempSync(path.join(tmpdir(),'express-qa-'))
  const node=(...args)=>execFileSync(process.execPath,args,{encoding:'utf8',timeout:60000,
    env:{PATH:process.env.PATH,HOME:root,NODE_PATH:path.resolve('functions/node_modules'),
      GCLOUD_PROJECT:'demo-express-entregas-check',FUNCTIONS_EMULATOR:'true',FIREBASE_DATABASE_EMULATOR_HOST:host}})
  const check=(dir,list)=>JSON.parse(node(__filename,dir,...list).split('RESULT ').at(-1))
  try{
    const baseline={}
    for(const commit of new Set(target.map(n=>manifest[n].commit))){
      const list=target.filter(n=>manifest[n].commit===commit)
      const dir=path.join(root,commit)
      node('scripts/verificar-funcoes.cjs','--recuperar',list[0],dir)
      Object.assign(baseline,check(dir,list))
    }
    const current=check('functions',target)
    assert.deepEqual(current,baseline)
    for(const name of target)console.log(name,current[name])
    console.log(target.length, 'contratos comparados com as revisões de origem')
  }finally{fs.rmSync(root,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
