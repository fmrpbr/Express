# Express 4.0

## Ponto de retomada

O pacote 4.0.0 prepara a cópia de desenvolvimento. A referência de produção copiada foi `0d0b7f9`. A branch `backup/express-pre-4.0` conserva o código dessa revisão. O backup de banco antes da publicação final é uma etapa distinta.

O desenvolvimento acontece em `develop/express-4.0`. A branch `staging/express-4.0` identifica o último pacote homologado. Consulte a ponta dessas branches e este arquivo ao retomar. Registre mudanças, evidências de teste e pendências em cada pacote. A preparação usa a Cloud e as dependências existentes.

## Executar localmente

Use Node 24 e Java 21. Em um clone novo, instale as dependências com `npm ci`, `npm ci --prefix functions`, `npm ci --prefix tests/firebase-rules` e `npm ci --prefix tests/security`. Para os testes de interface, instale o Chromium do Playwright ou configure `EXPRESS_CHROMIUM` com o executável disponível.

Execute `npm run dev:4.0` a partir da raiz. A Central abre em `http://127.0.0.1:8080/`. As rotas locais de Entregas, Delivery, vitrine e administração são `/entregas/`, `/loja/`, `/loja/vitrine/` e `/admin/`. Encerre com Ctrl+C. Cada execução inicia uma base de teste temporária. Os testes automatizados criam suas próprias lojas e pedidos no emulador.

Auth usa a porta 9099, Realtime Database usa 9000 e o servidor local de funções usa 5001. As operações servidas são shop, orderCommand e notificationTools. O navegador verifica o projeto demo e os emuladores locais antes de carregar o backend. A política de conexão das páginas restringe fetch e WebSocket ao ambiente local. Pagamentos externos, notificações reais e outros serviços de nuvem exigem homologação específica.

A homologação completa existente roda com `bash scripts/homologar-unificado.sh`. Para alterações exclusivas no navegador, rode `npm run build:browser` e `node scripts/test-browser-phone.mjs`. Os workflows de push com publicação não selecionam as branches da 4.0.

## Próximo pacote

O pacote 4.0.1 está homologado na Cloud. Após o primeiro build completo, execute `npm run build:app -- delivery`, `entregas`, `central` ou `admin` como argumento para atualizar os arquivos daquela aplicação em browser-dist. Alterações em arquivos compartilhados na raiz de www ou em bundles exigem o build completo. A fonte do painel Android continua em www/index.html.

A comparação SHA-256 dos 159 arquivos antes e depois da montagem completa e das quatro montagens individuais produziu a mesma lista de caminhos e conteúdos. Os cinco testes específicos de rotas, sessão e montagem passaram, assim como a verificação de unificação.

Os commits b7db1cd e 4219179 iniciam os pacotes 4.0.2 e 4.0.3. O servidor local valida vagas de produtos ativos em cadastro, reativação e importação, a permissão de importação e criação e uso de cupom. O ensaio de aprovação congela a condição Profissional por 30 dias, preserva a data em aprovação repetida, isenta taxas no período e pausa novos pedidos no vencimento sem contrato. A vitrine, a conta da loja e o checkout consultam o estado comercial. Um pedido já aceito pode ser consultado novamente com a mesma chave. O modo comercial está limitado aos emuladores demo. O teste de 30 dias começa na aprovação com o Profissional, mensalidade e taxa de entrega isentas. No vencimento, a loja escolhe um plano ou pausa novos pedidos do Delivery. Para reduzir ao Inicial, o lojista seleciona até 30 produtos ativos e o restante fica arquivado. Preserve o histórico, pedidos em curso e acesso ao Entregas.

As próximas etapas abrangem assinaturas, taxa semanal seletiva, painel comercial, benefícios dos planos, equipe e migração gradual. A publicação final requer ensaio da migração sobre dados de teste, conferência da produção vigente, backup com restauração validada e ativação seletiva.

