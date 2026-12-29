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
    page.goto("https://localhost/")
    page.wait_for_selector("#tab-register")
    assert page.evaluate("window.__expressLoginRole")== "courier"
    assert "Motoboy" in page.inner_text("#login-heading")
    page.click('[data-action=open-password-recovery]')
    page.wait_for_selector('#recovery-email')
    page.click('[data-action=recovery-back]')
    page.click("#tab-register")
    page.wait_for_selector("#registration-courier-vehicle")
    for width in [320,360,390,430,768]:
        page.set_viewport_size({"width":width,"height":840})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
        for selector in ["#login-role-tabs","#registration-store-fields","#admin-entry-button"]:
            assert not page.is_visible(selector),selector
    page.click("#tab-login")
    page.set_viewport_size({"width":390,"height":844})
    if len(sys.argv)>2:
        page.screenshot(path=sys.argv[2])
    print("Entrada, recuperação, cadastro exclusivo e cinco larguras OK")
    b.close()
