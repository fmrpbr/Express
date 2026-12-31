import { validarEmuladores } from "./validar-emuladores.mjs";
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
validarEmuladores(process.env);
const require = createRequire(import.meta.url);
const env={...process.env};for(const name of Object.keys(env)) if(/proxy/i.test(name)) delete env[name];
const root=resolve('.');
const preview = process.argv.includes('--preview');
const phoneSuite = preview || process.argv.includes('--phone');
const browserRoot=resolve(root,'browser-dist');
for(const name of Object.keys(process.env)) if(/proxy/i.test(name)) delete process.env[name];
process.env.FUNCTIONS_EMULATOR = "true";
// Mesmo wrapper callable oficial, servido por TCP: evita Unix sockets do Functions Emulator.
const express = require('../functions/node_modules/express');
const callable = express();
callable.use(express.json());
callable.all('/demo-express-entregas-browser/southamerica-east1/orderCommand', require('../functions/index.js').orderCommand);
callable.all('/demo-express-entregas-browser/southamerica-east1/notificationTools', require('../functions/index.js').notificationTools);
if(phoneSuite) callable.all('/demo-express-entregas-browser/southamerica-east1/shop', require('../functions/index.js').shop);
const callableServer = callable.listen(5001, '127.0.0.1');
const server=createServer(async(req,res)=>{
  res.setHeader('Content-Security-Policy', "connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*");
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/www/firebase-config.js' || (phoneSuite && pathname==='/firebase-config.js')) {
    const source=(await readFile('www/firebase-config.example.js','utf8')).replaceAll('express-entregas-2-testes', 'demo-express-entregas-browser').replace('vapidPublicKey: ""','useEmulators: true, vapidPublicKey: ""');
    res.setHeader('Content-Type','application/javascript');res.end(source);return;
  }
  if(pathname.startsWith('/rastreio/')) {
    const policy=JSON.parse(await readFile('firebase.json','utf8')).hosting.headers[0].headers;
    for(const header of policy) res.setHeader(header.key,header.value.replace(/connect-src [^;]+/, "connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*"));
    const name=pathname.endsWith('/')?'index.html':pathname.split('/').pop();
    if(!['index.html','app.js','style.css'].includes(name)){res.writeHead(404).end();return;}
    let source=await readFile('public-tracking/rastreio/'+name,'utf8');
    if(name==='app.js') source=source.replaceAll('express-entregas-2-testes','demo-express-entregas-browser');
    res.setHeader('Content-Type',name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html');res.end(source);return;
  }
  if (phoneSuite && pathname === '/loja/vitrine/vitrine.js') {
    const js = await readFile(resolve(browserRoot, 'loja/vitrine/vitrine.js'), 'utf8');
    res.setHeader('Content-Type', 'application/javascript');
    res.end(js.replace('https://southamerica-east1-express-entregas-2-testes.cloudfunctions.net/shop',
      'http://127.0.0.1:5001/demo-express-entregas-browser/southamerica-east1/shop'));
    return;
  }
  if (preview && pathname.startsWith('/www/')) {
    res.writeHead(404).end();
    return;
  }
  const staticRoot=phoneSuite&&!pathname.startsWith('/www/')?browserRoot:root;
  const file=resolve(staticRoot,'.'+pathname+(pathname.endsWith('/')?'index.html':''));
  if(!file.startsWith(staticRoot+'/')){res.writeHead(403).end();return;}
  try{res.setHeader('Content-Type',({'.js':'application/javascript','.html':'text/html','.png':'image/png','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.webp':'image/webp','.webmanifest':'application/manifest+json'})[extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404).end();}
});
server.listen(8080,'127.0.0.1',()=>{
  if (preview) {
    console.log('Express 4.0 em http://127.0.0.1:8080/ com Auth e Database locais.');
    return;
  }
  const child=spawn(process.execPath,['node_modules/@playwright/test/cli.js','test',...(phoneSuite?['--config','playwright.phone.config.cjs']:[])],{stdio:'inherit',env});
  child.on('exit',code=>{server.close();callableServer.close();process.exit(code||0);});
});
