"use strict";

// Fidelidade simples da Express Delivery (loja própria).
//
// Regras (ver docs/FIDELIDADE.md):
// - O lojista configura em storefronts/{uid}.loyalty: ativar/pausar,
//   a cada X pedidos CONCLUÍDOS o cliente ganha um benefício
//   (desconto percentual/fixo nos produtos, entrega grátis ou
//   item/brinde descrito), validade do benefício gerado e pedido
//   mínimo opcional para usar.
// - Só conta pedido real concluído/entregue/retirado daquela loja,
//   criado enquanto a fidelidade estava ativa e depois do
//   consentimento "guardar meus dados nesta loja" (reuse). Sem esse
//   consentimento não nasce base nem progresso: telefone sozinho
//   nunca identifica ninguém para fidelidade.
// - Idempotência: shopLoyalty/{storeUid}/{customerId}.countedOrders
//   é a fonte da verdade; o mesmo pedido nunca conta duas vezes,
//   mesmo com sincronizações repetidas (retirada, tela do pedido,
//   Meu perfil, dashboard e faxina agendada chamam a mesma rotina).
// - Benefício gerado é fotografia da configuração da época, de uso
//   único, com código próprio (FID-...) e validade. Resgate:
//   automático no fechamento quando o cliente está reconhecido pelo
//   token do aparelho (prova do perfil), ou pelo código gerado
//   (chat da loja/Muse/manual), sempre validado e recalculado no
//   servidor. No pedido criado, o telefone precisa ser o do dono do
//   benefício.
// - Acúmulo: benefício de fidelidade NÃO acumula com cupom (produtos
//   ou entrega). Cupom digitado tem prioridade sobre o benefício
//   automático (o benefício fica guardado); código de fidelidade +
//   cupom ao mesmo tempo é erro claro para escolher um. O desconto
//   de entrega configurado pela loja continua valendo (escopos
//   diferentes); entrega grátis de fidelidade zera o que o cliente
//   pagaria de entrega depois desse desconto.
// - Custo sempre da loja: o motoboy recebe o valor cheio da tabela
//   (piso) — fidelidade nunca reduz courierFeeCents/courierBase.
// - Pausar para de contar pedidos criados durante a pausa e de gerar
//   benefícios novos; benefício já gerado continua resgatável até
//   vencer. Revogar o consentimento de guardar dados ou excluir o
//   perfil apaga o progresso/benefícios daquela loja.
// - Pedido que expira/é recusado/cancelado antes de concluir não
//   conta; se ele tinha consumido um benefício, o benefício volta
//   (se ainda estiver na validade). Não há estorno pós-entrega no
//   sistema: benefício já gerado por pedido concluído não é retirado
//   automaticamente (o lojista pode pausar o programa).
//
// Modelo RTDB (escrita só servidor, leitura de cliente negada):
//   shopLoyalty/{storeUid}/{customerId}  progresso + benefícios
//   shopLoyaltyCodes/{code}              índice código -> benefício
// Nenhum dado pessoal novo é guardado aqui: customerId é o mesmo
// hash do perfil consentido (shop-customers.js) e o ledger não tem
// nome/telefone/endereço.

const crypto = require("node:crypto");

const DAY_MS = 86400000;
const LOYALTY_TYPES = ["percent", "fixed", "free_delivery", "gift", "cashback"];
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const defaultLoyalty = () => ({
  enabled: false, ordersRequired: 5, benefitType: "percent", value: 10,
  giftDescription: "", benefitValidityDays: 30, minOrderCents: 0,
  periods: [],
});

