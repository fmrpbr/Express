# Express Delivery 3.2 — Consolidação e instruções ao Muse

Este roteiro substitui a preparação anterior de quatro arquivos. Os módulos de atendimento e acompanhamento v2 já estão públicos.

## Versões

- Espelho de referência da interface em delivery/3.2-espelho, commit 35c4924. As 32 referências em scripts/delivery32-public.json foram conferidas por SHA-256 no domínio www.expressentregas.com.br. A verificação abrange páginas, scripts e estilos do Delivery, worker e manifesto. Não certifica outros recursos de Hosting, funções, configurações ou dados.
- Base do GitHub f91f15d, com o acompanhamento de 2542825 adaptado e o incremento 3a33f50 alinhado à publicação v2 de 7406f9e. As branches do Muse com a opção de Pix manual permanecem independentes. O conteúdo público verificado corresponde à interface anterior a essa opção. Não faça merge integral sobre a main ou sobre a branch de Pix manual.
- Candidata delivery/3.2-consolidada. A única diferença da aplicação em relação ao espelho é a retirada do segundo carregamento idêntico de loja-modo.js na vitrine. O primeiro permanece antes de account.bundle.js. Nenhum deploy de backend, regras ou banco faz parte desta atualização.

## Publicação seletiva

1. Confirme o destino de Hosting, a revisão ativa, o projeto express-entregas-2-testes e o backup. Trabalhe em cópia do artefato completo ativo, fora do pacote. Preserve rotas, cabeçalhos e arquivos do Express Entregas. O verificador usa Python 3.10+ e curl.
2. Na raiz do pacote execute `python3 -B scripts/conferir_delivery32.py /artefato/loja --preparar /nova-pasta`. Forneça uma pasta de saída inexistente e fora da raiz publicada. O script confere as 32 referências locais e públicas. Se divergir, pare e reconcilie a revisão, sem alterar os hashes para aprovar.
3. Sobreponha apenas atualizar/loja/vitrine/index.html na cópia completa. Guarde restaurar fora da publicação. Não publique as pastas isoladas. Execute `python3 -B scripts/conferir_delivery32.py /artefato/loja --atualizado` e confira no diff geral que apenas loja/vitrine/index.html mudou.
4. Homologue login, SMS, endereços, Pix automático, cartão, checkout, atendimento, rastreio e PWA em ambiente isolado. Publique apenas o destino de Hosting confirmado se todos passarem. Execute `python3 -B scripts/conferir_delivery32.py /artefato/loja --atualizado --online` para conferir as 31 referências finais. Valide as URLs /loja/, /loja/vitrine/ e /loja/equipe/ sem dados fictícios em produção.
5. Em regressão, restaure a revisão de Hosting anterior ou o arquivo de retorno sobre o mesmo artefato completo. Registre revisão e resultados sem dados pessoais.

## Evidências

486 testes locais, 42 testes no emulador do Realtime Database e 3 testes Python. Chromium local com dados isolados nas larguras 320, 360, 390, 430, 768, 1024 e 1440. A verificação autenticada de serviços em produção, os pagamentos reais e a entrega física de notificações permanecem pendentes. Nenhuma publicação executada por este pacote.

No clone Git com histórico, execute `python3 -B scripts/test_consolidacao32.py` para comparar o espelho com a candidata e simular divergência no módulo de conta.
