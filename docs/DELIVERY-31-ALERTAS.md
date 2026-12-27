# Express Delivery 3.1 — Central de avisos

Integre delivery/3.1-alertas ou aplique alertas.patch sobre fe6870a. Referência local backup/pre-alertas-fe6870a. Dependência da etapa Operação com adminStoreSales e operations já publicados.

## Funcionamento

No painel lojista, uma mesma etapa urgente gera lembrete visual após cinco minutos de urgência observada. Aos dez minutos passa a prioridade máxima e repete a cada cinco minutos enquanto persistir. Respeita as preferências e o silenciamento da etapa. Aguardar pagamento do cliente não gera essa repetição. A atualização depende das consultas bem-sucedidas com a página ativa.

No Superpainel abra Operação, analise as lojas e escolha Acompanhar no detalhe de cada loja. Até cinco lojas por sessão. A cada cinco minutos com a seção visível, o painel consulta as lojas selecionadas em sequência. Cada leitura usa o histórico da loja no servidor. Monitore custos, especialmente com várias abas.

A central registra os totais iniciais não nulos e mudanças nas contagens de Pix aguardando conferência, preparo não iniciado e preparo atrasado. Trocas de pedidos que mantêm o mesmo total não geram novo aviso. Registra falha e recuperação de consulta. Os 40 avisos mais recentes ficam na memória da aba. Marcar como lido não resolve pedidos. Atualizar a lista preserva lojas aprovadas ainda carregadas. Reiniciar a análise, perder acesso à lista ou recarregar a página encerra o acompanhamento. Não há push em segundo plano, envio externo ou comprovante de leitura dos lojistas.

## Publicação pelo Muse

1. Na raiz execute `node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs`. Confira em homologação a mudança de etapa, o silenciamento, os avisos e a suspensão ao ocultar a aba.
2. Confirme projeto express-entregas-2-testes e destino de Hosting. Preserve versão anterior e backup. Para este incremento publique apenas o Hosting confirmado com o artefato completo, garantindo que apenas os arquivos do Delivery mudaram. Não há função ou regra nova. Interrompa em caso de risco ao Express Entregas.
3. Valide a URL publicada em desktop, celular e PWA com contas autorizadas sem criar pedidos fictícios. Confirme as versões de central.js e loja.js e registre a revisão. Em regressão restaure o Hosting anterior.

Imagens de homologação local com dados de teste. Publicação pendente.
