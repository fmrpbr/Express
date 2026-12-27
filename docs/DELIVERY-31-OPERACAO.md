# Express Delivery 3.1 — Operação

Base e8e282d. Integre delivery/3.1-operacao ou aplique operacao.patch uma única vez sobre o Superpainel. Referência local de retorno backup/pre-ops-e8e282d.

## Leitura do painel

Em Lojas e aprovações, consulte Operação em lotes de até cinco lojas aprovadas carregadas. Carregue mais lojas quando necessário. Os resultados ficam na sessão, ordenados pelo número de tipos de alerta. Reinicie para consultar novamente. A consulta é manual e não dispara mensagens. Cada loja usa o índice storeUid existente, que lê o histórico da loja no servidor antes de filtrar. Monitore volume e custo em lojas grandes.

- Pedidos por data de criação nos últimos 30 dias, comparados aos 30 anteriores. Bruto aceito inclui taxas e depende do status atual. Sem percentual quando o período anterior tem valor zero.
- Cinco minutos de espera para iniciar preparo após confirmação ou início previsto, o que ocorrer por último. Cinco minutos para conferir Pix informado. Preparo atrasado quando passa o prazo positivo registrado a partir do início. Recorrência a partir de três atrasos concluídos com horários conhecidos.
- Expiração sem aviso de Pix é um indício de desistência. Confira separadamente os casos expirados após aviso de pagamento. A análise não mede carrinhos locais abandonados.
- A ação adminStoreSales mantém a autorização administrativa e a resposta anterior por padrão. O parâmetro operations habilita os agregados. Não há novas gravações ou mudanças de regras.

## Muse

1. Confira as dependências das etapas anteriores e execute `node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs`. Valide em homologação com contas de administrador e lojista.
2. Confirme projeto express-entregas-2-testes, destino e revisões ativas. Preserve backup e versões de retorno. Interrompa se houver risco a dados ou rotas compartilhadas.
3. Para este incremento publique `firebase deploy --only functions:shop --project express-entregas-2-testes`. Publique o Hosting confirmado com o artefato completo conferindo que apenas o Delivery mudou.
4. Homologue a URL publicada com dados reais sem criar pedidos. Confira acesso, horários, totais, PWA, celular, desktop e Express Entregas. Registre URL e revisões. Em regressão restaure Hosting e função anteriores sem sobrescrever o banco.

Capturas locais com dados isolados de teste. Publicação pendente.
