"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const raiz = path.join(__dirname, "..", "..");

const paginas = [
  ["www/cadastro/index.html", "Express em Aracruz — Para lojistas e motoboys 🚀", "og-cadastro.png"],
  ["www/index.html", "Express Motoboy — Veja o valor, aceite e receba direto 🏍️", "motoboy-512.png"],
  ["www/download/index.html", "Apps Express — Motoboy, Parceiros, Delivery e Mobi 📱", "og-apps.png"],
  ["www/lojista/index.html", "Express Parceiros — Pix e cartão direto para sua loja 💳", "parceiros-512.png"],
  ["tracking/index.html", "Acompanhe seu pedido — Express Entregas 📍", "motoboy-512.png"],
  ["www/ajuda/index.html", "Ajuda Express — Estamos aqui para você 💬", "og-ajuda.png"],
  ["www/motoboys/index.html", "Express Motoboy — Veja o valor, aceite e receba direto 🏍️", "motoboy-512.png"],
  ["www/loja/index.html", "Express Delivery — Lojas de Aracruz na palma da mão 🛍️", "parceiros-512.png"],
];

test("prévias de compartilhamento atrativas em todos os links públicos", () => {
  for (const [arquivo, titulo, imagem] of paginas) {
    const html = fs.readFileSync(path.join(raiz, arquivo), "utf8");
    assert.ok(html.includes(`og:title" content="${titulo}"`), arquivo);
    assert.ok(html.includes(`twitter:title" content="${titulo}"`), arquivo);
    // ?v=logo2 força a nova logomarca Delivery nos aparelhos (2026-12-31)
    const bust = ["og-apps.png","og-ajuda.png"].includes(imagem) ? "?v=logo2" : "";
    assert.ok(html.includes(`og:image" content="https://www.expressentregas.com.br/icons/${imagem}${bust}"`), arquivo);
    assert.ok(html.includes(`twitter:image" content="https://www.expressentregas.com.br/icons/${imagem}${bust}"`), arquivo);
    assert.match(html, /name="description" content="[^"]{40,}"/, arquivo);
    assert.match(html, /og:description" content="[^"]{40,}"/, arquivo);
  }
  const gerador = fs.readFileSync(path.join(raiz, "scripts/gerar-icones-apps.mjs"), "utf8");
  for (const imagem of ["og-cadastro.png", "og-apps.png", "og-ajuda.png"])
    assert.ok(gerador.includes(imagem), imagem);
});

test("página exclusiva de motoboys interligada e com cadastro direto", () => {
  const pagina = fs.readFileSync(path.join(raiz, "www/motoboys/index.html"), "utf8");
  assert.match(pagina, /Veja o valor\./);
  assert.match(pagina, /href="\.\.\/entregas\/\?cadastro=motoboy"/);
  assert.match(pagina, /Já tenho conta/);
  assert.match(pagina, /quantidade de corridas depende dos pedidos/);
  assert.match(pagina, /rel="canonical" href="https:\/\/www\.expressentregas\.com\.br\/motoboys\/"/);
  for (const arquivo of ["www/delivery/index.html", "www/ajuda/index.html", "www/download/index.html", "www/cadastro/index.html"]) {
    const html = fs.readFileSync(path.join(raiz, arquivo), "utf8");
    assert.ok(html.includes('href="../motoboys/">Para motoboys'), arquivo);
  }
  const sitemap = fs.readFileSync(path.join(raiz, "www/sitemap.xml"), "utf8");
  assert.ok(sitemap.includes("https://www.expressentregas.com.br/motoboys/"));
});

test("logos padronizadas por contexto e sem subtítulo técnico", () => {
  const ler = (arquivo) => fs.readFileSync(path.join(raiz, arquivo), "utf8");
  assert.ok(ler("www/loja/vitrine/index.html").includes('class="brand-logo" src="/loja/icons/delivery-192.png?v=logo2"'));
  assert.ok(ler("www/loja/index.html").includes('src="./icons/delivery-192.png?v=logo2"'));
  assert.ok(ler("www/delivery/index.html").includes("../loja/icons/delivery-192.png?v=logo2"));
  assert.ok(ler("www/central/index.html").includes("../loja/icons/delivery-192.png?v=logo2"));
  assert.ok(ler("www/lojista/index.html").includes("../icons/parceiros-192.png"));
  assert.ok(ler("www/loja/equipe/index.html").includes("../../icons/parceiros-192.png"));
  assert.ok(ler("www/cadastro/index.html").includes("../icons/motoboy-192.png"));
  assert.ok(!ler("www/cadastro/index.html").includes("assets/express-icon.png"));
  assert.ok(!ler("www/index.html").includes("login-logo-cinza.png"));
  for (const arquivo of ["www/loja/index.html", "www/loja/delivery-sw.js", "www/lojista/index.html"])
    assert.ok(!ler(arquivo).includes("3.0 Experience"), arquivo);
  assert.ok(!ler("www/lojista/index.html").includes("vitrine da Express Entregas"));
});

test("loja não trava em Carregando se painel do dashboard faltar no HTML", () => {
  const js = fs.readFileSync(path.join(raiz, "www/loja/loja.js"), "utf8");
  const html = fs.readFileSync(path.join(raiz, "www/loja/index.html"), "utf8");
  // Regressão 2026-12-29: index sem data-panel="mesas" + loja.js ao vivo
  // chamando dashPanel("mesas").replaceChildren() derrubava o init e a
  // loja ficava em "Carregando… Buscando a loja…" para todo mundo.
  assert.ok(html.includes('data-panel="mesas"'));
  for (const painel of ["mesas", "equipe", "financeiro", "estoque", "assinaturas"])
    assert.ok(js.includes(`dashPanel("${painel}")?.replaceChildren()`), painel);
  assert.ok(!/dashPanel\("(mesas|equipe|financeiro|estoque|assinaturas)"\)\.replaceChildren\(\)/.test(js));
});
