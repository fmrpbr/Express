# Express Delivery 3.1 — cozinha

## Uso

Entre pelo portal da equipe da loja com função Cozinha, Atendente ou Gerente. O caixa e o estoquista mantêm suas telas próprias. O titular continua responsável pelo chamado de motoboy. Marcar pronto não dispara uma corrida.

- A iniciar ordena por urgência e prazo. Lembrete visual após 2 minutos e atraso após 5 minutos da confirmação ou do início programado.
- Em preparo mostra o tempo restante e destaca os últimos 5 minutos. Usa o tempo da loja registrado no pedido e a hora de início do preparo. No agendado, usa o horário combinado como limite.
- Prontos mostra o tempo de espera. Entregas aguardando motoboy há 3 minutos ganham destaque. Retiradas presenciais não geram esse aviso.
- Agendados ficam recolhidos até o horário combinado menos o tempo de preparo. Entram na fila automaticamente.
- Ativar som toca um aviso de teste. Novidades e mudanças para estados de atenção disparam um aviso breve por atualização, sem repetição a cada segundo. A aba deve estar visível e o aparelho com áudio liberado. Não há notificação sonora garantida com a tela bloqueada.
- Tela cheia usa o recurso do navegador quando disponível e modo de foco nos demais. No celular, use os atalhos por etapa. A fila é consultada a cada 15 segundos. O relógio usa a hora enviada pelo servidor. Em indisponibilidade temporária, confira o aviso e aguarde a reconexão antes de operar.

## Integração e reversão pelo Muse

1. Conferir integração anterior de ff88336. Aplicar o commit de delivery/3.1-cozinha ou o patch, uma vez, preservando a versão mais recente da loja e do Entregas.
2. Na raiz executar
```
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs
```
3. Validar em homologação com Firebase Auth e RTDB. Usar duas sessões, agendamento, retirada, entrega, preparo simultâneo, perda de rede, alteração de função e revogação. Conferir Android, desktop e PWA. Capturas anexas usam dados locais e autenticação simulada.
4. Confirmar projeto express-entregas-2-testes, site Hosting do domínio www.expressentregas.com.br, versão ativa e revisão de shop. Preservar ambas antes de publicar. O diretório public-tracking isolado não contém a loja. Não publicar o ZIP como site.
5. Publicar somente functions:shop e, após validação, o Hosting correto com o artefato completo. Conferir /loja/central.js e os scripts, CSS e HTML de /loja/equipe/. Não alterar regras, assinaturas, credenciais ou dados.
6. Conferir a URL publicada do portal com contas autorizadas, sem inserir pedidos fictícios nem expor convites. Registrar evidências e versões. Em regressão, restaurar primeiro o Hosting e depois shop sem remover históricos.
