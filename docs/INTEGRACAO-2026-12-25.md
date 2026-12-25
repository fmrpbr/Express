# Integração avaliação + combos/promoções + fidelidade — 2026-12-25

Três PRs aprovados por Fabio, integrados um a um em
`android/express-2.2-beta-build`:

1. PR #58 `loja/avaliacao-pos-entrega` — avaliação pós-entrega/retirada
   (loja e motoboy; nota do motoboy só interna). Merge direto.
2. PR #59 `loja/combos-promocoes` — combos e promoções programadas.
   Branch atualizada com a base pós-#58 resolvendo conflitos em
   `functions/shop.js` (imports, `getStorefront`, `marketplace`: união
   promoção + avaliação), `functions/package.json` (lint com
   `shop-promotions.js` e `shop-reviews.js`) e
   `docs/LOJA-PROPRIA-BACKEND.md` (as duas seções).
3. PR #60 `loja/fidelidade` — fidelidade simples por loja, atualizada
   com a base pós-#59 (ver seção final deste arquivo).

Nota de processo: o conector GitHub usado (snapshot `push_files`) não
cria commits de merge com dois pais; por isso a árvore já resolvida de
cada etapa foi enviada à branch oficial e o PR correspondente foi
mesclado logo em seguida, com a árvore final conferida por diff.
