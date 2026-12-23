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
2. Rodar testes e validar em emulador.
3. Simular deploy e confirmar que nenhuma das 28 funções seria excluída.
4. Só então decidir merge e descongelar deploys.
