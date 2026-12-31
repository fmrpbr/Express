# Express Motoboy 5.0 Beta

Aplicativo de teste para Android com identificador com.fmrpbr.express.motoboy. Permite manter o Express Entregas instalado. O projeto Firebase e a base de usuários são compartilhados. Não faça corridas fictícias nesse ambiente.

## Compilar

Use Linux com Node 22 ou 24, JDK 21, Android SDK 35 e Build Tools 34.0.0 e 35.0.0. Configure ANDROID_HOME. Baixe o google-services.json do aplicativo Express Motoboy no console do projeto express-entregas-2-testes e mantenha-o fora do Git.

Execute no commit desejado, indicando um arquivo de saída novo.

    scripts/build-motoboy.sh "$HOME/Downloads/google-services.json" "$HOME/Express-Motoboy.apk"

O script usa git archive HEAD e prepara uma árvore temporária. A transformação específica do Motoboy acontece após o último cap sync. A classe Java continua no namespace original. O applicationId seleciona o cliente Firebase e separa instalação, dados e canais Android. O APK de depuração não é uma versão para a Play Store. Mantenha a mesma chave local nas próximas compilações para atualizar sem reinstalar. Nunca envie a chave ao GitHub.

## Homologação com celular

1. Confira o SHA-256 e instale o APK. Revogue a autorização de instalação de fontes externas depois do teste.
2. Entre com a conta de motoboy autorizada. Se o Express Entregas estiver no mesmo aparelho, verifique qual app recebeu cada alerta.
3. Abra Notificações e som e autorize os avisos. Confira o volume e o canal de ofertas. O horário silencioso vai de 00h até 06h30 no horário de Brasília.
4. Use a notificação de teste do próprio painel com o aplicativo aberto, depois em segundo plano e com a tela bloqueada. Registre horário, marca, Android, som, vibração, tempo de chegada e conteúdo mostrado na tela bloqueada. O aceite do FCM não comprova entrega no celular.
5. Confira a navegação pelos botões na próxima oferta legítima. Aceitar ou recusar uma corrida real altera a operação. Não force parada do aplicativo para simular segundo plano.
6. Após sair da conta, confirme que o aparelho não recebe novos avisos da sessão anterior. Teste reconexão e mudança de conta sem acessar dados de terceiros.

A versão 5.0 reutiliza os canais nativos, a associação do token ao usuário e os controles do servidor existentes. Não modifica as regras de autorização. Testes de tela no Chromium verificam os recursos web embarcados e não substituem os testes de Android e FCM acima.
