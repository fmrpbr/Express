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
// Prova de identidade do cliente: conta da plataforma por celular +
// senha (hash forte no servidor, aparelho reconhecido) e, para o
// cadastro rápido sem senha, token aleatório do aparelho (guardado no
// servidor só como hash, 180 dias) emitido após um pedido consentido.
// Recuperação de senha e login em aparelho não reconhecido exigem SMS
// do Firebase Auth no celular cadastrado. Dados de um pedido não dão
// acesso ao perfil. Telefone sozinho nunca libera perfil.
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
    text, fail, sha256, normalizePhone,
    // Fidelidade (shop-loyalty.js): visão no Meu perfil e faxina ao
    // revogar/excluir. Hooks opcionais para não acoplar os módulos.
    loyaltyView, purgeLoyalty, marketingFeatureAllowed } = deps;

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
    }).catch(() => console.warn("delivery.customer.audit_write_failed"));
  }

  // Endereço nomeado (Casa, Trabalho, Outro ou nome curto do cliente),
  // com um principal. Coordenada de GPS nunca entra aqui: só rua/número/
  // bairro confirmados pelo cliente no checkout/chat.
  const validLabel = value => text(value, 30) || "Outro";
  const addressContent = address => ({
    cep: address.cep || "",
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

  async function saveExpressConsent({ phone, name, granted, source, slug, storeUid, recognized, accountProof = false }) {
    const now = clock();
    const id = phoneHash(phone);
    const path = `shopExpressCustomers/${id}`;
    const authorized = current => accountProof ||
      (recognized && sameOrigin(current, storeUid, slug));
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
      slug, address, makePrimary, channel, expressToken: proof,
      accountProof = false }) {
    const now = clock();
    const path = crossPath(phone);
    if (revoke) {
      const before = await read(path);
      const { committed } = await transact(path, current =>
        owns(current, proof, now) || accountProof ? null : undefined);
      if (committed && before?.account) await transact(`shopDeliveryAccounts/${before.account}`,
        current => current?.binding === before.binding ? null : undefined);
      return { granted: false, revoked: committed };
    }
    if (!granted) return { granted: false };
    let expressToken = null;
    const { value, committed } = await transact(path, current => {
      if (current && !owns(current, proof, now) && !accountProof) return undefined;
      const resurrect = current && !crossActive(current, now) &&
        !owns(current, proof, now);
      const base = !current || resurrect
        ? { id: phoneHash(phone), createdAt: current?.createdAt || now,
          addresses: [], tokenHashes: [], favoriteStores: [] }
        : current;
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
      if (["link", "loja-chat", "account"].includes(channel)) {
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

  // --- Conta do cliente da plataforma: celular + senha --------------
  // A conta é da Express Delivery e vale para todas as lojas. O
  // celular cadastrado é a identidade; a senha fica só como hash forte
  // (scrypt com sal) no servidor. Aparelho reconhecido é um
  // identificador aleatório guardado no navegador (hash no servidor):
  // entrar nele pede só celular + senha. Aparelho novo e recuperação
  // de senha exigem SMS do Firebase Auth no celular cadastrado.
  // Cadastro rápido antigo (sem senha) não é tomado só pelo número:
  // reivindicar um cofre entre lojas já existente pede a sessão do
  // aparelho de origem ou o SMS. Sem cofre anterior, o cadastro novo
  // não usa SMS, como Fabio decidiu; quem for dono do número pode
  // recuperar depois pelo SMS e trocar a senha.
  const ACCOUNT_SESSION_TTL_MS = TOKEN_TTL_MS;
  const ACCOUNT_CHALLENGE_TTL_MS = 10 * 60 * 1000;
  const ACCOUNT_LOCK_MS = 15 * 60 * 1000;
  const ACCOUNT_MAX_FAILED = 5;
  const accountPath = phone => `shopCustomerAccounts/${phoneHash(phone)}`;
  // Login do cliente por e-mail e senha (Fabio, 2027-01-01): cadastro novo
  // exige e-mail + WhatsApp. Índice por hash do e-mail (sem dado pessoal
  // legível, leitura direta negada nas rules); conta antiga por celular
  // continua entrando pelo celular e pode adicionar o e-mail no perfil.
  const normalizeEmail = value => {
    const email = String(value || "").trim().toLowerCase();
    fail(/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) &&
      email.length <= 160, "Informe um e-mail válido.", "invalid-argument");
    return email;
  };
  const emailHash = email => sha256(`express-customer-email:${email}`);
  const emailIndexPath = email =>
    `shopCustomerAccountEmails/${emailHash(email)}`;
  async function claimEmailIndex(email, accountKey) {
    const result = await transact(emailIndexPath(email), current =>
      current ? undefined : { accountKey, createdAt: clock() });
    fail(result.committed,
      "Este e-mail já tem conta. Entre com sua senha.",
      "already-exists");
  }
  const accountConsent = (overrides = {}) => ({
    reuse: true, storeOffers: true, expressOffers: true, crossStore: true,
    ...overrides,
  });
  function validPassword(value) {
    fail(typeof value === "string" && value.length >= 8 &&
      value.length <= 72, "Crie uma senha com pelo menos 8 caracteres.",
      "invalid-argument");
    return value;
  }
  function passwordRecord(password) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, salt, 64,
      { N: 16384, r: 8, p: 1 }).toString("hex");
    return { algo: "scrypt", salt, hash };
  }
  function verifyPassword(password, record) {
    if (typeof password !== "string" || !record?.salt || !record?.hash) {
      crypto.scryptSync(String(password || ""), "express-dummy-salt", 64,
        { N: 16384, r: 8, p: 1 });
      return false;
    }
    const candidate = crypto.scryptSync(password, record.salt, 64,
      { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(record.hash, "hex");
    return candidate.length === expected.length &&
      crypto.timingSafeEqual(candidate, expected);
  }
  function deviceHashOf(deviceId) {
    fail(typeof deviceId === "string" &&
      /^[A-Za-z0-9_-]{16,128}$/.test(deviceId),
      "Aparelho inválido. Recarregue a página e tente de novo.",
      "invalid-argument");
    return sha256(`express-device:${deviceId}`);
  }
  const accountOwnsSession = (account, token, deviceHash, now) =>
    typeof token === "string" && token.length <= 220 &&
    Boolean(account?.sessionHashes?.some(entry =>
      entry.expiresAt > now && entry.hash === sha256(token) &&
      entry.deviceHash === deviceHash));
  function publicAccount(account) {
    if (!account) return null;
    return {
      name: account.name, phone: account.phone,
      email: account.email || null,
      addresses: normalizeAddresses(account.addresses),
      favorites: account.favoriteStores || [],
      consent: accountConsent(account.consent),
      consentVersion: CONSENT_VERSION,
      createdAt: account.createdAt, updatedAt: account.updatedAt,
    };
  }
  async function accountByToken(token, deviceId) {
    const now = clock();
    fail(typeof token === "string" && token.length <= 220,
      "Entre na sua conta.", "unauthenticated");
    const [key, secret] = token.split(".");
    fail(secret && /^[a-f0-9]{64}$/.test(key),
      "Entre na sua conta.", "unauthenticated");
    const deviceHash = deviceHashOf(deviceId);
    const account = await read(`shopCustomerAccounts/${key}`);
    fail(account && accountOwnsSession(account, token, deviceHash, now),
      "Sessão expirada. Entre novamente.", "unauthenticated");
    return { account, now, deviceHash };
  }
  function verifiedPhone(auth, phone, now) {
    const claims = auth?.token;
    return Boolean(auth?.uid &&
      claims?.firebase?.sign_in_provider === "phone" &&
      claims.phone_number === `+55${phone}` &&
      Number.isFinite(claims.auth_time) &&
      Math.abs(now - claims.auth_time * 1000) <= 600000);
  }
  async function ensureAccountExpress(account,
      { proof = true, explicit = false } = {}) {
    const consent = accountConsent(account.consent);
    const existing = await read(
      `shopExpressCustomers/${phoneHash(account.phone)}`);
    const acceptedAt = account.consent?.acceptedAt || account.createdAt || 0;
    // Cadastro novo sem prova do dono não sobrescreve registro de
    // ofertas já existente só por conhecer o telefone.
    if (existing && !proof) return { granted: false };
    // Revogação posterior ao aceite não é desfeita por pedido/login;
    // só uma alteração explícita no Meu perfil pode religar.
    if (existing && consent.expressOffers && !explicit &&
        ((existing.optOutAt || 0) > acceptedAt ||
         (existing.consent?.revokedAt || 0) > acceptedAt)) {
      return { granted: false };
    }
    // Registro vigente não é renovado a cada pedido.
    if (existing && consent.expressOffers && !explicit &&
        existing.consent?.granted && !existing.optOutAt &&
        (!existing.consent.expiresAt || existing.consent.expiresAt > clock())) {
      return { granted: true, expiresAt: existing.consent.expiresAt || null };
    }
    return saveExpressConsent({
      phone: account.phone, name: account.name,
      granted: consent.expressOffers, source: "account",
      slug: account.lastSourceSlug || "express-delivery",
      storeUid: null, recognized: true, accountProof: true,
    });
  }
  async function ensureAccountCross(account, { address = null,
      expressToken = "" } = {}) {
    const consent = accountConsent(account.consent);
    if (!consent.crossStore) return { granted: false };
    const now = clock();
    const existing = await read(crossPath(account.phone));
    if (existing && crossActive(existing, now) &&
        owns(existing, expressToken, now) && !address) {
      return { granted: true };
    }
    const result = await saveCrossConsent({
      phone: account.phone, name: account.name, granted: true,
      source: "account", slug: account.lastSourceSlug || "express-delivery",
      address, makePrimary: address?.isPrimary === true,
      channel: "account", expressToken, accountProof: true,
    });
    if (result.granted) {
      await transact(crossPath(account.phone), current => current
        ? { ...current, customerAccount: phoneHash(account.phone) }
        : undefined);
    }
    return result;
  }
  async function linkAccountStoreProofs(account, proofs) {
    if (!Array.isArray(proofs) || !proofs.length) return 0;
    fail(proofs.length <= 20, "Selecione até 20 lojas.", "invalid-argument");
    const stores = [...(account.stores || [])];
    let included = 0;
    for (const item of proofs) {
      if (typeof item?.slug !== "string" ||
          !/^[a-z0-9-]{1,40}$/.test(item.slug) || !item.customerToken) continue;
      let proof;
      try {
        proof = await profileByProof({ slug: item.slug,
          customerToken: item.customerToken });
      } catch { continue; }
      const { profile, storeUid } = proof;
      if (!profile || profile.phone !== account.phone ||
          profile.consents?.reuse?.granted !== true) continue;
      if (profile.recoveryBinding &&
          profile.recoveryBinding !== account.binding) continue;
      const saved = await transact(`shopCustomers/${storeUid}/${profile.id}`,
        current => owns(current, item.customerToken, clock()) &&
          current.phone === account.phone
          ? { ...current, recoveryBinding: account.binding } : undefined);
      if (!saved.committed) continue;
      if (!stores.some(store => store.storeUid === storeUid)) {
        stores.push({ storeUid, id: profile.id, slug: item.slug });
      }
      included += 1;
    }
    if (included) {
      const result = await transact(accountPath(account.phone), current =>
        current ? { ...current, stores, updatedAt: clock() } : undefined);
      if (result.committed) account.stores = stores;
    }
    return included;
  }
  async function restoreAccountStores(account) {
    const now = clock();
    const stores = [];
    for (const store of account.stores || []) {
      if (await read(`shopSlugs/${store.slug}`) !== store.storeUid) continue;
      const customerToken = `${store.id}.${crypto.randomBytes(32)
        .toString("base64url")}`;
      const saved = await transact(
        `shopCustomers/${store.storeUid}/${store.id}`, current => {
          if (current?.recoveryBinding !== account.binding ||
              !current.consents?.reuse?.granted ||
              current.phone !== account.phone ||
              (current.lastSeenAt || current.createdAt) + PROFILE_TTL_MS <= now) {
            return undefined;
          }
          const tokenHashes = (current.tokenHashes || [])
            .filter(entry => entry.expiresAt > now);
          tokenHashes.push({ hash: sha256(customerToken), createdAt: now,
            expiresAt: now + TOKEN_TTL_MS });
          return { ...current, tokenHashes: tokenHashes.slice(-3) };
        });
      if (saved.committed) stores.push({ slug: store.slug, customerToken });
    }
    return stores;
  }
  async function issueAccountSession(account, deviceId,
      { expressToken = "", address = null } = {}) {
    const now = clock();
    const deviceHash = deviceHashOf(deviceId);
    const token = `${phoneHash(account.phone)}.${
      crypto.randomBytes(32).toString("hex")}`;
    const result = await transact(accountPath(account.phone), current => {
      if (!current) return undefined;
      const devices = (current.devices || [])
        .filter(entry => entry.expiresAt > now && entry.hash !== deviceHash);
      devices.push({ hash: deviceHash, createdAt:
        (current.devices || []).find(entry => entry.hash === deviceHash)
          ?.createdAt || now, lastSeenAt: now,
        expiresAt: now + ACCOUNT_SESSION_TTL_MS });
      const sessionHashes = (current.sessionHashes || [])
        .filter(entry => entry.expiresAt > now);
      sessionHashes.push({ hash: sha256(token), deviceHash, createdAt: now,
        lastSeenAt: now, expiresAt: now + ACCOUNT_SESSION_TTL_MS });
      return { ...current, devices: devices.slice(-5),
        sessionHashes: sessionHashes.slice(-10),
        failed: { count: 0, lockedUntil: null }, pendingLogin: null,
        lastSeenAt: now, updatedAt: now };
    });
    fail(result.committed, "Conta indisponível. Tente novamente.", "aborted");
    const fresh = result.value;
    const cross = await ensureAccountCross(fresh, { address, expressToken });
    const stores = await restoreAccountStores(fresh);
    return {
      account: publicAccount(fresh), accountToken: token,
      accountTokenExpiresAt: now + ACCOUNT_SESSION_TTL_MS,
      ...(cross.expressToken ? { expressToken: cross.expressToken,
        expressTokenExpiresAt: cross.expressTokenExpiresAt } : {}),
      stores,
    };
  }
  function accountAddressInput(input, now) {
    const raw = input.address || (Array.isArray(input.addresses)
      ? input.addresses[0] : null);
    if (!raw) return null;
    const address = validAddresses([raw], now)[0];
    fail(address, "Confira o endereço: rua, número e bairro.",
      "invalid-argument");
    return address;
  }
  async function createCustomerAccount({ name, phone, password, address,
      deviceId, cross, expressToken, stores, source, proof = false,
      email = null }) {
    const now = clock();
    const addresses = normalizeAddresses([
      ...(cross?.addresses || []), ...(address ? [address] : []),
    ], now);
    const account = {
      id: phoneHash(phone), binding: crypto.randomBytes(24).toString("hex"),
      name: text(name || cross?.name, 120, true), phone,
      ...(email ? { email } : {}),
      password: passwordRecord(password),
      addresses, favoriteStores: cross?.favoriteStores || [],
      consent: { ...accountConsent(), version: CONSENT_VERSION,
        acceptedAt: now, source },
      devices: [], sessionHashes: [], stores: [],
      failed: { count: 0, lockedUntil: null }, pendingLogin: null,
      lastSourceSlug: cross?.lastSourceSlug || "express-delivery",
      createdAt: now, updatedAt: now, lastSeenAt: now,
    };
    if (email) await claimEmailIndex(email, account.id);
    const result = await transact(accountPath(phone), current =>
      current ? undefined : account);
    if (!result.committed && email) {
      await transact(emailIndexPath(email), current =>
        current?.accountKey === account.id ? null : undefined)
        .catch(() => {});
    }
    fail(result.committed,
      "Este celular já tem conta. Entre com sua senha ou recupere pelo SMS.",
      "already-exists");
    await ensureAccountExpress(account, { proof: proof || Boolean(cross) });
    const included = await linkAccountStoreProofs(account, stores);
    const session = await issueAccountSession(account, deviceId,
      { expressToken, address: addresses[0] || null });
    return { ...session, created: true, includedStores: included };
  }
  async function customerAccount(auth, input = {}) {
    const now = clock();
    const operation = text(input.operation, 40, true);
    if (operation === "register") {
      const phone = normalizePhone(input.phone);
      const email = normalizeEmail(input.email);
      const password = validPassword(input.password);
      fail(input.acceptTerms === true || input.consentAccepted === true,
        "Leia e aceite os termos para criar a conta.", "failed-precondition");
      deviceHashOf(input.deviceId);
      const existing = await read(accountPath(phone));
      fail(!existing,
        "Este celular já tem conta. Entre com sua senha ou recupere pelo SMS.",
        "already-exists");
      const cross = await read(crossPath(phone));
      const proof = cross && (owns(cross, input.expressToken, now) ||
        verifiedPhone(auth, phone, now));
      if (cross && crossActive(cross, now) && !proof) {
        return { requiresSms: true, reason: "claim", phone,
          message: "Este celular já tem cadastro na Express. " +
            "Confirme o código SMS para criar sua senha e assumir a conta." };
      }
      return createCustomerAccount({
        name: input.name, phone, password, email,
        address: accountAddressInput(input, now),
        deviceId: input.deviceId, cross: proof ? cross : null,
        expressToken: input.expressToken, stores: input.stores,
        source: "account-register", proof: Boolean(proof),
      });
    }
    if (operation === "login") {
      const deviceHash = deviceHashOf(input.deviceId);
      let phone = null;
      let account = null;
      if (input.email) {
        const index = await read(emailIndexPath(normalizeEmail(input.email)));
        account = index?.accountKey
          ? await read(`shopCustomerAccounts/${index.accountKey}`) : null;
        phone = account?.phone || null;
      } else {
        phone = normalizePhone(input.phone);
        account = await read(accountPath(phone));
      }
      if (account?.failed?.lockedUntil > now) {
        fail(false, "Muitas tentativas. Aguarde alguns minutos ou " +
          "recupere a senha pelo SMS.", "resource-exhausted");
      }
      if (!account || !verifyPassword(input.password, account.password)) {
        if (account) {
          await transact(accountPath(phone), current => {
            if (!current) return undefined;
            const count = (current.failed?.count || 0) + 1;
            return { ...current, failed: { count,
              lockedUntil: count >= ACCOUNT_MAX_FAILED
                ? now + ACCOUNT_LOCK_MS : null } };
          });
        }
        fail(false, "E-mail ou senha incorretos.", "unauthenticated");
      }
      const recognized = (account.devices || []).some(entry =>
        entry.hash === deviceHash && entry.expiresAt > now);
      if (recognized) {
        await linkAccountStoreProofs(account, input.stores);
        return issueAccountSession(account, input.deviceId,
          { expressToken: input.expressToken });
      }
      const challenge = crypto.randomBytes(32).toString("hex");
      await transact(accountPath(phone), current => current
        ? { ...current, failed: { count: 0, lockedUntil: null },
          pendingLogin: { hash: sha256(challenge), deviceHash,
            expiresAt: now + ACCOUNT_CHALLENGE_TTL_MS } } : undefined);
      return { requiresSms: true, reason: "unrecognized-device", phone,
        challenge, challengeExpiresAt: now + ACCOUNT_CHALLENGE_TTL_MS,
        message: "Aparelho não reconhecido. Confirme o código SMS " +
          "enviado ao celular cadastrado para entrar." };
    }
    if (operation === "confirmSmsLogin") {
      const phone = normalizePhone(input.phone);
      const deviceHash = deviceHashOf(input.deviceId);
      const account = await read(accountPath(phone));
      fail(account && verifiedPhone(auth, phone, now) &&
        account.pendingLogin?.deviceHash === deviceHash &&
        account.pendingLogin.expiresAt > now &&
        typeof input.challenge === "string" &&
        account.pendingLogin.hash === sha256(input.challenge),
        "Código SMS não confirmado. Peça um novo código e tente de novo.",
        "unauthenticated");
      await linkAccountStoreProofs(account, input.stores);
      return issueAccountSession(account, input.deviceId,
        { expressToken: input.expressToken });
    }
    if (operation === "resetPassword") {
      const phone = normalizePhone(input.phone);
      const password = validPassword(input.password);
      deviceHashOf(input.deviceId);
      fail(verifiedPhone(auth, phone, now),
        "Confirme o código SMS do celular cadastrado.", "unauthenticated");
      const account = await read(accountPath(phone));
      if (!account) {
        const cross = await read(crossPath(phone));
        fail(cross && crossActive(cross, now),
          "Conta não encontrada para este celular. Crie sua conta.",
          "not-found");
        fail(input.acceptTerms === true || input.consentAccepted === true,
          "Leia e aceite os termos para criar sua senha.",
          "failed-precondition");
        return createCustomerAccount({
          name: input.name || cross.name, phone, password,
          address: accountAddressInput(input, now),
          deviceId: input.deviceId, cross,
          expressToken: input.expressToken, stores: input.stores,
          source: "account-sms-claim", proof: true,
        });
      }
      const deviceHash = deviceHashOf(input.deviceId);
      const result = await transact(accountPath(phone), current => current
        ? { ...current, password: passwordRecord(password),
          sessionHashes: [], devices: (current.devices || [])
            .filter(entry => entry.hash === deviceHash),
          failed: { count: 0, lockedUntil: null }, pendingLogin: null,
          updatedAt: now } : undefined);
      fail(result.committed, "Conta indisponível.", "aborted");
      await linkAccountStoreProofs(result.value, input.stores);
      return issueAccountSession(result.value, input.deviceId,
        { expressToken: input.expressToken });
    }
    if (operation === "session") {
      const { account } = await accountByToken(
        input.accountToken, input.deviceId);
      const cross = await ensureAccountCross(account,
        { expressToken: input.expressToken });
      return { account: publicAccount(account),
        ...(cross.expressToken ? { expressToken: cross.expressToken,
          expressTokenExpiresAt: cross.expressTokenExpiresAt } : {}) };
    }
    if (operation === "update") {
      const { account } = await accountByToken(
        input.accountToken, input.deviceId);
      const consentInput = input.consent || {};
      const consent = accountConsent(account.consent);
      for (const name of ["reuse", "storeOffers", "expressOffers",
          "crossStore"]) {
        if (consentInput[name] !== undefined) {
          fail(typeof consentInput[name] === "boolean",
            "Consentimento inválido.", "invalid-argument");
          consent[name] = consentInput[name];
        }
      }
      const newEmail = input.email !== undefined
        ? normalizeEmail(input.email) : null;
      if (newEmail && newEmail !== account.email) {
        await claimEmailIndex(newEmail, account.id || phoneHash(account.phone));
      }
      const result = await transact(accountPath(account.phone), current => {
        if (!current ||
            !accountOwnsSession(current, input.accountToken,
              deviceHashOf(input.deviceId), now)) return undefined;
        const next = { ...current, consent: { ...consent,
            version: CONSENT_VERSION, acceptedAt:
              current.consent?.acceptedAt || now, source: "account-profile" },
          updatedAt: now, lastSeenAt: now };
        if (input.name !== undefined) next.name = text(input.name, 120, true);
        if (newEmail) next.email = newEmail;
        if (input.addresses !== undefined) {
          next.addresses = validAddresses(input.addresses, now);
        }
        if (input.favorites !== undefined) {
          fail(Array.isArray(input.favorites) && input.favorites.length <= 30 &&
            input.favorites.every(item => typeof item === "string" &&
              /^[a-z0-9-]{1,40}$/.test(item)),
            "Favoritas inválidas.", "invalid-argument");
          next.favoriteStores = [...new Set(input.favorites)];
        }
        return next;
      });
      fail(result.committed, "Sessão expirada.", "unauthenticated");
      const fresh = result.value;
      if (consentInput.expressOffers !== undefined) {
        await ensureAccountExpress(fresh, { explicit: true });
      }
      let cross = { granted: consent.crossStore };
      if (consentInput.crossStore === false) {
        await saveCrossConsent({ phone: fresh.phone, name: "",
          granted: false, revoke: true, source: "account-profile",
          accountProof: true });
      } else if (consentInput.crossStore === true ||
          input.addresses !== undefined) {
        cross = await ensureAccountCross(fresh, {
          address: normalizeAddresses(fresh.addresses)[0] || null,
          expressToken: input.expressToken });
      }
      return { account: publicAccount(fresh),
        ...(cross.expressToken ? { expressToken: cross.expressToken,
          expressTokenExpiresAt: cross.expressTokenExpiresAt } : {}) };
    }
    if (operation === "changePassword") {
      const { account, deviceHash } = await accountByToken(
        input.accountToken, input.deviceId);
      fail(verifyPassword(input.currentPassword, account.password),
        "Senha atual incorreta.", "unauthenticated");
      const password = validPassword(input.password);
      const result = await transact(accountPath(account.phone), current => {
        if (!current ||
            !accountOwnsSession(current, input.accountToken, deviceHash, now)) {
          return undefined;
        }
        return { ...current, password: passwordRecord(password),
          sessionHashes: [], devices: (current.devices || [])
            .filter(entry => entry.hash === deviceHash),
          failed: { count: 0, lockedUntil: null }, pendingLogin: null,
          updatedAt: now };
      });
      fail(result.committed, "Sessão expirada.", "unauthenticated");
      return issueAccountSession(result.value, input.deviceId,
        { expressToken: input.expressToken });
    }
    if (operation === "logout") {
      const { account, deviceHash } = await accountByToken(
        input.accountToken, input.deviceId);
      // Revalidar após concorrência com troca de senha ou outra saída.
      const result = await transact(accountPath(account.phone), current => {
        if (!accountOwnsSession(current,input.accountToken,deviceHash,clock())) return undefined;
        return {...current,sessionHashes:current.sessionHashes.filter(entry=>entry.deviceHash!==deviceHash)};
      });
      fail(result.committed && result.value,"Sessão expirada.","unauthenticated");
      return { loggedOut: true };
    }
    if (operation === "delete") {
      const { account } = await accountByToken(
        input.accountToken, input.deviceId);
      fail(verifyPassword(input.password, account.password),
        "Senha incorreta. A conta não foi apagada.", "unauthenticated");
      for (const store of account.stores || []) {
        const profile = await read(
          `shopCustomers/${store.storeUid}/${store.id}`);
        if (profile?.phone === account.phone &&
            profile.recoveryBinding === account.binding) {
          await deleteProfile(store.storeUid, profile, "account-deleted");
        }
      }
      await saveCrossConsent({ phone: account.phone, name: "",
        granted: false, revoke: true, source: "account-deleted",
        accountProof: true }).catch(() => {});
      await db.ref().update({
        ...(account.email ? { [emailIndexPath(account.email)]: null } : {}),
        [accountPath(account.phone)]: null,
        [`shopExpressCustomers/${phoneHash(account.phone)}`]: null,
      });
      return { deleted: true,
        message: "Conta apagada. Pedidos encerrados ficaram anonimizados." };
    }
    fail(false, "Operação de conta inválida.", "invalid-argument");
  }
  async function linkAccountOrderStore(account, storeUid, slug, customerId,
      address) {
    const now = clock();
    await transact(accountPath(account.phone), current => {
      if (!current) return undefined;
      const stores = [...(current.stores || [])];
      if (!stores.some(store => store.storeUid === storeUid)) {
        stores.push({ storeUid, id: customerId, slug });
      }
      return { ...current, stores, lastSourceSlug: slug,
        addresses: address
          ? mergeAddress(current.addresses, address, { now })
          : current.addresses,
        favoriteStores: [...new Set([slug,
          ...(current.favoriteStores || [])])].slice(0, 30),
        lastSeenAt: now, updatedAt: now };
    }).catch(() => {});
  }

  // Chamado pelo createOrder depois que o pedido foi gravado.
  // Cliente unificado na plataforma (2026-12-26): o checkout não
  // pergunta consentimentos. Sem customerConsent explícito, nada é
  // criado, renovado ou revogado — só se reaproveita a escolha já
  // feita no Meu perfil/conta Express, provada pelo token do aparelho
  // (telefone sozinho nunca libera). Marketing não renova por pedido.
  async function recordOrderCustomer({ storeUid, slug, order, consentInput, channel, customerToken, expressToken, accountToken, accountDeviceId, addressInput = {} }) {
    let consent = parseConsent(consentInput);
    const now = clock();
    const phone = order.customer.phone;
    const id = customerIdFor(storeUid, phone);
    const source = channel || order.channel || "link";
    const existing = await read(`shopCustomers/${storeUid}/${id}`);
    let account = null;
    if (accountToken) {
      try {
        const session = await accountByToken(accountToken, accountDeviceId);
        if (session.account.phone === phone) account = session.account;
      } catch { /* sessão inválida não bloqueia o pedido */ }
    }
    if (!consent?.explicit && account) {
      const acceptedAt = account.consent?.acceptedAt || account.createdAt || now;
      const accountChoices = accountConsent(account.consent);
      const reuseRevokedAt = consentOf(existing, "reuse").revokedAt || 0;
      consent = {
        explicit: true, derivedFromProfile: true, derivedFromAccount: true,
        acceptedAt,
        reuse: accountChoices.reuse && reuseRevokedAt <= acceptedAt,
        storeOffers: accountChoices.storeOffers &&
          acceptedAt + OFFERS_TTL_MS > now &&
          !(consentOf(existing, "storeOffers").revokedAt > acceptedAt),
        expressOffers: accountChoices.expressOffers &&
          acceptedAt + OFFERS_TTL_MS > now,
        crossStore: accountChoices.crossStore &&
          acceptedAt + CROSS_TTL_MS > now,
        crossStoreRevoke: false,
      };
      if (consent.expressOffers) await ensureAccountExpress(account);
    }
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
    const localAccess = !existing || owns(existing, customerToken, now) ||
      Boolean(account);
    const express = consent.derivedFromProfile
      ? { granted: consent.expressOffers }
      : localAccess ? await saveExpressConsent({
        phone, name: order.customer.name, granted: consent.expressOffers,
        source, slug, storeUid, recognized: Boolean(existing),
        accountProof: Boolean(account),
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
          channel, expressToken, accountProof: Boolean(account),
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
        if (current && !owns(current, customerToken, now) && !account) {
          return undefined;
        }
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
        if (consent.derivedFromAccount) {
          const recordFor = (name, granted) => {
            const previous = base.consents?.[name];
            if (previous && (previous.granted === granted ||
                (previous.revokedAt || 0) > (consent.acceptedAt || 0))) {
              return previous;
            }
            return consentRecord(granted, previous, now, "account");
          };
          next.consents = {
            reuse: recordFor("reuse", consent.reuse),
            storeOffers: recordFor("storeOffers", consent.storeOffers),
          };
        } else {
          next.consents = consent.derivedFromProfile
            ? { ...(base.consents || {}) }
            : {
              reuse: consentRecord(consent.reuse, base.consents?.reuse, now, source),
              storeOffers: consentRecord(consent.storeOffers,
                base.consents?.storeOffers, now, source),
            };
        }
        next.optOutAt = consent.storeOffers ? null : (base.optOutAt || null);
        if (account && consent.reuse) next.recoveryBinding = account.binding;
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
    if (account && consent.reuse) {
      await linkAccountOrderStore(account, storeUid, slug, id, orderAddress);
    }
    return {
      saved: Boolean(profile), accountLinked: Boolean(account),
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
    let account = null;
    if (input.accountToken) {
      const session = await accountByToken(
        input.accountToken, input.accountDeviceId);
      account = session.account;
      const candidate = await read(
        `shopCustomers/${storeUid}/${customerIdFor(storeUid, account.phone)}`);
      if (candidate?.phone === account.phone) profile = candidate;
    }
    if (!profile && input.customerToken) {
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
      fail(profile || account, "Sessão do cliente expirada.",
        "permission-denied");
    } else if (!account) {
      fail(false, "Use a sessão do cliente neste aparelho.", "permission-denied");
    }
    if (profile && (profile.lastSeenAt || profile.createdAt) + PROFILE_TTL_MS <= now) {
      await deleteProfile(storeUid, profile, "retention-expired");
      profile = null;
    }
    const phone = profile?.phone || account?.phone;
    const express = phone
      ? await read(`shopExpressCustomers/${phoneHash(phone)}`) : null;
    const shared = phone && (input.expressToken || account)
      ? await read(crossPath(phone)) : null;
    const cross = owns(shared, input.expressToken, now) ||
      (account && shared?.phone === account.phone) ? shared : null;
    return { storeUid, storefront, profile, cross, now, account,
      express: account || sameOrigin(express, storeUid, slug)
        ? express : null };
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
    const { storeUid, profile, now, account } = await profileByProof(input);
    fail(profile && typeof input.enabled === "boolean", "Escolha inválida.", "invalid-argument");
    const result = await transact(`shopCustomers/${storeUid}/${profile.id}`, current =>
      owns(current, input.customerToken, now) ||
        (account && current?.phone === account.phone) ? { ...current,
        inAppOffers: { granted: input.enabled, at: now, expiresAt: input.enabled ? now + OFFERS_TTL_MS : now,
          version: 1 } } : undefined);
    fail(result.committed, "Sessão expirada.", "permission-denied");
    return { enabled: input.enabled };
  }

  async function customerProfile(input = {}) {
    const { storeUid, storefront, profile, express, cross, now, account } =
      await profileByProof(input);
    // Promoções/cupons vigentes desta loja para o Meu perfil (só com
    // a mesma prova segura do perfil; código é o da loja, sem dados
    // de outros clientes).
    // Marketing segue o plano vigente também na leitura do cliente:
    // reduzir o plano pausa a exibição sem apagar campanha/cupons.
    const featureAllowed = async feature => !marketingFeatureAllowed ||
      await marketingFeatureAllowed(storeUid, feature).catch(() => false);
    const [couponsAllowed, campaignsAllowed] = profile
      ? await Promise.all([featureAllowed("coupons"), featureAllowed("campaigns")])
      : [false, false];
    const couponsRaw = profile && couponsAllowed
      ? await read(`shopCoupons/${storeUid}`) : null;
    const coupons = Object.values(couponsRaw || {})
      .filter(coupon => !coupon.firstOrderOnly && coupon.active !== false &&
        (!coupon.startsAt || now >= coupon.startsAt) &&
        (!coupon.endsAt || now <= coupon.endsAt) &&
        (!coupon.maxUses || (coupon.usedCount || 0) < coupon.maxUses))
      .map(coupon => ({ code: coupon.code, type: coupon.type,
        value: coupon.value, minOrderCents: coupon.minOrderCents || 0,
        endsAt: coupon.endsAt || null }));
    const optedIn = profile?.inAppOffers?.granted === true && profile.inAppOffers.expiresAt > now;
    const offer = optedIn && campaignsAllowed &&
      storefront.approvalStatus === "approved"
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
      account: publicAccount(account),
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
      cep: text(item?.cep, 9),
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
    const { storeUid, profile, now, account } = await profileByProof(input);
    fail(profile, "Cliente ainda não guardado nesta loja.", "not-found");
    const consent = parseConsent(input.consent);
    const { value, committed } = await transact(
      `shopCustomers/${storeUid}/${profile.id}`, current => {
        if (!owns(current, input.customerToken, now) &&
            !(account && current?.phone === account.phone)) return undefined;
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
        source: "profile", slug: input.slug || input.code, storeUid,
        recognized: true, accountProof: Boolean(account),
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
    if (input.accountToken) {
      const { account } = await accountByToken(
        input.accountToken, input.accountDeviceId);
      let record = await read(crossPath(account.phone));
      if (!record && accountConsent(account.consent).crossStore) {
        await ensureAccountCross(account,
          { expressToken: input.expressToken });
        record = await read(crossPath(account.phone));
      }
      fail(record && record.phone === account.phone,
        "Uso entre lojas desativado.", "permission-denied");
      return { record, now, account };
    }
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
    const { profile, storefront, account } = await profileByProof(input);
    fail((profile || account) && input.crossStore === true, "Confirme o uso entre lojas.", "failed-precondition");
    const primary = normalizeAddresses(
      profile?.addresses || account?.addresses)[0];
    const result = await saveCrossConsent({
      phone: profile?.phone || account.phone,
      name: profile?.name || account.name, granted: true, source: "profile",
      slug: storefront.slug, address: primary, makePrimary: true, channel: "link",
      expressToken: input.expressToken, accountProof: Boolean(account),
    });
    if (account) {
      await transact(accountPath(account.phone), current => current
        ? { ...current, consent: { ...accountConsent(current.consent),
          crossStore: true, version: CONSENT_VERSION }, updatedAt: clock() }
        : undefined);
    }
    fail(result.expressToken, "Use o aparelho que já tem a sessão Express.", "failed-precondition");
    return result;
  }

  async function expressProfile(input = {}, edit = false) {
    const { record, now, account } = await expressSession(input);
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
        (owns(current, input.expressToken, now) ||
          (account && current?.phone === account.phone)) &&
          crossActive(current, now)
          ? { ...current, ...changes, updatedAt: now } : undefined);
      fail(result.committed, "Sessão expirada.", "permission-denied");
      profile = result.value;
      if (account) {
        await transact(accountPath(account.phone), current => current
          ? { ...current,
            ...(changes.name ? { name: changes.name } : {}),
            ...(changes.addresses ? { addresses: changes.addresses } : {}),
            ...(changes.favoriteStores
              ? { favoriteStores: changes.favoriteStores } : {}),
            updatedAt: now } : undefined);
      }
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
    const { record, account } = await expressSession(input);
    const result = await saveCrossConsent({ phone: record.phone, name: "", granted: false, revoke: true,
      source: "revoke", expressToken: input.expressToken,
      accountProof: Boolean(account) });
    fail(result.revoked, "Sessão expirada.", "permission-denied");
    await transact(accountPath(record.phone), current => current
      ? { ...current, consent: { ...accountConsent(current.consent),
        crossStore: false, version: CONSENT_VERSION }, updatedAt: clock() }
      : undefined);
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
    profileByProof, customerIdFor, deliveryAccount, customerAccount,
    campaign, appOffers,
    customerProfile, updateCustomerProfile, deleteCustomerProfile,
    exportCustomerData, crossStoreSuggestion, revokeCrossStore, expressProfile, enableExpressProfile,
    listCustomers, exportCustomers: privateContacts, recordCustomerOutreach: privateContacts,
  };
}

module.exports = { createCustomerBase, CONSENT_TEXTS, CONSENT_VERSION };
