# Express Delivery 3.1 — estoque

## Operação

Acesse Mais → Estoque, o menu lateral ou Cardápio → Estoque. Busque um produto, informe o saldo livre e o mínimo, marque Controlar estoque e salve. A quantidade já exclui as reservas. O alerta visual aparece ao atingir o mínimo e acompanha a consulta de pedidos para lojas com controle ativo. Use Atualizar para rever alterações em outra sessão. Uma edição com revisão antiga é recusada. O controle nasce desligado e pode ser desativado sem apagar o saldo. Revise o saldo ao reativar, pois vendas sem controle não movimentam estoque.

O custo unitário é opcional. A margem bruta usa (preço base − custo) / preço base. Não inclui taxa, oferta, adicional ou frete. Não representa lucro líquido ou custo histórico. Controle por produto, sem inventário separado para opções e insumos.

## Integração

A função shop atende listStock e saveStock para a própria loja aprovada. catalogs/{uid}/inventory contém items e holds. Não há migração. A reserva do carrinho é transacional por loja e agrega componentes de combos e linhas avulsas. Pix em aberto e agendamentos reservam na criação. Recusa, expiração e cancelamento do pedido da loja devolvem unidades uma vez. Despacho ou conclusão da retirada encerram a reserva sem devolver. Cancelar apenas a corrida de motoboy não cancela a venda. Produto manualmente pausado permanece pausado após reposição.

Reserva e pedido são transações distintas. Se a função for interrompida antes da gravação da venda, a consulta do painel recupera reservas órfãs com mais de 15 minutos. Antes de ajustar saldos manualmente, conferir pedidos e atualizar o painel. Sem alteração de regras, assinaturas ou cobrança.

## Publicação pelo Muse

1. Integrar o patch sobre edc47e3 ou aplicar o commit da branch delivery/3.1-estoque à base publicada compatível, sem sobrescrever mudanças posteriores. Verificar integração dos planos e do pedido mínimo.
2. Executar na raiz
```
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs
```
3. Homologar em ambiente isolado com RTDB e duas sessões. Disputar as últimas unidades, repetir a mesma solicitação, conferir Pix expirado, recusa, cancelamento agendado, combo com avulso, retirada concluída, reposição e edição concorrente. Validar acesso do lojista e ausência de custos na vitrine. Capturas anexas usam dados locais e banco em memória.
4. Confirmar projeto express-entregas-2-testes e Hosting que atende www.expressentregas.com.br/loja/. Guardar revisão da função shop, versão ativa do Hosting e backup protegido dos catálogos e pedidos. Verificar privacidade de catalogs e compatibilidade da função de expiração agendada com a versão nova. Interromper se houver risco de sobrescrita ou perda.
5. Publicar primeiro functions:shop e functions:expireShopOrders. Confirmar as revisões implantadas. Em seguida, publicar o alvo Hosting correto com artefato completo e diferenças restritas ao Delivery. Não publicar este ZIP como site.
6. Conferir o domínio e a PWA com conta autorizada, cardápio, estoque, sacola, checkout e Express Entregas. Não criar dados fictícios em produção. Registrar versões, URL e evidências.
7. Em regressão, reverter o Hosting. Se já houver produtos controlados, pausar novas vendas afetadas e conciliar reservas antes de voltar a uma função sem controle de saldo. Preservar dados e históricos. Não restaurar backup por cima de vendas novas.
