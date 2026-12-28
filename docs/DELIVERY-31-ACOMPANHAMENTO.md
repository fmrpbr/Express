# Express Delivery 3.1 — Acompanhamento do cliente

Integre delivery/3.1-acompanhamento ou aplique acompanhamento.patch sobre 8edb8c2, uma única vez. Referência local de retorno backup/pre-track-8edb8c2.

## Funcionamento

A linha do tempo usa os eventos existentes de orderStatus no checkout, na consulta por código e telefone e nos cartões da vitrine. As datas seguem o horário de Brasília. O acompanhamento aberto consulta a cada 30 segundos com a página visível e avisa na tela quando muda a etapa. Na vitrine uma consulta por vez fica ativa. Para retomar outro pedido, toque novamente em Acompanhar. Não há push para o cliente com a página fechada.

O preparo usa o início registrado e o prazo salvo no pedido. Retirada usa o tempo específico da loja e não abre rastreio. As vendas antigas sem esses dados mostram as etapas disponíveis.

A chegada depende de coleta confirmada, link oficial ativo, trecho até o cliente, GPS recente e cálculo de rota disponível. Na origem https://www.expressentregas.com.br o painel consulta /rastreio/rota por POST no máximo uma vez por minuto por acompanhamento contínuo. A rota usa o orçamento compartilhado existente. Monitore o consumo. O mapa abre pelo link oficial. Nenhuma coordenada nova é gravada pela interface.

## Publicação pelo Muse

1. Execute `node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs`. Verifique as dependências dos incrementos anteriores.
2. Confirme o projeto express-entregas-2-testes, o destino de Hosting, o domínio e a rota existente. Preserve backup e revisões ativas. Interrompa em caso de divergência ou risco para o Express Entregas.
3. Para este incremento publique `firebase deploy --only functions:shop --project express-entregas-2-testes`. Depois publique somente o destino confirmado de Hosting com o artefato completo. Confira a inclusão de loja/acompanhamento.js, as versões da loja e da vitrine e a preservação das demais rotas.
4. Em homologação valide Pix, pagamento presencial, retirada, agendamento, corrida, coleta, chegada, entrega, cancelamento e avaliação. Confira GPS desatualizado e indisponibilidade de rota. Na URL publicada use apenas pedidos reais autorizados, sem registrar telefones, links privados ou tokens no relatório. Verifique PWA, celular e desktop e registre URL e revisões. Em regressão restaure as versões anteriores do Hosting e da função sem substituir o banco.

As capturas são de testes locais com pedidos e rota simulados. Publicação e confirmação com corrida real pendentes.
