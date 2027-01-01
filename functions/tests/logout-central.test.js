'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const painel = fs.readFileSync(path.join(__dirname, '../../www/index.html'), 'utf8');
const loja = fs.readFileSync(path.join(__dirname, '../../www/loja/loja.js'), 'utf8');

test('logout do Express Entregas na web volta para o login /entrar/', () => {
  assert.match(painel, /if \(!isNativeApp\(\)\) \{ location\.replace\("\/entrar\/"\); return; \}/);
});

test('login explícito de lojista/admin/gestor cai na Central; motoboy fica', () => {
  assert.match(painel, /explicitWebLogin && !isNativeApp\(\) && role !== "courier"/);
  assert.match(painel, /explicitWebLogin = true;\s*\n\s*await authReady;\s*\n\s*await signInWithEmailAndPassword/);
});

test('logout do Delivery volta para o login /entrar/, nunca para a demo', () => {
  const signOut = loja.slice(loja.indexOf('async function signOutDash'));
  assert.match(signOut.slice(0, 600), /location\.replace\("\/entrar\/"\)/);
});
