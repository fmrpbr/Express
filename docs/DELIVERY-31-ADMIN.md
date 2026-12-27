# Superpainel administrativo do Express Delivery

Integre delivery/3.1-admin sobre 6dd9a08 (Marketing) ou aplique admin.patch com git am uma única vez. Se Marketing ainda não estiver publicado, siga também o roteiro DELIVERY-31-MARKETING.md para as dependências. O ponto de retorno local é backup/pre-admin-6dd9a08.

## Uso e limites

Na conta com permissão administrativa, abra Lojas e aprovações. Os totais abrangem todas as lojas. Pausadas são parte das aprovadas. A fila prioriza pendências e carrega até 100 por vez. Busca e filtros atuam nos registros carregados. Atualizar reinicia a fila. A verificação de configuração considera produtos, Pix e horários e serve para triagem.

Consulte o resumo mensal sob demanda. Recebimentos são registros manuais, projeções são simulações e vencimentos a conferir são datas anteriores a hoje no mês corrente sem valor recebido. Não há cobrança automática. Em Vendas, a taxa de aceite usa todos os pedidos dos últimos 30 dias como denominador. O bruto aceito inclui taxas e não representa receita da plataforma.

## Publicação pelo Muse

1. Rode `node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs`. Confira em homologação as contas administrativa e de lojista, filtros, paginação, consulta financeira e vendas.
2. Confirme projeto express-entregas-2-testes, destino compartilhado e revisões publicadas. Preserve backup das revisões e do banco. Interrompa se houver risco para outros serviços.
3. Para este incremento, publique `firebase deploy --only functions:shop --project express-entregas-2-testes`. Depois publique somente o Hosting confirmado com o artefato completo, preservando as demais rotas e conferindo as diferenças. Nenhuma migração é necessária.
4. Valide na URL ativa o acesso administrativo, o isolamento do lojista, os totais, a navegação no celular, PWA e desktop e o Express Entregas. Não crie dados fictícios. Registre URL e revisões. Em caso de regressão restaure Hosting e função anteriores, sem substituir o banco.

As capturas anexas são locais com dados isolados para teste.
