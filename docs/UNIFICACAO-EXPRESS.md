# Express Entregas e Express Delivery

A branch release/express-unificado reúne a base 95b4d60 (Delivery 4.2 e aplicativos Android) e b65e736 (Central, Entregas, administração e atualizações da loja até o PR 145). O ponto de comparação funcional foi 47239f2, pois a série 3.3 entrou nas duas linhas com identificadores diferentes. Os arquivos públicos ajudaram a reconciliar as diferenças. O piloto de corridas ficou separado.

A branch main em 6915bc8 contém outra estrutura, incluindo processos de publicação e downloads antigos. Ela permanece intacta. Não usar a cópia da raiz de main como fonte do painel. Antes de promover a nova branch, revisar os fluxos de publicação e preservar as URLs dos downloads históricos.

## Onde editar

| Componente | Fonte |
| --- | --- |
| Painel Entregas e base Android | www/index.html |
| Raiz do site e Central | www/central |
| Cadastro | marketing |
| Vitrine, checkout e lojista | www/loja |
| Administração | www/admin |
| Rotas web e cópia do painel em /entregas/ | scripts/build-browser-phone.mjs |
| Rastreio | tracking |
| Backend | functions e functions-ihub |
| Variantes dos aplicativos | scripts/build-express-android.sh e scripts/*-android.mjs |

Não editar browser-dist ou public-tracking diretamente. Gerar os arquivos com o build. As configurações de autenticação e assinatura dos aplicativos ficam fora deste relatório.

## Conferência

Com Node 24 e dependências instaladas por npm ci na raiz e em functions, executar

```sh
npm run check
npm run build:browser
node scripts/verificar-unificacao.mjs
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs www/central/*.test.cjs
```

A versão consolidada preserva a Central na raiz e o painel em /entregas/. Corrige o acesso aos painéis opcionais, restaura o lembrete de sacola e mantém os recursos de mesas na página da equipe. O painel não habilita Pix manual. A prévia de taxas diferencia pedidos antigos com Pix manual. Os documentos legais voltaram ao HTML correspondente aos hashes aceitos pelo servidor. A divergência era no ícone.

## Referência do Firebase antes da consolidação

- Projeto express-entregas-2-testes. Site principal express-v2-web-fmrpbr, versão 81d4916ea522da2b. Os 141 arquivos públicos consultados coincidiram com os hashes de conteúdo comprimido. Os dois arquivos de inicialização reservados ao Firebase ficaram fora da comparação.
- Site express-v2-rastreio-fmrpbr, versão b9a15068801372d5. Os cinco arquivos públicos foram recuperados separadamente. Não foi possível reproduzir os hashes do manifesto com a mesma compressão. Manter o site separado até validar o rastreio.
- As regras do Realtime Database conferem com database.rules.json. A consulta de releases de regras não retornou uma versão de Storage para comparação.
- As 36 funções tiveram os pacotes de implantação recuperados. A comparação de arquivos JS, CJS e JSON presentes nos pacotes exclui testes e dependências instaladas. shop, ihubIntegration e ihubWebhook coincidiram nos arquivos comparados. As demais têm ao menos uma divergência no pacote. Isso não prova uma mudança de comportamento em cada função. Consultar INVENTARIO-FUNCOES.csv.
- Não publicar todas as funções em bloco. Comparar os módulos usados por cada função e validar em homologação as diferenças. Preservar os destinos do iFood e do rastreio e verificar as permissões antes de qualquer promoção.

Os testes locais de interface não substituem pedidos, cobranças, notificações e entregas reais. A consolidação não alterou o ambiente publicado.

## Reconciliação posterior

Consulte [a conferência das 36 funções e do Storage](RECONCILIACAO.md) e o mapa de revisões recuperáveis.
