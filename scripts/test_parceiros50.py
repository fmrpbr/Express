"""Teste isolado dos arquivos do APK. Bloqueia Firebase e toda rede externa."""
from pathlib import Path
import sys, shutil
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
base=Path(sys.argv[1]).resolve()
with sync_playwright() as w:
    b=w.chromium.launch(executable_path=shutil.which("chromium"),args=["--no-sandbox"])
    page=b.new_page(service_workers="block",locale="pt-BR",viewport={"width":390,"height":844})
    page.set_default_timeout(4500)
    def route(r):
        u=urlsplit(r.request.url)
        f=(base/(u.path.lstrip("/") or "index.html")).resolve()
        if u.hostname=="localhost" and f.is_relative_to(base) and f.is_file():
            r.fulfill(path=str(f))
        else:
            r.abort()
    page.route("**/*",route)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.route("**/native-push.bundle.js",lambda r:r.fulfill(content_type="application/javascript",body="""
      const hooks={};
      const addListener=async (k,f)=>{hooks[k]=f;return {remove(){delete hooks[k]}}};
      window.ExpressNativePush={
        PushNotifications:{addListener,register:async()=>hooks.registration({value:"isolated-token-for-local-test"}),
          checkPermissions:async()=>({receive:"granted"})},
        NotificationSettings:{addListener,bindOfferNotifications:async()=>{},
          prepare:async()=>({notificationSchema:"sound-v2",managedAlerts:true})}};
    """))
    page.goto("https://localhost/")
    page.wait_for_selector("#shop-login-email",timeout=13000)
    assert "Parceiros" in page.inner_text("#shop-login-heading")
    assert not page.is_visible("#shop-open-demo")
    for width in [320,360,390,430,768,1366]:
        page.set_viewport_size({"width":width,"height":844})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
    page.click("#shop-open-recovery")
    page.wait_for_selector("#shop-recovery-email")
    page.click("#shop-recovery-back")
    page.set_viewport_size({"width":390,"height":844})
    if len(sys.argv)>2:
        page.screenshot(path=sys.argv[2])
    await_panel="""async()=>{
      hideShopLogin();
      dash=demoDashState();
      dash.mode="real";dash.user={uid:"test"};
      initFirebase=()=>({auth:{currentUser:dash.user},functions:{}});
      window.ExpressFirebase={httpsCallable:(f,name)=>async payload=>{
        if(name==="notificationTools" && payload.target.platform==="android")return {data:{eventId:"test"}};
        if(name==="orderCommand")return {data:{notificationSchema:payload.input.notificationSchema}};
        throw Error("unexpected");
      }};
      setView(true);setDashSection("config");
      await nativePartner.session("test");
    }"""
    page.evaluate(await_panel)
    for action,text in [("enable","registrado"),("check","registrado"),("test","Teste solicitado"),("disable","desativados")]:
        page.click(f'[data-action="{action}-notifications"]')
        page.wait_for_selector(f'.push-check [role=status]:has-text("{text}")')
    assert not errors,errors
    print("Entrada, recuperação e seis larguras OK")
    b.close()
