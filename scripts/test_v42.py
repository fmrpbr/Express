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
 p.evaluate("""()=>{
 dash.mode="real";dash.isAdmin=true;dash.section="aprovacoes";
 dash.adminStores=["a","b","c"].map((storeUid,i)=>({storeUid,name:storeUid,approvalStatus:i===2?"blocked":"approved"}));
 const panel=dashPanel("aprovacoes");
 document.querySelectorAll(".dash-section").forEach(el=>el.hidden=el!==panel);
 panel.innerHTML=operationsHtml();
 window.failB=true;
 callShop=async(a,i)=>{
   if(a!=="adminStoreSales"||i.storeUid==="c"||(i.storeUid==="b"&&failB))throw Error();
   return {accepted:1,orders:3,grossCents:1550,delivery:1,pickup:0,
    ops:{at:Date.now(),waiting:0,pendingPix:1,overdue:0,expired:0,cardRejected:2,readyDelivery:1,dispatched:0}};
 };
 }""")
 click('[data-action=ops-run]')
 summary=p.locator('[data-ops-summary]')
 assert '15,50' in summary.inner_text()
 assert 'falharam' in p.locator('.ops-report').inner_text()
 p.evaluate('window.failB=false')
 click('[data-action=ops-run]')
 assert '31,00' in summary.inner_text()
 assert 'falharam' not in p.locator('.ops-report').inner_text()
 assert summary.locator('strong').all_inner_texts()[1:]==['2 / 6','0','0','2','4','2','0']
 for w,h in sizes:
  p.set_viewport_size(dict(width=w,height=h))
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
 assert not errors,errors
 print('Resumo, falha, nova tentativa, exclusão de bloqueadas e dez larguras OK')
 b.close()
