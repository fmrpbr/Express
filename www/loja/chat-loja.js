"use strict";
/* Chat da loja própria — lógica pura (sem DOM e sem rede), testável em
 * Node (chat-loja.test.cjs) e usada pela interface (chat-loja-ui.js).
 *
 * Regras de segurança da conversa:
 * - Só produto/opção/preço que veio do catálogo real da loja (servidor).
 *   Texto livre é conferido contra esse catálogo; nada é inventado.
 * - Ambiguidade vira pergunta com opções tocáveis, nunca chute.
 * - Pedido só nasce depois do "sim" explícito, com channel "loja-chat",
 *   confirmed:true e requestId idempotente (servidor valida de novo).
 * - Taxa/total que valem são os da cotação do servidor (quoteCart);
 *   preço do catálogo aqui é só prévia de exibição. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChatLoja = api;
})(typeof self !== "undefined" ? self : this, function () {
  const CHANNEL = "loja-chat";
  const ORIGIN = "loja-chat";
  const ORIGIN_LABEL = "Chat da loja";

  const normalize = (value) => String(value || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const tokens = (value) => normalize(value).split(" ").filter(Boolean);
  const money = (cents) =>
    `R$ ${((Number(cents) || 0) / 100).toFixed(2).replace(".", ",")}`;

  const YES = new Set(["sim", "s", "confirmo", "confirmar", "pode confirmar",
    "pode criar", "cria", "isso", "correto", "ta certo", "esta certo",
    "fechado", "ok confirma", "confirmado"]);
  const NO = new Set(["nao", "n", "cancela", "cancelar", "nao confirma",
    "errado", "mudar", "alterar"]);
  const isYes = (text) => YES.has(normalize(text));
  const isNo = (text) => NO.has(normalize(text));
  const isSkip = (text) => ["pular", "sem", "nao tenho", "nenhum", "nenhuma"]
    .includes(normalize(text));

  /* Intenções do texto livre. Retorna null quando não é comando — aí o
   * texto é tratado como busca de produto ou como dado do passo atual. */
  function parseIntent(text) {
    const t = normalize(text);
    if (!t) return null;
    if (isYes(t)) return "yes";
    if (isNo(t)) return "no";
    if (/^(oi|ola|bom dia|boa tarde|boa noite|e ai|opa)\b/.test(t)) return "greeting";
    if (/\b(cardapio|menu|produtos|o que tem|o que voces tem|ver tudo)\b/.test(t)) return "menu";
    if (/\b(categorias|categoria)\b/.test(t)) return "categories";
    if (/\b(sacola|carrinho|meu pedido ate agora|o que eu pedi)\b/.test(t) &&
        !/\b(acompanhar|status|cancelar|remarcar)\b/.test(t)) return "cart";
    if (/\b(finalizar|fechar pedido|fechar a sacola|concluir|checkout)\b/.test(t)) return "checkout";
    if (/\b(ja paguei|paguei|pagamento feito|fiz o pix)\b/.test(t)) return "paid";
    if (/\b(avaliar|avaliacao|dar nota|dar estrela|estrelas)\b/.test(t)) return "review";
    if (/\b(remarcar|reagendar|mudar o horario|trocar o horario)\b/.test(t)) return "reschedule";
    if (/\b(cancelar|cancela)\b.*\b(pedido|agendamento)\b/.test(t) ||
        /^(cancelar|cancela) (o |meu )?pedido$/.test(t)) return "cancel";
    if (/\b(acompanhar|status|como esta|onde esta|cade|meu pedido)\b/.test(t) &&
        /\b(pedido|acompanhar|status)\b/.test(t)) return "track";
    if (/\b(agendar|agendamento|para depois|programar)\b/.test(t)) return "schedule";
    if (/\b(limpar|esvaziar)\b.*\b(sacola|carrinho)\b/.test(t)) return "clear-cart";
    if (/\b(horario|horarios|que horas|abre|fecha|funciona)\b/.test(t)) return "hours";
    if (/\b(entrega|taxa|frete|bairro|regiao|entregam)\b/.test(t) &&
        /\b(quanto|qual|taxa|frete|entregam|atende|atendem)\b/.test(t)) return "delivery";
    if (/\b(ajuda|como funciona|como peco|como pedir)\b/.test(t)) return "help";
    if (/^(buscar|procurar|pesquisar)\b/.test(t)) return "search";
    return null;
  }

  const QTY_WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4,
    cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
  const FILLER = new Set(["quero", "queria", "pedir", "peco", "me", "ve",
    "traz", "trazer", "adiciona", "adicionar", "coloca", "colocar", "por",
    "favor", "pf", "pra", "para", "mim", "ai", "tambem", "mais", "um",
    "uma", "o", "a", "os", "as", "de", "do", "da", "no", "na", "com"]);

  /* Extrai quantidade ("2 açaí", "dois lanches") e o termo de busca.
   * "um/uma" só conta como quantidade quando sobra termo de busca. */
  function parseQtyAndQuery(text) {
    const words = tokens(text);
    let qty = 1, qtyFound = false;
    const rest = [];
    for (const word of words) {
      if (!qtyFound && /^\d{1,2}$/.test(word) && Number(word) >= 1) {
        qty = Math.min(20, Number(word)); qtyFound = true; continue;
      }
      if (!qtyFound && QTY_WORDS[word] && word !== "um" && word !== "uma") {
        qty = QTY_WORDS[word]; qtyFound = true; continue;
      }
      rest.push(word);
    }
    const query = rest.filter((w) => !FILLER.has(w)).join(" ");
    return { qty, query };
  }

  function productScore(product, queryTokens, categoryName) {
    const name = normalize(product.name);
    const nameTokens = tokens(product.name);
    const haystack = new Set([
      ...nameTokens,
      ...tokens(product.description || ""),
      ...tokens(categoryName || ""),
    ]);
    if (!queryTokens.length) return 0;
    let hits = 0;
    for (const qt of queryTokens) {
      if (haystack.has(qt)) hits += 1;
      else if (nameTokens.some((nt) => nt.startsWith(qt) || qt.startsWith(nt))) hits += 0.7;
    }
    if (!hits) return 0;
    let score = hits / queryTokens.length;
    if (name === queryTokens.join(" ")) score += 2;
    else if (name.includes(queryTokens.join(" "))) score += 1;
    // Cobertura do nome: "açaí" num catálogo com "Açaí montável" e
    // "Açaí tradicional" empata de propósito (ambiguidade pergunta).
    score += queryTokens.filter((qt) => nameTokens.includes(qt)).length /
      Math.max(1, nameTokens.length) * 0.5;
    return score;
  }

  /* Busca no catálogo real. kind: "none" (não achou — nunca inventa),
   * "one" (um produto claro) ou "many" (ambíguo: perguntar tocando). */
  function matchProducts(products, categories, text) {
    const { qty, query } = parseQtyAndQuery(text);
    const queryTokens = tokens(query);
    if (!queryTokens.length) return { kind: "none", qty, query, matches: [] };
    const catName = new Map((categories || []).map((c) => [String(c.id), c.name]));
    const scored = (products || [])
      .filter((p) => p && p.available !== false)
      .map((product) => ({
        product,
        score: productScore(product, queryTokens, catName.get(String(product.categoryId))),
      }))
      .filter((m) => m.score >= 0.6)
      .sort((a, b) => b.score - a.score ||
        String(a.product.name).localeCompare(String(b.product.name)));
    if (!scored.length) return { kind: "none", qty, query, matches: [] };
    const [top, second] = scored;
    const clear = !second || top.score - second.score >= 0.45;
    return {
      kind: clear ? "one" : "many",
      qty, query,
      matches: (clear ? [top] : scored.slice(0, 6)).map((m) => m.product),
    };
  }

  /* Opção de montagem citada no texto ("com banana", "500 ml"). */
  function matchOption(group, text) {
    const t = ` ${normalize(text)} `;
    const found = (group?.options || []).filter((option) =>
      option.available !== false && t.includes(` ${normalize(option.name)} `));
    return found.length === 1 ? found[0] : null;
  }

  function groupRule(group) {
    const min = Number(group?.min) || 0;
    const max = Number(group?.max) || 1;
    if (min >= 1 && max === 1) return "escolha 1 (obrigatório)";
    if (min >= 1) return `escolha de ${min} a ${max} (obrigatório)`;
    return max === 1 ? "escolha até 1 (opcional)" : `escolha até ${max} (opcional)`;
  }
  function validGroupSelection(group, selectedIds) {
    const count = (selectedIds || []).length;
    const min = Number(group?.min) || 0;
    const max = Number(group?.max) || 1;
    if (count < min) return { ok: false, message: `Escolha pelo menos ${min} em "${group.name}".` };
    if (count > max) return { ok: false, message: `Escolha no máximo ${max} em "${group.name}".` };
    return { ok: true, message: "" };
  }
  /* Alterna uma opção respeitando o máximo (max 1 troca a escolha). */
  function toggleOption(group, selectedIds, optionId) {
    const selected = [...(selectedIds || [])];
    const at = selected.indexOf(optionId);
    if (at >= 0) { selected.splice(at, 1); return { selected, message: "" }; }
    const max = Number(group?.max) || 1;
    if (max === 1) return { selected: [optionId], message: "" };
    if (selected.length >= max) {
      return { selected, message: `Em "${group.name}" dá para escolher até ${max}. Toque numa escolhida para trocar.` };
    }
    selected.push(optionId);
    return { selected, message: "" };
  }

  /* Prévia de preço da linha (catálogo). O valor que vale vem do
   * quoteCart/createOrder no servidor. */
  function linePreviewCents(product, options, qty) {
    const byId = new Map();
    for (const group of product?.optionGroups || []) {
      for (const option of group.options || []) {
        byId.set(`${group.id}:${option.id}`, Number(option.priceCents) || 0);
      }
    }
    const extras = (options || []).reduce(
      (sum, o) => sum + (byId.get(`${o.groupId}:${o.optionId}`) || 0), 0);
    const base = product?.promoPriceCents !== null &&
        product?.promoPriceCents !== undefined
      ? Number(product.promoPriceCents) : Number(product?.priceCents) || 0;
    return (base + extras) * (Number(qty) || 1);
  }
  /* Combos vigentes entram no cardápio do chat como itens compráveis
   * (id combo:<id> vira comboId no pedido; preço é do servidor). */
  function catalogWithCombos(store) {
    const combos = (Array.isArray(store?.combos) ? store.combos : [])
      .filter((c) => c && c.available !== false)
      .map((c) => ({
        id: `combo:${c.id}`, comboId: String(c.id), categoryId: "__combos",
        name: c.name, available: true, optionGroups: [],
        description: [c.description,
          (c.items || []).map((i) => `${i.qty}x ${i.name}`).join(", ")]
          .filter(Boolean).join(" · "),
        priceCents: c.originalPriceCents, promoPriceCents: c.priceCents,
        promotion: { id: String(c.id), name: c.name, type: "combo",
          label: "Combo" },
      }));
    return [...combos, ...(Array.isArray(store?.products) ? store.products : [])];
  }
  function categoriesWithCombos(store) {
    const categories = Array.isArray(store?.categories) ? store.categories : [];
    return (store?.combos || []).some((c) => c && c.available !== false)
      ? [{ id: "__combos", name: "Combos e promoções" }, ...categories]
      : categories;
  }
  /* Preço com promoção para o texto do chat: original, promocional e
   * economia; leve X pague Y vai como selo (depende da quantidade). */
  function priceLabel(product) {
    const label = product?.promotion?.label;
    if (product?.promoPriceCents !== null &&
        product?.promoPriceCents !== undefined &&
        Number(product.promoPriceCents) < Number(product.priceCents)) {
      return `de ${money(product.priceCents)} por ` +
        `${money(product.promoPriceCents)} ` +
        `(economia de ${money(product.priceCents - product.promoPriceCents)})` +
        (label ? ` · ${label}` : "");
    }
    return `${money(product?.priceCents)}${label ? ` · ${label}` : ""}`;
  }
  function optionNames(product, options) {
    const names = new Map();
    for (const group of product?.optionGroups || []) {
      for (const option of group.options || []) {
        names.set(`${group.id}:${option.id}`, option.name);
      }
    }
    return (options || []).map((o) => names.get(`${o.groupId}:${o.optionId}`))
      .filter(Boolean);
  }

  /* Retirada/pagamento da loja (contrato do servidor; sem campos =
   * só Pix + entrega, comportamento antigo). */
  const PAYMENT_LABELS = { cash: "Dinheiro", pix: "Pix automático",
    credit: "Cartão de crédito online" };
  function pickupOf(store) {
    const raw = store?.pickup || {};
    return { enabled: raw.enabled === true,
      instructions: String(raw.instructions || "").trim(),
      minutes: Math.max(0, Math.round(Number(raw.minutes) || 0)) };
  }
  function paymentMethodsOf(store) {
    if (!Array.isArray(store?.paymentMethods)) return [];
    return store.paymentMethods
      .filter((m) => PAYMENT_LABELS[m?.method] && m.enabled !== false)
      .map((m) => ({ method: m.method,
        label: m.label || PAYMENT_LABELS[m.method],
        provider: m.method === "cash" ? null : m.provider === "manual" ? "manual" : "mercadopago",
        feePercentBps: Math.max(0, Math.round(Number(m.feePercentBps) || 0)),
        installmentFeePercentBps: Math.max(0,
          Math.round(Number(m.installmentFeePercentBps) || 0)),
        feeFixedCents: Math.max(0, Math.round(Number(m.feeFixedCents) || 0)),
        feePayer: m.feePayer === "customer" ? "customer" : "store",
        releaseDays: Number(m.releaseDays) || 0,
        maxInstallments: Math.min(12, Math.max(1,
          Math.round(Number(m.maxInstallments) || 1))),
        returnPolicy: m.returnPolicy || "delivery",
        feeText: String(m.feeText || "") }));
  }
  function paymentFeeText(method, installments = 1) {
    if (method?.method === "cash") {
      return "sem taxa de processamento · pagar na entrega ou retirada";
    }
    if (method?.provider === "manual") return "conferência manual pela loja · consulte eventuais tarifas bancárias";
    if (method?.feeText && installments === 1) return method.feeText;
    const bps = (Number(method?.feePercentBps) || 0) +
      (Number(method?.installmentFeePercentBps) || 0) *
        Math.max(0, installments - 1);
    const fixed = Number(method?.feeFixedCents) || 0;
    const release = method?.method === "credit"
      ? Number(method.releaseDays) === 0 ? "liberação na hora"
        : `liberação em ${Number(method.releaseDays) || 30} dias`
      : "liberação na hora";
    if (!bps && !fixed) {
      return `sem taxa de processamento configurada · ${release}`;
    }
    const parts = [];
    if (bps) parts.push(`${(bps / 100).toFixed(2).replace(".", ",").replace(/,?0+$/, "")}%`);
    if (fixed) parts.push(money(fixed));
    return (method.feePayer === "store"
      ? `taxa de processamento de ${parts.join(" + ")} absorvida pela loja`
      : `+ ${parts.join(" + ")} de taxa de processamento`) + ` · ${release}`;
  }
  function parseFulfillment(text, store) {
    const t = normalize(text);
    if (/\b(retirada|retirar|buscar|pegar na loja|vou buscar)\b/.test(t)) {
      return pickupOf(store).enabled ? "pickup" : null;
    }
    if (/\b(entrega|entregar|motoboy|em casa)\b/.test(t)) return "delivery";
    return null;
  }
  function parsePaymentMethod(text, store) {
    const t = normalize(text);
    const enabled = new Set(paymentMethodsOf(store).map((m) => m.method));
    const found = /\b(dinheiro|especie)\b/.test(t) ? "cash"
      : /\bpix\b/.test(t) ? "pix"
      : /\b(credito|cartao)\b/.test(t) ? "credit" : null;
    return found && enabled.has(found) ? found : null;
  }
  /* Valor em texto -> centavos ou null. */
  function parseMoneyText(text) {
    const raw = String(text || "").replace(/r\$/i, "")
      .replace(/[^\d.,]/g, "").trim();
    if (!raw) return null;
    const normalized = raw.includes(",")
      ? raw.replace(/\./g, "").replace(",", ".") : raw;
    const value = Number(normalized);
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.round(value * 100);
  }
  function customerPaymentInstruction(order) {
    const pay = order?.payment || {};
    if (pay.provider === "mercadopago" || pay.automatic) return "";
    const method = pay.method || "pix";
    if (method === "pix") return "";
    const pickup = order?.fulfillment === "pickup";
    const what = method === "cash" ? "em dinheiro"
      : method === "debit" ? "no cartão de débito na maquininha"
      : "no cartão de crédito na maquininha";
    const legacy = method !== "cash";
    let text = `Pague ${money(order?.totalCents || 0)} ${what} ` +
      `${pickup ? "na retirada" : "na entrega"}${legacy ? " (pedido antigo)" : ""}.`;
    if (method === "cash" && Number(pay.changeForCents) > 0) {
      text += ` Troco para ${money(pay.changeForCents)}` +
        (Number(pay.changeCents) > 0
          ? ` (troco de ${money(pay.changeCents)}).` : ".");
    }
    return text;
  }

  /* Estado da loja para o chat: o que dá para fazer e o que falta.
   * Loja incompleta (sem produtos/Pix/horários/áreas), pausada ou
   * fechada não gera pedido fingido: explica e oferece o que existe
   * (ver cardápio, agendar quando fechada, acompanhar pedido). */
  function storeChatState(store) {
    const products = Array.isArray(store?.products) ? store.products : [];
    const areas = Array.isArray(store?.areas) ? store.areas : [];
    const missing = [];
    if (!products.length) missing.push("produtos no cardápio");
    if (!paymentMethodsOf(store).length) {
      missing.push("forma de pagamento (Dinheiro ou Mercado Pago)");
    }
    if (!store?.hours || !Object.keys(store.hours).length) missing.push("horários de funcionamento");
    if (!areas.length && !pickupOf(store).enabled) missing.push("áreas de entrega ou retirada");
    const paused = store?.paused === true;
    const openNow = store?.openNow === true;
    const schedulingEnabled = store?.scheduling?.enabled !== false;
    const complete = missing.length === 0;
    return {
      name: store?.name || "a loja",
      productCount: products.length,
      missing, complete, paused, openNow, schedulingEnabled,
      canBrowse: products.length > 0,
      canOrderNow: complete && !paused && openNow,
      canSchedule: complete && !paused && schedulingEnabled,
      // Fechada agora, mas completa: o caminho é agendar.
      scheduleOnly: complete && !paused && !openNow && schedulingEnabled,
    };
  }
  function storeBlockMessage(state) {
    if (!state.complete) {
      return `${state.name} ainda está terminando a configuração ` +
        `(${state.missing.join(", ")}) e ainda não recebe pedidos por aqui. ` +
        "Assim que a loja concluir, você pede conversando neste chat.";
    }
    if (state.paused) {
      return `${state.name} pausou os pedidos no momento. ` +
        "Você pode ver o cardápio e acompanhar um pedido já feito; " +
        "para pedir, volte quando a loja retomar.";
    }
    if (!state.openNow && state.canSchedule) {
      return `${state.name} está fechada neste horário, mas você pode ` +
        "montar o pedido e agendar para um horário de funcionamento.";
    }
    if (!state.openNow) {
      return `${state.name} está fechada neste horário e não aceita ` +
        "agendamento. Você pode ver o cardápio e voltar no horário de funcionamento.";
    }
    return "";
  }

  const digits = (value) => String(value || "").replace(/\D/g, "");
  function validPhone(value) {
    const d = digits(value);
    return d.length === 10 || d.length === 11;
  }
  /* "Rua das Flores, 10" / "Av. Central 250" -> {street, number}. */
  function parseAddress(text) {
    const raw = String(text || "").trim();
    const match = raw.match(/^(.+?)[,\s]+(\d{1,6}[a-zA-Z]?)$/);
    if (!match || match[1].trim().length < 3) return null;
    return { street: match[1].trim().replace(/,$/, ""), number: match[2] };
  }
  /* Agendamento por texto simples: "hoje 19h", "amanhã 19:30".
   * Retorna ms ou null (a interface também oferece seletor de data). */
  function parseScheduleText(text, now = Date.now()) {
    const t = normalize(text);
    const time = t.match(/\b(\d{1,2})(?:[:h](\d{2}))?\s*h?\b/);
    if (!time) return null;
    const hour = Number(time[1]);
    const minute = Number(time[2] || 0);
    if (hour > 23 || minute > 59) return null;
    const date = new Date(now);
    if (/\bamanha\b/.test(t)) date.setDate(date.getDate() + 1);
    else if (!/\bhoje\b/.test(t)) return null;
    date.setHours(hour, minute, 0, 0);
    return date.getTime();
  }

  const cartItemsPayload = (cart) => (cart || []).map((line) => ({
    ...(String(line.productId).startsWith("combo:")
      ? { comboId: String(line.productId).slice("combo:".length) }
      : { productId: String(line.productId) }),
    qty: line.qty,
    ...(line.note ? { note: String(line.note) } : {}),
    ...(Array.isArray(line.options) && line.options.length
      ? { options: line.options.map((o) => ({
          groupId: String(o.groupId), optionId: String(o.optionId) })) }
      : {}),
  }));

  /* Código digitado no passo do cupom: FID-... é benefício de
   * fidelidade, o resto é cupom da loja (não acumulam). */
  function splitCouponLoyalty(couponCode, loyaltyCode) {
    const coupon = String(couponCode || "").trim().toUpperCase();
    const loyalty = String(loyaltyCode || "").trim().toUpperCase();
    if (loyalty) return { couponCode: coupon, loyaltyCode: loyalty };
    return coupon.startsWith("FID-")
      ? { couponCode: "", loyaltyCode: coupon }
      : { couponCode: coupon, loyaltyCode: "" };
  }
  function buildQuoteInput({ slug, cart, neighborhood, zone, couponCode,
      loyaltyCode, customerToken, useLoyalty,
      scheduledFor, fulfillment, paymentMethod, installments, changeForCents }) {
    const codes = splitCouponLoyalty(couponCode, loyaltyCode);
    const pickup = fulfillment === "pickup";
    return {
      slug,
      items: cartItemsPayload(cart),
      fulfillment: pickup ? "pickup" : "delivery",
      paymentMethod: PAYMENT_LABELS[paymentMethod] ? paymentMethod : "pix",
      ...(paymentMethod === "credit"
        ? { installments: Math.min(12, Math.max(1,
            Math.round(Number(installments) || 1))) } : {}),
      ...(paymentMethod === "cash" && Number(changeForCents) > 0
        ? { changeForCents: Math.round(Number(changeForCents)) } : {}),
      ...(!pickup && neighborhood ? { neighborhood } : {}),
      ...(!pickup && zone ? { selectedZone: zone } : {}),
      ...(codes.couponCode ? { couponCode: codes.couponCode } : {}),
      ...(codes.loyaltyCode ? { loyaltyCode: codes.loyaltyCode } : {}),
      ...(customerToken ? { customerToken: String(customerToken) } : {}),
      ...(useLoyalty === false ? { useLoyalty: false } : {}),
      ...(scheduledFor ? { scheduledFor } : {}),
    };
  }

  /* Pedido pelo chat da loja: canal/origem próprios, confirmação
   * explícita obrigatória no servidor e nenhum preço vindo do cliente. */
  function buildCreateInput({ slug, requestId, cart, customer, neighborhood,
      zone, couponCode, loyaltyCode, customerToken, useLoyalty,
      scheduledFor, notes, consent, addressId,
      addressLabel, addressMakePrimary, fulfillment, paymentMethod,
      installments, changeForCents }) {
    const pickup = fulfillment === "pickup";
    const codes = splitCouponLoyalty(couponCode, loyaltyCode);
    return {
      slug, requestId,
      channel: CHANNEL, origin: ORIGIN, confirmed: true,
      items: cartItemsPayload(cart),
      fulfillment: pickup ? "pickup" : "delivery",
      paymentMethod: PAYMENT_LABELS[paymentMethod] ? paymentMethod : "pix",
      ...(paymentMethod === "credit"
        ? { installments: Math.min(12, Math.max(1,
            Math.round(Number(installments) || 1))) } : {}),
      ...(paymentMethod === "cash" && Number(changeForCents) > 0
        ? { changeForCents: Math.round(Number(changeForCents)) } : {}),
      customer: {
        name: String(customer?.name || "").trim(),
        phone: digits(customer?.phone),
        street: pickup ? "" : String(customer?.street || "").trim(),
        number: pickup ? "" : String(customer?.number || "").trim(),
        complement: pickup ? "" : String(customer?.complement || "").trim(),
        reference: pickup ? "" : String(customer?.reference || "").trim(),
      },
      ...(pickup ? {} : { neighborhood: String(neighborhood || "").trim() }),
      ...(!pickup && zone ? { selectedZone: zone } : {}),
      ...(codes.couponCode ? { couponCode: codes.couponCode } : {}),
      ...(codes.loyaltyCode ? { loyaltyCode: codes.loyaltyCode } : {}),
      ...(customerToken ? { customerToken: String(customerToken) } : {}),
      ...(useLoyalty === false ? { useLoyalty: false } : {}),
      ...(scheduledFor ? { scheduledFor } : {}),
      notes: String(notes || "").trim(),
      ...(!pickup && addressId ? { addressId: String(addressId) } : {}),
      ...(!pickup && (addressLabel || "").trim()
        ? { addressLabel: addressLabel.trim().slice(0, 30) } : {}),
      ...(!pickup && addressMakePrimary === true
        ? { addressMakePrimary: true } : {}),
      // Consentimentos só vão com as respostas do cliente no chat;
      // sem perguntar, o campo é omitido e nada é guardado.
      ...(consent ? { customerConsent: {
        explicit: true,
        reuse: consent.reuse === true,
        storeOffers: consent.storeOffers === true,
        expressOffers: consent.expressOffers === true,
        crossStore: consent.crossStore === true,
        ...(consent.crossStoreRevoke === true
          ? { crossStoreRevoke: true } : {}),
      } } : {}),
    };
  }

  /* Avisos de status com o chat aberto: verificação periódica no
   * servidor (orderUpdates com marco since), sem push inventado.
   * Evento já mostrado nunca repete, mesmo se a resposta voltar. */
  const NOTICE_POLL_MS = 45000;
  const NOTICE_RETRY_MS = 60000;
  /* Aguardando Pix (janela curta do pagamento): verificação rápida
   * para o cliente ver "Pix confirmado" em segundos após o webhook
   * do Mercado Pago confirmar no servidor, sem atualizar a página.
   * Só com a aba visível; em segundo plano volta ao ritmo espaçado
   * (custo só quando necessário) e ao voltar para a aba a interface
   * verifica na hora. Não é push: página fechada não recebe aviso. */
  const NOTICE_PIX_POLL_MS = 5000;
  function awaitingPixStatus(status) {
    return ["awaiting_payment", "awaiting_confirmation"].includes(status);
  }
  function noticePollDelay({ awaitingPix, hidden } = {}) {
    return awaitingPix && !hidden ? NOTICE_PIX_POLL_MS : NOTICE_POLL_MS;
  }
  /* Texto do aviso de Pix confirmado na conversa: direto e sem
   * depender de o cliente tocar em "já paguei" ou atualizar. */
  function noticeText(event, code) {
    if (event?.type === "pix_confirmed") {
      return `Pix confirmado ✓ Pedido ${code || ""}: pagamento ` +
        "recebido pela loja e pedido aceito. Não precisa enviar " +
        "comprovante.";
    }
    return event?.message || "";
  }
  function newNoticeEvents(events, seenIds) {
    const seen = new Set(seenIds || []);
    const out = [];
    for (const event of events || []) {
      if (!event?.id || !event?.type || seen.has(event.id)) continue;
      seen.add(event.id);
      out.push(event);
    }
    return out;
  }
  function shouldPollNotices({ open, order, terminal } = {}) {
    return Boolean(open && order?.code && order?.phone && !terminal);
  }
  function buildUpdatesInput(order, since, ackEventIds) {
    return {
      code: order?.code, phone: order?.phone, channel: CHANNEL,
      ...(since ? { since } : {}),
      ...(Array.isArray(ackEventIds) && ackEventIds.length
        ? { ackEventIds: ackEventIds.slice(-30) } : {}),
    };
  }
  /* Notificação do navegador (só com permissão do cliente): título da
   * loja e texto do aviso sem o link de rastreio comprido. */
  function noticeNotification(event, storeName) {
    const body = String(event?.message || "")
      .replace(/\nAcompanhe a entrega pelo rastreio:.*$/s, "").trim();
    return {
      title: `${storeName || "Loja"} · ${event?.label || "Atualização do pedido"}`,
      body: body || "Seu pedido foi atualizado.",
      tag: `express-loja-${event?.id || "pedido"}`,
    };
  }

  return {
    CHANNEL, ORIGIN, ORIGIN_LABEL,
    NOTICE_POLL_MS, NOTICE_RETRY_MS, NOTICE_PIX_POLL_MS,
    awaitingPixStatus, noticePollDelay, noticeText,
    newNoticeEvents, shouldPollNotices,
    buildUpdatesInput, noticeNotification,
    normalize, tokens, money, isYes, isNo, isSkip, parseIntent,
    parseQtyAndQuery, matchProducts, matchOption,
    groupRule, validGroupSelection, toggleOption,
    linePreviewCents, optionNames, catalogWithCombos, categoriesWithCombos,
    priceLabel,
    storeChatState, storeBlockMessage,
    validPhone, parseAddress, parseScheduleText,
    PAYMENT_LABELS, pickupOf, paymentMethodsOf, paymentFeeText,
    parseFulfillment, parsePaymentMethod, parseMoneyText,
    customerPaymentInstruction,
    buildQuoteInput, buildCreateInput, splitCouponLoyalty,
  };
});
