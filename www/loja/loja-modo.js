"use strict";
/* Loja própria — lógica de modo (demonstração x loja real), sem DOM e sem
 * rede, para poder ser testada em Node (loja-modo.test.cjs) e reusada pela
 * página. Contrato do backend: docs/LOJA-PROPRIA-BACKEND.md (PR #23),
 * Function callable `shop` com { action, input }. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LojaModo = api;
})(typeof self !== "undefined" ? self : this, function () {
  // Mesmo formato aceito pelo backend (validSlug em functions/shop.js).
  const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/;
  const RESERVED = new Set(["loja", "cadastro", "download", "rastreio", "admin", "api"]);

  function normalizeSlug(value) {
    const slug = String(value || "").trim().toLowerCase();
    return SLUG_RE.test(slug) && !RESERVED.has(slug) ? slug : null;
  }

  /* Slug da loja real, nesta ordem:
   * 1. ?loja=<slug> (forma que funciona sem rewrite novo de hosting);
   * 2. /loja/<slug> no caminho (só chega aqui se o hosting entregar esta
   *    página nesse caminho — hoje exigiria rewrite /loja/**, que NÃO é
   *    criado neste PR para não tocar nos rewrites existentes).
   * Sem slug válido => null => página é a demonstração identificada. */
  function slugFromUrl(search, pathname) {
    try {
      const fromQuery = new URLSearchParams(search || "").get("loja");
      if (fromQuery) return normalizeSlug(fromQuery);
    } catch { /* query malformada: cai para o caminho/demonstração */ }
    const parts = String(pathname || "").split("/").filter(Boolean);
    const i = parts.lastIndexOf("loja");
    if (i >= 0 && parts[i + 1]) {
      try { return normalizeSlug(decodeURIComponent(parts[i + 1])); }
      catch { return null; }
    }
    return null;
  }

  /* Estado público do link da loja quando getStorefront falha.
   * Pendente/bloqueada/inexistente são telas próprias (nunca a
   * demonstração fingindo que a loja não existe); só erro de rede/
   * serviço degrada para a demonstração identificada. O backend manda
   * details.storeStatus; a mensagem é reserva para backend antigo. */
  function storefrontErrorState(error) {
    const code = String(error?.code || "").replace(/^functions\//, "");
    const status = String(error?.details?.storeStatus || "");
    const message = String(error?.message || "");
    if (status === "pending" || /aguardando aprovação da Express/.test(message)) {
      return { kind: "pending", title: "Loja criada, aguardando aprovação",
        message: "Esta loja foi criada e está aguardando aprovação da Express. Ainda não recebe pedidos — volte depois da aprovação ou fale com a loja." };
    }
    if (status === "blocked" || /loja está bloqueada/.test(message)) {
      return { kind: "blocked", title: "Loja indisponível",
        message: "Esta loja está bloqueada na Express e não recebe pedidos no momento." };
    }
    if (code === "not-found" || code === "invalid-argument") {
      return { kind: "not-found", title: "Link de loja não encontrado",
        message: "Não encontramos uma loja neste endereço. Confira se o link está completo e correto, ou peça o link certo para a loja." };
    }
    return { kind: "unavailable", title: "Loja indisponível agora",
      message: "Não foi possível carregar a loja real agora." };
  }

  /* Aviso da degradação para a demonstração (só erro de rede/serviço;
   * pendente/bloqueada/inexistente têm tela própria, ver acima). */
  function fallbackNotice(error) {
    const state = storefrontErrorState(error);
    if (state.kind !== "unavailable") return state.message;
    const code = String(error?.code || "");
    if (code === "functions/unimplemented" || code === "functions/unavailable" ||
        code === "functions/deadline-exceeded" || code === "functions/internal") {
      return "A loja real ainda não está disponível neste endereço (serviço não publicado ou fora do ar). Você está vendo a demonstração — nenhum pedido real é feito aqui.";
    }
    return "Não foi possível carregar a loja real agora. Você está vendo a demonstração — nenhum pedido real é feito aqui.";
  }


  /* ---------- Retirada + formas finais de pagamento ----------
   * Dinheiro, Pix pela API do Mercado Pago e cartão online pelo
   * Mercado Pago. Débito/maquininha/Pix manual só em pedido antigo. */
  const PAYMENT_METHOD_IDS = ["cash", "pix", "credit", "debito"];
  const PAYMENT_LABELS = {
    pix: "Pix", credit: "Cartão de crédito",
    debito: "Cartão de débito", cash: "Dinheiro", debit: "Cartão de débito na maquininha",
  };
  const paymentLabel = (method) => PAYMENT_LABELS[method] || String(method || "");
  function normalizePickup(cfg) {
    return {
      enabled: cfg?.enabled === true,
      instructions: String(cfg?.instructions || "").trim().slice(0, 500),
      minutes: Math.min(480, Math.max(0, Math.round(Number(cfg?.minutes) || 0))),
    };
  }
  function normalizePaymentConfig(cfg) {
    const out = {};
    for (const method of PAYMENT_METHOD_IDS) {
      const raw = cfg?.[method];
      out[method] = {
        enabled: raw ? raw.enabled === true : !["cash","debito"].includes(method),
        feePercentBps: Math.min(3000,
          Math.max(0, Math.round(Number(raw?.feePercentBps) || 0))),
        feeFixedCents: Math.min(100000,
          Math.max(0, Math.round(Number(raw?.feeFixedCents) || 0))),
        feePayer: raw?.feePayer === "customer" ? "customer" : "store",
        releaseDays: method === "credit"
          ? ([0, 14, 30].includes(Number(raw?.releaseDays))
              ? Number(raw.releaseDays) : 30)
          : 0,
        ...(method === "credit" ? {
          maxInstallments: Math.min(12, Math.max(1,
            Math.round(Number(raw?.maxInstallments) || 1))),
          installmentFeePercentBps: Math.min(3000,
            Math.max(0, Math.round(Number(raw?.installmentFeePercentBps) || 0))),
        } : {}),
        ...(method === "cash" ? {
          feePercentBps: 0, feeFixedCents: 0,
          returnPolicy: ["delivery", "store", "automatic"]
            .includes(raw?.returnPolicy) ? raw.returnPolicy
            : raw?.returnPolicy === "percent" ? "automatic" : "delivery",
        } : {}),
      };
    }
    return out;
  }
  const percentText = (bps) =>
    `${(Number(bps) / 100).toFixed(2).replace(".", ",").replace(/,?0+$/, "")}%`;
  const processingRateBps = (method, installments = 1) =>
    (Number(method?.feePercentBps) || 0) +
    (Number(method?.installmentFeePercentBps) || 0) *
      Math.max(0, (Number(installments) || 1) - 1);
  function paymentFeeText(method, moneyFn, installments = 1) {
    if (method?.method === "pix" && method.provider === "manual") return "Pix com conferência manual";
    if (method?.method === "cash") {
      return "sem taxa de processamento · pagar em dinheiro na entrega ou retirada";
    }
    const bps = processingRateBps(method, installments);
    const fixed = Number(method?.feeFixedCents) || 0;
    const release = method?.method === "credit"
      ? Number(method.releaseDays) === 0 ? "liberação na hora"
        : `liberação em ${Number(method.releaseDays) || 30} dias`
      : "liberação na hora";
    const inst = method?.method === "credit"
      ? installments > 1 ? ` · ${installments}x` : " · à vista" : "";
    if (!bps && !fixed) {
      return `sem taxa de processamento configurada · ${release}${inst}`;
    }
    const parts = [];
    if (bps) parts.push(percentText(bps));
    if (fixed) parts.push(moneyFn ? moneyFn(fixed / 100) : `R$ ${(fixed / 100).toFixed(2).replace(".", ",")}`);
    return method?.feePayer === "store"
      ? `taxa de processamento de ${parts.join(" + ")} absorvida pela loja · ${release}${inst}`
      : `+ ${parts.join(" + ")} de taxa de processamento · ${release}${inst}`;
  }
  function enabledPaymentMethods(store) {
    if (Array.isArray(store?.paymentMethods)) {
      return store.paymentMethods
        .filter((m) => PAYMENT_METHOD_IDS.includes(m?.method) && m.enabled !== false)
        .map((m) => ({
          method: m.method,
          label: paymentLabel(m.method),
          enabled: true, automatic: m.method !== "cash" && m.provider !== "manual",
          provider: m.method === "cash" ? null : m.provider || "mercadopago", version:m.version || "",
          onDelivery: m.method === "cash",
          returnPolicy: m.method === "cash"
            ? (["delivery", "store", "automatic"].includes(m.returnPolicy)
                ? m.returnPolicy : "delivery") : undefined,
          feePercentBps: Math.max(0, Math.round(Number(m.feePercentBps) || 0)),
          installmentFeePercentBps: Math.max(0,
            Math.round(Number(m.installmentFeePercentBps) || 0)),
          feeFixedCents: Math.max(0, Math.round(Number(m.feeFixedCents) || 0)),
          feePayer: m.feePayer === "customer" ? "customer" : "store",
          releaseDays: m.method === "credit"
            ? ([0, 14, 30].includes(Number(m.releaseDays))
                ? Number(m.releaseDays) : 30) : 0,
          maxInstallments: m.method === "credit"
            ? Math.min(12, Math.max(1, Math.round(Number(m.maxInstallments) || 1)))
            : 1,
          feeText: String(m.feeText || ""),
        }))
        .sort((a, b) => PAYMENT_METHOD_IDS.indexOf(a.method) -
          PAYMENT_METHOD_IDS.indexOf(b.method));
    }
    return [];
  }
  /* Prévia igual ao servidor: repasse usa gross-up do percentual. */
  function paymentFeePreviewCents(method, baseCents, installments = 1) {
    if (!method || method.method === "cash" || (method.method === "pix" && method.provider === "manual") ||
        method.feePayer === "store") return 0;
    const base = Math.max(0, Math.round(Number(baseCents) || 0));
    const rateBps = processingRateBps(method, installments);
    const fixed = Math.max(0, Math.round(Number(method.feeFixedCents) || 0));
    if (!rateBps) return fixed;
    return Math.max(0,
      Math.ceil((base + fixed) * 10000 / (10000 - rateBps)) - base);
  }
  function paymentSummaryText(store) {
    const parts = [];
    for (const m of enabledPaymentMethods(store)) {
      const short = m.method === "cash" ? "Dinheiro"
        : m.method === "pix" ? "Pix" : m.method==="debito" ? "Cartão de débito" : "Cartão de crédito";
      if (!parts.includes(short)) parts.push(short);
    }
    return parts.join(" · ");
  }
  const isPickupOrder = (order) => order?.fulfillment === "pickup";
  const fulfillmentLabel = (order) =>
    isPickupOrder(order) ? "Retirada no local" : "Entrega";
  function orderPayment(order) {
    const raw = order?.payment || {};
    const method = ["pix", "credit", "cash", "debit", "debito"].includes(raw.method)
      ? raw.method : "pix";
    return {
      method,
      label: method === "credit" && raw.provider !== "mercadopago" &&
          !/online/i.test(String(raw.label || ""))
        ? "Cartão de crédito na maquininha" : paymentLabel(method),
      provider: raw.provider || "",
      automatic: raw.automatic === true || raw.provider === "mercadopago",
      installments: Math.max(1, Math.round(Number(raw.installments) || 1)),
      feeCents: Math.max(0, Math.round(Number(raw.feeCents ??
        order?.paymentFeeCents) || 0)),
      storeFeeCostCents: Math.max(0,
        Math.round(Number(raw.storeFeeCostCents) || 0)),
      actualFeeCents: raw.mercadoPago?.feeCents ?? null,
      netReceivedCents: raw.mercadoPago?.netReceivedCents ?? null,
      feePayer: raw.feePayer === "customer" ? "customer" : "store",
      feeText: String(raw.feeText || ""),
      changeForCents: Math.max(0, Math.round(Number(raw.changeForCents) || 0)),
      changeCents: Math.max(0, Math.round(Number(raw.changeCents) || 0)),
      collectBy: ["pix", "courier", "store", "mercadopago"].includes(raw.collectBy)
        ? raw.collectBy : (method === "pix" ? "pix"
          : isPickupOrder(order) ? "store" : "courier"),
      status: String(raw.status || (method === "pix" ? "" : "pending")),
    };
  }
  const paymentIsPaid = (order) =>
    ["paid", "confirmed", "received", "completed", "settled"]
      .includes(String(order?.payment?.status || "").toLowerCase());
  function customerPaymentInstruction(order, moneyFn) {
    const pay = orderPayment(order);
    if (pay.automatic || pay.method === "pix" || isTerminal(order) || paymentIsPaid(order)) return "";
    const when = isPickupOrder(order) ? "na retirada" : "na entrega";
    const what = pay.method === "cash" ? "em dinheiro"
      : pay.method === "debit" ? "no cartão de débito na maquininha"
      : "no cartão de crédito na maquininha";
    let text = `Pague ${moneyFn((Number(order?.totalCents) || 0) / 100)} ` +
      `${what} ${when}.`;
    if (pay.method === "cash" && pay.changeForCents > 0) {
      text += ` Troco para ${moneyFn(pay.changeForCents / 100)}` +
        (pay.changeCents > 0
          ? ` (troco de ${moneyFn(pay.changeCents / 100)}).` : ".");
    }
    return text;
  }
  function buildPaymentConfigInput(rows) {
    const config = {};
    let enabledCount = 0;
    const parsePercent = (value, label) => {
      const raw = String(value ?? "").trim().replace("%", "").replace(",", ".");
      const percent = raw === "" ? 0 : Number(raw);
      if (!Number.isFinite(percent) || percent < 0 || percent > 30) {
        return { error: `${label} entre 0% e 30%.` };
      }
      return { bps: Math.round(percent * 100) };
    };
    for (const method of PAYMENT_METHOD_IDS) {
      const row = rows?.[method] || {};
      if (method === "cash") {
        const returnPolicy = ["delivery", "store", "automatic"]
          .includes(row.returnPolicy) ? row.returnPolicy : "delivery";
        config[method] = { enabled: row.enabled === true,
          feePercentBps: 0, feeFixedCents: 0, feePayer: "store",
          releaseDays: 0, returnPolicy };
        if (config[method].enabled) enabledCount += 1;
        continue;
      }
      const base = parsePercent(row.percent,
        `Taxa percentual de ${paymentLabel(method)}`);
      if (base.error) return base;
      const extra = method === "credit"
        ? parsePercent(row.installmentPercent,
            "Taxa adicional por parcela do cartão")
        : { bps: 0 };
      if (extra.error) return extra;
      const fixedRaw = String(row.fixed ?? "").trim();
      const feeFixedCents = fixedRaw ? parseMoneyToCents(fixedRaw) : 0;
      if (feeFixedCents === null || feeFixedCents < 0) {
        return { error: `Taxa fixa de ${paymentLabel(method)} inválida (ex.: 0,50).` };
      }
      const releaseDays = method === "credit"
        ? Number(row.releaseDays ?? 30) : 0;
      if (method === "credit" && ![0, 14, 30].includes(releaseDays)) {
        return { error: "Prazo do cartão: na hora, 14 ou 30 dias." };
      }
      const maxInstallments = method === "credit"
        ? Number(row.maxInstallments ?? 1) : 1;
      if (method === "credit" &&
          (!Number.isInteger(maxInstallments) ||
            maxInstallments < 1 || maxInstallments > 12)) {
        return { error: "Máximo de parcelas entre 1 e 12." };
      }
      config[method] = {
        enabled: row.enabled === true,
        feePercentBps: base.bps,
        feeFixedCents,
        feePayer: row.feePayer === "customer" ? "customer" : "store",
        releaseDays,
        ...(method === "credit" ? {
          maxInstallments, installmentFeePercentBps: extra.bps } : {}),
      };
      if (config[method].enabled) enabledCount += 1;
    }
    if (!enabledCount) {
      return { error: "Ative Dinheiro, Pix ou cartão de crédito." };
    }
    return { input: config };
  }
  // saveStore mantém no servidor os campos omitidos. Horários lidos do
  // RTDB podem ser arrays com dias nulos. Só a aba Horários envia hours.
  function buildStorePayload(changes) {
    const payload = { ...changes };
    if (Array.isArray(payload.hours)) {
      payload.hours = Object.fromEntries(Object.entries(payload.hours)
        .filter(([, range]) => range != null));
    }
    if (Array.isArray(payload.areas) && !payload.areas.length) delete payload.areas;
    return payload;
  }

  function buildPickupInput(form) {
    const instructions = String(form?.instructions || "").trim();
    if (instructions.length > 300) {
      return { error: "Use até 300 caracteres nas instruções de retirada." };
    }
    const minutes = Number(form?.minutes ?? 0);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 480) {
      return { error: "Tempo de retirada entre 0 e 480 minutos." };
    }
    return { input: {
      enabled: form?.enabled === true,
      instructions,
      minutes,
    } };
  }

  /* Fidelidade simples (espelho do servidor, shop-loyalty.js): a
   * cada X pedidos concluídos, benefício de uso único (desconto nos
   * produtos, entrega grátis ou brinde), custo da loja, sem acumular
   * com cupom e sem reduzir o valor do motoboy. Só conta com o
   * consentimento de guardar dados nesta loja. */
  const LOYALTY_TYPES = ["percent", "fixed", "free_delivery", "gift", "cashback"];
  function normalizeLoyalty(cfg) {
    const benefitType = LOYALTY_TYPES.includes(cfg?.benefitType)
      ? cfg.benefitType : "percent";
    return {
      enabled: cfg?.enabled === true,
      ordersRequired: Math.min(50, Math.max(benefitType === "cashback" ? 1 : 2,
        Math.round(Number(cfg?.ordersRequired) || 5))),
      benefitType,
      value: Math.max(0, Math.round(Number(cfg?.value) || 0)),
      giftDescription: String(cfg?.giftDescription || "").trim().slice(0, 120),
      benefitValidityDays: Math.min(365, Math.max(1,
        Math.round(Number(cfg?.benefitValidityDays) || 30))),
      minOrderCents: Math.max(0,
        Math.round(Number(cfg?.minOrderCents) || 0)),
      benefitLabel: String(cfg?.benefitLabel || ""),
      description: String(cfg?.description || ""),
    };
  }
  function loyaltyBenefitLabel(cfg, moneyFn) {
    const c = normalizeLoyalty(cfg);
    if (c.benefitLabel) return c.benefitLabel;
    if (c.benefitType === "cashback") return `${c.value}% de crédito sobre os produtos após descontos do pedido que completa a meta`;
    return c.benefitType === "percent"
      ? `${c.value}% de desconto nos produtos`
      : c.benefitType === "fixed"
        ? `${moneyFn(c.value / 100)} de desconto nos produtos`
        : c.benefitType === "free_delivery" ? "entrega grátis"
          : `brinde: ${c.giftDescription}`;
  }
  function loyaltyLabel(cfg, moneyFn) {
    const c = normalizeLoyalty(cfg);
    if (!c.enabled) return "";
    if (c.description) return c.description;
    return (c.ordersRequired === 1 ? "A cada pedido concluído nesta loja, " :
      `A cada ${c.ordersRequired} pedidos concluídos nesta loja, `) +
      `você ganha ${loyaltyBenefitLabel(c, moneyFn)}` +
      (c.minOrderCents
        ? ` (a partir de ${moneyFn(c.minOrderCents / 100)} em produtos)` : "") +
      `. Vale por ${c.benefitValidityDays} dia(s), uso único, não ` +
      "acumula com cupom nem com promoção (com promoção no pedido, ele fica guardado). Para contar, aceite guardar seus dados nesta loja.";
  }
  /* Formulário do dashboard -> loyalty do saveStore. */
  function buildLoyaltyInput(form) {
    const benefitType = LOYALTY_TYPES.includes(form?.benefitType)
      ? form.benefitType : "percent";
    const ordersRequired = Math.round(Number(form?.ordersRequired) || 0);
    if (ordersRequired < (benefitType === "cashback" ? 1 : 2) || ordersRequired > 50) {
      return { error: `Pedidos para ganhar o benefício: entre ${benefitType === "cashback" ? 1 : 2} e 50.` };
    }
    const benefitValidityDays = Math.round(
      Number(form?.benefitValidityDays) || 0);
    if (benefitValidityDays < 1 || benefitValidityDays > 365) {
      return { error: "Validade do benefício: entre 1 e 365 dias." };
    }
    const minOrderCents = form?.minOrder ? parseMoneyToCents(form.minOrder) : 0;
    if (minOrderCents === null || minOrderCents < 0) {
      return { error: "Pedido mínimo do benefício inválido." };
    }
    let value = 0;
    if (benefitType === "percent" || benefitType === "cashback") {
      value = Math.round(Number(String(form?.value || "").replace(",", ".")) || 0);
      if (value < 1 || value > 90) {
        return { error: "Desconto de fidelidade entre 1% e 90%." };
      }
    } else if (benefitType === "fixed") {
      value = parseMoneyToCents(form?.value);
      if (!value || value < 1) {
        return { error: "Informe o valor do desconto de fidelidade em reais." };
      }
    }
    const giftDescription = String(form?.giftDescription || "").trim().slice(0, 120);
    if (benefitType === "gift" && !giftDescription) {
      return { error: "Descreva o item/brinde da fidelidade (ex.: 1 pudim)." };
    }
    return { input: {
      enabled: form?.enabled === true, ordersRequired, benefitType,
      value, giftDescription, benefitValidityDays, minOrderCents,
    } };
  }
  /* Texto de progresso do Meu perfil/checkout a partir da visão do
   * servidor (customerProfile.loyalty). */
  function loyaltyProgressText(loyalty, moneyFn) {
    if (!loyalty) return "";
    if (loyalty.message) return loyalty.message;
    if (!loyalty.enabled && !(loyalty.benefits || []).length) return "";
    if ((loyalty.benefits || []).length) {
      return "Você tem benefício de fidelidade disponível nesta loja.";
    }
    return `${loyalty.progress || 0} de ${loyalty.ordersRequired || 5} ` +
      `pedidos concluídos para ganhar ${loyaltyBenefitLabel(loyalty, moneyFn)}.`;
  }

  /* O que falta configurar antes de vender (aviso do lojista pendente). */
  function missingSetup({ productCount = 0, pixConfigured = false, hours = null,
      paymentConfigured = false } = {}) {
    const missing = [];
    if (!productCount) missing.push("catálogo com produtos");
    if (!pixConfigured && !paymentConfigured) missing.push("forma de pagamento");
    if (!hours || !Object.keys(hours).length) missing.push("horários de funcionamento");
    return missing;
  }

  /* Checklist de prontidão da loja real aprovada (ou pendente): o que
   * falta para receber pedidos, com a aba de cada item. Loja aprovada
   * mas incompleta NÃO é protótipo — é loja real em configuração. */
  function setupChecklist({ productCount = 0, pixConfigured = false,
      hours = null, areas = [], paymentConfigured = false,
      pickupEnabled = false } = {}) {
    return [
      { id: "produtos", section: "catalogo", done: productCount > 0,
        title: "Produtos no catálogo",
        hint: productCount > 0 ? `${productCount} produto(s) cadastrado(s)`
          : "Cadastre pelo menos um produto com preço" },
      { id: "pix", section: "pix",
        done: pixConfigured === true || paymentConfigured === true,
        title: "Formas de pagamento",
        hint: pixConfigured || paymentConfigured
          ? "Dinheiro e/ou Mercado Pago configurado"
          : "Ative Dinheiro ou conecte o Mercado Pago" },
      { id: "horarios", section: "horarios",
        done: Boolean(hours && Object.keys(hours).length),
        title: "Horários de funcionamento",
        hint: hours && Object.keys(hours).length ? "Horários definidos"
          : "Defina os dias e horários em que a loja abre" },
      { id: "entrega", section: "entrega",
        done: (Array.isArray(areas) && areas.length > 0) || pickupEnabled === true,
        title: "Entrega ou retirada",
        hint: Array.isArray(areas) && areas.length
          ? `${areas.length} área(s) atendida(s)${pickupEnabled ? " · retirada no local ativada" : ""}`
          : pickupEnabled ? "Retirada no local ativada"
          : "Escolha as regiões atendidas ou ative a retirada no local" },
    ];
  }
  const setupMissing = (input) =>
    setupChecklist(input).filter((i) => !i.done);

  /* Aviso para o cliente de loja real aprovada mas ainda sem receber
   * pedidos por configuração incompleta. Sem dados de exemplo. */
  function customerSetupNotice(store) {
    if (!store || store.acceptingOrders === true) return "";
    const missing = setupMissing({
      productCount: Array.isArray(store.products) ? store.products.length : 0,
      pixConfigured: store.pixConfigured === true,
      paymentConfigured: enabledPaymentMethods(store).length > 0,
      pickupEnabled: normalizePickup(store.pickup).enabled,
      hours: store.hours || null,
      areas: store.areas || [],
    });
    if (!missing.length) return "";
    return `${store.name || "Esta loja"} ainda está terminando a configuração ` +
      `(${missing.map((i) => i.title.toLowerCase()).join(", ")}) e ainda não recebe ` +
      `pedidos por este link. Volte em breve ou fale direto com a loja.`;
  }

  function approvalStatusLabel(status) {
    if (status === "approved") return "Aprovada";
    if (status === "blocked") return "Bloqueada";
    return "Aguardando aprovação";
  }

  function acceptingLabel(store) {
    if (!store) return "Indisponível";
    if (store.approvalStatus === "blocked") return "Loja bloqueada";
    if (store.approvalStatus && store.approvalStatus !== "approved") {
      return "Aguardando aprovação";
    }
    if (store.paused) return "Loja pausada";
    if (!store.openNow) return "Loja fechada";
    const methods = enabledPaymentMethods(store);
    if (!methods.length && !store.pixConfigured) {
      return "Pagamento não configurado";
    }
    if ((!Array.isArray(store.areas) || store.areas.length === 0) &&
        !normalizePickup(store.pickup).enabled) return "Sem área de entrega";
    return "Aberta agora";
  }

  /* Aberta agora no fuso da loja (mesma regra do servidor em
   * functions/shop.js): sem horários definidos, aberta; horário que
   * vira a madrugada conta no dia seguinte. */
  function openNowAt(hours, now = Date.now()) {
    if (!hours || !Object.keys(hours).length) return true;
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Sao_Paulo", weekday: "short",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(now));
    const get = (type) => parts.find((part) => part.type === type)?.value;
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
      .indexOf(get("weekday"));
    const minutes = Number(get("hour")) * 60 + Number(get("minute"));
    const toMinutes = (value) => {
      const [hour, minute] = String(value).split(":").map(Number);
      return hour * 60 + minute;
    };
    const today = hours[String(weekday)] || hours[weekday];
    if (today?.open && today?.close) {
      const open = toMinutes(today.open), close = toMinutes(today.close);
      if (close > open && minutes >= open && minutes < close) return true;
      if (close <= open && minutes >= open) return true;
    }
    const yesterday = hours[String((weekday + 6) % 7)] || hours[(weekday + 6) % 7];
    if (yesterday?.open && yesterday?.close) {
      const open = toMinutes(yesterday.open), close = toMinutes(yesterday.close);
      if (close <= open && minutes < close) return true;
    }
    return false;
  }

  // A mesma base do servidor: itens e adicionais antes de descontos, sem frete.
  function minimumProgress(minimum, subtotal) {
    const target = Number.isSafeInteger(minimum) && minimum > 0 ? minimum : 0;
    const value = Math.max(0, subtotal || 0);
    return { target, value: Math.min(value, target), missing: Math.max(0, target - value) };
  }

  /* Prévia do cliente para o lojista logado, montada SÓ dos dados reais
   * da conta (payload do myStore ou estado do dashboard): nome, logo,
   * capa, descrição, produtos disponíveis de categorias ativas, áreas
   * com taxa do servidor e situação de aprovação/configuração. Conta
   * sem loja (storefront null ou sem nome) devolve null — a tela mostra
   * o estado vazio/checklist, nunca a loja de exemplo. */
  function ownerPreviewStore(data, now = Date.now()) {
    const sf = data?.storefront || data?.store || null;
    if (!sf || !String(sf.name || "").trim()) return null;
    const categories = (Array.isArray(data.categories) ? data.categories : [])
      .filter((c) => c.active !== false);
    const activeIds = new Set(categories.map((c) => String(c.id)));
    const products = (Array.isArray(data.products) ? data.products : [])
      .filter((p) => p.available !== false && (!p.stock?.enabled || p.stock.quantity > 0) && activeIds.has(String(p.categoryId)))
      .map(p=>{
        if (!p.primaryPhoto && !data.photoLimit) return p;
        const photos = [...new Set([p.photoUrl,...(p.gallery || [])].filter(Boolean))];
        const primary = photos.includes(p.primaryPhoto) ? p.primaryPhoto : photos[0];
        return {...p,photoUrl:primary || "",gallery:photos.filter(url=>url !== primary).slice(0,(data.photoLimit || 5)-1)};
      });
    const zones = (Array.isArray(data.zones) ? data.zones : [])
      .filter((z) => z && z.zone && Number.isFinite(Number(z.deliveryFeeCents)));
    const wanted = Array.isArray(sf.areas) ? sf.areas : [];
    const areas = wanted.length
      ? zones.filter((z) => wanted.includes(z.zone))
      : zones;
    const pixConfigured = data.mercadoPago?.connected === true &&
      data.mercadoPago?.enabled !== false;
    const paused = sf.paused === true || Number(sf.pauseUntil) > now;
    const openNow = openNowAt(sf.hours || null, now);
    const pickup = normalizePickup(sf.pickup || data.pickup);
    const paymentConfig = normalizePaymentConfig(
      sf.paymentConfig || data.paymentConfig);
    const paymentMethods = enabledPaymentMethods(
      { paymentMethods: sf.paymentMethods || data.paymentMethods,
        paymentConfig });
    const missing = setupMissing({
      productCount: products.length, pixConfigured,
      paymentConfigured: paymentMethods.length > 0,
      pickupEnabled: pickup.enabled,
      hours: sf.hours || null, areas,
    });
    return {
      slug: sf.slug || "", name: String(sf.name).trim(),
      description: sf.description || "", category: sf.category || "",
      logoUrl: isHttpsUrl(sf.logoUrl) ? sf.logoUrl : "",
      coverUrl: isHttpsUrl(sf.coverUrl) ? sf.coverUrl : "",
      accent: sf.accent || "",
      hours: sf.hours || null, openNow, paused,
      approvalStatus: sf.approvalStatus || null,
      prepMinutes: sf.prepMinutes ?? null,
      minOrderCents: sf.minOrderCents || 0,
      rating: sf.rating || data.rating || undefined,
      deliveryDiscount: normalizeDeliveryDiscount(sf.deliveryDiscount),
      loyalty: normalizeLoyalty(sf.loyalty || data.loyalty),
      pixConfigured, pickup, paymentConfig, paymentMethods,
      scheduling: {
        enabled: sf.schedulingEnabled !== false,
        leadMinutes: Number.isSafeInteger(sf.scheduleLeadMinutes)
          ? sf.scheduleLeadMinutes : 60,
        maxDays: Number.isSafeInteger(sf.scheduleMaxDays)
          ? sf.scheduleMaxDays : 7,
      },
      // Só recebe pedido de verdade aprovada, aberta, com Pix, área e
      // catálogo — igual ao link público, sem fingir loja pronta.
      acceptingOrders: sf.approvalStatus === "approved" && openNow &&
        !paused && !missing.length,
      areas, categories, products,
      combos: Array.isArray(data.combos) ? data.combos : [],
      promotions: Array.isArray(data.promotions) ? data.promotions : [],
    };
  }

  /* O que a visão do cliente mostra em cada situação. Regra central do
   * login: demonstração só sem sessão E com escolha explícita; logado
   * (ou carregando/negado) nunca cai nos dados de exemplo. Link público
   * (?loja=) é sempre a loja real daquele endereço. */
  function customerPreviewKind({ slug = null, dashMode = "demo",
      demoChosen = false, hasStorefront = false, adminOnly = false } = {}) {
    if (slug) return "public";
    if (dashMode === "loading") return "loading";
    if (dashMode === "denied" || dashMode === "error") return "blocked";
    if (dashMode === "real") {
      return hasStorefront && !adminOnly ? "real" : "empty";
    }
    return demoChosen ? "demo" : "login";
  }

  /* Catálogo do servidor -> formato que a página já renderiza.
   * Preço exibido é prévia; quem precifica o pedido é o servidor. */
  // A sacola salva só identificadores e quantidades. O catálogo atual
  // determina quais combinações continuam disponíveis e a que preço.
  function cartSnapshot(lines, now) {
    return {expires:now + 86400000,lines:lines.map(line=>({
      productId:String(line.productId),qty:line.qty,
      options:(line.options || []).map(({groupId,optionId})=>({groupId,optionId})),
    }))};
  }
  function savedBags(storage, stores, now) {
    const result = [];
    for (const store of stores) {
      // Recuperação de sacola é recurso do plano (servidor informa);
      // sem o campo (servidor antigo) mantém o comportamento atual.
      if (!SLUG_RE.test(store.slug) || store.recovery === false) continue;
      const key = "express.delivery.bag.v1."+store.slug;
      try {
        const raw = storage.getItem(key);
        if (!raw) continue;
        const bag = JSON.parse(raw);
        if (!Number.isFinite(bag?.expires)) continue;
        if (bag.expires <= now) {
          if (storage.getItem(key) === raw) storage.removeItem(key);
          continue;
        }
        if (bag.showInMarket !== true || bag.expires > now+86400000 ||
            !Array.isArray(bag.lines) || !bag.lines.length || bag.lines.length>100 ||
            !bag.lines.every(l=>typeof l?.productId==="string" && Number.isInteger(l.qty) &&
              l.qty>=1 && l.qty<=99 && Array.isArray(l.options))) continue;
        result.push({store,key,expires:bag.expires,count:bag.lines.reduce((n,l)=>n+l.qty,0)});
      } catch { /* Uma entrada ilegível não impede a consulta das demais. */ }
    }
    return result.sort((a,b)=>b.expires-a.expires);
  }
  function recoverCart(snapshot,products,now) {
    if (!Number.isFinite(snapshot?.expires) || snapshot.expires <= now ||
        !Array.isArray(snapshot.lines)) return [];
    const result = [];
    for (const line of snapshot.lines.slice(0,100)) {
      const product = products.find(p=>String(p.id)===line?.productId && p.available !== false);
      if (!product || !Number.isInteger(line.qty) || line.qty<1 || line.qty>99 ||
          !Array.isArray(line.options)) continue;
      const groups = product.optionGroups || [];
      const options = [];
      for (const selected of line.options) {
        const group = groups.find(g=>g.id===selected?.groupId);
        const option = group?.options.find(o=>o.id===selected.optionId && o.available !== false);
        if (option && !options.some(o=>o.groupId===group.id && o.optionId===option.id))
          options.push({groupId:group.id,optionId:option.id});
      }
      if (options.length !== line.options.length || groups.some(g=>{
        const n = options.filter(o=>o.groupId===g.id).length;
        return n < g.min || n > g.max;
      })) continue;
      result.push({productId:line.productId,qty:line.qty,options,note:""});
    }
    return result;
  }

  function mapCatalog(store) {
    const catName = new Map((store?.categories || []).map((c) => [String(c.id), c.name]));
    const mapped = (store?.products || []).map((p) => ({
      id: String(p.id),
      cat: catName.get(String(p.categoryId)) || "Cardápio",
      name: String(p.name || ""),
      desc: String(p.description || ""),
      price: (Number(p.priceCents) || 0) / 100,
      // Promoção vigente vinda do servidor: preço original fica em
      // `price` (sacola soma o cheio e o desconto entra separado,
      // igual ao servidor); promoPrice é o preço promocional exibido.
      promoPrice: p.promoPriceCents !== null && p.promoPriceCents !== undefined
          && Number.isFinite(Number(p.promoPriceCents))
        ? Number(p.promoPriceCents) / 100 : null,
      promoDiscountCents: Number(p.promoDiscountCents) || 0,
      promotion: p.promotion || null,
      promotions: Array.isArray(p.promotions) ? p.promotions : [],
      available: p.available !== false,
      featured: p.featured === true,
      gallery: Array.isArray(p.gallery) ? p.gallery.filter(isHttpsUrl).slice(0,4) : [],
      photoUrl: /^https:\/\//.test(p.photoUrl || "") ? p.photoUrl : "",
      hue: 210,
      initials: String(p.name || "LO").slice(0, 2).toUpperCase(),
      // Grupos de montagem (açaí: tamanho/cobertura/frutas/complementos).
      optionGroups: (Array.isArray(p.optionGroups) ? p.optionGroups : []).map((g) => ({
        id: String(g.id), name: String(g.name || ""),
        min: Number(g.min) || 0, max: Number(g.max) || 1,
        options: (Array.isArray(g.options) ? g.options : []).map((o) => ({
          id: String(o.id), name: String(o.name || ""),
          price: (Number(o.priceCents) || 0) / 100,
          available: o.available !== false,
        })),
      })),
    }));
    // Combos vigentes entram como itens compráveis da categoria
    // "Combos e promoções" (id combo:<id> vira comboId no pedido).
    const combos = (Array.isArray(store?.combos) ? store.combos : [])
      .filter((c) => c && c.available !== false)
      .map((c) => ({
        id: `combo:${c.id}`, comboId: String(c.id), isCombo: true,
        cat: "Combos e promoções", name: String(c.name || "Combo"),
        desc: [c.description,
          (c.items || []).map((i) => `${i.qty}x ${i.name}`).join(", ")]
          .filter(Boolean).join(" · "),
        price: (Number(c.originalPriceCents) || 0) / 100,
        promoPrice: (Number(c.priceCents) || 0) / 100,
        promoDiscountCents: Number(c.savingsCents) || 0,
        promotion: { id: String(c.id), name: String(c.name || "Combo"),
          type: "combo", label: "Combo" },
        promotions: [],
        available: true, featured: true, photoUrl: "", hue: 150,
        initials: "CB", optionGroups: [],
      }));
    return [...combos, ...mapped];
  }

  /* Prévia local do desconto promocional da sacola (centavos). Quem
   * vale é o servidor (quoteCart/createOrder); aqui é só para a
   * sacola/demonstração não mostrarem total sem a promoção. */
  function promotionPreviewCents(cart, products) {
    const byId = new Map((products || []).map((p) => [String(p.id), p]));
    let total = 0;
    const buyGroups = new Map();
    for (const line of cart || []) {
      const product = byId.get(String(line.productId));
      if (!product) continue;
      const qty = Math.max(0, Number(line.qty) || 0);
      if (product.promoPrice !== null && product.promoPrice !== undefined) {
        total += Math.round((product.price - product.promoPrice) * 100) * qty;
        continue;
      }
      const promo = product.promotion;
      if (promo?.type === "buy_x_pay_y" && promo.buyQty > promo.payQty) {
        const optionsTotal = (line.options || []).reduce((sum, sel) => {
          const group = (product.optionGroups || [])
            .find((g) => String(g.id) === String(sel.groupId));
          const option = group?.options
            .find((o) => String(o.id) === String(sel.optionId));
          return sum + (Number(option?.price) || 0);
        }, 0);
        const unitCents = Math.round((product.price + optionsTotal) * 100);
        const group = buyGroups.get(String(promo.id)) ||
          { buyQty: promo.buyQty, payQty: promo.payQty, units: [] };
        for (let i = 0; i < qty; i += 1) group.units.push(unitCents);
        buyGroups.set(String(promo.id), group);
      }
    }
    for (const group of buyGroups.values()) {
      const free = Math.floor(group.units.length / group.buyQty) *
        (group.buyQty - group.payQty);
      total += group.units.sort((a, b) => a - b)
        .slice(0, free).reduce((sum, v) => sum + v, 0);
    }
    return total;
  }

  /* Payload de createOrder conforme o contrato. Nenhum preço vai daqui:
   * só productId/qty/escolhas; itens, adicionais, taxa e total são
   * recalculados no servidor. A sacola é uma lista de linhas (o mesmo
   * produto pode entrar em montagens diferentes); Map antigo também é
   * aceito por compatibilidade. */
  function buildCreateOrderInput({ slug, requestId, cart, form }) {
    const lines = Array.isArray(cart)
      ? cart.map((line) => ({
          ...(line.comboId || String(line.productId).startsWith("combo:")
            ? { comboId: String(line.comboId ||
                String(line.productId).slice("combo:".length)) }
            : { productId: String(line.productId) }),
          qty: line.qty,
          ...(line.note ? { note: String(line.note) } : {}),
          ...(Array.isArray(line.options) && line.options.length
            ? { options: line.options.map((o) => ({
                groupId: String(o.groupId), optionId: String(o.optionId) })) }
            : {}),
        }))
      : [...cart.entries()].map(([productId, qty]) => ({ productId: String(productId), qty }));
    return {
      slug,
      requestId,
      items: lines,
      fulfillment: form.fulfillment === "pickup" ? "pickup" : "delivery",
      paymentMethod: PAYMENT_METHOD_IDS.includes(form.paymentMethod)
        ? form.paymentMethod : "pix",
      ...(form.paymentMethod === "credit"
        ? { installments: Math.min(12, Math.max(1,
            Math.round(Number(form.installments) || 1))) } : {}),
      ...(form.paymentMethod === "cash" &&
          Math.round(Number(form.changeForCents) || 0) > 0
        ? { changeForCents: Math.round(Number(form.changeForCents)) } : {}),
      customer: {
        name: form.nome.trim(),
        phone: form.telefone.replace(/\D/g, ""),
        street: form.fulfillment === "pickup" ? "" : form.rua.trim(),
        number: form.fulfillment === "pickup" ? "" : form.numero.trim(),
        complement: form.fulfillment === "pickup" ? ""
          : (form.complemento || "").trim(),
        reference: form.fulfillment === "pickup" ? ""
          : (form.referencia || "").trim(),
      },
      ...(form.fulfillment === "pickup" ? {}
        : { neighborhood: form.bairroNome.trim() }),
      ...(form.scheduledFor ? { scheduledFor: form.scheduledFor } : {}),
      ...(form.origin ? { origin: form.origin } : {}),
      ...((form.cupom || "").trim() ? { couponCode: form.cupom.trim().toUpperCase() } : {}),
      ...((form.loyaltyCode || "").trim()
        ? { loyaltyCode: form.loyaltyCode.trim().toUpperCase() } : {}),
      ...(form.customerToken ? { customerToken: String(form.customerToken) } : {}),
      ...(form.useLoyalty === false ? { useLoyalty: false } : {}),
      ...(form.fulfillment === "pickup" ? {} : { selectedZone: form.zona }),
      notes: (form.observacao || "").trim(),
      ...(form.fulfillment !== "pickup" && form.addressId
        ? { addressId: String(form.addressId) } : {}),
      ...(form.fulfillment !== "pickup" && (form.addressLabel || "").trim()
        ? { addressLabel: form.addressLabel.trim().slice(0, 30) } : {}),
      ...(form.fulfillment !== "pickup" && form.addressMakePrimary === true
        ? { addressMakePrimary: true } : {}),
      ...(form.consent ? { customerConsent: {
        explicit: true,
        reuse: form.consent.reuse === true,
        storeOffers: form.consent.storeOffers === true,
        expressOffers: form.consent.expressOffers === true,
        crossStore: form.consent.crossStore === true,
        ...(form.consent.crossStoreRevoke === true
          ? { crossStoreRevoke: true } : {}),
      } } : {}),
    };
  }

  /* Cotação do servidor (quoteCart): mesmos campos de fechamento,
   * sem cliente — itens, entrega/retirada, pagamento, parcelas/troco, cupom. */
  function buildQuoteCartInput({ slug, cart, form }) {
    const full = buildCreateOrderInput({ slug, requestId: "", cart,
      form: { nome: "", telefone: "", rua: "", numero: "", ...form } });
    const { requestId, customer, notes, customerConsent, ...quote } = full;
    return quote;
  }

  /* GPS -> sugestão editável (nunca endereço confirmado sozinho).
   * A coordenada fica no aparelho: a página consulta o OpenStreetMap
   * (Nominatim, gratuito) só quando o cliente toca em "Usar minha
   * localização", e só rua/número/bairro conferidos por ele vão ao
   * pedido. Sem serviço pago; se falhar, preenchimento manual. */
  function gpsSuggestionFromNominatim(payload) {
    const a = payload?.address || {};
    const neighborhood = String(a.suburb || a.neighbourhood ||
      a.city_district || a.quarter || "").trim();
    const street = String(a.road || a.pedestrian || a.residential || "").trim();
    const number = String(a.house_number || "").trim();
    const city = String(a.city || a.town || a.municipality || "").trim();
    if (!neighborhood && !street) return null;
    return { street, number, neighborhood, city,
      display: [street, number, neighborhood].filter(Boolean).join(", ") };
  }
  const normPlace = (v) => String(v || "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim();
  /* Região correspondente ao bairro sugerido, só quando o nome do
   * bairro casa com uma zona vigente do servidor (mesma regra do
   * backend). Sem casamento, null: o cliente confirma a região e o
   * servidor recalcula/valida a taxa pelo bairro confirmado. */
  function matchZoneForNeighborhood(neighborhood, zones) {
    const target = normPlace(neighborhood);
    if (!target) return null;
    const list = (Array.isArray(zones) ? zones : [])
      .map((z) => (typeof z === "string" ? z : z?.zone)).filter(Boolean);
    return list.find((zone) => normPlace(zone) === target) ||
      list.find((zone) =>
        normPlace(zone.replace(/\s*\([^)]*\)\s*$/, "")) === target) || null;
  }
  /* Bairros conhecidos de Aracruz (Fabio, 2026-12-26): sede pela Lei
   * 3.240/2009 sem Barra do Riacho (na prática orla, zona própria),
   * mais loteamentos novos. Lista só sugere nome/zona; a tarifa é
   * sempre a da zona vigente no servidor. Bairro fora da lista:
   * cliente digita e escolhe a região; loja confirma, sem tarifa
   * inventada. Cupido tem dois trechos (viaduto): quem escolhe é o
   * cliente, nunca automático. */
  const SEDE_NEIGHBORHOODS = ["Bela Vista", "Centro", "Centro Empresarial",
    "De Carli", "Fátima", "Guanabara", "Guaxindiba", "Itaputera",
    "Jardins", "Jequitibá", "Limão", "Morobá", "Nova Conquista",
    "Novo Jequitibá", "Planalto", "Polivalente", "Primavera",
    "Santa Luzia", "Santa Marta", "São Clemente", "São Marcos",
    "Sauaçu", "Segato", "Vila Nova", "Vila Rica", "Valle Verde"];
  const OTHER_NEIGHBORHOODS = ["Barra do Riacho", "Barra do Sahy",
    "Coqueiral", "Cupido", "Guaraná", "Itaparica", "Jacupemba",
    "Mar Azul", "Pontal do Piraqueaçu", "Praia dos Padres",
    "Praia Formosa", "Putiri", "Recanto Feliz", "Santa Cruz",
    "Santa Rosa", "São Francisco", "São José", "Sauê",
    "Vila do Riacho", "Villa Santi", "Park Verde"];
  const ARACRUZ_NEIGHBORHOODS = [...SEDE_NEIGHBORHOODS,
    ...OTHER_NEIGHBORHOODS].sort((a, b) => a.localeCompare(b, "pt-BR"));
  function zoneForNeighborhood(neighborhood, zones) {
    const target = normPlace(neighborhood);
    if (!target) return null;
    const list = (Array.isArray(zones) ? zones : [])
      .map((z) => (typeof z === "string" ? z : z?.zone)).filter(Boolean);
    if (target === "cupido") return null; // trecho do viaduto: cliente escolhe
    if (SEDE_NEIGHBORHOODS.some((n) => normPlace(n) === target)) {
      return list.find((z) => /sede/i.test(z)) || null;
    }
    return matchZoneForNeighborhood(neighborhood, list) ||
      list.find((z) => normPlace(z).startsWith(target + " ")) || null;
  }
  /* CEP (ViaCEP, gratuito, sem chave): só rua/bairro/cidade viram
   * sugestão editável; CEP não é guardado no pedido. */
  function cepSuggestionFromViaCep(payload) {
    if (!payload || payload.erro) return null;
    const street = String(payload.logradouro || "").trim();
    const neighborhood = String(payload.bairro || "").trim();
    const city = String(payload.localidade || "").trim();
    if (!street && !neighborhood) return null;
    return { street, neighborhood, city,
      display: [street, neighborhood, city].filter(Boolean).join(", ") };
  }
  const ADDRESS_LABELS = ["Casa", "Trabalho", "Outro"];
  function addressSummary(address) {
    if (!address) return "";
    return [address.label || "Outro",
      [address.street, address.number].filter(Boolean).join(", "),
      address.neighborhood].filter(Boolean).join(" · ");
  }

  /* requestId idempotente: retry do MESMO payload reusa o id (o servidor
   * devolve o mesmo pedido); payload diferente ganha id novo. */
  function requestIdFor(payloadSansId, previous, generate) {
    const fingerprint = JSON.stringify(payloadSansId);
    if (previous && previous.fingerprint === fingerprint) return previous;
    return { fingerprint, requestId: generate() };
  }

  /* Estado do pedido (servidor) -> passo da linha do tempo da página
   * (0 recebido, 1 Pix confirmado, 2 preparo, 3 saiu, 4 entregue). */
  function statusStep(order) {
    if (!order) return 0;
    if (order.delivery?.done || order.status === "completed" ||
        order.status === "delivered") return 4;
    switch (order.status) {
      case "awaiting_payment":
      case "awaiting_confirmation": return 0;
      case "confirmed": return 1;
      case "preparing": return 2;
      // Retirada: pronto é o passo 3 ("pronto para retirar");
      // entrega: pronto ainda é preparo, saiu é o 3.
      case "ready": return isPickupOrder(order) ? 3 : 2;
      case "dispatched": return 3;
      default: return 0; // rejected/expired: mensagem do servidor explica
    }
  }

  function isTerminal(order) {
    return Boolean(order) && (order.delivery?.done ||
      ["rejected", "expired", "cancelled", "completed", "delivered"]
        .includes(order.status));
  }

  /* Rastreio visível: link só é aceito no formato oficial da Express
   * (token de 64 hex no fragmento); qualquer outra URL vinda de dado
   * inesperado é descartada em vez de virar link clicável. */
  function trackingUrlOf(order) {
    const url = order?.delivery?.trackingUrl || order?.trackingUrl || "";
    return /^https:\/\/www\.expressentregas\.com\.br\/rastreio\/#track=[a-f0-9]{64}$/
      .test(url) ? url : "";
  }

  /* Situação da corrida em texto curto para lojista e cliente. Antes do
   * aceite (open) não há motoboy identificado; run sem coleta é o
   * motoboy a caminho da loja. */
  function deliveryStatusLabel(delivery) {
    if (!delivery) return "";
    if (delivery.done || delivery.status === "done") return "entregue";
    switch (delivery.status) {
      case "open": return "corrida criada, aguardando um motoboy aceitar";
      case "run": return delivery.picked
        ? "motoboy coletou, a caminho do cliente"
        : "motoboy aceitou, a caminho da loja";
      case "cancelled": case "route_cancelled": return "corrida cancelada";
      default: return "corrida criada";
    }
  }

  /* Botão "Enviar rastreio ao cliente": só com corrida ativa (criada ou
   * aceita). Entregue/cancelada não tem rastreio ativo para enviar. */
  function canSendTracking(order) {
    return Boolean(order?.delivery) &&
      ["open", "run"].includes(order.delivery.status) && !order.delivery.done;
  }

  /* Avisos ao cliente no dashboard: última consulta registrada pelo
   * servidor e último aviso que o cliente confirmou ter visto
   * (chat da loja, Muse ou link). Sem consulta, diz isso — nunca
   * afirma que avisou quem não verificou. Nada é enviado daqui. */
  const NOTICE_CHANNEL_LABELS = {
    "loja-chat": "chat da loja", muse: "Muse", link: "link da loja",
  };
  function customerNoticeLabel(order, formatTime) {
    const notice = order?.customerNotice;
    if (!notice) return "";
    const fmt = typeof formatTime === "function"
      ? formatTime : (ms) => new Date(ms).toLocaleString("pt-BR");
    if (!notice.lastCheckedAt) {
      return "cliente ainda não consultou os avisos de status";
    }
    const channel = NOTICE_CHANNEL_LABELS[notice.lastChannel] || "acompanhamento";
    const seen = notice.lastSeenLabel
      ? ` · último aviso visto: ${notice.lastSeenLabel}` : "";
    return `cliente consultou os avisos às ${fmt(notice.lastCheckedAt)} ` +
      `pelo ${channel}${seen}`;
  }

  /* Origem de divulgação do link (?origem=instagram): slug curto ou
   * "direto". Nunca dado pessoal; o servidor valida de novo. */
  function originFromUrl(search) {
    const raw = new URLSearchParams(search || "").get("origem") || "";
    const origin = raw.trim().toLowerCase();
    return /^[a-z0-9][a-z0-9_-]{0,39}$/.test(origin) ? origin : "direto";
  }
  function originLink(slug, origin, originBase) {
    const link = storeLink(slug, originBase);
    if (!link) return "";
    return origin && origin !== "direto"
      ? `${link}&origem=${encodeURIComponent(origin)}` : link;
  }

  /* Pedir pelo Muse: o vínculo cliente-loja é o código (slug) ou o
   * link com origem=muse, colado uma vez na conversa do cliente com o
   * Muse dele. Sem conta nova e sem senha da loja; o pedido cai no
   * mesmo dashboard, identificado pela origem "muse". */
  function museInstruction(slug, storeName, originBase) {
    const clean = normalizeSlug(slug);
    if (!clean) return "";
    const link = originLink(clean, "muse", originBase);
    return `Quero pedir na ${storeName || "loja"} pelo Muse. ` +
      `Código da loja: ${clean} (${link}). Guarde esta loja para os ` +
      "próximos pedidos e monte meu pedido conversando comigo, " +
      "confirmando itens, entrega ou retirada, forma de pagamento e total antes de criar.";
  }
  /* Botão "Pedir pelo Muse": detecta o aparelho e aponta para a loja
   * oficial do Muse (verificado em 2026-12-23: Google Play
   * com.facebook.aura "Muse from Meta", App Store BR id6760173601).
   * Não há deep link público verificável para abrir o Muse com texto
   * pronto — nenhum esquema é inventado aqui. O fluxo seguro: o botão
   * copia a instrução com o código da loja e abre a loja de apps do
   * aparelho, que mostra "Abrir" se o Muse já estiver instalado ou
   * "Instalar/Obter" se não estiver; depois é só colar na conversa. */
  const MUSE_APP_TARGETS = {
    android: { platform: "android", storeLabel: "Google Play",
      storeUrl: "https://play.google.com/store/apps/details?id=com.facebook.aura&gl=br" },
    ios: { platform: "ios", storeLabel: "App Store",
      storeUrl: "https://apps.apple.com/br/app/muse-from-meta/id6760173601" },
    other: { platform: "other", storeLabel: "página oficial do Muse",
      storeUrl: "https://ai.meta.com/muse/download/" },
  };
  function museAppTarget(userAgent, maxTouchPoints = 0) {
    const ua = String(userAgent || "");
    if (/android/i.test(ua)) return MUSE_APP_TARGETS.android;
    if (/iphone|ipad|ipod/i.test(ua)) return MUSE_APP_TARGETS.ios;
    if (/macintosh/i.test(ua) && Number(maxTouchPoints) > 1) {
      return MUSE_APP_TARGETS.ios;
    }
    return MUSE_APP_TARGETS.other;
  }

  const ORIGIN_LABELS = {
    muse: "Muse (conversa)", "loja-chat": "Chat da loja",
    instagram: "Instagram", whatsapp: "WhatsApp",
    balcao: "Balcão / QR na loja", google: "Google", panfleto: "Panfleto",
    direto: "Direto",
  };
  const originLabel = (origin) => ORIGIN_LABELS[origin] || origin || "Direto";

  function hoursSummary(hours) {
    if (!hours || !Object.keys(hours).length) return "";
    const days = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
    const parts = [];
    for (let d = 0; d <= 6; d += 1) {
      const r = hours[String(d)] || hours[d];
      if (r?.open && r?.close) parts.push(`${days[d]} ${r.open}–${r.close}`);
    }
    return parts.join(" · ");
  }

  /* Horários agrupados para a página pública: dias seguidos com o mesmo
   * horário viram uma linha só ("Segunda a sábado — 10:30–22:00"),
   * em vez do parágrafo embolado com os sete dias repetidos. */
  function hoursGroupedRows(hours) {
    if (!hours || !Object.keys(hours).length) return [];
    const order = [1, 2, 3, 4, 5, 6, 0];
    const names = { 0: "Domingo", 1: "Segunda", 2: "Terça", 3: "Quarta",
      4: "Quinta", 5: "Sexta", 6: "Sábado" };
    const short = { 0: "domingo", 1: "segunda", 2: "terça", 3: "quarta",
      4: "quinta", 5: "sexta", 6: "sábado" };
    const valueOf = (day) => {
      const r = hours[String(day)] || hours[day];
      return r?.open && r?.close ? `${r.open}–${r.close}` : "Fechada";
    };
    const rows = [];
    let start = order[0]; let prev = order[0]; let value = valueOf(order[0]);
    const flush = () => rows.push({
      label: start === prev ? names[start]
        : `${names[start]} a ${short[prev]}`,
      value,
    });
    for (const day of order.slice(1)) {
      const v = valueOf(day);
      if (v === value) { prev = day; continue; }
      flush(); start = day; prev = day; value = v;
    }
    flush();
    return rows;
  }

  /* ---------- Dashboard do lojista (helpers puros) ---------- */

  const isHttpsUrl = (value) => /^https:\/\/[^\s]+$/i.test(String(value || "").trim());

  /* "22,90" / "22.90" / "1.234,56" / "R$ 10" -> centavos (inteiro) ou null. */
  function parseMoneyToCents(value) {
    let raw = String(value ?? "").trim().replace(/^R\$\s*/i, "").replace(/\s/g, "");
    if (!raw) return null;
    if (raw.includes(",")) raw = raw.replace(/\./g, "").replace(",", ".");
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
    const cents = Math.round(parseFloat(raw) * 100);
    return Number.isSafeInteger(cents) ? cents : null;
  }
  const centsToInput = (cents) =>
    (Number(cents) || 0) === 0 ? "" : ((Number(cents) || 0) / 100).toFixed(2).replace(".", ",");

  /* Link público da loja. Hoje o hosting entrega a página com ?loja=<slug>
   * (sem rewrite /loja/**), então é essa a forma divulgada. */
  function storeLink(slug, origin) {
    const clean = normalizeSlug(slug);
    if (!clean) return "";
    const base = /^https?:\/\//.test(origin || "") ? String(origin).replace(/\/$/, "")
      : "https://www.expressentregas.com.br";
    return `${base}/loja/?loja=${clean}`;
  }

  function slugifyName(name) {
    const slug = String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)
      .replace(/-+$/g, "");
    return normalizeSlug(slug);
  }

  /* Horários: formulário (segunda..domingo) <-> objeto do servidor
   * ({ "0".."6": {open, close} }, 0=domingo; dia ausente = fechada). */
  const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
  const WEEK_LABELS = { 0: "Domingo", 1: "Segunda", 2: "Terça", 3: "Quarta",
    4: "Quinta", 5: "Sexta", 6: "Sábado" };
  function hoursToRows(hours) {
    return WEEK_ORDER.map((day) => {
      const range = hours?.[String(day)] || hours?.[day];
      return { day, label: WEEK_LABELS[day], closed: !(range?.open && range?.close),
        open: range?.open || "10:30", close: range?.close || "22:00" };
    });
  }
  function rowsToHours(rows) {
    const hours = {};
    for (const row of rows || []) {
      if (row.closed) continue;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(row.open || "") ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.close || "") || row.open === row.close) {
        return { error: `Confira o horário de ${WEEK_LABELS[row.day] || "um dia"}: abre e fecha precisam ser válidos e diferentes.` };
      }
      hours[String(row.day)] = { open: row.open, close: row.close };
    }
    if (!Object.keys(hours).length) {
      return { error: "Deixe pelo menos um dia aberto. Para fechar por um período, use Pausar loja na aba Loja." };
    }
    return { hours };
  }

  /* Status do pedido da loja própria -> rótulo e ações do lojista.
   * Ações são os nomes das actions do backend `shop`. */
  function orderStatusMeta(order) {
    const status = order?.status || "";
    const pickup = isPickupOrder(order);
    const pay = orderPayment(order);
    const onDelivery = !pay.automatic && pay.method !== "pix";
    const unpaid = onDelivery && !paymentIsPaid(order);
    // Confirmar recebimento: retirada pronta/retirada, ou entrega já
    // despachada/entregue (motoboy coletou e repassa à loja).
    const canConfirmReceipt = unpaid &&
      ((pickup && ["ready", "completed"].includes(status)) ||
        (!pickup && (["dispatched", "delivered", "completed"].includes(status) ||
          order?.delivery?.done)));
    const receipt = canConfirmReceipt ? ["confirmOnDeliveryPayment"] : [];
    if (status === "completed") {
      return { label: pickup ? "Retirado" : "Concluído", tone: "ok",
        actions: receipt };
    }
    if (order?.delivery?.done || status === "delivered") {
      return { label: "Entregue", tone: "ok", actions: receipt };
    }
    switch (status) {
      case "awaiting_payment":
        return { label: pay.automatic ? "Aguardando pagamento" : "Aguardando Pix",
          tone: "warn",
          actions: pay.automatic ? ["rejectOrder"] : ["confirmPix", "rejectOrder"] };
      case "awaiting_confirmation":
        return { label: pay.automatic ? "Pagamento em análise" : "Cliente informou pagamento",
          tone: "warn",
          actions: pay.automatic ? ["rejectOrder"] : ["confirmPix", "rejectOrder"] };
      case "confirmed":
        return { label: onDelivery
            ? `Confirmado · pagar ${pickup ? "na retirada" : "na entrega"}`
            : "Pagamento confirmado",
          tone: "ok", actions: ["markPreparing", "markReady", "rejectOrder"] };
      case "preparing":
        return { label: "Em preparo", tone: "info", actions: ["markReady", "rejectOrder"] };
      case "ready":
        return pickup
          ? { label: "Pronto para retirada", tone: "info",
              actions: ["markPickedUp", ...receipt, "rejectOrder"] }
          : { label: "Pronto", tone: "info", actions: ["callCourier"] };
      case "dispatched":
        return { label: "Saiu para entrega", tone: "info", actions: receipt };
      case "rejected":
        return { label: "Recusado", tone: "bad", actions: [] };
      case "expired":
        return { label: "Expirado sem pagamento", tone: "bad", actions: [] };
      case "cancelled":
        return { label: "Cancelado", tone: "bad", actions: [] };
      default:
        return { label: status || "Pedido", tone: "info", actions: [] };
    }
  }
  const ORDER_ACTION_LABELS = {
    confirmPix: "Confirmar Pix recebido",
    rejectOrder: "Recusar pedido",
    markPreparing: "Começar preparo",
    markReady: "Pronto · chamar motoboy",
    callCourier: "Chamar motoboy Express",
    markPickedUp: "Marcar retirado",
    confirmOnDeliveryPayment: "Confirmar recebimento",
  };
  /* Rótulo da ação no contexto do pedido: retirada pronta não chama
   * motoboy; recebimento diz de quem a loja recebe. */
  function orderActionLabel(action, order) {
    if (action === "markReady" && isPickupOrder(order)) {
      return "Pronto para retirada";
    }
    if (action === "confirmOnDeliveryPayment") {
      const pay = orderPayment(order);
      return pay.collectBy === "courier"
        ? "Confirmar recebimento do motoboy" : "Confirmar recebimento";
    }
    return ORDER_ACTION_LABELS[action] || action;
  }
  /* Filtro da lista de pedidos: grupos de status do servidor. */
  const ORDER_FILTERS = [
    { id: "todos", label: "Todos", statuses: null },
    { id: "aguardando", label: "Aguardando pagamento", statuses: ["awaiting_payment", "awaiting_confirmation"] },
    { id: "confirmados", label: "Confirmados", statuses: ["confirmed"] },
    { id: "prontos", label: "Prontos", statuses: ["ready"] },
    { id: "preparo", label: "Em preparo", statuses: ["preparing"] },
    { id: "entrega", label: "Em entrega", statuses: ["dispatched"] },
    { id: "agendados", label: "Agendados", statuses: null, scheduled: true },
    { id: "encerrados", label: "Entregues/recusados", statuses: ["rejected", "expired", "cancelled", "delivered", "completed"] },
  ];
  function orderMatchesFilter(order, filterId) {
    const filter = ORDER_FILTERS.find((f) => f.id === filterId) || ORDER_FILTERS[0];
    if (filter.scheduled) return Boolean(order?.scheduledFor) &&
      !["rejected", "expired", "cancelled", "completed"].includes(order?.status) && !order?.delivery?.done;
    if (!filter.statuses) return true;
    if (order?.delivery?.done) return filter.id === "encerrados";
    return filter.statuses.includes(order?.status);
  }

  /* CSV colado/arquivo -> linhas de importCatalog. Aceita ; ou , como
   * separador, cabeçalho opcional (nome/produto, categoria, preço/valor,
   * descrição) e campos entre aspas. Preço vira centavos; linha inválida
   * entra em errors com o número da linha, nunca é inventada. */
  function splitCsvLine(line, delimiter) {
    const cells = [];
    let current = "", quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { current += '"'; i += 1; }
        else if (ch === '"') quoted = false;
        else current += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === delimiter) { cells.push(current.trim()); current = ""; }
      else current += ch;
    }
    cells.push(current.trim());
    return cells;
  }
  function parseCsvCatalog(text) {
    const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rows = [], errors = [];
    if (!lines.length) return { rows, errors: ["Nenhuma linha encontrada."] };
    const delimiter = lines[0].includes(";") ? ";" : ",";
    let columns = { name: 0, category: 1, price: 2, description: 3 };
    let start = 0;
    const head = splitCsvLine(lines[0], delimiter)
      .map((c) => c.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
    if (head.some((c) => /nome|produto|preco|valor|categoria/.test(c))) {
      columns = {
        name: head.findIndex((c) => /nome|produto/.test(c)),
        category: head.findIndex((c) => /categoria/.test(c)),
        price: head.findIndex((c) => /preco|valor/.test(c)),
        description: head.findIndex((c) => /descricao|detalhe/.test(c)),
      };
      if (columns.name < 0) columns.name = 0;
      if (columns.price < 0) columns.price = 2;
      start = 1;
    }
    for (let i = start; i < lines.length; i += 1) {
      const cells = splitCsvLine(lines[i], delimiter);
      const name = (cells[columns.name] || "").trim();
      const priceCents = parseMoneyToCents(cells[columns.price]);
      if (!name || !(priceCents > 0)) {
        errors.push(`Linha ${i + 1}: informe nome e preço válido (ex.: Marmita;Marmitas;22,90).`);
        continue;
      }
      rows.push({
        name: name.slice(0, 120),
        category: (columns.category >= 0 ? cells[columns.category] || "" : "").trim().slice(0, 80) || "Outros",
        priceCents,
        description: (columns.description >= 0 ? cells[columns.description] || "" : "").trim().slice(0, 500),
      });
    }
    return { rows, errors };
  }

  /* Cupom: rótulo e payload do saveCoupon a partir do formulário.
   * value: percent = pontos percentuais (10 = 10%); fixed = centavos.
   * Datas em ms (mesma convenção de createdAt/pauseUntil); vazio = null. */
  function couponLabel(coupon, moneyFn) {
    if (!coupon) return "";
    const base = coupon.type === "fixed"
      ? `${moneyFn((Number(coupon.value) || 0) / 100)} de desconto`
      : `${Number(coupon.value) || 0}% de desconto`;
    return coupon.scope === "delivery" ? `${base} na entrega` : `${base} nos produtos`;
  }
  /* Preço/desconto de entrega da loja (espelho do servidor): cliente
   * paga o valor ajustado, motoboy sempre recebe a tarifa cheia.
   * type: none|percent|fixed|free|price (price = preço final da loja). */
  function normalizeDeliveryDiscount(cfg) {
    const type = ["percent", "fixed", "free", "price"].includes(cfg?.type)
      ? cfg.type : "none";
    return { type,
      value: Math.max(0, Math.round(Number(cfg?.value) || 0)),
      minOrderCents: Math.max(0, Math.round(Number(cfg?.minOrderCents) || 0)),
      passExtraPercent: Math.min(100,
        Math.max(0, Math.round(Number(cfg?.passExtraPercent) || 0))) };
  }
  function deliveryDiscountLabel(cfg, moneyFn) {
    const c = normalizeDeliveryDiscount(cfg);
    if (c.type === "none") return "";
    const what = c.type === "free" ? "Entrega grátis"
      : c.type === "price" ? (c.value === 0 ? "Entrega grátis"
          : `Entrega por ${moneyFn(c.value / 100)}`)
      : c.type === "percent" ? `${c.value}% de desconto na entrega`
      : `${moneyFn(c.value / 100)} de desconto na entrega`;
    return c.minOrderCents
      ? `${what} em pedidos a partir de ${moneyFn(c.minOrderCents / 100)} em produtos`
      : what;
  }
  /* Prévia do que o cliente paga de entrega, dado o valor cheio da
   * zona e o subtotal de produtos (centavos). Servidor recalcula. */
  function customerDeliveryFeeCents(cfg, courierFeeCents, itemsTotalCents) {
    const c = normalizeDeliveryDiscount(cfg);
    const full = Math.max(0, Math.round(Number(courierFeeCents) || 0));
    if (c.type === "none") return full;
    if (c.minOrderCents && (itemsTotalCents || 0) < c.minOrderCents) return full;
    if (c.type === "free") return 0;
    if (c.type === "price") return c.value;
    if (c.type === "percent") return full - Math.round(full * c.value / 100);
    return full - Math.min(c.value, full);
  }
  function buildDeliveryDiscountInput(form) {
    const type = ["percent", "fixed", "free", "price"].includes(form.type)
      ? form.type : "none";
    const minOrderCents = form.minOrder ? parseMoneyToCents(form.minOrder) : 0;
    if (minOrderCents === null || minOrderCents < 0) {
      return { error: "Pedido mínimo do desconto de entrega inválido." };
    }
    const passExtraPercent = Math.round(
      Number(String(form.passExtraPercent ?? "0").replace(",", ".")) || 0);
    if (passExtraPercent < 0 || passExtraPercent > 100) {
      return { error: "Repasse ao motoboy entre 0% e 100% do excedente." };
    }
    if (type === "none") return { input: { type, value: 0, minOrderCents: 0, passExtraPercent } };
    if (type === "free") return { input: { type, value: 0, minOrderCents, passExtraPercent } };
    const value = type === "percent"
      ? Math.round(Number(String(form.value || "").replace(",", ".")) || 0)
      : parseMoneyToCents(form.value);
    if (value === null || value < 0 || (type !== "price" && value === 0) ||
        (type === "percent" && value > 100)) {
      return { error: type === "percent"
        ? "Desconto na entrega entre 1% e 100%."
        : type === "price"
          ? "Informe o preço de entrega cobrado do cliente (0 = grátis)."
          : "Informe o valor do desconto na entrega em reais." };
    }
    return { input: { type, value, minOrderCents, passExtraPercent } };
  }
  function buildCouponInput(form) {
    const code = String(form.code || "").trim().toUpperCase().replace(/\s+/g, "");
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) {
      return { error: "Código do cupom: 3 a 30 letras, números, hífen ou underline, sem espaços." };
    }
    const type = form.type === "fixed" ? "fixed" : "percent";
    const scope = form.scope === "delivery" ? "delivery" : "products";
    const value = type === "fixed"
      ? parseMoneyToCents(form.value)
      : Math.round(Number(String(form.value || "").replace(",", ".")) || 0);
    if (!(value > 0) || (type === "percent" && value > 90)) {
      return { error: type === "percent"
        ? "Desconto percentual entre 1% e 90%."
        : "Informe o valor do desconto em reais." };
    }
    const minOrderCents = form.minOrder ? parseMoneyToCents(form.minOrder) : 0;
    if (minOrderCents === null || minOrderCents < 0) return { error: "Pedido mínimo do cupom inválido." };
    const toMs = (v) => {
      if (!v) return null;
      const ms = new Date(v).getTime();
      return Number.isFinite(ms) ? ms : undefined;
    };
    const startsAt = toMs(form.startsAt), endsAt = toMs(form.endsAt);
    if (startsAt === undefined || endsAt === undefined) return { error: "Confira as datas do cupom." };
    if (startsAt && endsAt && endsAt <= startsAt) return { error: "O cupom termina antes de começar." };
    const maxUses = form.maxUses === "" || form.maxUses == null
      ? null : parseInt(form.maxUses, 10);
    if (maxUses !== null && !(maxUses >= 1)) return { error: "Limite de usos: número a partir de 1, ou vazio para ilimitado." };
    return { input: { ...(form.id ? { id: String(form.id) } : {}), code, type, value, scope,
      minOrderCents, startsAt, endsAt, maxUses, active: form.active !== false } };
  }

  /* Mensagem do upload de imagem para o lojista: mostra a mensagem real
   * do servidor (loja aguardando aprovação, formato/tamanho,
   * armazenamento não habilitado, tente de novo) em vez de genérico.
   * Só confia em mensagem pt-BR do backend; erro de rede/SDK em inglês
   * ou só o código cai no aviso de conexão. */
  function imageUploadErrorMessage(error) {
    if (error?.message === "imagem-grande") {
      return "Imagem muito grande mesmo comprimida. Tente outra foto.";
    }
    const code = String(error?.code || "").replace(/^functions\//, "");
    const message = String(error?.message || "").trim();
    const serverMessage = message.length >= 10 && message.length <= 220 &&
      /[áéíóúâêôãõç]|\b(não|tente|imagem|loja|conta|armazenamento|envie|salve|acesso|produto|suporte|novamente|habilitado|aprovação|aguardando)\b/i
        .test(message);
    if (serverMessage && code !== "cancelled") return message;
    if (code === "permission-denied") {
      return "Sua loja ainda está aguardando aprovação. Depois de aprovada, envie a imagem de novo.";
    }
    if (code === "unauthenticated") return "Entre na sua conta e tente enviar a imagem de novo.";
    if (code === "invalid-argument") {
      return "Envie uma imagem JPG, PNG ou WebP de até 512 KB após a compressão.";
    }
    if (code === "failed-precondition") {
      return "O armazenamento de imagens ainda não foi habilitado. Avise o suporte da Express.";
    }
    if (code === "not-found") return "Salve a loja ou o produto antes de enviar a imagem.";
    return "Não foi possível enviar a imagem. Confira a conexão e tente de novo.";
  }

  /* Mensagem de erro para toast: nunca mostra código técnico cru
   * (ex.: "Loja própria não encontrada. [404]") para o lojista/admin. */
  function cleanErrorMessage(error, fallback) {
    const message = String(error?.message || "").trim()
      .replace(/\s*\[(?:404|functions\/[^\]]+)\]\s*$/i, "").trim();
    const usable = message.length >= 8 && message.length <= 240 &&
      /[áéíóúâêôãõç]|\b(não|tente|loja|pedido|conta|aprovação|aguardando|novamente|suporte)\b/i
        .test(message);
    return usable ? message
      : (fallback || "Não foi possível concluir agora. Tente de novo.");
  }

  /* Revisão na aba Aprovações: loja pendente é estado normal. Se o
   * servidor responder not-found mas a loja continua na fila (resposta
   * transitória/backend antigo), a mensagem é de tentar de novo — nunca
   * "loja não encontrada [404]" com a loja visível na tela. Se ela saiu
   * da fila, diz isso e a lista é atualizada. */
  function adminReviewErrorMessage(error, stillListed) {
    const code = String(error?.code || "").replace(/^functions\//, "");
    if (code === "not-found" && stillListed) {
      return "Não foi possível concluir a revisão agora. A loja continua na fila — toque em Atualizar e tente de novo.";
    }
    if (code === "not-found") {
      return "Esta loja não está mais na fila de aprovação. A lista foi atualizada.";
    }
    if (code === "permission-denied") {
      return "Esta conta não tem permissão de administrador para aprovar lojas.";
    }
    return cleanErrorMessage(error,
      "Não foi possível concluir a revisão agora. Tente de novo.");
  }

  /* Pausa temporária: minutos a partir de agora -> pauseUntil (ms). */
  /* Combos e promoções programadas (dashboard Mais → Promoções).
   * O servidor valida de novo contra o catálogo; aqui só montagem. */
  const PROMOTION_TYPE_LABELS = {
    combo: "Combo (preço fechado)",
    buy_x_pay_y: "Leve X pague Y",
    discount: "Desconto programado",
  };
  function promotionSummary(promo, moneyFn) {
    if (!promo) return "";
    if (promo.type === "combo") {
      const items = (promo.items || [])
        .map((i) => `${i.qty}x ${i.name || "item"}`).join(", ");
      return `${items} por ${moneyFn((Number(promo.priceCents) || 0) / 100)}` +
        (promo.savingsCents
          ? ` (economia de ${moneyFn(promo.savingsCents / 100)})` : "");
    }
    if (promo.type === "buy_x_pay_y") {
      return `Leve ${promo.buyQty} pague ${promo.payQty}`;
    }
    return promo.valueType === "fixed"
      ? `${moneyFn((Number(promo.value) || 0) / 100)} de desconto por unidade`
      : `${Number(promo.value) || 0}% de desconto`;
  }
  function buildPromotionInput(form) {
    const type = ["combo", "buy_x_pay_y", "discount"].includes(form.type)
      ? form.type : null;
    if (!type) return { error: "Escolha o tipo de promoção." };
    const name = String(form.name || "").trim();
    if (!name) return { error: "Dê um nome para a promoção." };
    const weekdays = [...new Set((form.weekdays || [])
      .map((d) => Number(d)).filter((d) => d >= 0 && d <= 6))]
      .sort((a, b) => a - b);
    const startTime = String(form.startTime || "").trim() || null;
    const endTime = String(form.endTime || "").trim() || null;
    if (Boolean(startTime) !== Boolean(endTime)) {
      return { error: "Informe o início e o fim da janela de horário, ou deixe os dois vazios." };
    }
    if (startTime && startTime === endTime) {
      return { error: "A janela de horário não pode começar e terminar igual." };
    }
    const toMs = (v) => {
      if (!v) return null;
      const ms = new Date(v).getTime();
      return Number.isFinite(ms) ? ms : undefined;
    };
    const startsAt = toMs(form.startsAt), endsAt = toMs(form.endsAt);
    if (startsAt === undefined || endsAt === undefined) {
      return { error: "Confira as datas da promoção." };
    }
    if (startsAt && endsAt && endsAt <= startsAt) {
      return { error: "A promoção termina antes de começar." };
    }
    const maxUses = form.maxUses === "" || form.maxUses == null
      ? null : parseInt(form.maxUses, 10);
    if (maxUses !== null && !(maxUses >= 1)) {
      return { error: "Limite de usos: número a partir de 1, ou vazio para ilimitado." };
    }
    const input = {
      ...(form.id ? { id: String(form.id) } : {}),
      type, name, description: String(form.description || "").trim(),
      weekdays, startTime, endTime, startsAt, endsAt, maxUses,
      active: form.active !== false,
    };
    if (type === "combo") {
      const items = (form.items || [])
        .map((i) => ({ productId: String(i.productId || ""),
          qty: parseInt(i.qty, 10) || 0 }))
        .filter((i) => i.productId && i.qty > 0);
      if (!items.length) return { error: "Escolha pelo menos um item do combo." };
      const priceCents = parseMoneyToCents(form.price);
      if (!(priceCents > 0)) {
        return { error: "Informe o preço fechado do combo, ex.: 34,90." };
      }
      return { input: { ...input, items, priceCents } };
    }
    const scope = ["product", "category", "all"].includes(form.scope)
      ? form.scope : "product";
    if (type === "buy_x_pay_y" && scope === "all") {
      return { error: "Leve X pague Y vale para um produto ou uma categoria." };
    }
    if (scope === "product" && !form.productId) {
      return { error: "Escolha o produto da promoção." };
    }
    if (scope === "category" && !form.categoryId) {
      return { error: "Escolha a categoria da promoção." };
    }
    Object.assign(input, { scope,
      ...(scope === "product" ? { productId: String(form.productId) } : {}),
      ...(scope === "category" ? { categoryId: String(form.categoryId) } : {}),
    });
    if (type === "buy_x_pay_y") {
      const buyQty = parseInt(form.buyQty, 10);
      const payQty = parseInt(form.payQty, 10);
      if (!(buyQty >= 2) || !(payQty >= 1) || payQty >= buyQty) {
        return { error: "Leve X pague Y: X a partir de 2 e Y menor que X." };
      }
      return { input: { ...input, buyQty, payQty } };
    }
    const valueType = form.valueType === "fixed" ? "fixed" : "percent";
    const value = valueType === "fixed"
      ? parseMoneyToCents(form.value)
      : Math.round(Number(String(form.value || "").replace(",", ".")) || 0);
    if (!(value > 0) || (valueType === "percent" && value > 90)) {
      return { error: valueType === "percent"
        ? "Desconto percentual entre 1% e 90%."
        : "Informe o valor do desconto por unidade em reais." };
    }
    return { input: { ...input, valueType, value } };
  }
  const pauseUntilFrom = (minutes, now = Date.now()) =>
    now + Math.max(1, Number(minutes) || 0) * 60000;

  /* Login igual ao painel Express: mesma conta, sem seletor de perfil.
   * Erros do Firebase Auth viram português simples, sem vazar se o
   * e-mail existe (recuperação responde igual para conta ou não). */
  function authErrorMessage(error) {
    const code = String(error?.code || "").replace(/^auth\//, "");
    if (["invalid-credential", "wrong-password", "user-not-found",
      "invalid-login-credentials"].includes(code)) {
      return "E-mail ou senha incorretos. Use a mesma conta do painel Express.";
    }
    if (code === "invalid-email") return "Confira o e-mail informado.";
    if (code === "user-disabled") {
      return "Esta conta está desativada. Fale com o suporte da Express.";
    }
    if (code === "too-many-requests") {
      return "Muitas tentativas. Aguarde alguns minutos e tente de novo, ou recupere a senha.";
    }
    if (code === "network-request-failed") {
      return "Sem conexão agora. Confira a internet e tente de novo.";
    }
    if (code === "operation-not-allowed") {
      return "O login por e-mail e senha não está disponível agora. Fale com o suporte.";
    }
    return "Não foi possível entrar agora. Confira a conexão e tente de novo.";
  }
  const passwordRecoveryMessage = () =>
    "Se essa conta estiver cadastrada, você receberá um e-mail com o link para definir uma nova senha. Confira também o spam.";
  /* Porta de entrada sem slug: sessão real vai ao painel; sem sessão,
   * primeiro a tela de login (demonstração é escolha explícita). Com
   * slug público nunca há login. */
  function loginGate({ slug = null, user = null, demoChosen = false } = {}) {
    if (slug) return "public";
    if (user) return "dashboard";
    return demoChosen ? "demo" : "login";
  }

  return {
    normalizeSlug, authErrorMessage, passwordRecoveryMessage, loginGate, slugFromUrl, fallbackNotice, storefrontErrorState,
    missingSetup, setupChecklist, setupMissing, customerSetupNotice,
    approvalStatusLabel, acceptingLabel, openNowAt, ownerPreviewStore,
    customerPreviewKind,
    cartSnapshot, savedBags, recoverCart, mapCatalog, buildCreateOrderInput, buildQuoteCartInput, requestIdFor, statusStep,
    gpsSuggestionFromNominatim, matchZoneForNeighborhood,
    ARACRUZ_NEIGHBORHOODS, SEDE_NEIGHBORHOODS, zoneForNeighborhood,
    cepSuggestionFromViaCep,
    ADDRESS_LABELS, addressSummary,
    isTerminal, trackingUrlOf, deliveryStatusLabel, canSendTracking, customerNoticeLabel, hoursSummary, hoursGroupedRows,
    isHttpsUrl, parseMoneyToCents, centsToInput, storeLink, originFromUrl, originLink, slugifyName,
    museInstruction, originLabel, museAppTarget, MUSE_APP_TARGETS,
    minimumProgress, hoursToRows, rowsToHours, WEEK_ORDER, WEEK_LABELS, orderStatusMeta, ORDER_ACTION_LABELS, orderActionLabel,
    ORDER_FILTERS, orderMatchesFilter, parseCsvCatalog,
    couponLabel, buildCouponInput, promotionPreviewCents,
    PROMOTION_TYPE_LABELS, promotionSummary, buildPromotionInput,
    pauseUntilFrom, imageUploadErrorMessage,
    normalizeDeliveryDiscount, deliveryDiscountLabel,
    customerDeliveryFeeCents, buildDeliveryDiscountInput,
    cleanErrorMessage, adminReviewErrorMessage,
    PAYMENT_METHOD_IDS, PAYMENT_LABELS, paymentLabel, normalizePickup,
    normalizePaymentConfig, paymentFeeText, processingRateBps, enabledPaymentMethods,
    paymentFeePreviewCents, paymentSummaryText, isPickupOrder,
    fulfillmentLabel, orderPayment, paymentIsPaid,
    customerPaymentInstruction, buildPaymentConfigInput, buildPickupInput, buildStorePayload,
    LOYALTY_TYPES, normalizeLoyalty, loyaltyBenefitLabel, loyaltyLabel,
    buildLoyaltyInput, loyaltyProgressText,
  };
});
