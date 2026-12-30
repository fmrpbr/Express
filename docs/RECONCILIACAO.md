# Reconciliação do Express Entregas e Express Delivery

Projeto `express-entregas-2-testes`. Referência consolidada [38d80de](https://github.com/fmrpbr/Express/commit/38d80de91e34ae66959e94fd57f34179b2e288c8). As 36 funções estavam ativas e as gerações dos pacotes permaneciam iguais às da coleta. Os sites principal e de rastreio mantiveram as versões 81d4916ea522da2b e b9a15068801372d5. Nenhum recurso remoto foi alterado durante a conferência.

## Resultado

Cada pacote tem uma revisão correspondente no histórico da branch unificada. Foram encontradas nove revisões distintas. Os 1.543 arquivos comparados incluem repetições entre pacotes. As referências identificam árvores de conteúdo equivalente, sem assegurar qual commit foi usado pela pessoa que publicou.

| Comparação com a base unificada | Funções |
|---|---:|
| Todos os arquivos operacionais iguais | 3 |
| Entrada e dependências analisadas iguais, demais arquivos diferentes | 8 |
| Entrada igual com diferenças em dependências ou inicialização | 25 |
| Entrada da função alterada | 0 |
| Pacote sem correspondência no histórico | 0 |

O [inventário original](INVENTARIO-FUNCOES.csv) contém os hashes dos ZIPs. O [mapa por função](RECONCILIACAO.csv) lista a região, a revisão e os módulos divergentes. O [manifesto](fontes-firebase.json) fixa os hashes do conjunto de arquivos por função.

Comparamos os arquivos JS, CJS e JSON da raiz de cada pacote, incluindo dependências declaradas e lockfiles. Apenas as quebras de linha CRLF foram normalizadas. Configurações de ambiente, credenciais, artefatos de compilação e testes ficam de fora. A comparação estática parte de cada exportação e segue as declarações locais e os módulos referenciados por require com caminho literal. Um módulo entra inteiro, inclusive rotinas que a função talvez não execute. A análise não garante equivalência de comportamento, inicializações indiretas, permissões ou serviços externos.

## Decisão de integração

Manter os módulos consolidados e preservar os anteriores pelo histórico do Git. A versão publicada de shop e as duas funções do iHub coincidem com a base. Não substituir os módulos atuais por cópias antigas incluídas nos outros pacotes. Não promover as 25 funções em bloco. Antes de uma publicação seletiva, conferir especialmente pagamentos e retorno do motoboy, notificações de cobranças, despacho iHub, expiração de pedidos e webhook do Mercado Pago. Fazer homologação com credenciais de teste antes de processar transações.

O Realtime Database tinha regras equivalentes às da base no levantamento anterior. A API Firebase Storage estava desativada e não havia release de regras Storage. O bucket de mídia do Cloud Storage tinha acesso uniforme e prevenção de acesso público aplicada. Nenhuma concessão pública foi encontrada nas políticas IAM dos dois buckets consultados fora dos artefatos de implantação. A consulta não auditou cada objeto. Não ativamos APIs nem publicamos storage.rules.

## Verificar e recuperar

Usar clone com histórico completo, Node 24 e dependências da raiz instaladas. Executar na raiz do repositório.

```sh
node scripts/verificar-funcoes.cjs > /tmp/express-funcoes.csv
diff docs/RECONCILIACAO.csv /tmp/express-funcoes.csv
node scripts/verificar-funcoes.cjs --recuperar onPushJobCreated /tmp/express-push-restaurado
```

A recuperação exige uma pasta nova e não faz deploy. Confirmamos que os 42 arquivos recuperados de onPushJobCreated correspondem ao pacote. Para verificar novamente os ZIPs originais em ambiente privado, usar a pasta com um arquivo por função, nomeado pelo identificador seguido de .zip.

```sh
python3 scripts/reconciliar-funcoes.py "$PASTA_ZIPS" > /tmp/express-fontes.json
diff docs/fontes-firebase.json /tmp/express-fontes.json
```

## Homologação local

- Build do navegador, npm run check e verificação de integração das páginas aprovados.
- 550 testes de aplicação e 62 testes no emulador aprovados. Os testes do emulador exigem as dependências de functions, tests/firebase-rules e tests/security.
- Corrigimos o teste de Pix automático para usar o simulador do Mercado Pago, rejeitar confirmação manual e processar a confirmação via webhook. A prova de dinheiro exige instruções de cobrança, troco e retorno sem maquininha. Os testes de rastreio incluem identificadores ausentes e malformados e preservam a exigência de validade.
- Nenhuma cobrança, entrega ou notificação real foi disparada pela homologação. Nenhuma alteração no piloto de corridas.
