# Perfil privado do Express Delivery

Esta revisão mantém o banco existente e as permissões por finalidade. O cliente pode optar por compartilhar nome, telefone e até cinco endereços entre as lojas do Delivery no aparelho reconhecido. O perfil central é opcional. Compras como visitante continuam disponíveis. Não há migração, fusão por telefone, login novo ou recuperação entre dispositivos nesta revisão.

## Limites de acesso

- `expressProfile`, `updateExpressProfile` e `revokeCrossStore` usam a sessão Express. Ativar em Meu perfil requer a sessão de uma loja e escolha explícita. A compra com consentimento também pode iniciar o perfil.
- `customerProfile` e ações de edição, download e remoção por loja exigem a sessão do cliente. Código e telefone ficam restritos ao fluxo do pedido. O vínculo central é independente. Uma sessão local sozinha não revela os endereços centrais.
- `customerMetrics` e a operação antiga `listCustomers` retornam apenas totais da loja aprovada que fez a chamada. Não há pesquisa individual nem exportação para lojistas. As métricas consideram histórico autorizado, inclusive pedidos criados que podem não ter sido concluídos. Não são métricas financeiras. Grupos pequenos podem permitir inferências.
- A loja ainda recebe os dados dos próprios pedidos. A fidelidade continua separada por loja. Nos novos pedidos o crédito depende do vínculo registrado em shopCustomerOrders. A regra anterior permanece para pedidos legados. As regras do banco e o Express Entregas não foram editados.
- Sessões antigas válidas permanecem compatíveis. As novas consultas usam um identificador para ler um registro e validam o segredo da sessão. A compatibilidade antiga ainda pode ler a coleção no servidor. Não registrar dados de sessão em logs.
- Sessões de 180 dias são locais. Se o aparelho ou a sessão for perdido, um pedido sem prova válida não recupera o cadastro anterior. Definir e validar a recuperação por identidade verificada antes de migrar cadastros. Não vincular históricos pelo número informado. Manter um canal de atendimento para pedidos de privacidade.
- A preferência de marketing segue separada do endereço. Esta revisão não envia campanhas. Revisar retenção, registros de consentimento antigos e recuperação com o responsável por privacidade antes da ativação geral.

## Publicação pelo Muse

1. Projeto esperado `express-entregas-2-testes`. Confirme o domínio www.expressentregas.com.br e o site no Console. O Hosting padrão deste repositório aponta para rastreamento. Não publique a raiz nem faça deploy geral.
2. Registre as versões ativas do Hosting e das duas funções, salve cópia privada restaurável do RTDB e confirme acesso aos artefatos e configurações anteriores. Crie um canal exclusivo de restauração com `firebase hosting:clone "$SITE:live" "$SITE:$BACKUP" --project express-entregas-2-testes`. Se faltar uma cópia ou houver divergência não reconciliada, interrompa.
3. Use a revisão completa no GitHub. Execute a suíte abaixo com Node 24. Valide também em ambiente isolado com o runtime de produção, duas lojas, checkout pelo link e chat, pedido visitante, edição de endereço, revogação, download pessoal e fidelidade. Não use dados fictícios em produção.
4. Atualize somente as funções `expireShopOrders` e `shop` do código default. O agendador usa a mesma lógica de fidelidade e deve ser atualizado primeiro. Confirme o resultado de cada etapa. Não publique regras ou outras funções.
5. Use um firebase.delivery.json separado com o site correto e a configuração completa de Hosting preservada. Aplique apenas os seis arquivos web indicados no manifesto sobre o artefato COMPLETO ativo. Confira os hashes e valide em canal de prévia. Uma prévia de Hosting também pode chamar o banco real. Promova apenas se o release ativo ainda for o registrado.
6. Valide /loja/, /loja/vitrine/?aba=perfil, o painel do lojista e a raiz do Entregas no domínio publicado. Confira PWA e cache. Não exporte dados reais para teste. Registre URLs, versões, capturas sem dados pessoais e pendências.
7. Se houver falha, interrompa a promoção. Restaure o Hosting do canal reservado se não houve publicação posterior. Mantenha a proteção do backend. Restaurar uma função antiga pode reabrir acesso a contatos. Em caso de risco, bloquear a função afetada e corrigir antes de retomar. Não restaure o banco sobre pedidos novos.

```bash
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs
firebase deploy --only functions:expireShopOrders --project express-entregas-2-testes
firebase deploy --only functions:shop --project express-entregas-2-testes
firebase hosting:channel:deploy "$PREVIEW" --config firebase.delivery.json --project express-entregas-2-testes --expires 1d
# Após validação e conferência da versão live
firebase hosting:clone "$SITE:$PREVIEW" "$SITE:live" --project express-entregas-2-testes
```
