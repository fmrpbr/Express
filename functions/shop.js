"use strict";

// Loja própria da Express (MVP backend): catálogo, pedido do cliente com
// Pix direto ao lojista (confirmação manual) e chamada do motoboy pelo
// mesmo orderCommand (execute) das corridas atuais.
//
// Modelo RTDB (escrita só servidor; leitura pública só via esta Function):
//   storefronts/{storeUid}      loja (slug, nome, horários, pausa, áreas,
//                               aprovação) — sem chave Pix
//   storefrontPix/{storeUid}    chave Pix/nome/cidade — nó separado,
//                               sem leitura de cliente (nem do dono)
//   shopSlugs/{slug}            índice slug -> storeUid
//   catalogs/{storeUid}/categories|products/{id}  preço em centavos
//   shopOrders/{id}             pedido (itens com preço congelado, cliente,
//                               bairro/zona, taxa, total, estados, requestId,
//                               deliveryOrderId quando a corrida nasce)
//   shopOrderCodes/{code}       índice código público -> pedido
//   shopPhoneOrders|shopIpOrders  índices de limite antifraude
//   shopStats/{storeUid}/{dia}/{origem}  visitas agregadas por origem
//   shopVisitVisitors/...        hash do visitante (dedupe do dia)
//
// Estados do pedido: awaiting_payment -> awaiting_confirmation ("já paguei")
//   -> confirmed (Pix confirmado pelo lojista) -> preparing -> ready
//   -> dispatched (corrida criada); rejected/expired são saídas.
// Pedido não confirmado expira (30 min; "já paguei" estende +15 min) sem
// chamar motoboy. A taxa de entrega sai das tarifas vigentes no servidor
// (mesma fonte da cotação da chatBridge), nunca do navegador.
//
// Pedido pelo Muse (cliente conversando com o Muse dele): mesmas ações
// públicas do link, sem conta e sem token — o vínculo cliente-loja é o
// código/link da loja (slug, origem "muse") que o cliente cola uma vez
// na conversa. quoteCart cota a sacola sem criar pedido; createOrder
// com channel:"muse" exige confirmed:true (confirmação explícita do
// cliente após o resumo) e força origin:"muse"; as respostas trazem
// mensagens prontas (resumo, Pix copia-e-cola, acompanhamento) para a
// conversa. Não há diretório Muse Network nem push automático: o
// acompanhamento é consultado na conversa por código+telefone, e a
// ação orderUpdates devolve só os eventos novos desde o marco `since`
// (Pix confirmado, preparo, pronto, aceite, coleta, chegada registrada
// pelo motoboy, entrega e cancelamento) para o Muse avisar quando
// verificar — sem prometer aviso com a conversa fechada.
//
// Rastreio visível: com a corrida criada (open/run), o cliente vê o link
// de rastreio no acompanhamento (código+telefone: link, chat da loja e
// Muse) e o lojista tem a ação trackingMessage no dashboard (copiar link
// e abrir o WhatsApp com a mensagem pronta; nada é enviado sozinho). O
// link é o mesmo do painel/chatBridge (token de 24h gerado pelo
// orderCommand "tracking", reaproveitado enquanto válido); a página
// pública de rastreio não mostra endereço/telefone e só identifica o
// motoboy depois do aceite (domain.js/publicTracking).
//
// Base de clientes (shop-customers.js): perfil da loja só com
// consentimento explícito e separado para reaproveitar dados x receber
// ofertas da loja; base da Express separada e só com consentimento
// próprio. Sem consentimento de publicidade, fora de segmento/exportação.
// Endereços nomeados (Casa/Trabalho/Outro, até 5, um principal) por loja
// e, só com consentimento Express separado (crossStore), sugestão do
// último endereço em outra loja — lojista nunca acessa o cofre entre
// lojas. GPS é só sugestão no aparelho (botão do cliente); coordenada
// nunca é enviada nem guardada aqui, e zona/taxa são recalculadas pelo
// bairro confirmado no servidor.
//
// Desconto de entrega da loja (storefronts.deliveryDiscount): a loja
// pode subsidiar parte ou toda a taxa para o cliente (percentual,
// valor fixo ou grátis, com pedido mínimo opcional em produtos). O
// cliente paga deliveryFeeCents (já com desconto) no Pix; a diferença
// deliveryDiscountCents é custo da loja. O motoboy SEMPRE vê e recebe
// courierFeeCents, o valor cheio da tarifa vigente no servidor: a
// corrida nasce com expectedFee = valor cheio, nunca com o valor
// descontado do cliente.
//
// Retirada no local + pagamento na entrega/retirada: a loja configura
// pickup (ativar, instruções, tempo) e paymentConfig (Pix, dinheiro,
// débito/crédito na maquininha, cada um com taxa percentual/fixa e
// quem paga a taxa: cliente ou loja). Retirada não tem taxa, endereço
// nem motoboy. Dinheiro/cartão não aguardam Pix: o pedido nasce
// confirmado com pagamento pendente na entrega/retirada, troco
// registrado e coleta explícita (motoboy ou loja); o lojista confirma
// o recebimento. Taxa de pagamento nunca reduz o valor do motoboy
// nem o piso da tabela: é acréscimo ao cliente ou custo da loja.
//
// Combos e promoções programadas (shop-promotions.js, nó
// shopPromotions/{storeUid}): combo com preço fechado, leve X pague Y
// e desconto por produto/categoria/loja, com dias, janela de horário,
// validade e limite de usos validados no servidor. O desconto é custo
// da loja, registrado separado (promotionDiscountCents); a taxa do
// motoboy continua a tabela cheia. Pedido agendado usa a promoção
// vigente no horário agendado, não no clique.
//
// Avaliação pós-entrega/retirada (shop-reviews.js): cliente avalia
// loja e motoboy (1-5 estrelas + comentário opcional) uma única vez
// por pedido entregue/retirado, com código+telefone; média pública
// da loja na vitrine/página só com avaliações reais; nota do
// motoboy só interna (lojista/admin); moderação oculta comentário
// mantendo a nota na média, com registro.
//
// Fidelidade simples (shop-loyalty.js, docs/FIDELIDADE.md): a cada X
// pedidos concluídos/entregues/retirados, cliente com consentimento
// de guardar dados nesta loja ganha benefício de uso único
// (desconto nos produtos, entrega grátis ou brinde), custo da loja,
// sem acumular com cupom nem com promoção (benefício fica
// guardado) e sem reduzir o valor cheio do motoboy.
//
// Chat da loja (assistente dentro da página pública ?loja=<slug>): o
// mesmo contrato, com channel:"loja-chat" — também exige confirmed:true
// e força origin:"loja-chat", para o dashboard/comanda/relatórios
// identificarem "Veio de: Chat da loja". Não é o Muse do aplicativo;
// é a conversa guiada da própria página, conferida contra o catálogo
// real no cliente e precificada/validada aqui no servidor.

const crypto = require("node:crypto");
const Tariffs = require("./tariffs");
const City = require("./city-access");
const defaultRates = require("./default-rates.json");
const { buildPixBrCode } = require("./pix-brcode");
const { createShopImages } = require("./shop-images");
const { createCustomerBase } = require("./shop-customers");
const { createLoyalty } = require("./shop-loyalty");
const Promotions = require("./shop-promotions");
const { createShopReviews } = require("./shop-reviews");
const { createMercadoPago } = require("./shop-mercadopago");

const PAYMENT_WINDOW_MS = 30 * 60 * 1000;
const REPORTED_EXTENSION_MS = 15 * 60 * 1000;
const MAX_ITEMS_LINES = 50;
const MAX_QTY = 99;
const MAX_TOTAL_CENTS = 1000000; // R$ 10.000,00 por pedido
const MAX_PRODUCTS = 500;
const MAX_CATEGORIES = 50;
const MAX_OPTION_GROUPS = 10;
const MAX_OPTIONS_PER_GROUP = 50;
const MAX_GROUP_CHOICES = 20;
const PHONE_ORDERS_PER_HOUR = 5;
const IP_ORDERS_PER_HOUR = 20;
const AWAITING = ["awaiting_payment", "awaiting_confirmation"];
const RESERVED_SLUGS = new Set([
  "admin", "api", "cadastro", "download", "express", "expressentregas",
  "loja", "login", "vitrine", "painel", "rastreio", "suporte", "webhook", "www",
]);

class ShopError extends Error {
  // details: dado seguro e legível por máquina para a página distinguir
  // estados (ex.: { storeStatus: "pending" }) sem depender do texto.
  constructor(code, message, details = null) {
    super(message); this.code = code; this.details = details;
  }
}
const fail = (condition, message, code = "failed-precondition") => {
  if (!condition) throw new ShopError(code, message);
};
const key = (value, label) => {
  fail(typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value),
    `${label} inválido.`, "invalid-argument");
  return value;
};
const text = (value, max, required = false) => {
  if (value === undefined || value === null) value = "";
  fail(typeof value === "string" && value.length <= max && (!required || value.trim()),
    "Texto inválido.", "invalid-argument");
  return value.trim();
};
const intIn = (value, min, max, label) => {
  fail(Number.isSafeInteger(value) && value >= min && value <= max,
    `${label} inválido.`, "invalid-argument");
  return value;
};
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");

function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  const local = digits.length > 11 && digits.startsWith("55") ? digits.slice(2) : digits;
  fail(/^[1-9]\d9?\d{8}$/.test(local), "Informe um telefone/WhatsApp válido com DDD.", "invalid-argument");
  return local;
}
function slugify(value) {
  return String(value || "").normalize("NFD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)
    .replace(/-+$/g, "");
}
function validSlug(value) {
  const slug = text(value, 40, true).toLowerCase();
  fail(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/.test(slug) && !RESERVED_SLUGS.has(slug),
    "Endereço da loja inválido ou reservado. Use letras, números e hífens.", "invalid-argument");
  return slug;
}
function additionalPhotos(value) {
  if (value === undefined) return [];
  fail(Array.isArray(value) && value.length <= 4, "Use até quatro fotos extras.", "invalid-argument");
  const urls = value.map(url => {
    fail(typeof url === "string" && url.length <= 500 && URL.canParse(url) &&
      /^https:\/\//i.test(url) && !/\s/.test(url) && !new URL(url).username && !new URL(url).password,
      "Informe um endereço HTTPS válido para cada foto.", "invalid-argument");
    return url;
  });
  fail(new Set(urls).size === urls.length,"Remova fotos repetidas.","invalid-argument");
  return urls;
}
function httpsUrl(value, label) {
  const url = text(value, 500);
  fail(!url || url.startsWith("https://"), `${label} deve ser um endereço https.`, "invalid-argument");
  return url;
}

// Horários por dia da semana (0=domingo..6=sábado), fuso da operação.
// Sem horários configurados a loja é considerada aberta (a pausa manual
// controla); dia sem horário = fechada naquele dia. Fecha <= abre é
// tratado como virada de madrugada.
function saoPauloParts(now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo", weekday: "short",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(now));
  const get = type => parts.find(part => part.type === type).value;
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { weekday, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}
function openNow(storefront, now) {
  const hours = storefront?.hours;
  if (!hours || !Object.keys(hours).length) return true;
  const { weekday, minutes } = saoPauloParts(now);
  const toMinutes = value => {
    const [hour, minute] = String(value).split(":").map(Number);
    return hour * 60 + minute;
  };
  const today = hours[String(weekday)] || hours[weekday];
  if (today?.open && today?.close) {
    const open = toMinutes(today.open), close = toMinutes(today.close);
    if (close > open && minutes >= open && minutes < close) return true;
    if (close <= open && minutes >= open) return true; // vira a madrugada
  }
  const yesterday = hours[String((weekday + 6) % 7)] || hours[(weekday + 6) % 7];
  if (yesterday?.open && yesterday?.close) {
    const open = toMinutes(yesterday.open), close = toMinutes(yesterday.close);
    if (close <= open && minutes < close) return true;
  }
  return false;
}
function validHours(value) {
  if (value === undefined || value === null) return null;
  fail(typeof value === "object" && !Array.isArray(value), "Horários inválidos.", "invalid-argument");
  const hours = {};
  for (const [day, range] of Object.entries(value)) {
    fail(/^[0-6]$/.test(day), "Dia da semana inválido nos horários.", "invalid-argument");
    if (range === null) continue;
    fail(range && /^([01]\d|2[0-3]):[0-5]\d$/.test(range.open || "") &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(range.close || "") && range.open !== range.close,
      "Horário de funcionamento inválido.", "invalid-argument");
    hours[day] = { open: range.open, close: range.close };
  }
  return Object.keys(hours).length ? hours : null;
}


// Origem de divulgação (?origem=instagram): slug curto, sem dado pessoal.
const DELIVERY_DISCOUNT_TYPES = ["none", "percent", "fixed", "free", "price"];
// Configuração do preço/desconto de entrega da loja. value: percentual
// (1-100) em "percent", centavos em "fixed", preço final cobrado do
// cliente em centavos em "price" (pode ser menor, igual ou maior que a
// tarifa; a diferença é da loja, para mais ou para menos), 0 em
// "free"/"none".
// minOrderCents: mínimo em produtos para valer (0 = sempre).
function validDeliveryDiscount(value) {
  if (value === undefined || value === null) {
    return { type: "none", value: 0, minOrderCents: 0, passExtraPercent: 0 };
  }
  fail(value && typeof value === "object" && !Array.isArray(value),
    "Desconto de entrega inválido.", "invalid-argument");
  const type = text(value.type, 20, true).toLowerCase();
  fail(DELIVERY_DISCOUNT_TYPES.includes(type),
    "Tipo de desconto de entrega inválido.", "invalid-argument");
  const minOrderCents = value.minOrderCents !== undefined
    ? intIn(value.minOrderCents, 0, MAX_TOTAL_CENTS,
        "Pedido mínimo do desconto de entrega")
    : 0;
  // Repasse ao motoboy do que a loja cobrar acima da tabela (0-100%).
  // A tabela é piso: motoboy nunca recebe menos que o valor base.
  const passExtraPercent = value.passExtraPercent !== undefined
    ? intIn(value.passExtraPercent, 0, 100, "Repasse do excedente ao motoboy")
    : 0;
  if (type === "none" || type === "free") {
    return { type, value: 0,
      minOrderCents: type === "none" ? 0 : minOrderCents, passExtraPercent };
  }
  const amount = type === "percent"
    ? intIn(value.value, 1, 100, "Percentual de desconto na entrega")
    : type === "price"
      ? intIn(value.value, 0, MAX_TOTAL_CENTS, "Preço de entrega da loja")
      : intIn(value.value, 1, MAX_TOTAL_CENTS, "Valor do desconto na entrega");
  return { type, value: amount, minOrderCents, passExtraPercent };
}
// Leitura segura do que está gravado: config inválida/antiga = sem desconto.
function deliveryDiscountOf(storefront) {
  try { return validDeliveryDiscount(storefront?.deliveryDiscount); }
  catch { return { type: "none", value: 0, minOrderCents: 0, passExtraPercent: 0 }; }
}
// Aplica o desconto sobre a taxa cheia. itemsTotalCents null = ainda
// não se sabe o valor dos produtos (vitrine/áreas): desconto com
// pedido mínimo não é prometido, só sinalizado em promoMinOrderCents.
function applyDeliveryDiscount(config, courierFeeCents, itemsTotalCents = null) {
  const cfg = config || { type: "none", value: 0, minOrderCents: 0,
    passExtraPercent: 0 };
  const conditional = cfg.type !== "none" && cfg.minOrderCents > 0;
  const applied = cfg.type !== "none" &&
    (!conditional || (itemsTotalCents !== null &&
      itemsTotalCents >= cfg.minOrderCents));
  let customerFeeCents = courierFeeCents;
  if (applied) {
    customerFeeCents = cfg.type === "free" ? 0
      : cfg.type === "price" ? cfg.value
      : cfg.type === "percent"
        ? courierFeeCents - Math.round(courierFeeCents * cfg.value / 100)
        : courierFeeCents - Math.min(cfg.value, courierFeeCents);
  }
  // adjustment > 0: loja banca; < 0: loja cobra acima da tarifa e a
  // diferença fica com ela. Motoboy recebe courierFeeCents nos dois.
  const adjustmentCents = courierFeeCents - customerFeeCents;
  // Excedente cobrado acima da tabela: a loja pode repassar parte ou
  // tudo ao motoboy. Piso garantido: total do motoboy >= tabela.
  const extraChargedCents = Math.max(0, -adjustmentCents);
  const courierExtraCents = Math.round(
    extraChargedCents * (cfg.passExtraPercent || 0) / 100);
  return {
    applied: applied && adjustmentCents !== 0,
    conditional,
    promoMinOrderCents: conditional ? cfg.minOrderCents : 0,
    deliveryDiscountCents: Math.max(0, adjustmentCents),
    deliveryAdjustmentCents: adjustmentCents,
    customerFeeCents,
    courierBaseFeeCents: courierFeeCents,
    courierExtraCents,
    courierTotalFeeCents: courierFeeCents + courierExtraCents,
  };
}
// Retirada no local: sem taxa, sem endereço de entrega, sem motoboy.
function validPickupConfig(value) {
  if (value === undefined || value === null) {
    return { enabled: false, instructions: "", minutes: 30 };
  }
  fail(value && typeof value === "object" && !Array.isArray(value),
    "Configuração de retirada inválida.", "invalid-argument");
  return {
    enabled: value.enabled === true,
    instructions: text(value.instructions, 300),
    minutes: value.minutes !== undefined
      ? intIn(value.minutes, 0, 480, "Tempo de retirada") : 30,
  };
}
function pickupOf(storefront) {
  try { return validPickupConfig(storefront?.pickup); }
  catch { return { enabled: false, instructions: "", minutes: 30 }; }
}

// Débito online usa "debito" para preservar o significado de "debit" (maquininha antiga).
// A chave Pix direta é privada e tem autorização separada da configuração de taxas.
const cardOnline = method => method === "credit" || method === "debito";
const directPix = Symbol("directPix");
const PAYMENT_METHODS = {
  debito: "Débito online Mercado Pago",
  cash: "Dinheiro",
  pix: "Pix automático",
  credit: "Cartão de crédito online",
};
// Rótulo histórico só para pedido antigo/relatório.
const LEGACY_PAYMENT_LABELS = {
  debit: "Cartão de débito na maquininha",
};
const paymentLabelOf = method =>
  PAYMENT_METHODS[method] || LEGACY_PAYMENT_LABELS[method] || method;
const defaultPaymentEntry = (enabled, method) => method === "cash"
  ? { enabled, feePercentBps: 0, feeFixedCents: 0, feePayer: "store",
      releaseDays: 0, returnPolicy: "delivery" }
  : {
      enabled, feePercentBps: 0, feeFixedCents: 0, feePayer: "store",
      releaseDays: method === "credit" ? 30 : 0,
      ...(method === "credit"
        ? { maxInstallments: 1, installmentFeePercentBps: 0 } : {}),
    };
function validPaymentConfig(value) {
  const fallback = {
    // Dinheiro nasce desligado sem config: a loja liga no dashboard.
    cash: defaultPaymentEntry(false, "cash"),
    pix: defaultPaymentEntry(true, "pix"),
    credit: defaultPaymentEntry(true, "credit"),
    debito: defaultPaymentEntry(false, "debito"),
  };
  if (value === undefined || value === null) return fallback;
  fail(typeof value === "object" && !Array.isArray(value),
    "Formas de pagamento inválidas.", "invalid-argument");
  const config = {};
  for (const method of Object.keys(PAYMENT_METHODS)) {
    const raw = value[method];
    if (raw === undefined || raw === null) {
      // Config antiga sem crédito online: nasce ativado, mas só aparece
      // ao cliente com Mercado Pago + Public Key conectados.
      config[method] = fallback[method];
      continue;
    }
    fail(typeof raw === "object" && !Array.isArray(raw),
      "Forma de pagamento inválida.", "invalid-argument");
    if (method === "cash") {
      // Dinheiro: sem taxa de processamento. Só a política do
      // retorno do motoboy (recebe e repassa à loja): na entrega,
      // absorvido pela loja ou acréscimo automático exibido.
      // "percent" antigo (taxa da maquininha) vira automático.
      let returnPolicy = raw.returnPolicy ?? "delivery";
      if (returnPolicy === "percent") returnPolicy = "automatic";
      fail(["delivery", "store", "automatic"].includes(returnPolicy),
        "Opção de retorno do dinheiro inválida.", "invalid-argument");
      config[method] = { ...defaultPaymentEntry(raw.enabled === true, "cash"),
        returnPolicy };
      continue;
    }
    let feePercentBps = 0;
    if (raw.feePercentBps !== undefined) {
      feePercentBps = intIn(raw.feePercentBps, 0, 3000,
        "Taxa percentual de processamento");
    } else if (raw.feePercent !== undefined) {
      fail(typeof raw.feePercent === "number" && raw.feePercent >= 0 &&
        raw.feePercent <= 30,
        "Taxa percentual de processamento inválida.", "invalid-argument");
      feePercentBps = Math.round(raw.feePercent * 100);
    }
    const feePayer = raw.feePayer === undefined
      ? "store" : text(raw.feePayer, 20, true);
    fail(["customer", "store"].includes(feePayer),
      "Quem paga a taxa de processamento deve ser o cliente ou a loja.",
      "invalid-argument");
    const releaseDays = raw.releaseDays === undefined
      ? fallback[method].releaseDays
      : intIn(raw.releaseDays, 0, 30, "Prazo de liberação");
    fail(method === "credit"
        ? [0, 14, 30].includes(releaseDays) : releaseDays === 0,
      method === "credit"
        ? "Prazo de liberação do cartão: na hora, 14 ou 30 dias."
        : "Pix automático libera na hora.",
      "invalid-argument");
    config[method] = {
      enabled: raw.enabled === true,
      feePercentBps,
      feeFixedCents: raw.feeFixedCents !== undefined
        ? intIn(raw.feeFixedCents, 0, MAX_TOTAL_CENTS,
            "Taxa fixa de processamento") : 0,
      feePayer,
      releaseDays,
      ...(method === "credit" ? {
        maxInstallments: raw.maxInstallments === undefined ? 1
          : intIn(raw.maxInstallments, 1, 12, "Máximo de parcelas"),
        installmentFeePercentBps:
          raw.installmentFeePercentBps !== undefined
            ? intIn(raw.installmentFeePercentBps, 0, 3000,
                "Taxa adicional por parcela")
            : raw.installmentFeePercent !== undefined
              ? Math.round(Math.min(30, Math.max(0,
                  Number(raw.installmentFeePercent) || 0)) * 100)
              : 0,
      } : {}),
    };
  }
  fail(Object.values(config).some(entry => entry.enabled),
    "Ative Dinheiro, Pix automático ou cartão de crédito online.",
    "invalid-argument");
  return config;
}
function paymentConfigOf(storefront) {
  try { return validPaymentConfig(storefront?.paymentConfig); }
  catch { return validPaymentConfig(null); }
}
const percentText = bps => `${(bps / 100).toFixed(2).replace(".", ",").replace(/,?0+$/, "")}%`;
function processingRateBps(entry, installments = 1) {
  return (entry?.feePercentBps || 0) +
    (entry?.installmentFeePercentBps || 0) *
      Math.max(0, (installments || 1) - 1);
}
function paymentFeeText(entry, method, installments = 1) {
  if (method === "cash") {
    return "sem taxa de processamento · pagar em dinheiro na entrega ou retirada";
  }
  const rateBps = processingRateBps(entry, installments);
  const parts = [];
  if (rateBps) parts.push(percentText(rateBps));
  if (entry.feeFixedCents) {
    parts.push(`R$ ${(entry.feeFixedCents / 100).toFixed(2).replace(".", ",")}`);
  }
  const release = method === "credit"
    ? entry.releaseDays === 0 ? "liberação na hora"
      : `liberação em ${entry.releaseDays} dias`
    : "liberação na hora";
  const installmentsText = method === "credit"
    ? installments > 1 ? ` · ${installments}x` : " · à vista" : "";
  if (!parts.length) {
    return `sem taxa de processamento configurada · ${release}${installmentsText}`;
  }
  return entry.feePayer === "store"
    ? `taxa de processamento de ${parts.join(" + ")} absorvida pela loja · ${release}${installmentsText}`
    : `+ ${parts.join(" + ")} de taxa de processamento · ${release}${installmentsText}`;
}
// Lista pública/dashboard: Dinheiro (se a loja ligou) + Pix/cartão
// somente com Mercado Pago ativo; cartão exige também Public Key.
function paymentMethodsView(storefront, mercadoPago = null) {
  const config = paymentConfigOf(storefront);
  const direct = storefront?.[directPix];
  const mpActive = Boolean(mercadoPago?.accessToken &&
    mercadoPago.enabled !== false);
  return Object.keys(PAYMENT_METHODS)
    .filter(method => (method === "pix" && direct) || config[method].enabled &&
      (method !== "debito" || mercadoPago?.debitReady) &&
      (method === "cash" || (mpActive &&
        (!cardOnline(method) || mercadoPago?.publicKey))))
    .map(method => method === "pix" && direct ? {
      method, label:"Pix direto à loja",enabled:true,automatic:false,provider:"manual",
      version:direct.version,feeText:"Sem taxa • confirmação pela loja",feePercentBps:0,feeFixedCents:0,
      feePayer:"store",releaseDays:0,onDelivery:false
    } : ({
      method, label: PAYMENT_METHODS[method], enabled: true,
      automatic: method !== "cash",
      provider: method === "cash" ? null : "mercadopago",
      ...config[method],
      feeText: paymentFeeText(config[method], method),
      onDelivery: method === "cash",
    }));
}
// Taxa de processamento sobre a base (produtos - descontos + entrega
// cobrada do cliente). Repasse ao cliente usa gross-up do percentual:
// o Mercado Pago cobra sobre o total cobrado, então o acréscimo cobre
// a taxa sobre ele mesmo; a fixa entra uma vez. Absorvida pela loja,
// o custo estimado é percentual sobre a base + fixa. Nunca reduz o
// motoboy/piso.
function paymentFeeFor(entry, baseCents, installments = 1, method = "") {
  if (method === "cash") {
    return { feeCents: 0, storeFeeCostCents: 0, rateBps: 0 };
  }
  const rateBps = processingRateBps(entry, installments);
  const fixed = entry.feeFixedCents || 0;
  if (entry.feePayer === "store") {
    return { feeCents: 0,
      storeFeeCostCents: Math.round(baseCents * rateBps / 10000) + fixed,
      rateBps };
  }
  const grossBase = rateBps > 0 && rateBps < 10000
    ? Math.ceil((baseCents + fixed) * 10000 / (10000 - rateBps))
    : baseCents + fixed;
  return { feeCents: Math.max(0, grossBase - baseCents),
    storeFeeCostCents: 0, rateBps };
}
function validInstallments(value, entry, method) {
  if (method !== "credit") return 1;
  const installments = value === undefined || value === null || value === ""
    ? 1 : intIn(value, 1, 12, "Parcelas");
  fail(installments <= (entry?.maxInstallments || 1),
    `Esta loja aceita cartão em até ${entry?.maxInstallments || 1}x.`,
    "invalid-argument");
  return installments;
}
function validFulfillment(value) {
  const fulfillment = text(value, 20).toLowerCase() || "delivery";
  fail(["delivery", "pickup"].includes(fulfillment),
    "Escolha entrega ou retirada no local.", "invalid-argument");
  return fulfillment;
}
function validPaymentMethod(value) {
  const method = text(value, 20).toLowerCase() || "pix";
  fail(Object.hasOwn(PAYMENT_METHODS, method),
    "Formas de pagamento: Dinheiro, Pix automático ou cartão de " +
    "crédito online pelo Mercado Pago da loja.", "invalid-argument");
  return method;
}

function validOrigin(value) {
  const origin = text(value, 40).toLowerCase();
  if (!origin) return "direto";
  fail(/^[a-z0-9][a-z0-9_-]{0,39}$/.test(origin),
    "Origem do link inválida.", "invalid-argument");
  return origin;
}
function dayKeySP(at) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(at));
}
// Agendamento: antecedência mínima configurável da loja e janela máxima.
function schedulingOf(storefront) {
  return {
    enabled: storefront?.schedulingEnabled !== false,
    leadMinutes: Number.isSafeInteger(storefront?.scheduleLeadMinutes)
      ? storefront.scheduleLeadMinutes : 60,
    maxDays: Number.isSafeInteger(storefront?.scheduleMaxDays)
      ? storefront.scheduleMaxDays : 7,
  };
}
function validScheduledFor(storefront, value, now) {
  if (value === undefined || value === null) return null;
  const scheduling = schedulingOf(storefront);
  fail(scheduling.enabled, "Esta loja não aceita pedidos agendados.", "failed-precondition");
  fail(Number.isSafeInteger(value), "Horário do agendamento inválido.", "invalid-argument");
  fail(value >= now + scheduling.leadMinutes * 60000,
    `Agende com pelo menos ${scheduling.leadMinutes} minutos de antecedência.`,
    "failed-precondition");
  fail(value <= now + scheduling.maxDays * 86400000,
    `Agende no máximo ${scheduling.maxDays} dias à frente.`, "failed-precondition");
  fail(openNow(storefront, value),
    "A loja está fechada no horário escolhido. Escolha outro horário.",
    "failed-precondition");
  return value;
}

// Grupos de opções de montagem (ex.: açaí: tamanho escolha 1 obrigatório,
// cobertura/frutas/complementos até N, grátis ou com adicional). Ficam no
// produto do catálogo: optionGroups[{id,name,min,max,options[{id,name,
// priceCents,available}]}]. Preço adicional pode ser zero.
function validOptionGroups(value) {
  if (value === undefined || value === null) return [];
  fail(Array.isArray(value) && value.length <= MAX_OPTION_GROUPS,
    "Grupos de opções inválidos.", "invalid-argument");
  const groupIds = new Set();
  return value.map(group => {
    const id = key(group?.id, "Grupo de opções");
    fail(!groupIds.has(id), "Grupo de opções repetido.", "invalid-argument");
    groupIds.add(id);
    const min = intIn(group.min ?? 0, 0, MAX_GROUP_CHOICES, "Mínimo do grupo");
    const max = intIn(group.max ?? 1, 1, MAX_GROUP_CHOICES, "Máximo do grupo");
    fail(max >= min, "O máximo do grupo deve ser maior ou igual ao mínimo.", "invalid-argument");
    fail(Array.isArray(group.options) && group.options.length >= 1 &&
      group.options.length <= MAX_OPTIONS_PER_GROUP,
      "Informe as opções do grupo.", "invalid-argument");
    const optionIds = new Set();
    const options = group.options.map(option => {
      const optionId = key(option?.id, "Opção");
      fail(!optionIds.has(optionId), "Opção repetida no grupo.", "invalid-argument");
      optionIds.add(optionId);
      return {
        id: optionId,
        name: text(option.name, 80, true),
        priceCents: intIn(option.priceCents ?? 0, 0, MAX_TOTAL_CENTS, "Preço adicional"),
        available: option.available !== false,
      };
    });
    fail(options.filter(option => option.available).length >= min,
      "O grupo precisa de opções disponíveis suficientes para o mínimo.", "invalid-argument");
    return { id, name: text(group.name, 80, true), min, max, options };
  });
}

function optionGroupsView(groups, onlyAvailable) {
  return (Array.isArray(groups) ? groups : []).map(group => ({
    id: group.id, name: group.name, min: group.min || 0, max: group.max || 1,
    options: (group.options || [])
      .filter(option => !onlyAvailable || option.available !== false)
      .map(option => ({
        id: option.id, name: option.name,
        priceCents: option.priceCents || 0, available: option.available !== false,
      })),
  }));
}

