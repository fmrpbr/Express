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

Implementar a seleção do plano pelo lojista e a prévia da redução ao Inicial. Validar titularidade, escolha dos produtos ativos, total de fotos e acessos e aceite da condição. Atribuição administrativa de contrato já existe. Hoje a recuperação da loja após o teste depende dessa atribuição. O teste novo cobre a pausa na fronteira dos 30 dias e a preservação do pedido anterior. Completar avisos de vencimento, prevenção de novo teste por estabelecimento e as demais permissões dos 25 recursos. O contador da simulação antiga ainda considera os produtos pausados. Integrar a contagem de ativos na interface de escolha.

Manter a taxa semanal com chave empresarial, ativação seletiva e aceite. A primeira cobrança elegível após o teste depende dessas condições. Antes de habilitar o ciclo fora do emulador, validar também redução concorrente, prorrogação, mensalidades e retorno de versão. Usar o histórico do Git para retomar o trabalho a partir do último pacote validado.

Validação desta revisão em emuladores e Chromium: 560 testes de lógica, 62 de regras e integração, 2 de regras do cliente e 11 de navegador aprovados. A reconciliação agora compara 26 contratos de funções, incluindo shop. A referência de produção para comparação permanece em docs/fontes-firebase.json.
