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

const CONSENT_VERSION = "2026-12-23-v1";
const CONSENT_TEXTS = {
  reuse: "Guardar meu nome, telefone e endereço nesta loja para preencher meus próximos pedidos mais rápido.",
  storeOffers: "Receber ofertas e novidades desta loja no meu WhatsApp. Posso sair quando quiser.",
  expressOffers: "Receber ofertas e novidades da Express Delivery no meu WhatsApp. Posso sair quando quiser.",
};
const DAY = 86400000;
const TOKEN_TTL_MS = 180 * DAY;
const OFFERS_TTL_MS = 365 * DAY;
const PROFILE_TTL_MS = 730 * DAY;
const OUTREACH_MIN_INTERVAL_MS = 7 * DAY;
const MAX_ADDRESSES = 5;
const MAX_FAVORITES = 30;
const MAX_AUDIT = 50;

function createCustomerBase(deps) {
  const { db, clock, read, transact, approvedStore, storefrontBySlug,
    orderByCode, normalizePhone, text, fail, sha256 } = deps;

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
    const parsed = { explicit: input.explicit === true };
    for (const name of ["reuse", "storeOffers", "expressOffers"]) {
      fail(input[name] === undefined || typeof input[name] === "boolean",
        "Consentimento inválido.", "invalid-argument");
      parsed[name] = input[name] === true;
    }
    return parsed;
  }

  function consentRecord(granted, previous, now, source) {
    if (!granted) {
      return { granted: false, revokedAt: now, version: CONSENT_VERSION,
        text: previous?.text || "", source };
    }
    return {
      granted: true,
      grantedAt: previous?.granted ? previous.grantedAt || now : now,
      renewedAt: now,
      expiresAt: now + OFFERS_TTL_MS,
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

  function addressOf(customer, neighborhood, zone) {
    return {
      street: customer.street, number: customer.number,
      complement: customer.complement || "", reference: customer.reference || "",
      neighborhood, zone: zone || "",
    };
  }
  const addressKey = address => sha256(JSON.stringify(address)).slice(0, 16);

  function publicProfile(profile, now) {
    if (!profile) return null;
    const reuse = consentOf(profile, "reuse").granted === true;
    return {
      id: profile.id,
      name: profile.name,
      phone: profile.phone,
      addresses: reuse ? (profile.addresses || []) : [],
      preferences: reuse ? (profile.preferences || {}) : {},
      favorites: reuse ? (profile.favorites || []) : [],
      summary: reuse ? (profile.summary || null) : null,
      lastOrder: reuse ? (profile.lastOrder || null) : null,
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

  // Chamado pelo createOrder depois que o pedido foi gravado. Sem
  // consentimento explícito, nada é criado nem alterado.
  async function recordOrderCustomer({ storeUid, slug, order, consentInput, channel }) {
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
    const anyStoreConsent = consent.reuse || consent.storeOffers;
    const existing = await read(`shopCustomers/${storeUid}/${id}`);
    if (!anyStoreConsent && !existing) {
      return { saved: false, consents: { reuse: false, storeOffers: false,
        expressOffers: express.granted } };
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
          const address = addressOf(order.customer, order.neighborhood, order.zone);
          const addresses = (base.addresses || [])
            .filter(item => addressKey(item) !== addressKey(address));
          next.addresses = [address, ...addresses].slice(0, MAX_ADDRESSES);
          next.lastOrder = {
            code: order.code, at: order.createdAt, totalCents: order.totalCents,
            neighborhood: order.neighborhood, zone: order.zone,
            items: (order.items || []).map(item => ({
              productId: item.productId, name: item.name, qty: item.qty,
              note: item.note || "",
              options: (item.options || []).map(option => ({
                groupId: option.groupId, optionId: option.optionId,
                groupName: option.groupName, name: option.name,
              })),
            })),
          };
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
        }
        if (anyStoreConsent && channel === "link") {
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
        }].slice(-MAX_AUDIT);
        return next;
      });
    await db.ref().update({
      [`shopCustomerPhones/${storeUid}/${phoneHash(phone)}`]: id,
      ...(consent.reuse ? { [countedPath]: now } : {}),
    });
    await audit(storeUid, id, "consent-updated", {
      source, reuse: consent.reuse, storeOffers: consent.storeOffers,
      expressOffers: consent.expressOffers,
    });
    return {
      saved: Boolean(profile),
      customerId: id,
      ...(token ? { customerToken: token, tokenExpiresAt: now + TOKEN_TTL_MS } : {}),
      consents: {
        reuse: consent.reuse,
        storeOffers: consent.storeOffers,
        expressOffers: express.granted,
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
    return { storeUid, storefront, profile, express, now };
  }

  async function customerProfile(input = {}) {
    const { storefront, profile, express, now } = await profileByProof(input);
    return {
      store: { slug: storefront.slug, name: storefront.name },
      profile: publicProfile(profile, now),
      expressOffers: {
        granted: Boolean(express?.consent?.granted && !express.optOutAt &&
          (!express.consent.expiresAt || express.consent.expiresAt > now)),
        expiresAt: express?.consent?.expiresAt || null,
        version: CONSENT_VERSION, text: CONSENT_TEXTS.expressOffers,
      },
      consentTexts: CONSENT_TEXTS,
      consentVersion: CONSENT_VERSION,
    };
  }

  function validAddresses(value) {
    fail(Array.isArray(value) && value.length <= MAX_ADDRESSES,
      "Endereços inválidos.", "invalid-argument");
    return value.map(item => ({
      street: text(item?.street, 160, true),
      number: text(item?.number, 40, true),
      complement: text(item?.complement, 120),
      reference: text(item?.reference, 160),
      neighborhood: text(item?.neighborhood, 120, true),
      zone: text(item?.zone, 120),
    }));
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
            next.summary = null; next.lastOrder = null;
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
    customerProfile, updateCustomerProfile, deleteCustomerProfile,
    exportCustomerData, listCustomers, exportCustomers,
    recordCustomerOutreach,
  };
}

module.exports = { createCustomerBase, CONSENT_TEXTS, CONSENT_VERSION };
