# Express Clientes 5.0.1 Beta

Esta versão permite compras nas lojas com as opções de entrega e retirada oferecidas no checkout. A solicitação avulsa de motoboy foi removida do APK Clientes. O Express Entregas continua atendendo estabelecimentos autorizados.

## Conferência no Android

1. Instale a atualização sobre a versão anterior sem desinstalar. Confira a ausência do atalho de encomendas na vitrine.
2. Confira filtros, pesquisa, cardápio, sacola e acompanhamento. O aplicativo usa o catálogo real. Não envie pedidos fictícios.
3. Verifique o histórico e as preferências após atualizar. A instalação em aparelho físico ainda requer homologação.

## Compilação isolada

Use Node 22 ou 24, JDK 21, Android SDK 35, Build Tools 34 e 35 e ANDROID_HOME configurado. Obtenha o google-services.json do aplicativo com.fmrpbr.express.clientes no projeto express-entregas-2-testes e mantenha fora do Git.

    scripts/build-clientes.sh "$HOME/Downloads/google-services.json" "$HOME/Express-Clientes-5.0.1.apk"

A compilação usa o commit HEAD. O APK de depuração não é uma versão para a Play Store. Preserve a chave local de depuração para as atualizações de teste. Para conferir os recursos extraídos, use scripts/test_clientes50.py com a pasta assets/public do APK e uma pasta de saída. O parâmetro --public permite leitura do catálogo público. Os demais testes usam dados isolados.
