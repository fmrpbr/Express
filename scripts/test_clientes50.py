"""Recursos do APK em navegador isolado. Só consulta catálogo público com --public."""
from pathlib import Path
import sys, shutil
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
base=Path(sys.argv[1]).resolve()
out=Path(sys.argv[2])
public="--public" in sys.argv
with sync_playwright() as w:
    browser=w.chromium.launch(executable_path=shutil.which("chromium"),args=["--no-sandbox"])
    page=browser.new_page(service_workers="block",locale="pt-BR",viewport={"width":390,"height":844})
    page.set_default_timeout(15000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def route(r):
        req=r.request
        u=urlsplit(req.url)
        f=(base/(u.path.lstrip("/") or "index.html")).resolve()
        if u.hostname=="localhost" and f.is_relative_to(base) and f.is_file():
            r.fulfill(path=str(f))
        elif u.hostname=="southamerica-east1-express-entregas-2-testes.cloudfunctions.net" and u.path=="/shop":
            headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"content-type, x-firebase-gmpid, x-firebase-client","Access-Control-Allow-Methods":"POST"}
            if req.method=="OPTIONS":
                return r.fulfill(status=204,headers=headers)
            payload=req.post_data_json["data"]
            if payload["action"] not in ("marketplace","getStorefront"):
                return r.abort()
            if public:
                return r.continue_()
            shop=dict(name="Loja local",slug="local",category="Mercado",acceptingOrders=True,products=[dict(id="a",name="Item",categoryId="cat",priceCents=1500,available=True)],categories=[dict(id="cat",name="Categoria")])
            result={"stores":[dict(shop,products="Item")]} if payload["action"]=="marketplace" else shop
            r.fulfill(json={"result":result},headers=headers)
        elif public and req.method=="GET" and req.resource_type=="image" and u.hostname in ["southamerica-east1-express-entregas-2-testes.cloudfunctions.net","firebasestorage.googleapis.com","storage.googleapis.com"]:
            r.continue_()
        else:
            r.abort()
    page.route("**/*",route)
    def widths():
        for width in [320,360,390,430,768,1366]:
            page.set_viewport_size({"width":width,"height":844})
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
        page.set_viewport_size({"width":390,"height":844})
    page.goto("https://localhost/")
    page.wait_for_selector("#lista .card")
    widths()
    print("Lojas",page.locator("#lista .card").count(),flush=True)
    if public: page.wait_for_function("Array.from(document.querySelectorAll('#lista img.logo')).slice(0,2).every(i=>i.complete && i.naturalWidth)")
    page.screenshot(path=str(out/"inicio.png"))
    page.click("#client-dispatch")
    page.wait_for_selector("#auth-email")
    widths()
    assert page.evaluate("window.__expressModuleReady")
    assert not page.is_visible("#admin-entry-button")
    page.screenshot(path=str(out/"avulsa.png"))
    page.click("[data-action=open-password-recovery]")
    page.wait_for_selector("#recovery-email")
    page.click("[data-action=recovery-back]")
    page.click("#login-screen .client-return")
    page.locator("#lista .card-main").first.click()
    page.wait_for_function("typeof mode!=='undefined' && mode==='real'")
    widths()
    if not public:
        page.locator("[data-add]").first.click()
        page.click("#cart-bar")
        page.wait_for_selector("#cart-items li")
        # Contrato do Firebase substituído exclusivamente no navegador local.
        fake="""const sdk=window.ExpressFirebase;
        const testUser={uid:'local'};
        function snap(path){
          const store={name:'Conta local',accessStatus:'approved',address:'Rua A',cityId:'aracruz'};
          const v=path==='profiles/stores/local'?store:null;
          return {exists:()=>v!==null,val:()=>v,key:'local',forEach:()=>false};
        }
        window.ExpressFirebase={...sdk,getAuth:()=>({currentUser:testUser}),
          getIdTokenResult:async()=>({claims:{}}),getDatabase:()=>({}),
          onAuthStateChanged:(_,fn)=>setTimeout(()=>fn(testUser),5),
          ref:(_,p)=>p,get:async p=>snap(p),query:p=>p,
          onValue:(p,fn)=>{setTimeout(()=>fn(snap(p)),1);return ()=>{}},
          httpsCallable:()=>async()=>({data:{}})};
        """
        page.route("**/vendor/firebase.bundle.js",lambda r:r.fulfill(content_type="application/javascript",
            body=(base/"vendor/firebase.bundle.js").read_text()+"\n;"+fake))
        page.goto("https://localhost/entregas.html")
        page.set_default_timeout(4500)
        page.locator('[data-open-sheet][data-sheet-mode=delivery]:visible').first.click()
        assert page.locator("#service-type-select").input_value()=="delivery"
        page.wait_for_selector("#mobile-order-form")
        print("Formulário de entrega com sessão local OK")
    assert not errors,errors
    print("Vitrine, acesso avulso, recuperação, retorno, loja e 6 larguras OK")
    browser.close()
