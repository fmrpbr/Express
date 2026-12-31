import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
const html = readFileSync('www/index.html', 'utf8');
for (const [path,label] of [['cadastro','Conhecer a plataforma'],['download','Baixar aplicativo']]) {
  const publicLink = new RegExp('<a href="https://www[.]expressentregas[.]com[.]br/' + path + '/">(?:<span[^>]*>[^<]*</span>)?' + label + '</a>');
  if (!publicLink.test(html)) {
    throw new Error(`O link ${label} precisa abrir a página pública fora do aplicativo.`);
  }
}
execFileSync(process.execPath,['scripts/check-branding.mjs'],{stdio:'inherit'});
execFileSync(process.execPath,['--check','www/admin-dashboard.js']);
for(const script of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]);
for(const file of ['domain.js', 'logistics.js', 'return-scheduler.js', 'payments.js', 'tariffs.js', 'tariff-scheduler.js', 'commands.js', 'notifications.js', 'notification-tools.js', 'notification-policy.js', 'alert-notifications.js', 'index.js']) execFileSync(process.execPath, ['--check', 'functions/' + file]);
JSON.parse(readFileSync('database.rules.json', 'utf8'));
if(/onValue\(ref\(db, "orders"\)/.test(html)) throw new Error('Leitura global no cliente');
if(/(?:set|update|runTransaction)\(ref\(db, ["`]orders/.test(html)) throw new Error('Gravação direta de pedido');
console.log('Sintaxe, regras JSON e ausência de acessos globais de pedidos: OK');

const release=JSON.parse(readFileSync("release.json","utf8"));
if(!html.includes(`const APP_VERSION="${release.version}";`) || !html.includes(`Versão ${release.display_version ?? release.version}`))throw Error("Versões da interface divergentes");
if(!readFileSync("scripts/prepare-android.mjs","utf8").includes("release.version"))throw Error("Android sem versão compartilhada");
if(!readFileSync("scripts/service-worker.template.js","utf8").includes("./brand.css"))throw Error("Tema ausente do cache offline");
console.log("Versão compartilhada e tema offline: OK");

// Documentos legais: o cadastro confere o hash do arquivo publicado; se o
// arquivo mudar (ex.: ícone) sem atualizar legal-release.json, o aceite
// quebra em produção. Trava a divergência aqui.
import { createHash } from 'node:crypto';
const legalWeb = JSON.parse(readFileSync('www/legal-release.json', 'utf8'));
const legalServer = JSON.parse(readFileSync('functions/legal-release.json', 'utf8'));
if (JSON.stringify(legalWeb) !== JSON.stringify(legalServer)) throw Error('legal-release.json divergente entre www e functions');
for (const document of Object.values(legalWeb)) {
  const content = readFileSync('www/' + document.path, 'utf8').replace(/\r\n/g, '\n');
  const sha256 = createHash('sha256').update(content).digest('hex');
  if (sha256 !== document.sha256) throw Error(`Hash divergente em ${document.path}: atualize legal-release.json (www e functions)`);
}
console.log('Documentos legais e hashes do aceite: OK');
