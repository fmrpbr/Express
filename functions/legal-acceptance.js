'use strict';

const documents = require('./legal-release.json');
const previousPrivacy = {
  version: "1.0", path: "privacidade/v1.0.html",
  sha256: "e1dcf391574619b9a3470c3df66ae1d398269bf3fadd8968d3105103f0fcea4e"
};
const matches = (submitted, expected) => submitted?.version === expected.version && submitted?.sha256 === expected.sha256;
const channels = new Set(['web', 'pwa', 'android']);

function registrationReceipt(acceptance, uid, role, now, allowPreviousPrivacy = false) {
  if (!channels.has(acceptance?.channel) || acceptance.termsAccepted !== true || acceptance.privacyAcknowledged !== true)
    return null;
  if (!matches(acceptance.terms, documents.terms)) return null;
  const privacy = matches(acceptance.privacy, documents.privacy) ? documents.privacy :
    allowPreviousPrivacy && matches(acceptance.privacy, previousPrivacy) ? previousPrivacy : null;
  if (!privacy) return null;
  return {
    uid, role, acceptedAt: now, channel: acceptance.channel,
    termsAccepted: true, privacyAcknowledged: true,
    terms: documents.terms, privacy
  };
}

module.exports = { registrationReceipt };
