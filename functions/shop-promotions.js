"use strict";

// Combos e promoções programadas da loja própria (Express Delivery).
//
// Modelo RTDB (escrita só servidor, leitura só via Function shop):
//   shopPromotions/{storeUid}/{id}
//     type "combo"        itens do catálogo por preço fechado
//     type "buy_x_pay_y"  leve X pague Y em produto ou categoria
//     type "discount"     percentual ou valor fixo por unidade em
//                         produto, categoria ou loja toda
//   Programação comum: active (ativar/pausar), weekdays (0=domingo..
//   6=sábado; vazio = todos), startTime/endTime "HH:MM" no fuso
//   America/Sao_Paulo (vazio = dia todo; fim <= início vira a
//   madrugada), startsAt/endsAt (validade em ms; null = sem limite) e
//   maxUses/usedCount (limite de pedidos com a promoção; null = sem
//   limite, validado e reivindicado no servidor na criação).
//
// Regras de preço: o servidor recalcula tudo a partir do catálogo;
// preço enviado pelo cliente é ignorado. O desconto promocional é
// custo da loja e fica registrado separado no pedido
// (promotionDiscountCents). Promoção nunca altera a taxa do motoboy:
// ele sempre recebe a tarifa cheia da tabela (+ excedente repassado).
// Promoções não acumulam na mesma linha da sacola: vale a de maior
// desconto para aquelas linhas; linhas diferentes podem ter
// promoções diferentes. Combo não recebe outra promoção por cima.

const PROMOTION_TYPES = ["combo", "buy_x_pay_y", "discount"];
const WEEKDAY_LABELS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MAX_PROMOTIONS = 100;
const MAX_COMBO_ITEMS = 20;

const brl = cents => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;

function saoPauloParts(now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo", weekday: "short",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(now));
  const get = type => parts.find(part => part.type === type).value;
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    .indexOf(get("weekday"));
  return { weekday, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

const timeToMinutes = value => {
  const [hour, minute] = String(value).split(":").map(Number);
  return hour * 60 + minute;
};

// A promoção vale neste instante? (ativa, dentro da validade, com uso
// disponível, no dia da semana e na janela de horário programados.)
function isPromotionEffective(promo, at) {
  if (!promo || promo.active === false) return false;
  if (promo.startsAt && at < promo.startsAt) return false;
  if (promo.endsAt && at > promo.endsAt) return false;
  if (promo.maxUses && (promo.usedCount || 0) >= promo.maxUses) return false;
  const weekdays = Array.isArray(promo.weekdays) ? promo.weekdays : [];
  const { weekday, minutes } = saoPauloParts(at);
  const dayOk = day => !weekdays.length || weekdays.includes(day);
  if (!promo.startTime || !promo.endTime) return dayOk(weekday);
  const start = timeToMinutes(promo.startTime);
  const end = timeToMinutes(promo.endTime);
  if (end > start) return dayOk(weekday) && minutes >= start && minutes < end;
  // Janela que vira a madrugada (ex.: 18:00–02:00): depois da meia-noite
  // o dia que conta é o dia em que a janela começou.
  if (minutes >= start) return dayOk(weekday);
  if (minutes < end) return dayOk((weekday + 6) % 7);
  return false;
}

function promotionLabel(promo) {
  if (!promo) return "";
  if (promo.type === "combo") return "Combo";
  if (promo.type === "buy_x_pay_y") {
    return `Leve ${promo.buyQty} pague ${promo.payQty}`;
  }
  if (promo.type === "discount") {
    return promo.valueType === "percent"
      ? `${promo.value}% OFF` : `${brl(promo.value || 0)} OFF`;
  }
  return "";
}

// Texto curto da programação para dashboard/cliente ("seg a sex ·
// 18:00–22:00 · até 31/12"). Sem programação = "todos os dias".
function scheduleText(promo) {
  const parts = [];
  const weekdays = Array.isArray(promo?.weekdays) ? promo.weekdays : [];
  if (weekdays.length && weekdays.length < 7) {
    parts.push([...weekdays].sort((a, b) => a - b)
      .map(day => WEEKDAY_LABELS[day]).join(", "));
  }
  if (promo?.startTime && promo?.endTime) {
    parts.push(`${promo.startTime}–${promo.endTime}`);
  }
  if (promo?.endsAt) {
    const date = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit",
    }).format(new Date(promo.endsAt));
    parts.push(`até ${date}`);
  }
  return parts.length ? parts.join(" · ") : "todos os dias";
}

