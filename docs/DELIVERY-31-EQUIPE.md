# Express Delivery 3.1 — Equipe e preparo

## Acesso

O titular entra em Mais → Equipe ou pelo menu lateral. Preenche nome, e-mail individual e função. O convite precisa ser copiado antes de atualizar a tela. Enviar em particular ao endereço indicado, sem encurtadores, grupos ou mensagens públicas. O sistema não envia e-mail automaticamente. Convites expiram em 48 horas e só podem ser usados uma vez. Em caso de perda, cancelar e gerar outro.

O funcionário abre o link original, entra ou cria sua conta Firebase Auth no portal e aceita explicitamente o convite. Se recarregar antes de aceitar, reabrir o link original. Em novos acessos, usar o endereço do portal da loja sem o fragmento de convite. Em dispositivo compartilhado, sair ao terminar o turno.

A identidade vem da sessão Firebase. O aceite confere o e-mail do token e a posse do convite. Não há verificação adicional da caixa de e-mail pelo portal. O acesso fica vinculado ao UID e ao e-mail. Se mudar o e-mail, revogar e convidar novamente. A revogação encerra o vínculo da loja sem remover a conta ou o histórico. As novas operações verificam o vínculo no servidor. A tela em primeiro plano consulta a cada 15 segundos. Operações já iniciadas podem concluir.

| Função | Operação |
|---|---|
| Cozinha | Ver itens, opções e observações do item. Iniciar preparo e marcar pronto |
| Atendente | Preparo e retirada já paga |
| Caixa | Confirmar recebimento de Pix, dinheiro ou cartão e finalizar retirada |
| Estoquista | Alterar apenas o saldo livre dos itens já controlados |
| Gerente | Reúne as quatro funções operacionais |

O titular mantém chamada de motoboy, recusa de pedidos, fechamento financeiro, preços, custo, configuração e gestão da equipe. Marcar pronto no portal não despacha automaticamente. Não há limite comercial ativo de funcionários. A tela de cozinha é uma fila inicial, sem impressão automática ou gestão de turnos.

## Homologação pelo Muse

1. Conferir a base c6e8751 e integrar uma vez o commit da branch delivery/3.1-equipe ou o patch. Conferir a árvore publicada antes de mesclar. O módulo usa shopTeam/{storeUid} com acesso direto negado pela regra raiz. Não liberar leitura ou escrita aos funcionários no RTDB.
2. Rodar na raiz
```
node --test --test-isolation=none tests/backend/*.test.cjs functions/tests/*.test.js www/loja/*.test.cjs www/loja/vitrine/*.test.cjs
```
3. Em homologação isolada, validar o SDK real com e-mail/senha, recuperação, convite de uso único, e-mail incorreto, mudança de função, revogação, duas lojas, cozinha sem dados de cobrança e estoque sem custo. Validar uso no Android e navegador da PWA. Usar contas autorizadas. As imagens do pacote usam identidade simulada e dados locais.
4. Conferir o projeto express-entregas-2-testes, o domínio www.expressentregas.com.br e o alvo Hosting que serve /loja/. Preservar revisão da função e versão do Hosting. Verificar backup protegido caso o nó já exista. Não implantar se houver conflito de regras ou risco a dados.
5. Publicar somente functions:shop e depois o alvo Hosting confirmado, preservando o site completo. O firebase.json da raiz aponta para public-tracking. Não presumir que esse diretório seja o site Delivery. Nele sozinho faltam os arquivos do portal. Conferir /loja/equipe/, /vendor/firebase.bundle.js gerado por firebase-entry.js e /firebase-config.js. Não publicar este ZIP como site.
6. Conferir os dois perfis na URL publicada e ausência de regressões no Delivery e no Entregas. Não criar usuários ou pedidos fictícios em produção. Guardar evidências sem links de convite ou dados de clientes. Reverter Hosting e função às versões preservadas em caso de falha, mantendo contas e registros.

Ações de equipe em pedidos registram UID e horário em teamActions. O ajuste de estoque marca o último operador. O histórico de vínculos registra convites, aceites, funções e revogações. A consulta de pedidos usa o índice de storeUid e lê o histórico da loja antes de filtrar. Monitorar custo e duração antes de expandir para operações de alto volume.
