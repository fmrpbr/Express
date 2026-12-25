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
   com a base pós-#59 resolvendo conflitos em `functions/shop.js`
   (imports, assinatura/chamada de `priceCart` com `promoAt` +
   `loyaltyInput`, base da taxa de pagamento, retorno, somas de
   relatórios, devolução do benefício quando cupom/promoção esgota),
   `database.rules.json` (nós `shopLoyalty`/`shopLoyaltyCodes` +
   `shopReviews`/`shopRatingSummaries`/`shopCourierRatingSummaries`,
   todos negados ao cliente), `www/loja/loja.js` (menu Mais com
   Promoções e Fidelidade, totais do fechamento, cartões de
   relatórios), `www/loja/index.html`/`vitrine/index.html` (seções
   Promoções + Fidelidade, `avaliacao.js`) e testes/docs (uniões).

## Decisão semântica: fidelidade × promoção

Mesma exclusão do cupom: **benefício de fidelidade não acumula com
promoção/combo**. Com promoção vigente aplicada no pedido, o
benefício — automático pelo token ou por código válido — não entra,
não é consumido e fica guardado para outro pedido, com o motivo
claro no resumo da cotação e no fechamento
(`loyaltyNotAppliedReason` em `priceCart`). Código inválido/vencido
continua erro claro. O cupom de produtos continua incidindo depois
da promoção, e fidelidade continua não acumulando com cupom. Em
todos os casos o motoboy recebe a tabela cheia (piso); promoção,
cupom e fidelidade são custo da loja. Cobertura:
`functions/tests/shop-loyalty.test.js` (teste "integração:
fidelidade não acumula com promoção…").

Versão de cache única dos arquivos da loja/vitrine após os três
merges: `20261225-avaliacao-combos-fidelidade`.

Nota de processo: o conector GitHub usado (snapshot `push_files`) não
cria commits de merge com dois pais; por isso a árvore já resolvida de
cada etapa foi enviada à branch oficial e o PR correspondente foi
mesclado logo em seguida, com a árvore final conferida por diff.
