# Recuperação do backend implantado — 2026-12-23

Branch de recuperação preparada a partir de `android/express-2.2-beta-build` (`e9e62d0c`), **sem deploy**.

## Origem

- 13 pacotes-fonte distintos baixados em somente leitura do Google Cloud, cobrindo as 28 Cloud Functions v2 implantadas no projeto `express-entregas-2-testes`.
- `functions/`: snapshot principal de 07/12/2026 (pacote `orderCommand`), 26 exports, com 13 testes recuperados.
- `functions-ihub/`: codebase separado do iHub (`ihubIntegration` + `ihubWebhook`).
- `database.rules.json`: regras atuais do Realtime Database baixadas em somente leitura em 23/12/2026 (519 linhas).
- `firebase.json`: reconciliado para os dois codebases (`default` e `ihub`), mantendo Hosting/emuladores da 2.2 Beta.

## Segurança

- Varredura local não encontrou segredo real no código; segredos são referenciados por nome via `defineSecret` (`ANOTA_PARTNER_CREDENTIALS`, `EXPRESS_ROUTES_API_KEY`, `EXPRESS_VAPID_PRIVATE_KEY`, `IHUB_WEBHOOK_TOKEN`).
- Um `.env` antigo com chave pública VAPID foi excluído; só `.env.example` com nomes foi versionado.
- Nenhum dado de cliente/pedido foi incluído.

## Antes de qualquer deploy

1. As funções no ar rodam snapshots de datas diferentes; esta branch reconcilia tudo no snapshot de 07/12/2026, então um deploy seria **atualização de comportamento**, não redeploy idêntico.
2. ~~Rodar testes e validar em emulador~~ — feito em 23/12/2026: testes 44/45 (falha só do teste que importa `public/web-push-environment`, ausente na branch), emulador carregou 26+2 funções e as regras compilaram negando leitura sem login.
3. ~~Simular deploy~~ — `firebase deploy --dry-run --only functions,database` concluído em 23/12/2026 sem exclusões reportadas. A simulação revelou que padrões `.env.*` no `ignore` do `firebase.json` esvaziavam o pacote principal (22 bytes); corrigidos para o ignore padrão (pacote de 176,96 KB). O deploy também exige os parâmetros `EXPRESS_MEDIA_BUCKET`, `EXPRESS_SMART_OFFERS_READY`, `EXPRESS_VAPID_PUBLIC_KEY`, `EXPRESS_VAPID_SUBJECT` e `EXPRESS_IFOOD_PIN_READY` num `.env.<projeto>` local (nomes em `.env.example`; valores reais fora do Git).
4. Só então decidir merge e descongelar deploys.
