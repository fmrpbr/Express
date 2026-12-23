"use strict";
/* Testes do gerador de QR da loja própria (qr.js): node --test www/loja/qr.test.cjs */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const LojaQr = require("./qr.js");

const URL_LOJA = "https://www.expressentregas.com.br/loja/?loja=rephone&origem=instagram";

test("expõe só matrix e svg", () => {
  assert.deepEqual(Object.keys(LojaQr).sort(), ["matrix", "svg"]);
});

test("tamanho da matriz conforme a versão (byte mode, nível M)", () => {
  // capacidades em bytes: V1=14, V2=26, V3=42 ... V10=213; lado = 17 + 4*versão
  assert.equal(LojaQr.matrix("HELLO").length, 21); // V1
  assert.equal(LojaQr.matrix("a".repeat(14)).length, 21); // teto do V1
  assert.equal(LojaQr.matrix("a".repeat(15)).length, 25); // V2
  assert.equal(LojaQr.matrix("a".repeat(26)).length, 25); // teto do V2
  assert.equal(LojaQr.matrix("a".repeat(27)).length, 29); // V3
  assert.equal(LojaQr.matrix(URL_LOJA).length, 37); // 70 bytes -> V5
  assert.equal(LojaQr.matrix("a".repeat(200)).length, 57); // V10
  assert.equal(LojaQr.matrix("a".repeat(213)).length, 57); // teto do V10
  const m = LojaQr.matrix(URL_LOJA);
  for (const row of m) {
    assert.equal(row.length, m.length);
    for (const cell of row) assert.equal(typeof cell, "boolean");
  }
});

test("conta bytes UTF-8, não caracteres", () => {
  assert.equal(LojaQr.matrix("ação").length, 21); // 6 bytes
  assert.equal(LojaQr.matrix("ç".repeat(7)).length, 21); // 14 bytes, teto do V1
  assert.equal(LojaQr.matrix("ç".repeat(8)).length, 25); // 16 bytes -> V2
});

test("padrões de localização nos três cantos", () => {
  const m = LojaQr.matrix(URL_LOJA);
  const n = m.length;
  const finder = [
    "#######",
    "#.....#",
    "#.###.#",
    "#.###.#",
    "#.###.#",
    "#.....#",
    "#######",
  ];
  const check = (ox, oy) => {
    for (let y = 0; y < 7; y++)
      for (let x = 0; x < 7; x++)
        assert.equal(m[oy + y][ox + x], finder[y][x] === "#", `(${ox + x},${oy + y})`);
  };
  check(0, 0);
  check(n - 7, 0);
  check(0, n - 7);
  // separadores claros ao redor do finder superior esquerdo
  for (let i = 0; i < 8; i++) {
    assert.equal(m[7][i], false);
    assert.equal(m[i][7], false);
  }
  // timing entre os finders e módulo escuro fixo
  assert.equal(m[6][8], true);
  assert.equal(m[6][9], false);
  assert.equal(m[8][6], true);
  assert.equal(m[9][6], false);
  assert.equal(m[n - 8][8], true);
});

test("determinístico e sensível ao texto", () => {
  assert.deepEqual(LojaQr.matrix(URL_LOJA), LojaQr.matrix(URL_LOJA));
  assert.notDeepEqual(LojaQr.matrix(URL_LOJA), LojaQr.matrix(URL_LOJA + "x"));
});

test("texto longo demais lança erro; vazio e não-string também", () => {
  assert.throws(() => LojaQr.matrix("a".repeat(214)), RangeError);
  assert.throws(() => LojaQr.matrix("ç".repeat(107)), RangeError); // 214 bytes
  assert.throws(() => LojaQr.matrix(""), RangeError);
  assert.throws(() => LojaQr.matrix(null), TypeError);
  assert.throws(() => LojaQr.svg(URL_LOJA, 0), TypeError);
});

test("SVG com quiet zone de 4 módulos e viewBox coerente", () => {
  const svg = LojaQr.svg("HELLO", 200); // V1: 21 + 8 de quiet zone = 29
  assert.match(svg, /^<svg /);
  assert.match(svg, /width="200" height="200"/);
  assert.match(svg, /viewBox="0 0 29 29"/);
  assert.match(svg, /<rect width="29" height="29" fill="#fff"\/>/);
  assert.match(svg, /fill="#000"/);
  // nenhum módulo dentro da quiet zone: coordenadas do path entre 4 e 24
  const coords = [...svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)];
  assert.ok(coords.length > 0);
  for (const [, x, y] of coords) {
    assert.ok(Number(x) >= 4 && Number(x) <= 24, `x=${x}`);
    assert.ok(Number(y) >= 4 && Number(y) <= 24, `y=${y}`);
  }
  // o canto do finder (0,0) aparece deslocado pela quiet zone
  assert.ok(svg.includes("M4 4h1v1h-1z"));
  // tamanho padrão e viewBox da URL da loja (V5: 37 + 8 = 45)
  assert.match(LojaQr.svg(URL_LOJA), /width="256" height="256"/);
  assert.match(LojaQr.svg(URL_LOJA), /viewBox="0 0 45 45"/);
});
