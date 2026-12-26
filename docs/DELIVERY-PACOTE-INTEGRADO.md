# Express Delivery · pacote integrado

Base de integração c61573b, após o PR 73. Site esperado www.expressentregas.com.br e projeto express-entregas-2-testes. Publicação pelo Muse. Não há migração em lote nem provisionamento de outro projeto.

## O que muda

| Área | Disponível nesta revisão | Limites |
| --- | --- | --- |
| Conta Express | Em Perfil, vincular, recuperar ou desvincular com acesso Google verificado ou telefone confirmado por SMS. App Firebase nomeado com autenticação em memória. | Requer provedor ativo, vínculo no aparelho de origem e o mesmo acesso no destino. O usuário seleciona até 20 históricos com permissão e sessão local válida. |
| Painel | Em Relatórios, comparação de 7 ou 30 dias com o intervalo anterior, gráfico em blocos de 24 horas, pico em horário de Brasília e recusas ou cancelamentos. | Receita usa a definição existente de pedidos aceitos. Não é conciliação financeira. |
| Início | Favoritas em destaque, recentes, ofertas e ordenação por entrega grátis. Busca com comparação de até cinco produtos. | Usa catálogo público e escolhas locais. Não coleta localização nem infere proximidade. |
| Administração | Lojas aprovadas, pendentes, bloqueadas e pausadas e distribuição por cidade. Vendas por loja sob demanda, últimos 30 dias. | A lista de aprovações continua limitada a 100 itens. Totais de lojas consideram todas. O bruto inclui taxas. Não consolida GMV global, comissões ou mensalidades. |
| Marketing | Mais → Divulgação. Um destaque de cupom por loja, por até sete dias e limitado à vigência do cupom. Novos, uma compra, frequentes e inativos há 30, 60 ou 90 dias. | Histórico autorizado de pedidos criados, não necessariamente concluídos. O cliente ativa os destaques por loja, por até 12 meses. O cupom continua público. Sem disparos, carrinhos abandonados, venda de anúncios ou exportação. |
| Muse | Comparação de preços com base no catálogo e sugestão operacional baseada no horário de pico e no produto com maior volume. | Lógica local determinística. Não há modelo generativo novo, OCR ou alteração autônoma de preços. |
| Express Club | Ofertas autorizadas, progresso de fidelidade e vencimentos na carteira do perfil. | Benefícios reais de cada loja. Sem pontos monetários globais, cashback, assinatura ou cobranças. |

## Privacidade e operação

- A sessão do perfil central é independente da conta de lojista. Com Google, exige-se o provedor Google e email verificado. Com telefone, exige-se o provedor telefone e o número confirmado correspondente ao perfil. A autenticação deve ter no máximo dez minutos. O telefone informado no pedido não recupera cadastros.
- Para vincular, é necessário apresentar o acesso local ao perfil central. Nenhuma ficha de loja é incluída por padrão. A seleção exige também a sessão local válida da loja, o mesmo telefone e consentimento de histórico. A recuperação cria novas sessões e mantém a política existente de até três sessões por perfil. Sessões antigas podem expirar.
- O acesso autenticado Firebase usado para a operação se encerra em seguida. O perfil restaurado permanece no navegador pessoal. Desvincular impede futuras recuperações e preserva as sessões anteriores. Apagar o cadastro Delivery não exclui a identidade Firebase Auth compartilhada com outros serviços.
- As favoritas são combinadas pelo cliente em Perfil → Lojas favoritas → Salvar favoritas no perfil Express. Até 30 lojas. A recuperação evita sobrescrever favoritas e sessões locais já presentes. Usar navegador pessoal separado, sem dados de outro consumidor.
- O cadastro central precisa estar ativo no aparelho de origem. Não há recuperação retroativa por telefone, nome ou código de pedido. Se o primeiro aparelho já tiver sido perdido sem vínculo anterior, usar atendimento com verificação independente.
- Novos caminhos RTDB privados shopDeliveryAccounts e shopDeliveryCampaigns. Os arquivos de regras não foram alterados. A revisão depende da negação por padrão na raiz, como na base. Verificar as regras efetivas antes de liberar. As funções administram os vínculos, campanhas, favoritas e opções de consentimento. Não registrar tokens, SMS ou conteúdo pessoal.
- Nenhuma função do Express Entregas precisa de publicação. A função shop continua compartilhando fluxos do Delivery. Não há alteração de preços ou regra de entrega.

## Roteiro de validação e publicação para o Muse

