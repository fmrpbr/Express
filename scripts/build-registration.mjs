import { access, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';

const documents = JSON.parse(await readFile('www/legal-release.json', 'utf8'));
for (const document of Object.values(documents)) {
  const text = (await readFile('www/' + document.path, 'utf8')).replace(/\r\n/g, '\n');
  if (createHash('sha256').update(text).digest('hex') !== document.sha256)
    throw Error('A versão do documento precisa acompanhar o texto publicado em ' + document.path);
}
const server = 'firebase/functions/operations/';
const fullSource = await access(server + 'domain.js').then(() => true, () => false);
if (fullSource) {
  const expected = JSON.parse(await readFile(server + 'legal-release.json', 'utf8'));
  if (JSON.stringify(documents) !== JSON.stringify(expected)) throw Error('Versões legais diferentes no site e no servidor.');
  await build({
    entryPoints: ['browser/simulation.js'], bundle: true, minify: true, outfile: 'www/vendor/simulation.bundle.js',
    alias: { 'node:crypto': './browser/simulation-crypto.js' }
  });
} else {
  await access('www/vendor/simulation.bundle.js');
}
const simulation = (await readFile('www/index.html', 'utf8'))
  .replace('<head>', '<head>\n<meta name="robots" content="noindex,nofollow">\n' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; media-src \'self\'; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">')
  .replace(/<script\b[^>]*\bsrc="\.\/(?:express-install\.js|firebase-config\.js|vendor\/native-push\.bundle\.js)"[^>]*><\/script>\r?\n/g, '')
  .replace('<script src="./vendor/firebase.bundle.js"></script>', '<script src="./vendor/simulation.bundle.js"></script>')
  .replace(/<link rel="manifest"[^>]+>\r?\n/, '');
if (!simulation.includes('./vendor/simulation.bundle.js') || simulation.includes('./vendor/firebase.bundle.js')) throw Error('Simulação sem isolamento do Firebase.');
await writeFile('www/simulacao.html', simulation);
