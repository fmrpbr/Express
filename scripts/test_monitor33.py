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
 sizes=[(320,740),(360,780),(390,844),(430,900),(768,1024),(1024,930),(1440,960)]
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
 p.clock.set_fixed_time('2026-12-22T16:30:00Z')
 p.goto('http://localhost/loja/')
 click('#shop-open-demo')
 assert p.locator('#demo-banner').is_visible()
 click('#tab-lojista')
 p.wait_for_timeout(400)
 p.evaluate("""()=>{
   setDashSection('pedidos');
   dash.mode='real';
   dash.statsAt=Date.now();
   ordersUpdatedAt=Date.now();
   window.savedOrders=dash.orders;
   callShop=async()=>({orders:savedOrders});
   renderPedidos();
   startOrderPolling();
 }""")
 assert p.locator('#order-sync .orders-live-dot').count()==1
 p.evaluate('ordersUpdatedAt-=45000;checkOrderSync()')
 assert 'sem atualização' in p.inner_text('#order-sync')
 for w,h in sizes:
  p.set_viewport_size(dict(width=w,height=h))
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
 p.evaluate("""async()=>{
   callShop=async()=>({});
   await refreshRealData(true);
 }""")
 assert p.evaluate('dash.offline && dash.orders===savedOrders && dash.orders.length>0')
 p.evaluate("""async()=>{
   callShop=async()=>({orders:[]});
   await refreshRealData(true);
 }""")
 assert p.evaluate('!dash.offline && !dash.orders.length')
 c.set_offline(True)
 p.wait_for_selector('#order-sync:has-text("Sem conexão")')
 c.set_offline(False)
 p.wait_for_selector('#order-sync .orders-live-dot')
 p.evaluate("""async()=>{
   callShop=()=>new Promise(resolve=>window.finishOld=resolve);
   const loading=loadRealDashboard({uid:'old'},true);
   dash=emptyRealDashState();
   dash.user={uid:'new'};
   finishOld({storefront:{name:'Old'}});
   await loading;
 }""")
 assert p.evaluate("dash.user.uid==='new' && dash.mode==='loading' && !dash.store.name")
 assert not errors,errors
 print('7 larguras, atraso, lista inválida, reconexão e troca de sessão OK')
 b.close()
