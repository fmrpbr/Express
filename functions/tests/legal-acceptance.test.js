'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { applyCommand } = require('../domain');
const documents = require('../legal-release.json');

const now = Date.parse('2026-12-01T12:00:00Z');
const user = { uid: 'new-account', token: { email: 'cadastro@example.test' } };
const registration = { name: 'Cadastro Teste', phone: '27999999999', cityId: 'aracruz',
  street: 'Rua de teste', number: '10', neighborhood: 'Centro', responsibleName: 'Responsável Teste' };
const acceptance = { channel: 'pwa', termsAccepted: true, privacyAcknowledged: true, ...documents };
function create(role, legalAcceptance) {
  return applyCommand({}, user, { action: 'createProfile', requestId: 'register-profile',
    input: { ...registration, role, legalAcceptance } }, { now, fingerprint: 'registration' });
}

test('rejects absent, incomplete or stale acceptance before creating a profile', () => {
  for (const input of [undefined, { ...acceptance, termsAccepted: false },
    { ...acceptance, privacyAcknowledged: false }, { ...acceptance, terms: { ...documents.terms, sha256: 'wrong' } }])
    assert.throws(() => create('store', input), /Leia os documentos vigentes/);
});

test('records version, authenticated actor and server timestamp in each pending profile', () => {
  for (const [role, collection] of [['store', 'stores'], ['courier', 'couriers']]) {
    const { state } = create(role, { ...acceptance, acceptedAt: 1, uid: 'another-account' });
    const account = state.profiles[collection][user.uid];
    assert.equal(account.accessStatus, 'pending');
    assert.deepEqual(account.legalAcceptance, {
      uid: user.uid, role, acceptedAt: now, channel: 'pwa', termsAccepted: true,
      privacyAcknowledged: true, ...documents
    });
    assert.equal(state.cityOperations.aracruz[collection][user.uid].legalAcceptance, undefined);
    assert.throws(() => applyCommand(state, user, { action: 'saveOrder', requestId: 'no-real-order', input: {} },
      { now, fingerprint: 'pending' }), /Acesso pendente/);
  }
});

test('current terms are 1.1 and the previous 1.0 acceptance is recorded as 1.0', () => {
  assert.equal(documents.terms.version, '1.1');
  const previousTerms = { version: '1.0', path: 'termos/index.html',
    sha256: 'dd20de94080c769ac73798ba191d59a29addbb9dea25444bad356c5c553440a5' };
  const previousPrivacyIcon = { version: '1.1', path: 'privacidade/index.html',
    sha256: 'bce108da03a33a0baae595f5ce74a3d42dcd2abe69f5e5eee564a4abe778cc67' };
  // Aplicativo Android instalado ainda apresenta os documentos anteriores:
  // o cadastro não quebra e o recibo grava o que foi realmente aceito.
  const { state } = create('courier', { ...acceptance, channel: 'android',
    terms: previousTerms, privacy: previousPrivacyIcon });
  const receipt = state.profiles.couriers[user.uid].legalAcceptance;
  assert.deepEqual(receipt.terms, previousTerms);
  assert.deepEqual(receipt.privacy, previousPrivacyIcon);
  assert.equal(receipt.acceptedAt, now);
});
