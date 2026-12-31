import { access, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const directories = {
  central: ['central'],
  entregas: [],
  delivery: ['loja', 'delivery'],
  admin: ['admin'],
};

export const appNames = Object.keys(directories);
export const appSources = new Set(['index.html', 'service-worker.js', ...Object.values(directories).flat()]);

export async function buildApp(name, out, source = 'www') {
  if (!appNames.includes(name)) throw Error('Escolha central, entregas, delivery ou admin.');
  await mkdir(out, { recursive: true });
  for (const directory of directories[name]) {
    const from = join(source, directory);
    await access(join(from, 'index.html'));
    const target = join(out, directory);
    await rm(target, { recursive: true, force: true });
    await cp(from, target, { recursive: true });
  }

  if (name === 'central') {
    const central = (await readFile(join(source, 'central/index.html'), 'utf8'))
      .replace('<meta name="robots" content="noindex, nofollow">',
        '<link rel="canonical" href="https://www.expressentregas.com.br/">')
      .replaceAll('./central-logica.js', './central/central-logica.js')
      .replaceAll('./central.js', './central/central.js')
      .replaceAll('../', './');
    if (!central.includes('Central do lojista') || central.includes('id="login-screen"')) {
      throw Error('Raiz do Hosting precisa ser a Central do lojista.');
    }
    await writeFile(join(out, 'index.html'), central);
  }

  if (name === 'entregas') {
    const panel = (await readFile(join(source, 'index.html'), 'utf8'))
      .replaceAll('"./', '"../').replaceAll("'./", "'../");
    if (/(?:href|src)="\.\//.test(panel) || !panel.includes('../vendor/firebase.bundle.js') ||
        !panel.includes('../icons/motoboy-192.png')) throw Error('Caminhos inválidos no painel Entregas.');
    const worker = (await readFile(join(source, 'service-worker.js'), 'utf8'))
      .replaceAll("'./index.html'", "'./entregas/index.html'");
    if (!worker.includes("'./entregas/index.html'")) throw Error('Shell do painel ausente.');
    await mkdir(join(out, 'entregas'), { recursive: true });
    await writeFile(join(out, 'entregas/index.html'), panel);
    await writeFile(join(out, 'service-worker.js'), worker);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await access('browser-dist/vendor/firebase.bundle.js').catch(() => {
    throw Error('Execute npm run build:browser para preparar os recursos compartilhados.');
  });
  await buildApp(process.argv[2], 'browser-dist');
}
