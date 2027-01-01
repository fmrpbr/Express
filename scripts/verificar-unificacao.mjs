import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const read = f => readFile(f,'utf8')
const config = JSON.parse(await read('firebase.browser.json')).hosting
assert.equal(config.site,'express-v2-web-fmrpbr')
const web = path => read(config.public + '/' + path)
const central = await web('index.html')
assert.match(central,/Express Delivery/)
assert.doesNotMatch(central,/id="login-screen"|id="central-login"/)
assert.match(await web('entrar/index.html'),/id="central-login"/)
assert.deepEqual(config.redirects,[
  {source:'/loja/vitrine/',destination:'/',type:301},
  {source:'/loja/vitrine',destination:'/',type:301},
])
assert.match(await web('entregas/index.html'),/id="login-screen"/)
for (const file of ['admin/index.html','central/index.html','loja/index.html','loja/vitrine/index.html','loja/equipe/index.html','cadastro/index.html','motoboys/index.html','download/index.html','rastreio/index.html']) {
  const html=await web(file)
  assert.doesNotMatch(html,/^(<<<<<<<|>>>>>>>)/m,file)
  for(const [,src] of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)){
    const url=new URL(src,'https://localhost/'+file)
    if(url.origin==='https://localhost')await web(url.pathname.slice(1))
  }
}
assert.match(await web('loja/vitrine/index.html'),/id="saved-bags"/)
assert.match(await web('loja/index.html'),/data-panel="mesas"/)
assert.match(await web('loja/equipe/index.html'),/mesas\.js/)
for(const [route,id] of [['/webhook/ifood','ihubWebhook'],['/rastreio/rota','publicDeliveryRoute']]){
  const rule=config.rewrites.find(r=>r.source===route)
  assert.equal(rule?.function?.functionId,id)
  assert.equal(rule.function.region,'southamerica-east1')
}
assert.deepEqual(JSON.parse(await read('www/legal-release.json')),JSON.parse(await read('functions/legal-release.json')))
console.log('Vitrine na raiz, login em /entrar/, Entregas, Delivery, administração, scripts, termos e integrações verificados.')