## Validação do pacote 4.0.0

633 testes aprovados na Cloud (558 de lógica, 62 de regras e integração, 2 de regras do cliente e 11 de navegador). A reconciliação comparou 25 contratos. A primeira execução identificou duas dependências do endereço público na vitrine de teste. Após a correção, os 11 testes de navegador passaram. A prévia respondeu HTTP 200 nas cinco rotas principais, na configuração demo e no script da vitrine. A consulta real à função local retornou uma lista vazia no banco descartável. O verificador aceitou o projeto demo local e recusou quatro configurações incompatíveis.

## Próximo ponto de implementação comercial

O pacote 4.0.4 habilita a primeira escolha após o teste. Em Planos e assinaturas, o titular confere o preço, escolhe os produtos ativos e aceita a proposta. A condição Inicial limita a seleção, e os produtos excedentes recebem marca de arquivamento e ficam indisponíveis para novos pedidos. A prévia verifica a versão dos planos, exceções e produtos. Uma reserva da escolha e um recibo no catálogo permitem retomar a operação após uma interrupção. O administrador pode consultar o histórico pelo controle de planos existente. O comparador local distingue quantidade total cadastrada e quantidade ativa.

**Lembretes de vencimento e um teste por estabelecimento implementados** (seção abaixo). A alteração de plano após a primeira adesão está implementada e homologada (seção abaixo). Mensalidades e pagamentos permanecem em homologação.

Manter a taxa semanal com chave empresarial, ativação seletiva e aceite. A primeira cobrança elegível após o teste depende dessas condições. Antes de habilitar o ciclo fora do emulador, validar também redução concorrente, prorrogação, mensalidades e retorno de versão. Usar o histórico do Git para retomar o trabalho a partir do último pacote validado.

Validação desta revisão em emuladores e Chromium: 560 testes de lógica, 62 de regras e integração, 2 de regras do cliente e 11 de navegador aprovados. A reconciliação agora compara 26 contratos de funções, incluindo shop. A referência de produção para comparação permanece em docs/fontes-firebase.json.

Validação do pacote 4.0.4 na cópia de desenvolvimento: 564 testes de lógica, 62 de regras e integração, dois de regras do cliente e 11 de navegador. O teste com Chromium selecionou o Inicial, conservou um produto ativo e conferiu o arquivamento dos demais no banco local. A suíte de lógica verificou os três planos, seleção acima do limite, proposta desatualizada, repetição do aceite e retomada após falha entre catálogo e contrato. A homologação também comparou 26 contratos de funções.

## Fotos e equipe na redução de plano

Na prévia da escolha, o titular vê quantas fotos e quantos acessos excedem o plano. O editor do produto permite escolher a foto principal entre as existentes. O servidor monta a galeria pública segundo o contrato e as exceções da loja. O catálogo do titular conserva as imagens. A ampliação do limite volta a exibi-las. O titular pode editar um produto legado com fotos excedentes.

O proprietário ocupa uma vaga. As vagas restantes são distribuídas por prioridade do titular e, na ausência de prioridade, pela ordem de criação dos convites. A seção Equipe identifica vínculos suspensos e permite priorizar funcionários se houver vaga. O servidor verifica a autorização nas ações da equipe e na aceitação de convites. A suspensão conserva os vínculos e as operações da loja. O titular pode concluir pedidos em curso.

Validação local da revisão com 566 testes de lógica, 62 de regras e integração, dois de regras do cliente, 11 de navegador e 26 contratos de funções comparados. O teste dirigido acompanhou uma retirada até a conclusão pelo titular após a redução. No Chromium, o painel exibiu a previsão de impacto e o vínculo suspenso. A vitrine retornou a foto escolhida. O upgrade foi exercitado por mudança de contrato simulada no teste.

## Troca de plano com contrato vigente

