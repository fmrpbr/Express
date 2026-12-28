# Express Delivery 3.2 • Segurança e privacidade

## Resultado da revisão local

A saída da vitrine deixava acessos de lojas no navegador. Agora a saída limpa a conta, os tokens locais de lojas, favoritos, recentes, escolhas locais, sacolas e chat. As outras abas atualizadas da mesma origem recebem o aviso de saída. O identificador de navegador reconhecido permanece. A sessão do lojista e as notificações da loja são preservadas.

A função exige o identificador associado à sessão da conta central e revalida o token na transação de saída. A revogação alcança todas as sessões daquela conta com o mesmo identificador. Outros navegadores continuam conectados. Esse identificador pode ser copiado e não comprova a identidade física do aparelho. Os tokens antigos de lojas são removidos localmente, sem revogação geral no servidor. Sem rede, a interface alerta quando não consegue confirmar a revogação. Falhas de gravação de auditoria geram aviso sem dados pessoais.

| Área | Verificação e limites |
|---|---|
| Realtime Database | No emulador, leitura e escrita diretas foram negadas para visitante, lojistas de duas lojas, motoboy e administrador nos campos testados de contas, credenciais e pagamentos Mercado Pago, auditoria, suporte e equipe. |
| Storage | As regras locais bloqueiam acesso direto. Falta conferir a versão publicada. |
| Equipe e suporte | O backend verifica loja e papel para ações de equipe. Suporte usa autorização da loja ou administrador e validação do pedido no fluxo do cliente. O teste de regras não cobre todos os caminhos do Admin SDK. |
| Retenção | Prazos encontrados no código incluem 180 dias para sessões e aparelhos, 365 para ofertas e 730 para perfis e reutilização entre lojas. A expiração em consultas não garante exclusão física. |
| Exclusão | Há remoção de vínculos e supressão de dados de pedidos encerrados elegíveis. Revisar chamados, texto livre, registros de auditoria, backups e obrigações legais antes de automatizar exclusões. |

Os testes locais passaram em 490 casos Node, 43 casos no emulador e uma verificação do espelho histórico. O Chromium com respostas simuladas confirmou a saída em duas abas e a falha de rede. A verificação histórica usa as revisões originais e não certifica o estado atual de produção. Esta revisão técnica parcial não certifica conformidade com a LGPD.

## Integração pelo Muse

1. Usar a branch delivery/3.2-privacidade ou aplicar privacidade.patch com git am em uma branch limpa baseada em f2f6f18ee058f868ae104c7995394012ebd69202. Não aplicar duas vezes. Conferir diferenças com o código efetivamente publicado, inclusive Pix manual e alterações posteriores. Interromper se houver divergência sem conciliação.
2. Confirmar projeto, site, função e revisão ativa. Registrar release anterior do Hosting e revisão da função e verificar backup recuperável antes de qualquer mudança crítica. A tag local backup/pre-privacidade-f2f6f18 cobre somente código.
3. Validar em homologação que os clientes atuais e PWA enviam deviceId ou accountDeviceId nas operações de conta. Testar dois navegadores, duas abas, perda de rede, retorno pelo histórico, sessão expirada, troca de loja, acesso do lojista e checkout. Verificar cache antigo e carregamento de sessao-cliente.js antes dos scripts principais.
4. Integrar somente os arquivos web alterados do Delivery sobre o artefato vigente e a alteração de shop-customers.js na função shop. Excluir testes do artefato público. Conferir o manifesto completo do Hosting para preservar arquivos e rotas do Express Entregas. Não publicar regras, outras funções ou a árvore inteira desta branch.
5. Após validação, publicar a interface compatível e depois shop. Conferir no site real com acessos autorizados, sem pedidos fictícios. Se houver regressão, restaurar a revisão anterior da função e a release anterior do Hosting. Não restaurar sessões revogadas nem sobrescrever dados.
