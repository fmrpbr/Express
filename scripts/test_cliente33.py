from playwright.sync_api import sync_playwright
from pathlib import Path
import shutil
root=Path(__file__).resolve().parents[1]/'www'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=shutil.which('chromium'),args=['--no-sandbox'])
 c=b.new_context(service_workers='block',locale='pt-BR')
 p=c.new_page()
 errors=[]
 p.on('pageerror',lambda e:errors.append(e))
 p.set_default_timeout(3000)
 p.set_viewport_size({'width':390,'height':844})
 sizes=[(320,740),(360,780),(390,844),(430,900),(768,1024),(1024,930),(1440,960)]
 def click(q):p.locator(q).first.click()
 p.set_default_navigation_timeout(22000)
 def demo(r):
  from urllib.parse import urlparse
  u=urlparse(r.request.url)
  f=root/u.path.strip('/')
  if f.is_dir(): f=f/'index.html'
  if u.hostname=='www.expressentregas.com.br' and f.is_file(): r.fulfill(path=str(f))
  else: r.abort()
 c.route('**/*',demo)
 p.clock.set_fixed_time('2026-12-22T16:30:00Z')
 p.goto('https://www.expressentregas.com.br/loja/vitrine/')
 def check(name):
  for w,h in sizes:
   p.set_viewport_size(dict(width=w,height=h))
   p.wait_for_timeout(45)
   assert p.evaluate("document.documentElement.scrollWidth <= innerWidth"), (name,w)
  print(name)
  p.set_viewport_size(dict(width=390,height=844))


 p.evaluate("""()=>{
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>window.copied=t}});
   deviceTokens=()=>[{slug:"a"},{slug:"b"}];
   localStorage.setItem(FAV_KEY,'["a"]');
   callShop=async(action,{slug})=>{
    if (slug==='b'&&!window.onlineTest) throw Error('offline');
    return {store:{name:slug==='a'?'Café local':'Mercado local'},profile:{phone:'000',orders:[{code:slug==='a'?'EXP-001':'EXP-002',createdAt:slug==='a'?1700000000000:1800000000000,items:[{qty:2,name:slug==='a'?'Açaí':'Pão'}]}]}};
   };
   showView('pedidos');
 }""")
 p.wait_for_selector('#history-retry')
 p.evaluate('window.onlineTest=true')
 click('#history-retry')
 p.wait_for_selector('#history-warning',state='hidden')
 assert p.locator('#pedidos-lista h3').first.inner_text()=='Mercado local'
 check('historico')
 for term in ['acai','CAFE','exp-001']:
  p.fill('#history-query',term)
  assert p.locator('#pedidos-lista article:visible').count()==1
 click('[data-copy-items]:visible')
 assert p.evaluate('window.copied')=='2× Açaí'
 p.fill('#history-query','pao')
 click('#history-fav')
 assert not p.locator('#pedidos-lista article:visible').count()
 click('#history-reset')
 click('#history-fav')
 assert p.locator('#pedidos-lista article:visible h3').inner_text()=='Café local'
 check('favoritas')
 p.evaluate("""()=>{
  callShop=()=>new Promise(()=>{});
  const cards=document.querySelectorAll('#pedidos-lista [data-track]');
  cards[0].click(); cards[1].click();
 }""")
 assert 'Consulta pausada' in p.locator('#pedidos-lista .order-status').first.text_content()
 assert not errors,errors
 print('OK')
 b.close()