1. Confronte a revisão completa no GitHub com a versão ativa. Confira as duas aplicações, as regras efetivas de leitura e escrita, projeto, região southamerica-east1 e o site que atende o domínio. Não use o Hosting padrão do firebase.json que aponta para rastreamento. Não instale segredos no código.
2. Antes de alterações críticas, faça backup privado e restaurável do banco, da configuração Auth e das versões de shop e Hosting. Registre IDs, data e responsáveis. Confirme que a restauração funciona em ambiente isolado. Crie canal de restauração exclusivo. Pare se não houver cópia válida, se houver concorrência de publicações ou risco de perda.
3. Reproduza os testes na revisão completa. Teste a função também com runtime Node 22 e emuladores. Para recompilar o SDK use a versão do lockfile. O bundle compilado acompanha a revisão. A configuração pública existente /firebase-config.js deve fornecer o authDomain, a apiKey e o projectId corretos. Não reutilize credenciais administrativas.
4. Confira Google e telefone em Firebase Authentication, domínio autorizado, tela de consentimento, provedores vinculados, reCAPTCHA, política regional para Brasil, limites e custos do SMS. Não habilite cobranças sem orçamento aprovado. Somente habilite provedores após conferir impacto nos outros apps do projeto. Teste login real e recuperação em dois aparelhos autorizados. Se algum provedor estiver indisponível, não publique a interface como pronta.
5. Execute em homologação com dados isolados. Validar recusa sem sessão, recuperação autorizada, desvinculação, expiração, favoritos, consentimento de oferta, cancelamento da campanha, visualização em outra loja e relatórios de administrador. Verificar que o lojista não recebe dados cadastrais. Verificar SMS e Google em Android e PWA instalada. Testar carrinho, cupom, Pix, retirada, checkout, pedido por chat, fidelidade e integração com motoboy. Nenhum pedido fictício em produção.
6. Para publicar, use o repositório completo e atualizado. Somente a função shop muda nesta entrega. A função agendada expireShopOrders deve permanecer na revisão anterior validada ou superior. Não publique todas as funções. O canal de prévia de Hosting pode atingir o backend real.
7. Em configuração separada firebase.delivery.json, preserve a configuração integral do site correto. Inclua todos os arquivos da versão ativa e aplique apenas os seis caminhos web do manifesto. Não publique o diretório incremental sozinho. Mantenha arquivos de teste e relatórios fora da raiz publicada. Compare hashes e confira se há algum arquivo preexistente com o nome do bundle novo. Pare em caso de divergências não conciliadas.
8. Verifique a prévia e confirme que a versão live ainda é a mesma antes de promover. Confira /loja/, /loja/vitrine/, /loja/vitrine/?aba=perfil, / e a PWA, com cache frio e quente. Use contas de teste apenas em homologação. Em produção use somente acessos autorizados e dados reais. Registre versões e resultados sem informações pessoais.
9. Em regressão, suspenda a promoção. Se live ainda for a versão recém-publicada, restaure o canal de backup. Não restaure o backend antigo se isso anular revogações ou expor dados. Corrija o componente afetado mantendo os controles mais recentes. Não reimporte backup sobre pedidos posteriores.

### Comandos por etapa

Defina SITE, BACKUP e PREVIEW após confirmar o site e canais exclusivos. Execute cada etapa separadamente após validar a anterior.

```bash
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs
npm run build:delivery-account
firebase hosting:sites:list --project express-entregas-2-testes
firebase hosting:clone "$SITE:live" "$SITE:$BACKUP" --project express-entregas-2-testes
firebase deploy --only functions:shop --project express-entregas-2-testes
firebase hosting:channel:deploy "$PREVIEW" --config firebase.delivery.json --project express-entregas-2-testes --expires 1d
firebase hosting:clone "$SITE:$PREVIEW" "$SITE:live" --project express-entregas-2-testes
```

### Restauração exclusiva do Hosting, só em caso de regressão confirmada

```bash
firebase hosting:clone "$SITE:$BACKUP" "$SITE:live" --project express-entregas-2-testes
```

### Conferência da base

Na preparação do pacote, os cinco arquivos web preexistentes alterados foram comparados byte a byte no domínio e corresponderam à base c61573b. O sexto, loja/vitrine/account.bundle.js, é novo. Esta conferência não atesta a revisão da função remota. Repetir a verificação antes de promover o canal. O build do SDK requer as dependências do projeto já instaladas com o lockfile.
