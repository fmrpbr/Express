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
 def nav(n):
  q=f'#dash-nav [data-section="{n}"]'
  if p.locator(q).count(): click(q)
  else:
   click('#dash-nav [data-section="mais"]')
   click(f'#more-menu [data-section="{n}"]')
 nav('pedidos')
 for w,h in sizes:
  p.set_viewport_size(dict(width=w,height=h))
  p.locator('[data-input=order-search]').fill("sem-resultado-xyz")
  for queue in ["urgent","dispatch","repasse"]:
   selector=f'.order-queues [data-filter="{queue}"]'
   click(selector)
   assert p.locator(selector).get_attribute('aria-pressed')=='true'
   assert not p.locator('[data-input=order-search]').input_value()
   assert p.locator('.desk-grid [data-ticket]').count()==int(p.locator(selector+' strong').inner_text())
   assert p.evaluate("""()=> document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll('.order-queues button,.order-results')].every(x=>x.scrollWidth<=x.clientWidth+1)""")
  click('[data-action=reset-orders]')
  assert p.locator('.orders-pill[data-filter=active]').get_attribute('aria-pressed')=='true'
  print(w,'OK')
 assert not errors,errors
 b.close()
