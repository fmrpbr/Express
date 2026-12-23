"use strict";

const { DomainError } = require("./domain");
const { cities } = require("./city-access");

function requireValue(condition, code, message) {
  if (!condition) throw new DomainError(code, message);
}

function text(value, max, label) {
  requireValue(typeof value === "string" && value.trim().length <= max &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), "invalid-argument", label + " inválido.");
  return value.trim();
}

function phone(value, optional = false) {
  requireValue(typeof value === "string" && /^[+\d ()-]{0,28}$/.test(value), "invalid-argument", "Informe um WhatsApp válido com DDD.");
  const digits = value.replace(/\D/g, "");
  if (!digits && optional && !value.trim()) return "";
  const number = digits.length <= 11 ? "55" + digits : digits;
  requireValue(/^55[1-9]\d[2-9]\d{7,8}$/.test(number), "invalid-argument", "Informe um WhatsApp válido com DDD.");
  return number;
}

function applySupportSettings(state, auth, input) {
  requireValue(auth?.uid, "unauthenticated", "Entre na sua conta.");
  const admin = auth.token?.admin === true;
  const { action, cityId, expectedRevision } = input || {};
  requireValue(["saveGlobal", "saveCity", "saveLocalPhone"].includes(action), "invalid-argument", "Configuração de suporte inválida.");
  if (action === "saveLocalPhone") {
    requireValue(typeof cityId === "string" && /^[a-z0-9-]{1,80}$/.test(cityId) &&
      state.cityManagers?.[auth.uid]?.[cityId] === true && state.support?.managerPermissions?.[cityId] === true,
    "permission-denied", "Você precisa de autorização para alterar o WhatsApp desta cidade.");
  } else {
    requireValue(admin, "permission-denied", "Acesso de administrador geral necessário.");
  }

  const support = state.support || {};
  const settings = support.settings || {};
  const revision = settings.revision || 0;
  requireValue(expectedRevision === revision, "aborted", "As configurações mudaram. Abra o formulário novamente para revisar.");

  if (action === "saveGlobal") {
    requireValue(typeof input.enabled === "boolean", "invalid-argument", "Informe a situação do WhatsApp.");
    settings.whatsapp = {
      enabled: input.enabled,
      phone: phone(input.phone),
      hours: text(input.hours, 160, "Horário"),
      greetings: {
        store: text(input.storeGreeting, 320, "Texto do lojista"),
        courier: text(input.courierGreeting, 320, "Texto do motoboy"),
        general: text(input.generalGreeting, 320, "Texto geral")
      }
    };
  } else {
    requireValue(typeof cityId === "string" && /^[a-z0-9-]{1,80}$/.test(cityId) &&
      Object.hasOwn(cities(state), cityId), "invalid-argument", "Selecione uma cidade cadastrada.");
    const local = settings.cities?.[cityId] || {};
    local.phone = phone(input.phone, true);
    if (action === "saveCity") {
      requireValue(typeof input.allowManager === "boolean", "invalid-argument", "Informe a permissão do gerente.");
      local.hours = text(input.hours, 160, "Horário");
      support.managerPermissions ||= {};
      if (input.allowManager) support.managerPermissions[cityId] = true;
      else delete support.managerPermissions[cityId];
    }
    settings.cities ||= {};
    if (local.phone || local.hours) settings.cities[cityId] = local;
    else delete settings.cities[cityId];
  }
  settings.revision = revision + 1;
  support.settings = settings;
  state.support = support;
  return state;
}

function createSupportSettings(db) {
  return async (auth, input) => {
    requireValue(auth?.uid, "unauthenticated", "Entre na sua conta.");
    requireValue(input && typeof input === "object" && Buffer.byteLength(JSON.stringify(input)) <= 5000,
      "invalid-argument", "Configuração de suporte inválida.");
    let rejection;
    const result = await db.ref().transaction(state => {
      rejection = null;
      if (state === null) return null;
      try {
        return applySupportSettings(state, auth, input);
      } catch (error) {
        rejection = error;
        return undefined;
      }
    }, undefined, false);
    if (rejection) throw rejection;
    requireValue(result.committed, "aborted", "Não foi possível salvar as configurações. Tente novamente.");
    // A freshly provisioned database can be empty, including before the first save.
    if (result.snapshot.val() === null) {
      const initialized = await db.ref().transaction(state => {
        try { return applySupportSettings(state || {}, auth, input); }
        catch (error) { rejection = error; return undefined; }
      }, undefined, false);
      if (rejection) throw rejection;
      requireValue(initialized.committed, "aborted", "Não foi possível salvar as configurações. Tente novamente.");
    }
    return { ok: true };
  };
}

module.exports = { createSupportSettings };
