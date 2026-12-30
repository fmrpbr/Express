#!/usr/bin/env bash
# Requer clone completo, Node 24, Java 21 e dependências já instaladas.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
npm run check
npm run build:browser
node scripts/verificar-unificacao.mjs
node scripts/verificar-funcoes.cjs | diff -u docs/RECONCILIACAO.csv -
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs www/central/*.test.cjs
npm test --prefix tests/firebase-rules
tests/firebase-rules/node_modules/.bin/firebase emulators:exec --only database --project demo-express-entregas-check "node scripts/homologar-funcoes.cjs"
node scripts/test-browser-phone.mjs
