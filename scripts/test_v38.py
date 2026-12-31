from playwright.sync_api import sync_playwright
from pathlib import Path
import shutil
root=Path(__file__).resolve().parents[1]/'www'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=shutil.which('chromium'),args=['--no-sandbox'])
 c=b.new_context(service_workers='block',locale='pt-BR')
 p=c.new_page()
 errors=[]
 p.on('pageerror',lambda e: errors.append(e))
 p.set_default_timeout(3000)
 p.set_viewport_size({'width':390,'height':844})
 sizes=[(320,740),(360,780),(390,844),(430,900),(768,1024),(1024,930),(1150,720),(1280,720),(1366,660),(1440,960)]
 def click(q):p.locator(q).first.click()
 p.set_default_navigation_timeout(22000)
 def demo(r):
  from urllib.parse import urlparse
  u=urlparse(r.request.url)
  f=root/u.path.strip('/')
  if f.is_dir(): f=f/'index.html'
  if u.hostname=='localhost' and f.is_file(): r.fulfill(path=str(f))
  else: r.abort()
 c.route('**/*',demo)
 store=dict(slug='loja-teste',name='Loja de teste',link='/loja/?loja=loja-teste',acceptingOrders=True,
            products=[dict(id='item',name='Item',priceCents=1500,available=True)],categories=[])
 def shop(r):
  action=r.request.post_data_json['data']['action']
  data={'stores':[store]} if action=='marketplace' else store if action=='getStorefront' else {}
  r.fulfill(json={'result':data},headers={'Access-Control-Allow-Origin':'*'})
 c.route('**/shop',shop)
 c.add_init_script("window.EXPRESS_FIREBASE_CONFIG={apiKey:'local',projectId:'express-entregas-2-testes'}")
 c.route("**/vendor/firebase.bundle.js",lambda r:r.fulfill(content_type="application/javascript",body="window.ExpressFirebase={initializeApp:()=>({}),getFunctions:()=>({}),httpsCallable:()=>async body=>({data:(await (await fetch('/shop',{method:'POST',body:JSON.stringify({data:body})})).json()).result})}"))
 p.goto('http://localhost/loja/?loja=loja-teste')
 click('[data-add]')
 click('#cart-bar')
 key='express.delivery.bag.v1.loja-teste'
 assert not p.evaluate('k=>localStorage.getItem(k)',key)
 p.check('#remember-items')
 before=p.evaluate('k=>localStorage.getItem(k)',key)
 assert before
 v=c.new_page()
 v.set_default_timeout(7000)
 v.goto('http://localhost/loja/vitrine/')
 v.click('#saved-bags summary')
 for w,h in sizes:
  v.set_viewport_size(dict(width=w,height=h))
  assert v.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
 v.click('#saved-bags a')
 v.click('#resume-items')
 assert v.is_checked('#remember-items')
 assert v.evaluate('k=>localStorage.getItem(k)',key)==before
 v.go_back()
 v.click('#saved-bags summary')
 v.click('#saved-bags button')
 p.wait_for_function('!document.getElementById("remember-items").checked')
 assert not p.evaluate('k=>localStorage.getItem(k)',key)
 assert not errors,errors
 print('Consentimento, vitrine, recuperação, validade e descarte entre abas OK')
 b.close()