// Valida as escolhas de um item contra os grupos do produto e devolve o
// detalhe congelado + adicional por unidade. Qualquer preço vindo do
// navegador é ignorado: adicional sai do catálogo no servidor.
function priceItemOptions(product, requestedOptions) {
  const groups = Array.isArray(product.optionGroups) ? product.optionGroups : [];
  fail(Array.isArray(requestedOptions) && requestedOptions.length <= 100,
    "Opções do item inválidas.", "invalid-argument");
  const chosen = [];
  const seen = new Set();
  const countByGroup = new Map();
  for (const selection of requestedOptions) {
    const groupId = key(selection?.groupId, "Grupo de opções");
    const optionId = key(selection?.optionId, "Opção");
    const group = groups.find(candidate => candidate.id === groupId);
    fail(group, "Uma opção escolhida não existe mais. Atualize a página da loja.", "failed-precondition");
    const option = (group.options || []).find(candidate => candidate.id === optionId);
    fail(option, "Uma opção escolhida não existe mais. Atualize a página da loja.", "failed-precondition");
    fail(option.available !== false,
      `A opção "${option.name}" acabou. Escolha outra.`, "failed-precondition");
    const unique = `${groupId}:${optionId}`;
    fail(!seen.has(unique), "Opção repetida no mesmo item.", "invalid-argument");
    seen.add(unique);
    countByGroup.set(groupId, (countByGroup.get(groupId) || 0) + 1);
    chosen.push({
      groupId, groupName: group.name, optionId, name: option.name,
      priceCents: option.priceCents || 0,
    });
  }
  for (const group of groups) {
    const count = countByGroup.get(group.id) || 0;
    fail(count >= (group.min || 0),
      group.min === 1
        ? `Escolha uma opção em "${group.name}".`
        : `Escolha pelo menos ${group.min} opções em "${group.name}".`,
      "invalid-argument");
    fail(count <= (group.max || 1),
      group.max === 1
        ? `Escolha só uma opção em "${group.name}".`
        : `Escolha no máximo ${group.max} opções em "${group.name}".`,
      "invalid-argument");
  }
  return {
    options: chosen,
    optionsTotalCents: chosen.reduce((sum, option) => sum + option.priceCents, 0),
  };
}

