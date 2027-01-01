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
    // Raiz = vitrine Express Delivery (Fabio, 2027-01-01): quem digita o
    // domínio cai nas lojas (200, sem redirect). Login tem rota própria
    // /entrar/ (mesma Central atual; novo layout aguarda aprovação) e
    // /central/ continua funcionando. /loja/vitrine/ redireciona 301
    // para a raiz no Hosting (build-browser-phone).
    const vitrine = await readFile(join(source, 'loja/vitrine/index.html'), 'utf8');
    if (!vitrine.includes('Express Delivery') ||
        !vitrine.includes('href="https://www.expressentregas.com.br/"') ||
        vitrine.includes('id="central-login"') ||
        vitrine.includes('id="login-screen"')) {
      throw Error('Raiz do Hosting precisa ser a vitrine do Express Delivery.');
    }
    await writeFile(join(out, 'index.html'), vitrine);
    const entrar = (await readFile(join(source, 'central/index.html'), 'utf8'))
      .replaceAll('./central-logica.js', '../central/central-logica.js')
      .replaceAll('./central.js', '../central/central.js');
    if (!entrar.includes('id="central-login"')) {
      throw Error('Rota /entrar/ precisa ser o login atual da Central.');
    }
    await mkdir(join(out, 'entrar'), { recursive: true });
    await writeFile(join(out, 'entrar/index.html'), entrar);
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
