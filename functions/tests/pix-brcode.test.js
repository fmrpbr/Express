"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildPixBrCode, crc16 } = require("../pix-brcode");

// Chaves fictícias de exemplo em todos os testes; nenhuma chave real.
test("reproduces the BCB manual static QR example exactly", () => {
  const payload = buildPixBrCode({
    key: "123e4567-e12b-12d1-a456-426655440000",
    receiverName: "Fulano de Tal",
    city: "BRASILIA",
  });
  assert.equal(payload,
    "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-426655440000" +
    "5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D");
});

test("crc16 matches the CCITT-FALSE check value", () => {
  assert.equal(crc16("123456789"), "29B1");
});

test("embeds the exact amount and txid, with a verifiable CRC", () => {
  const payload = buildPixBrCode({
    key: "loja-exemplo@exemplo.invalid",
    receiverName: "Loja Exemplo LTDA",
    city: "Aracruz",
    amountCents: 5700,
    txid: "EXPABCD2345",
  });
  assert.match(payload, /540557\.00/);
  assert.match(payload, /62150511EXPABCD2345/);
  assert.match(payload, /5917Loja Exemplo LTDA6007ARACRUZ/);
  const body = payload.slice(0, -4);
  assert.ok(body.endsWith("6304"));
  assert.equal(payload.slice(-4), crc16(body));
});

test("formats cents without floating point drift", () => {
  const payload = buildPixBrCode({
    key: "loja-exemplo@exemplo.invalid", receiverName: "Loja", city: "Aracruz",
    amountCents: 1, txid: "EXP1",
  });
  assert.match(payload, /54040\.01/);
});

test("strips diacritics and truncates receiver name and city", () => {
  const payload = buildPixBrCode({
    key: "loja-exemplo@exemplo.invalid",
    receiverName: "Açaí & Cia Comércio de Alimentos LTDA",
    city: "São José dos Campos",
    amountCents: 100, txid: "EXP1",
  });
  assert.match(payload, /5925Acai Cia Comercio de Alim/);
  assert.match(payload, /6015SAO JOSE DOS CA/);
});

test("rejects invalid key, txid and amount", () => {
  const base = { key: "loja-exemplo@exemplo.invalid", receiverName: "Loja", city: "Aracruz" };
  assert.throws(() => buildPixBrCode({ ...base, key: "com espaco" }), /Chave Pix inválida/);
  assert.throws(() => buildPixBrCode({ ...base, txid: "com-hifen" }), /txid/);
  assert.throws(() => buildPixBrCode({ ...base, txid: "A".repeat(26) }), /txid/);
  assert.throws(() => buildPixBrCode({ ...base, amountCents: 0 }), /Valor do Pix inválido/);
  assert.throws(() => buildPixBrCode({ ...base, amountCents: 10.5 }), /Valor do Pix inválido/);
  assert.throws(() => buildPixBrCode({ ...base, receiverName: "" }), /obrigatório/);
});