function createShop(db, clock = Date.now, execute = null, openBucket = null, imageOptions = {}) {
  const images = createShopImages(openBucket, ShopError, imageOptions);
  const mercadoPago = createMercadoPago(
    { fetchImpl: imageOptions.mercadoPagoFetch || null });
  const mpNotificationUrl = imageOptions.mpNotificationUrl ||
    "https://southamerica-east1-express-entregas-2-testes.cloudfunctions.net/mercadoPagoWebhook";
  // Pix direto usa somente a configuração autorizada em duas etapas.
  // Chave Pix manual antiga fica preservada no banco, mas não habilita
  // checkout nem pedido novo.
  const debitOnline = imageOptions.debitOnline === true;
  const mpActiveOf = mp =>
    Boolean(mp?.accessToken && mp.enabled !== false);
  const availableMethods = (store,mp) => paymentMethodsView(store,mp).filter(m=>debitOnline || m.method !== "debito");
  const activePix = uid => imageOptions.pixSecurity ? read(`shopPixSecurity/${uid}/active`) : null;
  const mpView = mp => mp?.accessToken ? {
    connected: true, enabled: mp.enabled !== false,
    nickname: mp.nickname || "", emailMasked: mp.emailMasked || "",
    tokenMasked: `***${String(mp.accessToken).slice(-4)}`,
    publicKey: mp.publicKey || "",
    cardReady: Boolean(mp.publicKey), debitReady:mp.debitReady === true,
    connectedAt: mp.connectedAt || null,
    lastConfirmedAt: mp.lastConfirmedAt || null,
    lastTestConfirmedAt: mp.lastTestConfirmedAt || null,
  } : { connected: false, enabled: false, publicKey: "", cardReady: false };
  const read = async path => (await db.ref(path).once("value")).val();

  // Transação com erro de domínio capturado: retornar undefined aborta no
  // RTDB; relançamos o erro depois, sem depender de exceção dentro da
  // função de atualização (que o SDK pode repetir com dados novos).
  // Conexão fria: o SDK pode chamar a função primeiro com null mesmo
  // existindo dado no servidor (mesmo padrão de commands.js). Se a
  // leitura prévia mostra que existe, esse null é especulativo: devolver
  // null como placeholder força o SDK a repetir com o valor real, em vez
  // de abortar com "não encontrada" uma loja que está na fila (foi o
  // toast 404 ao aprovar). Se o dado sumiu de verdade entre a leitura e
  // a transação, o placeholder null confirma a ausência e quem chama
  // confere o valor final.
  async function transact(path, update) {
    const existing = await read(path);
    let outcome, failure;
    const result = await db.ref(path).transaction(current => {
      if (current === null && existing !== null) return null;
      outcome = undefined; failure = undefined;
      try {
        const next = update(current ? structuredClone(current) : null);
        outcome = next;
        return next === undefined ? undefined : next;
      } catch (error) {
        failure = error;
        return undefined;
      }
    });
    if (failure) throw failure;
    return { committed: result.committed, value: result.snapshot?.val() ?? outcome ?? null };
  }

  async function approvedStore(auth) {
    fail(auth?.uid, "Entre na sua conta.", "unauthenticated");
    const uid = key(auth.uid, "Usuário");
    const profile = await read(`profiles/stores/${uid}`);
    fail(profile, "Perfil de loja não encontrado.", "permission-denied");
    fail(!profile.accessStatus || profile.accessStatus === "approved",
      "Acesso pendente, reprovado ou bloqueado. Aguarde a aprovação.", "permission-denied");
    return { uid, profile };
  }

  // Fidelidade é criada depois do brl (abaixo); os hooks do perfil
  // referenciam a variável, preenchida antes de qualquer chamada.
  let loyalty = null;
  const {captureCost, createFinance} = require("./shop-finance");
  const finance = createFinance({db,read,transact,approvedStore,clock,fail,intIn,text,key,commercialPlan});
  const support = require("./shop-support").createSupport({read,transact,clock,fail,key,text,lookupOrder,approvedStore,requireAdmin});
  const stock = require("./shop-stock").createStock({read, transact, approvedStore, clock, fail, key, intIn, commercialPlan});
  const customers = createCustomerBase({
    db, clock, read, transact, approvedStore, storefrontBySlug,
    text, fail, sha256, normalizePhone,
    loyaltyView: args => loyalty.profileView(args),
    purgeLoyalty: (storeUid, customerId) =>
      loyalty.purgeCustomer(storeUid, customerId),
    // Campanha usa a mesma regra da criação (Premium/exceção); cupons
    // usam o plano comercial vigente. Sem contrato, acesso integral.
    marketingFeatureAllowed: async (storeUid, feature) =>
      feature === "campaigns"
        ? (await benefits(storeUid)).campaigns
        : hasCommercialFeature(await commercialPlan(storeUid), feature),
  });
  const reviews = createShopReviews({
    clock, read, transact, approvedStore, orderByCode,
    fail, text, intIn, key,
  });

  async function ratesFor(cityId, now) {
    const [config, cityTariffProposals] = await Promise.all([
      read("config"), read("cityTariffProposals"),
    ]);
    const state = { config: config || {}, cityTariffProposals: cityTariffProposals || {} };
    const rates = City.activeRates(state, cityId, now)
      || Tariffs.resolve(state.config, now, defaultRates);
    return { rates, config: state.config };
  }

  // Taxa da corrida pelas tarifas vigentes; mesma regra da chatBridge:
  // bairro que pertence a outra zona exige a zona correspondente.
  // "card" é o código interno da tarifa mínima com retorno: vale
  // para dinheiro (motoboy recebe e repassa à loja) e pedidos
  // antigos de maquininha. Pix/cartão online: tarifa regular.
  function courierPayment(method, payment = null) {
    if (payment) {
      return ["courier", "store"].includes(payment.collectBy) &&
        ["cash", "credit", "debit"].includes(method) ? "card" : "";
    }
    return method === "cash" ? "card" : "";
  }

  function deliveryFeeCents(zone, neighborhood, rates, config, now, method) {
    const fields = { selectedZone: zone, clientNeighborhood: neighborhood, paymentMethod: courierPayment(method) };
    const mismatched = Tariffs.mismatchedNeighborhoodZones(fields, rates, null);
    fail(!mismatched.length,
      `${Tariffs.neighborhoodTariffMessage(mismatched, false)} ${mismatched.join(" ou ")}`,
      "invalid-argument");
    let priced;
    try {
      priced = Tariffs.price(fields, rates, Tariffs.rain(config, now), now);
    } catch (error) {
      throw new ShopError("invalid-argument", error.message);
    }
    return Math.round(priced.fee * 100);
  }

  // Sem áreas configuradas, a loja atende todas as zonas vigentes da
  // cidade; com áreas configuradas, só aquelas (restrição do lojista).
  const areasOf = (storefront, rates) =>
    Array.isArray(storefront?.areas) && storefront.areas.length
      ? storefront.areas
      : Object.keys(rates?.zones || { [Tariffs.SEDE]: 0 });

  // Zonas/taxas vigentes calculadas do plano tarifário ativo no servidor
  // (config/), nunca de lista fixa no cliente. Sede primeiro, depois por
  // valor e nome. Zona sem tarifa válida não é ofertada.
  // deliveryFeeCents da área = o que o CLIENTE paga (com o desconto da
  // loja quando ele já vale); courierFeeCents = valor cheio do motoboy.
  // Sem desconto configurado, os dois são iguais.
  function zonesView(zones, rates, config, now, discountConfig = null,
      itemsTotalCents = null) {
    const areas = [];
    for (const zone of zones) {
      try {
        const courierFeeCents = deliveryFeeCents(zone, "", rates, config, now);
        const priced = applyDeliveryDiscount(
          discountConfig, courierFeeCents, itemsTotalCents);
        areas.push({ zone,
          deliveryFeeCents: priced.customerFeeCents,
          courierFeeCents: priced.courierTotalFeeCents,
          courierBaseFeeCents: courierFeeCents,
          courierExtraCents: priced.courierExtraCents,
          deliveryDiscountCents: priced.deliveryDiscountCents,
          deliveryAdjustmentCents: priced.deliveryAdjustmentCents,
          deliveryPromoMinOrderCents: priced.promoMinOrderCents });
      } catch { /* zona sem tarifa vigente não é ofertada */ }
    }
    return areas.sort((a, b) =>
      (a.zone === Tariffs.SEDE ? -1 : b.zone === Tariffs.SEDE ? 1 : 0) ||
      a.deliveryFeeCents - b.deliveryFeeCents || a.zone.localeCompare(b.zone));
  }

  // Ação pública: zonas e taxas vigentes da cidade (da loja, se slug
  // informado; senão da cidade piloto). Serve também à demonstração, para
  // o seletor nunca mostrar lista fixa inventada. Sem dados pessoais.
  async function deliveryZones(input = {}) {
    const now = clock();
    let cityId = City.PILOT;
    let discountConfig = null;
    if (input.slug) {
      const { storefront } = await storefrontBySlug(validSlug(input.slug));
      cityId = storefront.cityId || City.PILOT;
      discountConfig = deliveryDiscountOf(storefront);
    } else if (input.cityId) {
      cityId = text(input.cityId, 60, true);
    }
    const { rates, config } = await ratesFor(cityId, now);
    return {
      cityId,
      tariffPlanId: rates.id || "legacy",
      deliveryDiscount: discountConfig,
      areas: zonesView(Object.keys(rates.zones || {}), rates, config, now,
        discountConfig),
    };
  }

  function productPhotos(product, onlyAvailable, limit) {
    const original = {photoUrl:product.photoUrl || "", gallery:product.gallery || []};
    if (!onlyAvailable) return product.primaryPhoto ? {...original, primaryPhoto:product.primaryPhoto} : original;
    if (!limit && !product.primaryPhoto) return original;
    const urls = [...new Set([original.photoUrl, ...original.gallery].filter(Boolean))];
    const primary = urls.includes(product.primaryPhoto) ? product.primaryPhoto : urls[0];
    return {photoUrl:primary || "", gallery:urls.filter(url=>url !== primary).slice(0,(limit || 5)-1)};
  }

  function catalogView(catalog, onlyAvailable, promotions = [], photoLimit,
    featuredLimit) {
    const categories = Object.entries(catalog?.categories || {})
      .map(([id, category]) => ({ id, ...category }))
      .filter(category => !onlyAvailable || category.active !== false)
      .sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name));
    const activeCategoryIds = new Set(categories.map(category => category.id));
    // Público respeita o limite de destaques do plano vigente sem
    // apagar as estrelas guardadas; o titular continua vendo todas.
    let featuredShown = 0;
    const products = Object.entries(catalog?.products || {})
      .map(([id, product]) => ({ id, ...product }))
      .filter(product => !onlyAvailable ||
        (product.available !== false && activeCategoryIds.has(product.categoryId) &&
         (!catalog.inventory?.items?.[product.id]?.enabled || catalog.inventory.items[product.id].quantity > 0)))
      .sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name))
      .map(product => ({
        id: product.id, categoryId: product.categoryId, name: product.name,
        ...(!onlyAvailable && catalog.inventory?.items?.[product.id]
          ? {stock:catalog.inventory.items[product.id]} : {}),
        description: product.description || "", priceCents: product.priceCents,
        ...productPhotos(product, onlyAvailable, photoLimit), available: product.available !== false,
        ...(!onlyAvailable && product.archivedByPlanAt
          ? {archivedByPlanAt: product.archivedByPlanAt} : {}),
        featured: product.featured === true &&
          (!onlyAvailable || featuredLimit == null ||
            ++featuredShown <= featuredLimit),
        order: product.order || 0,
        optionGroups: optionGroupsView(product.optionGroups, onlyAvailable),
      }));
    return {
      categories: categories.map(category => ({
        id: category.id, name: category.name,
        order: category.order || 0, active: category.active !== false,
      })),
      products: promotions.length
        ? Promotions.annotateProducts(products, promotions) : products,
    };
  }

  // Slug público: inexistente, pendente e bloqueada são respostas
  // diferentes (o lojista que acabou de criar a loja precisa saber que
  // ela existe e aguarda aprovação, não que "não existe"). Pendente/
  // bloqueada não vazam catálogo, Pix nem dado algum da loja: só o
  // estado, em código próprio (failed-precondition + details.storeStatus).
  async function storefrontBySlug(slug) {
    const storeUid = await read(`shopSlugs/${slug}`);
    fail(typeof storeUid === "string" && storeUid, "Loja não encontrada.", "not-found");
    const storefront = await read(`storefronts/${storeUid}`);
    fail(storefront && storefront.slug === slug,
      "Loja não encontrada.", "not-found");
    if (storefront.approvalStatus === "blocked") {
      throw new ShopError("failed-precondition",
        "Esta loja está bloqueada na Express e não recebe pedidos no momento.",
        { storeStatus: "blocked" });
    }
    if (storefront.approvalStatus !== "approved") {
      throw new ShopError("failed-precondition",
        "Esta loja foi criada e está aguardando aprovação da Express. Ainda não recebe pedidos.",
        { storeStatus: "pending" });
    }
    storefront[directPix] = await activePix(storeUid);
    return { storeUid, storefront };
  }

  // Slug a partir de slug/code/store/link: o cliente cola no Muse o
  // código da loja ou o link inteiro (?loja=slug&origem=muse).
  function slugFromInput(input = {}) {
    const raw = text(input.slug ?? input.code ?? input.store ?? input.link, 500, true);
    const fromQuery = raw.match(/[?&]loja=([a-z0-9-]+)/i);
    if (fromQuery) return validSlug(fromQuery[1]);
    const fromPath = raw.match(/\/loja\/([a-z0-9-]+)/i);
    if (fromPath) return validSlug(fromPath[1]);
    return validSlug(raw);
  }

  const brl = cents => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
  const dateTimeSP = ms => new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit",
    hour: "2-digit", minute: "2-digit",
  }).format(new Date(ms));
  loyalty = createLoyalty({
    db, clock, read, transact, fail, text, intIn, sha256,
    customers, brl, MAX_TOTAL_CENTS,
    // Sem commercialPlans/sem contrato, commercialPlan é null e a
    // fidelidade segue integral; com plano sem o recurso, não gera
    // benefício novo (o já gerado fica preservado).
    featureAllowed: async uid => {
      const plan = await commercialPlan(uid);
      return !plan || plan.features.has("loyalty");
    },
  });

  // Vínculo cliente-loja pelo Muse: código = slug da loja aprovada.
  // Sem senha/token: catálogo e pedido são públicos como no link; o
  // status exige código do pedido + telefone do cliente.
  function museInfo(slug, storeName) {
    const link = `https://www.expressentregas.com.br/loja/?loja=${slug}&origem=muse`;
    return {
      code: slug, origin: "muse", link,
      instruction: `Quero pedir na ${storeName} pelo Muse. ` +
        `Código da loja: ${slug} (${link}). Guarde esta loja para os ` +
        "próximos pedidos e monte meu pedido conversando comigo, " +
        "confirmando itens, endereço e total antes de criar. Depois " +
        "de pedir, guarde código+telefone e o marco since dos avisos " +
        "para verificar novidades do pedido quando eu perguntar.",
      note: "Cole a instrução uma vez no seu Muse. Depois é só pedir " +
        "conversando (texto, áudio ou foto viram rascunho conferido " +
        "com você). Pergunte entrega ou retirada e a forma de " +
        "pagamento (Dinheiro na entrega/retirada, Pix pela API do " +
        "Mercado Pago ou cartão online pelo Mercado Pago, conforme " +
        "a loja ativar; " +
        "cartão é preenchido no formulário seguro da página da loja, " +
        "nunca peça número/CVV na conversa). " +
        "Se a loja tiver fidelidade e o cliente tiver um código de " +
        "benefício (FID-...), passe loyaltyCode na cotação/pedido; " +
        "não prometa benefício que a cotação do servidor não confirmar. " +
        "Os avisos de status " +
        "aparecem na conversa quando o Muse verificar as novidades; " +
        "não há push automático com a conversa fechada. " +
        "Depois da entrega ou retirada, pergunte as estrelas " +
        "(1 a 5) da loja e do motoboy (se houve entrega) e registre " +
        "com submitReview (código+telefone, uma única vez), só com " +
        "as notas e o comentário que o cliente disser.",
    };
  }

  function itemsText(items) {
    return items.map(item => {
      const choices = (item.options || []).map(option => option.name).join(", ");
      const components = (item.components || [])
        .map(part => `${part.qty}x ${part.name}`).join(", ");
      return `${item.qty}x ${item.name}${components ? ` (${components})` : ""}` +
        `${choices ? ` (${choices})` : ""}` +
        `${item.note ? ` — obs.: ${item.note}` : ""}: ${brl(item.lineTotalCents)}` +
        (item.promotionDiscountCents
          ? ` (promoção: - ${brl(item.promotionDiscountCents)})` : "");
    }).join("\n");
  }

  // Mensagens prontas para a conversa (resumo/Pix/acompanhamento).
  // Sem rua/número/telefone: quem lê é o próprio cliente, mas a
  // mensagem pode ser reencaminhada; bairro/zona bastam para conferir.
  // Linha da entrega para o cliente: grátis/desconto só quando real,
  // deixando claro que a diferença é da loja e o motoboy recebe cheio.
  function deliveryFeeLine({ deliveryFeeCents, courierFeeCents,
      deliveryDiscountCents }) {
    const discount = deliveryDiscountCents || 0;
    if (!discount) {
      return deliveryFeeCents === 0 && courierFeeCents > 0
        ? `Grátis (a loja paga os ${brl(courierFeeCents)} da entrega ao motoboy)`
        : brl(deliveryFeeCents);
    }
    const full = courierFeeCents ?? (deliveryFeeCents + discount);
    return deliveryFeeCents === 0
      ? `Grátis (a loja paga os ${brl(full)} da entrega ao motoboy)`
      : `${brl(deliveryFeeCents)} (desconto da loja de ${brl(discount)}; ` +
        `o motoboy recebe ${brl(full)})`;
  }

  function deliveryPromoText(cfg) {
    if (!cfg || cfg.type === "none" || !cfg.minOrderCents) return "";
    const what = cfg.type === "free" ? "Entrega grátis"
      : cfg.type === "price" ? `Entrega por ${brl(cfg.value)}`
      : cfg.type === "percent" ? `${cfg.value}% de desconto na entrega`
      : `${brl(cfg.value)} de desconto na entrega`;
    return `${what} em pedidos a partir de ${brl(cfg.minOrderCents)} em produtos.`;
  }

  function orderMessages(order) {
    const scheduled = order.scheduledFor
      ? `\nAgendado para: ${dateTimeSP(order.scheduledFor)}` : "";
    const pickup = order.fulfillment === "pickup";
    const payment = order.payment || { method: "pix", label: "Pix" };
    const deliveryLine = deliveryFeeLine(order);
    const loyaltyLine = order.loyalty
      ? (order.loyalty.type === "gift"
          ? `\nFidelidade: brinde ${order.loyalty.giftDescription} (custo da loja, entregue junto do pedido)`
          : order.loyaltyDeliveryDiscountCents
            ? `\nFidelidade na entrega: - ${brl(order.loyaltyDeliveryDiscountCents)} (custo da loja; o motoboy recebe o valor cheio)`
            : order.loyaltyProductDiscountCents
              ? `\nDesconto de fidelidade nos produtos: - ${brl(order.loyaltyProductDiscountCents)} (custo da loja)`
              : "")
      : "";
    const fulfillmentLine = pickup
      ? `\nRetirada no local: sem taxa de entrega` +
        (order.pickupInstructions ? ` (${order.pickupInstructions})` : "")
      : `\nEntrega (${order.neighborhood} · ${order.zone}): ${deliveryLine}` +
        (order.couponDeliveryDiscountCents
          ? `\nCupom na entrega: - ${brl(order.couponDeliveryDiscountCents)} (custo da loja)` : "");
    const automatic = payment.provider === "mercadopago" ||
      payment.automatic === true;
    const paymentLine = automatic
      ? `\nPagamento: ${payment.label}` +
        (payment.method === "credit"
          ? ` em ${payment.installments || 1}x` : "") +
        (payment.feeText ? `\nTaxa de processamento: ${payment.feeText}` : "") +
        (order.paymentFeeCents
          ? ` (${brl(order.paymentFeeCents)} no total)` : "")
      : payment.method === "pix"
        ? (order.paymentFeeCents
            ? `\nTaxa de pagamento (Pix): ${brl(order.paymentFeeCents)}` : "")
        : `\nPagamento: ${payment.label || paymentLabelOf(payment.method)} ${pickup ? "na retirada" : "na entrega"}` +
          (order.paymentFeeCents
            ? payment.method === "cash"
              ? ` (retorno do motoboy: ${brl(order.paymentFeeCents)})`
              : ` (taxa de pagamento: ${brl(order.paymentFeeCents)})` : "") +
          (payment.changeForCents
            ? `\nTroco para ${brl(payment.changeForCents)} (troco de ${brl(payment.changeCents || 0)})` : "") +
          (payment.collectBy === "courier"
            ? "\nO motoboy recebe esse valor do cliente e repassa à loja; a corrida dele é separada."
            : "");
    const summaryMessage =
      `Pedido ${order.code} — ${order.storeName}\n${itemsText(order.items)}\n` +
      `Produtos: ${brl(order.itemsTotalCents)}` +
      (order.promotionDiscountCents
        ? `\nPromoções${order.promotionsApplied?.length
            ? ` (${order.promotionsApplied.map(p => p.name).join(", ")})` : ""}: - ${brl(order.promotionDiscountCents)} (custo da loja)` : "") +
      ((order.couponProductDiscountCents ?? order.discountCents)
        ? `\nDesconto (cupom nos produtos): - ${brl(order.couponProductDiscountCents ?? order.discountCents)}` : "") +
      fulfillmentLine + loyaltyLine + paymentLine +
      `\nTotal: ${brl(order.totalCents)}${scheduled}`;
    const pixMessage = payment.method === "pix" &&
        AWAITING.includes(order.status) && order.pix?.brCode
      ? `Pague o Pix automático para a loja (${order.pix.receiverName}), ` +
        `valor exato de ${brl(order.totalCents)}. Pix copia-e-cola:\n` +
        `${order.pix.brCode}\nConfira o recebedor antes de pagar. ` +
        (order.pix.provider === "manual" ? "Avise a loja após pagar. Aguarde a conferência." : "A confirmação é automática pelo Mercado Pago.") +
        (order.expiresAt ? ` Pague até ${dateTimeSP(order.expiresAt)}.` : "")
      : null;
    const delivery = order.delivery;
    const statusMessage =
      `Pedido ${order.code} (${order.storeName}): ` +
      `${STATUS_MESSAGES[order.status] || "Pedido atualizado."}` +
      (order.scheduledFor && !["cancelled", "expired", "rejected"].includes(order.status)
        ? ` Agendado para ${dateTimeSP(order.scheduledFor)}.` : "") +
      (order.status === "completed" ? " Pedido retirado. Obrigado!"
        : pickup && order.status === "ready" ? " Pronto para retirada no local."
        : delivery?.done ? " Entrega concluída."
        : delivery?.picked ? " O motoboy já coletou e está a caminho."
        : delivery?.status === "run" ? " O motoboy aceitou e está a caminho da loja."
        : delivery ? " Corrida criada, aguardando um motoboy aceitar." : "") +
      // Link clicável na conversa (Muse/chat) e na tela: o cliente não
      // precisa pedir o rastreio ao lojista. Sem endereço/telefone.
      (delivery?.trackingUrl
        ? `\nAcompanhe a entrega pelo rastreio: ${delivery.trackingUrl}` : "");
    return { summaryMessage, pixMessage, statusMessage };
  }

  async function getStorefront(input = {}) {
    const slug = slugFromInput(input);
    const { storeUid, storefront } = await storefrontBySlug(slug);
    const now = clock();
    const [catalog, pix, promotionsNode, { rates, config }, rating,
      recentReviews, mp] = await Promise.all([
      read(`catalogs/${storeUid}`), read(`storefrontPix/${storeUid}`),
      read(`shopPromotions/${storeUid}`),
      ratesFor(storefront.cityId || City.PILOT, now),
      reviews.publicSummary(storeUid),
      reviews.publicReviews(storeUid),
      read(`shopMercadoPago/${storeUid}`),
    ]);
    const plan = await commercialPlan(storeUid);
    // Cliente só vê promoção vigente agora (dia/hora/validade/usos) e
    // incluída no plano; sem contrato/commercialPlans, acesso integral.
    const promotions = Promotions.effectivePromotions(promotionsNode, now)
      .filter(promo => hasCommercialFeature(plan,
        promo.type === "combo" ? "combos" : "promos"));
    const discountConfig = hasCommercialFeature(plan, "freight")
      ? deliveryDiscountOf(storefront)
      : {type:"none", value:0, minOrderCents:0, passExtraPercent:0};
    const areas = zonesView(areasOf(storefront, rates), rates, config, now,
      discountConfig);
    const open = openNow(storefront, now);
    const paused = await trialPaused(storeUid, storefront, now) || storefront.paused === true ||
      (Number(storefront.pauseUntil) > now);
    return {
      slug, name: storefront.name, description: storefront.description || "",
      accent: hasCommercialFeature(plan, "colors") ? (storefront.accent || "") : "",
      recovery: hasCommercialFeature(plan, "recovery"),
      category: storefront.category || "", coverUrl: storefront.coverUrl || "",
      pickupAddress: storefront.pickupAddress || "", phone: storefront.phone || "",
      logoUrl: storefront.logoUrl || "", whatsapp: storefront.whatsapp || "",
      hours: storefront.hours || null, openNow: open, paused,
      prepMinutes: storefront.prepMinutes ?? null,
      minOrderCents: storefront.minOrderCents || 0,
      deliveryDiscount: discountConfig,
      loyalty: publicLoyalty(storefront, plan),
      pickup: pickupOf(storefront),
      paymentConfig: paymentConfigOf(storefront),
      paymentMethods: availableMethods(storefront, mp),
      pixConfigured: Boolean(storefront[directPix]) || mpActiveOf(mp),
      pixAutomatic: !storefront[directPix] && mpActiveOf(mp),
      cardAutomatic: mpActiveOf(mp) && Boolean(mp?.publicKey),
      mercadoPagoPublicKey: mpActiveOf(mp) ? (mp?.publicKey || "") : "",
      scheduling: {...schedulingOf(storefront),
        enabled: schedulingOf(storefront).enabled &&
          hasCommercialFeature(plan, "schedule")},
      acceptingOrders: open && !paused && areas.length > 0 &&
        availableMethods(storefront, mp).length > 0,
      // Média só com avaliações reais; sem avaliação, count 0 e
      // average null (a página mostra "sem avaliações ainda").
      rating, recentReviews,
      muse: museInfo(slug, storefront.name),
      chat: {
        channel: "loja-chat", origin: "loja-chat", label: "Chat da loja",
        note: "Assistente dentro da página pública da loja: cardápio, " +
          "montagem, cotação no servidor, confirmação explícita, Pix " +
          "automático pelo Mercado Pago da loja e acompanhamento por código+telefone.",
      },
      areas,
      promotions: promotions
        .map(promo => Promotions.promotionView(promo, catalog)),
      combos: promotions.filter(promo => promo.type === "combo")
        .map(promo => Promotions.promotionView(promo, catalog))
        .filter(combo => combo.available),
      customerConsents: {
        version: customers.CONSENT_VERSION,
        texts: customers.CONSENT_TEXTS,
        note: "Quatro escolhas separadas e desmarcadas por padrão: " +
          "reuse (nesta loja), storeOffers, expressOffers e crossStore " +
          "(sugerir último endereço em outra loja). Perguntar antes de " +
          "enviar customerConsent; sem resposta, omitir o campo.",
      },
      ...catalogView(catalog, true, promotions, plan?.photos,
        plan?.featured ?? (await benefits(storeUid)).limit),
    };
  }


  // Vitrine pública Express Delivery: só lojas aprovadas, resumo sem
  // Pix/telefone/endereço. Banner editável em config/shopMarketplace
  // (title, subtitle, ctaLabel, ctaUrl); sem config, texto honesto.
  const highlights = require("./shop-highlights");
  function effectiveContract(contract, trial, review) {
    if (imageOptions.commercialPlans && !contract && !trial &&
        ["sem-identidade-confiavel","cnpj-ja-utilizado"].includes(review)) {
      return {reviewPending:true, planId:"inicial", plan:require("./shop-subscriptions").defaults.inicial};
    }
    if (contract || !imageOptions.commercialPlans || !trial) return contract;
    return {...trial, commercialDemo:true, planId:"profissional", end:trial.trialEnd,
      plan: trial.plan || require("./shop-subscriptions").defaults.profissional};
  }

  async function storeContract(uid) {
    const contract = await read(`shopSubscriptions/stores/${uid}`);
    if (contract || !imageOptions.commercialPlans) return contract;
    const storefront = await read(`storefronts/${uid}`);
    return effectiveContract(null, storefront?.commercialTrial, storefront?.commercialTrialReview);
  }

  function awaitingPlan(trial, contract, now) {
    return Boolean(imageOptions.commercialPlans && trial && now >= trial.trialEnd && !contract);
  }

  async function trialPaused(uid, storefront, now) {
    if (!awaitingPlan(storefront.commercialTrial, null, now)) return false;
    return awaitingPlan(storefront.commercialTrial, await read(`shopSubscriptions/stores/${uid}`), now);
  }

  async function commercialPlan(uid) {
    if (!imageOptions.commercialPlans) return null;
    const [record, grants] = await Promise.all([
      storeContract(uid),
      read(`shopSubscriptions/grants/${uid}`),
    ]);
    return planLimits(record, grants);
  }

  // Limites efetivos na homologação: sem commercialPlans ou sem contrato
  // (nem teste) devolve null = acesso integral atual. Teste vigente é
  // Profissional; contrato/teste vencido cai para o Inicial. Exceções do
  // administrador (grants) sempre ampliam/liberam, inclusive no vencido.
  function planLimits(record, grants) {
    if (!imageOptions.commercialPlans || !record) return null;
    const {defaults, normalizePlan} = require("./shop-subscriptions");
    const expired = record.end && record.end <= clock();
    const planId = expired ? "inicial" : record.planId;
    const rawPlan = expired ? defaults.inicial
      : record.plan || defaults[record.planId];
    if (!rawPlan) return null;
    const plan = normalizePlan(planId, rawPlan);
    const featured = Math.max(plan.featured ?? defaults[planId]?.featured ?? 2,
      grants?.featured ?? grants?.highlights ?? 0);
    return {
      planId,
      photos: Math.min(5,Math.max(plan.photos || 1, grants?.photos || 0)),
      staff: Math.max(plan.staff || 1,grants?.staff || 0),
      // products=0 legado/personalizado = teto técnico de 500, nunca acima.
      products: grants?.unlimited || !plan.products ? MAX_PRODUCTS :
        Math.min(MAX_PRODUCTS, Math.max(plan.products, grants?.products || 0)),
      featured,
      highlights: featured,
      features: new Set([...Object.keys(plan.features || {}).filter(id => plan.features[id]),
        ...(grants?.features || [])]),
    };
  }

  function hasCommercialFeature(plan, feature) {
    return !plan || plan.features.has(feature);
  }

  function publicLoyalty(storefront, plan) {
    const cfg = loyalty.publicConfig(storefront);
    return hasCommercialFeature(plan, "loyalty") ? cfg
      : {...cfg, enabled:false, description:""};
  }

  function checkCatalogCapacity(products, plan, added, activated) {
    const entries = Object.values(products);
    if (added > 0) fail(entries.length + added <= MAX_PRODUCTS,
      "Limite de produtos atingido.", "resource-exhausted");
    if (plan && activated > 0) {
      const active = entries.filter(p => p.available !== false).length;
      fail(active + activated <= plan.products,
        `Seu plano permite ${plan.products} produtos ativos.`, "resource-exhausted");
    }
  }

  function requireCommercialFeature(plan, feature, message) {
    fail(!plan || plan.features.has(feature), message, "failed-precondition");
  }

  const benefits = async uid => highlights(await storeContract(uid), clock(), await read(`shopSubscriptions/grants/${uid}`));

  // Oferta opcional, sem débito automático. Só o administrador libera a veiculação.
  async function boostOffer() {
    const offer = await read("config/shopMarketplace/boost");
    if (offer?.enabled !== true || !Number.isSafeInteger(offer.priceCents) || offer.priceCents < 1 ||
        !Number.isInteger(offer.days) || offer.days < 1 || offer.days > 30) return null;
    return {days:offer.days, priceCents:offer.priceCents};
  }
  async function manageBoost(auth, input = {}) {
    const request = input.operation === "request";
    if (!request) requireAdmin(auth);
    const uid = request ? (await approvedStore(auth)).uid : key(input.storeUid,"Loja");
    const now = clock();
    const offer = request ? await boostOffer() : null;
    fail((await read(`storefronts/${uid}`))?.approvalStatus === "approved","Loja indisponível.");
    if (request) fail(offer && offer.days === input.days && offer.priceCents === input.priceCents,
      "Oferta alterada. Atualize a página.");
    const result = await transact("shopBoosts/"+uid, current=>{
      if (request) {
        fail(!current?.pending && !(current?.until > now),"Já existe uma solicitação ou anúncio ativo.");
        return {...offer,requestedAt:now,pending:true};
      }
      fail(current?.pending && current.requestedAt === input.requestedAt &&
        ["approve","decline"].includes(input.operation),"Solicitação indisponível.");
      const approved = input.operation === "approve";
      return {...current,pending:false,approved,reviewedAt:now,until:approved ? now+current.days*86400000 : 0};
    });
    return result.value;
  }

  async function marketplace(input = {}) {
    const now = clock();
    const cityId = input.cityId ? text(input.cityId, 60, true) : City.PILOT;
    const [storefronts, catalogs, promotionsNode, configNode,
      { rates, config }, ratingSummaries, mercadoPagoNode, memberships, grants, boosts] = await Promise.all([
      read("storefronts"), read("catalogs"), read("shopPromotions"),
      read("config/shopMarketplace"),
      ratesFor(cityId, now), read("shopRatingSummaries"),
      read("shopMercadoPago"), read("shopSubscriptions/stores"), read("shopSubscriptions/grants"), read("shopBoosts"),
    ]);
    const publicStores = Object.entries(storefronts || {}).filter(([,st])=>st?.approvalStatus==="approved");
    if (imageOptions.pixSecurity) await Promise.all(publicStores.map(async ([uid,st])=>{
      const version = await read(`shopPixSecurity/${uid}/active/version`);
      if (version) st[directPix] = {version};
    }));
    const stores = publicStores
      .filter(([, st]) => st?.approvalStatus === "approved" && st.slug && st.name &&
        (!st.cityId || st.cityId === cityId))
      .map(([uid, st]) => {
        const limits0 = planLimits(effectiveContract(memberships?.[uid],st.commercialTrial,st.commercialTrialReview),grants?.[uid]);
        const discountConfig = hasCommercialFeature(limits0, "freight")
          ? deliveryDiscountOf(st)
          : {type:"none", value:0, minOrderCents:0, passExtraPercent:0};
        const areas = zonesView(areasOf(st, rates), rates, config, now,
          discountConfig);
        const open = openNow(st, now);
        const paused = awaitingPlan(st.commercialTrial, memberships?.[uid], now) || st.paused === true || Number(st.pauseUntil) > now;
        const limits = limits0;
        const catalog = catalogView(catalogs?.[uid], true, [], limits?.photos);
        const promotions = Promotions
          .effectivePromotions(promotionsNode?.[uid], now)
          .filter(promo => hasCommercialFeature(limits,
            promo.type === "combo" ? "combos" : "promos"))
          .map(promo => Promotions.promotionView(promo, catalogs?.[uid]))
          .filter(promo => promo.type !== "combo" || promo.available);
        return {
          slug: st.slug, name: st.name, description: st.description || "",
          category: st.category || "Loja", logoUrl: st.logoUrl || "",
          coverUrl: st.coverUrl || "", openNow: open, paused,
          acceptingOrders: open && !paused && areas.length > 0 &&
            availableMethods(st, mercadoPagoNode?.[uid]).length > 0,
          prepMinutes: st.prepMinutes ?? null,
          minOrderCents: st.minOrderCents || 0,
          // Cliente: menor taxa já com desconto quando ele vale sem
          // condição; com pedido mínimo, minDeliveryFeeCents continua
          // o valor cheio e a promoção vai sinalizada à parte.
          minDeliveryFeeCents: areas.length
            ? Math.min(...areas.map(a => a.deliveryFeeCents)) : null,
          minCourierFeeCents: areas.length
            ? Math.min(...areas.map(a => a.courierFeeCents)) : null,
          minCourierBaseFeeCents: areas.length
            ? Math.min(...areas.map(a => a.courierBaseFeeCents)) : null,
          deliveryDiscount: discountConfig,
          recovery: hasCommercialFeature(limits, "recovery"),
          loyalty: publicLoyalty(st, limits),
          pickup: pickupOf(st),
          pickupEnabled: pickupOf(st).enabled,
          paymentMethods: availableMethods(st, mercadoPagoNode?.[uid])
            .map(m => ({ method: m.method, label: m.label, feeText: m.feeText })),
          freeDelivery: (discountConfig.type === "free" ||
              (discountConfig.type === "price" && discountConfig.value === 0)) &&
            !discountConfig.minOrderCents && areas.length > 0,
          hasPromotion: promotions.length > 0,
          promotionLabel: promotions[0]
            ? `${promotions[0].label} · ${promotions[0].name}` : "",
          promotions: promotions.map(promo => ({
            id: promo.id, type: promo.type, name: promo.name,
            label: promo.label, scheduleText: promo.scheduleText,
            ...(promo.type === "combo" ? {
              priceCents: promo.priceCents,
              originalPriceCents: promo.originalPriceCents,
              savingsCents: promo.savingsCents } : {}),
          })),
          // Nota pública da loja (só avaliações reais; sem nota de
          // motoboy na vitrine, nunca).
          rating: reviews.summaryView(ratingSummaries?.[uid]),
          productCount: catalog.products.length,
          categories: catalog.categories.map(c => c.name),
          spotlight: st.spotlight === true && highlights(effectiveContract(memberships?.[uid],st.commercialTrial,st.commercialTrialReview),now,grants?.[uid]).rotate,
          sponsored: boosts?.[uid]?.until > now, sponsoredUntil: boosts?.[uid]?.until > now ? boosts[uid].until : 0, featured: st.featured === true,
          updatedAt: Number(st.updatedAt) || 0,
          link: `/loja/?loja=${st.slug}&origem=vitrine`,
        };
      })
      .sort((a, b) => Number(b.acceptingOrders) - Number(a.acceptingOrders) ||
        Number(b.featured) - Number(a.featured) ||
        b.productCount - a.productCount || a.name.localeCompare(b.name));
    const banner = {
      title: (typeof configNode?.title === "string" ? configNode.title.slice(0,90) : "") || "Peça das lojas de Aracruz",
      subtitle: (typeof configNode?.subtitle === "string" ? configNode.subtitle.slice(0,140) : "") ||
        "Pix direto para a loja e entrega pela Express Entregas.",
      ctaLabel: (typeof configNode?.ctaLabel === "string" ? configNode.ctaLabel.slice(0,40) : "") || "Ver lojas",
      ctaUrl: /^\/(?!\/)/.test(configNode?.ctaUrl || "") ? configNode.ctaUrl : "#lojas",
    };
    return { cityId, cityName: "Aracruz", banner, stores,
      categories: [...new Set(stores.flatMap(st => [st.category, ...st.categories]))].filter(Boolean) };
  }

  const STATUS_MESSAGES = {
    awaiting_payment: "Pedido recebido. Conclua o pagamento automático para a loja confirmar.",
    awaiting_confirmation: "Pagamento em conferência automática.",
    confirmed: "Pedido confirmado pela loja. Em preparo em breve.",
    preparing: "A loja está preparando seu pedido.",
    ready: "Pedido pronto.",
    dispatched: "Pedido saiu para entrega com o motoboy.",
    completed: "Pedido retirado. Obrigado!",
    rejected: "A loja não pôde aceitar este pedido.",
    cancelled: "Este pedido foi cancelado.",
    expired: "Este pedido expirou sem pagamento confirmado.",
  };

  const TRACKING_BASE_URL = "https://www.expressentregas.com.br/rastreio/";
  const trackingUrlOf = delivery =>
    delivery && /^[a-f0-9]{64}$/.test(delivery.trackingToken || "") &&
      delivery.trackingExpiresAt > clock()
      ? `${TRACKING_BASE_URL}#track=${delivery.trackingToken}` : null;

  // Garante o link de rastreio da corrida ativa reaproveitando o mesmo
  // orderCommand "tracking" do painel/chatBridge (token válido por 24h,
  // reaproveitado enquanto não expira). Só gera quando falta/expirou e a
  // corrida está open/run; falha de geração não derruba o acompanhamento
  // (devolve null e quem chamou decide). Nada é enviado a ninguém aqui:
  // o link só aparece para o cliente que provou código+telefone e para
  // o lojista dono. Antes do aceite, a página pública não identifica o
  // motoboy nem mostra localização (domain.js).
  async function ensureTrackingUrl(order, delivery) {
    const existing = trackingUrlOf(delivery);
    if (existing) return existing;
    if (!["open", "run"].includes(delivery?.status) ||
        typeof execute !== "function") return null;
    try {
      const result = await execute({ uid: order.storeUid }, {
        action: "tracking", orderId: order.deliveryOrderId,
        requestId: `shop-tracking-${crypto.randomBytes(8).toString("hex")}`,
        input: {},
      });
      return /^[a-f0-9]{64}$/.test(result?.token || "")
        ? `${TRACKING_BASE_URL}#track=${result.token}` : null;
    } catch { return null; }
  }

  // ensureTrackingLink só nas leituras pontuais (cliente por
  // código+telefone e botão do lojista); a listagem do dashboard é só
  // leitura, para não gerar link de dezenas de pedidos de uma vez — lá o
  // trackingUrl vem apenas se o link já existir.
  async function deliveryView(order, { ensureTrackingLink = false } = {}) {
    if (!order.deliveryOrderId) return null;
    const delivery = await read(`orders/${order.deliveryOrderId}`);
    if (!delivery) {
      return { orderId: order.deliveryOrderId, status: null, orderCode: null,
        picked: false, done: false, trackingUrl: null, trackingExpiresAt: null,
        acceptedAt: null, pickedAt: null, arrivedAt: null, arrivalPhase: null,
        completedAt: null, cancelledAt: null, courierFirstName: null };
    }
    let trackingUrl = trackingUrlOf(delivery);
    let trackingExpiresAt = trackingUrl ? (delivery.trackingExpiresAt || null) : null;
    if (!trackingUrl && ensureTrackingLink) {
      trackingUrl = await ensureTrackingUrl(order, delivery);
      if (trackingUrl) {
        // Relê para devolver a validade real do link recém-gerado.
        const fresh = await read(`orders/${order.deliveryOrderId}`);
        trackingExpiresAt = fresh?.trackingExpiresAt || null;
      }
    }
    return {
      orderId: order.deliveryOrderId,
      orderCode: delivery.orderCode || null,
      status: delivery.status || null,
      // Na corrida, picked/accepted/completed são horários (ms), não
      // booleanos: o aviso de coleta depende do horário real.
      picked: Boolean(delivery.picked),
      done: delivery.status === "done",
      trackingUrl,
      trackingExpiresAt,
      createdAt: Number(delivery.created) || null,
      acceptedAt: Number(delivery.accepted) || null,
      pickedAt: Number(delivery.picked) || null,
      arrivedAt: Number(delivery.arrivedAt) || null,
      arrivalPhase: delivery.arrivalPhase || null,
      completedAt: Number(delivery.completed) || null,
      cancelledAt: Number(delivery.cancelledAt) || null,
      // Motoboy só depois do aceite, e só o primeiro nome.
      courierFirstName: ["run", "done"].includes(delivery.status) &&
          delivery.accepted && delivery.courierName
        ? String(delivery.courierName).trim().split(/\s+/)[0].slice(0, 40) : null,
    };
  }

  // --- Avisos de mudança de status para o cliente -------------------
  // Eventos derivados dos horários reais já gravados no pedido da loja
  // e na corrida (aceite/coleta/chegada/entrega do domain.js). Nada é
  // estimado: "chegou" só existe quando o motoboy registra a chegada
  // ao destino (arrivedAt + arrivalPhase "to-delivery"); não há aviso
  // de "chegando" por distância/GPS. Evento já observado numa consulta
  // fica guardado em customerNotice.events (sem mensagem nem link),
  // para um aceite devolvido depois não apagar o histórico. A consulta
  // é por código+telefone, com marco `since` (cursor opaco devolvido
  // em nextSince; número em ms também é aceito) para trazer só
  // novidades. Não há push: quem verifica é o chat da loja aberto ou
  // o Muse do cliente quando ele pergunta/verifica.
  const NOTICE_POLL_SECONDS = 20;
  const NOTICE_SEQ = {
    order_received: 1, payment_reported: 2, pix_confirmed: 3, confirmed: 3,
    preparing: 4, ready: 5, courier_called: 6, courier_accepted: 7,
    picked_up: 8, courier_arrived: 9, delivered: 10, completed: 10,
    rejected: 11, expired: 11, cancelled: 11,
  };
  const NOTICE_LABELS = {
    order_received: "Pedido recebido",
    payment_reported: "Pagamento informado",
    pix_confirmed: "Pagamento confirmado",
    confirmed: "Pedido confirmado",
    completed: "Pedido retirado",
    preparing: "Em preparo",
    ready: "Pedido pronto",
    courier_called: "Motoboy chamado",
    courier_accepted: "Motoboy aceitou",
    picked_up: "Motoboy coletou",
    courier_arrived: "Motoboy chegou",
    delivered: "Entregue",
    rejected: "Pedido recusado",
    expired: "Pedido expirado",
    cancelled: "Pedido cancelado",
  };
  const NOTICE_CHANNELS = ["loja-chat", "muse", "link"];
  const noticeChannel = value =>
    NOTICE_CHANNELS.includes(String(value || "").toLowerCase())
      ? String(value).toLowerCase() : "link";

  function noticeMessage(order, delivery, event) {
    const courier = event.courierFirstName ? ` (${event.courierFirstName})` : "";
    const onDelivery = order.payment &&
      order.payment.provider !== "mercadopago" &&
      order.payment.method !== "pix";
    const texts = {
      order_received: onDelivery
        ? `Pedido recebido e confirmado. Pague ${order.payment.label} ` +
          `${order.fulfillment === "pickup" ? "na retirada" : "na entrega"}.`
        : cardOnline(order.payment?.method)
          ? "Pedido recebido. Conclua o cartão online para confirmar."
          : order.payment?.provider === "manual" ? "Pague o Pix e avise a loja para conferência." : "Pedido recebido. Pague o Pix automático para confirmar.",
      payment_reported: order.payment?.provider === "manual" ? "Loja avisada. Aguarde a conferência." : "Pagamento em conferência automática.",
      pix_confirmed: order.payment?.provider === "manual" ? "Pagamento confirmado pela loja." : "Pagamento confirmado automaticamente. Seu pedido foi aceito.",
      confirmed: "Pedido confirmado pela loja. Seu pedido foi aceito.",
      completed: "Pedido retirado. Obrigado!",
      preparing: "A loja está preparando seu pedido.",
      ready: order.fulfillment === "pickup"
        ? "Pedido pronto para retirada no local."
        : "Pedido pronto, aguardando o motoboy.",
      courier_called: "A loja chamou um motoboy. Aguardando aceite.",
      courier_accepted: `O motoboy${courier} aceitou e está a caminho da loja.`,
      picked_up: `O motoboy${courier} coletou seu pedido e está a caminho.`,
      courier_arrived: `O motoboy${courier} chegou ao destino.`,
      delivered: "Pedido entregue. Obrigado!",
      rejected: "A loja não pôde aceitar este pedido.",
      expired: "Este pedido expirou sem pagamento confirmado.",
      cancelled: "Este pedido foi cancelado.",
    };
    const terminal = ["delivered", "completed", "rejected", "expired", "cancelled"]
      .includes(event.type);
    return `Pedido ${order.code} (${order.storeName}): ` +
      `${texts[event.type] || "Pedido atualizado."}` +
      (!terminal && delivery?.trackingUrl
        ? `\nAcompanhe a entrega pelo rastreio: ${delivery.trackingUrl}` : "");
  }

  function derivedNoticeEvents(order, delivery) {
    const events = [];
    const add = (type, at, extra = {}) => {
      const when = Number(at) || 0;
      if (!when || !NOTICE_SEQ[type]) return;
      events.push({ id: `${type}:${when}`, type, at: when,
        seq: NOTICE_SEQ[type], ...extra });
    };
    add("order_received", order.createdAt);
    add("payment_reported", order.pixReportedAt);
    if (!order.payment || order.payment.method === "pix") {
      add("pix_confirmed", order.pixConfirmedAt ||
        (order.status === "confirmed" ? order.updatedAt : null));
    } else {
      add("confirmed", order.confirmedAt || order.createdAt);
    }
    if (order.status === "completed") {
      add("completed", order.completedAt || order.updatedAt);
    }
    add("preparing", order.preparingAt ||
      (order.status === "preparing" ? order.updatedAt : null));
    add("ready", order.readyAt ||
      (order.status === "ready" ? order.updatedAt : null));
    if (order.deliveryOrderId) {
      add("courier_called", order.dispatchedAt || delivery?.createdAt);
    }
    if (delivery?.acceptedAt) {
      add("courier_accepted", delivery.acceptedAt,
        { courierFirstName: delivery.courierFirstName || null });
    }
    if (delivery?.picked) {
      add("picked_up", delivery.pickedAt || delivery.acceptedAt ||
        order.dispatchedAt, { courierFirstName: delivery.courierFirstName || null });
    }
    // Chegada só com registro real do motoboy no destino; a chegada à
    // loja (to-pickup) não é aviso para o cliente.
    if (delivery?.arrivedAt && delivery.arrivalPhase === "to-delivery" &&
        !delivery.done) {
      add("courier_arrived", delivery.arrivedAt,
        { courierFirstName: delivery.courierFirstName || null });
    }
    if (delivery?.done) {
      add("delivered", delivery.completedAt || order.updatedAt,
        { courierFirstName: delivery.courierFirstName || null });
    }
    if (order.status === "rejected") add("rejected", order.rejectedAt || order.updatedAt);
    if (order.status === "expired") add("expired", order.expiredAt || order.updatedAt);
    if (order.status === "cancelled") {
      add("cancelled", order.cancelledAt || order.updatedAt);
    } else if (delivery && ["cancelled", "route_cancelled"].includes(delivery.status)) {
      add("cancelled", delivery.cancelledAt || order.updatedAt);
    }
    // Histórico já observado (ex.: aceite depois devolvido) permanece.
    const stored = order.customerNotice?.events || {};
    for (const event of Object.values(stored)) {
      if (event && NOTICE_SEQ[event.type] && Number(event.at) > 0) {
        events.push({ id: String(event.id || `${event.type}:${event.at}`),
          type: event.type, at: Number(event.at), seq: NOTICE_SEQ[event.type],
          courierFirstName: event.courierFirstName || null });
      }
    }
    const byId = new Map();
    for (const event of events) if (!byId.has(event.id)) byId.set(event.id, event);
    return [...byId.values()].sort((a, b) =>
      a.at - b.at || a.seq - b.seq || a.id.localeCompare(b.id));
  }

  // Cursor `since`: "0", ms numérico, ou o nextSince opaco
  // "<ms>:<seq>:<id>" (desempata eventos no mesmo milissegundo).
  function parseSince(value) {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value === "number") {
      fail(Number.isSafeInteger(value) && value >= 0,
        "Marco de avisos inválido.", "invalid-argument");
      return { at: value, seq: 99, id: "~" };
    }
    const raw = text(value, 120, true);
    const match = raw.match(/^(\d{1,16})(?::(\d{1,2}):([A-Za-z0-9_:.-]+))?$/);
    fail(match, "Marco de avisos inválido.", "invalid-argument");
    return { at: Number(match[1]),
      seq: match[2] === undefined ? 99 : Number(match[2]),
      id: match[3] || "~" };
  }
  const cursorOf = event => `${event.at}:${event.seq}:${event.id}`;
  const afterCursor = (event, cursor) => !cursor ||
    event.at > cursor.at ||
    (event.at === cursor.at && (event.seq > cursor.seq ||
      (event.seq === cursor.seq && event.id > cursor.id)));

  function noticeSummary(order) {
    const notice = order.customerNotice || {};
    return {
      lastCheckedAt: notice.lastCheckedAt || null,
      lastChannel: notice.lastChannel || null,
      lastSeenAt: notice.lastSeenAt || null,
      lastSeenType: notice.lastSeenType || null,
      lastSeenLabel: notice.lastSeenType
        ? (NOTICE_LABELS[notice.lastSeenType] || null) : null,
      seenCount: Array.isArray(notice.seenEventIds)
        ? notice.seenEventIds.length : 0,
    };
  }

  // Registra a consulta (e os avisos que o cliente confirmou ter
  // visto, ackEventIds) para o lojista saber que o cliente foi
  // avisado/consultou. Escrita espaçada: consulta repetida em menos
  // de 30 s sem novidade não grava de novo. Nada é enviado a ninguém.
  async function recordNoticeCheck(order, allEvents, { channel, ackEventIds }) {
    const now = clock();
    const acked = allEvents.filter(event => ackEventIds.includes(event.id));
    const storedIds = new Set(Object.keys(order.customerNotice?.events || {}));
    const hasNewStored = allEvents.some(event => !storedIds.has(event.id));
    const seenBefore = new Set(order.customerNotice?.seenEventIds || []);
    const hasNewAck = acked.some(event => !seenBefore.has(event.id));
    const freshCheck = order.customerNotice?.lastCheckedAt &&
      now - order.customerNotice.lastCheckedAt < 30000 &&
      order.customerNotice.lastChannel === channel;
    if (freshCheck && !hasNewStored && !hasNewAck) return order;
    const { value } = await transact(`shopOrders/${order.id}`, current => {
      if (!current) return undefined;
      const notice = current.customerNotice || {};
      const events = { ...(notice.events || {}) };
      for (const event of allEvents) {
        events[event.id] = { id: event.id, type: event.type, at: event.at,
          ...(event.courierFirstName
            ? { courierFirstName: event.courierFirstName } : {}) };
      }
      const seen = new Set(Array.isArray(notice.seenEventIds)
        ? notice.seenEventIds : []);
      let lastSeen = acked.length ? acked[acked.length - 1] : null;
      for (const event of acked) seen.add(event.id);
      if (!lastSeen && notice.lastSeenType) {
        lastSeen = { type: notice.lastSeenType, at: notice.lastSeenAt };
      }
      return { ...current, customerNotice: {
        events, lastCheckedAt: now, lastChannel: channel,
        seenEventIds: [...seen].slice(-30),
        lastSeenAt: lastSeen?.at || null,
        lastSeenType: lastSeen?.type || null,
      } };
    });
    return value || order;
  }

  function noticeView(order, delivery, input = {}) {
    const all = derivedNoticeEvents(order, delivery);
    const cursor = parseSince(input.since);
    const fresh = all.filter(event => afterCursor(event, cursor));
    const terminal = all.some(event =>
      ["delivered", "completed", "rejected", "expired", "cancelled"].includes(event.type)) ||
      ["completed", "rejected", "expired", "cancelled"].includes(order.status) ||
      delivery?.done === true;
    const last = all[all.length - 1] || null;
    // nextSince nunca volta atrás: sem novidade, mantém o marco dado.
    const nextSince = last && afterCursor(last, cursor)
      ? cursorOf(last)
      : (input.since === undefined || input.since === null || input.since === ""
        ? (last ? cursorOf(last) : "0") : String(input.since));
    return {
      all,
      view: {
        events: fresh.map(event => ({
          id: event.id, type: event.type, at: event.at,
          label: NOTICE_LABELS[event.type] || "Atualização",
          courierFirstName: event.courierFirstName || null,
          message: noticeMessage(order, delivery, event),
          trackingUrl: terminal ? null : (delivery?.trackingUrl || null),
        })),
        nextSince, terminal,
        polling: { intervalSeconds: NOTICE_POLL_SECONDS, active: !terminal },
        latest: last ? { id: last.id, type: last.type, at: last.at,
          label: NOTICE_LABELS[last.type] || "Atualização" } : null,
        ...noticeSummary(order),
      },
    };
  }

  async function publicOrderView(order, noticeInput = null) {
    const delivery = await deliveryView(order, { ensureTrackingLink: true });
    // Fidelidade: entregue/retirado conta aqui também (idempotente),
    // para o benefício nascer mesmo sem abrir o Meu perfil.
    let loyaltyGenerated = [];
    if (!order.loyaltyCountedAt &&
        (order.status === "completed" || delivery?.done)) {
      const synced = await loyalty.syncOrder(order,
        { deliveryDone: delivery?.done === true }).catch(() => null);
      loyaltyGenerated = synced?.generated || [];
    }
    const messages = orderMessages({ ...order, delivery });
    const review = await reviews.reviewState(order, delivery);
    if (review.canReview && review.prompt) {
      messages.statusMessage += `\n${review.prompt}`;
    }
    // Avisos: sempre calculados; a consulta só é registrada nas
    // leituras do cliente (orderStatus/orderUpdates), nunca na
    // criação do pedido nem na listagem do lojista.
    if (loyaltyGenerated.length) {
      messages.statusMessage += ` Você ganhou um benefício de ` +
        `fidelidade (${loyaltyGenerated[0].benefitLabel}), código ` +
        `${loyaltyGenerated[0].code}, válido até ` +
        `${dateTimeSP(loyaltyGenerated[0].expiresAt)}. Ele é aplicado ` +
        "automaticamente no próximo fechamento nesta loja.";
    }
    let notice = noticeView(order, delivery, noticeInput || {});
    if (noticeInput?.recordCheck) {
      const saved = await recordNoticeCheck(order, notice.all, {
        channel: noticeChannel(noticeInput.channel),
        ackEventIds: noticeInput.ackEventIds || [],
      });
      notice = noticeView(saved, delivery, noticeInput);
    }
    return {
      id: order.id,
      code: order.code, status: order.status, pixStatus: order.pixStatus,
      message: order.scheduledFor && AWAITING.includes(order.status)
        ? "Pedido agendado recebido. Conclua o pagamento automático para confirmar o horário."
        : order.scheduledFor && order.payment?.method === "cash"
          ? "Pedido agendado confirmado. Pague em dinheiro na " +
            (order.fulfillment === "pickup" ? "retirada." : "entrega.")
        : order.fulfillment === "pickup" && order.status === "ready"
          ? "Pedido pronto para retirada no local."
          : (STATUS_MESSAGES[order.status] || "Pedido atualizado."),
      fulfillment: order.fulfillment || "delivery",
      pickupInstructions: order.pickupInstructions || "",
      payment: order.payment || { method: "pix", label: "Pix",
        feeCents: 0, storeFeeCostCents: 0, feePayer: "customer",
        changeForCents: null, changeCents: 0, collectBy: "pix",
        status: order.pixStatus || "pending" },
      paymentFeeCents: order.paymentFeeCents || 0,
      storeName: order.storeName, slug: order.slug,
      items: order.items.map(item => ({
        name: item.name, qty: item.qty, priceCents: item.priceCents,
        basePriceCents: item.basePriceCents ?? item.priceCents,
        comboId: item.comboId || null,
        components: item.components || [],
        originalPriceCents: item.originalPriceCents ?? item.priceCents,
        comboPriceCents: item.comboPriceCents ?? null,
        promotionId: item.promotionId || null,
        promotionName: item.promotionName || null,
        promotionDiscountCents: item.promotionDiscountCents || 0,
        finalLineTotalCents: item.finalLineTotalCents ?? item.lineTotalCents,
        options: item.options || [], note: item.note || "",
        lineTotalCents: item.lineTotalCents,
      })),
      itemsTotalCents: order.itemsTotalCents,
      promotionDiscountCents: order.promotionDiscountCents || 0,
      promotionsApplied: order.promotionsApplied || [],
      discountCents: order.discountCents || 0,
      couponCode: order.coupon?.code || null,
      deliveryFeeCents: order.deliveryFeeCents,
      courierFeeCents: order.courierFeeCents ?? order.deliveryFeeCents,
      courierBaseFeeCents: order.courierBaseFeeCents ??
        (order.courierFeeCents ?? order.deliveryFeeCents),
      courierExtraCents: order.courierExtraCents || 0,
      deliveryDiscountCents: order.deliveryDiscountCents || 0,
      deliveryAdjustmentCents: order.deliveryAdjustmentCents ??
        (order.deliveryDiscountCents || 0),
      couponProductDiscountCents:
        order.couponProductDiscountCents ?? (order.discountCents || 0),
      couponDeliveryDiscountCents: order.couponDeliveryDiscountCents || 0,
      loyalty: order.loyalty || null,
      loyaltyDiscountCents: order.loyaltyDiscountCents || 0,
      loyaltyProductDiscountCents: order.loyaltyProductDiscountCents || 0,
      loyaltyDeliveryDiscountCents: order.loyaltyDeliveryDiscountCents || 0,
      loyaltyGenerated: loyaltyGenerated.map(b => ({
        code: b.code, benefitLabel: b.benefitLabel, expiresAt: b.expiresAt,
      })),
      totalCents: order.totalCents,
      neighborhood: order.neighborhood, zone: order.zone,
      preparingAt: order.preparingAt || null,
      prepMinutes: order.fulfillment === "pickup" ? order.pickupMinutes ?? order.prepMinutes ?? null : order.prepMinutes ?? null,
      scheduledFor: order.scheduledFor || null,
      origin: order.origin || "direto",
      channel: order.channel || "link",
      ...messages,
      createdAt: order.createdAt, expiresAt: order.expiresAt || null,
      // Cliente que fechou a página recupera o copia-e-cola com
      // código+telefone enquanto o pedido aguarda pagamento.
      pix: (!order.payment || order.payment.method === "pix") &&
        AWAITING.includes(order.status) ? order.pix : null,
      card: cardOnline(order.payment?.method) &&
          AWAITING.includes(order.status)
        ? { provider: "mercadopago",
            publicKey: order.card?.publicKey || "",
            installments: order.payment.installments || 1,
            amountCents: order.totalCents,
            status: order.card?.status || order.payment.status || "pending",
            statusDetail: order.card?.statusDetail || "",
            lastError: order.card?.lastError || "" }
        : null,
      delivery,
      review,
      updates: notice.view,
    };
  }

  async function lazyExpire(order) {
    if (order?.stockToken) await stock.settle(order);
    if (!order || !AWAITING.includes(order.status) ||
      !order.expiresAt || order.expiresAt > clock()) return order;
    const now = clock();
    const { value } = await transact(`shopOrders/${order.id}`, current => {
      if (!current || !AWAITING.includes(current.status) ||
        !current.expiresAt || current.expiresAt > now) return undefined;
      return {
        ...current, status: "expired", pixStatus: "expired",
        expiredAt: now, expiresAt: null, updatedAt: now,
      };
    });
    const saved = value || await read(`shopOrders/${order.id}`) || order;
    await stock.settle(saved);
    if (saved.status === "expired" && order.status !== "expired") {
      // Benefício consumido volta (se ainda na validade).
      await loyalty.releaseBenefit(saved).catch(() => {});
    }
    return saved;
  }

  async function lookupOrder(code, phone) {
    const normalizedCode = text(code, 16, true).toUpperCase().replace(/[^A-Z0-9]/g, "");
    fail(normalizedCode.length >= 6, "Código do pedido inválido.", "invalid-argument");
    const orderId = await read(`shopOrderCodes/${normalizedCode}`);
    fail(typeof orderId === "string" && orderId, "Pedido não encontrado.", "not-found");
    const order = await read(`shopOrders/${orderId}`);
    fail(order && order.customer?.phone === normalizePhone(phone),
      "Pedido não encontrado.", "not-found");
    return order;
  }

  async function orderByCode(code, phone) {
    return lazyExpire(await lookupOrder(code, phone));
  }

  function ackIdsOf(input = {}) {
    if (input.ackEventIds === undefined) return [];
    fail(Array.isArray(input.ackEventIds) && input.ackEventIds.length <= 30 &&
      input.ackEventIds.every(id => typeof id === "string" && id.length <= 80),
      "Avisos vistos inválidos.", "invalid-argument");
    return input.ackEventIds;
  }

  async function orderStatus(input = {}) {
    const order = await orderByCode(input.code, input.phone);
    return publicOrderView(order, {
      since: input.since, channel: input.channel,
      ackEventIds: ackIdsOf(input), recordCheck: true,
    });
  }

  // Só as novidades desde `since`, para verificação periódica do chat
  // da loja aberto e do Muse do cliente. Devolve mensagens prontas,
  // o próximo marco e se deve parar de verificar (entregue/cancelado).
  // ackEventIds confirma os avisos já mostrados ao cliente (o
  // dashboard do lojista vê última consulta e último aviso visto).
  async function orderUpdates(input = {}) {
    const order = await orderByCode(input.code, input.phone);
    const view = await publicOrderView(order, {
      since: input.since, channel: input.channel,
      ackEventIds: ackIdsOf(input), recordCheck: true,
    });
    return {
      code: view.code, storeName: view.storeName, status: view.status,
      message: view.message, statusMessage: view.statusMessage,
      delivery: view.delivery, review: view.review,
      events: view.updates.events,
      nextSince: view.updates.nextSince,
      terminal: view.updates.terminal,
      polling: view.updates.polling,
      latest: view.updates.latest,
      notice: {
        lastCheckedAt: view.updates.lastCheckedAt,
        lastChannel: view.updates.lastChannel,
        lastSeenAt: view.updates.lastSeenAt,
        lastSeenType: view.updates.lastSeenType,
        lastSeenLabel: view.updates.lastSeenLabel,
        seenCount: view.updates.seenCount,
      },
      // Limite honesto para quem integra: sem push automático.
      pushAutomatic: false,
      note: "Avisos por verificação: consulte de novo com nextSince " +
        "enquanto polling.active; com a conversa/página fechada não há " +
        "push automático deste backend.",
    };
  }

  async function reportPaid(input = {}) {
    let order = await orderByCode(input.code, input.phone);
    fail(order.status !== "expired",
      "Este pedido expirou. Faça um novo pedido ou fale com a loja.", "failed-precondition");
    fail(order.status !== "rejected", "Este pedido foi recusado pela loja.", "failed-precondition");
    fail(!order.payment || order.payment.method === "pix",
      cardOnline(order.payment?.method)
        ? "Cartão online confirma automaticamente; não precisa avisar."
        : order.payment?.method === "cash"
          ? "Dinheiro é pago na entrega ou retirada; não precisa avisar."
          : "Este pedido antigo não usa Pix antecipado.", "failed-precondition");
    if (order.pix?.provider === "mercadopago") {
      return publicOrderView(order);
    }
    if (order.status === "awaiting_payment") {
      const now = clock();
      const { value } = await transact(`shopOrders/${order.id}`, current => {
        if (!current || current.status !== "awaiting_payment") return undefined;
        return {
          ...current, status: "awaiting_confirmation", pixStatus: "reported",
          pixReportedAt: now, updatedAt: now,
          expiresAt: Math.max(current.expiresAt || 0, now + REPORTED_EXTENSION_MS),
        };
      });
      order = value || await read(`shopOrders/${order.id}`) || order;
    }
    return publicOrderView(order);
  }

  const CARD_REJECTION_MESSAGES = {
    cc_rejected_bad_filled_card_number: "Número do cartão inválido. Confira e tente de novo.",
    cc_rejected_bad_filled_date: "Validade do cartão inválida. Confira e tente de novo.",
    cc_rejected_bad_filled_security_code: "Código de segurança inválido. Confira e tente de novo.",
    cc_rejected_bad_filled_other: "Dados do cartão inválidos. Confira e tente de novo.",
    cc_rejected_insufficient_amount: "Cartão sem limite suficiente para este valor.",
    cc_rejected_card_disabled: "Cartão desativado. Fale com seu banco ou use outro cartão.",
    cc_rejected_duplicated_payment: "Pagamento duplicado detectado. Aguarde e confira o pedido.",
    cc_rejected_high_risk: "Pagamento recusado por segurança. Tente outro cartão ou Pix.",
    cc_rejected_max_attempts: "Muitas tentativas. Aguarde um pouco ou use outro cartão/Pix.",
    cc_rejected_call_for_authorize: "Seu banco pediu autorização. Autorize e tente de novo.",
    cc_rejected_card_error: "Não foi possível processar este cartão. Tente outro.",
    cc_rejected_blacklist: "Pagamento recusado. Tente outro cartão ou Pix.",
    cc_rejected_other_reason: "Pagamento recusado pelo banco/Mercado Pago. Tente outro cartão ou Pix.",
  };
  const cardOutcomeMessage = payment => payment.status === "approved"
    ? "Cartão aprovado. Pedido confirmado."
    : ["pending", "in_process", "in_mediation"].includes(payment.status)
      ? "Cartão em análise pelo Mercado Pago. Aguarde a confirmação automática."
      : CARD_REJECTION_MESSAGES[payment.statusDetail] ||
        "Cartão recusado. Confira os dados ou tente outro cartão/Pix.";

  // Aplica um pagamento Mercado Pago já buscado na conta da loja.
  // Só confirma aprovado com valor/referência/método/parcelas batendo.
  async function applyMercadoPagoPayment(orderId, payment) {
    const now = clock();
    let outcome = { applied: false, approved: false };
    const { value } = await transact(`shopOrders/${orderId}`, current => {
      if (!current) return undefined;
      const method = current.payment?.method || "pix";
      const expectedReference = current.id;
      const installmentsOk = !cardOnline(method) ||
        !payment.installments ||
        payment.installments === (current.payment.installments || 1);
      if (payment.externalReference !== expectedReference ||
          payment.amountCents !== current.totalCents ||
          (method === "pix" && payment.paymentTypeId !== "bank_transfer") ||
          (method === "credit" && payment.paymentTypeId !== "credit_card") ||
          (method === "debito" && payment.paymentTypeId !== "debit_card") ||
          current.payment?.provider === "manual" ||
          !installmentsOk) {
        outcome = { applied: false, approved: false, mismatch: true };
        return undefined;
      }
      const detail = {
        paymentId: payment.id, status: payment.status,
        statusDetail: payment.statusDetail || "",
        paymentMethodId: payment.paymentMethodId || "",
        installments: payment.installments || current.payment?.installments || 1,
        feeCents: payment.feeCents, netReceivedCents: payment.netReceivedCents,
        dateApproved: payment.dateApproved || null, checkedAt: now,
      };
      if (payment.status === "approved") {
        if (!AWAITING.includes(current.status) &&
            current.payment?.status === "confirmed" &&
            current.payment?.mercadoPago?.paymentId === payment.id) {
          outcome = { applied: true, approved: true, duplicated: true };
          return undefined;
        }
        if (!AWAITING.includes(current.status) &&
            !["confirmed", "preparing", "ready", "dispatched"].includes(current.status)) {
          outcome = { applied: false, approved: true, late: true };
          return { ...current, payment: { ...current.payment,
              mercadoPago: detail, lateApprovedAt: now },
            ...(cardOnline(method)
              ? { card: { ...(current.card || {}), ...detail } } : {}),
            updatedAt: now };
        }
        outcome = { applied: true, approved: true };
        return { ...current,
          status: AWAITING.includes(current.status) ? "confirmed" : current.status,
          pixStatus: "confirmed", pixConfirmedBy: "mercadopago",
          pixConfirmedAt: current.pixConfirmedAt || now,
          confirmedAt: current.confirmedAt || now,
          expiresAt: null,
          payment: { ...current.payment, status: "confirmed",
            mercadoPago: detail },
          ...(method === "pix"
            ? { pix: { ...(current.pix || {}), paymentId: payment.id,
                mpStatus: payment.status } }
            : { card: { ...(current.card || {}), ...detail,
                status: "approved", lastError: "" } }),
          updatedAt: now };
      }
      if (["pending", "in_process", "in_mediation"].includes(payment.status) &&
          AWAITING.includes(current.status)) {
        outcome = { applied: true, approved: false, pending: true };
        return { ...current, status: "awaiting_confirmation",
          pixStatus: "pending",
          payment: { ...current.payment, status: "pending",
            mercadoPago: detail },
          ...(cardOnline(method)
            ? { card: { ...(current.card || {}), ...detail,
                status: payment.status, lastError: "" } } : {}),
          updatedAt: now };
      }
      if (["rejected", "cancelled", "refunded", "charged_back"]
          .includes(payment.status) && AWAITING.includes(current.status)) {
        outcome = { applied: true, approved: false, rejected: true };
        return { ...current, status: "awaiting_payment",
          pixStatus: "pending",
          payment: { ...current.payment,
            status: cardOnline(method) ? "rejected_attempt" : "pending",
            mercadoPago: detail },
          ...(cardOnline(method)
            ? { card: { ...(current.card || {}), ...detail,
                status: "rejected",
                lastError: cardOutcomeMessage(payment),
                attemptId: null, attemptStartedAt: null } } : {}),
          updatedAt: now };
      }
      outcome = { applied: false, approved: false };
      return undefined;
    });
    const order = value || await read(`shopOrders/${orderId}`);
    if (outcome.approved && order?.storeUid) {
      await db.ref(`shopMercadoPago/${order.storeUid}/lastConfirmedAt`)
        .set(now).catch(() => {});
    }
    return { ...outcome, order };
  }

  // Cobra o cartão online: navegador tokeniza no Brick do Mercado
  // Pago e envia só token/método/emissor/parcelas/identificação.
  // Número e CVV nunca chegam a este servidor.
  async function payCard(input = {}) {
    let order = await orderByCode(input.code, input.phone);
    fail(cardOnline(order.payment?.method),
      "Este pedido não é de cartão de crédito online.", "invalid-argument");
    if (!AWAITING.includes(order.status)) {
      return { ...(await publicOrderView(order)),
        paymentOutcome: { status: order.card?.status || order.status,
          approved: ["confirmed", "preparing", "ready", "dispatched"]
            .includes(order.status),
          message: order.status === "expired"
            ? "Este pedido expirou sem pagamento. Faça um novo pedido."
            : "Este pedido não aguarda pagamento." } };
    }
    const mp = await read(`shopMercadoPago/${order.storeUid}`);
    fail(mpActiveOf(mp) && mp.publicKey,
      "A loja não está com cartão Mercado Pago ativo.", "failed-precondition");
    fail(!order.card?.publicKey || order.card.publicKey === mp.publicKey,
      "A configuração de cartão da loja mudou. Faça um novo pedido.",
      "failed-precondition");
    const token = text(input.token, 500, true);
    const paymentMethodId = text(input.paymentMethodId, 80, true);
    fail(order.payment.method !== "debito" || debitOnline, "Débito indisponível.", "failed-precondition");
    if (order.payment.method === "debito" || (debitOnline && mp.debitReady && (await read(`storefronts/${order.storeUid}/paymentConfig/debito/enabled`)) === true)) {
      const methods = await mercadoPago.cardMethods(mp.accessToken);
      const type = order.payment.method === "debito" ? "debit_card" : "credit_card";
      fail(methods.some(m=>m.id===paymentMethodId && m.payment_type_id===type),
        "O cartão não corresponde à modalidade escolhida.", "failed-precondition");
    }
    const issuerId = input.issuerId === undefined || input.issuerId === null ||
        input.issuerId === "" ? null : text(String(input.issuerId), 80, true);
    const installments = intIn(input.installments ?? order.payment.installments,
      1, 12, "Parcelas");
    fail(installments === (order.payment.installments || 1),
      "As parcelas mudaram. Confira o total e faça um novo pedido.",
      "invalid-argument");
    const payer = input.payer && typeof input.payer === "object" ? input.payer : {};
    const payerEmail = text(payer.email, 160);
    fail(!payerEmail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail),
      "E-mail do pagador inválido.", "invalid-argument");
    const identification = payer.identification &&
      typeof payer.identification === "object" ? payer.identification : {};
    const identificationType = text(identification.type, 20).toUpperCase();
    const identificationNumber = String(identification.number || "")
      .replace(/\D/g, "").slice(0, 20);
    const attemptId = input.requestId
      ? key(input.requestId, "Tentativa")
      : crypto.randomBytes(12).toString("hex");
    const now = clock();
    let claimed = false;
    const claim = await transact(`shopOrders/${order.id}`, current => {
      if (!current || !AWAITING.includes(current.status)) return undefined;
      if (current.card?.attemptId === attemptId &&
          current.card?.paymentId) return undefined;
      if (current.card?.attemptStartedAt &&
          now - current.card.attemptStartedAt < 120000 &&
          current.card?.status === "processing") {
        throw new ShopError("failed-precondition",
          "Pagamento já está sendo processado. Aguarde a confirmação.");
      }
      claimed = true;
      return { ...current,
        card: { ...(current.card || {}), status: "processing",
          attemptId, attemptStartedAt: now, lastError: "" },
        updatedAt: now };
    });
    order = claim.value || await read(`shopOrders/${order.id}`) || order;
    if (!claimed && order.card?.paymentId) {
      const payment = await mercadoPago.getPayment(
        mp.accessToken, order.card.paymentId);
      const applied = await applyMercadoPagoPayment(order.id, payment);
      return { ...(await publicOrderView(applied.order || order)),
        paymentOutcome: { status: payment.status,
          statusDetail: payment.statusDetail,
          approved: applied.approved, pending: applied.pending === true,
          rejected: applied.rejected === true,
          message: cardOutcomeMessage(payment) } };
    }
    fail(claimed, "Este pedido não aguarda pagamento.", "failed-precondition");
    let payment;
    try {
      payment = await mercadoPago.createCardPayment(mp.accessToken, {
        orderId: order.id, code: order.code,
        amountCents: order.totalCents, storeName: order.storeName,
        customerName: order.customer?.name || "",
        cardToken: token, paymentMethodId, issuerId, installments,
        payerEmail,
        payerIdentification: identificationType && identificationNumber
          ? { type: identificationType, number: identificationNumber } : null,
        notificationUrl: mpNotificationUrl,
        attemptKey: `express-${order.id}-${attemptId}`,
      });
    } catch (error) {
      await transact(`shopOrders/${order.id}`, current =>
        current && AWAITING.includes(current.status)
          ? { ...current, status: "awaiting_payment",
              card: { ...(current.card || {}), status: "rejected",
                attemptId: null, attemptStartedAt: null,
                lastError: "Não foi possível processar o cartão agora. " +
                  "Confira os dados ou tente outro cartão/Pix." },
              updatedAt: clock() }
          : undefined).catch(() => {});
      throw new ShopError("unavailable",
        "Não foi possível processar o cartão agora. Confira os dados " +
        "ou tente outro cartão/Pix.");
    }
    await db.ref(`shopMercadoPagoPayments/${payment.paymentId}`).set(order.id);
    const applied = await applyMercadoPagoPayment(order.id, payment);
    fail(!applied.mismatch,
      "O Mercado Pago devolveu um pagamento diferente do pedido. " +
      "Fale com a loja.", "failed-precondition");
    return { ...(await publicOrderView(applied.order || order)),
      paymentOutcome: { status: payment.status,
        statusDetail: payment.statusDetail,
        approved: applied.approved, pending: applied.pending === true,
        rejected: applied.rejected === true,
        message: cardOutcomeMessage(payment) } };
  }

  async function cancelScheduled(input = {}) {
    const order = await orderByCode(input.code, input.phone);
    fail(order.scheduledFor, "Só pedidos agendados podem ser cancelados por aqui. Fale com a loja.",
      "failed-precondition");
    fail(!["dispatched", "completed", "rejected", "expired", "cancelled"].includes(order.status),
      "Este pedido não pode mais ser cancelado por aqui. Fale com a loja.",
      "failed-precondition");
    const now = clock();
    const { value } = await transact(`shopOrders/${order.id}`, current => {
      if (!current || ["dispatched", "completed", "rejected", "expired", "cancelled"].includes(current.status)) {
        return undefined;
      }
      return { ...current, status: "cancelled", pixStatus: "cancelled",
        cancelledAt: now, cancelledBy: "customer", expiresAt: null, updatedAt: now,
        refundNote: ["confirmed", "preparing", "ready"].includes(current.status) &&
            (!current.payment || current.payment.provider === "mercadopago" ||
              current.payment.method === "pix")
          ? "Pagamento já confirmado: a loja devolve direto ao cliente." : null };
    });
    const saved = value || await read(`shopOrders/${order.id}`) || order;
    await stock.settle(saved);
    if (saved.status === "cancelled") {
      await loyalty.releaseBenefit(saved).catch(() => {});
    }
    return publicOrderView(saved);
  }

  async function rescheduleOrder(input = {}) {
    const order = await orderByCode(input.code, input.phone);
    fail(order.scheduledFor, "Só pedidos agendados podem ser remarcados por aqui. Fale com a loja.",
      "failed-precondition");
    fail(!["dispatched", "completed", "rejected", "expired", "cancelled", "ready"].includes(order.status),
      "Este pedido não pode mais ser remarcado. Fale com a loja.", "failed-precondition");
    const storefront = await read(`storefronts/${order.storeUid}`);
    fail(storefront, "Loja não encontrada.", "not-found");
    const now = clock();
    const scheduledFor = validScheduledFor(storefront, input.scheduledFor, now);
    const customerConsent = customers.parseConsent(input.customerConsent);
    fail(scheduledFor, "Informe o novo horário.", "invalid-argument");
    const { value } = await transact(`shopOrders/${order.id}`, current => {
      if (!current || ["dispatched", "completed", "rejected", "expired", "cancelled", "ready"].includes(current.status)) {
        return undefined;
      }
      return { ...current, scheduledFor, rescheduledAt: now, updatedAt: now,
        expiresAt: AWAITING.includes(current.status)
          ? Math.max(now + PAYMENT_WINDOW_MS,
              scheduledFor - Math.max(15, storefront.prepMinutes ?? 30) * 60000)
          : current.expiresAt };
    });
    return publicOrderView(value || await read(`shopOrders/${order.id}`) || order);
  }

  // Visita ao link da loja, agregada por dia/origem. Visitante só como
  // hash (IP ou id aleatório do navegador + dia): sem nome, sem telefone,
  // sem rastrear a pessoa entre dias. Mesmo visitante conta 1x/dia/origem.
  async function trackVisit(input = {}, context = {}) {
    const slug = validSlug(input.slug);
    const { storeUid } = await storefrontBySlug(slug);
    const origin = validOrigin(input.origin);
    const now = clock();
    const day = dayKeySP(now);
    const visitorSeed = text(input.visitorId, 80) ||
      (typeof context.ip === "string" ? context.ip : "");
    fail(visitorSeed, "Visita inválida.", "invalid-argument");
    const metric = ["destaque","patrocinado"].includes(origin) &&
      ["views","clicks"].includes(input.metric) ? input.metric : "visits";
    const group = metric === "visits" ? origin : origin + ":" + metric;
    const visitorHash = sha256(`${storeUid}:${day}:${group}:${visitorSeed}`).slice(0, 32);
    const claim = await transact(
      `shopVisitVisitors/${storeUid}/${day}/${origin}/${visitorHash}`,
      current => (current === null ? now : undefined));
    if (!claim.committed) return { counted: false, origin };
    await transact(`shopStats/${storeUid}/${day}/${origin}`, current => ({
      ...current, [metric]: (current?.[metric] || 0) + 1, updatedAt: now,
    }));
    return { counted: true, origin };
  }

  async function recentOrderCount(path, now) {
    const entries = await read(path);
    return Object.values(entries || {}).filter(at => typeof at === "number" && at > now - 3600000).length;
  }

  // Itens pedidos normalizados (sem preço: preço é sempre do catálogo).
  function normalizeRequestedItems(input) {
    fail(Array.isArray(input.items) && input.items.length >= 1 &&
      input.items.length <= MAX_ITEMS_LINES, "Informe os itens do pedido.", "invalid-argument");
    return input.items.map(item => {
      // Linha é produto do catálogo OU combo vigente (comboId); preço
      // de qualquer um é sempre recalculado no servidor.
      const comboId = item?.comboId ? key(item.comboId, "Combo") : null;
      fail(!(comboId && item?.productId),
        "Item da sacola inválido: produto ou combo, não os dois.",
        "invalid-argument");
      fail(!(comboId && Array.isArray(item?.options) && item.options.length),
        "Combo não tem montagem de opções.", "invalid-argument");
      return {
      productId: comboId ? null : key(item?.productId, "Produto"),
      comboId,
      qty: intIn(item?.qty, 1, MAX_QTY, "Quantidade"),
      note: text(item?.note, 200),
      // Escolhas de montagem; ordenadas para a impressão digital não
      // depender da ordem em que o cliente tocou nas opções.
      options: (Array.isArray(item?.options) ? item.options : [])
        .map(selection => ({
          groupId: key(selection?.groupId, "Grupo de opções"),
          optionId: key(selection?.optionId, "Opção"),
        }))
        .sort((a, b) => `${a.groupId}:${a.optionId}`.localeCompare(`${b.groupId}:${b.optionId}`)),
      };
    });
  }

  // Precificação da sacola no servidor (catálogo + opções + cupom +
  // taxa da zona vigente). Compartilhada por quoteCart (cotar sem
  // criar) e createOrder: cotação e pedido nunca divergem de regra.
  // neighborhood vazio = cotação só de produtos (sem taxa/total final).
  async function priceCart({ storeUid, storefront, requestedItems,
      neighborhood, selectedZone, couponCode, now, promoAt = null,
      fulfillment = "delivery", paymentMethod = "pix",
      installments: installmentsInput = 1,
      loyaltyInput = null }) {
    // Promoção vale no horário do pedido: agendado usa o horário
    // agendado; imediato usa agora. Sempre conferido no servidor.
    const promotionAt = promoAt || now;
    const pickup = fulfillment === "pickup";
    if (pickup) {
      fail(pickupOf(storefront).enabled,
        "Esta loja não oferece retirada no local.", "failed-precondition");
    }
    fail(paymentMethod !== "debito" || debitOnline, "Débito indisponível.", "failed-precondition");
    const paymentEntry = paymentMethod === "pix" && storefront[directPix]
      ? defaultPaymentEntry(true,"pix") : paymentConfigOf(storefront)[paymentMethod];
    fail(paymentEntry?.enabled,
      `Esta loja não aceita ${PAYMENT_METHODS[paymentMethod]} neste pedido.`,
      "failed-precondition");
    const installments = validInstallments(
      installmentsInput, paymentEntry, paymentMethod);
    const [catalog, promotionsNode, plan] = await Promise.all([
      read(`catalogs/${storeUid}`), read(`shopPromotions/${storeUid}`),
      commercialPlan(storeUid),
    ]);
    const promotions = Promotions
      .effectivePromotions(promotionsNode, promotionAt)
      .filter(promo => hasCommercialFeature(plan,
        promo.type === "combo" ? "combos" : "promos"));
    const pricedLines = requestedItems.map(requested => {
      if (requested.comboId) {
        const combo = promotions.find(promo =>
          promo.type === "combo" && promo.id === requested.comboId);
        fail(combo,
          "Este combo não está em promoção agora. Atualize a página da loja.",
          "failed-precondition");
        fail(Promotions.comboAvailable(combo, catalog),
          "Um item do combo não está disponível. Atualize a página da loja.",
          "failed-precondition");
        const originalUnitCents = Promotions.comboOriginalCents(combo, catalog);
        fail(originalUnitCents !== null && combo.priceCents < originalUnitCents,
          "Este combo não está em promoção agora. Atualize a página da loja.",
          "failed-precondition");
        return {
          productId: null, comboId: combo.id, categoryId: null,
          name: combo.name, description: combo.description || "",
          components: combo.items.map(part => ({
            productId: part.productId, qty: part.qty,
            name: catalog.products[part.productId].name,
            priceCents: catalog.products[part.productId].priceCents,
          })),
          basePriceCents: combo.priceCents,
          originalPriceCents: originalUnitCents,
          comboPriceCents: combo.priceCents,
          comboSavingsCents: (originalUnitCents - combo.priceCents) *
            requested.qty,
          options: [], optionsTotalCents: 0,
          priceCents: originalUnitCents, qty: requested.qty,
          note: requested.note,
          lineTotalCents: originalUnitCents * requested.qty,
        };
      }
      const product = catalog?.products?.[requested.productId];
      fail(product && product.available !== false,
        "Um item do pedido não está disponível. Atualize a página da loja.", "failed-precondition");
      const category = catalog?.categories?.[product.categoryId];
      fail(!category || category.active !== false,
        "Um item do pedido não está disponível. Atualize a página da loja.", "failed-precondition");
      fail(Number.isSafeInteger(product.priceCents) && product.priceCents >= 1,
        "Item sem preço válido na loja.", "failed-precondition");
      const { options, optionsTotalCents } =
        priceItemOptions(product, requested.options);
      const unitPriceCents = product.priceCents + optionsTotalCents;
      fail(unitPriceCents <= MAX_TOTAL_CENTS, "Valor do item acima do limite.", "invalid-argument");
      return {
        productId: requested.productId, comboId: null,
        categoryId: product.categoryId, name: product.name,
        basePriceCents: product.priceCents, options, optionsTotalCents,
        priceCents: unitPriceCents, qty: requested.qty, note: requested.note,
        lineTotalCents: unitPriceCents * requested.qty,
      };
    });
    const tracksStock = stock.check(catalog?.inventory, pricedLines).length > 0;
    // itemsTotalCents é o valor cheio dos produtos/combos (antes da
    // promoção); o desconto promocional é linha separada, custo da
    // loja, e nunca reduz a taxa do motoboy.
    const itemsTotalCents = pricedLines
      .reduce((sum, item) => sum + item.lineTotalCents, 0);
    const promoResult = Promotions.applyPromotions(pricedLines, promotions);
    const promotionDiscountCents = promoResult.promotionDiscountCents;
    const promotionsApplied = promoResult.applied;
    const items = promoResult.lines.map(line => ({
      ...line,
      finalLineTotalCents: line.lineTotalCents - line.promotionDiscountCents,
    }));
    // Cupom validado e precificado no servidor. Escopo "products"
    // (padrão antigo) desconta produtos; "delivery" desconta a taxa
    // cobrada do cliente. Nos dois casos é custo da loja: o motoboy
    // recebe a tarifa cheia, nunca sobre promoção/cupom.
    let coupon = null, discountCents = 0, couponProductDiscountCents = 0;
    // Código de fidelidade digitado no campo de cupom (chat/Muse/
    // manual) é tratado como benefício, não como cupom da loja.
    let loyaltyCode = text(loyaltyInput?.code, 40).toUpperCase();
    if (!loyaltyCode && couponCode && couponCode.startsWith("FID-")) {
      loyaltyCode = couponCode;
      couponCode = "";
    }
    fail(!(loyaltyCode && couponCode),
      "Benefício de fidelidade não acumula com cupom. Escolha um dos dois.",
      "failed-precondition");
    if (couponCode) {
      requireCommercialFeature(plan, "coupons", "Cupons indisponíveis neste plano.");
      const coupons = await read(`shopCoupons/${storeUid}`);
      const entry = Object.entries(coupons || {})
        .find(([, c]) => c.code === couponCode);
      fail(entry, "Cupom não encontrado. Confira o código.", "failed-precondition");
      coupon = { id: entry[0], ...entry[1] };
      fail(coupon.active !== false, "Este cupom não está ativo.", "failed-precondition");
      fail(!coupon.startsAt || now >= coupon.startsAt,
        "Este cupom ainda não começou a valer.", "failed-precondition");
      fail(!coupon.endsAt || now <= coupon.endsAt,
        "Este cupom já venceu.", "failed-precondition");
      fail(itemsTotalCents >= (coupon.minOrderCents || 0),
        "O pedido está abaixo do valor mínimo deste cupom.", "failed-precondition");
      coupon.scope = coupon.scope === "delivery" ? "delivery" : "products";
      fail(!(pickup && coupon.scope === "delivery"),
        "Cupom de entrega não vale para retirada no local.", "failed-precondition");
      if (coupon.scope === "products") {
        // Cupom incide sobre o que sobrou depois da promoção (sem
        // desconto em dobro sobre o mesmo valor).
        const couponBaseCents = itemsTotalCents - promotionDiscountCents;
        couponProductDiscountCents = coupon.type === "percent"
          ? Math.floor(couponBaseCents * coupon.value / 100)
          : Math.min(coupon.value, couponBaseCents);
        discountCents = couponProductDiscountCents;
        fail(discountCents > 0, "Este cupom não gera desconto neste pedido.", "failed-precondition");
      }
    }
    const { rates, config } = await ratesFor(storefront.cityId || City.PILOT, now);
    const discountConfig = hasCommercialFeature(plan, "freight")
      ? deliveryDiscountOf(storefront)
      : {type:"none", value:0, minOrderCents:0, passExtraPercent:0};
    const areas = zonesView(areasOf(storefront, rates), rates, config, now,
      discountConfig, itemsTotalCents);
    const returnPolicy = paymentMethod === "cash"
      ? (paymentEntry.returnPolicy || "delivery") : "none";
    let regularFee = 0, regularCustomerFee = 0, returnCost = 0;
    let zone = null, deliveryFee = null, courierFee = null, courierBaseFee = null,
      courierExtra = 0, deliveryDiscount = 0,
      deliveryAdjustment = 0, couponDeliveryDiscountCents = 0;
    if (pickup) {
      // Retirada: taxa zero para o cliente e nenhum motoboy envolvido.
      deliveryFee = 0; courierFee = 0; courierBaseFee = 0;
    } else if (neighborhood || selectedZone) {
      zone = selectedZone || "";
      if (!zone) {
        const mismatched = Tariffs.mismatchedNeighborhoodZones(
          { selectedZone: Tariffs.SEDE, clientNeighborhood: neighborhood }, rates, null);
        zone = mismatched.length === 1 ? mismatched[0] : Tariffs.SEDE;
      }
      fail(areasOf(storefront, rates).includes(zone),
        "A loja não entrega neste bairro/região.", "failed-precondition");
      // Pix/cartão online: tarifa regular cheia, sem retorno.
      // Dinheiro: tarifa mínima com retorno (motoboy recebe do
      // cliente e repassa à loja), nunca abaixo da tabela.
      courierBaseFee = deliveryFeeCents(
        zone, neighborhood || "", rates, config, now, paymentMethod);
      regularFee = deliveryFeeCents(zone, neighborhood || "", rates, config, now);
      returnCost = Math.max(0, courierBaseFee - regularFee);
      const regular = applyDeliveryDiscount(
        discountConfig, regularFee, itemsTotalCents);
      regularCustomerFee = regular.customerFeeCents;
      const pricedDelivery = returnPolicy === "delivery"
        ? applyDeliveryDiscount(discountConfig, courierBaseFee, itemsTotalCents)
        : regular;
      courierFee = courierBaseFee + pricedDelivery.courierExtraCents;
      courierExtra = pricedDelivery.courierExtraCents;
      deliveryDiscount = pricedDelivery.deliveryDiscountCents;
      deliveryAdjustment = pricedDelivery.deliveryAdjustmentCents;
      deliveryFee = pricedDelivery.customerFeeCents;
      if (returnPolicy !== "delivery") {
        // Loja absorve/automático: desconto/ajuste medidos contra a
        // tarifa com retorno que o motoboy recebe.
        deliveryDiscount = Math.max(0, courierFee - deliveryFee);
        deliveryAdjustment = courierFee - deliveryFee;
      }
      if (coupon?.scope === "delivery") {
        couponDeliveryDiscountCents = coupon.type === "percent"
          ? Math.floor(deliveryFee * coupon.value / 100)
          : Math.min(coupon.value, deliveryFee);
        fail(couponDeliveryDiscountCents > 0,
          "Este cupom não gera desconto neste pedido (a entrega já está grátis ou zerada).",
          "failed-precondition");
        regularCustomerFee -= coupon.type === "percent"
          ? Math.floor(regularCustomerFee * coupon.value / 100)
          : Math.min(coupon.value, regularCustomerFee);
        deliveryFee -= couponDeliveryDiscountCents;
        discountCents = couponDeliveryDiscountCents;
      }
    }
    // Fidelidade: benefício resolvido no servidor (código gerado ou
    // automático pelo token do aparelho). Não acumula com cupom nem
    // com promoção (decisão da integração 2026-12-25, mesma exclusão
    // do cupom): cupom digitado tem prioridade; com promoção vigente
    // aplicada, o benefício — automático ou por código — não entra
    // neste pedido e fica guardado para outro, com o motivo claro no
    // resumo (loyaltyNotAppliedReason). Desconto é custo da loja;
    // courierFee (valor cheio/piso do motoboy) nunca é reduzido aqui.
    const promotionApplied = promotionsApplied.length > 0;
    let loyaltyPriced = null;
    let loyaltyNotAppliedReason = null;
    if ((loyaltyCode || (loyaltyInput?.customerToken &&
        loyaltyInput?.useLoyalty !== false && !coupon)) &&
        !hasCommercialFeature(plan, "loyalty")) {
      loyaltyNotAppliedReason =
        "Fidelidade indisponível no plano atual da loja; o benefício " +
        "já gerado fica guardado e não é consumido neste pedido.";
    } else if (loyaltyCode || (loyaltyInput?.customerToken &&
        loyaltyInput?.useLoyalty !== false && !coupon)) {
      const resolved = await loyalty.resolveBenefit({
        storeUid, storefront, code: loyaltyCode,
        customerToken: loyaltyInput?.customerToken,
        useLoyalty: loyaltyInput?.useLoyalty,
        phone: loyaltyInput?.phone || null,
        slug: storefront.slug,
      });
      if (resolved?.notAppliedReason) {
        loyaltyNotAppliedReason = resolved.notAppliedReason;
      } else if (resolved?.benefit && promotionApplied) {
        // Código explícito já foi validado acima (inválido/vencido
        // continua erro claro); válido, fica guardado sem consumir.
        loyaltyNotAppliedReason =
          "Promoção aplicada neste pedido: o benefício de fidelidade " +
          "não acumula com promoção e fica guardado para outro pedido.";
      } else if (resolved?.benefit) {
        const pricedBenefit = loyalty.priceBenefit(resolved, {
          itemsTotalCents, deliveryFeeCents: deliveryFee, pickup,
        });
        if (pricedBenefit?.applied) {
          loyaltyPriced = pricedBenefit;
          deliveryFee -= pricedBenefit.deliveryDiscountCents;
        } else if (pricedBenefit?.pendingDelivery) {
          loyaltyNotAppliedReason =
            "Informe o bairro para aplicar a entrega grátis da fidelidade.";
          loyaltyPriced = { pendingDelivery: true,
            benefit: pricedBenefit.benefit,
            customerId: resolved.customerId, explicit: resolved.explicit,
            productDiscountCents: 0, deliveryDiscountCents: 0,
            discountCents: 0 };
        } else if (pricedBenefit?.notAppliedReason) {
          loyaltyNotAppliedReason = pricedBenefit.notAppliedReason;
        }
      }
    } else if (coupon && loyaltyInput?.customerToken &&
        loyaltyInput?.useLoyalty !== false) {
      loyaltyNotAppliedReason =
        "Cupom aplicado: o benefício de fidelidade não acumula com " +
        "cupom e fica guardado para outro pedido.";
    }
    const loyaltyDiscountCents = loyaltyPriced?.discountCents || 0;
    const loyaltyProductDiscountCents =
      loyaltyPriced?.productDiscountCents || 0;
    const loyaltyDeliveryDiscountCents =
      loyaltyPriced?.deliveryDiscountCents || 0;
    // Taxa de processamento só Pix/cartão Mercado Pago: método +
    // prazo + parcelas, repasse ou absorção. Dinheiro: zero; o
    // retorno automático, se escolhido, é linha separada exibida.
    const paymentBaseCents = deliveryFee === null ? null
      : itemsTotalCents - promotionDiscountCents -
        couponProductDiscountCents - loyaltyProductDiscountCents +
        deliveryFee;
    const paymentFee = paymentBaseCents === null
      ? { feeCents: null, storeFeeCostCents: null,
          rateBps: processingRateBps(paymentEntry, installments) }
      : paymentFeeFor(paymentEntry, paymentBaseCents, installments, paymentMethod);
    const processingFeeCents = paymentFee.feeCents;
    const automaticReturn = returnPolicy === "automatic" && !pickup
      ? returnCost : 0;
    if (automaticReturn && paymentFee.feeCents !== null) {
      paymentFee.feeCents += automaticReturn;
    }
    const viaDelivery = returnPolicy === "delivery" && !pickup &&
        deliveryFee !== null
      ? Math.max(0, deliveryFee -
          Math.max(0, regularCustomerFee - loyaltyDeliveryDiscountCents))
      : 0;
    const returnPricing = {
      policy: returnPolicy, regularFeeCents: regularFee,
      costCents: pickup ? 0 : returnCost,
      absorbedCents: pickup ? 0
        : Math.max(0, returnCost - automaticReturn - viaDelivery),
      automaticCents: automaticReturn,
    };
    const totalCents = paymentBaseCents === null ? null
      : paymentBaseCents + paymentFee.feeCents;
    if (totalCents !== null) {
      fail(totalCents <= MAX_TOTAL_CENTS, "Valor do pedido acima do limite.", "invalid-argument");
    }
    return { productCost:captureCost(pricedLines,catalog?.inventory), tracksStock, items, itemsTotalCents, promotionDiscountCents,
      promotionsApplied, coupon, discountCents,
      couponProductDiscountCents, couponDeliveryDiscountCents,
      loyalty: loyaltyPriced?.applied || loyaltyPriced?.pendingDelivery
        ? {
            applied: loyaltyPriced.applied === true,
            pendingDelivery: loyaltyPriced.pendingDelivery === true,
            benefitId: loyaltyPriced.benefit.id,
            customerId: loyaltyPriced.customerId,
            code: loyaltyPriced.benefit.code,
            type: loyaltyPriced.benefit.type,
            value: loyaltyPriced.benefit.value,
            giftDescription: loyaltyPriced.benefit.giftDescription || "",
            benefitLabel: loyaltyPriced.benefit.benefitLabel,
            minOrderCents: loyaltyPriced.benefit.minOrderCents || 0,
            expiresAt: loyaltyPriced.benefit.expiresAt,
            discountCents: loyaltyDiscountCents,
            productDiscountCents: loyaltyProductDiscountCents,
            deliveryDiscountCents: loyaltyDeliveryDiscountCents,
          }
        : null,
      loyaltyDiscountCents, loyaltyProductDiscountCents,
      loyaltyDeliveryDiscountCents, loyaltyNotAppliedReason,
      loyaltyConfig: publicLoyalty(storefront, plan),
      areas,
      zone, deliveryFeeCents: deliveryFee, courierFeeCents: courierFee,
      courierBaseFeeCents: courierBaseFee, courierExtraCents: courierExtra,
      deliveryDiscountCents: deliveryDiscount,
      deliveryAdjustmentCents: deliveryAdjustment,
      deliveryDiscount: discountConfig, totalCents,
      fulfillment, pickup: pickupOf(storefront),
      paymentMethod, paymentLabel: paymentMethod==="pix" && storefront[directPix] ? "Pix direto à loja" : PAYMENT_METHODS[paymentMethod],
      installments, paymentEntry, returnPricing,
      paymentBaseCents,
      processingRateBps: paymentFee.rateBps,
      processingFeeCents,
      paymentFeeCents: paymentFee.feeCents,
      storeFeeCostCents: paymentFee.storeFeeCostCents };
  }

  // Cotação da sacola para a conversa (Muse) e para o link: monta e
  // precifica sem criar pedido, sem Pix e sem dado pessoal. Loja
  // fechada/pausada/sem Pix/abaixo do mínimo viram avisos estruturados
  // (canOrder:false) em vez de erro, para a conversa orientar o
  // cliente; item/opção/cupom/zona inválidos continuam erro, igual ao
  // createOrder.
  // Entrada de fidelidade da cotação/pedido: código gerado (FID-...)
  // ou reconhecimento pelo token do aparelho com uso automático
  // (useLoyalty:false guarda o benefício para depois).
  function loyaltyInputOf(input, phone = null) {
    return {
      code: text(input.loyaltyCode, 40).toUpperCase(),
      customerToken: typeof input.customerToken === "string"
        ? text(input.customerToken, 200) : "",
      useLoyalty: input.useLoyalty !== false,
      phone,
    };
  }
  function loyaltySummaryLine(priced) {
    if (priced.loyalty?.applied) {
      return priced.loyalty.type === "gift"
        ? `\nFidelidade: brinde ${priced.loyalty.giftDescription} (custo da loja)`
        : priced.loyaltyDeliveryDiscountCents
          ? `\nFidelidade na entrega: - ${brl(priced.loyaltyDeliveryDiscountCents)} (custo da loja; o motoboy recebe o valor cheio)`
          : `\nDesconto de fidelidade nos produtos: - ${brl(priced.loyaltyProductDiscountCents)} (custo da loja)`;
    }
    return priced.loyaltyNotAppliedReason
      ? `\nFidelidade: ${priced.loyaltyNotAppliedReason}` : "";
  }

  function validChangeFor(input, paymentMethod, totalCents = null) {
    const raw = input.changeForCents;
    if (raw === undefined || raw === null || raw === "" || raw === 0) return null;
    fail(paymentMethod === "cash",
      "Troco só vale para pagamento em dinheiro.", "invalid-argument");
    const changeForCents = intIn(raw, 1, MAX_TOTAL_CENTS, "Troco para");
    if (totalCents !== null) {
      fail(changeForCents >= totalCents,
        "O valor do troco precisa ser maior ou igual ao total do pedido.",
        "invalid-argument");
    }
    return changeForCents;
  }

  async function quoteCart(input = {}) {
    const slug = slugFromInput(input);
    const { storeUid, storefront } = await storefrontBySlug(slug);
    const now = clock();
    const requestedItems = normalizeRequestedItems(input);
    const fulfillment = validFulfillment(input.fulfillment);
    const paymentMethod = validPaymentMethod(input.paymentMethod);
    const neighborhood = fulfillment === "pickup" ? "" : text(input.neighborhood, 120);
    const scheduledFor = validScheduledFor(storefront, input.scheduledFor, now);
    if (scheduledFor) requireCommercialFeature(
      await commercialPlan(storeUid), "schedule",
      "Agendamento indisponível no plano atual da loja.");
    const customerConsent = customers.parseConsent(input.customerConsent);
    const priced = await priceCart({
      storeUid, storefront, requestedItems, neighborhood,
      selectedZone: fulfillment === "pickup" ? "" : text(input.selectedZone, 120),
      couponCode: text(input.couponCode, 40).toUpperCase(), now,
      promoAt: scheduledFor || now,
      fulfillment, paymentMethod, installments: input.installments,
      loyaltyInput: loyaltyInputOf(input),
    });
    const changeForCents = validChangeFor(
      input, paymentMethod, priced.totalCents);
    const mp = await read(`shopMercadoPago/${storeUid}`);
    const manual = paymentMethod === "pix" && storefront[directPix];
    const open = openNow(storefront, now);
    const paused = await trialPaused(storeUid, storefront, now) || storefront.paused === true || Number(storefront.pauseUntil) > now;
    const warnings = [];
    if (!manual && paymentMethod !== "cash" && !mpActiveOf(mp)) {
      warnings.push("A loja ainda não conectou o Mercado Pago para " +
        "receber Pix/cartão automático.");
    } else if (cardOnline(paymentMethod) && !mp.publicKey) {
      warnings.push("A loja ainda não informou a Public Key do Mercado " +
        "Pago para cartão online.");
    }
    if (scheduledFor) {
      if (storefront.paused === true || Number(storefront.pauseUntil) > scheduledFor) {
        warnings.push("A loja estará pausada no horário escolhido.");
      }
    } else if (paused) warnings.push("A loja pausou os pedidos no momento.");
    else if (!open) warnings.push("A loja está fechada neste horário. Você pode agendar para depois.");
    const minOrderCents = storefront.minOrderCents || 0;
    const belowMinOrderCents = Math.max(0, minOrderCents - priced.itemsTotalCents);
    if (belowMinOrderCents > 0) {
      warnings.push(`Pedido mínimo de ${brl(minOrderCents)} em produtos: faltam ${brl(belowMinOrderCents)}.`);
    }
    if (priced.deliveryFeeCents === null) {
      warnings.push("Informe o bairro para fechar a taxa de entrega e o total.");
    }
    const canOrder = warnings.length === 0;
    const summaryMessage =
      `Resumo — ${storefront.name}\n${itemsText(priced.items)}\n` +
      `Produtos: ${brl(priced.itemsTotalCents)}` +
      (priced.promotionDiscountCents
        ? `\nPromoções${priced.promotionsApplied?.length
            ? ` (${priced.promotionsApplied.map(p => p.name).join(", ")})` : ""}: - ${brl(priced.promotionDiscountCents)} (custo da loja)` : "") +
      (priced.couponProductDiscountCents
        ? `\nDesconto (cupom nos produtos): - ${brl(priced.couponProductDiscountCents)}` : "") +
      loyaltySummaryLine(priced) +
      (priced.deliveryFeeCents === null ? ""
        : (fulfillment === "pickup"
            ? `\nRetirada no local: sem taxa de entrega` +
              (priced.pickup.instructions ? ` (${priced.pickup.instructions})` : "")
            : `\nEntrega (${neighborhood} · ${priced.zone}): ${deliveryFeeLine(priced)}` +
              (priced.couponDeliveryDiscountCents
                ? `\nCupom na entrega: - ${brl(priced.couponDeliveryDiscountCents)} (custo da loja)` : "") +
              (priced.deliveryDiscount?.minOrderCents &&
                !priced.deliveryDiscountCents
                ? `\n${deliveryPromoText(priced.deliveryDiscount)}` : "")) +
          `\nPagamento: ${priced.paymentLabel}` +
          (cardOnline(paymentMethod)
            ? ` em ${priced.installments}x` : "") +
          (paymentMethod === "cash"
            ? `\nTaxa de processamento: nenhuma` +
              (priced.returnPricing.automaticCents
                ? `\nRetorno do motoboy: ${brl(priced.returnPricing.automaticCents)} no total`
                : "") +
              (changeForCents
                ? `\nTroco para ${brl(changeForCents)} (troco de ${brl(changeForCents - priced.totalCents)})`
                : "")
            : `\nTaxa de processamento: ${paymentFeeText(priced.paymentEntry, paymentMethod, priced.installments)}` +
              (priced.paymentFeeCents
                ? ` (${brl(priced.paymentFeeCents)} no total)` : "") +
              (priced.storeFeeCostCents
                ? ` (custo estimado da loja: ${brl(priced.storeFeeCostCents)})` : "")) +
          `\nTotal: ${brl(priced.totalCents)}`) +
      (scheduledFor ? `\nAgendado para: ${dateTimeSP(scheduledFor)}` : "") +
      (warnings.length ? `\n${warnings.join("\n")}` : "");
    return {
      slug, storeName: storefront.name, items: priced.items,
      itemsTotalCents: priced.itemsTotalCents,
      promotionDiscountCents: priced.promotionDiscountCents,
      promotionsApplied: priced.promotionsApplied,
      discountCents: priced.discountCents,
      couponCode: priced.coupon?.code || null,
      firstOrderOnly: priced.coupon?.firstOrderOnly === true,
      zone: priced.zone, neighborhood: neighborhood || null,
      deliveryFeeCents: priced.deliveryFeeCents,
      courierFeeCents: priced.courierFeeCents,
      courierBaseFeeCents: priced.courierBaseFeeCents,
      courierExtraCents: priced.courierExtraCents,
      deliveryDiscountCents: priced.deliveryDiscountCents,
      deliveryAdjustmentCents: priced.deliveryAdjustmentCents,
      couponProductDiscountCents: priced.couponProductDiscountCents,
      couponDeliveryDiscountCents: priced.couponDeliveryDiscountCents,
      loyalty: priced.loyalty,
      loyaltyDiscountCents: priced.loyaltyDiscountCents,
      loyaltyProductDiscountCents: priced.loyaltyProductDiscountCents,
      loyaltyDeliveryDiscountCents: priced.loyaltyDeliveryDiscountCents,
      loyaltyNotAppliedReason: priced.loyaltyNotAppliedReason,
      loyaltyConfig: priced.loyaltyConfig,
      deliveryDiscount: priced.deliveryDiscount,
      fulfillment, pickup: priced.pickup,
      paymentMethod, paymentLabel: priced.paymentLabel,
      installments: priced.installments,
      returnPricing: priced.returnPricing,
      paymentFeeCents: priced.paymentFeeCents,
      storeFeeCostCents: priced.storeFeeCostCents,
      payment: {
        method: paymentMethod, label: priced.paymentLabel,
        feeCents: priced.paymentFeeCents,
        storeFeeCostCents: priced.storeFeeCostCents,
        feePayer: priced.paymentEntry.feePayer,
        feePercentBps: priced.paymentEntry.feePercentBps,
        installmentFeePercentBps:
          priced.paymentEntry.installmentFeePercentBps || 0,
        processingRateBps: priced.processingRateBps,
        feeFixedCents: priced.paymentEntry.feeFixedCents,
        releaseDays: priced.paymentEntry.releaseDays,
        installments: priced.installments,
        feeText: paymentFeeText(
          priced.paymentEntry, paymentMethod, priced.installments),
        returnPricing: priced.returnPricing,
        changeForCents,
        changeCents: changeForCents && priced.totalCents !== null
          ? changeForCents - priced.totalCents : 0,
        collectBy: paymentMethod === "cash"
          ? (fulfillment === "pickup" ? "store" : "courier")
          : manual ? "store" : "mercadopago",
        provider: manual ? "manual" : paymentMethod === "cash" ? null : "mercadopago",
        automatic: !manual && paymentMethod !== "cash",
        collectAmountCents: paymentMethod === "cash"
          ? priced.totalCents : 0,
        status: paymentMethod === "cash" ? "pending_on_delivery" : "pending",
      },
      paymentMethods: availableMethods(storefront, mp),
      totalCents: priced.totalCents, scheduledFor,
      minOrderCents, belowMinOrderCents,
      openNow: open, paused, pixConfigured: Boolean(storefront[directPix]) || mpActiveOf(mp),
      areas: priced.areas, canOrder, warnings,
      summaryMessage,
      confirmationMessage: canOrder
        ? `${summaryMessage}\nPosso confirmar o pedido assim? ` +
          "Responda \"sim\" que eu crio o pedido" +
          (paymentMethod === "pix" ? " e te passo o Pix da loja"
            : cardOnline(paymentMethod) ? " e te passo o pagamento seguro do cartão"
            : " para pagar em dinheiro na " +
              (fulfillment === "pickup" ? "retirada" : "entrega")) +
          ". Se algo estiver errado, me diga o que mudar."
        : summaryMessage,
      nextStep: canOrder
        ? "Mostre o resumo" + (fulfillment === "pickup" ? " e as instruções de retirada" : " e o endereço completo") + " ao cliente e só crie " +
          "o pedido (createOrder channel:muse ou loja-chat, " +
          "confirmed:true, requestId único) depois do \"sim\" " +
          "explícito dele."
        : "Resolva os avisos com o cliente e cote de novo antes de criar o pedido.",
    };
  }

  async function createOrder(input = {}, context = {}) {
    const slug = slugFromInput(input);
    const requestId = key(input.requestId, "Operação");
    const { storeUid, storefront } = await storefrontBySlug(slug);
    const now = clock();
    // Canais de conversa (Muse do cliente e chat da loja): origem
    // forçada e confirmação explícita após o resumo — sem
    // confirmed:true nada é criado. Canal desconhecido cai no link.
    const rawChannel = text(input.channel, 20).toLowerCase();
    const channel = ["muse", "loja-chat"].includes(rawChannel)
      ? rawChannel : "link";
    if (channel !== "link" && input.confirmed !== true) {
      throw new ShopError("failed-precondition",
        channel === "muse"
          ? "Confirme o resumo com o cliente antes de criar o pedido pelo Muse."
          : "Confirme o resumo antes de criar o pedido pelo chat da loja.",
        { needsConfirmation: true });
    }

    // Itens e cliente normalizados antes da idempotência: a impressão
    // digital decide se um requestId repetido é o mesmo pedido.
    const requestedItems = normalizeRequestedItems(input);
    const fulfillment = validFulfillment(input.fulfillment);
    const paymentMethod = validPaymentMethod(input.paymentMethod);
    const changeForCents = validChangeFor(input, paymentMethod);
    const installmentsInput = input.installments;
    const customerInput = input.customer || {};
    const customer = {
      name: text(customerInput.name, 120, true),
      phone: normalizePhone(customerInput.phone),
      // Retirada não pede endereço de entrega.
      street: text(customerInput.street, 160, fulfillment === "delivery"),
      number: text(customerInput.number, 40, fulfillment === "delivery"),
      complement: text(customerInput.complement, 120),
      reference: text(customerInput.reference, 160),
    };
    const neighborhood = fulfillment === "pickup" ? ""
      : text(input.neighborhood, 120, true);
    const notes = text(input.notes, 500);
    const couponCode = text(input.couponCode, 40).toUpperCase();
    const origin = channel !== "link" ? channel : validOrigin(input.origin);
    const scheduledFor = validScheduledFor(storefront, input.scheduledFor, now);
    const customerConsent = customers.parseConsent(input.customerConsent);
    // Endereço escolhido/nomeado no checkout/chat/Muse. lat/lng de GPS
    // são ignorados de propósito: só o endereço confirmado é guardado,
    // e só com o consentimento correspondente.
    const addressInput = {
      addressId: typeof input.addressId === "string"
        ? text(input.addressId, 64) : undefined,
      label: text(input.addressLabel, 30) || undefined,
      makePrimary: input.addressMakePrimary === true,
    };
    const loyaltyInput = loyaltyInputOf(input, customer.phone);
    // Resgatar benefício e revogar o consentimento que o sustenta no
    // mesmo pedido é contraditório: o cliente escolhe um caminho.
    fail(!(customerConsent?.explicit && !customerConsent.reuse &&
        (loyaltyInput.code ||
          (loyaltyInput.customerToken && loyaltyInput.useLoyalty))),
      "Para usar o benefício de fidelidade é preciso manter o " +
      "consentimento de guardar seus dados nesta loja. " +
      "Guarde o benefício ou ajuste no Meu perfil.",
      "failed-precondition");
    const fingerprint = sha256(JSON.stringify({
      slug, requestedItems, customer, neighborhood, couponCode, origin, channel, scheduledFor,
      selectedZone: fulfillment === "pickup" ? "" : text(input.selectedZone, 120),
      notes, customerConsent, addressInput,
      fulfillment, paymentMethod, installments: installmentsInput,
      changeForCents,
      // Token não entra (pode rotacionar no retry); código/uso sim.
      loyaltyCode: loyaltyInput.code, useLoyalty: loyaltyInput.useLoyalty,
      hasCustomerToken: Boolean(loyaltyInput.customerToken),
    }));
    const orderId = `shop_${sha256(`${storeUid}:${requestId}`).slice(0, 32)}`;
    const existing = await read(`shopOrders/${orderId}`);
    if (existing) {
      fail(existing.fingerprint === fingerprint,
        "Identificador reutilizado com outros dados.", "already-exists");
      const order = await lazyExpire(existing);
      const customerProfile = await customers.recordOrderCustomer({
        storeUid, slug, order, consentInput: customerConsent, channel,
        customerToken: input.customerToken, expressToken: input.expressToken,
        accountToken: input.accountToken,
        accountDeviceId: input.accountDeviceId, addressInput,
      });
      return {
        ...(await publicOrderView(order)),
        pix: order.status === "expired" || order.status === "rejected" ||
          (order.payment && order.payment.method !== "pix") ? null : order.pix,
        requestId, duplicated: true, customerProfile,
      };
    }

    fail(!await trialPaused(storeUid, storefront, now),
      "A loja aguarda a escolha do plano para receber novos pedidos.", "failed-precondition");
    if (scheduledFor) requireCommercialFeature(
      await commercialPlan(storeUid), "schedule",
      "Agendamento indisponível no plano atual da loja.");
    if (scheduledFor) {
      fail(storefront.paused !== true,
        "A loja pausou os pedidos no momento.", "failed-precondition");
      fail(!(Number(storefront.pauseUntil) > scheduledFor),
        "A loja estará pausada no horário escolhido.", "failed-precondition");
    } else {
      fail(storefront.paused !== true && !(Number(storefront.pauseUntil) > now),
        "A loja pausou os pedidos no momento.", "failed-precondition");
      fail(openNow(storefront, now), "A loja está fechada neste horário.", "failed-precondition");
    }
    const mp = await read(`shopMercadoPago/${storeUid}`);
    const manual = paymentMethod === "pix" && storefront[directPix];
    const mpActive = mpActiveOf(mp);
    if (paymentMethod === "pix") fail((manual?.version || "") === (input.pixVersion || ""),
      "O recebimento Pix mudou. Reabra a loja e confira o beneficiário.", "failed-precondition");
    if (paymentMethod === "debito") fail(debitOnline && mp?.debitReady && (input.installments == null || input.installments === 1),
      "Débito indisponível ou parcelado.", "failed-precondition");
    fail(manual || paymentMethod === "cash" || mpActive,
      "A loja ainda não conectou o Mercado Pago para receber " +
      "Pix/cartão automático.", "failed-precondition");
    if (cardOnline(paymentMethod)) {
      fail(mp.publicKey,
        "A loja ainda não informou a Public Key do Mercado Pago " +
        "para cartão online.", "failed-precondition");
    }

    // Preço sempre do catálogo no servidor (priceCart, mesma regra da
    // cotação); qualquer preço vindo do cliente é ignorado.
    const priced = await priceCart({
      storeUid, storefront, requestedItems, neighborhood,
      selectedZone: fulfillment === "pickup" ? "" : text(input.selectedZone, 120),
      couponCode, now, promoAt: scheduledFor || now,
      fulfillment, paymentMethod, installments: installmentsInput,
      changeForCents, loyaltyInput,
    });
    const { items, itemsTotalCents, promotionDiscountCents,
      promotionsApplied, coupon, discountCents,
      zone, deliveryFeeCents: feeCents, courierFeeCents,
      courierBaseFeeCents, courierExtraCents,
      deliveryDiscountCents, deliveryAdjustmentCents, deliveryDiscount,
      couponProductDiscountCents, couponDeliveryDiscountCents,
      loyalty: loyaltyApplied, loyaltyDiscountCents,
      loyaltyProductDiscountCents, loyaltyDeliveryDiscountCents,
      paymentFeeCents, storeFeeCostCents,
      totalCents } = priced;
    fail(input.expectedTotalCents === undefined || input.expectedTotalCents === totalCents,
      "O total mudou. Atualize a cotação e confira antes de confirmar.", "failed-precondition");
    fail(!loyaltyApplied?.pendingDelivery,
      "Informe o bairro para aplicar a entrega grátis da fidelidade.",
      "failed-precondition");
    fail(itemsTotalCents >= (storefront.minOrderCents || 0),
      "O pedido está abaixo do valor mínimo da loja.", "failed-precondition");
    validChangeFor({ changeForCents }, paymentMethod, totalCents);

    // Limite antifraude por telefone (e IP, quando a Function o informa).
    fail(await recentOrderCount(`shopPhoneOrders/${storeUid}/${sha256(customer.phone)}`, now) <
      PHONE_ORDERS_PER_HOUR,
      "Muitos pedidos em pouco tempo. Aguarde um pouco ou fale com a loja.", "resource-exhausted");
    const ip = typeof context.ip === "string" ? context.ip : "";
    if (ip) {
      fail(await recentOrderCount(`shopIpOrders/${sha256(ip)}`, now) < IP_ORDERS_PER_HOUR,
        "Muitos pedidos em pouco tempo. Aguarde um pouco.", "resource-exhausted");
    }

    // Código público curto derivado do pedido; índice reivindicado por
    // transação (colisão com outro pedido gera novo código com sal).
    const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let code = null;
    for (let attempt = 0; attempt < 5 && !code; attempt += 1) {
      const digest = sha256(`${orderId}:${attempt}`);
      const candidate = Array.from({ length: 8 },
        (_, index) => alphabet[parseInt(digest.slice(index * 2, index * 2 + 2), 16) % alphabet.length]).join("");
      const claim = await transact(`shopOrderCodes/${candidate}`,
        current => (current === null || current === orderId ? orderId : undefined));
      if (claim.value === orderId) code = candidate;
    }
    fail(code, "Não foi possível gerar o código do pedido. Tente novamente.", "internal");

    const txid = `EXP${code}`;
    let brCode = null;
    let pixCharge = null;
    if (manual) {
      brCode = buildPixBrCode({...manual,amountCents:totalCents,txid});
    } else if (paymentMethod === "pix") {
      try {
        pixCharge = await mercadoPago.createPixPayment(mp.accessToken, {
          orderId, code, amountCents: totalCents,
          storeName: storefront.name, customerName: customer.name,
          customerPhone: customer.phone,
          notificationUrl: mpNotificationUrl,
          expiresAt: scheduledFor
            ? Math.max(now + PAYMENT_WINDOW_MS,
                scheduledFor - Math.max(15, storefront.prepMinutes ?? 30) * 60000)
            : now + PAYMENT_WINDOW_MS,
        });
        brCode = pixCharge.brCode;
      } catch (error) {
        throw new ShopError("unavailable",
          "Não foi possível gerar o Pix automático agora. " +
          "Tente de novo em instantes.");
      }
    }
    const onDeliveryPayment = paymentMethod === "cash";
    const payment = {
      method: paymentMethod, label: manual ? "Pix direto à loja" : PAYMENT_METHODS[paymentMethod],
      returnPricing: priced.returnPricing,
      feeCents: paymentFeeCents,
      processingFeeCents: priced.processingFeeCents,
      storeFeeCostCents,
      feePayer: priced.paymentEntry.feePayer,
      feePercentBps: priced.paymentEntry.feePercentBps,
      installmentFeePercentBps:
        priced.paymentEntry.installmentFeePercentBps || 0,
      processingRateBps: priced.processingRateBps,
      feeFixedCents: priced.paymentEntry.feeFixedCents,
      releaseDays: priced.paymentEntry.releaseDays,
      installments: priced.installments,
      maxInstallments: priced.paymentEntry.maxInstallments || 1,
      feeText: paymentFeeText(
        priced.paymentEntry, paymentMethod, priced.installments),
      changeForCents,
      changeCents: changeForCents ? changeForCents - totalCents : 0,
      collectBy: onDeliveryPayment
        ? (fulfillment === "pickup" ? "store" : "courier")
        : manual ? "store" : "mercadopago",
      provider: manual ? "manual" : onDeliveryPayment ? null : "mercadopago",
      automatic: !manual && !onDeliveryPayment,
      collectAmountCents: onDeliveryPayment ? totalCents : 0,
      status: onDeliveryPayment ? "pending_on_delivery" : "pending",
    };
    const order = {
      productCost:priced.productCost,
      ...(storefront.loyalty?.enabled && storefront.loyalty.benefitType === "cashback"
        ? {cashbackRate:storefront.loyalty.value} : {}),
      customerLinkVersion: 1,
      id: orderId, code, storeUid, slug, storeName: storefront.name,
      cityId: storefront.cityId || City.PILOT,
      items, itemsTotalCents, promotionDiscountCents, promotionsApplied,
      discountCents,
      coupon: coupon ? { id: coupon.id, code: coupon.code, discountCents,
        scope: coupon.scope || "products", firstOrderOnly: coupon.firstOrderOnly === true } : null,
      couponProductDiscountCents, couponDeliveryDiscountCents,
      // Fidelidade: fotografia do benefício + desconto bancado pela
      // loja, separado do cupom. customerId liga ao ledger (sem dado
      // pessoal novo no pedido além do cliente já informado).
      loyalty: loyaltyApplied?.applied ? loyaltyApplied : null,
      loyaltyDiscountCents: loyaltyApplied?.applied
        ? loyaltyDiscountCents : 0,
      loyaltyProductDiscountCents: loyaltyApplied?.applied
        ? loyaltyProductDiscountCents : 0,
      loyaltyDeliveryDiscountCents: loyaltyApplied?.applied
        ? loyaltyDeliveryDiscountCents : 0,
      // deliveryFeeCents = cliente (com desconto da loja);
      // courierFeeCents = valor cheio que o motoboy vê e recebe.
      deliveryFeeCents: feeCents, courierFeeCents,
      courierBaseFeeCents, courierExtraCents,
      deliveryDiscountCents, deliveryAdjustmentCents,
      deliveryDiscount, totalCents,
      fulfillment,
      pickupInstructions: fulfillment === "pickup"
        ? pickupOf(storefront).instructions : "",
      pickupMinutes: fulfillment === "pickup" ? pickupOf(storefront).minutes : null,
      payment, paymentFeeCents,
      zone, neighborhood, customer, notes, origin, channel, scheduledFor, prepMinutes: storefront.prepMinutes ?? 30,
      // Dinheiro nasce confirmado (paga na entrega/retirada);
      // Pix/cartão online aguardam pagamento automático.
      status: onDeliveryPayment ? "confirmed" : "awaiting_payment",
      confirmedAt: onDeliveryPayment ? now : null,
      pixStatus: onDeliveryPayment ? "on_delivery" : "pending",
      pix: manual ? {brCode,receiverName:manual.receiverName,txid,amountCents:totalCents,provider:"manual",version:manual.version}
        : paymentMethod === "pix"
        ? { brCode, receiverName: storefront.name,
            txid, amountCents: totalCents, provider: "mercadopago",
            paymentId: pixCharge.paymentId,
            ticketUrl: pixCharge.ticketUrl, mpStatus: pixCharge.status }
        : null,
      card: cardOnline(paymentMethod)
        ? { provider: "mercadopago", publicKey: mp.publicKey,
            installments: priced.installments,
            amountCents: totalCents, status: "awaiting_card" }
        : null,
      requestId, fingerprint, deliveryOrderId: null,
      createdAt: now, updatedAt: now,
      // Agendado: Pix pode ser pago até perto do preparo, sem expirar em 30 min.
      expiresAt: onDeliveryPayment ? null
        : scheduledFor
          ? Math.max(now + PAYMENT_WINDOW_MS,
              scheduledFor - Math.max(15, storefront.prepMinutes ?? 30) * 60000)
          : now + PAYMENT_WINDOW_MS,
    };
    if (priced.tracksStock) {
      const token = crypto.randomBytes(16).toString("hex");
      if (await stock.reserve(order, token)) order.stockToken = token;
    }
    const phonePath = `shopPhoneOrders/${storeUid}/${sha256(customer.phone)}`;
    let created, claimed = false, firstReserved = false;
    const undoFirst = async () => {
      if (firstReserved) await transact(phonePath, history => {
        if (history?.[orderId] !== now) return undefined;
        delete history[orderId];
        return Object.keys(history).length ? history : null;
      });
    };
    try {
      // O índice de pedidos é por loja e telefone normalizado. Só uma
      // tentativa pode reservar o primeiro pedido, inclusive entre cupons.
      if (coupon?.firstOrderOnly) {
        const reserve = await transact(phonePath, history => {
          if (Object.keys(history || {}).length) return undefined;
          return {[orderId]:now};
        });
        firstReserved = reserve.committed && reserve.value?.[orderId] === now;
        fail(firstReserved,"Cupom indisponível para este pedido. Remova o cupom para continuar.");
      }
      // Benefício de uso único: consome ligado a este pedido antes de
      // gravar (corrida entre dois pedidos: um ganha, o outro recebe
      // erro claro sem criar pedido). Retry do mesmo pedido é
      // idempotente no claim.
      if (order.loyalty) {
        await loyalty.claimBenefit({
          storeUid, customerId: order.loyalty.customerId,
          benefitId: order.loyalty.benefitId, orderId, orderCode: code,
          discountCents: order.loyaltyDiscountCents,
        });
        claimed = true;
      }
      // Idempotência: o id determinístico + transação fazem um retry com o
      // mesmo requestId devolver o mesmo pedido, sem duplicar.
      if (manual) fail((await activePix(storeUid))?.version === manual.version,
        "A chave Pix mudou. Atualize a loja antes de pagar.", "failed-precondition");
      created = await transact(`shopOrders/${orderId}`,
        current => (current === null ? order : undefined));
    } catch (error) {
      // Se a resposta da transação se perdeu, não devolver uma venda gravada.
      const stored = await read(`shopOrders/${orderId}`);
      if (!stored) {
        await undoFirst();
        if (order.stockToken) await stock.finish(storeUid, orderId, order.stockToken, true);
        if (claimed) await loyalty.releaseBenefit(order).catch(() => {});
      }
      throw error;
    }
    const saved = created.value || await read(`shopOrders/${orderId}`);
    fail(saved, "Não foi possível registrar o pedido. Tente novamente.", "internal");
    if (order.stockToken && saved.stockToken !== order.stockToken)
      await stock.finish(storeUid,orderId,order.stockToken,true);
    fail(saved.fingerprint === fingerprint,
      "Identificador reutilizado com outros dados.", "already-exists");
    // Limite de usos das promoções aplicadas: reivindica na criação;
    // se alguma esgotou entre a validação e aqui, desfaz as demais e
    // cancela o pedido sem cobrar nada (pagamento ainda não foi feito).
    const claimedPromotionIds = [];
    const rollbackPromotions = async () => {
      for (const promoId of claimedPromotionIds.splice(0)) {
        await transact(`shopPromotions/${storeUid}/${promoId}`, current =>
          current ? { ...current,
            usedCount: Math.max(0, (current.usedCount || 0) - 1),
            updatedAt: now } : undefined);
      }
    };
    const rejectForLimit = async message => {
      await rollbackPromotions();
      await undoFirst();
      if (order.loyalty) await loyalty.releaseBenefit(order).catch(() => {});
      await transact(`shopOrders/${orderId}`, current =>
        current && ["awaiting_payment", "confirmed"].includes(current.status)
          ? { ...current, status: "rejected", pixStatus: "rejected",
              rejectReason: message, expiresAt: null, updatedAt: now }
          : undefined);
      if (order.stockToken) await stock.settle(await read(`shopOrders/${orderId}`));
      throw new ShopError("failed-precondition", message);
    };
    if (created.committed && promotionsApplied.length) {
      for (const applied of promotionsApplied) {
        const claim = await transact(
          `shopPromotions/${storeUid}/${applied.id}`, current => {
            if (!current) return undefined;
            if (current.maxUses &&
                (current.usedCount || 0) >= current.maxUses) return undefined;
            return { ...current, usedCount: (current.usedCount || 0) + 1,
              updatedAt: now };
          });
        if (!claim.committed) {
          await rejectForLimit(
            "Uma promoção deste pedido atingiu o limite de usos. " +
            "Confira a sacola e tente de novo.");
        }
        claimedPromotionIds.push(applied.id);
      }
    }
    if (coupon && created.committed) {
      const claim = await transact(`shopCoupons/${storeUid}/${coupon.id}`, current => {
        if (!current || !!current.firstOrderOnly !== !!coupon.firstOrderOnly) return undefined;
        if (current.maxUses && (current.usedCount || 0) >= current.maxUses) return undefined;
        return { ...current, usedCount: (current.usedCount || 0) + 1, updatedAt: now };
      });
      if (!claim.committed) {
        // Limite atingido entre a validação e a criação: cancela o pedido
        // recém-criado sem cobrar nada (pagamento ainda não foi feito) e
        // devolve os usos das promoções reivindicados acima.
        await rejectForLimit(
          "Este cupom atingiu o limite de usos. Faça o pedido sem o cupom.");
      }
    }
    const indexes = {
      [`shopOrderCodes/${saved.code}`]: orderId,
      ...(saved.pix?.paymentId
        ? { [`shopMercadoPagoPayments/${saved.pix.paymentId}`]: orderId } : {}),
      [`shopPhoneOrders/${storeUid}/${sha256(customer.phone)}/${orderId}`]: now,
    };
    if (ip) indexes[`shopIpOrders/${sha256(ip)}/${orderId}`] = now;
    await db.ref().update(indexes);
    const finalOrder = await lazyExpire(saved);
    const customerProfile = await customers.recordOrderCustomer({
      storeUid, slug, order: finalOrder, consentInput: customerConsent, channel,
      customerToken: input.customerToken, expressToken: input.expressToken,
      accountToken: input.accountToken,
      accountDeviceId: input.accountDeviceId, addressInput,
    });
    return {
      ...(await publicOrderView(finalOrder)),
      pix: finalOrder.payment?.method === "pix" ? finalOrder.pix : null,
      requestId, duplicated: !created.committed,
      customerProfile,
    };
  }

  // --- Ações do lojista (autenticado, loja aprovada, só a própria loja) ---

  function maskPixKey(pixKey) {
    if (!pixKey) return "";
    if (pixKey.includes("@")) {
      const [user, domain] = pixKey.split("@");
      return `${user.slice(0, 1)}***@${domain}`;
    }
    return `***${pixKey.slice(-4)}`;
  }

  async function shopPushStatus(auth, input = {}) {
    const {uid} = await approvedStore(auth);
    const id = input.subscriptionId;
    fail(typeof id === "string" && /^[a-f0-9]{64}$/.test(id), "Cadastro inválido.", "invalid-argument");
    const device = key(input.deviceId, "Aparelho");
    const [registration, enabled, newOrders] = await Promise.all([
      read(`pushSubscriptions/${uid}/${id}`), read(`pushPreferences/${uid}/enabled`),
      read(`storefronts/${uid}/settings/notifyNewOrder`),
    ]);
    return {registered:registration?.deviceId === device, enabled:enabled !== false, newOrders:newOrders !== false};
  }

  async function myStore(auth) {
    const { uid, profile } = await approvedStore(auth);
    const now = clock();
    const [storefront, legacyPix, catalog, coupons, promotionsNode, mp] = await Promise.all([
      read(`storefronts/${uid}`), read(`storefrontPix/${uid}`), read(`catalogs/${uid}`),
      read(`shopCoupons/${uid}`), read(`shopPromotions/${uid}`),
      read(`shopMercadoPago/${uid}`),
    ]);
    const direct = await activePix(uid);
    const pix = direct || legacyPix;
    if (storefront) storefront[directPix] = direct;
    const effective = Promotions.effectivePromotions(promotionsNode, now);
    const { rates, config } = await ratesFor(
      storefront?.cityId || City.cityForProfile(profile), now);
    return {
      photoLimit: (await commercialPlan(uid))?.photos || null,
      loyalty: loyalty.publicConfig(storefront),
      highlights: await benefits(uid),
      boostOffer: await boostOffer(),
      boost: await read(`shopBoosts/${uid}`),
      campaign: await read(`shopDeliveryCampaigns/${uid}`),
      loyaltyUsage: await loyalty.usageStats(uid),
      rating: await reviews.publicSummary(uid),
      coupons: Object.entries(coupons || {})
        .map(([id, coupon]) => ({ id, ...coupon }))
        .sort((a, b) => a.code.localeCompare(b.code)),
      promotions: Object.entries(promotionsNode || {})
        .map(([id, promo]) => Promotions.promotionView(
          { id, ...promo }, catalog, { owner: true }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      combos: effective.filter(promo => promo.type === "combo")
        .map(promo => Promotions.promotionView(promo, catalog))
        .filter(combo => combo.available),
      zones: zonesView(Object.keys(rates.zones || {}), rates, config, now),
      storefront: storefront ? { storeUid: uid, ...storefront,
        loyalty: loyalty.publicConfig(storefront),
        pickup: pickupOf(storefront),
        paymentConfig: paymentConfigOf(storefront),
        paymentMethods: availableMethods(storefront, mp),
      } : null,
      mercadoPago: {...mpView(mp),debitOnline},
      pix: { configured: Boolean(direct), securityReady: !!imageOptions.pixSecurity, automaticOnly: false,
        legacyConfigured: Boolean(pix?.key),
        keyMasked: pix?.key ? maskPixKey(pix.key) : "",
        receiverName: pix?.receiverName || "", city: pix?.city || "",
        updatedAt: pix?.updatedAt || null },
      ...catalogView(catalog, false, effective),
    };
  }

  async function saveStore(auth, input = {}) {
    const { uid, profile } = await approvedStore(auth);
    const now = clock();
    const existing = await read(`storefronts/${uid}`);
    if (input.spotlight === true && !existing?.spotlight)
      fail((await benefits(uid)).rotate, "O destaque rotativo requer Premium.");
    // Valida TUDO antes de reivindicar o slug: erro de formulário não
    // deixa endereço órfão reservado.
    const name = text(input.name ?? existing?.name, 80, true);
    const slug = validSlug(input.slug ?? existing?.slug ?? slugify(name));
    const { rates } = await ratesFor(existing?.cityId || City.cityForProfile(profile), now);
    // Áreas explícitas (aba Entrega) são validadas; sem areas no save,
    // mantém as atuais descartando zona que saiu da tabela — ela não
    // pode bloquear salvar Horários/Loja/Configurações.
    const areasExplicit = input.areas !== undefined;
    const areasInput = areasExplicit ? input.areas
      : (existing?.areas ?? [Tariffs.SEDE]);
    fail(Array.isArray(areasInput) && areasInput.length >= 1 && areasInput.length <= 50,
      "Escolha as regiões de entrega da loja.", "invalid-argument");
    let areas = [...new Set(areasInput.map(area => text(area, 120, true)))];
    if (areasExplicit) {
      for (const area of areas) {
        fail(Object.hasOwn(rates.zones || {}, area),
          `Região sem tarifa vigente: ${area}`, "invalid-argument");
      }
    } else {
      areas = areas.filter(area => Object.hasOwn(rates.zones || {}, area));
      if (!areas.length) areas = [Tariffs.SEDE];
    }
    const validPhone = (value, label) => {
      const digits = String(value ?? "").replace(/\D/g, "");
      const local = digits.length > 11 && digits.startsWith("55")
        ? digits.slice(2) : digits;
      fail(!local || /^[1-9]\d9?\d{8}$/.test(local),
        `${label} da loja inválido.`, "invalid-argument");
      return local;
    };
    const whatsappDigits = validPhone(input.whatsapp ?? existing?.whatsapp, "WhatsApp");
    const phoneDigits = validPhone(input.phone ?? existing?.phone, "Telefone");
    const pauseUntil = input.pauseUntil !== undefined ? input.pauseUntil
      : (existing?.pauseUntil ?? null);
    fail(pauseUntil === null || (Number.isSafeInteger(pauseUntil) &&
      pauseUntil > 0 && pauseUntil < now + 7 * 86400000),
      "Pausa temporária inválida.", "invalid-argument");
    const settingsIn = input.settings ?? {};
    fail(settingsIn && typeof settingsIn === "object" && !Array.isArray(settingsIn),
      "Configurações inválidas.", "invalid-argument");
    let orderMinutes;
    if (settingsIn.orderMinutes !== undefined) {
      orderMinutes = {};
      for (const name of ["reminder", "urgent", "prepWarning", "ready", "offer", "returns"]) {
        orderMinutes[name] = intIn(settingsIn.orderMinutes?.[name], 1, 240, "Tempo do alerta");
      }
      fail(orderMinutes.urgent >= orderMinutes.reminder, "Confira os tempos de alerta.", "invalid-argument");
    }
    fail(debitOnline || input.paymentConfig?.debito?.enabled !== true, "Débito em homologação.", "failed-precondition");
    const accent = input.accent ?? existing?.accent ?? "";
    fail(["","berry","ocean","forest","plum","coffee"].includes(accent),
      "Escolha uma cor da paleta da loja.", "invalid-argument");
    const editable = {
      accent,
      spotlight: input.spotlight === undefined ? existing?.spotlight === true : input.spotlight === true,
      slug, name,
      description: text(input.description ?? existing?.description, 300),
      category: text(input.category ?? existing?.category, 80),
      coverUrl: httpsUrl(input.coverUrl ?? existing?.coverUrl, "Capa"),
      pickupAddress: text(input.pickupAddress ?? existing?.pickupAddress, 240),
      phone: phoneDigits,
      pauseUntil,
      logoUrl: httpsUrl(input.logoUrl ?? existing?.logoUrl, "Logo"),
      whatsapp: whatsappDigits,
      hours: input.hours !== undefined ? validHours(input.hours) : (existing?.hours || null),
      prepMinutes: input.prepMinutes !== undefined
        ? intIn(input.prepMinutes, 0, 240, "Tempo de preparo")
        : (existing?.prepMinutes ?? 30),
      minOrderCents: input.minOrderCents !== undefined
        ? intIn(input.minOrderCents, 0, MAX_TOTAL_CENTS, "Pedido mínimo")
        : (existing?.minOrderCents || 0),
      deliveryDiscount: input.deliveryDiscount !== undefined
        ? validDeliveryDiscount(input.deliveryDiscount)
        : deliveryDiscountOf(existing),
      pickup: input.pickup !== undefined
        ? validPickupConfig(input.pickup) : pickupOf(existing),
      paymentConfig: input.paymentConfig !== undefined
        ? validPaymentConfig(input.paymentConfig)
        : paymentConfigOf(existing),
      loyalty: input.loyalty !== undefined
        ? loyalty.validConfig(input.loyalty, existing?.loyalty, now)
        : loyalty.loyaltyOf(existing),
      areas,
      areasConfigured: areasExplicit ? true : existing?.areasConfigured === true,
      schedulingEnabled: input.schedulingEnabled !== undefined
        ? input.schedulingEnabled !== false
        : existing?.schedulingEnabled !== false,
      scheduleLeadMinutes: input.scheduleLeadMinutes !== undefined
        ? intIn(input.scheduleLeadMinutes, 15, 1440, "Antecedência do agendamento")
        : (existing?.scheduleLeadMinutes ?? 60),
      scheduleMaxDays: input.scheduleMaxDays !== undefined
        ? intIn(input.scheduleMaxDays, 1, 30, "Janela do agendamento")
        : (existing?.scheduleMaxDays ?? 7),
    };
    // Gating de configuração: só barra ativar/alterar recurso fora do
    // plano. Desligar, limpar e salvar sem mudar a configuração legada
    // continuam permitidos; leitura e pedidos em andamento não são afetados.
    {
      const plan = await commercialPlan(uid);
      const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
      if (editable.schedulingEnabled &&
          (existing?.schedulingEnabled === false ||
           editable.scheduleLeadMinutes !== (existing?.scheduleLeadMinutes ?? 60) ||
           editable.scheduleMaxDays !== (existing?.scheduleMaxDays ?? 7)))
        requireCommercialFeature(plan, "schedule",
          "Seu plano não inclui agendamento de pedidos.");
      if (editable.deliveryDiscount.type !== "none" &&
          !same(editable.deliveryDiscount, deliveryDiscountOf(existing)))
        requireCommercialFeature(plan, "freight",
          "Seu plano não inclui regras de frete grátis.");
      const loyaltyFields = cfg => cfg && ({enabled:cfg.enabled,
        ordersRequired:cfg.ordersRequired, benefitType:cfg.benefitType,
        value:cfg.value, giftDescription:cfg.giftDescription,
        benefitValidityDays:cfg.benefitValidityDays,
        minOrderCents:cfg.minOrderCents});
      if (editable.loyalty.enabled &&
          !same(loyaltyFields(editable.loyalty),
            loyaltyFields(loyalty.loyaltyOf(existing))))
        requireCommercialFeature(plan, "loyalty",
          "Seu plano não inclui fidelidade.");
      if (editable.accent && editable.accent !== (existing?.accent || ""))
        requireCommercialFeature(plan, "colors",
          "Seu plano não inclui cores personalizadas.");
    }
    const claim = await transact(`shopSlugs/${slug}`,
      current => (current === null || current === uid ? uid : undefined));
    fail(claim.value === uid, "Este endereço de loja já está em uso. Escolha outro.",
      "already-exists");
    try {
      // Transação sobre o valor atual: aprovação/bloqueio/pausa do admin
      // e logo/capa recém-enviados nunca são desfeitos por um formulário
      // aberto antes (campo igual ao snapshot antigo = não foi editado,
      // mantém o valor atual do servidor).
      const { value } = await transact(`storefronts/${uid}`, current => {
        const base = current || {};
        const merged = { ...base, ...editable };
        for (const field of Object.keys(editable)) {
          if (current && JSON.stringify(editable[field]) ===
              JSON.stringify(existing?.[field] ?? null) &&
              JSON.stringify(current[field] ?? null) !==
              JSON.stringify(editable[field])) {
            merged[field] = current[field] ?? null;
          }
        }
        merged.settings = {
          ...((orderMinutes || base.settings?.orderMinutes)
            ? { orderMinutes: orderMinutes || base.settings.orderMinutes } : {}),
          notifyNewOrder: settingsIn.notifyNewOrder !== undefined
            ? settingsIn.notifyNewOrder !== false
            : base.settings?.notifyNewOrder !== false,
          notifyPix: settingsIn.notifyPix !== undefined
            ? settingsIn.notifyPix !== false
            : base.settings?.notifyPix !== false,
          notifyDelivery: settingsIn.notifyDelivery !== undefined
            ? settingsIn.notifyDelivery !== false
            : base.settings?.notifyDelivery !== false,
          soundAlert: settingsIn.soundAlert !== undefined
            ? settingsIn.soundAlert !== false
            : base.settings?.soundAlert !== false,
        };
        merged.logoPath = base.logoPath || null;
        merged.coverPath = base.coverPath || null;
        merged.paused = base.paused === true;
        merged.cityId = base.cityId || City.cityForProfile(profile);
        merged.city = base.city || text(profile.city, 120) || "Aracruz";
        // Aprovação é do administrador; lojista nunca se aprova salvando.
        merged.approvalStatus = base.approvalStatus || "pending";
        merged.createdAt = base.createdAt || now;
        merged.updatedAt = now;
        return merged;
      });
      fail(value, "Não foi possível salvar a loja. Tente novamente.", "internal");
      if (existing?.slug && existing.slug !== slug) {
        await transact(`shopSlugs/${existing.slug}`,
          current => (current === uid ? null : undefined));
        if (imageOptions.commercialPlans) {
          await require("./shop-trial").aliasSlug({ transact, uid, slug });
        }
      }
    } catch (error) {
      // Não deixa slug novo órfão se a gravação falhar.
      if (existing?.slug !== slug) {
        await transact(`shopSlugs/${slug}`,
          current => (current === uid ? null : undefined)).catch(() => {});
      }
      throw error;
    }
    return myStore(auth);
  }

  function requireAdmin(auth) {
    fail(auth?.uid && auth.token?.admin === true,
      "Acesso de administrador necessário.", "permission-denied");
  }

  // Fila de aprovação para o administrador decidir na tela (antes só
  // existia approveStore sem nenhuma tela chamando). Só admin; devolve
  // identificação, prontidão e contato para o admin gerenciar; chave
  // Pix só mascarada, nunca completa.
  async function listStoreApprovals(auth, input = {}) {
    requireAdmin(auth);
    const wanted = Array.isArray(input.approvalStatuses) && input.approvalStatuses.length
      ? input.approvalStatuses : ["pending", "blocked"];
    for (const status of wanted) {
      fail(["pending", "blocked", "approved"].includes(status),
        "Situação de aprovação inválida.", "invalid-argument");
    }
    const storefronts = await read("storefronts") || {};
    const ratingSummaries = await read("shopRatingSummaries") || {};
    const priority = store => store.approvalStatus === "blocked" ? 2 : store.approvalStatus === "approved" ? 1 : 0;
    const queue = Object.entries(storefronts)
      .filter(([, storefront]) => storefront &&
        wanted.includes(storefront.approvalStatus || "pending"))
      .sort((a, b) =>
        priority(a[1]) - priority(b[1]) ||
        (a[1].createdAt || 0) - (b[1].createdAt || 0) ||
        a[0].localeCompare(b[0], "en"));
    const start = input.after == null ? 0 : queue.findIndex(([id]) => id === input.after) + 1;
    fail(input.after == null || start > 0, "A fila mudou. Atualize as lojas.");
    const entries = queue.slice(start, start + 100);
    const next = start + entries.length < queue.length ? entries[entries.length - 1][0] : null;
    const stores = await Promise.all(entries.map(async ([storeUid, storefront]) => {
      const [catalog, pix, mp] = await Promise.all([
        read(`catalogs/${storeUid}`), read(`storefrontPix/${storeUid}`),
        read(`shopMercadoPago/${storeUid}`),
      ]);
      return {
        storeUid,
        boost: await read(`shopBoosts/${storeUid}`),
        name: storefront.name || "",
        slug: storefront.slug || "",
        city: storefront.city || "",
        category: storefront.category || "",
        approvalStatus: storefront.approvalStatus || "pending",
        commercialTrialReview: storefront.commercialTrialReview || null,
        createdAt: storefront.createdAt || null,
        updatedAt: storefront.updatedAt || null,
        productCount: Object.keys(catalog?.products || {}).length,
        paused: storefront.paused === true ||
          Number(storefront.pauseUntil) > clock(),
        whatsapp: storefront.whatsapp || "",
        pickupAddress: storefront.pickupAddress || "",
        pixReceiverName: pix?.receiverName || "",
        pixKeyMasked: pix?.key ? maskPixKey(pix.key) : "",
        rating: reviews.summaryView(ratingSummaries[storeUid]),
        areasCount: Array.isArray(storefront.areas) ? storefront.areas.length : 0,
        pixConfigured: mpActiveOf(mp),
        mercadoPagoConnected: Boolean(mp?.accessToken),
        cardReady: mpActiveOf(mp) && Boolean(mp?.publicKey),
        hoursConfigured: Boolean(storefront.hours &&
          Object.keys(storefront.hours).length),
      };
    }));
    const summary = { approved: 0, blocked: 0, pending: 0, paused: 0, cities: {} };
    const cities = new Map();
    for (const st of Object.values(storefronts).filter(Boolean)) {
      const status = st.approvalStatus || "pending";
      if (["approved", "blocked", "pending"].includes(status)) summary[status]++;
      if (status !== "approved") continue;
      if (st.paused || Number(st.pauseUntil) > clock()) summary.paused++;
      const city = st.city || (st.cityId === City.PILOT ? "Aracruz" : st.cityId || "Sem cidade");
      cities.set(city, (cities.get(city) || 0) + 1);
    }
    summary.cities = Object.fromEntries(cities);
    return { stores, summary, next };
  }

  // Consulta explícita por estabelecimento com o índice storeUid existente.
  async function adminStoreSales(auth, input = {}) {
    requireAdmin(auth);
    const uid = key(input.storeUid, "Loja");
    const now = clock();
    const period = 30 * 86400000;
    const since = now - period;
    const snapshot = await db.ref("shopOrders").orderByChild("storeUid").equalTo(uid).once("value");
    const totals = { orders: 0, accepted: 0, pickup: 0, delivery: 0, grossCents: 0 };
    const ops = { at: now, previousGross: 0, measured: 0, late: 0, overdue: 0,
      waiting: 0, expired: 0, reportedExpired: 0, pendingPix: 0,
      cardRejected: 0, readyDelivery: 0, dispatched: 0 };
    for (const order of Object.values(snapshot.val() || {})) {
      if (order.storeUid !== uid || !Number.isFinite(order.createdAt) ||
          order.createdAt < since - period || order.createdAt > now) continue;
      const accepted = ["confirmed", "preparing", "ready", "dispatched", "completed"].includes(order.status);
      if (order.createdAt < since) {
        if (accepted) ops.previousGross += order.totalCents || 0;
        continue;
      }
      totals.orders++;
      if (order.status === "awaiting_payment" && order.payment?.status === "rejected_attempt") ops.cardRejected++;
      if (order.fulfillment !== "pickup") {
        if (order.status === "ready") ops.readyDelivery++;
        if (order.status === "dispatched") ops.dispatched++;
      }
      if (order.status === "expired" && order.pixStatus === "expired") {
        if (order.pixReportedAt) ops.reportedExpired++;
        else ops.expired++;
      }
      if (order.status === "awaiting_confirmation" && order.pixReportedAt &&
          now - order.pixReportedAt >= 300000) ops.pendingPix++;
      if (!accepted) continue;
      const minutes = order.prepMinutes;
      if (order.status === "confirmed") {
        const lead = order.scheduledFor ? order.scheduledFor - (minutes ?? 30) * 60000 : 0;
        if (now - Math.max(lead, order.confirmedAt || order.createdAt) >= 300000) ops.waiting++;
      }
      const start = order.preparingAt;
      if (minutes > 0 && start >= order.createdAt && start <= now) {
        const deadline = start + minutes * 60000;
        if (order.readyAt >= start && order.readyAt <= now) {
          ops.measured++;
          if (order.readyAt > deadline) ops.late++;
        } else if (order.status === "preparing" && now > deadline) ops.overdue++;
      }
      totals.accepted++;
      totals.grossCents += order.totalCents || 0;
      if (order.fulfillment === "pickup") totals.pickup++;
      else totals.delivery++;
    }
    return input.operations === true ? { ...totals, ops } : totals;
  }

  async function approveStore(auth, input = {}) {
    requireAdmin(auth);
    const storeUid = key(input.storeUid, "Loja");
    fail(["approved", "blocked", "pending"].includes(input.approvalStatus),
      "Situação de aprovação inválida.", "invalid-argument");
    const now = clock();
    // Um teste por estabelecimento: a aprovação concede ou restaura o
    // período original registrado (shop-trial.js). Contrato vigente,
    // Fundador e isenção são preservados sem novo período.
    let claimed = null;
    if (imageOptions.commercialPlans && input.approvalStatus === "approved" &&
        !(await read(`shopSubscriptions/stores/${storeUid}`))) {
      const [storefront, profile, plan] = await Promise.all([
        read(`storefronts/${storeUid}`), read(`profiles/stores/${storeUid}`),
        read("shopSubscriptions/plans/profissional"),
      ]);
      fail(storefront, "Loja própria não encontrada.", "not-found");
      claimed = await require("./shop-trial").claimTrial({
        transact, now, uid: storeUid, profile, storefront,
        plan: plan || require("./shop-subscriptions").defaults.profissional,
        legacyReviewed: Boolean(storefront.reviewedAt && !storefront.commercialTrial),
      });
    }
    const { value } = await transact(`storefronts/${storeUid}`, current => {
      fail(current, "Loja própria não encontrada.", "not-found");
      const next = { ...current, approvalStatus: input.approvalStatus,
        reviewedBy: auth.uid, reviewedAt: now, updatedAt: now };
      if (claimed?.trial) next.commercialTrial = claimed.trial;
      if (claimed) next.commercialTrialReview = claimed.review;
      return next;
    });
    if (claimed?.review) {
      await require("./shop-trial-review").createTrialReview({
        read, transact, requireAdmin, key, text, fail, clock,
        defaults: require("./shop-subscriptions").defaults,
      }).ensureReview(storeUid, claimed, now);
    }
    fail(value, "Loja própria não encontrada.", "not-found");
    return { storeUid, approvalStatus: value.approvalStatus };
  }

  // Gestão do administrador: pausar/reabrir qualquer loja sem mexer na
  // aprovação (ex.: problema operacional). Só claim admin.
  async function adminSetStorePaused(auth, input = {}) {
    requireAdmin(auth);
    const storeUid = key(input.storeUid, "Loja");
    fail(typeof input.paused === "boolean",
      "Informe se a loja está pausada.", "invalid-argument");
    const now = clock();
    const { value } = await transact(`storefronts/${storeUid}`, current => {
      fail(current, "Loja própria não encontrada.", "not-found");
      return { ...current, paused: input.paused,
        pauseUntil: input.paused ? (current.pauseUntil || null) : null,
        pausedAt: input.paused ? now : null,
        pausedBy: input.paused ? auth.uid : null, updatedAt: now };
    });
    fail(value, "Loja própria não encontrada.", "not-found");
    return { storeUid, paused: value.paused === true };
  }

  function validPixKey(raw) {
    const value = text(raw, 77, true);
    const digits = value.replace(/\D/g, "");
    const checksum = (nums, weights) => {
      const sum = weights.reduce((acc, w, i) => acc + nums[i] * w, 0);
      const rest = (sum * 10) % 11;
      return rest === 10 ? 0 : rest;
    };
    // E-mail
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return value.toLowerCase();
    // Chave aleatória (EVP/UUID)
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
      return value.toLowerCase();
    }
    // Telefone: +55 DDD número
    if (/^\+?55\d{10,11}$/.test(value.replace(/[()\- ]/g, "")) &&
        /^[1-9]\d9?\d{8}$/.test(digits.slice(2))) return `+${digits}`;
    // CPF com dígito verificador
    if (/^\d{11}$/.test(digits) && !/^(\d)\1{10}$/.test(digits)) {
      const nums = digits.split("").map(Number);
      if (checksum(nums, [10,9,8,7,6,5,4,3,2]) === nums[9] &&
          checksum(nums, [11,10,9,8,7,6,5,4,3,2]) === nums[10]) return digits;
    }
    // CNPJ com dígito verificador
    if (/^\d{14}$/.test(digits) && !/^(\d)\1{13}$/.test(digits)) {
      const nums = digits.split("").map(Number);
      const digit = (slice, start) => {
        let weight = start, sum = 0;
        for (const n of slice) { sum += n * weight; weight = weight === 2 ? 9 : weight - 1; }
        const rest = sum % 11;
        return rest < 2 ? 0 : 11 - rest;
      };
      if (digit(nums.slice(0, 12), 5) === nums[12] &&
          digit(nums.slice(0, 13), 6) === nums[13]) return digits;
    }
    fail(false,
      "Chave Pix inválida. Confira se é e-mail, telefone com +55, CPF, CNPJ ou chave aleatória.",
      "invalid-argument");
  }

  async function savePix(auth) {
    await approvedStore(auth);
    throw new ShopError("failed-precondition",
      "Pix manual foi removido. Conecte o Mercado Pago para Pix e " +
      "cartão automáticos.");
  }

  async function setPaused(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    fail(typeof input.paused === "boolean", "Informe se a loja está pausada.", "invalid-argument");
    const now = clock();
    const { value } = await transact(`storefronts/${uid}`, current => {
      fail(current, "Monte sua loja antes de pausar os pedidos.", "not-found");
      return { ...current, paused: input.paused,
        pausedAt: input.paused ? now : null, updatedAt: now };
    });
    fail(value, "Monte sua loja antes de pausar os pedidos.", "not-found");
    return { paused: value.paused === true };
  }

  async function saveCategory(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const catalog = await read(`catalogs/${uid}`);
    const id = input.id ? key(input.id, "Categoria")
      : `cat_${crypto.randomBytes(6).toString("hex")}`;
    const existing = catalog?.categories?.[id];
    fail(existing || Object.keys(catalog?.categories || {}).length < MAX_CATEGORIES,
      "Limite de categorias atingido.", "resource-exhausted");
    const category = {
      name: text(input.name ?? existing?.name, 80, true),
      order: input.order !== undefined ? intIn(input.order, 0, 9999, "Ordem")
        : (existing?.order || 0),
      active: input.active !== undefined ? input.active === true : existing?.active !== false,
      updatedAt: clock(),
    };
    await db.ref(`catalogs/${uid}/categories/${id}`).set(category);
    return { id, ...category };
  }

  async function deleteCategory(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const id = key(input.id, "Categoria");
    const catalog = await read(`catalogs/${uid}`);
    fail(catalog?.categories?.[id], "Categoria não encontrada.", "not-found");
    fail(!Object.values(catalog?.products || {}).some(product => product.categoryId === id),
      "Mova ou apague os produtos desta categoria antes.", "failed-precondition");
    await db.ref(`catalogs/${uid}/categories/${id}`).remove();
    return { id, deleted: true };
  }

  async function saveProduct(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const catalog = await read(`catalogs/${uid}`);
    const id = input.id ? key(input.id, "Produto")
      : `prod_${crypto.randomBytes(6).toString("hex")}`;
    const existing = catalog?.products?.[id];
    fail(existing || Object.keys(catalog?.products || {}).length < MAX_PRODUCTS,
      "Limite de produtos atingido.", "resource-exhausted");
    const categoryId = key(input.categoryId ?? existing?.categoryId, "Categoria");
    fail(catalog?.categories?.[categoryId], "Categoria não encontrada.", "not-found");
    const product = {
      categoryId,
      name: text(input.name ?? existing?.name, 120, true),
      description: text(input.description ?? existing?.description, 500),
      priceCents: input.priceCents !== undefined
        ? intIn(input.priceCents, 1, MAX_TOTAL_CENTS, "Preço")
        : existing?.priceCents,
      photoUrl: httpsUrl(input.photoUrl ?? existing?.photoUrl, "Foto do produto"),
      gallery:additionalPhotos(input.gallery === undefined ? existing?.gallery : input.gallery),
      photoPath: existing?.photoPath || null,
      available: input.available !== undefined
        ? input.available === true : existing?.available !== false,
      featured: input.featured !== undefined
        ? input.featured === true : existing?.featured === true,
      order: input.order !== undefined ? intIn(input.order, 0, 9999, "Ordem")
        : (existing?.order || 0),
      optionGroups: input.optionGroups !== undefined
        ? validOptionGroups(input.optionGroups)
        : (existing?.optionGroups || []),
      createdAt: existing?.createdAt || clock(), updatedAt: clock(),
      // Arquivado pelo plano continua identificado enquanto pausado;
      // reativar (available) limpa a marca. Editar não apaga o rastro.
      ...(existing?.archivedByPlanAt && !(input.available !== undefined
        ? input.available === true : existing?.available !== false)
        ? {archivedByPlanAt: existing.archivedByPlanAt} : {}),
    };
    fail(Number.isSafeInteger(product.priceCents), "Preço inválido.", "invalid-argument");
    const [benefitLimit, plan] = await Promise.all([benefits(uid), commercialPlan(uid)]);
    const limit = plan?.featured ?? benefitLimit.limit;
    const urls = new Set([product.photoUrl,...product.gallery].filter(Boolean));
    const primary = input.primaryPhoto ?? existing?.primaryPhoto;
    if (primary && urls.has(primary)) product.primaryPhoto = primary;
    await transact(`catalogs/${uid}`, current => {
      fail(current && current.planChoiceReceipt === catalog.planChoiceReceipt,
        "O catálogo mudou de plano. Atualize a página.");
      current.products ||= {};
      const products = current.products;
      fail(!existing || products[id], "Produto removido. Atualize o cardápio.");
      const previous = products[id];
      const savedCount = new Set([previous?.photoUrl,...(previous?.gallery || [])].filter(Boolean)).size;
      fail(!plan || urls.size <= Math.max(plan.photos,savedCount),
        "O número de fotos supera o limite do plano.","resource-exhausted");
      checkCatalogCapacity(products, plan, products[id] ? 0 : 1,
        product.available && (!products[id] || products[id].available === false) ? 1 : 0);
      if (product.featured && !products[id]?.featured)
        fail(Object.values(products).filter(p => p.featured).length < limit,
          "Limite de " + limit + " destaques. Retire outra estrela primeiro.");
      products[id] = product;
      return current;
    });
    return { id, ...product };
  }

  // Reativa em lote os arquivados pelo plano (ex.: após upgrade), até o
  // limite efetivo de produtos ativos. Idempotente: sem arquivados ou sem
  // vaga, devolve quantos voltaram sem erro. Nunca mexe em pausados manuais.
  async function reactivateArchived(auth) {
    const { uid } = await approvedStore(auth);
    const plan = await commercialPlan(uid);
    let reactivated = 0, remaining = 0;
    await transact(`catalogs/${uid}`, current => {
      if (!current?.products) return current;
      const entries = Object.values(current.products);
      const active = entries.filter(p => p.available !== false).length;
      let slots = plan ? Math.max(0, plan.products - active) : Infinity;
      reactivated = 0; remaining = 0;
      for (const product of entries) {
        if (product.available === false && product.archivedByPlanAt) {
          if (slots > 0) {
            product.available = true;
            delete product.archivedByPlanAt;
            product.updatedAt = clock();
            slots--; reactivated++;
          } else remaining++;
        }
      }
      return current;
    });
    return { reactivated, remaining };
  }

  async function deleteProduct(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const id = key(input.id, "Produto");
    await transact(`catalogs/${uid}`, catalog => {
      fail(catalog?.products?.[id], "Produto não encontrado.", "not-found");
      fail(!Object.values(catalog.inventory?.holds || {}).some(h => h.lines.some(line => line.id === id)),
        "Este produto tem pedidos em aberto. Pause as vendas até a conclusão.");
      delete catalog.products[id];
      if (catalog.inventory?.items) delete catalog.inventory.items[id];
      return catalog;
    });
    return { id, deleted: true };
  }

  async function ownOrder(auth, orderIdInput) {
    const { uid, profile } = await approvedStore(auth);
    const orderId = key(orderIdInput, "Pedido");
    const order = await read(`shopOrders/${orderId}`);
    fail(order && order.storeUid === uid, "Pedido não encontrado.", "not-found");
    return { uid, profile, order: await lazyExpire(order) };
  }

  const OWNER_STATUS_LABELS = {
    awaiting_payment: "Aguardando pagamento", awaiting_confirmation: "Conferindo pagamento",
    confirmed: "Confirmado", preparing: "Em preparo", ready: "Pronto",
    dispatched: "Saiu para entrega", completed: "Retirado",
    rejected: "Recusado", expired: "Expirado", cancelled: "Cancelado",
  };
  async function ownerOrderView(order) {
    const { fingerprint, pix, customerNotice, ...view } = order;
    // Pedidos antigos não têm os campos novos: sem desconto, cliente e
    // motoboy pagam/recebem a mesma taxa cheia.
    view.courierFeeCents = order.courierFeeCents ?? order.deliveryFeeCents;
    view.courierBaseFeeCents = order.courierBaseFeeCents ?? view.courierFeeCents;
    view.courierExtraCents = order.courierExtraCents || 0;
    view.deliveryDiscountCents = order.deliveryDiscountCents || 0;
    view.deliveryAdjustmentCents = order.deliveryAdjustmentCents ??
      view.deliveryDiscountCents;
    view.couponProductDiscountCents =
      order.couponProductDiscountCents ?? (order.discountCents || 0);
    view.couponDeliveryDiscountCents = order.couponDeliveryDiscountCents || 0;
    view.loyalty = order.loyalty || null;
    view.loyaltyDiscountCents = order.loyaltyDiscountCents || 0;
    view.loyaltyProductDiscountCents =
      order.loyaltyProductDiscountCents || 0;
    view.loyaltyDeliveryDiscountCents =
      order.loyaltyDeliveryDiscountCents || 0;
    view.promotionDiscountCents = order.promotionDiscountCents || 0;
    view.promotionsApplied = order.promotionsApplied || [];
    view.fulfillment = order.fulfillment || "delivery";
    view.pickupInstructions = order.pickupInstructions || "";
    view.payment = order.payment || { method: "pix", label: "Pix",
      feeCents: 0, storeFeeCostCents: 0, feePayer: "customer",
      changeForCents: null, changeCents: 0, collectBy: "pix",
      status: order.pixStatus || "pending" };
    view.paymentFeeCents = order.paymentFeeCents || 0;
    // Dashboard: última consulta do cliente e último aviso visto,
    // sem o histórico de eventos nem link de rastreio na listagem.
    view.customerNotice = noticeSummary(order);
    view.pix = pix ? { receiverName: pix.receiverName, txid: pix.txid,
      amountCents: pix.amountCents } : null;
    const delivery = await deliveryView(order);
    const delivered = delivery?.done === true;
    if (!order.loyaltyCountedAt && (delivered || order.status === "completed")) {
      await loyalty.syncOrder(order, { deliveryDone: delivered })
        .catch(() => {});
    }
    return { ...view, delivery, delivered,
      statusLabel: delivered ? "Entregue"
        : view.fulfillment === "pickup" && order.status === "ready"
          ? "Pronto para retirada"
          : view.fulfillment === "pickup" && order.status === "confirmed"
            ? "Confirmado · retirada"
            : order.payment && order.payment.provider !== "mercadopago" &&
                ["cash", "debit", "credit"].includes(order.payment.method) &&
                order.status === "confirmed"
              ? "Confirmado · pagar na entrega (pedido antigo)"
              : (OWNER_STATUS_LABELS[order.status] || order.status) };
  }

  // Somente corridas já concluídas. Evita reler todo o histórico em cada ciclo.
  const completedTrips = new Set();
  async function listOrders(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const limit = input.limit !== undefined ? intIn(input.limit, 1, 100, "Limite") : 50;
    const snapshot = await db.ref("shopOrders")
      .orderByChild("storeUid").equalTo(uid).once("value");
    let orders = Object.values(snapshot.val() || {});
    orders = await Promise.all(orders.map(order => lazyExpire(order)));
    if (input.status) orders = orders.filter(order => order.status === input.status);
    orders.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const recent = orders.slice(0, limit);
    if (input.includeActive === true) {
      const older = orders.slice(limit).filter(o =>
        !["expired","cancelled","rejected"].includes(o.status));
      for (let i = 0; i < older.length; i += 20) {
        const batch = await Promise.all(older.slice(i, i + 20).map(async o => {
          const unpaid = o.payment?.method && o.payment.method !== "pix" &&
            !["confirmed","paid","completed","received","settled"].includes(o.payment.status);
          if (unpaid) return o;
          if (["completed","delivered"].includes(o.status)) return null;
          if (!o.deliveryOrderId) return o;
          if (completedTrips.has(o.deliveryOrderId)) return null;
          if (await read(`orders/${o.deliveryOrderId}/status`) !== "done") return o;
          if (completedTrips.size >= 5000) completedTrips.clear();
          completedTrips.add(o.deliveryOrderId);
          return null;
        }));
        recent.push(...batch.filter(Boolean));
      }
    }
    const response = { orders: await Promise.all(recent.map(ownerOrderView)) };
    if (input.includeStock === true) {
      // Uma indisponibilidade de estoque não deve interromper a fila de pedidos.
      const entries = await read(`catalogs/${uid}/inventory/items`).catch(() => undefined);
      if (entries !== undefined) response.stockLevels = Object.entries(entries || {})
        .map(([id,s]) => ({id, quantity:s.quantity, minimum:s.minimum, enabled:s.enabled, revision:s.revision}));
    }
    return response;
  }

  const staffActor = Symbol("staffActor");
  // Transição de estado do lojista dono, com a regra conferida dentro da
  // transação sobre o estado mais recente.
  async function transition(auth, input, apply) {
    const { uid, profile, order } = await ownOrder(auth, input.orderId);
    const now = clock();
    const { value } = await transact(`shopOrders/${order.id}`, current => {
      fail(current && current.storeUid === uid, "Pedido não encontrado.", "not-found");
      const actor = auth[staffActor];
      const next = apply(structuredClone(current), now, actor?.uid || uid);
      if (actor && next) {
        next.teamActions = {...current.teamActions,[actor.step]:{uid:actor.uid,at:now}};
      }
      return next === undefined ? undefined : { ...next, updatedAt: now };
    });
    const saved = value || await read(`shopOrders/${order.id}`);
    fail(saved && saved.storeUid === uid, "Pedido não encontrado.", "not-found");
    await stock.settle(saved);
    return { uid, profile, order: saved };
  }

  async function confirmPix(auth, input = {}) {
    const { order } = await transition(auth, input, (current, now, uid) => {
      fail(current.pix?.provider !== "mercadopago" &&
          current.payment?.provider !== "mercadopago",
        "Pagamento automático confirma sozinho pelo Mercado Pago; " +
        "não confirme manualmente.");
      fail(!current.payment || current.payment.method === "pix",
        "Este pedido antigo é pago na entrega/retirada; confirme o recebimento ao entregar/retirar.");
      if (["confirmed", "preparing", "ready", "dispatched"].includes(current.status)) return undefined;
      fail(AWAITING.includes(current.status),
        current.status === "expired"
          ? "Este pedido expirou sem confirmação. Se o Pix caiu, fale com o cliente."
          : "Este pedido não aguarda confirmação manual de Pix.");
      return { ...current, status: "confirmed", pixStatus: "confirmed",
        confirmedAt: now,
        payment: current.payment
          ? { ...current.payment, status: "confirmed" } : current.payment,
        pixConfirmedAt: now, pixConfirmedBy: uid, expiresAt: null };
    });
    return ownerOrderView(order);
  }

  async function rejectOrder(auth, input = {}) {
    const reason = text(input.reason, 300);
    const { order } = await transition(auth, input, (current, now, uid) => {
      if (current.status === "rejected") return undefined;
      fail(current.status !== "dispatched" && current.status !== "completed",
        "Pedido já saiu para entrega/foi retirado e não pode ser recusado aqui.");
      fail(current.status !== "expired", "Este pedido já expirou.");
      return { ...current, status: "rejected", pixStatus: "rejected",
        rejectedAt: now, rejectedBy: uid, rejectReason: reason, expiresAt: null };
    });
    if (order.status === "rejected") {
      await loyalty.releaseBenefit(order).catch(() => {});
    }
    return ownerOrderView(order);
  }

  async function markPreparing(auth, input = {}) {
    const { order } = await transition(auth, input, (current, now) => {
      if (["preparing", "ready", "dispatched"].includes(current.status)) return undefined;
      fail(current.status === "confirmed",
        "Confirme o pedido antes de iniciar o preparo.");
      fail(input.forceEarly === true || !current.scheduledFor ||
        current.scheduledFor - now <= ((current.prepMinutes ?? 30) + 30) * 60000,
        "Pedido agendado: ainda é cedo para preparar. Comece perto do horário ou confirme preparar mesmo assim.");
      return { ...current, status: "preparing", preparingAt: now };
    });
    return ownerOrderView(order);
  }

  // Chama o motoboy reaproveitando o orderCommand (execute/saveOrder):
  // mesma fila, aceite travando, privacidade pré-aceite e rastreio.
  // requestId determinístico: chamar duas vezes não cria duas corridas.
  async function dispatch(auth, profile, order, input = {}) {
    fail(order.fulfillment !== "pickup",
      "Pedido de retirada no local não chama motoboy.");
    if (order.deliveryOrderId) return order;
    fail(typeof execute === "function", "Chamada de motoboy indisponível.", "failed-precondition");
    fail(["confirmed", "preparing", "ready"].includes(order.status),
      "Confirme o pedido antes de chamar o motoboy.");
    fail(input.forceEarly === true || !order.scheduledFor ||
      order.scheduledFor - clock() <= ((order.prepMinutes ?? 30) + 15) * 60000,
      "Pedido agendado: ainda é cedo para chamar o motoboy. Chame perto do horário ou confirme chamar mesmo assim.");
    const itemsSummary = order.items
      .map(item => {
        const choices = (item.options || []).map(option => option.name).join(", ");
        return `${item.qty}x ${item.name}${choices ? ` [${choices}]` : ""}` +
          `${item.note ? ` (${item.note})` : ""}`;
      })
      .join("; ");
    const storefront = await read(`storefronts/${auth.uid}`).catch(() => null);
    const pickup = storefront?.pickupAddress
      ? ` | Coleta: ${storefront.pickupAddress}` : "";
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date(clock()));
    const collection = courierPayment(order.payment?.method, order.payment);
    const orderInput = {
      serviceType: "delivery",
      serviceDate: today,
      city: text(profile.city, 120) || "Aracruz",
      client: order.customer.name,
      phone: order.customer.phone,
      clientStreet: order.customer.street,
      clientNumber: order.customer.number,
      clientReference: [order.customer.complement, order.customer.reference]
        .filter(Boolean).join(" - "),
      clientNeighborhood: order.neighborhood,
      selectedZone: order.zone,
      paymentMethod: collection,
      importantNotes: Boolean(collection),
      notes: (`Loja própria ${order.code}${order.channel === "muse" ? " (pelo Muse)" : order.channel === "loja-chat" ? " (pelo chat da loja)" : ""}` +
        (collection
          ? order.payment.method === "cash"
            ? ` | RECEBER DO CLIENTE: ${brl(order.totalCents)} em dinheiro` +
              (order.payment.changeForCents
                ? `, troco para ${brl(order.payment.changeForCents)} (troco ${brl(order.payment.changeCents || 0)})` : "") +
              `. Retornar à loja e repassar o valor recebido. Corrida separada: ${brl(order.courierFeeCents ?? order.deliveryFeeCents)}.`
            : ` | Retirar pedido e maquininha na loja. RECEBER DO CLIENTE: ${brl(order.totalCents)} em ${order.payment.label}. Retornar à loja com a maquininha e repassar o valor recebido. Corrida separada: ${brl(order.courierFeeCents ?? order.deliveryFeeCents)}.`
          : "") +
        `${pickup} | ${itemsSummary}` +
        (order.loyalty?.type === "gift"
          ? ` | BRINDE FIDELIDADE: ${order.loyalty.giftDescription} (loja entrega junto)` : "") +
        `${order.notes ? ` | ${order.notes}` : ""}`).slice(0, 500),
      manualOrigin: "loja-propria",
    };
    // Garante que a corrida nasce pelo valor cheio do motoboy
    // (courierFeeCents), mesmo com entrega grátis/desconto para o
    // cliente; se a tarifa mudou, o lojista decide chamar mesmo
    // assim (acceptFeeChange).
    if (input.acceptFeeChange !== true) {
      orderInput.expectedFee =
        (order.courierFeeCents ?? order.deliveryFeeCents) / 100;
    }
    let result;
    try {
      result = await execute(auth, {
        action: "saveOrder", requestId: `shop-${order.id}`, input: orderInput,
      });
    } catch (error) {
      throw new ShopError(error.code || "internal",
        error.message || "Não foi possível chamar o motoboy.");
    }
    fail(result?.orderId, "Não foi possível chamar o motoboy.", "internal");
    const now = clock();
    const { value } = await transact(`shopOrders/${order.id}`, current => {
      if (!current || current.deliveryOrderId) return undefined;
      return { ...current, status: "dispatched", deliveryOrderId: result.orderId,
        dispatchedAt: now, expiresAt: null, updatedAt: now };
    });
    const saved = value || await read(`shopOrders/${order.id}`) || order;
    await stock.settle(saved);
    return saved;
  }

  async function callCourier(auth, input = {}) {
    const { profile, order } = await ownOrder(auth, input.orderId);
    return ownerOrderView(await dispatch(auth, profile, order, input));
  }

  // Botão "Enviar rastreio ao cliente" do dashboard: devolve código da
  // corrida, link de rastreio, mensagem pronta e URL do WhatsApp do
  // cliente (mesma lógica da trackingMessage da chatBridge). Nada é
  // enviado automaticamente: o lojista copia o link ou abre o WhatsApp
  // e confirma o envio lá. A mensagem não leva endereço nem telefone.
  async function trackingMessage(auth, input = {}) {
    const { order } = await ownOrder(auth, input.orderId);
    fail(order.deliveryOrderId,
      "Este pedido ainda não tem corrida. Chame o motoboy antes de enviar o rastreio.");
    const delivery = await read(`orders/${order.deliveryOrderId}`);
    fail(delivery, "Corrida não encontrada.", "not-found");
    fail(["open", "run"].includes(delivery.status),
      "Esta corrida não está mais ativa para rastreio.");
    const trackingUrl = await ensureTrackingUrl(order, delivery);
    fail(trackingUrl, "Não foi possível gerar o link de rastreio agora. Tente de novo.");
    const fresh = delivery.trackingExpiresAt > clock() ? delivery
      : await read(`orders/${order.deliveryOrderId}`);
    const deliveryOrderCode = delivery.orderCode || order.deliveryOrderId;
    const message = `Olá! Acompanhe a entrega do pedido ${order.code} da ` +
      `${order.storeName || "nossa loja"} (corrida ${deliveryOrderCode}). ` +
      "Veja a etapa atual e a previsão de chegada quando estiver " +
      `disponível.\n${trackingUrl}`;
    const phone = String(order.customer?.phone || "").replace(/\D/g, "");
    const recipient = /^[1-9]\d9\d{8}$/.test(phone) ? "55" + phone
      : /^55[1-9]\d9\d{8}$/.test(phone) ? phone : "";
    return {
      orderId: order.id, code: order.code,
      deliveryOrderId: order.deliveryOrderId, deliveryOrderCode,
      deliveryStatus: delivery.status, picked: Boolean(delivery.picked),
      trackingUrl, message,
      whatsappUrl: "https://wa.me/" + recipient +
        "?text=" + encodeURIComponent(message),
      trackingExpiresAt: fresh?.trackingExpiresAt || null,
    };
  }

  async function markReady(auth, input = {}) {
    const { profile, order } = await transition(auth, input, (current, now) => {
      if (["ready", "dispatched"].includes(current.status)) return undefined;
      fail(["confirmed", "preparing"].includes(current.status),
        "Confirme o pedido antes de marcar como pronto.");
      return { ...current, status: "ready", readyAt: now };
    });
    // No "pronto" o motoboy é chamado por padrão; callCourier:false
    // deixa a chamada para depois (ação callCourier). Retirada nunca
    // chama motoboy: fica pronta para o cliente buscar.
    const finalOrder = order.fulfillment === "pickup" ||
        input.callCourier === false
      ? order : await dispatch(auth, profile, order, input);
    return ownerOrderView(finalOrder);
  }

  // Cliente retirou no local: conclui e, se era dinheiro/cartão,
  // confirma o recebimento na retirada.
  async function markPickedUp(auth, input = {}) {
    const { order } = await transition(auth, input, (current, now, uid) => {
      if (current.status === "completed") return undefined;
      fail(current.fulfillment === "pickup",
        "Só pedidos de retirada podem ser marcados como retirados.");
      fail(["confirmed", "preparing", "ready"].includes(current.status),
        "Este pedido ainda não pode ser retirado.");
      return { ...current, status: "completed", completedAt: now,
        pickedUpAt: now, pickedUpBy: uid, expiresAt: null,
        pixStatus: current.payment?.method === "pix" ? current.pixStatus : "confirmed",
        payment: current.payment
          ? { ...current.payment, status: "confirmed",
              confirmedAt: now, confirmedBy: uid }
          : current.payment };
    });
    // Retirada concluída conta para a fidelidade (idempotente).
    await loyalty.syncOrder(order).catch(() => {});
    return ownerOrderView(order);
  }

  // Lojista confirma que recebeu o dinheiro (do cliente na
  // retirada ou repassado pelo motoboy) ou pedido antigo de
  // maquininha. Pix/cartão MP confirmam sozinhos.
  async function confirmOnDeliveryPayment(auth, input = {}) {
    const { order } = await transition(auth, input, (current, now, uid) => {
      fail(current.payment && current.payment.provider !== "mercadopago" &&
          current.payment.method !== "pix",
        "Pix/cartão Mercado Pago confirmam sozinhos; confirme aqui " +
        "só o recebimento em dinheiro.");
      if (current.payment.status === "confirmed") return undefined;
      fail(!["rejected", "expired", "cancelled"].includes(current.status),
        "Este pedido não pode ter recebimento confirmado.");
      return { ...current, pixStatus: "confirmed",
        payment: { ...current.payment, status: "confirmed",
          confirmedAt: now, confirmedBy: uid } };
    });
    return ownerOrderView(order);
  }

  async function saveCoupon(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const coupons = await read(`shopCoupons/${uid}`);
    const id = input.id ? key(input.id, "Cupom")
      : `cup_${crypto.randomBytes(6).toString("hex")}`;
    const existing = coupons?.[id];
    fail(existing || Object.keys(coupons || {}).length < 100,
      "Limite de cupons atingido.", "resource-exhausted");
    if (!existing || input.active !== false) {
      requireCommercialFeature(await commercialPlan(uid), "coupons", "Seu plano não inclui cupons.");
    }
    const code = text(input.code ?? existing?.code, 40, true).toUpperCase();
    fail(/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code),
      "Código do cupom inválido. Use letras, números, hífen ou sublinhado.", "invalid-argument");
    fail(!Object.entries(coupons || {}).some(([otherId, c]) =>
      otherId !== id && c.code === code),
      "Já existe um cupom com este código.", "already-exists");
    const type = input.type ?? existing?.type;
    fail(["percent", "fixed"].includes(type), "Tipo de cupom inválido.", "invalid-argument");
    const value = intIn(input.value ?? existing?.value, 1,
      type === "percent" ? 90 : MAX_TOTAL_CENTS, "Valor do cupom");
    const startsAt = input.startsAt !== undefined ? input.startsAt : (existing?.startsAt ?? null);
    const endsAt = input.endsAt !== undefined ? input.endsAt : (existing?.endsAt ?? null);
    for (const [label, at] of [["Início", startsAt], ["Validade", endsAt]]) {
      fail(at === null || (Number.isSafeInteger(at) && at > 0),
        `${label} do cupom inválido.`, "invalid-argument");
    }
    fail(!startsAt || !endsAt || endsAt > startsAt,
      "A validade deve ser depois do início.", "invalid-argument");
    const maxUses = input.maxUses !== undefined ? input.maxUses : (existing?.maxUses ?? null);
    fail(maxUses === null || maxUses === 0 ||
      (Number.isSafeInteger(maxUses) && maxUses >= 1 && maxUses <= 100000),
      "Limite de usos inválido.", "invalid-argument");
    const scope = input.scope ?? existing?.scope ?? "products";
    fail(["products", "delivery"].includes(scope),
      "Escopo do cupom inválido (produtos ou entrega).", "invalid-argument");
    const coupon = {
      code, type, value, scope,
      firstOrderOnly: input.firstOrderOnly === undefined ? existing?.firstOrderOnly === true : input.firstOrderOnly === true,
      minOrderCents: input.minOrderCents !== undefined
        ? intIn(input.minOrderCents, 0, MAX_TOTAL_CENTS, "Pedido mínimo do cupom")
        : (existing?.minOrderCents || 0),
      startsAt, endsAt, maxUses: maxUses || null,
      usedCount: existing?.usedCount || 0,
      active: input.active !== undefined ? input.active === true : existing?.active !== false,
      createdAt: existing?.createdAt || clock(), updatedAt: clock(),
      // Arquivado pelo plano continua identificado enquanto pausado;
      // reativar (available) limpa a marca. Editar não apaga o rastro.
      ...(existing?.archivedByPlanAt && !(input.available !== undefined
        ? input.available === true : existing?.available !== false)
        ? {archivedByPlanAt: existing.archivedByPlanAt} : {}),
    };
    await db.ref(`shopCoupons/${uid}/${id}`).set(coupon);
    return { id, ...coupon };
  }

  async function deleteCoupon(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const id = key(input.id, "Cupom");
    fail(await read(`shopCoupons/${uid}/${id}`), "Cupom não encontrado.", "not-found");
    await db.ref(`shopCoupons/${uid}/${id}`).remove();
    return { id, deleted: true };
  }

  // Combos e promoções programadas do lojista (só a própria loja).
  // Validação completa no servidor contra o catálogo atual.
  async function savePromotion(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const [promotionsNode, catalog] = await Promise.all([
      read(`shopPromotions/${uid}`), read(`catalogs/${uid}`),
    ]);
    const id = input.id ? key(input.id, "Promoção")
      : `promo_${crypto.randomBytes(6).toString("hex")}`;
    const existing = promotionsNode?.[id];
    fail(existing || Object.keys(promotionsNode || {}).length <
      Promotions.MAX_PROMOTIONS,
      "Limite de promoções atingido.", "resource-exhausted");
    const promo = Promotions.validatePromotion(input, existing, catalog, {
      fail, text, intIn, key, maxTotalCents: MAX_TOTAL_CENTS,
    });
    if (promo.active) {
      const plan = await commercialPlan(uid);
      requireCommercialFeature(plan, "promos",
        "Seu plano não inclui promoções programadas.");
      if (promo.type === "combo") requireCommercialFeature(plan, "combos",
        "Seu plano não inclui combos.");
    }
    const saved = {
      ...promo,
      usedCount: existing?.usedCount || 0,
      createdAt: existing?.createdAt || clock(), updatedAt: clock(),
      // Arquivado pelo plano continua identificado enquanto pausado;
      // reativar (available) limpa a marca. Editar não apaga o rastro.
      ...(existing?.archivedByPlanAt && !(input.available !== undefined
        ? input.available === true : existing?.available !== false)
        ? {archivedByPlanAt: existing.archivedByPlanAt} : {}),
    };
    await db.ref(`shopPromotions/${uid}/${id}`).set(saved);
    return Promotions.promotionView({ id, ...saved }, catalog,
      { owner: true });
  }

  async function deletePromotion(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const id = key(input.id, "Promoção");
    fail(await read(`shopPromotions/${uid}/${id}`),
      "Promoção não encontrada.", "not-found");
    await db.ref(`shopPromotions/${uid}/${id}`).remove();
    return { id, deleted: true };
  }


  // --- Mercado Pago: conexão do lojista (token só no servidor) ---
  async function connectMercadoPago(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const existing = await read(`shopMercadoPago/${uid}`);
    const tokenInput = text(input.accessToken, 300);
    const publicKeyInput = text(input.publicKey, 300);
    fail(tokenInput || existing?.accessToken,
      "Informe o Access Token do Mercado Pago.", "invalid-argument");
    const token = tokenInput || existing.accessToken;
    fail(/^(APP_USR-|TEST-)[A-Za-z0-9_-]+$/.test(token),
      "Access Token do Mercado Pago inválido. Copie o token de produção " +
      "(APP_USR-...) da sua aplicação no painel de desenvolvedores.",
      "invalid-argument");
    const publicKey = publicKeyInput || existing?.publicKey || "";
    fail(!publicKey || /^(APP_USR-|TEST-)[A-Za-z0-9_-]+$/.test(publicKey),
      "Public Key do Mercado Pago inválida. Copie a Public Key de " +
      "produção da mesma aplicação do Access Token.",
      "invalid-argument");
    let account = existing?.accessToken === token && existing?.accountId
      ? { accountId: existing.accountId, nickname: existing.nickname || "",
          emailMasked: existing.emailMasked || "",
          siteId: existing.siteId || "" }
      : null;
    if (!account) {
      try {
        account = await mercadoPago.validateToken(token);
      } catch {
        throw new ShopError("failed-precondition",
          "O Mercado Pago não aceitou esse token. Confira se copiou o " +
          "Access Token de produção da conta da loja.");
      }
    }
    const now = clock();
    const debitReady = Boolean(debitOnline && publicKey && (await mercadoPago.cardMethods(token).catch(()=>[]))
      .some(m=>m.payment_type_id==="debit_card"));
    const record = { ...(existing || {}), accessToken: token, debitReady,
      publicKey, enabled: true,
      accountId: account.accountId, nickname: account.nickname,
      emailMasked: account.emailMasked, siteId: account.siteId,
      connectedAt: existing?.connectedAt || now,
      connectedBy: uid, updatedAt: now };
    await db.ref(`shopMercadoPago/${uid}`).set(record);
    return mpView(record);
  }

  async function setMercadoPagoEnabled(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    fail(typeof input.enabled === "boolean", "Informe se ativa o pagamento automático.",
      "invalid-argument");
    const mp = await read(`shopMercadoPago/${uid}`);
    fail(mp?.accessToken, "Conecte o Mercado Pago antes.", "failed-precondition");
    await db.ref(`shopMercadoPago/${uid}`).update(
      { enabled: input.enabled, updatedAt: clock() });
    return mpView({ ...mp, enabled: input.enabled });
  }

  async function disconnectMercadoPago(auth) {
    const { uid } = await approvedStore(auth);
    await db.ref(`shopMercadoPago/${uid}`).remove();
    return { connected: false, enabled: false, publicKey: "", cardReady: false };
  }

  async function mercadoPagoTest(auth) {
    const { uid } = await approvedStore(auth);
    const mp = await read(`shopMercadoPago/${uid}`);
    fail(mp?.accessToken, "Conecte o Mercado Pago antes de testar.",
      "failed-precondition");
    try {
      const test = await mercadoPago.createTestPayment(mp.accessToken,
        { storeUid: uid, notificationUrl: mpNotificationUrl });
      await db.ref(`shopMercadoPagoPayments/${test.paymentId}`).set(
        `teste:${uid}`);
      return { ...test, provider: "mercadopago" };
    } catch {
      throw new ShopError("unavailable",
        "Não foi possível gerar o teste no Mercado Pago. Confira a " +
        "conexão e tente de novo.");
    }
  }

  // Webhook do Mercado Pago: não confia no aviso — busca o pagamento
  // na conta da loja e só confirma aprovado + valor + referência.
  async function mercadoPagoWebhook(body = {}) {
    const paymentId = String(body?.data?.id || body?.id || "");
    const type = String(body?.type || body?.topic || "");
    if (!/^\d+$/.test(paymentId) || (type && type !== "payment")) {
      return { ignored: true };
    }
    const target = await read(`shopMercadoPagoPayments/${paymentId}`);
    if (!target) return { ignored: true };
    if (String(target).startsWith("teste:")) {
      const uid = String(target).slice(6);
      const mp = await read(`shopMercadoPago/${uid}`);
      if (mp?.accessToken) {
        const payment = await mercadoPago.getPayment(mp.accessToken, paymentId)
          .catch(() => null);
        if (payment?.status === "approved") {
          await db.ref(`shopMercadoPago/${uid}`).update(
            { lastTestConfirmedAt: clock(), updatedAt: clock() });
          return { test: true, confirmed: true };
        }
      }
      return { test: true, confirmed: false };
    }
    const order = await read(`shopOrders/${target}`);
    if (!order) return { ignored: true };
    const mp = await read(`shopMercadoPago/${order.storeUid}`);
    if (!mp?.accessToken) return { ignored: true };
    const payment = await mercadoPago.getPayment(mp.accessToken, paymentId);
    const applied = await applyMercadoPagoPayment(order.id, payment);
    if (applied.mismatch) return { ignored: true, reason: "mismatch" };
    return { confirmed: applied.approved === true,
      status: payment.status, pending: applied.pending === true,
      rejected: applied.rejected === true, late: applied.late === true };
  }

  async function pixTest(auth) {
    await approvedStore(auth);
    throw new ShopError("failed-precondition",
      "Teste manual removido. Use o teste automático de R$ 0,01 do " +
      "Mercado Pago.");
  }

  // Confirmação da prévia de importação: valida tudo antes; duplicado ou
  // preço inválido recusa a lista inteira, sem importar nada pela metade.
  async function importCatalog(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    fail(Array.isArray(input.rows) && input.rows.length >= 1 && input.rows.length <= 200,
      "Informe de 1 a 200 itens para importar.", "invalid-argument");
    const catalog = await read(`catalogs/${uid}`);
    const existingNames = new Set(Object.values(catalog?.products || {})
      .map(product => product.name.trim().toLowerCase()));
    const seen = new Set();
    const rows = input.rows.map(row => {
      const name = text(row?.name, 120, true);
      const normalized = name.toLowerCase();
      fail(!seen.has(normalized) && !existingNames.has(normalized),
        `Produto duplicado na importação: ${name}`, "already-exists");
      seen.add(normalized);
      return {
        name,
        category: text(row?.category, 80) || "Cardápio",
        description: text(row?.description, 500),
        priceCents: intIn(row?.priceCents, 1, MAX_TOTAL_CENTS, "Preço do item importado"),
        photoUrl: httpsUrl(row?.photoUrl, "Foto do produto"),
        optionGroups: validOptionGroups(row?.optionGroups),
      };
    });
    fail(Object.keys(catalog?.products || {}).length + rows.length <= MAX_PRODUCTS,
      "Limite de produtos atingido.", "resource-exhausted");
    const plan = await commercialPlan(uid);
    requireCommercialFeature(plan, "import", "Seu plano não inclui importação de catálogo.");
    const now = clock();
    let categoriesCreated;
    await transact(`catalogs/${uid}`, current => {
      const next = current || {};
      fail(next.planChoiceReceipt === catalog?.planChoiceReceipt,
        "O catálogo mudou de plano. Atualize a importação.");
      next.products ||= {};
      next.categories ||= {};
      checkCatalogCapacity(next.products, plan, rows.length, rows.length);
      const names = new Set(Object.values(next.products).map(p => p.name.trim().toLowerCase()));
      const categoryIds = new Map(Object.entries(next.categories)
        .map(([id, category]) => [category.name.trim().toLowerCase(), id]));
      categoriesCreated = 0;
      for (const {category, ...item} of rows) {
        fail(!names.has(item.name.trim().toLowerCase()), "Produto duplicado na importação.", "already-exists");
        const name = category.toLowerCase();
        let categoryId = categoryIds.get(name);
        if (!categoryId) {
          categoryId = `cat_${crypto.randomBytes(6).toString("hex")}`;
          categoryIds.set(name, categoryId);
          next.categories[categoryId] = {name:category, order:categoryIds.size, active:true, updatedAt:now};
          categoriesCreated++;
        }
        const id = `prod_${crypto.randomBytes(6).toString("hex")}`;
        next.products[id] = {...item, categoryId, available:true, featured:false, order:0,
          createdAt:now, updatedAt:now};
      }
      return next;
    });
    return { imported: rows.length, categoriesCreated };
  }


  // Upload de imagem da loja (logo/capa/produto): arquivo no Cloud
  // Storage, URL+caminho no RTDB. Só o dono autenticado; trocar apaga a
  // imagem anterior se for nossa. Produto novo precisa ser salvo antes.
  async function uploadImage(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const kind = text(input.kind, 20, true);
    let productId = null, previousPath = null;
    if (kind === "product") {
      productId = key(input.productId, "Produto");
      const product = await read(`catalogs/${uid}/products/${productId}`);
      fail(product, "Salve o produto antes de enviar a foto.", "not-found");
      previousPath = product.photoPath || null;
    } else {
      fail(["logo", "cover"].includes(kind), "Tipo de imagem inválido.", "invalid-argument");
      const storefront = await read(`storefronts/${uid}`);
      fail(storefront, "Monte sua loja antes de enviar imagens.", "not-found");
      previousPath = kind === "logo" ? storefront.logoPath : storefront.coverPath;
    }
    const uploaded = await images.upload({ storeUid: uid, kind, productId, data: input.data });
    const now = clock();
    try {
      if (kind === "product") {
        const plan = await commercialPlan(uid);
        await transact(`catalogs/${uid}/products/${productId}`, current => {
          fail(current, "Produto removido. Atualize o cardápio.", "not-found");
          const extra = new Set(current.gallery || []);
          const oldCount = new Set([current.photoUrl,...extra].filter(Boolean)).size;
          fail(!plan || extra.size+1 <= Math.max(oldCount,plan.photos),
            "O número de fotos supera o limite do plano.","resource-exhausted");
          previousPath = current.photoPath;
          return {...current, photoUrl:uploaded.url, photoPath:uploaded.path, updatedAt:now};
        });
      } else {
        await db.ref(`storefronts/${uid}`).update(kind === "logo"
          ? { logoUrl: uploaded.url, logoPath: uploaded.path, updatedAt: now }
          : { coverUrl: uploaded.url, coverPath: uploaded.path, updatedAt: now });
      }
    } catch (error) {
      await images.discard(uid, uploaded.path).catch(() => {});
      throw error;
    }
    if (previousPath && previousPath !== uploaded.path) {
      await images.discard(uid, previousPath).catch(() => {});
    }
    return { kind, productId, url: uploaded.url, path: uploaded.path, bytes: uploaded.bytes };
  }

  async function removeImage(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const kind = text(input.kind, 20, true);
    const now = clock();
    let previousPath = null;
    if (kind === "product") {
      const productId = key(input.productId, "Produto");
      const product = await read(`catalogs/${uid}/products/${productId}`);
      fail(product, "Produto não encontrado.", "not-found");
      previousPath = product.photoPath || null;
      await db.ref(`catalogs/${uid}/products/${productId}`).update(
        { photoUrl: "", photoPath: null, updatedAt: now });
    } else {
      fail(["logo", "cover"].includes(kind), "Tipo de imagem inválido.", "invalid-argument");
      const storefront = await read(`storefronts/${uid}`);
      fail(storefront, "Loja própria não encontrada.", "not-found");
      previousPath = kind === "logo" ? storefront.logoPath : storefront.coverPath;
      await db.ref(`storefronts/${uid}`).update(kind === "logo"
        ? { logoUrl: "", logoPath: null, updatedAt: now }
        : { coverUrl: "", coverPath: null, updatedAt: now });
    }
    if (previousPath) await images.discard(uid, previousPath).catch(() => {});
    return { kind, removed: true };
  }

  async function dashboard(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const days = input.days !== undefined ? intIn(input.days, 1, 90, "Período") : 7;
    const now = clock();
    const snapshot = await db.ref("shopOrders")
      .orderByChild("storeUid").equalTo(uid).once("value");
    let orders = Object.values(snapshot.val() || {});
    orders = await Promise.all(orders.map(order => lazyExpire(order)));
    const dayKey = at => new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date(at));
    const todayKey = dayKey(now);
    const periodStart = now - days * 86400000;
    const paid = order => ["confirmed", "preparing", "ready", "dispatched", "completed"].includes(order.status);
    // Por forma de pagamento e retirada x entrega (pedidos aceitos).
    const paymentSums = list => {
      const byMethod = new Map();
      for (const { order } of list.filter(({ order }) => paid(order))) {
        const method = order.payment?.method || "pix";
        const entry = byMethod.get(method) || {
          method, label: order.payment?.label || paymentLabelOf(method),
          orders: 0, revenueCents: 0, feesChargedCents: 0, storeFeeCostCents: 0,
          actualProcessingFeeCents: 0, netReceivedCents: 0,
        };
        const pricing = order.payment?.returnPricing;
        const courier = order.courierFeeCents ?? order.deliveryFeeCents ?? 0;
        for (const [key, value] of Object.entries({
          regularFeeCents: pricing?.regularFeeCents ?? order.courierBaseFeeCents ?? courier,
          customerDeliveryCents: order.deliveryFeeCents, courierCents: courier,
          returnCostCents: pricing?.costCents, absorbedReturnCents: pricing?.absorbedCents,
          estimatedNetCents: order.totalCents - courier - (order.payment?.storeFeeCostCents || 0),
        })) entry[key] = (entry[key] || 0) + (value || 0);
        entry.orders += 1;
        entry.revenueCents += order.totalCents || 0;
        entry.feesChargedCents += order.payment?.processingFeeCents ??
          (method === "cash" ? 0 : order.paymentFeeCents || 0);
        entry.storeFeeCostCents += order.payment?.storeFeeCostCents || 0;
        entry.actualProcessingFeeCents +=
          order.payment?.mercadoPago?.feeCents || 0;
        entry.netReceivedCents +=
          order.payment?.mercadoPago?.netReceivedCents || 0;
        byMethod.set(method, entry);
      }
      return [...byMethod.values()].sort((a, b) => b.revenueCents - a.revenueCents);
    };
    const fulfillmentCounts = list => ({
      pickupOrders: list.filter(({ order }) =>
        paid(order) && order.fulfillment === "pickup").length,
      deliveryOrders: list.filter(({ order }) =>
        paid(order) && order.fulfillment !== "pickup").length,
    });
    const deliveredFlags = await Promise.all(orders.map(async order =>
      order.deliveryOrderId
        ? (await read(`orders/${order.deliveryOrderId}`))?.status === "done"
        : false));
    const withFlags = orders.map((order, i) => ({ order, delivered: deliveredFlags[i] }));
    const today = withFlags.filter(({ order }) => dayKey(order.createdAt || 0) === todayKey);
    const period = withFlags.filter(({ order }) => (order.createdAt || 0) >= periodStart);
    const revenue = list => list.filter(({ order }) => paid(order))
      .reduce((sum, { order }) => sum + (order.totalCents || 0), 0);
    // Entrega separada: cheio do motoboy, desconto bancado pela loja e
    // o que o cliente pagou de entrega no Pix.
    const deliverySums = list => list.filter(({ order }) => paid(order))
      .reduce((acc, { order }) => ({
        courierFeesCents: acc.courierFeesCents +
          (order.courierFeeCents ?? order.deliveryFeeCents ?? 0),
        courierBaseFeesCents: acc.courierBaseFeesCents +
          (order.courierBaseFeeCents ?? order.courierFeeCents ??
            order.deliveryFeeCents ?? 0),
        courierExtraCents: acc.courierExtraCents +
          (order.courierExtraCents || 0),
        deliveryDiscountCents: acc.deliveryDiscountCents +
          (order.deliveryDiscountCents || 0) +
          (order.couponDeliveryDiscountCents || 0),
        deliveryAdjustmentCents: acc.deliveryAdjustmentCents +
          (order.deliveryAdjustmentCents ??
            (order.deliveryDiscountCents || 0)) +
          (order.couponDeliveryDiscountCents || 0),
        customerDeliveryFeesCents: acc.customerDeliveryFeesCents +
          (order.deliveryFeeCents || 0),
      }), { courierFeesCents: 0, courierBaseFeesCents: 0, courierExtraCents: 0,
        deliveryDiscountCents: 0,
        deliveryAdjustmentCents: 0, customerDeliveryFeesCents: 0 });
    const loyaltySums = list => list.filter(({ order }) => paid(order))
      .reduce((acc, { order }) => ({
        loyaltyOrders: acc.loyaltyOrders + (order.loyalty ? 1 : 0),
        loyaltyDiscountCents: acc.loyaltyDiscountCents +
          (order.loyaltyDiscountCents || 0),
        loyaltyGiftOrders: acc.loyaltyGiftOrders +
          (order.loyalty?.type === "gift" ? 1 : 0),
      }), { loyaltyOrders: 0, loyaltyDiscountCents: 0, loyaltyGiftOrders: 0 });
    // Desconto promocional (combos/promoções) bancado pela loja.
    const promotionSums = list => list.filter(({ order }) => paid(order))
      .reduce((acc, { order }) => ({
        promotionDiscountCents: acc.promotionDiscountCents +
          (order.promotionDiscountCents || 0),
        promotionOrders: acc.promotionOrders +
          (order.promotionDiscountCents ? 1 : 0),
      }), { promotionDiscountCents: 0, promotionOrders: 0 });
    const paidPeriod = period.filter(({ order }) => paid(order));
    const productTotals = new Map();
    for (const { order } of paidPeriod) {
      for (const item of order.items || []) {
        const current = productTotals.get(item.name) || { name: item.name, qty: 0, revenueCents: 0 };
        current.qty += item.qty || 0;
        current.revenueCents += item.lineTotalCents || 0;
        productTotals.set(item.name, current);
      }
    }
    const stats = await read(`shopStats/${uid}`) || {};
    const showHighlights = (await benefits(uid)).reports;
    const originTotals = new Map();
    const originEntry = origin => {
      if (!originTotals.has(origin)) {
        originTotals.set(origin, { origin, visits: 0, orders: 0, paidOrders: 0, revenueCents: 0 });
      }
      return originTotals.get(origin);
    };
    for (const [day, byOrigin] of Object.entries(stats)) {
      if (day < dayKey(periodStart)) continue;
      for (const [origin, value] of Object.entries(byOrigin || {})) {
        if (showHighlights && ["destaque","patrocinado"].includes(origin)) {
          const row = originEntry(origin);
          for (const key of ["views","clicks"]) row[key] = (row[key] || 0) + (value?.[key] || 0);
        }
        originEntry(origin).visits += value?.visits || 0;
      }
    }
    for (const { order } of period) {
      const entry = originEntry(order.origin || "direto");
      entry.orders += 1;
      if (paid(order)) { entry.paidOrders += 1; entry.revenueCents += order.totalCents || 0; }
    }
    const origins = [...originTotals.values()]
      .map(entry => ({ ...entry,
        // Muse é conversa fora do link: conversão não se aplica.
        // Chat da loja é da página: converte quando há visita medida
        // na origem (link ?origem=loja-chat).
        conversionPercent: entry.origin !== "muse" && entry.visits
          ? Math.round(entry.orders / entry.visits * 1000) / 10 : null }))
      .sort((a, b) => b.revenueCents - a.revenueCents || b.orders - a.orders || b.visits - a.visits);
    const previous = withFlags.filter(({ order }) => order.createdAt >= periodStart - days * 86400000 &&
      order.createdAt < periodStart);
    const trend = Array.from({ length: days }, (_, i) => ({
      start: periodStart + i * 86400000, orders: 0, revenueCents: 0,
    }));
    const hours = Array(24).fill(0);
    const hourFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hourCycle: "h23" });
    for (const { order } of period) {
      const bucket = trend[Math.min(days - 1, Math.floor((order.createdAt - periodStart) / 86400000))];
      bucket.orders++;
      if (paid(order)) bucket.revenueCents += order.totalCents || 0;
      hours[Number(hourFormat.format(order.createdAt))]++;
    }
    // 4.0.7: relatórios avançados são do Profissional. Sem o recurso,
    // o servidor entrega só o básico (hoje/período) e esvazia o avançado.
    const plan = await commercialPlan(uid);
    const reportsAdvanced = !plan || plan.features.has("reports");
    return {
      reportsAdvanced,
      marketing: reportsAdvanced ? {
        visits: origins.reduce((sum,o)=>sum+o.visits,0),
        linkedOrders: origins.filter(o=>o.visits && o.origin !== "muse").reduce((sum,o)=>sum+o.orders,0),
        couponOrders: paidPeriod.filter(({order})=>order.coupon).length,
        welcomeOrders: paidPeriod.filter(({order})=>order.coupon?.firstOrderOnly).length,
        couponDiscount: paidPeriod.reduce((sum,{order})=>sum+(order.coupon?.discountCents || 0),0),
      } : {visits:0,linkedOrders:0,couponOrders:0,welcomeOrders:0,couponDiscount:0},
      comparison: reportsAdvanced ? { previousCents: revenue(previous), previousOrders: previous.length, trend,
        peakHour: period.length ? hours.indexOf(Math.max(...hours)) : null,
        cancelled: period.filter(({order}) => ["cancelled", "rejected"].includes(order.status)).length }
        : {previousCents:0,previousOrders:0,trend:[],peakHour:null,cancelled:0},
      reviewsSummary: await reviews.publicSummary(uid),
      origins: reportsAdvanced ? origins : [],
      today: {
        orders: today.length,
        awaitingPix: today.filter(({ order }) => AWAITING.includes(order.status)).length,
        preparing: today.filter(({ order }) =>
          ["confirmed", "preparing", "ready"].includes(order.status)).length,
        delivered: today.filter(({ order, delivered }) =>
          delivered || order.status === "completed").length,
        revenueCents: revenue(today),
        paymentMethods: paymentSums(today),
        ...fulfillmentCounts(today),
        ...deliverySums(today),
        ...loyaltySums(today),
        ...promotionSums(today),
      },
      period: {
        days, orders: period.length, paidOrders: paidPeriod.length,
        revenueCents: revenue(period),
        avgTicketCents: paidPeriod.length
          ? Math.round(revenue(period) / paidPeriod.length) : 0,
        paymentMethods: reportsAdvanced ? paymentSums(period) : [],
        ...fulfillmentCounts(period),
        ...deliverySums(period),
        ...loyaltySums(period),
        ...promotionSums(period),
        topProducts: reportsAdvanced ? [...productTotals.values()]
          .sort((a, b) => b.qty - a.qty || b.revenueCents - a.revenueCents).slice(0, 10) : [],
      },
      generatedAt: now,
    };
  }

  // Expiração em lote (função agendada); a leitura também expira de forma
  // preguiçosa, então o agendador é só faxina/consistência.
  async function expireDue(limit = 100) {
    const now = clock();
    const snapshot = await db.ref("shopOrders")
      .orderByChild("expiresAt").endAt(now).limitToFirst(limit).once("value");
    let expired = 0;
    for (const order of Object.values(snapshot.val() || {})) {
      const before = order.status;
      const after = await lazyExpire(order);
      if (before !== "expired" && after?.status === "expired") expired += 1;
    }
    return { expired };
  }

  const choosePlan = require("./shop-plan-choice")({approvedStore,read,transact,clock,fail,enabled:imageOptions.commercialPlans});
  const subscription = require("./shop-subscriptions").subscriptions({
    read, transact, approvedStore, requireAdmin, key, text, intIn, fail, clock, ceiling: MAX_PRODUCTS, storeContract, effectiveContract, commercialPlans:imageOptions.commercialPlans,
  });
  const tables = require("./shop-tables").createTables({read,transact,approvedStore,
    storefrontBySlug,slugFromInput,catalogView,normalizeRequestedItems,priceItemOptions,fail,clock,intIn,sha256,MAX_TOTAL_CENTS,commercialPlan});
  const team = require("./shop-team").createTeam({
    tables, commercialPlan,
    db,read,transact,clock,approvedStore,storefrontBySlug,slugFromInput,
    fail,key,text,intIn,sha256,lazyExpire,
    runOrder: async (storeUid,uid,orderId,step) => {
      const allowed = {markPreparing,markReady,confirmPix,markPickedUp,confirmOnDeliveryPayment};
      fail(Object.hasOwn(allowed,step),"Operação inválida.");
      await allowed[step]({uid:storeUid,[staffActor]:{uid,step}}, {orderId,callCourier:false});
    },
  });
  const handler = async function shop(auth, data = {}, context = {}) {
    const { action, input } = data || {};
    switch (action) {
      case "startDirectPix":
      case "confirmDirectPix":
      case "blockDirectPix":
        fail(imageOptions.pixSecurity,"Serviço de segurança indisponível.","failed-precondition");
        return require("./shop-pix-security").security({approvedStore,transact,clock,fail,validPixKey,
          lookup:imageOptions.lookupOwner})(auth,action,input,context);
      case "table": return tables.handle(auth,input);
      case "teamTable":
      case "teamList":
      case "teamInvite":
      case "teamPrioritize":
      case "teamRole":
      case "teamGrants":
      case "teamRevoke":
      case "teamAccept":
      case "teamDesk":
      case "teamStock":
      case "teamOrder": return team(auth, action, input);
      case "previewPlanChoice": return choosePlan(auth,input,true);
      case "choosePlan": return choosePlan(auth,input,false);
      case "adminPlanGrants":
      case "adminPlanReview":
      case "myPlanReview":
      case "useAssistant":
      case "mySubscription":
      case "adminSubscriptions":
      case "adminSubscriptionRecord":
      case "adminConfirmMonthlyPayment":
      case "adminReverseMonthlyPayment":
      case "adminSavePlan":
      case "adminAssignSubscription":
      case "adminTrialCandidates":
      case "adminTrialReviewDecision":
      case "adminExtendTrial": return subscription(auth, action, input);
      case "getStorefront": return getStorefront(input);
      case "museStore": return getStorefront(input);
      case "quoteCart": return quoteCart(input);
      case "deliveryZones": return deliveryZones(input);
      case "weeklyFees": return require("./shop-weekly-fees")({read,transact,approvedStore,requireAdmin,fail,key,clock,validPixKey,commercialPlans:imageOptions.commercialPlans},auth,input);
      case "manageBoost": return manageBoost(auth,input);
      case "marketplace": return marketplace(input);
      case "createOrder": return createOrder(input, context);
      case "customerSupport":
      case "listSupport":
      case "updateSupport": return support(auth,action,input);
      case "orderStatus": return orderStatus(input);
      case "orderUpdates": return orderUpdates(input);
      case "reportPaid": return reportPaid(input);
      case "payCard": return payCard(input);
      case "submitReview": return reviews.submitReview(input);
      case "listReviews": return reviews.listReviews(auth, input);
      case "moderateReview": return reviews.moderateReview(auth, input);
      case "cancelScheduled": return cancelScheduled(input);
      case "rescheduleOrder": return rescheduleOrder(input);
      case "trackVisit": return trackVisit(input, context);
      case "customerProfile": return customers.customerProfile(input);
      case "updateCustomerProfile": return customers.updateCustomerProfile(input);
      case "deleteCustomerProfile": return customers.deleteCustomerProfile(input);
      case "exportCustomerData": return customers.exportCustomerData(input);
      case "adminStoreSales": return adminStoreSales(auth, input);
      case "deliveryCampaign": {
        if (input.stop !== true) {
          const { uid } = await approvedStore(auth);
          fail((await benefits(uid)).campaigns, "Campanhas requerem Premium.");
        }
        return customers.campaign(auth, input);
      }
      case "appOffers": return customers.appOffers(input);
      case "deliveryAccount": return customers.deliveryAccount(auth, input);
      case "customerAccount": return customers.customerAccount(auth, input);
      case "enableExpressProfile": return customers.enableExpressProfile(input);
      case "expressProfile": return customers.expressProfile(input);
      case "updateExpressProfile": return customers.expressProfile(input, true);
      case "crossStoreSuggestion": return customers.crossStoreSuggestion(input);
      case "revokeCrossStore": return customers.revokeCrossStore(input);
      case "shopPushStatus": return shopPushStatus(auth,input);
      case "myStore": return myStore(auth);
      case "saveStore": return saveStore(auth, input);
      case "approveStore": return approveStore(auth, input);
      case "listStoreApprovals": return listStoreApprovals(auth, input);
      case "adminSetStorePaused": return adminSetStorePaused(auth, input);
      case "savePix": return savePix(auth, input);
      case "setPaused": return setPaused(auth, input);
      case "saveCategory": return saveCategory(auth, input);
      case "deleteCategory": return deleteCategory(auth, input);
      case "financeReport":
      case "financeEntry":
      case "voidFinanceEntry":
      case "closeRegister":
      case "reopenRegister": return finance(auth,action,input);
      case "listStock": return stock.list(auth);
      case "saveStock": return stock.save(auth,input);
      case "saveProduct": return saveProduct(auth, input);
      case "reactivateArchived": return reactivateArchived(auth);
      case "deleteProduct": return deleteProduct(auth, input);
      case "listOrders": return listOrders(auth, input);
      case "confirmPix": return confirmPix(auth, input);
      case "rejectOrder": return rejectOrder(auth, input);
      case "markPreparing": return markPreparing(auth, input);
      case "markReady": return markReady(auth, input);
      case "markPickedUp": return markPickedUp(auth, input);
      case "confirmOnDeliveryPayment": return confirmOnDeliveryPayment(auth, input);
      case "callCourier": return callCourier(auth, input);
      case "trackingMessage": return trackingMessage(auth, input);
      case "saveCoupon": return saveCoupon(auth, input);
      case "deleteCoupon": return deleteCoupon(auth, input);
      case "savePromotion": return savePromotion(auth, input);
      case "deletePromotion": return deletePromotion(auth, input);
      case "pixTest": return pixTest(auth);
      case "connectMercadoPago": return connectMercadoPago(auth, input);
      case "setMercadoPagoEnabled": return setMercadoPagoEnabled(auth, input);
      case "disconnectMercadoPago": return disconnectMercadoPago(auth);
      case "mercadoPagoTest": return mercadoPagoTest(auth);
      case "importCatalog": return importCatalog(auth, input);
      case "dashboard": return dashboard(auth, input);
      case "customerMetrics":
      case "listCustomers": return customers.listCustomers(auth, input);
      case "exportCustomers": return customers.exportCustomers(auth, input);
      case "recordCustomerOutreach": return customers.recordCustomerOutreach(auth, input);
      case "uploadImage": return uploadImage(auth, input);
      case "removeImage": return removeImage(auth, input);
      default:
        throw new ShopError("invalid-argument", "Ação não suportada na loja própria.");
    }
  };
  handler.expireDue = expireDue;
  // Faxina da fidelidade (mesmo agendamento da expiração): conta
  // entregues/retirados que nenhuma tela sincronizou ainda.
  handler.syncLoyaltyDue = limit => loyalty.syncDue(limit);
  // Leitura pública das imagens (Function shopImage no index.js).
  handler.images = images;
  handler.mercadoPagoWebhook = mercadoPagoWebhook;
  return handler;
}

module.exports = { createShop, ShopError, openNow, slugify,
  validDeliveryDiscount, applyDeliveryDiscount };
