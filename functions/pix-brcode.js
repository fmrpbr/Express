"use strict";

// BR Code Pix estático (EMV-QR / padrão BCB): monta o texto do Pix
// copia-e-cola com chave do recebedor, valor exato opcional e txid.
// Função pura, sem acesso a banco: quem chama decide chave/valor/txid.

class PixBrCodeError extends Error {
  constructor(message) { super(message); this.code = "invalid-argument"; }
}
const fail = (condition, message) => {
  if (!condition) throw new PixBrCodeError(message);
};

// CRC16-CCITT (0xFFFF), polinômio 0x1021, como manda o BR Code.
function crc16(payload) {
  let crc = 0xffff;
  for (let index = 0; index < payload.length; index += 1) {
    crc ^= payload.charCodeAt(index) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

const field = (id, value) => {
  fail(value.length <= 99, "Campo do BR Code longo demais.");
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
};

// Nome/cidade do recebedor: sem acentos, só [A-Za-z0-9 ], truncados nos
// limites do padrão (25 e 15 caracteres). A caixa do nome é preservada
// como cadastrada; a cidade vai em maiúsculas, como no exemplo do BCB.
function normalizeReceiverText(value, max, label, upper = false) {
  fail(typeof value === "string" && value.trim().length > 0, `${label} do recebedor é obrigatório.`);
  const base = value.normalize("NFD").replace(/\p{M}/gu, "");
  const normalized = (upper ? base.toUpperCase() : base)
    .replace(/[^A-Za-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim()
    .slice(0, max).trim();
  fail(normalized.length > 0, `${label} do recebedor inválido.`);
  return normalized;
}

function buildPixBrCode({ key, receiverName, city, amountCents = null, txid = "***" } = {}) {
  fail(typeof key === "string" && key.trim().length >= 1 && key.trim().length <= 77 &&
    !/\s/.test(key.trim()), "Chave Pix inválida.");
  const pixKey = key.trim();
  fail(txid === "***" || (typeof txid === "string" && /^[A-Za-z0-9]{1,25}$/.test(txid)),
    "Identificador do Pix (txid) inválido.");
  let amount = null;
  if (amountCents !== null && amountCents !== undefined) {
    fail(Number.isSafeInteger(amountCents) && amountCents >= 1 && amountCents <= 9999999999,
      "Valor do Pix inválido.");
    amount = `${Math.floor(amountCents / 100)}.${String(amountCents % 100).padStart(2, "0")}`;
  }
  const merchantAccount = field("00", "br.gov.bcb.pix") + field("01", pixKey);
  const payload = [
    field("00", "01"),                    // Payload Format Indicator
    field("26", merchantAccount),         // Merchant Account Information (Pix)
    field("52", "0000"),                  // Merchant Category Code
    field("53", "986"),                   // Moeda: BRL
    ...(amount ? [field("54", amount)] : []),
    field("58", "BR"),                    // País
    field("59", normalizeReceiverText(receiverName, 25, "Nome")),
    field("60", normalizeReceiverText(city, 15, "Cidade", true)),
    field("62", field("05", txid)),       // Additional Data: txid
  ].join("") + "6304";
  return payload + crc16(payload);
}

module.exports = { buildPixBrCode, crc16, normalizeReceiverText, PixBrCodeError };
