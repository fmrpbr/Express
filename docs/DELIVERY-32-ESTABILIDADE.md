# Express Delivery 3.2 — Primeira etapa de estabilidade
> Histórico da preparação original. Para a versão v2 já publicada, siga DELIVERY-32-CONSOLIDACAO.md.

Base local bbc5365 e referência de retorno backup/pre-32-bbc5365. A branch main consultada em 6915bc8 e a árvore desta entrega divergem. Os arquivos públicos também têm diferenças funcionais, inclusive conta, SMS e endereços. Não publique a árvore da branch inteira nem substitua os arquivos de conta. Aplique o incremento de Hosting apenas sobre o artefato completo correspondente ao site ativo. O patch Git serve para revisão e integração no repositório, não para aplicação direta sobre a produção.

## Verificação realizada

- HTTP 200 em https://www.expressentregas.com.br/loja/ e https://www.expressentregas.com.br/loja/vitrine/. Nove URLs conferidas por conteúdo, incluindo duas cópias idênticas de loja-modo.js na vitrine. A correção da duplicação faz parte da preparação seletiva.
- 465 testes locais e 42 testes de integração e regras no emulador do Realtime Database. Verificados isolamento dos chamados, índices privados, créditos, concorrência e preservação de pedidos. As regras verificadas são as do repositório.
- Dois testes do preparador com cópias de retorno, bloqueio de divergências, preservação do módulo de conta e verificação pós-publicação simulada.
- Chromium local em 320, 360, 390, 430, 768, 1024 e 1440 px com serviços isolados. Atendimento e rastreio passaram. Simuladas falha após gravação, revogação de acesso e exibição de texto não confiável.
- A CLI informou ausência de conta autorizada. Não houve publicação, backup remoto do banco, validação autenticada de produção ou teste físico de push. Não há alteração de Functions, regras ou dados neste incremento.

## Procedimento para o Muse

1. Use este pacote descompactado em diretório separado do artefato de Hosting. Requer Python 3.10+ e curl. Execute `python3 -B scripts/test_delivery32.py`. Confirme projeto express-entregas-2-testes, destino compartilhado e versão ativa. Preserve a revisão integral de Hosting e a cópia de segurança do ambiente antes de intervir.
2. Execute `python3 -B scripts/delivery32.py --stage /caminho/artefato-completo/loja --output /caminho/nova-pasta-32`. A pasta de saída não pode existir. O programa lê nove URLs públicas, compara sete arquivos com o artefato fornecido e para em qualquer divergência. Não atualize hashes para ignorar falhas. Verifique o conteúdo divergente e refaça a integração sobre a versão correta.
3. Em uma cópia do artefato completo, sobreponha somente os quatro arquivos de atualizar/loja, mantendo os diretórios relativos. Não publique as pastas atualizar ou restaurar isoladamente. A saída inclui as duas páginas de entrada com versões de cache e os módulos atendimento.js e acompanhamento.js. Guarde restaurar fora da pasta pública. Compare o restante com a versão ativa, inclusive página inicial, Express Entregas, conta, pagamentos, PWA, regras e rewrites.
4. Homologue no ambiente isolado, inclusive autenticação, Pix, cartão, endereços, atendimento, geolocalização, notificações e logout. Repita a verificação pública com `python3 -B scripts/delivery32.py` antes da publicação. Se a base estiver íntegra e os fluxos funcionarem, publique somente o Hosting confirmado. Nenhum deploy de Functions ou banco é necessário.
5. Execute `python3 -B scripts/delivery32.py --published /caminho/nova-pasta-32/atualizar/loja`. Confirme os fluxos publicados em contas autorizadas sem dados fictícios. Registre URLs e revisão. Se houver regressão, reverta a revisão integral de Hosting ou restaure os quatro arquivos sobre o artefato correspondente. Preserve o banco.
6. A verificação de arquivos pode ser repetida em monitoramento externo. O programa retorna erro em caso de divergência. Nenhum agendamento foi ativado. Ainda é preciso validar política de retenção, backup automatizado e restauração em ambiente isolado, métricas de produção, custos e entrega em dispositivo físico.

## Reprodução dos testes do repositório

`node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs`

Com o emulador oficial do Realtime Database isolado em 127.0.0.1 na porta 9000, execute `FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000 node scripts/run-emulator-tests.mjs tests/backend/emulator.integration.cjs tests/firebase-rules/rules.test.mjs`. As suítes reinicializam dados de demonstração. Não aponte esses testes para uma instância real.
