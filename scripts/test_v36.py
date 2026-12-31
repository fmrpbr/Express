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
 p.clock.set_fixed_time('2026-12-22T16:30:00Z')
 p.goto('http://localhost/loja/')
 click('#shop-open-demo')
 assert p.locator('#demo-banner').is_visible()
 click('#tab-lojista')
 p.wait_for_timeout(400)
 p.evaluate("setDashSection('loja')")
 p.select_option('[name=accent]','ocean')
 p.evaluate("""()=>{dash.store.accent="ocean";dash.categories=[{id:"cat",name:"Itens",active:true}];dash.products=[{id:"p1",name:"Item",categoryId:"cat",priceCents:200}];dash.products[0].gallery=['https://example.invalid/a','https://example.invalid/b'];syncCustomerPreview()}""")
 click('[data-action=view-customer]')
 click('[data-photos]')
 assert p.locator('.product-photos span').inner_text()=="1 de 2"
 p.keyboard.press('ArrowRight')
 assert p.locator('.product-photos span').inner_text()=="2 de 2"
 for w,h in sizes:
  p.set_viewport_size(dict(width=w,height=h))
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
 p.keyboard.press('Escape')
 p.locator('.product-photos').wait_for(state='detached')
 assert p.locator('#view-cliente.store-painted').count()
 p.goto('http://localhost/loja/vitrine/')
 p.wait_for_timeout(300)
 p.evaluate("""()=>{stores=['Beta','Alfa','Fechada'].map((name,i)=>({name,slug:name,link:'#',category:'Loja',spotlight:true,acceptingOrders:i<2,productCount:3})); render()}""")
 first=p.locator('#lista h3').first.inner_text()
 assert 'Destaque' in p.locator('#lista .card').first.inner_text()
 p.clock.set_fixed_time('2026-12-22T16:45:00Z')
 p.evaluate('render()')
 assert first!=p.locator('#lista h3').first.inner_text()
 p.select_option('#ordenar','nome')
 assert p.locator('#lista h3').first.inner_text()=='Alfa'
 p.fill('#busca','Beta')
 assert p.locator('#lista h3').first.inner_text()=='Beta'
 assert not errors,errors
 print("Galeria, cores, destaque, filtro e ordenação OK")
 b.close()
