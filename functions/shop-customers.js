"use strict";

// Base de clientes da Express Delivery.
//
// Separação de responsabilidades:
// - shopCustomers/{storeUid}/{customerId}: base DA LOJA (pertence ao
//   lojista). Só nasce com consentimento explícito do cliente para
//   reaproveitar dados e/ou receber ofertas daquela loja.
// - shopExpressCustomers/{phoneHash}: base DA EXPRESS, separada, só com
//   consentimento próprio para ofertas da Express. Sem endereço, sem
//   histórico de compras e sem compartilhamento com lojistas.
// - shopExpressReuse/{phoneHash}: reaproveitamento ENTRE lojas, só com
//   consentimento Express específico e separado (crossStore). Guarda o
//   mínimo (nome, telefone, até 5 endereços nomeados e o último usado)
//   para sugerir o endereço em outra loja. Lojista não acessa; sem esse
//   consentimento, as bases das lojas ficam isoladas.
// - Sem consentimento de publicidade, nenhum contato entra em segmento
//   ou exportação. A Express não vende nem compartilha a base.
//
// Prova de identidade do cliente (sem conta/senha): token aleatório do
// aparelho (guardado no servidor só como hash, 180 dias) emitido após um
// pedido consentido, ou código do pedido + telefone daquela loja.
// Telefone sozinho nunca libera perfil (evita enumerar clientes).
//
// Retenção implementada: consentimento de ofertas expira em 12 meses;
// perfil sem atividade por 24 meses é apagado na faxina preguiçosa;
// exclusão a pedido apaga perfil/índices/base Express e anonimiza o
// cliente nos pedidos encerrados da loja (totais/itens/status ficam
// para o histórico da loja, sem nome/telefone/endereço).

const crypto = require("node:crypto");

// Textos curtos aprovados por Fabio em 2026-12-25 (imagem do
// fechamento + Meu perfil). O cliente escolhe uma única vez; pedidos
// seguintes respeitam as escolhas salvas e alterações são só no
// Meu perfil. O texto completo fica acessível no link do fechamento.
const CONSENT_VERSION = "2026-12-25-v3";
const CONSENT_TEXTS = {
  reuse: "Guardar meus dados nesta loja para pedir mais rápido.",
  storeOffers: "Receber ofertas desta loja no WhatsApp.",
  expressOffers: "Receber ofertas da Express Delivery no WhatsApp.",
  crossStore: "Usar meu último endereço em outras lojas da Express.",
};
const CONSENT_FULL_TEXT = [
  "Guardar meus dados nesta loja: nome, telefone e até 5 endereços ficam guardados só nesta loja para preencher os próximos pedidos. É também esse consentimento que permite contar seus pedidos concluídos na fidelidade da loja (progresso e benefícios), quando ela tiver fidelidade ativa. Sem marcar, nada é guardado para reaproveitar nem para fidelidade; desmarcar depois apaga endereços, histórico guardado e o progresso/benefícios de fidelidade desta loja.",
  "Ofertas desta loja: a loja pode enviar ofertas e novidades no seu WhatsApp por até 12 meses. Sem marcar, você não entra na base de publicidade da loja. Você pode sair quando quiser no Meu perfil.",
  "Ofertas da Express Delivery: a Express pode enviar ofertas no seu WhatsApp por até 12 meses, em base separada que nenhuma loja acessa. A Express não vende nem compartilha sua base.",
  "Último endereço em outras lojas: nome, telefone e endereços ficam guardados na Express para sugerir seu último endereço ao pedir em outra loja. Nenhuma loja vê os endereços usados em outras lojas. Revogar apaga esse cofre.",
  "Cada escolha é separada e desmarcada por padrão. Você escolhe uma única vez: os próximos pedidos respeitam suas escolhas sem repetir estas opções. Para mudar ou apagar tudo, entre no Meu perfil, em Privacidade e consentimentos — o efeito é imediato. Dados guardados são apagados após 24 meses sem uso ou quando você pedir; pedidos encerrados ficam anonimizados.",
].join("\n");
const DAY = 86400000;
const TOKEN_TTL_MS = 180 * DAY;
const OFFERS_TTL_MS = 365 * DAY;
const PROFILE_TTL_MS = 730 * DAY;
const CROSS_TTL_MS = 730 * DAY;
const OUTREACH_MIN_INTERVAL_MS = 7 * DAY;
const MAX_ADDRESSES = 5;
const MAX_FAVORITES = 30;
const MAX_AUDIT = 50;