// Valida e normaliza uma promoção vinda do dashboard. `fail` e os
// validadores de texto/inteiro/chave são os do shop.js (mesmos erros).
// Campos ausentes na edição mantêm o valor existente (pausar/ativar
// pode mandar só { id, active }).
function validatePromotion(input, existing, catalog, helpers) {
  const { fail, text, intIn, key, maxTotalCents } = helpers;
  const pick = field => input[field] !== undefined ? input[field]
    : existing?.[field];
  const type = text(pick("type"), 20, true).toLowerCase();
  fail(PROMOTION_TYPES.includes(type), "Tipo de promoção inválido.",
    "invalid-argument");
  const name = text(pick("name"), 80, true);
  const description = text(pick("description"), 200);
  const weekdaysInput = pick("weekdays") ?? [];
  fail(Array.isArray(weekdaysInput) && weekdaysInput.length <= 7 &&
    weekdaysInput.every(day => Number.isSafeInteger(day) && day >= 0 && day <= 6),
    "Dias da semana da promoção inválidos.", "invalid-argument");
  const weekdays = [...new Set(weekdaysInput)].sort((a, b) => a - b);
  const startTime = text(pick("startTime"), 5) || null;
  const endTime = text(pick("endTime"), 5) || null;
  fail(Boolean(startTime) === Boolean(endTime),
    "Informe o início e o fim da janela de horário da promoção.",
    "invalid-argument");
  if (startTime) {
    fail(/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) && startTime !== endTime,
      "Janela de horário da promoção inválida.", "invalid-argument");
  }
  const startsAt = pick("startsAt") ?? null;
  const endsAt = pick("endsAt") ?? null;
  for (const [label, at] of [["Início", startsAt], ["Validade", endsAt]]) {
    fail(at === null || (Number.isSafeInteger(at) && at > 0),
      `${label} da promoção inválido.`, "invalid-argument");
  }
  fail(!startsAt || !endsAt || endsAt > startsAt,
    "A validade deve ser depois do início.", "invalid-argument");
  const maxUsesInput = pick("maxUses") ?? null;
  fail(maxUsesInput === null || maxUsesInput === 0 ||
    (Number.isSafeInteger(maxUsesInput) && maxUsesInput >= 1 &&
      maxUsesInput <= 100000),
    "Limite de usos da promoção inválido.", "invalid-argument");
  const promo = {
    type, name, description, weekdays, startTime, endTime,
    startsAt, endsAt, maxUses: maxUsesInput || null,
    active: input.active !== undefined ? input.active === true
      : existing?.active !== false,
  };
  const productOf = productId => catalog?.products?.[productId];
  const requireProduct = productId => {
    fail(productOf(productId),
      "Produto da promoção não encontrado no cardápio.", "invalid-argument");
  };
  const requireCategory = categoryId => {
    fail(catalog?.categories?.[categoryId],
      "Categoria da promoção não encontrada no cardápio.", "invalid-argument");
  };
  if (type === "combo") {
    const itemsInput = pick("items");
    fail(Array.isArray(itemsInput) && itemsInput.length >= 1 &&
      itemsInput.length <= MAX_COMBO_ITEMS,
      "Escolha os itens do combo.", "invalid-argument");
    const seen = new Set();
    promo.items = itemsInput.map(item => {
      const productId = key(item?.productId, "Produto do combo");
      fail(!seen.has(productId), "Item repetido no combo; junte as quantidades.",
        "invalid-argument");
      seen.add(productId);
      requireProduct(productId);
      return { productId,
        qty: intIn(item?.qty, 1, 20, "Quantidade do item do combo") };
    });
    promo.priceCents = intIn(pick("priceCents"), 1, maxTotalCents,
      "Preço do combo");
    const original = comboOriginalCents(promo, catalog);
    fail(original !== null && promo.priceCents < original,
      "O preço do combo precisa ser menor que a soma dos itens separados.",
      "invalid-argument");
  } else {
    const scope = text(pick("scope"), 20, true).toLowerCase();
    const scopes = type === "discount"
      ? ["product", "category", "all"] : ["product", "category"];
    fail(scopes.includes(scope), "Alcance da promoção inválido.",
      "invalid-argument");
    promo.scope = scope;
    if (scope === "product") {
      promo.productId = key(pick("productId"), "Produto da promoção");
      requireProduct(promo.productId);
    }
    if (scope === "category") {
      promo.categoryId = key(pick("categoryId"), "Categoria da promoção");
      requireCategory(promo.categoryId);
    }
    if (type === "buy_x_pay_y") {
      promo.buyQty = intIn(pick("buyQty"), 2, 20, "Quantidade para levar");
      promo.payQty = intIn(pick("payQty"), 1, promo.buyQty - 1,
        "Quantidade para pagar");
    } else {
      promo.valueType = text(pick("valueType"), 20, true).toLowerCase();
      fail(["percent", "fixed"].includes(promo.valueType),
        "Tipo de desconto inválido.", "invalid-argument");
      promo.value = intIn(pick("value"), 1,
        promo.valueType === "percent" ? 90 : maxTotalCents,
        "Valor do desconto");
    }
  }
  return promo;
}

