# Express Delivery 3.1 — Atendimento por pedido

Integre delivery/3.1-atendimento ou aplique atendimento.patch sobre 483ae6a uma única vez. Ponto de retorno local backup/pre-support-483ae6a.

## Operação

- Cliente — abra Ajuda com este pedido no acompanhamento do checkout, histórico ou vitrine. Selecione atraso, pedido incorreto, produto faltante ou problema na entrega. Retirada não oferece a opção de entrega. Inclua todas as ocorrências no chamado único do pedido. Descrição opcional de até 300 caracteres. Use Atualizar chamado para consultar respostas.
- Loja — abra Pedidos e Atendimento ao cliente. O resumo é consultado ao montar a seção. Atualize a fila para ver novos chamados. Inicie análise, responda ao resolver ou encaminhe à administração.
- Administração — em Lojas e aprovações, escolha Atendimento no cartão da loja. Encaminhamentos aparecem primeiro nessa loja. Após encaminhamento somente um administrador pode resolver. O cliente pode solicitar intervenção uma vez, inclusive após uma resolução pela loja. Não há fila global ou aviso push automático para atendimento.
- O histórico é compartilhado com quem comprova código e telefone, a loja e administradores. Não solicite dados bancários ou pessoais. A operação não cancela pedido, não movimenta saldo e não solicita corrida ou reembolso.

## Publicação pelo Muse

1. Execute `node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs`. Confira o histórico de dependências e o destino express-entregas-2-testes. Preserve backup do banco e revisões de Functions e Hosting.
2. Confirme no Realtime Database que shopSupport está protegido pela negação padrão de leitura e escrita direta, inclusive regras ancestrais. O backend usa shopSupport/{loja}/{pedido} via Admin SDK. Não é necessária migração. Interrompa se o acesso estiver aberto. A listagem lê os chamados da loja no servidor e envia páginas de 20. Monitore o tamanho por loja. Defina a retenção dos relatos e a rotina de privacidade antes da abertura ao público.
3. Em homologação isolada valide cliente, loja, outra loja e administrador, incluindo encaminhamento, resolução, acesso indevido, sessão encerrada e concorrência. Execute `firebase deploy --only functions:shop --project express-entregas-2-testes` para o incremento após validar a base. Publique somente o destino de Hosting confirmado, com o artefato completo e diferenças restritas ao Delivery. Confira a inclusão de atendimento.js e shop-support.js nos respectivos artefatos.
4. Confira na URL publicada a leitura com pedido real autorizado, a PWA, celular, desktop e as rotas do Express Entregas. Não crie chamados fictícios. Acompanhe o próximo chamado legítimo e registre revisões e URL sem dados privados. Em regressão restaure as versões anteriores do Hosting e da função preservando integralmente os chamados e o banco.

Capturas locais com dados isolados de teste. Publicação e validação real pendentes.
