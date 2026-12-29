# Express Clientes 5.0 Beta

Este APK de teste abre a vitrine do Express Delivery e oferece o atalho Enviar uma encomenda. O aplicativo usa os dados reais do projeto Firebase existente. Não faça pedidos, pagamentos ou corridas fictícias.

## Conferência no Android

1. Confira o SHA-256. Instale o APK e, se necessário, revogue em seguida a autorização de instalar arquivos de fontes externas.
2. Confira cidade, lojas, filtros e pesquisa. Abra uma loja e confira cardápio, opções, sacola e preço. Não finalize a compra a menos que seja real.
3. Volte ao início e toque em Enviar uma encomenda. Essa área usa uma conta de estabelecimento aprovada no Express Entregas. A conta de compras não concede essa permissão.
4. Use Voltar às lojas para retornar à vitrine. Se estiver em um aparelho compartilhado, saia de cada conta separadamente. O retorno à vitrine não encerra a sessão de entregas.
5. Se tiver uma conta aprovada, confira o endereço de retirada e abra Pedir motoboy. Enviar a solicitação pode mobilizar entregadores reais e gerar cobrança.
6. Confirme no aparelho GPS, autenticação, pagamento e recebimento de alertas nas operações legítimas. A área de compras não oferece nesta etapa uma nova integração de notificações FCM para o consumidor. Use a aba Pedidos para acompanhar.

## Compilação isolada

Use Node 22 ou 24, JDK 21, Android SDK 35, Build Tools 34 e 35 e ANDROID_HOME configurado. Obtenha o google-services.json do aplicativo com.fmrpbr.express.clientes no projeto express-entregas-2-testes e mantenha fora do Git.

    scripts/build-clientes.sh "$HOME/Downloads/google-services.json" "$HOME/Express-Clientes.apk"

A compilação usa o commit HEAD. O APK de depuração não é uma versão para a Play Store. Preserve a chave local de depuração para as atualizações de teste. Para conferir os recursos extraídos, use scripts/test_clientes50.py com a pasta assets/public do APK e uma pasta de saída. O parâmetro --public permite leitura do catálogo público. Os demais testes usam dados isolados.