Em Planos e assinaturas, o titular com contrato vigente vê **Alterar plano**. A prévia mostra plano atual, novo plano, valor mensal simulado aplicável à loja (desconto, isenção, teste e oferta Fundador do contrato continuam valendo), vigência imediata após a confirmação e impacto em produtos, fotos e acessos, com opção de cancelar antes do aceite. Proposta alterada exige novo aceite.

Na redução, o titular escolhe quais produtos manter ativos dentro do limite efetivo, considerando exceções individuais; excedentes são arquivados e podem ser reativados depois. Fotos, vínculos da equipe, pedidos em andamento, históricos e registros financeiros são preservados. Na ampliação, fotos e acessos voltam conforme os limites; arquivados não reativam sozinhos. A troca preserva data de adesão, teste já utilizado, descontos, isenções, condição Fundador e vencimentos, sem nova degustação, cobrança, reprecificação ou mudança na taxa semanal de R$ 1,00. Fundador que sai do Premium mantém a condição: o preço de oferta volta a valer ao retornar ao Premium dentro do prazo contratado.

O servidor valida titular e condições, vincula o aceite à loja, ao contrato vigente, à proposta e à seleção, e reutiliza reserva e recibo: clique duplo, duas abas, alteração administrativa concorrente (bloqueada enquanto há troca pendente) e queda de conexão entre catálogo e contrato retomam sem duplicar troca nem histórico. O histórico registra plano anterior, plano novo, condição aceita, responsável e data. Contratos e escolhas pendentes de versões anteriores continuam compatíveis.

Validação local em emuladores e Chromium: 569 testes de lógica, 62 de regras e integração, dois de regras do cliente e 11 de navegador aprovados, com 26 contratos de funções comparados. Testes dirigidos cobrem upgrade, downgrade com excesso, loja isenta, desconto individual, Fundador, funcionário, outra loja, proposta vencida, confirmação repetida, concorrência, retomada após interrupção e pedido iniciado antes da redução concluído pelo titular. No navegador, a troca Inicial → Profissional foi feita pelo painel real ligado aos emuladores, conferida no painel, na vitrine (galeria restaurada, arquivado preservado) e no banco local, em largura de notebook e de celular.

## Vencimento do teste e um teste por estabelecimento

Comparação da base: `develop/express-4.0` em `dbad983` e `staging/express-4.0` em `0ff53c1`, mesmo pai (`75ec3ff`), mesma mensagem e conteúdo idêntico nos seis arquivos alterados — árvores equivalentes.

Em Planos e assinaturas, o titular sem contrato vê o plano em teste, a data e hora de término (America/Sao_Paulo) e os dias restantes calculados pelo servidor. Nos últimos sete dias, um único aviso compacto no painel leva direto à seção; o último dia é destacado. No vencimento, a seção mostra "Escolher meu plano" com as três opções, explicando que novos pedidos ficam pausados e pedidos em andamento continuam acessíveis (conclusão comprovada em teste). Atualizar a página ou trocar de aparelho mostra o mesmo estado, sem acumular avisos; após a adesão o aviso some e contratos vigentes não o recebem.

O teste é concedido uma vez por estabelecimento, com registro em `shopSubscriptions/trialEligibility` (sem leitura direta do cliente e sem dado pessoal — só hashes). Identidade, nesta ordem: CNPJ válido gravado no perfil (dígito verificador conferido; filial tem CNPJ próprio e ganha o próprio período; CPF é da pessoa e nunca funde lojas do mesmo titular) ou o slug reivindicado no sistema, que sobrevive a nova conta, troca de titular e mudança do nome público. Troca de slug pela mesma conta registra o endereço novo como alias. Recadastro e reaprovação restauram o início e o fim originais; aprovações simultâneas concedem um único período (transação no registro). Nome, endereço ou telefone coincidentes nunca fundem nem bloqueiam lojas distintas. Cadastro legado já revisado sem teste nem registro preserva a situação atual e é sinalizado para revisão administrativa (`commercialTrialReview`), assim como registros divergentes, em que vale o período original. Contratos, Fundador e isenções são preservados sem novo período.

