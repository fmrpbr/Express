// Static, conservative comparison. Never loads the archived handlers.
const ts = require('typescript')
const {execFileSync} = require('node:child_process')
const {readFileSync, mkdirSync, writeFileSync} = require('node:fs')
const {createHash} = require('node:crypto')
const assert = require('node:assert/strict')
const {posix} = require('node:path')
const manifest = require('../docs/fontes-firebase.json')
const hash = b => createHash('sha256').update(b).digest('hex')
const git = (...args) => execFileSync('git',args,{encoding:'utf8',maxBuffer:4000000})
const trees=new Map()
function source(rev,folder){
  const key=rev+':'+folder
  if(trees.has(key))return trees.get(key)
  const names=git('ls-tree','--name-only',key).trim().split('\n').filter(n=>/\.(js|cjs|json)$/.test(n))
  const files=new Map(names.map(n=>[n,(rev==='HEAD'?readFileSync(folder+'/'+n,'utf8'):git('show',key+'/'+n)).replaceAll('\r\n','\n')]))
  const digest=hash(names.sort().map(n=>n+' '+hash(files.get(n))+'\n').join(''))
  const ast=ts.createSourceFile('index.js',files.get('index.js'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
  assert.equal(ast.parseDiagnostics.length,0)
  const declarations=new Map(),entries=new Map(),globals=[]
  for(const s of ast.statements){
    if(ts.isFunctionDeclaration(s))declarations.set(s.name.text,s)
    else if(ts.isVariableStatement(s)){
      for(const d of s.declarationList.declarations){
        if(ts.isIdentifier(d.name))declarations.set(d.name.text,d)
        else for(const e of d.name.elements)declarations.set(e.name.text,d)
      }
    }else if(/^exports\.\w+\s*=/.test(s.getText()))entries.set(s.expression.left.name.text,s)
    else if(!s.getText().includes('exports.'))globals.push(s)
  }
  const tree={files,digest,entries,declarations,globals}
  trees.set(key,tree)
  return tree
}
function dependencyMap(tree,name){
  const root=tree.entries.get(name)
  assert(root,'Função ausente: '+name)
  const pending=new Set([root,...tree.globals]),deps=new Map()
  function visit(node){
    if(ts.isIdentifier(node)&&tree.declarations.has(node.text))pending.add(tree.declarations.get(node.text))
    ts.forEachChild(node,visit)
  }
  function modules(text,parent){
    for(const [,spec] of text.matchAll(/\brequire\(\s*["'](\.[^"']+)["']\s*\)/g)){
      const path=posix.join(posix.dirname(parent),spec)
      const key=tree.files.has(path)?path:path+'.js'
      if(deps.has(key))continue
      assert(tree.files.has(key),'Dependência local não resolvida: '+key)
      const code=tree.files.get(key)
      deps.set(key,hash(code))
      modules(code,key)
    }
  }
  for(const node of pending){visit(node);modules(node.getText(),'index.js')}
  deps.set('index.js',hash([...pending].map(n=>n.getText()).sort().join('\n')))
  const pkg=JSON.parse(tree.files.get('package.json'))
  delete pkg.scripts
  deps.set('package.json',hash(JSON.stringify(pkg)))
  deps.set('package-lock.json',hash(tree.files.get('package-lock.json')))
  return deps
}
const [action,selected,destination] = process.argv.slice(2)
if(action){
  assert.equal(action,'--recuperar')
  assert(Object.hasOwn(manifest,selected) && destination,'Informe a função e uma pasta nova')
  const info=manifest[selected]
  const old=source(info.commit,info.folder)
  assert.equal(old.digest,info.digest)
  assert.equal(old.files.size,info.count)
  mkdirSync(destination,{mode:0o700})
  for(const [file,data] of old.files){
    writeFileSync(require('node:path').join(destination,file),data,{flag:'wx',mode:0o600})
  }
  console.log(selected,info.commit,old.files.size)
  process.exit(0)
}
const lines=['funcao,regiao,commit,pasta,arquivos,comparacao,modulos_divergentes']
for(const [name,info] of Object.entries(manifest)){
  const old=source(info.commit,info.folder),cur=source('HEAD',info.folder)
  assert.equal(old.digest,info.digest,name)
  assert.equal(old.files.size,info.count,name)
  const a=dependencyMap(old,name),b=dependencyMap(cur,name)
  const diff=[...new Set([...a.keys(),...b.keys()])].filter(k=>a.get(k)!==b.get(k)).sort()
  const result=old.digest===cur.digest?'pacote igual':old.entries.get(name).getText()!==cur.entries.get(name).getText()?'entrada alterada':diff.length?'dependências alteradas':'sem diferença no recorte'
  lines.push([name,info.region,info.commit,info.folder,info.count,result,diff.join(' ')].join(','))
}
assert.equal(lines.length,37)
process.stdout.write(lines.join('\n')+'\n')
