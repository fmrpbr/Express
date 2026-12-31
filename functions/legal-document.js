'use strict';

// Cadastro legalizado (Fabio, 2026-12-30): tipo de pessoa, documento com
// dígito verificador conferido e razão social quando empresa/MEI. A
// conferência da identificação é etapa do administrador antes da aprovação.

const TYPES = new Set(['empresa', 'mei', 'autonomo']);

function validCpf(digits) {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;
  for (const size of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Number(digits[i]) * (size + 1 - i);
    if ((sum * 10) % 11 % 10 !== Number(digits[size])) return false;
  }
  return true;
}

function validCnpj(digits) {
  if (!/^\d{14}$/.test(digits) || /^(\d)\1{13}$/.test(digits)) return false;
  for (const size of [12, 13]) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Number(digits[i]) * (2 + (size - 1 - i) % 8);
    const rest = sum % 11;
    if ((rest < 2 ? 0 : 11 - rest) !== Number(digits[size])) return false;
  }
  return true;
}

// Retorna { type, documentKind, document, razaoSocial?, cpf? } ou null.
// Motoboy: autônomo ou MEI, sempre com CPF validado (Lei 12.009/2009).
function normalizeLegal(input, role) {
  const type = String(input?.legalType || '');
  if (!TYPES.has(type)) return null;
  if (role === 'courier' && type === 'empresa') return null;
  const document = String(input?.legalDocument || '').replace(/\D/g, '');
  const documentKind = type === 'autonomo' ? 'cpf' : 'cnpj';
  if (documentKind === 'cpf' ? !validCpf(document) : !validCnpj(document)) return null;
  const legal = { type, documentKind, document };
  if (type !== 'autonomo') {
    const razaoSocial = String(input?.razaoSocial || '').trim().replace(/\s+/g, ' ');
    if (!razaoSocial || razaoSocial.length > 120) return null;
    legal.razaoSocial = razaoSocial.toLocaleUpperCase('pt-BR');
  }
  if (role === 'courier') {
    const cpf = type === 'autonomo' ? document : String(input?.cpf || '').replace(/\D/g, '');
    if (!validCpf(cpf)) return null;
    legal.cpf = cpf;
  }
  return legal;
}

function parseDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 &&
    date.getUTCDate() === Number(match[3]) ? date : null;
}

// Nascimento (21 anos ou mais, Lei 12.009/2009), CNH com categoria A e
// validade, e declaração do curso de motofrete. Retorna null se inválido.
function normalizeCourierDocuments(input, now) {
  const birth = parseDate(input?.birthDate);
  const cnhExpires = parseDate(input?.cnhExpiresAt);
  const cnhNumber = String(input?.cnhNumber || '').replace(/\D/g, '');
  const cnhCategory = String(input?.cnhCategory || '').toUpperCase();
  if (!birth || !cnhExpires) return null;
  const age = (now - birth.getTime()) / (365.2425 * 86400000);
  if (age < 21 || age > 100) return null;
  if (!/^\d{9,11}$/.test(cnhNumber)) return null;
  if (!['A', 'AB', 'AC', 'AD', 'AE'].includes(cnhCategory)) return null;
  if (input?.motofreteCourseDeclared !== true && input?.motofreteCourseDeclared !== 'on') return null;
  return {
    birthDate: input.birthDate,
    cnh: { number: cnhNumber, category: cnhCategory, expiresAt: input.cnhExpiresAt },
    motofreteCourseDeclared: true
  };
}

module.exports = { normalizeLegal, normalizeCourierDocuments, validCpf, validCnpj };
