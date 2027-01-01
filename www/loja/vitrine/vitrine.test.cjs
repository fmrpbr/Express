"use strict";
/* Vitrine reorganizada (2026-12-23): topo só Express Delivery, sem
 * card laranja, ícones SVG e abas Pedidos/Perfil com prova segura.
 * Rodar: node --test www/loja/vitrine/vitrine.test.cjs */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "vitrine.css"), "utf8");
const js = fs.readFileSync(path.join(__dirname, "vitrine.js"), "utf8");

test("topo só Express Delivery, sem subtítulo quebrando linhas", () => {
  assert.match(html, /<strong>Express Delivery<\/strong>/);
  assert.doesNotMatch(html, /Entrega pela Express Entregas/);
  assert.doesNotMatch(js, /Entrega pela Express Entregas/);
});

test("card laranja removido", () => {
  assert.doesNotMatch(html, /class="banner"|<h1>|>Ver lojas</);
  assert.doesNotMatch(css, /\.banner/);
  assert.doesNotMatch(js, /d\.banner/);
});

test("ícones SVG modernos, sem emoji como ícone principal", () => {
  assert.match(html, /<svg viewBox="0 0 24 24"/);
  assert.match(js, /const ICON = \{/);
  // Emoji só no título de compartilhamento (OG/Twitter), nunca como ícone da tela.
  assert.match(html, /og:title" content="Express Delivery — O que você vai pedir hoje\? 🛍️"/);
  const semMetaCompartilhamento = html.replace(/<meta (?:property="og:|name="twitter:)[^>]*>/g, "");
  assert.doesNotMatch(semMetaCompartilhamento + js, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
});

test("cards com logo quadrada sem distorcer e texto contido", () => {
  assert.match(css, /\.card \.logo\{width:76px;height:76px;flex:none;[^}]*object-fit:cover/);
  assert.match(css, /\.store \.logo\{width:72px;height:72px;[^}]*object-fit:cover/);
  assert.match(css, /\.card-body\{min-width:0/);
  assert.match(css, /-webkit-line-clamp:2/);
});

test("abas Pedidos e Perfil existem e usam prova segura", () => {
  assert.match(html, /data-view="pedidos"/);
  assert.match(html, /data-view="perfil"/);
  assert.match(html, /id="view-pedidos"/);
  assert.match(html, /id="view-perfil"/);
  // Perfil/pedidos só com token consentido do aparelho ou código+telefone.
  assert.match(js, /customerProfile", \{ slug, customerToken: token \}/);
  assert.match(js, /orderStatus", \{ code, phone/);
  assert.match(js, /Nenhum pedido guardado neste aparelho/);
  assert.match(js, /Nenhum perfil guardado neste aparelho/);
  assert.match(js, /data-export-all/);
  assert.match(js, /data-delete-account/);
});

test("Meu perfil aprovado: menu, chaves, cupons, favoritas e apagar conta", () => {
  for (const label of ["Meus pedidos", "Endereços salvos",
    "Promoções e cupons", "Lojas favoritas",
    "Privacidade e consentimentos", "Apagar minha conta", "Último pedido"]) {
    assert.match(js, new RegExp(label));
  }
  assert.match(js, /data-consent=/);
  assert.match(js, /updateCustomerProfile/);
  assert.match(js, /efeito imediato/);
  assert.match(js, /data-addr-form/);
  assert.match(js, /data-fav=/);
  assert.match(css, /\.switch:checked\{background:var\(--red\)\}/);
});

test("sacola/cadastro: aceite único, conta e-mail+senha sem Google", () => {
  const lojaHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const lojaJs = fs.readFileSync(path.join(__dirname, "..", "loja.js"), "utf8");
  const cartStep = lojaHtml.split('id="step-cart"')[1].split('id="step-register"')[0];
  assert.match(cartStep, /data-cart-fulfillment="delivery"/);
  assert.match(cartStep, /data-cart-fulfillment="pickup"/);
  assert.ok(cartStep.indexOf("data-cart-fulfillment") < cartStep.indexOf('id="cart-items"'));
  const register = lojaHtml.split('id="step-register"')[1].split('id="step-checkout"')[0];
  for (const id of ["register-name", "register-phone", "register-street",
    "register-number", "register-neighborhood", "register-zone"])
    assert.match(register, new RegExp(`id="${id}"`));
  assert.match(register, /Ler os termos antes de aceitar/);
  assert.match(register, /Aceitar e continuar/);
  assert.equal((register.match(/type="submit"/g) || []).length, 1);
  assert.doesNotMatch(register, /consentReuse|consentStoreOffers|consentExpressOffers|consentCrossStore/);
  assert.match(lojaJs, /customerRegistered\(\)/);
  assert.match(lojaJs, /pendingConsent = \{ reuse: true, storeOffers: true/);
  assert.match(lojaJs, /consent: pendingConsent/);
  assert.doesNotMatch(html, /Continuar com Google/);
  assert.match(html, /Conta Express Delivery/);
  assert.match(js, /customerAccount/);
  // Login unico (Fabio, 2027-01-01): aba Perfil sem login vai para
  // /entrar/, sem formulario duplicado nem texto celular e senha.
  assert.doesNotMatch(html, /account-login-form|account-register-form|account-reset-form|account-sms/);
  assert.doesNotMatch(html + js, /celular e senha/);
  assert.match(html, /id="account-session" hidden/);
  assert.match(js, /if \(!accountToken\(\)\) \{ location\.replace\("\/entrar\/"\); return; \}/);
  assert.match(register, /id="register-password"/);
});

test("cliente unificado: checkout sem bloco de consentimentos, escolha no perfil", () => {
  const lojaHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const lojaJs = fs.readFileSync(path.join(__dirname, "..", "loja.js"), "utf8");
  assert.doesNotMatch(lojaHtml, /Guardar meus dados \(opcional\)/);
  assert.doesNotMatch(lojaHtml, /name="consentReuse"/);
  assert.doesNotMatch(lojaHtml, /id="consent-box"/);
  assert.match(lojaJs, /consent: pendingConsent/);
  assert.match(js, /Seu cadastro é da Express Delivery, não de cada loja/);
  assert.match(js, /o checkout não pergunta de novo/);
  assert.match(lojaHtml, /vitrine\/\?aba=perfil/);
});

test("vitrine: selo de retirada e pagamentos resumidos", () => {
  assert.match(js, /Retirada no local/);
  assert.match(js, /pickup-badge/);
  assert.match(js, /paymentSummary/);
  assert.match(js, /Cartão de crédito/);
  assert.match(css, /\.pickup-badge/);
});


test("vitrine: Meu perfil mostra fidelidade com progresso e código", () => {
  assert.match(js, /Fidelidade/);
  assert.match(js, /pedidos concluídos para ganhar/);
  assert.match(js, /Benefício disponível/);
  assert.match(js, /válido até/);
  assert.match(js, /não acumula com cupom/);
});

test("navegação simples: lojas primeiro, secundário recolhido, cliente nunca preso", () => {
  assert.doesNotMatch(html, /id="(?:categorias|top)"|Categorias, top lojas/);
  assert.ok(html.indexOf('id="lista"') < html.indexOf('id="ultimas-sec"'));
  assert.match(html, /<details id="ultimas-sec" class="more-info" hidden>/);
  assert.match(html, /value="avaliacao">Mais bem avaliadas/);
  assert.match(html, /Sobre a Express Delivery e área do lojista/);
  assert.match(js, /aba === "lojas"/);
  // Loja: marca volta à vitrine, barra do cliente, saídas no acompanhamento
  const lojaHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(lojaHtml, /class="brand" href="vitrine\/"/);
  assert.match(lojaHtml, /class="customer-nav"/);
  assert.match(lojaHtml, /vitrine\/\?aba=pedidos/);
  assert.match(lojaHtml, /Ver outras lojas/);
  assert.match(lojaHtml, /id="track-reorder"/);
  assert.doesNotMatch(lojaHtml, /Cupons, fidelidade e mensagem/);
  assert.doesNotMatch(lojaHtml, /Agendar para depois/);
  assert.doesNotMatch(lojaHtml, /class="brand" href="#"/);
});

test("checkout limpo: sem blocos circulados, alteração só no perfil", () => {
  const lojaHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const lojaJs = fs.readFileSync(path.join(__dirname, "..", "loja.js"), "utf8");
  const checkout = lojaHtml.slice(lojaHtml.indexOf('id="step-checkout"'),
    lojaHtml.indexOf('id="step-address"'));
  // Caixa verde e avisos fora do checkout
  assert.doesNotMatch(checkout, /saved-customer|Repetir último|Adicionar favoritos|Apagar meus dados|Suas escolhas de dados/);
  assert.doesNotMatch(lojaJs, /Olá, \$\{esc\(profile/);
  // Cupom só no carrinho; no checkout só o valor sincronizado
  assert.equal((lojaHtml.match(/Adicionar cupom/g) || []).length, 1);
  assert.doesNotMatch(checkout, /Adicionar cupom|Agendar para depois/);
  assert.match(checkout, /<input type="hidden" name="cupom">/);
  // Contato salvo não mostra campos abertos; faltando, pede
  assert.match(checkout, /id="contact-fields"/);
  assert.match(lojaJs, /contactSaved/);
  assert.match(lojaJs, /wrap\.hidden = contactSaved && filled/);
  // Essencial presente
  for (const re of [/Entregar em/, /Retirar no local/, /Forma de pagamento/,
    /Total do pedido/, /Fazer pedido/]) assert.match(checkout, re);
});

test("perfil sem login vai ao login unico (Fabio 2027-01-01)", () => {
  // Sem duplicacao: Perfil nao tem login/cadastro proprio; sem
  // sessao de cliente redireciona para /entrar/ e logado mostra
  // perfil/pedidos. Criar conta fica na tela de login unico.
  assert.doesNotMatch(js, /account-legacy-password-form|Aceitar e criar senha/);
  assert.match(js, /renderAccount\(centralProfile\?\.profile \|\| profiles\[0\]\?\.profile/);
  assert.match(html, /vitrine\.js\?v=perfil-login1/);
  const centralHtml = fs.readFileSync(path.join(__dirname, "..", "..", "central", "index.html"), "utf8");
  const centralJs = fs.readFileSync(path.join(__dirname, "..", "..", "central", "central.js"), "utf8");
  assert.match(centralHtml, /id="central-register-form"/);
  assert.match(centralHtml, /Aceitar e criar conta/);
  assert.doesNotMatch(centralHtml, /href="\.\.\/\?aba=perfil"/);
  assert.match(centralJs, /operation: "register"/);
});

test("auditoria 2026-12-26: titulo lojas, estados, rodape legal e SEO", () => {
  // Topo limpo (Fabio, 2026-12-29): so Express Delivery e a pergunta;
  // "Lojas de Aracruz" fica no <title> SEO, nao duplicado na tela.
  assert.match(html, /<title>Lojas de Aracruz — Express Delivery/);
  assert.match(html, /<h1 class="discovery-title">O que você vai pedir hoje\?<\/h1>/);
  assert.doesNotMatch(html, /vitrine da Express Entregas<\/small>/);
  assert.doesNotMatch(html, /Peça pelo link, sem baixar aplicativo/);
  assert.match(html, /rel="canonical" href="https:\/\/www\.expressentregas\.com\.br\/"/);
  // Topo limpo (Fabio, 2026-12-31): sem sino, Rastrear ou Entrar;
  // so o icone de perfil e Aracruz como nome da cidade, sem filtro.
  assert.doesNotMatch(html, /href="\/rastreio\/">Rastrear/);
  assert.doesNotMatch(html, /top-entrar/);
  assert.match(html, /class="top-perfil" data-top-perfil/);
  assert.match(js, /data-top-perfil[\s\S]*accountToken\(\)[\s\S]*\/entrar\//);
  assert.match(js, /showView\("pedidos"\)/);
  assert.match(html, /<span id="cidade">Aracruz<\/span>/);
  assert.doesNotMatch(html, /<select id="bairro"/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /<noscript>/);
  assert.match(html, /Dimension Solutions LTDA · CNPJ 67\.731\.179\/0001-28/);
  assert.match(html, /href="\/termos\/"/);
  assert.match(html, /href="\/privacidade\/"/);
  assert.match(html, /wa\.me\/5527997042327/);
  assert.match(html, /href="\/entrar\/">Entrar como lojista/);
  assert.match(html, /href="\/cadastro\/">Cadastrar minha loja/);
  assert.match(js, /Nenhuma loja aberta agora em Aracruz/);
  assert.match(js, /data-retry-vitrine/);
  assert.match(js, /Carregando lojas de Aracruz/);
  assert.match(css, /\.view\[hidden\]\{display:none!important\}/);
  assert.match(css, /#saved-bags\[hidden\],#personal\[hidden\],#compare\[hidden\],\.panel\[hidden\]\{display:none!important\}/);
  assert.match(html, /id="personal" hidden/);
  assert.match(html, /id="compare" class="panel" aria-live="polite" hidden/);
  assert.match(css, /@media\(max-width:380px\)/);
  const robots = fs.readFileSync(path.join(__dirname, "..", "..", "robots.txt"), "utf8");
  assert.match(robots, /Allow: \/\$/m);
  assert.match(robots, /Disallow: \/rastreio\//);
  const sitemap = fs.readFileSync(path.join(__dirname, "..", "..", "sitemap.xml"), "utf8");
  assert.match(sitemap, /expressentregas\.com\.br\/<\/loc>/);
  assert.match(sitemap, /cadastro\//);
  assert.doesNotMatch(sitemap, /rastreio|aba=perfil/);
});

test("tela do lojista: indicação MP, benefícios e credenciais", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "..", "lojista", "index.html"), "utf8");
  assert.match(page, /https:\/\/mpago\.li\/2Y6fD4B/);
  assert.match(page, /R\$ 20 de desconto/);
  assert.match(page, /pagamento mínimo de <strong>R\$ 50<\/strong>/);
  assert.match(page, /válido por <strong>7 dias<\/strong>/);
  assert.match(page, /120% do CDI/);
  assert.match(page, /não vale para faturas, boletos, Pix QR e Pix copia e cola/);
  assert.match(page, /Access Token/);
  assert.match(page, /Public Key/);
  assert.match(page, /nunca envie seu Access Token por WhatsApp/);
  assert.match(page, /dinheiro<\/strong> na entrega ou retirada/);
  assert.doesNotMatch(page, /Sem dinheiro/);
});

test("localizacao compacta e download direto ao tocar no app (Fabio, 2027-01-01)", () => {
  assert.match(css, /\.loc\{display:inline-flex;width:auto;max-width:none/);
  assert.match(html, /pwa-install\.js\?v=1" data-app="Express Delivery"/);
  const download = fs.readFileSync(path.join(__dirname, "..", "..", "download", "index.html"), "utf8");
  assert.match(download, /data-app="motoboy"/);
  assert.match(download, /data-app-primary>Baixar agora/);
  assert.match(download, /href="\.\.\/entrar\/\?instalar=1" data-app-primary>Instalar agora/);
  assert.match(download, /href="\.\.\/\?instalar=1" data-app-primary>Instalar agora/);
  assert.match(download, /querySelector\('\[data-app-primary\]'\)\?\.click\(\)/);
  assert.doesNotMatch(download, /card mobi" data-app/);
  const install = fs.readFileSync(path.join(__dirname, "..", "..", "pwa-install.js"), "utf8");
  assert.match(install, /beforeinstallprompt/);
  assert.match(install, /instalar'\) !== '1'/);
});