function createCustomerBase(deps) {
  const { db, clock, read, transact, approvedStore, storefrontBySlug,
    orderByCode, normalizePhone, text, fail, sha256,
    // Fidelidade (shop-loyalty.js): visão no Meu perfil e faxina ao
    // revogar/excluir. Hooks opcionais para não acoplar os módulos.
    loyaltyView, purgeLoyalty } = deps;

  const customerIdFor = (storeUid, phone) =>
    `cust_${sha256(`${storeUid}:${phone}`).slice(0, 32)}`;
  const phoneHash = phone => sha256(`express-customer:${phone}`);
  const consentOf = (profile, name) =>
    profile?.consents?.[name] || { granted: false };
  const offersActive = (profile, name, now) => {
    const consent = consentOf(profile, name);
    return consent.granted === true && !profile?.optOutAt &&
      (!consent.expiresAt || consent.expiresAt > now);
  };

  function parseConsent(input) {
    if (input === undefined || input === null) return null;
    fail(typeof input === "object" && !Array.isArray(input),
      "Consentimento inválido.", "invalid-argument");
    const parsed = { explicit: input.explicit === true,
      crossStoreRevoke: input.crossStoreRevoke === true };
    for (const name of ["reuse", "storeOffers", "expressOffers", "crossStore"]) {
      fail(input[name] === undefined || typeof input[name] === "boolean",
        "Consentimento inválido.", "invalid-argument");
      parsed[name] = input[name] === true;
    }
    return parsed;
  }

  function consentRecord(granted, previous, now, source, ttlMs = OFFERS_TTL_MS) {
    if (!granted) {
      return { granted: false, revokedAt: now, version: CONSENT_VERSION,
        text: previous?.text || "", source };
    }
    return {
      granted: true,
      grantedAt: previous?.granted ? previous.grantedAt || now : now,
      renewedAt: now,
      expiresAt: now + ttlMs,
      version: CONSENT_VERSION,
      source,
    };
  }

  async function audit(storeUid, customerId, event, detail = {}) {
    const now = clock();
    const id = `aud_${sha256(`${storeUid}:${customerId}:${event}:${now}:${crypto.randomBytes(6).toString("hex")}`).slice(0, 24)}`;
    await db.ref(`shopCustomerAudit/${storeUid}/${id}`).set({
      id, customerId, event, at: now, ...detail,
    }).catch(() => {});
  }

  // Endereço nomeado (Casa, Trabalho, Outro ou nome curto do cliente),
  // com um principal. Coordenada de GPS nunca entra aqui: só rua/número/
  // bairro confirmados pelo cliente no checkout/chat.
  const validLabel = value => text(value, 30) || "Outro";
  const addressContent = address => ({
    street: address.street || "", number: address.number || "",
    complement: address.complement || "", reference: address.reference || "",
    neighborhood: address.neighborhood || "", zone: address.zone || "",
  });
  const addressKey = address =>
    sha256(JSON.stringify(addressContent(address))).slice(0, 16);
  function normalizeAddress(item, now = 0) {
    const content = addressContent(item || {});
    return {
      id: typeof item?.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(item.id)
        ? item.id : `addr_${addressKey(content)}`,
      label: validLabel(item?.label),
      ...content,
      isPrimary: item?.isPrimary === true,
      createdAt: Number(item?.createdAt) || now || null,
      updatedAt: Number(item?.updatedAt) || now || null,
      lastUsedAt: Number(item?.lastUsedAt) || null,
    };
  }
  // Dedupe pelo conteúdo, exatamente um principal, principal primeiro e
  // depois o usado mais recentemente. Legado (sem id/rótulo) ganha id
  // determinístico e rótulo "Outro"; o primeiro vira principal.
  function normalizeAddresses(list, now = 0) {
    const seen = new Set();
    const addresses = [];
    for (const item of Array.isArray(list) ? list : []) {
      const address = normalizeAddress(item, now);
      if (!address.street || !address.number || !address.neighborhood) continue;
      const key = addressKey(address);
      if (seen.has(key)) continue;
      seen.add(key);
      addresses.push(address);
    }
    const primaryIndex = addresses.findIndex(item => item.isPrimary);
    addresses.forEach((item, index) => {
      item.isPrimary = index === (primaryIndex >= 0 ? primaryIndex : 0);
    });
    return addresses.sort((a, b) =>
      Number(b.isPrimary) - Number(a.isPrimary) ||
      (b.lastUsedAt || 0) - (a.lastUsedAt || 0)).slice(0, MAX_ADDRESSES);
  }
  function mergeAddress(existing, incoming, { makePrimary = false, now = 0 } = {}) {
    const list = normalizeAddresses(existing, now)
      .map(item => ({ ...item }));
    const match = list.find(item => item.id === incoming.id) ||
      list.find(item => addressKey(item) === addressKey(incoming));
    let saved;
    if (match) {
      saved = { ...match, ...addressContent(incoming),
        label: incoming.label || match.label,
        createdAt: match.createdAt || now, updatedAt: now, lastUsedAt: now,
        isPrimary: makePrimary || match.isPrimary };
      Object.assign(match, saved);
    } else {
      saved = { ...incoming, createdAt: now, updatedAt: now, lastUsedAt: now,
        isPrimary: makePrimary || !list.length };
      list.push(saved);
    }
    if (saved.isPrimary) {
      for (const item of list) item.isPrimary = item.id === saved.id;
    }
    return normalizeAddresses(list, now);
  }
  function addressOf(customer, neighborhood, zone, options = {}) {
    return normalizeAddress({
      id: options.addressId, label: options.label,
      street: customer.street, number: customer.number,
      complement: customer.complement || "", reference: customer.reference || "",
      neighborhood, zone: zone || "",
      isPrimary: options.makePrimary === true,
      lastUsedAt: options.now || null,
    }, options.now || 0);
  }

  function publicProfile(profile, now) {
    if (!profile) return null;
    const reuse = consentOf(profile, "reuse").granted === true;
    return {
      id: profile.id,
      name: profile.name,
      phone: profile.phone,
      addresses: reuse ? normalizeAddresses(profile.addresses) : [],
      preferences: reuse ? (profile.preferences || {}) : {},
      favorites: reuse ? (profile.favorites || []) : [],
      summary: reuse ? (profile.summary || null) : null,
      lastOrder: reuse ? (profile.lastOrder || null) : null,
      orders: reuse ? (profile.orders?.length ? profile.orders
        : (profile.lastOrder ? [profile.lastOrder] : [])) : [],
      origin: profile.origin || "direto",
      firstSeenAt: profile.firstSeenAt,
      lastSeenAt: profile.lastSeenAt,
      consents: {
        reuse: { granted: reuse, version: CONSENT_VERSION,
          text: CONSENT_TEXTS.reuse },
        storeOffers: { granted: offersActive(profile, "storeOffers", now),
          expiresAt: consentOf(profile, "storeOffers").expiresAt || null,
          version: CONSENT_VERSION, text: CONSENT_TEXTS.storeOffers },
      },
      optOut: Boolean(profile.optOutAt),
      retention: {
        profileDeleteAfter: (profile.lastSeenAt || profile.createdAt) + PROFILE_TTL_MS,
        offersExpireAfter: consentOf(profile, "storeOffers").expiresAt || null,
      },
    };
  }

  async function saveExpressConsent({ phone, name, granted, source, slug }) {
    const now = clock();
    const id = phoneHash(phone);
    const path = `shopExpressCustomers/${id}`;
    if (!granted) {
      const existing = await read(path);
      if (existing) {
        await transact(path, current => current ? {
          ...current,
          consent: consentRecord(false, current.consent, now, source),
          optOutAt: now, updatedAt: now,
        } : undefined);
      }
      return { granted: false };
    }
    await transact(path, current => ({
      id,
      name: text(name, 120),
      phone,
      consent: consentRecord(true, current?.consent, now, source),
      optOutAt: null,
      firstSourceSlug: current?.firstSourceSlug || slug,
      lastSourceSlug: slug,
      createdAt: current?.createdAt || now,
      updatedAt: now,
      lastSeenAt: now,
    }));
    return { granted: true, expiresAt: now + OFFERS_TTL_MS };
  }

  // --- Reaproveitamento entre lojas (consentimento Express separado) ---
  const crossPath = phone => `shopExpressReuse/${phoneHash(phone)}`;
  const crossActive = (record, now) => Boolean(record?.consent?.granted &&
    !record.optOutAt && (!record.consent.expiresAt ||
      record.consent.expiresAt > now) &&
    (record.lastSeenAt || record.createdAt || 0) + PROFILE_TTL_MS > now);
  function publicCross(record, now) {
    const granted = crossActive(record, now);
    return {
      granted,
      expiresAt: record?.consent?.expiresAt || null,
      version: CONSENT_VERSION, text: CONSENT_TEXTS.crossStore,
      // Endereços só com consentimento vigente; último usado primeiro.
      addresses: granted
        ? normalizeAddresses(record.addresses)
          .sort((a, b) =>
            Number(b.id === record.lastAddressId) -
              Number(a.id === record.lastAddressId) ||
            (b.lastUsedAt || 0) - (a.lastUsedAt || 0))
        : [],
    };
  }
  // granted=true guarda/atualiza; revoke=true apaga endereços e tokens.
  // granted=false sem revoke NÃO apaga consentimento dado em outro
  // aparelho: só não cria nem atualiza neste pedido.
  async function saveCrossConsent({ phone, name, granted, revoke, source,
      slug, address, makePrimary, channel }) {
    const now = clock();
    const path = crossPath(phone);
    if (revoke) {
      const existing = await read(path);
      if (existing) await db.ref(path).set(null);
      return { granted: false, revoked: true };
    }
    if (!granted) {
      const existing = await read(path);
      return { granted: crossActive(existing, now) };
    }
    let expressToken = null;
    const { value } = await transact(path, current => {
      const base = current || { id: phoneHash(phone), createdAt: now,
        addresses: [], tokenHashes: [] };
      const addresses = address
        ? mergeAddress(base.addresses, address, { makePrimary, now })
        : normalizeAddresses(base.addresses, now);
      const next = { ...base, name: text(name, 120), phone,
        consent: consentRecord(true, base.consent, now, source, CROSS_TTL_MS),
        optOutAt: null, lastSourceSlug: slug,
        firstSourceSlug: base.firstSourceSlug || slug,
        addresses,
        lastAddressId: address
          ? (addresses.find(item =>
              addressKey(item) === addressKey(address))?.id ||
            base.lastAddressId || null)
          : (base.lastAddressId || null),
        updatedAt: now, lastSeenAt: now };
      if (channel === "link" || channel === "loja-chat") {
        expressToken = crypto.randomBytes(32).toString("hex");
        next.tokenHashes = [
          ...(base.tokenHashes || []).filter(item => item.expiresAt > now),
          { hash: sha256(expressToken), createdAt: now,
            expiresAt: now + TOKEN_TTL_MS },
        ].slice(-3);
      }
      return next;
    });
    return { granted: crossActive(value, now),
      expiresAt: value?.consent?.expiresAt || null,
      ...(expressToken ? { expressToken,
        expressTokenExpiresAt: now + TOKEN_TTL_MS } : {}) };
  }

  // Chamado pelo createOrder depois que o pedido foi gravado. Sem
  // consentimento explícito, nada é criado nem alterado.
  async function recordOrderCustomer({ storeUid, slug, order, consentInput, channel, addressInput = {} }) {
    const consent = parseConsent(consentInput);
    if (!consent?.explicit) return null;
    const now = clock();
    const phone = order.customer.phone;
    const id = customerIdFor(storeUid, phone);
    const source = channel || order.channel || "link";
    const express = await saveExpressConsent({
      phone, name: order.customer.name, granted: consent.expressOffers,
      source, slug,
    });
    // Retirada não tem endereço de entrega: nada a guardar/sugerir.
    const orderAddress = order.fulfillment === "pickup" ||
        !order.customer.street
      ? null
      : addressOf(order.customer, order.neighborhood,
          order.zone, { addressId: addressInput.addressId,
            label: addressInput.label, makePrimary: addressInput.makePrimary,
            now });
    const cross = orderAddress || consent.crossStoreRevoke
      ? await saveCrossConsent({
          phone, name: order.customer.name, granted: consent.crossStore,
          revoke: consent.crossStoreRevoke, source, slug,
          address: orderAddress, makePrimary: addressInput.makePrimary === true,
          channel,
        })
      : { granted: consent.crossStore === true, saved: false };
    const anyStoreConsent = consent.reuse || consent.storeOffers;
    const existing = await read(`shopCustomers/${storeUid}/${id}`);
    if (!anyStoreConsent && !existing) {
      return { saved: false, crossStore: cross,
        consents: { reuse: false, storeOffers: false,
          expressOffers: express.granted, crossStore: cross.granted } };
    }

    const countedPath = `shopCustomerOrders/${storeUid}/${id}/${order.id}`;
    const alreadyCounted = Boolean(await read(countedPath));
    let token = null;
    const { value: profile } = await transact(
      `shopCustomers/${storeUid}/${id}`, current => {
        const base = current || {
          id, storeUid, createdAt: now, firstSeenAt: now,
          origin: order.origin || "direto", addresses: [], favorites: [],
          preferences: {}, summary: { orders: 0, totalCents: 0 },
          consents: {}, tokenHashes: [], audit: [],
        };
        const next = { ...base };
        next.name = order.customer.name;
        next.phone = phone;
        next.lastSeenAt = now;
        next.updatedAt = now;
        next.lastOrigin = order.origin || "direto";
        next.consents = {
          reuse: consentRecord(consent.reuse, base.consents?.reuse, now, source),
          storeOffers: consentRecord(consent.storeOffers,
            base.consents?.storeOffers, now, source),
        };
        next.optOutAt = consent.storeOffers ? null : (base.optOutAt || null);
        if (consent.reuse) {
          next.addresses = orderAddress
            ? mergeAddress(base.addresses, orderAddress,
                { makePrimary: addressInput.makePrimary === true, now })
            : (base.addresses || []);
          next.lastOrder = {
            code: order.code, at: order.createdAt, totalCents: order.totalCents,
            neighborhood: order.neighborhood, zone: order.zone,
            items: (order.items || []).map(item => ({
              productId: item.productId || null,
              comboId: item.comboId || null,
              name: item.name, qty: item.qty,
              note: item.note || "",
              options: (item.options || []).map(option => ({
                groupId: option.groupId, optionId: option.optionId,
                groupName: option.groupName, name: option.name,
              })),
            })),
          };
          next.orders = [next.lastOrder,
            ...(base.orders || []).filter(item => item.code !== order.code)]
            .slice(0, 20);
          if (!alreadyCounted) {
            next.summary = {
              orders: (base.summary?.orders || 0) + 1,
              totalCents: (base.summary?.totalCents || 0) + (order.totalCents || 0),
              lastOrderAt: order.createdAt,
              firstOrderAt: base.summary?.firstOrderAt || order.createdAt,
            };
          }
          const favorites = new Map((base.favorites || [])
            .map(item => [item.productId, item]));
          for (const item of order.items || []) {
            if (!item.productId) continue;
            const favorite = favorites.get(item.productId) || {
              productId: item.productId, name: item.name, times: 0,
            };
            favorite.name = item.name;
            if (!alreadyCounted) favorite.times += item.qty || 1;
            favorite.lastAt = now;
            favorites.set(item.productId, favorite);
          }
          next.favorites = [...favorites.values()]
            .sort((a, b) => b.times - a.times || b.lastAt - a.lastAt)
            .slice(0, MAX_FAVORITES);
        } else {
          // Sem reaproveitamento: não guarda endereço, histórico nem favoritos.
          next.addresses = [];
          next.favorites = [];
          next.preferences = {};
          next.summary = null;
          next.lastOrder = null;
          next.orders = [];
        }
        if (anyStoreConsent && (channel === "link" || channel === "loja-chat")) {
          token = crypto.randomBytes(32).toString("base64url");
          const tokenHash = sha256(token);
          next.tokenHashes = [
            ...(base.tokenHashes || []).filter(item => item.expiresAt > now),
            { hash: tokenHash, createdAt: now, expiresAt: now + TOKEN_TTL_MS },
          ].slice(-3);
        }
        next.audit = [...(base.audit || []), {
          event: "consent-updated", at: now, source,
          reuse: consent.reuse, storeOffers: consent.storeOffers,
          crossStore: consent.crossStore,
        }].slice(-MAX_AUDIT);
        return next;
      });
    await db.ref().update({
      [`shopCustomerPhones/${storeUid}/${phoneHash(phone)}`]: id,
      ...(consent.reuse ? { [countedPath]: now } : {}),
    });
    await audit(storeUid, id, "consent-updated", {
      source, reuse: consent.reuse, storeOffers: consent.storeOffers,
      expressOffers: consent.expressOffers, crossStore: consent.crossStore,
    });
    if (!consent.reuse && purgeLoyalty) {
      await purgeLoyalty(storeUid, id).catch(() => {});
    }
    return {
      saved: Boolean(profile),
      crossStore: cross,
      customerId: id,
      ...(token ? { customerToken: token, tokenExpiresAt: now + TOKEN_TTL_MS } : {}),
      consents: {
        reuse: consent.reuse,
        storeOffers: consent.storeOffers,
        expressOffers: express.granted,
        crossStore: cross.granted,
      },
      consentVersion: CONSENT_VERSION,
    };
  }

  async function profileByProof(input = {}) {
    const slug = text(input.slug || input.code, 40, true).toLowerCase();
    const { storeUid, storefront } = await storefrontBySlug(slug);
    const now = clock();
    let profile = null;
    if (input.customerToken) {
      const token = text(input.customerToken, 200, true);
      const all = await read(`shopCustomers/${storeUid}`) || {};
      profile = Object.values(all).find(item =>
        (item.tokenHashes || []).some(entry =>
          entry.hash === sha256(token) && entry.expiresAt > now)) || null;
      fail(profile, "Sessão do cliente expirada. Faça um pedido ou use código + telefone.",
        "permission-denied");
    } else {
      const order = await orderByCode(input.orderCode, input.phone);
      fail(order.storeUid === storeUid, "Pedido não encontrado.", "not-found");
      const id = customerIdFor(storeUid, order.customer.phone);
      profile = await read(`shopCustomers/${storeUid}/${id}`);
    }
    if (profile && (profile.lastSeenAt || profile.createdAt) + PROFILE_TTL_MS <= now) {
      await deleteProfile(storeUid, profile, "retention-expired");
      profile = null;
    }
    const express = profile
      ? await read(`shopExpressCustomers/${phoneHash(profile.phone)}`) : null;
    const cross = profile ? await read(crossPath(profile.phone)) : null;
    return { storeUid, storefront, profile, express, cross, now };
  }

  async function customerProfile(input = {}) {
    const { storeUid, storefront, profile, express, cross, now } =
      await profileByProof(input);
    // Promoções/cupons vigentes desta loja para o Meu perfil (só com
    // a mesma prova segura do perfil; código é o da loja, sem dados
    // de outros clientes).
    const couponsRaw = profile ? await read(`shopCoupons/${storeUid}`) : null;
    const coupons = Object.values(couponsRaw || {})
      .filter(coupon => coupon.active !== false &&
        (!coupon.startsAt || now >= coupon.startsAt) &&
        (!coupon.endsAt || now <= coupon.endsAt) &&
        (!coupon.maxUses || (coupon.usedCount || 0) < coupon.maxUses))
      .map(coupon => ({ code: coupon.code, type: coupon.type,
        value: coupon.value, minOrderCents: coupon.minOrderCents || 0,
        endsAt: coupon.endsAt || null }));
    return {
      coupons,
      // Fidelidade desta loja para este cliente (progresso só com
      // consentimento de guardar dados; ver shop-loyalty.js).
      loyalty: loyaltyView
        ? await loyaltyView({ storeUid, storefront, profile }).catch(() => null)
        : null,
      store: { slug: storefront.slug, name: storefront.name },
      profile: publicProfile(profile, now),
      expressOffers: {
        granted: Boolean(express?.consent?.granted && !express.optOutAt &&
          (!express.consent.expiresAt || express.consent.expiresAt > now)),
        expiresAt: express?.consent?.expiresAt || null,
        version: CONSENT_VERSION, text: CONSENT_TEXTS.expressOffers,
      },
      crossStore: publicCross(cross, now),
      consentTexts: CONSENT_TEXTS,
      consentFullText: CONSENT_FULL_TEXT,
      consentVersion: CONSENT_VERSION,
    };
  }

  // Editar/apagar/principal: o cliente manda a lista completa (até 5)
  // com id, rótulo (Casa/Trabalho/Outro/nome curto) e isPrimary.
  // Coordenada (lat/lng) é ignorada de propósito: nunca é guardada.
  function validAddresses(value, now = clock()) {
    fail(Array.isArray(value) && value.length <= MAX_ADDRESSES,
      "Endereços inválidos.", "invalid-argument");
    return normalizeAddresses(value.map(item => ({
      id: typeof item?.id === "string" ? text(item.id, 64) : undefined,
      label: validLabel(item?.label),
      street: text(item?.street, 160, true),
      number: text(item?.number, 40, true),
      complement: text(item?.complement, 120),
      reference: text(item?.reference, 160),
      neighborhood: text(item?.neighborhood, 120, true),
      zone: text(item?.zone, 120),
      isPrimary: item?.isPrimary === true,
      createdAt: Number(item?.createdAt) || now,
      updatedAt: now,
      lastUsedAt: Number(item?.lastUsedAt) || null,
    })), now);
  }

  async function updateCustomerProfile(input = {}) {
    const { storeUid, profile, now } = await profileByProof(input);
    fail(profile, "Cliente ainda não guardado nesta loja.", "not-found");
    const consent = parseConsent(input.consent);
    const { value } = await transact(
      `shopCustomers/${storeUid}/${profile.id}`, current => {
        if (!current) return undefined;
        const next = { ...current, updatedAt: now, lastSeenAt: now };
        if (input.name !== undefined) next.name = text(input.name, 120, true);
        if (input.addresses !== undefined) next.addresses = validAddresses(input.addresses);
        if (input.preferences !== undefined) {
          fail(input.preferences && typeof input.preferences === "object" &&
            !Array.isArray(input.preferences), "Preferências inválidas.", "invalid-argument");
          next.preferences = {
            note: text(input.preferences.note, 300),
            favoriteNeighborhood: text(input.preferences.favoriteNeighborhood, 120),
          };
        }
        if (input.favorites !== undefined) {
          fail(Array.isArray(input.favorites) &&
            input.favorites.length <= MAX_FAVORITES,
            "Favoritos inválidos.", "invalid-argument");
          next.favorites = input.favorites.map(item => ({
            productId: text(item?.productId, 128, true),
            name: text(item?.name, 160), times: 1, lastAt: now,
          }));
        }
        if (consent?.explicit) {
          next.consents = {
            reuse: consentRecord(consent.reuse, current.consents?.reuse, now, "profile"),
            storeOffers: consentRecord(consent.storeOffers,
              current.consents?.storeOffers, now, "profile"),
          };
          next.optOutAt = consent.storeOffers ? null : now;
          if (!consent.reuse) {
            next.addresses = []; next.favorites = []; next.preferences = {};
            next.summary = null; next.lastOrder = null; next.orders = [];
          }
        }
        next.audit = [...(current.audit || []),
          { event: "profile-updated", at: now }].slice(-MAX_AUDIT);
        return next;
      });
    if (consent?.explicit) {
      await saveExpressConsent({
        phone: profile.phone, name: value.name, granted: consent.expressOffers,
        source: "profile", slug: input.slug || input.code,
      });
      // Com prova (token/código+telefone) a escolha entre lojas vale
      // nos dois sentidos: marcar concede (semeia com o endereço
      // principal desta loja), desmarcar revoga e apaga o cofre.
      const primary = normalizeAddresses(value.addresses)[0] || null;
      await saveCrossConsent({
        phone: profile.phone, name: value.name,
        granted: consent.crossStore, revoke: !consent.crossStore,
        source: "profile", slug: input.slug || input.code,
        address: consent.crossStore ? primary : null,
        makePrimary: primary?.isPrimary === true, channel: "profile",
      });
    }
    if (consent?.explicit && !consent.reuse && purgeLoyalty) {
      await purgeLoyalty(storeUid, profile.id).catch(() => {});
    }
    await audit(storeUid, profile.id, "profile-updated", {});
    return customerProfile(input);
  }

  async function deleteProfile(storeUid, profile, reason) {
    const now = clock();
    const updates = {
      [`shopCustomers/${storeUid}/${profile.id}`]: null,
      [`shopCustomerPhones/${storeUid}/${phoneHash(profile.phone)}`]: null,
      [`shopCustomerOrders/${storeUid}/${profile.id}`]: null,
      [`shopExpressCustomers/${phoneHash(profile.phone)}`]: null,
      [crossPath(profile.phone)]: null,
    };
    const snapshot = await db.ref("shopOrders")
      .orderByChild("storeUid").equalTo(storeUid).once("value");
    for (const order of Object.values(snapshot.val() || {})) {
      if (order.customer?.phone !== profile.phone) continue;
      if (["awaiting_payment", "awaiting_confirmation", "confirmed",
        "preparing", "ready", "dispatched"].includes(order.status)) continue;
      updates[`shopOrders/${order.id}/customer`] = {
        name: "Cliente removido", phone: null, street: "", number: "",
        complement: "", reference: "", anonymizedAt: now,
      };
      updates[`shopOrders/${order.id}/notes`] = "";
    }
    await db.ref().update(updates);
    if (purgeLoyalty) await purgeLoyalty(storeUid, profile.id).catch(() => {});
    await audit(storeUid, profile.id, "profile-deleted", { reason });
  }

  async function deleteCustomerProfile(input = {}) {
    const { storeUid, profile } = await profileByProof(input);
    fail(profile, "Cliente ainda não guardado nesta loja.", "not-found");
    await deleteProfile(storeUid, profile, "customer-request");
    return { deleted: true,
      message: "Seus dados guardados foram apagados. Pedidos encerrados ficaram anonimizados." };
  }

  async function exportCustomerData(input = {}) {
    const result = await customerProfile(input);
    return { exportedAt: clock(), ...result };
  }

  // Sugestão em outra loja: só com consentimento entre lojas vigente e
  // prova segura — token Express do aparelho, token desta loja, ou
  // código de um pedido (de qualquer loja) + telefone. Telefone
  // sozinho nunca libera; sem consentimento, resposta genérica sem
  // nome/endereço (não confirma que a pessoa já pediu em outra loja).
  async function crossStoreSuggestion(input = {}) {
    const slug = text(input.slug || input.code, 40, true).toLowerCase();
    const { storefront } = await storefrontBySlug(slug);
    const now = clock();
    let record = null;
    if (input.expressToken) {
      const token = text(input.expressToken, 200, true);
      const all = await read("shopExpressReuse") || {};
      record = Object.values(all).find(item =>
        (item.tokenHashes || []).some(entry =>
          entry.hash === sha256(token) && entry.expiresAt > now)) || null;
      fail(record, "Sessão expirada. Peça normalmente ou use código + telefone.",
        "permission-denied");
    } else if (input.customerToken) {
      const { profile } = await profileByProof(input);
      fail(profile, "Cliente ainda não guardado nesta loja.", "not-found");
      record = await read(crossPath(profile.phone));
    } else if (input.orderCode && input.phone) {
      const order = await orderByCode(input.orderCode, input.phone);
      record = await read(crossPath(order.customer.phone));
    } else {
      fail(false,
        "Para sugerir um endereço guardado é preciso o aparelho reconhecido ou código do pedido + telefone. Telefone sozinho não libera dados.",
        "permission-denied");
    }
    const cross = publicCross(record, now);
    if (!cross.granted || !cross.addresses.length) {
      return { available: false,
        store: { slug: storefront.slug, name: storefront.name },
        crossStore: { granted: cross.granted, text: CONSENT_TEXTS.crossStore,
          version: CONSENT_VERSION, addresses: [] },
        message: "Nenhum endereço guardado para sugerir nesta loja." };
    }
    return { available: true,
      store: { slug: storefront.slug, name: storefront.name },
      name: record.name, phone: record.phone,
      addresses: cross.addresses,
      lastAddress: cross.addresses[0],
      crossStore: cross,
      message: "Endereço guardado na Express com sua permissão. Confira e corrija se precisar; a taxa é recalculada pelo bairro confirmado." };
  }

  // Revogação direta do reaproveitamento entre lojas, com a mesma prova
  // da sugestão. Apaga endereços e tokens do cofre Express.
  async function revokeCrossStore(input = {}) {
    const slug = text(input.slug || input.code, 40, true).toLowerCase();
    await storefrontBySlug(slug);
    let phone = null;
    if (input.expressToken) {
      const token = text(input.expressToken, 200, true);
      const all = await read("shopExpressReuse") || {};
      const record = Object.values(all).find(item =>
        (item.tokenHashes || []).some(entry =>
          entry.hash === sha256(token) && entry.expiresAt > clock())) || null;
      fail(record, "Sessão expirada.", "permission-denied");
      phone = record.phone;
    } else if (input.customerToken) {
      const { profile } = await profileByProof(input);
      fail(profile, "Cliente ainda não guardado nesta loja.", "not-found");
      phone = profile.phone;
    } else if (input.orderCode && input.phone) {
      phone = (await orderByCode(input.orderCode, input.phone)).customer.phone;
    } else {
      fail(false,
        "Para revogar é preciso o aparelho reconhecido ou código do pedido + telefone.",
        "permission-denied");
    }
    await saveCrossConsent({ phone, name: "", granted: false, revoke: true,
      source: "revoke", slug });
    return { revoked: true,
      message: "Reaproveitamento entre lojas revogado. Seus endereços guardados na Express foram apagados; cada loja mantém só o que você permitiu nela." };
  }

  function merchantView(profile, now) {
    const view = publicProfile(profile, now);
    return {
      ...view,
      lastOutreachAt: profile.lastOutreachAt || null,
      outreachCount: profile.outreachCount || 0,
      canReceiveOffers: offersActive(profile, "storeOffers", now),
      nextOutreachAt: profile.lastOutreachAt
        ? profile.lastOutreachAt + OUTREACH_MIN_INTERVAL_MS : null,
    };
  }

  async function purgeExpired(storeUid, profiles, now) {
    const kept = [];
    for (const profile of profiles) {
      if ((profile.lastSeenAt || profile.createdAt) + PROFILE_TTL_MS <= now) {
        await deleteProfile(storeUid, profile, "retention-expired");
      } else kept.push(profile);
    }
    return kept;
  }

  async function listCustomers(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const now = clock();
    let profiles = Object.values(await read(`shopCustomers/${uid}`) || {});
    profiles = await purgeExpired(uid, profiles, now);
    const search = text(input.search, 120).toLowerCase();
    const segment = text(input.segment, 40) || "all";
    fail(["all", "reuse", "offers", "recent30", "inactive60", "frequent"]
      .includes(segment), "Segmento inválido.", "invalid-argument");
    profiles = profiles.filter(profile => {
      if (search && !`${profile.name} ${profile.phone}`.toLowerCase().includes(search)) {
        return false;
      }
      if (segment === "reuse") return consentOf(profile, "reuse").granted;
      if (segment === "offers") return offersActive(profile, "storeOffers", now);
      if (segment === "recent30") return profile.lastSeenAt >= now - 30 * DAY;
      if (segment === "inactive60") return profile.lastSeenAt < now - 60 * DAY;
      if (segment === "frequent") return (profile.summary?.orders || 0) >= 3;
      return true;
    }).sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
    return {
      customers: profiles.slice(0, 200).map(profile => merchantView(profile, now)),
      totals: {
        all: profiles.length,
        offers: profiles.filter(p => offersActive(p, "storeOffers", now)).length,
        reuse: profiles.filter(p => consentOf(p, "reuse").granted).length,
      },
      consentTexts: CONSENT_TEXTS,
      rules: {
        offersExpireMonths: 12, profileRetentionMonths: 24,
        minOutreachIntervalDays: 7,
        note: "Exportação e publicidade só para quem aceitou ofertas desta loja. Nada é enviado automaticamente.",
      },
    };
  }

  const csvCell = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
  async function exportCustomers(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const now = clock();
    let profiles = Object.values(await read(`shopCustomers/${uid}`) || {});
    profiles = await purgeExpired(uid, profiles, now);
    const eligible = profiles
      .filter(profile => offersActive(profile, "storeOffers", now))
      .sort((a, b) => a.name.localeCompare(b.name));
    const rows = [["nome", "telefone", "bairro", "pedidos", "ultimo_pedido",
      "consentimento_ofertas_em", "consentimento_expira_em", "origem"]];
    for (const profile of eligible) {
      rows.push([
        profile.name, profile.phone,
        profile.addresses?.[0]?.neighborhood || "",
        profile.summary?.orders || 0,
        profile.summary?.lastOrderAt
          ? new Date(profile.summary.lastOrderAt).toISOString() : "",
        new Date(consentOf(profile, "storeOffers").grantedAt || now).toISOString(),
        new Date(consentOf(profile, "storeOffers").expiresAt || now).toISOString(),
        profile.origin || "direto",
      ]);
    }
    await audit(uid, "export", "customers-exported", { count: eligible.length });
    return {
      filename: `clientes-consentidos-${new Date(now).toISOString().slice(0, 10)}.csv`,
      count: eligible.length,
      csv: rows.map(row => row.map(csvCell).join(";")).join("\n"),
    };
  }

  async function recordCustomerOutreach(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const now = clock();
    const campaign = text(input.campaign, 120, true);
    const ids = input.customerIds;
    fail(Array.isArray(ids) && ids.length >= 1 && ids.length <= 200 &&
      ids.every(id => typeof id === "string" && /^cust_[a-f0-9]{32}$/.test(id)),
      "Clientes inválidos.", "invalid-argument");
    const sent = [], skipped = [];
    for (const id of [...new Set(ids)]) {
      const profile = await read(`shopCustomers/${uid}/${id}`);
      if (!profile || !offersActive(profile, "storeOffers", now)) {
        skipped.push({ id, reason: "sem consentimento de ofertas" });
        continue;
      }
      if (profile.lastOutreachAt &&
          profile.lastOutreachAt + OUTREACH_MIN_INTERVAL_MS > now) {
        skipped.push({ id, reason: "frequência mínima de 7 dias" });
        continue;
      }
      await transact(`shopCustomers/${uid}/${id}`, current => current ? {
        ...current, lastOutreachAt: now,
        outreachCount: (current.outreachCount || 0) + 1,
        audit: [...(current.audit || []),
          { event: "outreach-recorded", at: now, campaign }].slice(-MAX_AUDIT),
      } : undefined);
      sent.push(id);
    }
    await audit(uid, "outreach", "outreach-recorded",
      { campaign, count: sent.length, skipped: skipped.length });
    return { recorded: sent.length, skipped,
      message: "Envio registrado. Nenhuma mensagem foi enviada automaticamente pela Express." };
  }

  return {
    CONSENT_TEXTS, CONSENT_VERSION, parseConsent, recordOrderCustomer,
    profileByProof, customerIdFor,
    customerProfile, updateCustomerProfile, deleteCustomerProfile,
    exportCustomerData, crossStoreSuggestion, revokeCrossStore,
    listCustomers, exportCustomers,
    recordCustomerOutreach,
  };
}

module.exports = { createCustomerBase, CONSENT_TEXTS, CONSENT_VERSION };
