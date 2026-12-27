"use strict";

// Base de clientes da Express Delivery.
//
// Separação de responsabilidades:
// - shopCustomers/{storeUid}/{customerId}: histórico privado por loja. Só nasce com consentimento explícito do cliente para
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
// pedido consentido. Dados de um pedido não dão acesso ao perfil.
// Telefone sozinho nunca libera perfil (evita enumerar clientes).
//
// Retenção implementada: consentimento de ofertas expira em 12 meses;
// perfil sem atividade por 24 meses é apagado na faxina preguiçosa;
// exclusão a pedido apaga perfil e índices locais e anonimiza o
// cliente nos pedidos encerrados da loja (totais/itens/status ficam
// para o histórico da loja, sem nome/telefone/endereço).

const crypto = require("node:crypto");

// Textos curtos aprovados por Fabio em 2026-12-25 (imagem do
// fechamento + Meu perfil). O cliente escolhe uma única vez; pedidos
// seguintes respeitam as escolhas salvas e alterações são só no
// Meu perfil. O texto completo fica acessível no link do fechamento.
const CONSENT_VERSION = "express-profile-v4";
const CONSENT_TEXTS = {
  reuse: "Guardar meus dados nesta loja para pedir mais rápido.",
  storeOffers: "Receber ofertas desta loja no WhatsApp.",
  expressOffers: "Receber ofertas da Express Delivery no WhatsApp.",
  crossStore: "Usar meu último endereço em outras lojas da Express.",
};
const CONSENT_FULL_TEXT = [
  "Guardar meus dados nesta loja: nome, telefone e até 5 endereços ficam guardados só nesta loja para preencher os próximos pedidos. É também esse consentimento que permite contar seus pedidos concluídos na fidelidade da loja (progresso e benefícios), quando ela tiver fidelidade ativa. Sem marcar, nada é guardado para reaproveitar nem para fidelidade; desmarcar depois apaga endereços, histórico guardado e o progresso/benefícios de fidelidade desta loja.",
  "Ofertas desta loja: a permissão vale por até 12 meses. O lojista não recebe uma lista de contatos. Você pode sair quando quiser no Meu perfil.",
  "Ofertas da Express Delivery: a Express pode enviar ofertas no seu WhatsApp por até 12 meses, em base separada que nenhuma loja acessa. A Express não vende nem compartilha sua base.",
  "Último endereço em outras lojas: nome, telefone e endereços ficam guardados na Express para sugerir seu último endereço ao pedir em outra loja. Nenhuma loja vê os endereços usados em outras lojas. Revogar apaga esse cofre.",
  "Cada escolha é separada e desmarcada por padrão. Você escolhe uma única vez: os próximos pedidos respeitam suas escolhas sem repetir estas opções. Para mudar ou apagar tudo, entre no Meu perfil, em Privacidade e consentimentos — o efeito é imediato. Dados guardados são apagados após 24 meses sem uso ou quando você pedir; pedidos encerrados ficam anonimizados.",
].join("\n");
const DAY = 86400000;
const TOKEN_TTL_MS = 180 * DAY;
const OFFERS_TTL_MS = 365 * DAY;
const PROFILE_TTL_MS = 730 * DAY;
const CROSS_TTL_MS = 730 * DAY;

const MAX_ADDRESSES = 5;
const MAX_FAVORITES = 30;
const MAX_AUDIT = 50;

