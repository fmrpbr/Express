# Conta do cliente Express Delivery — celular + senha

Decisão de Fabio em 2026-12-26: cadastro fora do pedido, identidade
vinculada ao celular original e senha criada pelo cliente. Sem conta
Google por enquanto.

## Como funciona

- **Criar conta** na vitrine/Meu perfil: nome, celular, senha e
  endereço principal opcional (CEP primeiro, GPS ao tocar, lista de
  bairros de Aracruz como reserva; região/taxa sempre do servidor).
  Um único aceite engloba guardar dados, uso entre lojas, ofertas das
  lojas, ofertas Express e termos/privacidade, com os termos legíveis
  antes de aceitar. Sem SMS no cadastro comum.
- **Cadastro rápido na sacola** continua leve e aceita senha opcional
  para transformar o cadastro em conta sem bloquear o pedido.
- **Entrar em aparelho reconhecido:** só celular + senha. O aparelho é
  reconhecido por identificador aleatório do navegador; o servidor
  guarda apenas o hash desse identificador.
- **Aparelho não reconhecido:** depois da senha correta, o cliente
  confirma código SMS do Firebase Auth no celular cadastrado. Só então
  o aparelho vira reconhecido.
- **Esqueci minha senha:** código SMS do Firebase no celular
  cadastrado, nova senha, outras sessões/aparelhos revogados.
- **Cadastro rápido já existente:** não é reivindicado só conhecendo o
  telefone. Exige sessão/token original válido ou SMS no celular.
- **Pedido com conta:** nome, celular, endereço e aceite são
  reaproveitados; perfil da loja é determinístico e não duplica.
  Revogações posteriores no Meu perfil são respeitadas.
- **Meu perfil:** alterar consentimentos, endereços, favoritas, trocar
  senha, sair deste aparelho e apagar a conta com senha.

## Segurança e custo

- Senha nunca é guardada pura: hash `scrypt` com sal aleatório.
- Sessão da conta é aleatória, guardada no servidor só como hash,
  vinculada ao aparelho e válida por 180 dias.
- Cinco senhas erradas travam o login por 15 minutos; erro é genérico.
- SMS é custo somente quando necessário: recuperação, aparelho novo e
  reivindicação segura. Cadastro e login reconhecido não enviam SMS.
- Para o SMS funcionar em produção, o provedor **Telefone** do
  Firebase Authentication precisa estar ativo no projeto
  `express-entregas-2-testes`, com os domínios autorizados da Express.
- Nós `shopCustomerAccounts` e `shopDeliveryAccounts` são fechados nas
  regras do Realtime Database; acesso só pelas Cloud Functions.
