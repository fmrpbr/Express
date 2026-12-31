# Migração futura do Express Delivery (não ativar agora)
Hoje a raiz de expressentregas.com.br é a vitrine do Delivery; /loja/vitrine/ redireciona para a raiz preservando parâmetros. Slugs das lojas são estáveis (/loja/?loja=<slug>).
Quando existir domínio exclusivo: 1) apontar DNS/Hosting; 2) trocar baseUrl em www/site-config.js e canonical/OG/sitemap; 3) redirect 301 da raiz e /loja/vitrine/ para o novo domínio preservando query; 4) manter /central/, /entregas/, /admin/, /rastreio/ no domínio atual; 5) validar compartilhamentos WhatsApp e PWA instalados.