Limite conhecido: esta cópia ainda não grava CNPJ/CPF do lojista no cadastro (a identificação legal completa está na produção, fora desta branch). Sem CNPJ no perfil, a identidade é o slug e seus aliases; recadastro que troque conta e slug ao mesmo tempo, sem CNPJ, não é reconhecido como o mesmo estabelecimento e deve ser conferido pelo administrador.

Validação local em emuladores e Chromium: 575 testes de lógica, 62 de regras e integração, dois de regras do cliente e 11 de navegador aprovados, com 26 contratos de funções comparados. Relógio controlado cobriu início, janela de sete dias, último minuto, vencimento e escolha posterior; recadastro, reaprovação, concorrência, troca de titular, lojas distintas, filial, CPF do titular, troca de slug e legado ambíguo foram exercitados. No Chromium, o aviso de três dias e a tela de vencimento foram capturados em celular e notebook e o caminho aviso → escolha foi percorrido.

## Revisão administrativa da elegibilidade do teste

Base: `develop/express-4.0` em `152f59c`; `staging/express-4.0` permanece em `6b307ad` até homologação completa e decisão de avanço. Só desenvolvimento, emuladores e dados sintéticos — sem deploy, produção ou cobrança.

O primeiro cadastro aprovado concede os 30 dias uma vez. Vínculo automático só com sinal confiável: mesma conta ou slug já reivindicado no sistema (inclui alias de troca de slug). CNPJ válido, sozinho, não prova titularidade: conta e slug novos com CNPJ já utilizado não vinculam nem concedem período novo — o direito fica pendente em `shopSubscriptions/trialReviews` para revisão. Nome, endereço e slug servem apenas para o administrador localizar cadastros anteriores; semelhança nunca funde nem bloqueia lojas legítimas, e filial com CNPJ próprio mantém período próprio.

Em Planos e assinaturas do Painel do Administrador, as pendências aparecem com motivo simples. O administrador busca o cadastro anterior, escolhe vincular ao período anterior, confirmar estabelecimento distinto ou revisar depois (adiar mantém a pendência e os direitos como estão), informa motivo obrigatório e confere, antes de confirmar, cadastro atual, cadastro anterior, datas e efeito. Vincular preserva início e fim anteriores, vigentes ou vencidos, sem renovar; distinto mantém o período próprio ou concede 30 dias da decisão quando o direito estava pendente. A decisão registra quem, quando, motivo e prazo no histórico existente. O vínculo aplica somente o período: não transfere propriedade, clientes, pedidos, catálogo, saldo nem permissões e não concede acesso à outra loja. Contrato vigente, Fundador, isenções, filiais, pedidos em andamento e Entregas são preservados. Somente administrador decide, validado no servidor; versão esperada barra dois administradores e tela desatualizada (nova conferência), e `decisionId` torna clique duplo e repetição idempotentes.

Validação local em emuladores e Chromium: 576 testes de lógica, 62 de regras e integração, dois de regras do cliente e 12 de navegador aprovados, com 26 contratos de funções comparados (`homologar-unificado.sh` completo). Testes dirigidos cobrem primeiro cadastro, troca de conta e slug, prazo vigente e vencido, nome/endereço parecidos legítimos, CNPJ repetido, adiamento e decisão posterior, clique duplo, concorrência de dois administradores, tela desatualizada, lojista sem acesso à revisão, vínculo sem acesso à outra loja e preservação de contrato/Fundador/isenção/filial/pedidos/Entregas. No Chromium, o administrador aprovou o vínculo pelo painel real ligado aos emuladores e o prazo anterior foi preservado no banco local, com captura da confirmação em celular e notebook. O julgamento de titularidade continua humano: o sistema não decide por CNPJ, nome ou endereço.
