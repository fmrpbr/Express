# Assinaturas do Express Delivery · piloto

## Operação

No painel Delivery, abra Mais → Planos e assinaturas. O menu lateral do lojista também oferece o acesso. A conta administrativa usa a mesma seção para gerenciar as condições. A conta de loja consulta o catálogo previsto e sua condição. A autorização é feita na função shop.

- Inicial gratuito, Profissional a R$ 29,90 e Premium a R$ 49,90. A comissão da plataforma é zero. Taxas de pagamento e corridas permanecem separadas.
- Para criar um plano, escolha Novo plano, defina limites, suporte, IA e recursos, informe o motivo e salve. Produtos com limite zero indicam quantidade ilimitada. Preços são armazenados em centavos.
- Em Gestão por loja, confira nome e slug, selecione a condição e confirme. Cada atribuição começa no momento do registro e substitui a anterior. Defina a duração total em dias incluindo degustação ou use zero para prazo aberto. Preços e recursos são copiados na adesão. Uma alteração posterior do catálogo não muda condições já atribuídas. Sem adesão restaura o estado inicial do piloto.
- Fundador é atribuído pelo administrador às primeiras 5 lojas aprovadas selecionadas. Reservas anteriores contam no limite e permanecem válidas mesmo se já houver mais de cinco. A isenção individual é independente. Cada loja ocupa uma vaga permanente, mesmo após mudar de plano. São 90 dias de teste, seguidos de 12 meses por até R$ 29,90 e depois o preço Premium da atribuição. O selo é mostrado no painel da loja. Não há inscrição automática.
- A projeção corresponde à soma das condições vigentes na consulta. Ela não estima pagamentos recebidos. O calendário usa o mês escolhido e registros manuais de vencimento, recebimentos externos e tokens. Repetir um registro substitui os totais daquele mês, mantendo histórico. O calendário pede conferência quando a data passou sem recebimento. Um recebimento parcial não comprova quitação.
- Nenhum pagamento é solicitado ou processado. Não existe chave de ativação pela interface. O sistema não envia cobranças, não bloqueia recursos e não exige migração de lojas. O catálogo descreve recursos previstos. Habilitar um item comercial não implementa um serviço novo.
- Para lançamento comercial ainda são necessários aceite das condições, provedor de pagamentos com conciliação, medição de IA pelo provedor e implementação e validação dos controles de recursos. Preservar as condições das lojas atuais antes de ativar restrições.

## Dados e operação técnica

A função shop oferece mySubscription para o perfil de loja aprovado. As ações adminSubscriptions, adminSavePlan, adminAssignSubscription e adminSubscriptionRecord exigem a claim admin. O painel nunca consulta diretamente o banco. O nó shopSubscriptions no Realtime Database usa a negação por padrão da raiz. O catálogo padrão é virtual até a primeira escrita autorizada. Nenhum registro é criado ao abrir o painel.

As transações conferem a revisão, preservam o estado anterior da alteração, o autor, a data e o motivo. O painel exibe as últimas 20 alterações. Evitar dados pessoais nos motivos. Ao ocorrer conflito, atualizar e conferir antes de repetir. O piloto usa uma transação sobre o módulo inteiro para manter a reserva de vagas consistente. Antes de crescer, particionar registros e histórico e validar custo e concorrência sob carga.

## Publicação pelo Muse

1. Integrar a alteração na base atual de fmrpbr/Express. Conferir os ancestrais ad0c258 e 59da56f. O patch contém somente a mudança das assinaturas. Não substituir o site inteiro pela cópia da branch se a produção avançou.
2. Rodar na raiz com Node compatível
```
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs
```
3. Confirmar o projeto express-entregas-2-testes e o site Hosting do domínio www.expressentregas.com.br. Guardar revisão implantada de shop e versão ativa do Hosting, verificar negação de acesso direto ao novo nó e salvar cópia protegida se já houver dados. Parar se existir conflito de esquema, permissões ou risco de sobrescrita.
4. Validar em homologação. Publicar apenas functions:shop e, após validação, o Hosting confirmado com artefato completo do site e alterações restritas a www/loja. Não publicar o ZIP como site. Não alterar regras, outras funções ou Express Entregas.
5. Em /loja/ e PWA, conferir os dois perfis autorizados, catálogo, projeção e cobrança desligada. Validar pedidos, mínimo, checkout e acesso ao Express Entregas sem criar dados fictícios em produção. Testar atribuições e lançamentos apenas em homologação. Registrar evidências e versões implantadas.
6. Se houver regressão, reverter Hosting e a função shop às versões preservadas. Manter o nó e o histórico. Nenhuma remoção de cadastro ou pedido é necessária.

## Comparação 3.5

O catálogo tem 50 vagas, incluindo os três planos padrão. A última vaga pode ser ocupada apenas por uma transação com revisão atual. Após a lotação, a edição continua disponível. O administrador pode ampliar os limites previstos de acessos e fotos por loja. O valor zero remove a exceção. Clientes anteriores que não enviam esses campos preservam as exceções.

A simulação conta uma vaga para o proprietário e uma por funcionário ativo distinto. Convites válidos aparecem em uma projeção separada. O indicador de fotos mede o maior número de fotos de um produto, até cinco na versão 3.6. O estoque considera produtos existentes com controle ligado. A cozinha é identificada pelo perfil de funcionário e as campanhas pelo prazo de encerramento. São sinais de configuração, não métricas de utilização. O comparador não grava dados, revoga permissões ou processa cobranças.

## Vitrine 3.6

Cada item mantém sua foto principal e aceita até quatro links HTTPS adicionais. A seleção de cor se aplica ao cardápio. Na ordenação por relevância, sem termo de busca, a primeira posição alterna entre lojas participantes abertas com produtos e aceitando pedidos. A seleção usa intervalos de quinze minutos calculados ao renderizar. A participação é opcional no piloto. A simulação considera a configuração individual da loja, sem reservar exclusividade comercial.