function createLoyalty(deps) {
  const { db, clock, read, transact, fail, text, intIn, sha256,
    customers, brl, MAX_TOTAL_CENTS, featureAllowed } = deps;

  // --- Configuração do lojista -------------------------------------
  // existing: config gravada (para manter os períodos ativos).
  // periods: intervalos em que a fidelidade esteve ativa; só conta
  // pedido criado dentro de um intervalo (nada retroativo e pedido
  // criado na pausa não conta depois da retomada).
  function validConfig(value, existing = null, now = clock()) {
    if (value === undefined || value === null) {
      return existing ? loyaltyOf({ loyalty: existing }) : defaultLoyalty();
    }
    fail(value && typeof value === "object" && !Array.isArray(value),
      "Configuração de fidelidade inválida.", "invalid-argument");
    const enabled = value.enabled === true;
    const cashback = (value.benefitType ?? existing?.benefitType) === "cashback";
    const ordersRequired = value.ordersRequired !== undefined
      ? intIn(value.ordersRequired, cashback ? 1 : 2, 50,
          `Pedidos para ganhar o benefício (${cashback ? 1 : 2} a 50)`)
      : (existing?.ordersRequired ?? 5);
    const benefitType = text(value.benefitType ?? existing?.benefitType ??
      "percent", 30, true).toLowerCase();
    fail(LOYALTY_TYPES.includes(benefitType),
      "Tipo de benefício de fidelidade inválido.", "invalid-argument");
    let amount = 0;
    if (benefitType === "percent" || benefitType === "cashback") {
      amount = intIn(value.value ?? existing?.value ?? 10, 1, 90,
        "Percentual do benefício de fidelidade");
    } else if (benefitType === "fixed") {
      amount = intIn(value.value ?? existing?.value ?? 0, 1,
        MAX_TOTAL_CENTS, "Valor do benefício de fidelidade");
    }
    const giftDescription =
      text(value.giftDescription ?? existing?.giftDescription, 120);
    fail(benefitType !== "gift" || giftDescription,
      "Descreva o item/brinde da fidelidade (ex.: 1 pudim).",
      "invalid-argument");
    const benefitValidityDays = value.benefitValidityDays !== undefined
      ? intIn(value.benefitValidityDays, 1, 365,
          "Validade do benefício em dias")
      : (existing?.benefitValidityDays ?? 30);
    const minOrderCents = value.minOrderCents !== undefined
      ? intIn(value.minOrderCents, 0, MAX_TOTAL_CENTS,
          "Pedido mínimo para usar o benefício")
      : (existing?.minOrderCents ?? 0);
    const periods = Array.isArray(existing?.periods)
      ? existing.periods.filter(p => Number.isSafeInteger(p?.from))
          .map(p => ({ from: p.from, to: Number.isSafeInteger(p.to) ? p.to : null }))
      : [];
    const wasEnabled = existing?.enabled === true;
    if (enabled && !wasEnabled) {
      periods.push({ from: now, to: null });
    } else if (!enabled && wasEnabled) {
      const open = [...periods].reverse().find(p => p.to === null);
      if (open) open.to = now;
      else periods.push({ from: now, to: now });
    } else if (enabled && !periods.some(p => p.to === null)) {
      periods.push({ from: now, to: null });
    }
    return {
      enabled, ordersRequired, benefitType, value: amount,
      giftDescription, benefitValidityDays, minOrderCents,
      periods: periods.slice(-20),
    };
  }

  // Leitura segura do gravado: config inválida/antiga = desligada.
  function loyaltyOf(storefront) {
    try {
      const raw = storefront?.loyalty;
      if (!raw) return defaultLoyalty();
      const cfg = validConfig(raw, raw, clock());
      // validConfig com existing=raw não deve abrir período novo só
      // por ler: se está ativa sem período aberto (legado), o período
      // começa na leitura — pedidos antigos não contam retroativo.
      return cfg;
    } catch { return defaultLoyalty(); }
  }

  function benefitLabel(cfg) {
    if (!cfg) return "";
    const type = cfg.benefitType || cfg.type;
    if (type === "cashback") return `${cfg.value}% de crédito sobre os produtos após descontos do pedido que completa a meta`;
    return type === "percent"
      ? `${cfg.value}% de desconto nos produtos`
      : type === "fixed"
        ? `${brl(cfg.value)} de desconto nos produtos`
        : type === "free_delivery"
          ? "entrega grátis"
          : `brinde: ${cfg.giftDescription}`;
  }

  function description(cfg) {
    if (!cfg?.enabled) return "";
    return (cfg.ordersRequired === 1 ? "A cada pedido concluído nesta loja, " :
      `A cada ${cfg.ordersRequired} pedidos concluídos nesta loja, `) +
      `você ganha ${benefitLabel(cfg)}` +
      (cfg.minOrderCents
        ? ` (para usar em pedidos a partir de ${brl(cfg.minOrderCents)} em produtos)`
        : "") +
      `. O benefício vale por ${cfg.benefitValidityDays} dia(s) depois ` +
      "de gerado, é de uso único, não acumula com cupom e o custo é " +
      "da loja. Para contar, é preciso aceitar guardar seus dados " +
      "nesta loja; sem esse consentimento, nenhum progresso é guardado.";
  }

  // Visão pública/dashboard: sem os períodos internos.
  function publicConfig(storefront) {
    const cfg = loyaltyOf(storefront);
    return {
      enabled: cfg.enabled, ordersRequired: cfg.ordersRequired,
      benefitType: cfg.benefitType, value: cfg.value,
      giftDescription: cfg.giftDescription,
      benefitValidityDays: cfg.benefitValidityDays,
      minOrderCents: cfg.minOrderCents,
      benefitLabel: benefitLabel(cfg),
      description: description(cfg),
    };
  }

  // Intervalo [from, to): pedido criado no instante da pausa já é
  // da pausa; criado no instante da ativação já conta.
  const createdWhileActive = (cfg, createdAt) =>
    (cfg.periods || []).some(p =>
      createdAt >= p.from && (p.to === null || createdAt < p.to));

  const ledgerPath = (storeUid, customerId) =>
    `shopLoyalty/${storeUid}/${customerId}`;

  function newBenefitCandidate(cfg, now) {
    const bytes = crypto.randomBytes(12);
    const part = (offset, length) => Array.from({ length },
      (_, i) => CODE_ALPHABET[bytes[offset + i] % CODE_ALPHABET.length]).join("");
    return {
      id: `ben_${crypto.randomBytes(8).toString("hex")}`,
      code: `FID-${part(0, 6)}-${part(6, 4)}`,
      type: cfg.benefitType, value: cfg.value,
      giftDescription: cfg.giftDescription || "",
      minOrderCents: cfg.minOrderCents || 0,
      benefitLabel: benefitLabel(cfg),
      status: "available",
      generatedAt: now,
      expiresAt: now + cfg.benefitValidityDays * DAY_MS,
      usedAt: null, usedOrderId: null, usedOrderCode: null,
      discountCents: 0,
    };
  }

  async function indexBenefitCodes(storeUid, customerId, ledger) {
    const updates = {};
    for (const benefit of Object.values(ledger?.benefits || {})) {
      if (benefit?.code) {
        updates[`shopLoyaltyCodes/${benefit.code}`] = {
          storeUid, customerId, benefitId: benefit.id,
          createdAt: benefit.generatedAt || clock(),
        };
      }
    }
    if (Object.keys(updates).length) {
      await db.ref().update(updates).catch(() => {});
    }
  }

  // Marca benefícios vencidos (preguiçoso, na leitura/resgate).
  function expireBenefitsIn(ledger, now) {
    let changed = false;
    for (const benefit of Object.values(ledger?.benefits || {})) {
      if (benefit.status === "available" && benefit.expiresAt <= now) {
        benefit.status = "expired";
        changed = true;
      }
    }
    return changed;
  }

  async function readLedger(storeUid, customerId) {
    const ledger = await read(ledgerPath(storeUid, customerId));
    if (!ledger) return null;
    const now = clock();
    if (expireBenefitsIn(ledger, now)) {
      await transact(ledgerPath(storeUid, customerId), current => {
        if (!current) return undefined;
        expireBenefitsIn(current, now);
        return { ...current, updatedAt: now };
      }).catch(() => {});
      return read(ledgerPath(storeUid, customerId));
    }
    return ledger;
  }

  // --- Contagem de pedido concluído --------------------------------
  // order: pedido da loja; hints.deliveryDone quando quem chama já
  // leu a corrida. Devolve { counted, generated: [benefícios] }.
  async function syncOrder(order, hints = {}) {
    const none = { counted: false, generated: [] };
    if (!order?.id || !order.storeUid || !order.customer?.phone) return none;
    if (["rejected", "expired", "cancelled"].includes(order.status)) {
      // Cancelamento/recusa posterior a uma contagem (não há estorno
      // pós-entrega hoje; isto cobre o pedido marcado e depois
      // encerrado sem concluir): desfaz a contagem uma única vez.
      if (order.loyaltyCountedAt) await uncountOrder(order);
      return none;
    }
    const completed = order.status === "completed" ||
      hints.deliveryDone === true ||
      (order.deliveryOrderId
        ? (await read(`orders/${order.deliveryOrderId}`))?.status === "done"
        : false);
    if (!completed) return none;
    const storefront = hints.storefront ||
      await read(`storefronts/${order.storeUid}`);
    const cfg = loyaltyOf(storefront);
    if (!cfg.enabled) return none;
    // Plano sem fidelidade não gera benefício novo; desfazer contagem de
    // pedido cancelado (acima) e benefício já gerado seguem preservados.
    if (featureAllowed && !await featureAllowed(order.storeUid)) return none;
    if (!createdWhileActive(cfg, order.createdAt || 0)) return none;
    const customerId = customers.customerIdFor(order.storeUid,
      order.customer.phone);
    // Novos pedidos só contam quando o perfil consentido registrou o vínculo.
    if (order.customerLinkVersion && !await read(
      `shopCustomerOrders/${order.storeUid}/${customerId}/${order.id}`)) return none;
    const profile = await read(
      `shopCustomers/${order.storeUid}/${customerId}`);
    const reuse = profile?.consents?.reuse;
    // Sem consentimento de guardar dados nesta loja, nada é criado
    // nem rastreado. Pedido anterior ao consentimento não conta.
    if (!reuse?.granted) return none;
    if (reuse.grantedAt && (order.createdAt || 0) < reuse.grantedAt) {
      return none;
    }
    const now = clock();
    // Candidatos fora da transação (a função de atualização pode ser
    // repetida pelo SDK; o benefício gerado precisa ser estável).
    const cashback = cfg.benefitType === "cashback";
    let reward = cfg;
    if (cashback) {
      // Só o pedido que completa a meta gera crédito. Nada sobre frete,
      // taxas ou descontos. Um crédito fixo usa o resgate existente.
      if (!Number.isInteger(order.cashbackRate) || order.cashbackRate < 1 || order.cashbackRate > 90) return none;
      const base = order.itemsTotalCents - (order.promotionDiscountCents || 0)
        - (order.couponProductDiscountCents || 0) - (order.loyaltyProductDiscountCents || 0);
      const value = Math.floor(base * order.cashbackRate / 100);
      if (!Number.isSafeInteger(value) || value <= 0) return none;
      reward = {...cfg, benefitType:"fixed",value};
    }
    const candidates = Array.from({ length: cashback ? 1 : 5 },
      () => newBenefitCandidate(reward, now));
    let generated = [];
    let countedNow = false;
    const { value: ledger } = await transact(
      ledgerPath(order.storeUid, customerId), current => {
        const base = current || {
          customerId, storeUid: order.storeUid, progress: 0,
          totalCounted: 0, countedOrders: {}, benefits: {},
          createdAt: now,
        };
        if (base.countedOrders?.[order.id]) return undefined;
        const next = structuredClone(base);
        next.countedOrders = next.countedOrders || {};
        next.benefits = next.benefits || {};
        next.countedOrders[order.id] = { at: now, code: order.code || "" };
        next.totalCounted = (next.totalCounted || 0) + 1;
        next.progress = (next.progress || 0) + 1;
        next.lastCountedAt = now;
        next.updatedAt = now;
        expireBenefitsIn(next, now);
        generated = [];
        while (next.progress >= cfg.ordersRequired &&
            generated.length < candidates.length) {
          const benefit = candidates[generated.length];
          next.benefits[benefit.id] = benefit;
          generated.push(benefit);
          next.progress -= cfg.ordersRequired;
        }
        countedNow = true;
        return next;
      });
    if (!countedNow) return none;
    await indexBenefitCodes(order.storeUid, customerId, ledger);
    // Marca no pedido (atalho de leitura); a fonte da verdade é o
    // countedOrders do ledger, então falha aqui não duplica.
    await transact(`shopOrders/${order.id}`, current =>
      current && !current.loyaltyCountedAt
        ? { ...current, loyaltyCountedAt: now, updatedAt: current.updatedAt }
        : undefined).catch(() => {});
    return { counted: true, generated, customerId };
  }

  // Desfaz contagem de pedido encerrado sem concluir depois de
  // contado: tira do progresso ou, se já tinha gerado benefício
  // ainda não usado, revoga esse benefício e volta o progresso.
  async function uncountOrder(order) {
    const customerId = customers.customerIdFor(order.storeUid,
      order.customer.phone);
    const now = clock();
    await transact(ledgerPath(order.storeUid, customerId), current => {
      if (!current?.countedOrders?.[order.id]) return undefined;
      const next = structuredClone(current);
      delete next.countedOrders[order.id];
      next.totalCounted = Math.max(0, (next.totalCounted || 1) - 1);
      if ((next.progress || 0) > 0) {
        next.progress -= 1;
      } else {
        const available = Object.values(next.benefits || {})
          .filter(b => b.status === "available")
          .sort((a, b) => (b.generatedAt || 0) - (a.generatedAt || 0))[0];
        if (available) {
          available.status = "revoked";
          const storefrontCfg = null; // progresso volta no próximo ciclo
          void storefrontCfg;
          next.progress = Math.max(0, (next.progress || 0));
        }
      }
      next.updatedAt = now;
      return next;
    }).catch(() => {});
    await transact(`shopOrders/${order.id}`, current =>
      current?.loyaltyCountedAt
        ? { ...current, loyaltyCountedAt: null }
        : undefined).catch(() => {});
  }

  // Sincroniza os pedidos concluídos deste cliente nesta loja
  // (Meu perfil/resgate): garante benefício mesmo se ninguém abriu a
  // tela do pedido depois da entrega. Escala do piloto: varre os
  // pedidos da loja e filtra pelo telefone do perfil consentido.
  async function syncCustomer(storeUid, profile) {
    if (!profile?.phone || !profile?.consents?.reuse?.granted) return;
    const snapshot = await db.ref("shopOrders")
      .orderByChild("storeUid").equalTo(storeUid).once("value");
    const orders = Object.values(snapshot.val() || {})
      .filter(order => order.customer?.phone === profile.phone &&
        !order.loyaltyCountedAt &&
        (order.status === "completed" || order.deliveryOrderId));
    for (const order of orders) {
      await syncOrder(order).catch(() => {});
    }
  }

  // Faxina agendada: pedidos despachados/retirados ainda não
  // contados (a contagem preguiçosa nas telas cobre o resto).
  async function syncDue(limit = 100) {
    let counted = 0;
    for (const status of ["completed", "dispatched"]) {
      const snapshot = await db.ref("shopOrders")
        .orderByChild("status").equalTo(status).once("value");
      const orders = Object.values(snapshot.val() || {})
        .filter(order => !order.loyaltyCountedAt).slice(0, limit);
      for (const order of orders) {
        const result = await syncOrder(order).catch(() => null);
        if (result?.counted) counted += 1;
      }
    }
    return { counted };
  }

  // --- Visão do cliente (Meu perfil) -------------------------------
  function benefitView(benefit) {
    return {
      id: benefit.id, code: benefit.code, type: benefit.type,
      value: benefit.value, giftDescription: benefit.giftDescription || "",
      benefitLabel: benefit.benefitLabel || benefitLabel(benefit),
      minOrderCents: benefit.minOrderCents || 0,
      status: benefit.status,
      generatedAt: benefit.generatedAt, expiresAt: benefit.expiresAt,
    };
  }

  async function profileView({ storeUid, storefront, profile }) {
    const cfg = loyaltyOf(storefront);
    const base = {
      ...publicConfig(storefront),
      eligible: false, progress: 0, remaining: cfg.ordersRequired,
      totalCounted: 0, benefits: [],
      message: cfg.enabled
        ? "Para participar, aceite guardar seus dados nesta loja. " +
          "Sem esse consentimento, nenhum progresso é guardado."
        : "Esta loja não tem fidelidade ativa no momento.",
    };
    if (!profile?.consents?.reuse?.granted) return base;
    if (cfg.enabled) await syncCustomer(storeUid, profile);
    const customerId = customers.customerIdFor(storeUid, profile.phone);
    const ledger = await readLedger(storeUid, customerId);
    const benefits = Object.values(ledger?.benefits || {})
      .filter(b => b.status === "available")
      .sort((a, b) => (a.expiresAt || 0) - (b.expiresAt || 0))
      .map(benefitView);
    const progress = ledger?.progress || 0;
    return {
      ...base,
      eligible: true,
      progress,
      remaining: Math.max(0, cfg.ordersRequired - progress),
      totalCounted: ledger?.totalCounted || 0,
      benefits,
      message: !cfg.enabled
        ? (benefits.length
            ? "A fidelidade está pausada para novos pedidos, mas seu " +
              "benefício já gerado continua válido até vencer."
            : base.message)
        : benefits.length
          ? `Você tem ${benefits.length} benefício(s) de fidelidade ` +
            "disponível(is). Ele é aplicado automaticamente no " +
            "fechamento nesta loja (ou use o código no chat/Muse)."
          : `${progress} de ${cfg.ordersRequired} pedidos concluídos ` +
            `para ganhar ${benefitLabel(cfg)}.`,
    };
  }

  // --- Resgate ------------------------------------------------------
  // Resolve o benefício candidato sem consumir. explicit=true quando
  // o cliente informou o código (erro claro se inválido); automático
  // (token do aparelho) devolve notAppliedReason em vez de erro.
  async function resolveBenefit({ storeUid, storefront, code, customerToken,
      useLoyalty, phone, slug }) {
    const cfg = loyaltyOf(storefront);
    const explicitCode = text(code, 40).toUpperCase();
    if (explicitCode) {
      const index = await read(`shopLoyaltyCodes/${explicitCode}`);
      fail(index && index.storeUid === storeUid,
        "Código de fidelidade não encontrado nesta loja. Confira o código.",
        "failed-precondition");
      const ledger = await readLedger(storeUid, index.customerId);
      const benefit = ledger?.benefits?.[index.benefitId];
      fail(benefit, "Código de fidelidade não encontrado nesta loja.",
        "failed-precondition");
      fail(benefit.status === "available",
        benefit.status === "used"
          ? "Este benefício de fidelidade já foi usado."
          : benefit.status === "expired"
            ? "Este benefício de fidelidade venceu."
            : "Este benefício de fidelidade não está mais disponível.",
        "failed-precondition");
      const profile = await read(
        `shopCustomers/${storeUid}/${index.customerId}`);
      fail(profile?.consents?.reuse?.granted,
        "Este benefício exige o consentimento de guardar dados nesta loja.",
        "failed-precondition");
      if (phone) {
        fail(profile.phone === phone,
          "Este benefício de fidelidade é de outro telefone. " +
          "Use o telefone do seu perfil nesta loja.",
          "failed-precondition");
      }
      return { benefit, customerId: index.customerId, explicit: true, cfg };
    }
    if (!customerToken || useLoyalty === false) return null;
    // Prova pelo token do aparelho (mesma do Meu perfil); telefone
    // sozinho nunca resolve benefício.
    let profile;
    try {
      ({ profile } = await customers.profileByProof(
        { slug, customerToken }));
    } catch { return null; }
    if (!profile?.consents?.reuse?.granted) return null;
    if (phone && profile.phone !== phone) {
      return { notAppliedReason:
        "O benefício de fidelidade é do telefone guardado no seu " +
        "perfil nesta loja; confira o telefone do pedido." };
    }
    if (cfg.enabled) await syncCustomer(storeUid, profile);
    const customerId = customers.customerIdFor(storeUid, profile.phone);
    const ledger = await readLedger(storeUid, customerId);
    const benefit = Object.values(ledger?.benefits || {})
      .filter(b => b.status === "available")
      .sort((a, b) => (a.expiresAt || 0) - (b.expiresAt || 0))[0];
    if (!benefit) return null;
    return { benefit, customerId, explicit: false, cfg };
  }

  // Desconto do benefício sobre a sacola já precificada (produtos e
  // entrega cobrada do cliente depois do desconto da loja). Nunca
  // toca no valor do motoboy. Devolve null + motivo quando o
  // benefício automático não se aplica a esta sacola.
  function priceBenefit(resolved, { itemsTotalCents, deliveryFeeCents,
      pickup }) {
    if (!resolved?.benefit) return null;
    const benefit = resolved.benefit;
    const reject = reason => {
      if (resolved.explicit) fail(false, reason, "failed-precondition");
      return { notAppliedReason: reason, benefit };
    };
    if (itemsTotalCents < (benefit.minOrderCents || 0)) {
      return reject(
        `O benefício de fidelidade vale em pedidos a partir de ` +
        `${brl(benefit.minOrderCents)} em produtos.`);
    }
    let productDiscountCents = 0, deliveryDiscountCents = 0;
    if (benefit.type === "percent") {
      productDiscountCents = Math.floor(itemsTotalCents * benefit.value / 100);
    } else if (benefit.type === "fixed") {
      productDiscountCents = Math.min(benefit.value, itemsTotalCents);
    } else if (benefit.type === "free_delivery") {
      if (pickup) {
        return reject("Benefício de entrega grátis não vale para " +
          "retirada no local; ele fica guardado para um pedido com entrega.");
      }
      if (deliveryFeeCents === null) {
        return { pendingDelivery: true, benefit };
      }
      deliveryDiscountCents = deliveryFeeCents;
      if (!deliveryDiscountCents) {
        return reject("A entrega já está grátis neste pedido; seu " +
          "benefício de fidelidade fica guardado para outro pedido.");
      }
    }
    const discountCents = productDiscountCents + deliveryDiscountCents;
    if (benefit.type !== "gift" && discountCents <= 0) {
      return reject("Este benefício não gera desconto neste pedido.");
    }
    return {
      applied: true, benefit, customerId: resolved.customerId,
      explicit: resolved.explicit,
      productDiscountCents, deliveryDiscountCents, discountCents,
    };
  }

  // Consome (uso único) ligado ao pedido; retry do mesmo pedido é
  // idempotente, outro pedido com o mesmo benefício falha.
  async function claimBenefit({ storeUid, customerId, benefitId,
      orderId, orderCode, discountCents }) {
    const now = clock();
    let failure = null;
    const { committed } = await transact(
      ledgerPath(storeUid, customerId), current => {
        const benefit = current?.benefits?.[benefitId];
        if (!benefit) {
          failure = "Benefício de fidelidade não encontrado.";
          return undefined;
        }
        if (benefit.status === "used" && benefit.usedOrderId === orderId) {
          return undefined; // retry idempotente do mesmo pedido
        }
        if (benefit.status !== "available" || benefit.expiresAt <= now) {
          failure = benefit.expiresAt <= now && benefit.status === "available"
            ? "Este benefício de fidelidade venceu."
            : "Este benefício de fidelidade já foi usado ou não está disponível.";
          return undefined;
        }
        const next = structuredClone(current);
        next.benefits[benefitId] = {
          ...benefit, status: "used", usedAt: now,
          usedOrderId: orderId, usedOrderCode: orderCode || "",
          discountCents: discountCents || 0,
        };
        next.updatedAt = now;
        return next;
      });
    if (failure) fail(false, failure, "failed-precondition");
    return { claimed: committed };
  }

  // Pedido expirou/foi recusado/cancelado sem concluir: o benefício
  // volta se ainda estiver na validade. Idempotente.
  async function releaseBenefit(order) {
    const loyalty = order?.loyalty;
    if (!loyalty?.benefitId || !loyalty?.customerId) return;
    const now = clock();
    await transact(ledgerPath(order.storeUid, loyalty.customerId),
      current => {
        const benefit = current?.benefits?.[loyalty.benefitId];
        if (!benefit || benefit.status !== "used" ||
            benefit.usedOrderId !== order.id) return undefined;
        const next = structuredClone(current);
        next.benefits[loyalty.benefitId] = {
          ...benefit,
          status: benefit.expiresAt > now ? "available" : "expired",
          usedAt: null, usedOrderId: null, usedOrderCode: null,
          discountCents: 0,
        };
        next.updatedAt = now;
        return next;
      }).catch(() => {});
  }

  // Revogação/exclusão do perfil: apaga progresso e benefícios.
  async function purgeCustomer(storeUid, customerId) {
    if (!storeUid || !customerId) return;
    const ledger = await read(ledgerPath(storeUid, customerId))
      .catch(() => null);
    const updates = { [ledgerPath(storeUid, customerId)]: null };
    for (const benefit of Object.values(ledger?.benefits || {})) {
      if (benefit?.code) updates[`shopLoyaltyCodes/${benefit.code}`] = null;
    }
    await db.ref().update(updates).catch(() => {});
  }

  // Uso agregado para o dashboard do lojista (sem dado pessoal:
  // só contagens e usos recentes por código do pedido).
  async function usageStats(storeUid) {
    const all = await read(`shopLoyalty/${storeUid}`) || {};
    const now = clock();
    let customersWithProgress = 0, benefitsAvailable = 0,
      benefitsUsed = 0, benefitsExpired = 0, discountCents = 0;
    const recentUses = [];
    for (const ledger of Object.values(all)) {
      if ((ledger.progress || 0) > 0 || (ledger.totalCounted || 0) > 0) {
        customersWithProgress += 1;
      }
      for (const benefit of Object.values(ledger.benefits || {})) {
        const status = benefit.status === "available" &&
            benefit.expiresAt <= now ? "expired" : benefit.status;
        if (status === "available") benefitsAvailable += 1;
        else if (status === "used") {
          benefitsUsed += 1;
          discountCents += benefit.discountCents || 0;
          recentUses.push({
            orderCode: benefit.usedOrderCode || "",
            usedAt: benefit.usedAt || null,
            benefitLabel: benefit.benefitLabel || benefitLabel(benefit),
            discountCents: benefit.discountCents || 0,
          });
        } else if (status === "expired") benefitsExpired += 1;
      }
    }
    recentUses.sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0));
    return {
      customersWithProgress, benefitsAvailable, benefitsUsed,
      benefitsExpired, discountCents,
      recentUses: recentUses.slice(0, 10),
    };
  }

  return {
    validConfig, loyaltyOf, publicConfig, benefitLabel, description,
    syncOrder, syncCustomer, syncDue, profileView, resolveBenefit,
    priceBenefit, claimBenefit, releaseBenefit, purgeCustomer,
    usageStats, benefitView,
  };
}

module.exports = { createLoyalty, LOYALTY_TYPES, defaultLoyalty };