// Soma dos itens do combo pelos preços atuais do catálogo; null se
// algum item sumiu do cardápio (combo não pode ser vendido assim).
function comboOriginalCents(promo, catalog) {
  let total = 0;
  for (const item of promo?.items || []) {
    const product = catalog?.products?.[item.productId];
    if (!product || !Number.isSafeInteger(product.priceCents)) return null;
    total += product.priceCents * item.qty;
  }
  return total;
}

function comboAvailable(promo, catalog) {
  return (promo?.items || []).every(item => {
    const product = catalog?.products?.[item.productId];
    if (!product || product.available === false) return false;
    const stock = catalog?.inventory?.items?.[item.productId];
    if (stock?.enabled && stock.quantity < item.qty) return false;
    const category = catalog?.categories?.[product.categoryId];
    return !category || category.active !== false;
  });
}

// Visão pública/lojista de uma promoção (sem contadores internos além
// do uso, que o lojista precisa ver; cliente não recebe maxUses).
function promotionView(promo, catalog, { owner = false } = {}) {
  const view = {
    id: promo.id, type: promo.type, name: promo.name,
    description: promo.description || "",
    label: promotionLabel(promo), scheduleText: scheduleText(promo),
    active: promo.active !== false,
    weekdays: promo.weekdays || [], startTime: promo.startTime || null,
    endTime: promo.endTime || null, startsAt: promo.startsAt || null,
    endsAt: promo.endsAt || null,
  };
  if (owner) {
    view.maxUses = promo.maxUses || null;
    view.usedCount = promo.usedCount || 0;
  }
  if (promo.type === "combo") {
    const originalPriceCents = comboOriginalCents(promo, catalog);
    view.priceCents = promo.priceCents;
    view.originalPriceCents = originalPriceCents;
    view.savingsCents = originalPriceCents === null ? 0
      : Math.max(0, originalPriceCents - promo.priceCents);
    view.available = comboAvailable(promo, catalog) &&
      originalPriceCents !== null;
    view.items = (promo.items || []).map(item => ({
      productId: item.productId, qty: item.qty,
      name: catalog?.products?.[item.productId]?.name || "Item",
      priceCents: catalog?.products?.[item.productId]?.priceCents ?? null,
    }));
  } else {
    view.scope = promo.scope;
    view.productId = promo.productId || null;
    view.categoryId = promo.categoryId || null;
    if (promo.type === "buy_x_pay_y") {
      view.buyQty = promo.buyQty;
      view.payQty = promo.payQty;
    } else {
      view.valueType = promo.valueType;
      view.value = promo.value;
    }
  }
  return view;
}

const effectivePromotions = (promotions, at) =>
  Object.entries(promotions || {})
    .map(([id, promo]) => ({ id, ...promo }))
    .filter(promo => isPromotionEffective(promo, at));

const appliesToProduct = (promo, product) =>
  promo.scope === "all" ||
  (promo.scope === "product" && promo.productId === product.id) ||
  (promo.scope === "category" && promo.categoryId === product.categoryId);

// Desconto por unidade de uma promoção "discount" sobre um preço.
function unitDiscountCents(promo, unitPriceCents) {
  if (promo.type !== "discount") return 0;
  return promo.valueType === "percent"
    ? Math.floor(unitPriceCents * promo.value / 100)
    : Math.min(promo.value, unitPriceCents);
}

// Anota os produtos do catálogo público com o preço promocional
// vigente (original riscado + economia na página/vitrine/chat).
// Leve X pague Y não muda o preço unitário: vai só o selo, porque o
// desconto depende da quantidade na sacola.
function annotateProducts(products, promotions) {
  const discounts = promotions.filter(promo => promo.type === "discount");
  const buyX = promotions.filter(promo => promo.type === "buy_x_pay_y");
  return products.map(product => {
    const applicable = [...discounts, ...buyX]
      .filter(promo => appliesToProduct(promo, product));
    if (!applicable.length) return product;
    const best = discounts
      .filter(promo => appliesToProduct(promo, product))
      .map(promo => ({ promo,
        discount: unitDiscountCents(promo, product.priceCents) }))
      .filter(entry => entry.discount > 0)
      .sort((a, b) => b.discount - a.discount ||
        String(a.promo.id).localeCompare(String(b.promo.id)))[0];
    const badge = best?.promo ||
      buyX.find(promo => appliesToProduct(promo, product));
    return {
      ...product,
      ...(best ? {
        originalPriceCents: product.priceCents,
        promoPriceCents: product.priceCents - best.discount,
        promoDiscountCents: best.discount,
      } : {}),
      promotion: {
        id: badge.id, name: badge.name, type: badge.type,
        label: promotionLabel(badge),
        ...(badge.type === "buy_x_pay_y"
          ? { buyQty: badge.buyQty, payQty: badge.payQty } : {}),
      },
      promotions: applicable.map(promo => ({
        id: promo.id, name: promo.name, type: promo.type,
        label: promotionLabel(promo),
      })),
    };
  });
}

