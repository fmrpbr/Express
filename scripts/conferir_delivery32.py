"""Confere o artefato do Delivery com o espelho publicado e prepara uma mudança isolada."""
import argparse
import concurrent.futures
from pathlib import Path
import json
from delivery32 import digest, public, verify

MIRROR = json.loads(Path(__file__).with_name("delivery32-public.json").read_text())
PAGE = "vitrine/index.html"
DUPLICATE = b'<script src="../loja-modo.js?v=journey1"></script>\n'

def path_for(url):
    path = url.partition("?")[0]
    if not path or path.endswith("/"):
        path += "index.html"
    if Path(path).is_absolute() or ".." in Path(path).parts:
        raise ValueError("Caminho inválido")
    return path

def update(html):
    verify({"vitrine/":html},{"vitrine/":MIRROR["vitrine/"]})
    if html.count(DUPLICATE)!=1 or html.count(b"../loja-modo.js?")!=2:
        raise SystemExit("Ordem de scripts inesperada.")
    return html.replace(DUPLICATE,b"")

def check(folder, released=False, online=False):
    expected = MIRROR.copy()
    if released:
        expected.pop("loja-modo.js?v=journey1")
        expected["vitrine/"] = "233110b4d31113d74f16de8873351bd605677661dea815fac197c8eff63e75ca"
    files = {url:(folder/path_for(url)).read_bytes() for url in expected}
    verify(files,expected)
    if online:
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            verify(dict(zip(expected,pool.map(public,expected))),expected)
    return len(expected)

def prepare(folder,output):
    check(folder,online=True)
    previous = (folder/PAGE).read_bytes()
    changed = update(previous)
    output.mkdir(exist_ok=False)
    for group,content in [("restaurar",previous),("atualizar",changed)]:
        target = output/group/"loja"/PAGE
        target.parent.mkdir(parents=True)
        target.write_bytes(content)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("loja",type=Path,help="Diretório loja do artefato de Hosting")
    parser.add_argument("--atualizado",action="store_true",help="Compara a versão sem duplicação")
    parser.add_argument("--online",action="store_true",help="Compara também com o site público")
    parser.add_argument("--preparar",type=Path,help="Confere a base online e gera atualização e retorno em nova pasta")
    args = parser.parse_args()
    if args.preparar:
        if args.atualizado:
            parser.error("Use o artefato anterior ao preparar.")
        prepare(args.loja,args.preparar)
        print("Atualização e cópia de retorno geradas. Não publique as pastas como sites.")
    else:
        count = check(args.loja,args.atualizado,args.online)
        print(count,"referências conferidas", "localmente e no site" if args.online else "localmente")
if __name__=="__main__":
    main()
