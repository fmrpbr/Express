'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { applyCommand } = require('../domain');
const documents = require('../legal-release.json');

const now = Date.parse('2026-12-01T12:00:00Z');
const user = { uid: 'new-account', token: { email: 'cadastro@example.test' } };
const registration = { name: 'Cadastro Teste', phone: '27999999999', cityId: 'aracruz',
  street: 'Rua de teste', number: '10', neighborhood: 'Centro', responsibleName: 'Responsável Teste',
  cep: '29190000', legalType: 'mei', legalDocument: '11.222.333/0001-81', razaoSocial: 'Cadastro Teste MEI',
  cpf: '529.982.247-25', birthDate: '1990-05-10', cnhNumber: '12345678901', cnhCategory: 'AB',
  cnhExpiresAt: '2030-01-01', motofreteCourseDeclared: true,
  registrationPixType: 'cpf', registrationPixKey: '52998224725', registrationPixHolder: 'Cadastro Teste' };
const acceptance = { channel: 'pwa', termsAccepted: true, privacyAcknowledged: true, authorityDeclared: true, ...documents };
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
      privacyAcknowledged: true, ...(role === 'store' ? { authorityDeclared: true } : {}), ...documents
    });
    assert.deepEqual(account.legal, { type: 'mei', documentKind: 'cnpj',
      document: '11222333000181', razaoSocial: 'CADASTRO TESTE MEI',
      ...(role === 'courier' ? { cpf: '52998224725' } : {}) });
    assert.equal(state.cityOperations.aracruz[collection][user.uid].legal, undefined);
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

test('cadastro legalizado exige documento válido, CEP da loja e declaração de autoridade', () => {
  const attempt = (role, input, legalAcceptance = acceptance) => applyCommand({}, user,
    { action: 'createProfile', requestId: 'register-legal', input: { ...registration, role, legalAcceptance, ...input } },
    { now, fingerprint: 'registration' });
  assert.throws(() => attempt('courier', { legalType: 'autonomo', legalDocument: '111.111.111-11', razaoSocial: '' }), /CPF\/CNPJ válido/);
  assert.throws(() => attempt('courier', { legalType: 'mei', legalDocument: '11.222.333/0001-82' }), /CPF\/CNPJ válido/);
  assert.throws(() => attempt('store', { cep: '' }), /CEP da retirada/);
  assert.throws(() => attempt('store', {}, { ...acceptance, authorityDeclared: false }), /autoridade/);
  const autonomo = attempt('courier', { legalType: 'autonomo', legalDocument: '529.982.247-25', razaoSocial: '' });
  assert.deepEqual(autonomo.state.profiles.couriers[user.uid].legal,
    { type: 'autonomo', documentKind: 'cpf', document: '52998224725', cpf: '52998224725' });
  assert.throws(() => attempt('courier', { birthDate: '2010-01-01' }), /21 anos/);
  assert.throws(() => attempt('courier', { cnhCategory: 'B' }), /CNH categoria A/);
  assert.throws(() => attempt('courier', { motofreteCourseDeclared: false }), /curso de motofrete/);
  assert.throws(() => attempt('courier', { registrationPixKey: '' }), /chave Pix do motoboy/);
  const lojaPix = attempt('store', { registrationPixKey: 'loja@example.test', registrationPixHolder: 'Cadastro Teste' });
  assert.deepEqual(lojaPix.state.profiles.stores[user.uid].registrationPix,
    { key: 'loja@example.test', holder: 'CADASTRO TESTE', reviewStatus: 'pending' });
  assert.equal(lojaPix.state.cityOperations.aracruz.stores[user.uid].registrationPix, undefined);
});

test('aprovação em duas etapas: identificação conferida antes de aprovar', () => {
  const { state } = create('courier', acceptance);
  const admin = { uid: 'admin-1', token: { admin: true, email: 'admin@example.test' } };
  const act = (action, input) => applyCommand(state, admin,
    { action, requestId: action, input }, { now, fingerprint: action });
  assert.throws(() => act('setAccountAccess',
    { uid: user.uid, role: 'courier', status: 'approved', expectedStatus: 'pending' }), /Confira a identificação/);
  const checked = act('confirmIdentification', { uid: user.uid, role: 'courier' }).state;
  assert.throws(() => applyCommand(checked, admin,
    { action: 'setAccountAccess', requestId: 'approve-sem-foto', input: { uid: user.uid, role: 'courier', status: 'approved', expectedStatus: 'pending' } },
    { now, fingerprint: 'approve-sem-foto' }), /foto do motoboy é obrigatória/);
  checked.profiles.couriers[user.uid].photoRegisteredAt = now;
  assert.equal(checked.profiles.couriers[user.uid].identificationCheckedAt, now);
  const approved = applyCommand(checked, admin,
    { action: 'setAccountAccess', requestId: 'approve', input: { uid: user.uid, role: 'courier', status: 'approved', expectedStatus: 'pending' } },
    { now, fingerprint: 'approve' }).state;
  assert.equal(approved.profiles.couriers[user.uid].accessStatus, 'approved');
});
