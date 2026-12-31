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
 p.wait_for_timeout(500)
 p.evaluate("dash.categories=[{id:'cat',name:'Bebidas'}];setDashSection('catalogo')")
 click('[data-action=product-new]')
 form=p.locator('#product-editor')
 form.locator('input[name=name]').fill('Café')
 desc=form.locator('textarea[name=description]')
 desc.fill('200 ml; sem açúcar')
 click('[data-assist=descriptions] summary')
 click('[data-suggest]')
 p.wait_for_selector('[data-apply]')
 assert desc.input_value()=='200 ml; sem açúcar'
 desc.fill('300 ml')
 click('[data-apply]')
 assert desc.input_value()=='300 ml'
 click('[data-suggest]')
 click('[data-apply]')
 assert '300 ml' in desc.input_value()
 def check():
  for w,h in sizes:
   p.set_viewport_size(dict(width=w,height=h))
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
 check()
 p.evaluate("setDashSection('relatorios')")
 click('[data-assist=analysis] summary')
 click('[data-assist=analysis] [data-suggest]')
 p.wait_for_selector('[data-assist=analysis] [data-output]:not(:empty)')
 check()
 print(p.locator('[data-assist=analysis] [role=status]').inner_text())
 # O servidor real é substituído somente neste navegador isolado.
 p.evaluate('''()=>{dash.mode="real";callShop=async action=>{
   if(action!=="myPlanReview")throw Error("Ação inesperada");
   return {current:{features:["descriptions"]}}
 }}''')
 click('[data-assist=analysis] [data-suggest]')
 p.wait_for_selector('[data-assist=analysis] [role=status]:has-text("fora do plano")')
 assert not p.locator('[data-assist=analysis] [data-output]').inner_text()
 assert not errors,errors
 print('Descrição, edição concorrente, relatório e dez larguras OK')
 b.close()
