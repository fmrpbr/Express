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
 def nav(n):
  q=f'#dash-nav [data-section="{n}"]'
  if p.locator(q).count(): click(q)
  else:
   click('#dash-nav [data-section="mais"]')
   click(f'#more-menu [data-section="{n}"]')
 p.evaluate("()=>{setDashSection('pix');renderPix()}")
 assert not p.locator('[data-form=direct-start]').count()
 p.evaluate("()=>{dash.pixSecurity=true;renderPix()}")
 click('[data-panel=pix] details:has([data-form=direct-start]) summary')
 for w,h in sizes:
  p.set_viewport_size(dict(width=w,height=h))
  assert p.locator('[name=debito-enabled]').is_visible()
  assert p.locator("[name=debito-enabled]").is_disabled()
  assert p.locator('[data-form=direct-start]').is_visible()
  assert not p.locator('[data-form=direct-confirm]').is_visible()
  assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"),w
  print(w,'OK')
 assert p.evaluate("""()=>{const qr=qrcode(0,"M");qr.addData("TESTE");qr.make();return qr.createDataURL().startsWith("data:image/")}""")
 assert not errors,errors
 b.close()
