# Express Delivery 3.1 — primeira etapa

Base revisada em fmrpbr/Express, commit 18b693a. Levantamento do código local e testes em memória. A versão publicada e os dados de produção não foram consultados.

## O que aproveitar e o que desenvolver

| Área | Evidência no repositório | Próxima entrega |
|---|---|---|
| Assinaturas | shop-subscriptions.js mantém catálogo, histórico, oferta Fundador, projeção e conferência manual | Manter bloqueios e cobrança desligados. Antes da ativação, definir aceite, transição de lojas atuais e conciliação idempotente |
| Catálogo | shop.js já valida 500 produtos na inclusão e na importação. saveProduct guarda disponibilidade, preço, opções e foto | Estoque opcional por item. Preservar itens sem controle, tratar pedidos simultâneos e devolver saldo uma única vez no cancelamento |
| Promoções | shop-promotions.js já calcula combos, leve X pague Y e descontos. shop-loyalty.js mantém fidelidade | Reutilizar cálculo e validar compatibilidade com estoque de componentes |
| Financeiro | shop.js calcula ticket e produtos mais vendidos. loja.js já mostra faturamento, taxas e corrida | Separar caixa de vendas, custos e margem. Guardar custo histórico por item antes de apresentar lucro |
| Operação | loja.js tem central de pedidos, alertas e comandas. approvedStore usa o perfil do titular | Criar vínculos e permissões por funcionário antes de liberar cozinha e caixa |
| Marketing | shop-customers.js registra consentimentos e campanhas | Preservar finalidade e revogação antes de automatizar campanhas e recuperação de carrinho |
| Administração | Há aprovação de lojas, vendas por estabelecimento, painel de assinaturas e histórico | Agregar por cidade e plano, distinguir projeção de receita efetivamente recebida |
| IA | chat-loja.js e chat-loja-ui.js oferecem fluxo de pedidos. Tokens das assinaturas são registros manuais | Definir provedor, orçamento, medição e tratamento de dados antes de comercializar uso automático |

## Comparação de planos

Em Mais → Planos e assinaturas, selecione a loja no perfil administrador e abra Comparar limites e recursos. O lojista abre a comparação diretamente. A consulta usa a condição registrada, inclusive o preço e os recursos preservados no contrato, ou permite simular o catálogo atual. Ao vencer a condição temporária a referência passa a ser o Inicial. Sem adesão, a referência é acesso integral.

A contagem inclui produtos pausados. O teto técnico de 500 prevalece inclusive em planos sem limite comercial. Agendamento habilitado por padrão pode aparecer mesmo sem pedidos agendados. A análise indica configuração, não consumo. Considera frete promocional, fidelidade, cupons e promoções habilitados, inclusive programados. Não estima uso de funcionários, fotos adicionais ou IA.

Em Benefícios individuais, o administrador pode ampliar vagas e incluir recursos sem trocar o plano nem alterar a cobrança. Benefícios permanecem na loja até a remoção explícita. Para limpar, desmarcar as opções, indicar zero e registrar o motivo. A revisão compartilhada impede sobrescrever uma mudança administrativa concorrente. A operação grava apenas em shopSubscriptions, incluindo grants e histórico. Não concede acesso a clientes, dados de outras lojas ou ações administrativas. O simulador não é utilizado como autorização operacional.

## Homologação e publicação pelo Muse

1. Conferir a base 18b693a e os commits anteriores no destino. Aplicar apenas os patches ausentes na ordem. Preservar alterações posteriores. Não publicar o ZIP.
2. Rodar na raiz
```
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs
```
3. Em ambiente isolado, conferir 35 produtos contra 30 no Inicial e conceder 60 vagas e agendamento. Confirmar 25 vagas e ausência da pendência. Conferir outra loja sem alteração, revogar e confirmar retorno ao padrão. Validar alteração concorrente e perfil sem permissão. Não usar dados de teste em produção.
4. Antes de publicar, confirmar projeto express-entregas-2-testes, alvo Hosting do domínio www.expressentregas.com.br, regras privadas de shopSubscriptions, cópia protegida do nó, versão do Hosting e revisão anterior de shop. Parar se houver conflitos ou risco a dados.
5. Publicar somente functions:shop e, após validação, o Hosting completo do alvo confirmado com diferenças restritas ao Delivery. Sem alterações no Express Entregas, regras ou cobrança.
6. Conferir os painéis autenticados, a PWA, o catálogo e o checkout no domínio publicado, sem criar pedidos fictícios. Registrar versões e evidências. Em regressão restaurar Hosting e shop preservados, sem excluir históricos ou concessões.
