import {readFile,writeFile,unlink} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
const config=JSON.parse(await readFile('firebase.json','utf8'));config.database.rules='browser/database.rules.json';delete config.hosting;
const preview = process.argv.includes('--preview');
const configPath = preview ? 'firebase.preview-test.json' : 'firebase.phone-test.json';
const command = preview ? 'node scripts/browser-tests.mjs --preview'
  : 'node --test tests/firebase-rules/browser-customers.test.mjs && node scripts/browser-tests.mjs --phone';
await writeFile(configPath,JSON.stringify(config));
const env={...process.env};for(const k of Object.keys(env))if(/proxy/i.test(k))delete env[k];
try{
 const r=spawnSync(process.execPath,['tests/firebase-rules/node_modules/firebase-tools/lib/bin/firebase.js','emulators:exec','--config',configPath,'--project','demo-express-entregas-browser','--only','auth,database',command],{stdio:'inherit',env,timeout:preview ? 0 : 240000});
 process.exitCode=r.status??1;
}finally{await unlink(configPath);}
