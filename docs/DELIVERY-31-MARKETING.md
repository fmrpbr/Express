# Express Delivery 3.1 — Marketing e fidelização

Base 5e6ff4a. Ponto de retorno local backup/pre-marketing-5e6ff4a. As imagens são de homologação local com dados de teste. Nenhuma publicação ou migração foi executada nesta etapa.

## Operação

- Em Marketing, acompanhe visitas e pedidos por origem, pedidos com cupom, descontos e boas-vindas. São contagens do período. Visitas repetidas podem ocorrer e a relação entre pedidos e visitas não comprova o efeito da campanha.
- Use os recursos existentes de promoções por horário e reativação por inatividade (30, 60 ou 90 dias). Respeite a adesão a ofertas no aplicativo. Não há disparos externos automáticos.
- Marque primeiro pedido ao configurar o cupom. A validação definitiva ocorre na criação por loja e telefone normalizado. Pedidos registrados, inclusive cancelados ou expirados, contam. Em caso de interrupção durante a reserva, confira o índice de telefone e o pedido antes de qualquer intervenção.
- Em Fidelidade, cashback gera crédito de uso único na mesma loja. Meta de 1 a 50 pedidos e percentual de 1 a 90%. O cálculo usa os produtos após descontos do pedido que completa a meta, com arredondamento para baixo em centavos. Não inclui taxas nem entrega. Exige consentimento para guardar os dados e pedido elegível concluído. O percentual fica registrado no pedido. Mantenha o programa ativo até a apuração. Confira validade e mínimo antes de ativar. Não há saque, saldo residual ou combinação com cupom ou promoção.
- A sacola é opcional e local ao navegador e loja. Guarda identificadores de itens e opções, quantidades e validade por 24 horas. A recuperação confere o catálogo atual, descarta itens incompatíveis e exige revisão. Não restaura observações, endereço ou pagamento.

## Integração pelo Muse

1. Confira a base e o histórico. Integre a branch delivery/3.1-marketing ou aplique marketing.patch com git am, uma única vez.
2. Na raiz, execute `node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs`. Repita os fluxos em homologação isolada, inclusive concorrência entre cupons, conclusão, sincronização, resgate único e expiração da sacola.
3. Confirme o projeto express-entregas-2-testes, o destino de Hosting e as revisões ativas. Preserve as versões de Hosting e funções e o backup do banco antes de publicar. Confirme acesso privado aos índices de telefone e fidelidade. Pare se houver risco aos dados ou ao Express Entregas.
4. Publique seletivamente com `firebase deploy --project express-entregas-2-testes --only functions:shop,functions:expireShopOrders`. A função agendada sincroniza benefícios. Confira o resultado antes de liberar a interface.
5. Prepare o artefato completo do Hosting usando o processo vigente. Confira que apenas os arquivos do Delivery mudaram. O Hosting é compartilhado. Não substitua o site por www/loja nem publique outros destinos. Publique somente o destino confirmado.
6. Verifique a URL ativa no celular, PWA e desktop, a versão dos scripts, o painel autenticado, a vitrine e o checkout sem gerar pedidos fictícios. Confira o Express Entregas e os logs do agendador. Registre URLs e revisões.
7. Em caso de falha, restaure a versão anterior da interface. Antes de reverter funções, confira créditos emitidos e pedidos pendentes. Preserve os registros e use uma revisão compatível com benefícios já concedidos. Não restaure o banco sobre pedidos recentes.
