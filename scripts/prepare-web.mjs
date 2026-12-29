import { mkdir, copyFile, readFile, writeFile, access, cp } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const {gerarIconesApps}=await import('./gerar-icones-apps.mjs');await gerarIconesApps();
const release=JSON.parse(await readFile('release.json','utf8'));
if(!/^\d+\.\d+\.\d+$/.test(release.version))throw Error('Versão inválida');
let html=await readFile('www/index.html','utf8');
html=html.replace(/const APP_VERSION="[0-9.]+";/,'const APP_VERSION="'+release.version+'";').replace(/Versão [0-9.]+(?: Beta)?/g,'Versão '+(release.display_version || release.version));
await writeFile('www/index.html',html);
const manifestPath = 'www/manifest.webmanifest';
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
manifest.description = manifest.description.replace(/Express Entregas [0-9.]+(?: Beta)?/, 'Express Entregas ' + (release.display_version || release.version));
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
await import('./build-registration.mjs');
await cp('marketing','www/cadastro',{recursive:true});
await mkdir('www/icons', { recursive: true });
for(const name of ['phone-customers.js','order-by-phone.js','notice-policy.js','web-notification-sound.js'])await copyFile('browser/'+name,'www/'+name);
await copyFile('browser/notification-policy.js', 'www/notification-policy.js');
await copyFile('functions/payments.js', 'www/payments.js');
await copyFile('functions/tariffs.js', 'www/tariffs.js');
try { await access('www/firebase-config.js'); } catch { await copyFile('www/firebase-config.example.js', 'www/firebase-config.js'); }
for (const size of [192, 512]) await copyFile(`icons/icon-${size}.png`, `www/icons/icon-${size}.png`);
const source = await readFile('www/index.html', 'utf8');
const hash = createHash('sha256').update(await readFile('browser/order-by-phone.js')).update(await readFile('browser/phone-customers.js')).update(await readFile('browser/notice-policy.js')).update(await readFile('browser/web-notification-sound.js')).update(source).update(await readFile('www/order-request.css')).update(await readFile('www/order-request.js')).update(await readFile('www/brand.css')).update(await readFile('www/store-dashboard.css')).update(await readFile('www/courier-workspace.css')).update(await readFile('www/admin-workspace.css')).update(await readFile('release.json')).update(await readFile('icons/icon-192.png')).update(await readFile('icons/icon-512.png')).update(await readFile('www/admin-dashboard.js')).update(await readFile('functions/tariffs.js')).update(await readFile('functions/payments.js')).update(await readFile('package-lock.json')).update(await readFile('firebase-entry.js')).update(await readFile('native-push-entry.js')).update(await readFile('browser/notification-policy.js')).update(await readFile('native/ExpressNotificationsPlugin.java')).update(await readFile('native/ExpressPrintPlugin.java')).update(await readFile('scripts/service-worker.template.js'));
const releaseAssets = ['login.css', 'login-motoboy.webp', 'login-logo-cinza.png', 'express_bell.mp3', 'support.css', 'support.js', 'express-routes.css', 'express-routes-ui.js', 'web-push-environment.js',
  'legal.css', 'legal-registration.js', 'registration-review.js', 'legal-release.json', 'termos/index.html', 'privacidade/index.html', 'privacidade/v1.0.html',
  'simulacao.html', 'vendor/simulation.bundle.js'];
for(const asset of releaseAssets)hash.update(await readFile('www/'+asset));
const version = hash.digest('hex').slice(0, 12);
const worker = (await readFile('scripts/service-worker.template.js', 'utf8')).replaceAll('__VERSION__', version);
await writeFile('www/service-worker.js', worker);
const rootShell = ['./index.html','./www/index.html','./www/brand.css','./www/store-dashboard.css','./www/courier-workspace.css','./www/admin-workspace.css','./www/phone-customers.js','./www/order-by-phone.js','./www/notice-policy.js','./www/web-notification-sound.js','./www/notification-policy.js','./www/payments.js','./www/tariffs.js','./www/admin-dashboard.js','./www/manifest.webmanifest','./www/icons/icon-192.png','./www/icons/icon-512.png','./www/vendor/firebase.bundle.js','./www/vendor/native-push.bundle.js'];
rootShell.push(...releaseAssets.map(asset => './www/'+asset));
await writeFile('service-worker.js', worker.replace(/^const APP_SHELL = \[[\s\S]*?\];/m, 'const APP_SHELL = ' + JSON.stringify(rootShell) + ';'));
