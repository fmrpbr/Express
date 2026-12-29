# Express Parceiros 5.0 Beta

O APK de teste para lojistas usa o identificador com.fmrpbr.express.parceiros e compartilha a base existente do Express. O painel é o do Express Delivery. O link Central do lojista abre a central web. Administrações e corridas de motoboy continuam nos acessos próprios.

## Conferir no Android

1. Confira o SHA-256 do arquivo e instale o APK. Se precisar liberar a instalação de fontes externas, revogue a autorização depois.
2. Use uma conta de lojista já aprovada. Não crie pedidos de teste ou cobranças na base operacional.
3. Em Configurações, confira as opções de novo pedido, Pix e entrega. Salvar preferências afeta a loja. Em Avisos neste aparelho, toque em Ativar e autorize os avisos no Android.
4. Toque em Verificar. Depois, use Enviar teste. O pedido de teste de notificação vai apenas ao registro Android deste aparelho. Aguarde pelo menos um minuto entre tentativas. Confira o aviso no primeiro plano, em segundo plano e com a tela bloqueada. A resposta do servidor não garante que o aparelho exibiu o alerta.
5. Ao tocar no aviso, confira a aba Pedidos. Confira também uma venda legítima. As notificações de teste e os pedidos podem usar canais diferentes.
6. Desative os avisos ou saia da conta com internet. Verifique que o aparelho não recebe mais alertas da loja anterior. Confira canais, modo silencioso, permissões e economia de bateria se algum aviso não aparecer.
7. Confira o link de divulgação e o QR da mesa com outro aparelho. Ambos devem usar o domínio público.

## Compilar

Linux com Node 22 ou 24, JDK 21, Android SDK 35, Build Tools 34 e 35, ANDROID_HOME configurado. Baixe o google-services.json do aplicativo Parceiros no projeto express-entregas-2-testes e mantenha fora do repositório.

    scripts/build-parceiros.sh "$HOME/Downloads/google-services.json" "$HOME/Express-Parceiros.apk"

Usa o commit HEAD numa árvore temporária. A configuração e o código do aplicativo original ficam intactos. Preserve a chave de depuração para atualizações de teste. A publicação em loja requer assinatura de distribuição e validação em aparelhos reais.
