"""Read-only comparison of downloaded Firebase sources against pinned Git history."""
import csv, json, hashlib, subprocess, sys, zipfile
from pathlib import Path
from functools import lru_cache

BASE = '38d80de91e34ae66959e94fd57f34179b2e288c8'
def git(*args):
    return subprocess.check_output(['git', *args])

def digest(data):
    return hashlib.sha256(data.replace(b'\r\n', b'\n')).hexdigest()

@lru_cache(None)
def blob(obj):
    return digest(git('cat-file', 'blob', obj))

def operational(name):
    return '/' not in name and name.endswith(('.js','.cjs','.json'))

@lru_cache(None)
def history(folder):
    commits = git('rev-list',BASE,'--',folder).decode().splitlines()
    trees = {}
    for commit in [BASE,*commits]:
        files = {}
        for line in git('ls-tree',commit+':'+folder).decode().splitlines():
            info,name = line.split('\t')
            if operational(name):
                files[name] = blob(info.split()[-1])
        trees[commit] = files
    return trees

def audit(path):
    sources = {}
    record = {}
    with open('docs/INVENTARIO-FUNCOES.csv') as handle:
        inventory=list(csv.DictReader(handle))
    if len(set(row['funcao'] for row in inventory))!=36:
        raise ValueError('Verifique a lista de funções')
    for row in inventory:
        name = row['funcao']
        archive = path/(name+'.zip')
        if hashlib.sha256(archive.read_bytes()).hexdigest()!=row['sha256_zip']:
            raise ValueError('ZIP fora da referência: '+name)
        folder = 'functions-ihub' if name in ('ihubIntegration','ihubWebhook') else 'functions'
        with zipfile.ZipFile(archive) as z:
            sources[name] = {p:z.read(p).decode() for p in z.namelist() if operational(p)}
        files = {p:digest(data.encode()) for p,data in sources[name].items()}
        trees = history(folder)
        exact = next((rev for rev,tree in trees.items() if tree==files),None)
        if not exact:
            raise ValueError('Sem revisão completa para '+name)
        listing=''.join(p+' '+files[p]+'\n' for p in sorted(files))
        record[name] = dict(folder=folder,commit=exact,digest=hashlib.sha256(listing.encode()).hexdigest(),
                            count=len(files),region=row['regiao'])
    return record

if __name__=='__main__':
    print(json.dumps(audit(Path(sys.argv[1])),indent=2,sort_keys=True))