function createCustomerBase(deps) {
  const { db, clock, read, transact, approvedStore, storefrontBySlug,
    text, fail, sha256,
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

  // Não propagar preferências de marketing só pela coincidência de telefone.
  const sameOrigin = (record, storeUid, slug) => record?.ownerStoreUid
    ? record.ownerStoreUid === storeUid : record?.firstSourceSlug === slug;

  async function saveExpressConsent({ phone, name, granted, source, slug, storeUid, recognized }) {
    const now = clock();
    const id = phoneHash(phone);
    const path = `shopExpressCustomers/${id}`;
    const authorized = current => recognized && sameOrigin(current, storeUid, slug);
    if (!granted) {
      const existing = await read(path);
      if (existing) {
        await transact(path, current => current && authorized(current) ? {
          ...current,
          consent: consentRecord(false, current.consent, now, source),
          optOutAt: now, updatedAt: now,
        } : undefined);
      }
      return { granted: false };
    }
    const { committed } = await transact(path, current =>
      current && !authorized(current) ? undefined : ({
      id, ownerStoreUid: storeUid,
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
    return committed ? { granted: true, expiresAt: now + OFFERS_TTL_MS } : { granted: false };
  }

  // --- Reaproveitamento entre lojas (consentimento Express separado) ---
  // O telefone localiza o registro. Só uma sessão válida autoriza reutilizá-lo.
  const owns = (record, token, now) => typeof token === "string" && token.length > 0 &&
    token.length <= 200 && Boolean(record?.tokenHashes?.some(entry =>
      entry.expiresAt > now && entry.hash === sha256(token)));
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
      slug, address, makePrimary, channel, expressToken: proof }) {
    const now = clock();
    const path = crossPath(phone);
    if (revoke) {
      const before = await read(path);
      const { committed } = await transact(path, current =>
        owns(current, proof, now) ? null : undefined);
      if (committed && before?.account) await transact(`shopDeliveryAccounts/${before.account}`,
        current => current?.binding === before.binding ? null : undefined);
      return { granted: false, revoked: committed };
    }
    if (!granted) return { granted: false };
    let expressToken = null;
    const { value, committed } = await transact(path, current => {
      if (current && !owns(current, proof, now)) return undefined;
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
        expressToken = phoneHash(phone) + "." + crypto.randomBytes(32).toString("hex");
        next.tokenHashes = [
          ...(base.tokenHashes || []).filter(item => item.expiresAt > now),
          { hash: sha256(expressToken), createdAt: now,
            expiresAt: now + TOKEN_TTL_MS },
        ].slice(-3);
      }
      return next;
    });
    if (!committed) return { granted: false, saved: false };
    return { granted: crossActive(value, now),
      expiresAt: value?.consent?.expiresAt || null,
      ...(expressToken ? { expressToken,
        expressTokenExpiresAt: now + TOKEN_TTL_MS } : {}) };
  }

  // Chamado pelo createOrder depois que o pedido foi gravado.
  // Cliente unificado na plataforma (2026-12-26): o checkout não
  // pergunta consentimentos. Sem customerConsent explícito, nada é
  // criado, renovado ou revogado — só se reaproveita a escolha já
  // feita no Meu perfil/conta Express, provada pelo token do aparelho
  // (telefone sozinho nunca libera). Marketing não renova por pedido.
  async function recordOrderCustomer({ storeUid, slug, order, consentInput, channel, customerToken, expressToken, addressInput = {} }) {
    let consent = parseConsent(consentInput);
    const now = clock();
    const phone = order.customer.phone;
    const id = customerIdFor(storeUid, phone);
    const source = channel || order.channel || "link";
    const existing = await read(`shopCustomers/${storeUid}/${id}`);
    if (!consent?.explicit) {
      if (!existing || !owns(existing, customerToken, now) ||
          consentOf(existing, "reuse").granted !== true) return null;
      const [expressRecord, crossRecord] = await Promise.all([
        read(`shopExpressCustomers/${phoneHash(phone)}`),
        read(crossPath(phone)),
      ]);
      consent = {
        explicit: true, derivedFromProfile: true,
        reuse: true,
        storeOffers: offersActive(existing, "storeOffers", now),
        expressOffers: Boolean(expressRecord?.consent?.granted &&
          !expressRecord.optOutAt &&
          (!expressRecord.consent.expiresAt ||
            expressRecord.consent.expiresAt > now)),
        crossStore: crossActive(crossRecord, now) &&
          owns(crossRecord, expressToken, now),
        crossStoreRevoke: false,
      };
    }
    const localAccess = !existing || owns(existing, customerToken, now);
    const express = consent.derivedFromProfile
      ? { granted: consent.expressOffers }
      : localAccess ? await saveExpressConsent({
        phone, name: order.customer.name, granted: consent.expressOffers,
        source, slug, storeUid, recognized: Boolean(existing),
      }) : { granted: false };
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
          channel, expressToken,
        })
      : { granted: consent.crossStore === true, saved: false };
    const anyStoreConsent = consent.reuse || consent.storeOffers;
    if (!localAccess || (!anyStoreConsent && !existing)) {
      return { saved: false, crossStore: cross,
        consents: { reuse: false, storeOffers: false,
          expressOffers: express.granted, crossStore: cross.granted } };
    }

    const countedPath = `shopCustomerOrders/${storeUid}/${id}/${order.id}`;
    const alreadyCounted = Boolean(await read(countedPath));
    let token = null;
    const { value: profile, committed } = await transact(
      `shopCustomers/${storeUid}/${id}`, current => {
        if (current && !owns(current, customerToken, now)) return undefined;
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
        next.consents = consent.derivedFromProfile
          ? { ...(base.consents || {}) }
          : {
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
            neighborhood: order.neighborhood ?? "", zone: order.zone ?? "",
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
          delete next.recoveryBinding;
          next.addresses = [];
          next.favorites = [];
          next.preferences = {};
          next.summary = null;
          next.lastOrder = null;
          next.orders = [];
        }
        if (anyStoreConsent && (channel === "link" || channel === "loja-chat")) {
          token = id + "." + crypto.randomBytes(32).toString("base64url");
          const tokenHash = sha256(token);
          next.tokenHashes = [
            ...(base.tokenHashes || []).filter(item => item.expiresAt > now),
            { hash: tokenHash, createdAt: now, expiresAt: now + TOKEN_TTL_MS },
          ].slice(-3);
        }
        next.audit = [...(base.audit || []), {
          event: consent.derivedFromProfile ? "order-recorded" : "consent-updated", at: now, source,
          reuse: consent.reuse, storeOffers: consent.storeOffers,
          crossStore: consent.crossStore,
        }].slice(-MAX_AUDIT);
        return next;
      });
    if (!committed) return { saved: false, crossStore: cross };
    await db.ref().update({
      [`shopCustomerPhones/${storeUid}/${phoneHash(phone)}`]: id,
      ...(consent.reuse ? { [countedPath]: now } : {}),
    });
    await audit(storeUid, id, consent.derivedFromProfile ? "order-recorded" : "consent-updated", {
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
      const [key, secret] = token.split(".");
      if (secret && /^cust_[a-f0-9]{32}$/.test(key)) {
        const candidate = await read(`shopCustomers/${storeUid}/${key}`);
        if (owns(candidate, token, now)) profile = candidate;
      } else if (/^[a-zA-Z0-9_-]{43}$/.test(token)) {
        // Sessões anteriores à versão 4 não possuem seletor.
        const all = await read(`shopCustomers/${storeUid}`) || {};
        profile = Object.values(all).find(item => owns(item, token, now)) || null;
      }
      fail(profile, "Sessão do cliente expirada.", "permission-denied");
    } else {
      fail(false, "Use a sessão do cliente neste aparelho.", "permission-denied");
    }
    if (profile && (profile.lastSeenAt || profile.createdAt) + PROFILE_TTL_MS <= now) {
      await deleteProfile(storeUid, profile, "retention-expired");
      profile = null;
    }
    const express = profile
      ? await read(`shopExpressCustomers/${phoneHash(profile.phone)}`) : null;
    const shared = profile && input.expressToken ? await read(crossPath(profile.phone)) : null;
    const cross = owns(shared, input.expressToken, now) ? shared : null;
    return { storeUid, storefront, profile, cross, now,
      express: sameOrigin(express, storeUid, slug) ? express : null };
  }

  const audience = ["new", "second", "regular", "inactive30", "inactive60", "inactive90"];
  function matchesAudience(profile, segment, now) {
    const history = profile.summary;
    if (!history?.orders || !profile.consents?.reuse?.granted) return false;
    if (segment === "new") return history.firstOrderAt >= now - 30 * DAY;
    if (segment === "second") return history.orders === 1;
    if (segment === "regular") return history.orders >= 3;
    return audience.includes(segment) && history.lastOrderAt <= now - Number(segment.slice(8)) * DAY;
  }

  // Uma vitrine de cupom por loja. Não muda as condições do cupom e não
  // transmite mensagens, listas de contatos ou identificadores ao lojista.
  async function campaign(auth, input = {}) {
    const { uid } = await approvedStore(auth);
    const now = clock();
    const path = `shopDeliveryCampaigns/${uid}`;
    if (input.stop === true) {
      await db.ref(path).set(null);
      return { campaign: null };
    }
    fail(audience.includes(input.segment) && typeof input.code === "string",
      "Selecione o público e o cupom.", "invalid-argument");
    const all = await read(`shopCoupons/${uid}`) || {};
    const coupon = Object.values(all).find(c => c.code === input.code);
    fail(coupon && !coupon.firstOrderOnly && coupon.active !== false && (!coupon.startsAt || coupon.startsAt <= now) &&
      (!coupon.endsAt || coupon.endsAt > now) && (!coupon.maxUses || (coupon.usedCount || 0) < coupon.maxUses),
      "Escolha um cupom vigente.", "failed-precondition");
    const entry = { segment: input.segment, code: coupon.code, start: now,
      end: Math.min(now + 7 * DAY, coupon.endsAt || Infinity) };
    const result = await transact(path, current => current?.end > now ? undefined : entry);
    fail(result.committed, "Encerre a campanha atual primeiro.", "failed-precondition");
    return { campaign: entry };
  }

  async function appOffers(input = {}) {
    const { storeUid, profile, now } = await profileByProof(input);
    fail(profile && typeof input.enabled === "boolean", "Escolha inválida.", "invalid-argument");
    const result = await transact(`shopCustomers/${storeUid}/${profile.id}`, current =>
      owns(current, input.customerToken, now) ? { ...current,
        inAppOffers: { granted: input.enabled, at: now, expiresAt: input.enabled ? now + OFFERS_TTL_MS : now,
          version: 1 } } : undefined);
    fail(result.committed, "Sessão expirada.", "permission-denied");
    return { enabled: input.enabled };
  }

  async function customerProfile(input = {}) {
    const { storeUid, storefront, profile, express, cross, now } =
      await profileByProof(input);
    // Promoções/cupons vigentes desta loja para o Meu perfil (só com
    // a mesma prova segura do perfil; código é o da loja, sem dados
    // de outros clientes).
    const couponsRaw = profile ? await read(`shopCoupons/${storeUid}`) : null;
    const coupons = Object.values(couponsRaw || {})
      .filter(coupon => !coupon.firstOrderOnly && coupon.active !== false &&
        (!coupon.startsAt || now >= coupon.startsAt) &&
        (!coupon.endsAt || now <= coupon.endsAt) &&
        (!coupon.maxUses || (coupon.usedCount || 0) < coupon.maxUses))
      .map(coupon => ({ code: coupon.code, type: coupon.type,
        value: coupon.value, minOrderCents: coupon.minOrderCents || 0,
        endsAt: coupon.endsAt || null }));
    const optedIn = profile?.inAppOffers?.granted === true && profile.inAppOffers.expiresAt > now;
    const offer = optedIn && storefront.approvalStatus === "approved"
      ? await read(`shopDeliveryCampaigns/${storeUid}`) : null;
    const highlight = offer?.end > now && matchesAudience(profile, offer.segment, now)
      ? coupons.find(c => c.code === offer.code) : null;
    return {
      inAppOffers: optedIn, highlightedCoupon: highlight || null,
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
      crossStore: { ...publicCross(cross, now), ...(crossActive(cross, now) ? { name: cross.name } : {}) },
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
    const { value, committed } = await transact(
      `shopCustomers/${storeUid}/${profile.id}`, current => {
        if (!owns(current, input.customerToken, now)) return undefined;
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
            delete next.recoveryBinding;
            next.addresses = []; next.favorites = []; next.preferences = {};
            next.summary = null; next.lastOrder = null; next.orders = [];
          }
        }
        next.audit = [...(current.audit || []),
          { event: "profile-updated", at: now }].slice(-MAX_AUDIT);
        return next;
      });
    fail(committed, "Sessão expirada.", "permission-denied");
    if (consent?.explicit) {
      await saveExpressConsent({
        phone: profile.phone, name: value.name, granted: consent.expressOffers,
        source: "profile", slug: input.slug || input.code, storeUid, recognized: true,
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
    };
    const linked = await read(`shopCustomerOrders/${storeUid}/${profile.id}`) || {};
    const offersPath = `shopExpressCustomers/${phoneHash(profile.phone)}`;
    const offers = await read(offersPath);
    if (offers?.ownerStoreUid === storeUid) updates[offersPath] = null;
    const snapshot = await db.ref("shopOrders")
      .orderByChild("storeUid").equalTo(storeUid).once("value");
    for (const order of Object.values(snapshot.val() || {})) {
      if (order.customer?.phone !== profile.phone || !linked[order.id]) continue;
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

  async function expressSession(input) {
    const now = clock();
    fail(input.expressToken, "Telefone sozinho não libera dados. Use a sessão Express.", "permission-denied");
    const token = text(input.expressToken, 200, true);
    // Sessões novas consultam uma única chave. Compatibilidade com sessões antigas.
    const [key, secret] = token.split(".");
    let record;
    if (secret && /^[a-f0-9]{64}$/.test(key)) {
      const candidate = await read(`shopExpressReuse/${key}`);
      if (owns(candidate, token, now)) record = candidate;
    } else if (/^[a-f0-9]{64}$/.test(token)) {
      const all = await read("shopExpressReuse") || {};
      record = Object.values(all).find(item => owns(item, token, now));
    }
    fail(record, "Sessão expirada.", "permission-denied");
    return { record, now };
  }

  // Uma identidade verificada só recupera um perfil vinculado antes, no
  // aparelho reconhecido. Nunca localizar ou mesclar históricos por telefone.
  async function deliveryAccount(auth, input = {}) {
    const now = clock();
    const claims = auth?.token;
    const provider = claims?.firebase?.sign_in_provider;
    const google = provider === "google.com" && claims.email_verified === true;
    const phone = provider === "phone" && claims.phone_number;
    fail(auth?.uid && (google || phone) && Number.isFinite(claims.auth_time) &&
      Math.abs(now - claims.auth_time * 1000) <= 600000,
      "Entre novamente com Google ou telefone verificado.", "unauthenticated");
    const owner = sha256("delivery:" + auth.uid);
    const path = `shopDeliveryAccounts/${owner}`;
    const link = await read(path);
    const existing = link ? await read(`shopExpressReuse/${link.key}`) : null;
    const active = existing?.account === owner && existing.binding === link?.binding;
    if (input.operation === "status") return { linked: Boolean(active) };
    fail(input.confirm === true, "Confirme a operação.", "failed-precondition");
    if (input.operation === "link") {
      const { record } = await expressSession(input);
      fail(crossActive(record, now) && (!phone ||
        claims.phone_number === "+55" + record.phone), "Confira a conta e o perfil.", "permission-denied");
      const key = phoneHash(record.phone);
      fail(!active, "A conta já tem um perfil.", "failed-precondition");
      const binding = crypto.randomBytes(24).toString("hex");
      // Adesão individual no aparelho de origem. Só o cliente que apresenta
      // as duas sessões pode incluir o histórico de uma loja no vínculo.
      const proofs = input.stores ?? [];
      fail(Array.isArray(proofs) && proofs.length <= 20, "Selecione até 20 lojas.", "invalid-argument");
      const stores = [];
      for (const item of proofs) {
        fail(typeof item?.slug === "string" && /^[a-z0-9-]{1,40}$/.test(item.slug),
          "Loja inválida.", "invalid-argument");
        const { profile, storeUid } = await profileByProof({ slug: item.slug, customerToken: item.customerToken });
        fail(profile?.phone === record.phone && profile.consents?.reuse?.granted === true,
          "O perfil da loja precisa da mesma identificação e permissão de histórico.", "permission-denied");
        if (!stores.some(st => st.storeUid === storeUid)) {
          stores.push({ storeUid, id: profile.id, slug: item.slug, proof: item.customerToken });
        }
      }
      const reservation = await transact(path, current =>
        (current?.binding || null) === (link?.binding || null)
          ? { key, binding, stores: stores.map(({ storeUid, id, slug }) => ({ storeUid, id, slug })) } : undefined);
      fail(reservation.committed, "Tente novamente.", "aborted");
      const result = await transact(crossPath(record.phone), current =>
        owns(current, input.expressToken, now) && (!current.account || current.account === owner)
          ? { ...current, account: owner, binding } : undefined);
      if (!result.committed) {
        await transact(path, current => current?.binding === binding ? link || null : undefined);
        fail(false, "O perfil não está disponível para vínculo.", "failed-precondition");
      }
      let included = 0;
      for (const st of stores) {
        const saved = await transact(`shopCustomers/${st.storeUid}/${st.id}`, current =>
          owns(current, st.proof, now) && current.consents?.reuse?.granted
            ? { ...current, recoveryBinding: binding } : undefined);
        if (saved.committed) included++;
      }
      return { linked: true, included };
    }
    fail(active, "Nenhum perfil vinculado.", "failed-precondition");
    const restore = input.operation === "restore";
    fail(restore || input.operation === "unlink", "Operação inválida.", "invalid-argument");
    const token = link.key + "." + crypto.randomBytes(32).toString("hex");
    const result = await transact(`shopExpressReuse/${link.key}`, current => {
      if (current?.account !== owner || current.binding !== link.binding) return undefined;
      if (!restore) {
        const { account, binding, ...rest } = current;
        return rest;
      }
      if (!crossActive(current, now) || (phone && claims.phone_number !== "+55" + current.phone)) return undefined;
      return { ...current, tokenHashes: [
        ...(current.tokenHashes || []).filter(t => t.expiresAt > now),
        { hash: sha256(token), createdAt: now, expiresAt: now + TOKEN_TTL_MS },
      ].slice(-3) };
    });
    fail(result.committed, "Vínculo indisponível.", "failed-precondition");
    if (!restore) await transact(path, current => current?.binding === link.binding ? null : undefined);
    if (!restore) return { linked: false };
    const stores = [];
    for (const st of link.stores || []) {
      if (await read(`shopSlugs/${st.slug}`) !== st.storeUid) continue;
      const customerToken = st.id + "." + crypto.randomBytes(32).toString("base64url");
      const saved = await transact(`shopCustomers/${st.storeUid}/${st.id}`, current => {
        if (current?.recoveryBinding !== link.binding || !current.consents?.reuse?.granted ||
            current.phone !== result.value.phone || (current.lastSeenAt || current.createdAt) + PROFILE_TTL_MS <= now) return undefined;
        const tokenHashes = (current.tokenHashes || []).filter(t => t.expiresAt > now);
        tokenHashes.push({ hash: sha256(customerToken), createdAt: now, expiresAt: now + TOKEN_TTL_MS });
        return { ...current, tokenHashes: tokenHashes.slice(-3) };
      });
      if (saved.committed) stores.push({ slug: st.slug, customerToken });
    }
    return { expressToken: token, favorites: result.value.favoriteStores || [], stores };
  }

  async function enableExpressProfile(input = {}) {
    const { profile, storefront } = await profileByProof(input);
    fail(profile && input.crossStore === true, "Confirme o uso entre lojas.", "failed-precondition");
    const primary = normalizeAddresses(profile.addresses)[0];
    const result = await saveCrossConsent({
      phone: profile.phone, name: profile.name, granted: true, source: "profile",
      slug: storefront.slug, address: primary, makePrimary: true, channel: "link",
      expressToken: input.expressToken,
    });
    fail(result.expressToken, "Use o aparelho que já tem a sessão Express.", "failed-precondition");
    return result;
  }

  async function expressProfile(input = {}, edit = false) {
    const { record, now } = await expressSession(input);
    fail(crossActive(record, now), "Consentimento expirado.", "permission-denied");
    let profile = record;
    if (edit) {
      const changes = {};
      if (input.favorites !== undefined) {
        fail(Array.isArray(input.favorites) && input.favorites.length <= 30 &&
          input.favorites.every(x => typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x)),
          "Favoritas inválidas.", "invalid-argument");
        changes.favoriteStores = [...new Set(input.favorites)];
      }
      if (input.name !== undefined) changes.name = text(input.name, 120, true);
      if (input.addresses !== undefined) {
        changes.addresses = validAddresses(input.addresses, now);
        changes.lastAddressId = changes.addresses.find(a => a.isPrimary)?.id ||
          changes.addresses[0]?.id || null;
      }
      const result = await transact(crossPath(record.phone), current =>
        owns(current, input.expressToken, now) && crossActive(current, now)
          ? { ...current, ...changes, updatedAt: now } : undefined);
      fail(result.committed, "Sessão expirada.", "permission-denied");
      profile = result.value;
    }
    return { name: profile.name, phone: profile.phone, favorites: profile.favoriteStores || [], ...publicCross(profile, now) };
  }

  async function crossStoreSuggestion(input = {}) {
    const slug = text(input.slug || input.code, 40, true).toLowerCase();
    const { storefront } = await storefrontBySlug(slug);
    const { record, now } = await expressSession(input);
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
    const { record } = await expressSession(input);
    const result = await saveCrossConsent({ phone: record.phone, name: "", granted: false, revoke: true,
      source: "revoke", expressToken: input.expressToken });
    fail(result.revoked, "Sessão expirada.", "permission-denied");
    return { revoked: true,
      message: "Reaproveitamento entre lojas revogado. Seus endereços guardados na Express foram apagados; cada loja mantém só o que você permitiu nela." };
  }

  // Só totais fixos da loja autenticada. Sem buscas por pessoa ou segmentos
  // arbitrários. A leitura do painel não altera cadastros nem pedidos.
  async function listCustomers(auth) {
    const { uid } = await approvedStore(auth);
    const now = clock();
    const profiles = Object.values(await read(`shopCustomers/${uid}`) || {})
      .filter(p => (p.lastSeenAt || p.createdAt) + PROFILE_TTL_MS > now &&
        consentOf(p, "reuse").granted && p.summary?.orders > 0);
    const count = predicate => profiles.filter(predicate).length;
    return { totals: {
      all: profiles.length,
      new30: count(p => p.summary.firstOrderAt >= now - 30 * DAY),
      returning: count(p => p.summary.orders >= 2),
      frequent: count(p => p.summary.orders >= 3),
      recent30: count(p => p.summary.lastOrderAt >= now - 30 * DAY),
      inactive60: count(p => p.summary.lastOrderAt < now - 60 * DAY),
    } };
  }

  async function privateContacts(auth) {
    await approvedStore(auth);
    fail(false, "A loja não tem acesso ao cadastro de clientes.", "permission-denied");
  }

  return {
    CONSENT_TEXTS, CONSENT_VERSION, parseConsent, recordOrderCustomer,
    profileByProof, customerIdFor, deliveryAccount, campaign, appOffers,
    customerProfile, updateCustomerProfile, deleteCustomerProfile,
    exportCustomerData, crossStoreSuggestion, revokeCrossStore, expressProfile, enableExpressProfile,
    listCustomers, exportCustomers: privateContacts, recordCustomerOutreach: privateContacts,
  };
}

module.exports = { createCustomerBase, CONSENT_TEXTS, CONSENT_VERSION };
