'use strict';

const documents = require('./legal-release.json');
// Versões anteriores aceitas na transição: o aplicativo Android instalado e
// navegadores com cache ainda apresentam os Termos 1.0 e a Privacidade 1.1
// com o ícone anterior (hash antigo). O recibo grava a versão/hash realmente
// aceitos, nunca a versão vigente por presunção.
const previousTerms = {
  version: "1.0", path: "termos/index.html",
  sha256: "dd20de94080c769ac73798ba191d59a29addbb9dea25444bad356c5c553440a5"
};
const previousPrivacyIcon = {
  version: "1.1", path: "privacidade/index.html",
  sha256: "bce108da03a33a0baae595f5ce74a3d42dcd2abe69f5e5eee564a4abe778cc67"
};
const previousPrivacy = {
  version: "1.0", path: "privacidade/v1.0.html",
  sha256: "e1dcf391574619b9a3470c3df66ae1d398269bf3fadd8968d3105103f0fcea4e"
};
const matches = (submitted, expected) => submitted?.version === expected.version && submitted?.sha256 === expected.sha256;
const channels = new Set(['web', 'pwa', 'android']);

function registrationReceipt(acceptance, uid, role, now, allowPreviousPrivacy = false) {
  if (!channels.has(acceptance?.channel) || acceptance.termsAccepted !== true || acceptance.privacyAcknowledged !== true)
    return null;
  const terms = matches(acceptance.terms, documents.terms) ? documents.terms :
    matches(acceptance.terms, previousTerms) ? previousTerms : null;
  if (!terms) return null;
  const privacy = matches(acceptance.privacy, documents.privacy) ? documents.privacy :
    matches(acceptance.privacy, previousPrivacyIcon) ? previousPrivacyIcon :
    allowPreviousPrivacy && matches(acceptance.privacy, previousPrivacy) ? previousPrivacy : null;
  if (!privacy) return null;
  return {
    uid, role, acceptedAt: now, channel: acceptance.channel,
    termsAccepted: true, privacyAcknowledged: true,
    // Declaração de autoridade do lojista (cadastro legalizado, 2026-12-30).
    ...(role === 'store' ? { authorityDeclared: acceptance.authorityDeclared === true } : {}),
    terms, privacy
  };
}

module.exports = { registrationReceipt };
