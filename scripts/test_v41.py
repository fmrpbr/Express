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
 import json,subprocess
 data=json.loads(subprocess.check_output(['node','-e',"""
 const {subscriptions}=require('./functions/shop-subscriptions');
 const api=subscriptions({clock:()=>Date.UTC(2026,0,12),requireAdmin:()=>{},fail:ok=>{if(!ok)throw Error()},ceiling:500,approvedStore:async()=>({uid:'test'}),
 read:async path=>path==='shopSubscriptions'?{records:{'2026-01':{test:{due:8,expected:2990,received:1000,grace:2}}}}:
 path==='storefronts'?{test:{name:'Loja'}}:path==='shopSubscriptions/records/2026-01/test'?{due:8,expected:2990,received:1000,grace:2}:path==='catalogs/test/products'?Object.fromEntries(Array.from({length:31},(_,i)=>[i,{name:String(i)}])):null});
 Promise.all(['mySubscription','myPlanReview','adminSubscriptions'].map(a=>api({},a)).concat(api({},'mySubscription',{history:true}))).then(d=>console.log(JSON.stringify(d)));
 """],cwd=root.parent))
 p.evaluate("""([plans,review,admin,history])=>{
 dash.mode="real";dash.isAdmin=false;
 callShop=async (a,i)=>{if(a==="mySubscription")return i.history?history:plans;if(a==="myPlanReview")return review;throw Error(a)};
 renderDashNav();setDashSection("assinaturas")
 }""",data)
 click('#sub-compare summary')
 box=p.locator('#sub-compare')
 left,right=box.locator('select').all()
 assert '29,90 a mais' in box.inner_text()
 right.select_option('premium')
 assert '49,90 a mais' in box.inner_text()
 assert 'Entram (18)' in box.inner_text()
 for w,h in sizes:
  p.set_viewport_size(dict(width=w,height=h))
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
 left.select_option('premium')
 assert 'diferentes' in box.inner_text()
 right.select_option('profissional')
 assert '20,00 a menos' in box.inner_text()
 assert 'Saem (8)' in box.inner_text()
 click('#sub-history summary')
 p.wait_for_selector("#sub-history div:has-text('19,90')")
 assert '19,90' in p.locator('#sub-history').inner_text()
 click('#plan-review summary')
 p.select_option('#compare-plan','inicial')
 assert '1 acima' in p.locator('.plan-result').inner_text()
 p.evaluate('''admin=>{
   dash.isAdmin=true;
   callShop=async action=>{if(action!=="adminSubscriptions")throw Error(action);return admin};
   renderSection("assinaturas")
 }''',data[2])
 click('#sub-compare summary')
 assert '29,90 a mais' in box.inner_text()
 assert 'limite 5' in p.locator('[data-panel=assinaturas]').inner_text()
 click('summary:has-text("Conferência mensal")')
 assert 'Em atraso na simulação' in p.locator('.sub-due').first.inner_text()
 click('.sub-due')
 assert p.locator('input[name=grace]').input_value()=='2'
 for w,h in sizes:
  p.set_viewport_size(dict(width=w,height=h))
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
 assert not errors,errors
 print('Comparação 3 planos, 31 produtos, dez larguras OK')
 b.close()