// Aplica as promoções vigentes às linhas já precificadas pelo
// catálogo. Linhas de combo trazem comboSavingsCents (economia por
// linha) e não recebem outra promoção. Devolve as linhas anotadas
// (promotionDiscountCents/promotionId/promotionName por linha), o
// desconto total e a lista de promoções aplicadas (para registrar no
// pedido e reivindicar limite de usos).
function applyPromotions(lines, promotions) {
  const result = lines.map(line => ({
    ...line, promotionDiscountCents: 0,
    promotionId: null, promotionName: null,
  }));
  const applied = new Map();
  const addApplied = (promo, discountCents) => {
    const entry = applied.get(promo.id) || {
      id: promo.id, name: promo.name, type: promo.type, discountCents: 0,
    };
    entry.discountCents += discountCents;
    applied.set(promo.id, entry);
  };
  const claimed = new Set();
  result.forEach((line, index) => {
    if (!line.comboId) return;
    claimed.add(index);
    const savings = Math.max(0, line.comboSavingsCents || 0);
    if (savings > 0) {
      line.promotionDiscountCents = savings;
      line.promotionId = line.comboId;
      line.promotionName = line.name;
      addApplied({ id: line.comboId, name: line.name, type: "combo" },
        savings);
    }
  });
  const candidates = promotions
    .filter(promo => promo.type !== "combo")
    .map(promo => ({ promo, potential: candidateDiscount(promo, result, null) }))
    .filter(entry => entry.potential.total > 0)
    .sort((a, b) => b.potential.total - a.potential.total ||
      String(a.promo.id).localeCompare(String(b.promo.id)));
  for (const { promo } of candidates) {
    const { total, perLine } = candidateDiscount(promo, result, claimed);
    if (total <= 0) continue;
    for (const [index, discount] of perLine) {
      result[index].promotionDiscountCents += discount;
      result[index].promotionId = promo.id;
      result[index].promotionName = promo.name;
      claimed.add(index);
    }
    // Linhas elegíveis que entraram na conta (ex.: unidades pagas do
    // leve X pague Y) também ficam com esta promoção, sem acumular.
    result.forEach((line, index) => {
      if (!claimed.has(index) && lineEligible(promo, line)) claimed.add(index);
    });
    addApplied(promo, total);
  }
  const promotionDiscountCents = result
    .reduce((sum, line) => sum + line.promotionDiscountCents, 0);
  return {
    lines: result, promotionDiscountCents,
    applied: [...applied.values()],
  };
}

const lineEligible = (promo, line) => !line.comboId &&
  appliesToProduct(promo, { id: line.productId, categoryId: line.categoryId });

// Desconto de uma promoção sobre as linhas ainda não reivindicadas
// (claimed null = potencial, ignorando reivindicações).
function candidateDiscount(promo, lines, claimed) {
  const perLine = new Map();
  const eligible = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line, index }) => lineEligible(promo, line) &&
      (!claimed || !claimed.has(index)));
  if (promo.type === "discount") {
    for (const { line, index } of eligible) {
      const discount = unitDiscountCents(promo, line.priceCents) * line.qty;
      if (discount > 0) perLine.set(index, discount);
    }
  } else if (promo.type === "buy_x_pay_y") {
    const units = [];
    for (const { line, index } of eligible) {
      for (let i = 0; i < line.qty; i += 1) {
        units.push({ index, unitPriceCents: line.priceCents });
      }
    }
    const freeCount = Math.floor(units.length / promo.buyQty) *
      (promo.buyQty - promo.payQty);
    // As unidades grátis são as mais baratas das elegíveis.
    units.sort((a, b) => a.unitPriceCents - b.unitPriceCents);
    for (const unit of units.slice(0, freeCount)) {
      perLine.set(unit.index,
        (perLine.get(unit.index) || 0) + unit.unitPriceCents);
    }
  }
  return {
    perLine,
    total: [...perLine.values()].reduce((sum, value) => sum + value, 0),
  };
}

module.exports = {
  PROMOTION_TYPES, MAX_PROMOTIONS, isPromotionEffective,
  promotionLabel, scheduleText, validatePromotion, comboOriginalCents,
  comboAvailable, promotionView, effectivePromotions, annotateProducts,
  applyPromotions, unitDiscountCents,
};
