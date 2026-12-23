"use strict";

const MAIN = "_main";
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const LOGO_ID = /^[a-f0-9]{32}$/;

function publicBrandInput(input, fail) {
  const clean = (value, max, label) => {
    fail(value == null || (typeof value === "string" && value.length <= max),
      label + " inválido.", "invalid-argument");
    return (value || "").trim();
  };
  const displayName = clean(input.displayName, 80, "Nome de exibição");
  const accent = clean(input.accent, 7, "Cor de destaque");
  const publicHours = clean(input.publicHours, 120, "Horário");
  const publicAddress = clean(input.publicAddress, 200, "Endereço público");
  const rawPhone = clean(input.whatsapp, 25, "WhatsApp");
  const digits = rawPhone.replace(/\D/g, "");
  const whatsapp = digits.length <= 11 && digits ? "55" + digits : digits;
  fail(!rawPhone || /^55[1-9]{2}[2-9][0-9]{7,8}$/.test(whatsapp), "Informe um WhatsApp comercial com DDD.", "invalid-argument");
  fail(!accent || HEX_COLOR.test(accent), "Selecione uma cor válida.", "invalid-argument");
  return { displayName, accent, whatsapp, publicHours, publicAddress };
}

function publicStoreBrand(state, order) {
  const owner = state.storeTrackingBrands?.[order.storeId] || {};
  const unit = order.storeUnitId ? owner[order.storeUnitId] || {} : owner[MAIN] || {};
  const base = owner[MAIN] || {};
  const displayName = unit.displayName || order.storeName;
  if (!displayName) return null;
  const accent = unit.accent || base.accent;
  const logoId = unit.logoId || base.logoId;
  return {
    displayName,
    ...(HEX_COLOR.test(accent || "") && { accent }),
    ...(LOGO_ID.test(logoId || "") && { logoId }),
    ...(/^55[1-9]{2}[2-9][0-9]{7,8}$/.test(unit.whatsapp || "") && { whatsapp: unit.whatsapp }),
    ...(unit.publicHours && { publicHours: unit.publicHours }),
    ...(unit.publicAddress && { publicAddress: unit.publicAddress })
  };
}

module.exports = { MAIN, publicBrandInput, publicStoreBrand, LOGO_ID };
