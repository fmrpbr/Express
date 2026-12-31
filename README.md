# Express Entregas e Express Delivery

A base para desenvolvimento conjunto é [release/express-unificado](https://github.com/fmrpbr/Express/tree/release/express-unificado). Abra novas branches a partir dela e confira a base do pull request. A linha main permanece disponível para os downloads históricos e a publicação manual do Beta. O piloto de corridas está separado.

## Homologação

Use clone com histórico completo, Node 24 e Java 21. Na raiz, execute

```sh
npm ci
npm ci --prefix functions
npm ci --prefix tests/firebase-rules
npm ci --prefix tests/security
npx --no-install playwright install --with-deps chromium
bash scripts/homologar-unificado.sh
```

O comando aceita EXPRESS_CHROMIUM para usar um Chromium já instalado. A validação compila a web, verifica rotas, confere o inventário de funções, executa testes de aplicação, regras, integração, comparação das 25 funções e cenários de navegador. Usa emuladores locais. Não publica serviços.

## Publicações

- O site principal usa o resultado de build:browser, com a Central em /, Entregas em /entregas/ e Delivery em /loja/. O firebase.json da raiz aponta para o site de rastreio. Não usar esse arquivo para publicar o site principal.
- Para manutenção dos fluxos manuais legados de Beta ou downloads, selecione main no GitHub Actions. A rotina de download usa revisão e artefato fixos e grava em main. Confira os dois antes de executar. A compilação Android antiga usa android/express-2.2-beta-build.
- Promova apenas os alvos validados. Antes de publicar uma função, confira a geração remota, preserve configuração e referência de retorno e valide a integração específica. A comparação local não cobre efeitos externos de pagamentos, entregas ou notificações.

Consulte o [mapa de fontes](docs/UNIFICACAO-EXPRESS.md), a [reconciliação](docs/RECONCILIACAO.md) e a [homologação seletiva](docs/HOMOLOGACAO-SELETIVA.md).
