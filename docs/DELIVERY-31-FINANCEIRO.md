# Express Delivery 3.1 — financeiro

## Operação

No dashboard do lojista, abrir Mais → Financeiro ou Relatórios → Financeiro. A data usa Brasília. Dia e Mês alternam o resumo e o CSV. Caixa e lançamentos sempre se referem ao dia escolhido.

- Vendas entram no recebimento confirmado. Pix usa a confirmação Pix. Dinheiro e cartão usam confirmação do pagamento, inclusive ao retirar. Em registros antigos sem horário utilizamos a criação como referência. Pendências usam a data do pedido. Cancelados com confirmação anterior aparecem para conferência, sem emitir reembolso.
- O total recebido já inclui os adicionais cobrados do cliente e os descontos aplicados. Deduzimos o valor do motoboy incluindo retorno uma vez, as taxas configuradas como absorvidas pela loja e as despesas. Somamos outras receitas. A linha de maquininha detalha a parte de crédito e débito já deduzida. Não há consulta à adquirente. Conferir o extrato e lançar apenas diferenças.
- O custo dos produtos é capturado na precificação do novo pedido, incluindo componentes de combos e excluindo custos de opções extras. Se faltar custo em uma venda, o lucro do período fica indisponível. Não há recálculo retroativo ou alteração de pedidos antigos. O resultado estimado não substitui contabilidade.
- A abertura mais vendas em espécie, entradas físicas e suprimentos menos despesas físicas e sangrias formam o esperado na gaveta. Para retirar dinheiro de uma corrida já descontada no resultado, use sangria. Não lançar novamente como despesa. A diferença é o contado menos o esperado.
- O fechamento salva os totais conferidos, bloqueia lançamentos manuais do dia e mantém as vendas funcionando. A conferência é feita por revisão do livro e resumo das vendas. Pagamentos podem mudar em paralelo. Atualizar para conferir avisos de divergência e reabrir com justificativa se necessário. Correções preservam os registros anteriores. Não incluir dados pessoais nas descrições.

## Publicação pelo Muse

1. Conferir a integração de 8fc882c e dependências na base atual. Aplicar o commit da branch delivery/3.1-financeiro ou o patch uma única vez. Preservar alterações posteriores.
2. Rodar na raiz
```
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs
```
3. Homologar com RTDB isolado. Validar duas lojas, custo ausente, reajuste, Pix, retirada, dinheiro, cartão, devolução de maquininha, cancelamento, CSV e dois operadores tentando fechar o mesmo caixa. As capturas do pacote mostram dados de teste locais.
4. Verificar express-entregas-2-testes, site do domínio www.expressentregas.com.br, regras privadas de shopOrders e negação de acesso direto a shopFinance. Preservar a revisão atual de shop e a versão do Hosting. Fazer cópia protegida dos nós financeiros existentes. Parar se houver conflito de dados ou permissões.
5. Publicar functions:shop e depois o Hosting confirmado com o artefato completo e diferenças restritas ao Delivery. Não publicar este ZIP como site. Sem alterações de regras, gateway ou assinaturas.
6. Conferir a interface autenticada no domínio e na PWA, comparar com recebimentos reais sem criar lançamentos fictícios, validar checkout, estoque e Express Entregas. Guardar evidências e versões. Em regressão restaurar Hosting e shop preservados sem apagar shopFinance ou sobrescrever pedidos. A revisão antiga não captura custos para novas vendas.

O livro diário fica em shopFinance/{uid}/{ano-mês}/{data}. A consulta usa o índice existente de shopOrders por storeUid e lê o histórico da loja. Monitorar volume e latência antes de ampliar para lojas com alto volume.
