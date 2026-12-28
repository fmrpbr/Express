"""Verifica a base publicada e prepara só os quatro arquivos revisados. Sem deploy."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

SITE = "https://www.expressentregas.com.br/loja/"
BASE = {
    "index.html": "",
    "vitrine/index.html": "vitrine/",
    "atendimento.js": "atendimento.js?v=1",
    "acompanhamento.js": "acompanhamento.js?v=1",
    "loja.js": "loja.js?v=marketing-admin-ops-push-alertas-journey-help-1",
    "loja-modo.js": "loja-modo.js?v=marketing-journey-help-1",
    "vitrine/vitrine.js": "vitrine/vitrine.js?v=dinheiro-mp-cartao-journey-help-1",
}
MODULES = ("atendimento.js", "acompanhamento.js")
PAGES = ("index.html", "vitrine/index.html")
ROOT = Path(__file__).resolve().parents[1]
MANIFEST = Path(__file__).with_name("delivery32.json")

def digest(content):
    return hashlib.sha256(content).hexdigest()

def public(path):
    return subprocess.check_output(["curl","-q","--fail","--silent","--show-error",
        "--max-time","20","--proto","=https",SITE+path])

def verify(files, expected):
    wrong = [name for name, value in expected.items() if digest(files[name]) != value]
    if wrong:
        raise SystemExit("Pare. Versão divergente em " + ", ".join(wrong))

def build(files):
    output = {name:(ROOT/"www/loja"/name).read_bytes() for name in MODULES}
    for name in PAGES:
        html = files[name]
        for module in MODULES:
            before = (module+"?v=1"+'"').encode()
            if html.count(before) != 1:
                raise SystemExit("Referência inesperada em "+name)
            html = html.replace(before,(module+"?v="+digest(output[module])[:12]+'"').encode())
        if name=="vitrine/index.html":
            duplicate = b'<script src="../loja-modo.js?v=journey1"></script>'
            if html.count(duplicate)!=1 or html.count(b'../loja-modo.js?')!=2:
                raise SystemExit("Verifique a ordem dos scripts da vitrine.")
            html = html.replace(duplicate,b"")
        output[name] = html
    return output

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage",type=Path,help="pasta loja do artefato completo em homologação")
    parser.add_argument("--output",type=Path,help="nova pasta para alterações e cópias de retorno")
    parser.add_argument("--published",type=Path,help="verifica o resultado público contra a pasta atualizar/loja")
    args = parser.parse_args()
    if args.published:
        if args.stage or args.output:
            parser.error("--published é uma verificação separada")
        expected = json.loads(MANIFEST.read_text())
        urls = BASE.copy()
        for name in MODULES + PAGES:
            expected[name] = digest((args.published/name).read_bytes())
            if name in MODULES:
                urls[name] = name+"?v="+expected[name][:12]
        verify({name:public(url) for name,url in urls.items()},expected)
        verify({"loja-modo.js":public("loja-modo.js?v=dinheiro-mp-cartao-1")},
               {"loja-modo.js":expected["loja-modo.js"]})
        print("Oito URLs públicas conferidas após publicação.")
        return
    if args.output and not args.stage:
        parser.error("--output exige --stage")
    expected = json.loads(MANIFEST.read_text())
    remote = {name:public(url) for name,url in BASE.items()}
    verify(remote,expected)
    for version in ("journey1","dinheiro-mp-cartao-1"):
        verify({"loja-modo.js":public("loja-modo.js?v="+version)},
               {"loja-modo.js":expected["loja-modo.js"]})
    print("Base pública conferida em 9 URLs.")
    if args.stage:
        verify({name:(args.stage/name).read_bytes() for name in BASE},expected)
        print("Sete arquivos da base de homologação conferidos.")
    if args.output:
        changes = build(remote)
        args.output.mkdir(exist_ok=False)
        for group,source in [("restaurar",remote),("atualizar",changes)]:
            for name in changes:
                target = args.output/group/"loja"/name
                target.parent.mkdir(parents=True,exist_ok=True)
                target.write_bytes(source[name])
        print("Quatro arquivos em cada pasta. Não publique estas pastas como sites.")
if __name__ == "__main__":
    main()
