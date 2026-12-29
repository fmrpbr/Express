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
  ["www/loja/index.html", "Express Delivery — Lojas de Aracruz na palma da mão 🛍️", "parceiros-512.png"],
];

test("prévias de compartilhamento atrativas em todos os links públicos", () => {
  for (const [arquivo, titulo, imagem] of paginas) {
    const html = fs.readFileSync(path.join(raiz, arquivo), "utf8");
    assert.ok(html.includes(`og:title" content="${titulo}"`), arquivo);
    assert.ok(html.includes(`twitter:title" content="${titulo}"`), arquivo);
    assert.ok(html.includes(`og:image" content="https://www.expressentregas.com.br/icons/${imagem}"`), arquivo);
    assert.ok(html.includes(`twitter:image" content="https://www.expressentregas.com.br/icons/${imagem}"`), arquivo);
    assert.match(html, /name="description" content="[^"]{40,}"/, arquivo);
    assert.match(html, /og:description" content="[^"]{40,}"/, arquivo);
  }
  const gerador = fs.readFileSync(path.join(raiz, "scripts/gerar-icones-apps.mjs"), "utf8");
  for (const imagem of ["og-cadastro.png", "og-apps.png", "og-ajuda.png"])
    assert.ok(gerador.includes(imagem), imagem);
});
