"use strict";

// Um teste de 30 dias por estabelecimento (Express 4.0, só homologação).
// Identidade estável disponível no backend, nesta ordem:
// 1. CNPJ válido gravado no perfil (legal.document/document/taxId/cnpj),
//    com dígito verificador conferido — filial tem CNPJ próprio (0002...),
//    então cada filial é um estabelecimento. CPF é da pessoa, não da loja,
//    e nunca identifica estabelecimento (o mesmo titular pode ter lojas
//    distintas). O documento nunca é gravado: só o hash. CNPJ válido NÃO
//    prova titularidade: coincidência só de CNPJ (conta e slug novos) não
//    vincula nem concede — vira pendência de revisão administrativa.
// 2. O slug reivindicado no sistema (shopSlugs), que sobrevive a troca de
//    titular, nova conta de acesso e mudança do nome público. Troca de slug
//    pela mesma conta registra o novo endereço como alias do mesmo teste.
// Conta e slug novos, sem CNPJ inédito nem vínculo confiável (mesma conta
// ou slug já reivindicado), NÃO concedem teste na aprovação: a elegibilidade
// fica pendente de revisão administrativa, pois o sistema não distingue um
// primeiro cadastro de um recadastro com outra conta e outro endereço.
// Nome, endereço e telefone coincidentes nunca bloqueiam nem fundem lojas.
// O registro fica em shopSubscriptions/trialEligibility, sem leitura direta
// do cliente (só funções do servidor), e sem dado pessoal.
const crypto = require("node:crypto");
const DAY = 86400000;
const ROOT = "shopSubscriptions/trialEligibility";
const hash = value => crypto.createHash("sha256").update(value).digest("hex").slice(0, 40);

function validCnpj(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!/^\d{14}$/.test(digits) || /^(\d)\1{13}$/.test(digits)) return null;
  const nums = digits.split("").map(Number);
  const digit = (slice, start) => {
    let weight = start, sum = 0;
    for (const n of slice) { sum += n * weight; weight = weight === 2 ? 9 : weight - 1; }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(nums.slice(0, 12), 5) === nums[12] &&
    digit(nums.slice(0, 13), 6) === nums[13] ? digits : null;
}

function identityKeys(profile, storefront) {
  const keys = [];
  const cnpj = validCnpj(profile?.legal?.document ?? profile?.document ??
    profile?.taxId ?? profile?.cnpj);
  if (cnpj) keys.push({ key: "cnpj_" + hash("cnpj:" + cnpj), kind: "cnpj" });
  const slug = String(storefront?.slug || "").trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9-]{1,60}$/.test(slug)) {
    keys.push({ key: "slug_" + hash("slug:" + slug), kind: "slug", slug });
  }
  return keys;
}

// Estado do teste calculado pelo servidor para o painel do titular.
// Fuso da plataforma: America/Sao_Paulo (UTC-3, sem horário de verão).
function trialNotice(trial, now) {
  if (!trial?.trialEnd) return null;
  const end = trial.trialEnd;
  const dayBr = ms => new Date(ms - 3 * 3600000).toISOString().slice(0, 10);
  const expired = now >= end;
  const lastDay = !expired && dayBr(now) === dayBr(end - 1);
  return {
    planName: trial.plan?.name || "Profissional",
    start: trial.start || null,
    trialEnd: end,
    daysRemaining: expired ? 0 : Math.ceil((end - now) / DAY),
    phase: expired ? "expired" : lastDay ? "lastDay" :
      end - now <= 7 * DAY ? "last7" : "active",
    warn: expired || end - now <= 7 * DAY,
    awaitingChoice: expired,
  };
}

// Concede ou restaura o teste original do estabelecimento. Devolve
// { trial, review } — review sinaliza ambiguidade para o administrador sem
// bloquear a loja nem conceder período novo por engano.
// legacyReviewed: cadastro já revisado antes (reaprovação/legado). Sem
// registro de elegibilidade e sem teste gravado, preserva a situação atual.
async function claimTrial({ transact, now, uid, profile, storefront, plan, legacyReviewed }) {
  const keys = identityKeys(profile, storefront);
  const existing = storefront?.commercialTrial;
  if (!keys.length) {
    return existing?.trialEnd
      ? { trial: existing, review: "identidade-insuficiente" }
      : { trial: null, review: storefront?.commercialTrialReview ||
          (legacyReviewed ? "identidade-insuficiente" : "sem-identidade-confiavel") };
  }
  let outcome;
  await transact(ROOT, previous => {
    const state = previous && typeof previous === "object" ? previous : {};
    // Vínculo automático só com sinal confiável: mesma conta ou slug já
    // reivindicado no sistema. CNPJ sozinho é só indício para revisão.
    const reliable = [], cnpjOnly = [];
    for (const { key, kind } of keys) {
      if (!state[key]) continue;
      (kind === "slug" ? reliable : cnpjOnly).push(state[key]);
    }
    for (const record of Object.values(state)) {
      if (record?.storeUids?.[uid] && !reliable.includes(record)) reliable.push(record);
    }
    const previousUids = [...new Set(cnpjOnly.flatMap(r =>
      Object.keys(r?.storeUids || {})))].filter(id => id !== uid);
    if (!reliable.length && !existing?.trialEnd && cnpjOnly.length) {
      outcome = { trial: null, review: "cnpj-ja-utilizado", previousUids,
        previousTrial: periodOf(cnpjOnly[0]) };
      return state;
    }
    if (!reliable.length && !existing?.trialEnd) {
      if (storefront?.commercialTrialReview === "sem-identidade-confiavel") {
        outcome = { trial:null, review:"sem-identidade-confiavel" };
        return state;
      }
      if (legacyReviewed) {
        outcome = { trial: null, review: "legado-sem-identificacao" };
        return state;
      }
      // Sem CNPJ inédito, não há identidade confiável: primeiro cadastro e
      // recadastro (outra conta + outro endereço) são indistinguíveis.
      // Nenhum período nasce antes da decisão do administrador.
      if (!keys.some(k => k.kind === "cnpj")) {
        outcome = { trial: null, review: "sem-identidade-confiavel" };
        return state;
      }
    }
    const found = reliable;
    const periods = [...new Set(found.map(r => r.trialEnd).filter(Boolean))];
    if (existing?.trialEnd && !periods.includes(existing.trialEnd)) {
      periods.push(existing.trialEnd);
    }
    let record;
    let review = null;
    if (periods.length > 1) {
      // Registros divergentes: vale o período original (o mais antigo) e o
      // caso vai para revisão administrativa. Nenhum período novo nasce.
      const trialEnd = Math.min(...periods);
      record = found.find(r => r.trialEnd === trialEnd) ||
        { start: existing.start || trialEnd - 30 * DAY, trialEnd };
      review = "registro-ambiguo";
    } else if (found.length || existing?.trialEnd) {
      record = found[0] || { start: existing.start || existing.trialEnd - 30 * DAY,
        trialEnd: existing.trialEnd };
    } else {
      record = { start: now, trialEnd: now + 30 * DAY };
    }
    record = {
      start: record.start || record.trialEnd - 30 * DAY,
      trialEnd: record.trialEnd,
      identity: keys[0].kind,
      storeUids: { ...(record.storeUids || {}), [uid]: true },
      slugs: { ...(record.slugs || {}),
        ...Object.fromEntries(keys.filter(k => k.slug).map(k => [k.slug, true])) },
      ...(review ? { review } : {}),
    };
    for (const { key, kind } of keys) {
      // Não sobrescreve o registro de outro estabelecimento só pelo CNPJ:
      // ele continua apontando para o período anterior até a revisão.
      if (kind === "cnpj" && state[key] && !state[key].storeUids?.[uid] &&
          state[key].trialEnd !== record.trialEnd) continue;
      state[key] = record;
    }
    // Aliases antigos da mesma conta apontam para o mesmo período.
    for (const [key, value] of Object.entries(state)) {
      if (value?.storeUids?.[uid]) state[key] = record;
    }
    outcome = {
      trial: { start: record.start, trialEnd: record.trialEnd, plan },
      review,
    };
    return state;
  });
  return outcome;
}

function periodOf(record) {
  if (!record?.trialEnd) return null;
  return { start: record.start || record.trialEnd - 30 * DAY,
    trialEnd: record.trialEnd };
}

// Troca de slug pela mesma conta: o endereço novo vira alias do teste já
// concedido, para um recadastro futuro com ele não ganhar período novo.
async function aliasSlug({ transact, uid, slug }) {
  const clean = String(slug || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(clean)) return;
  const key = "slug_" + hash("slug:" + clean);
  await transact(ROOT, previous => {
    const state = previous && typeof previous === "object" ? previous : {};
    const record = Object.values(state).find(r => r?.storeUids?.[uid]);
    if (!record || state[key]?.trialEnd === record.trialEnd) return state;
    if (state[key]) return state; // endereço já pertence a outro teste
    const next = { ...record, slugs: { ...(record.slugs || {}), [clean]: true } };
    for (const [k, value] of Object.entries(state)) {
      if (value?.storeUids?.[uid]) state[k] = next;
    }
    state[key] = next;
    return state;
  });
}

// Estado comercial formal do ciclo (4.0.2), derivado no servidor a partir
// de aprovação, contrato e teste — nunca gravado como fonte de verdade, para
// não divergir. Suspensão comercial por inadimplência é etapa posterior
// (chave delinquencySuspension desligada) e não nasce aqui; bloqueio
// administrativo continua independente deste estado.
function commercialState({ approvalStatus, contract, trial, trialReview, now }) {
  if (approvalStatus && approvalStatus !== "approved") {
    return approvalStatus === "blocked"
      ? { id: "bloqueada", label: "Bloqueada pelo administrador", acceptsOrders: false }
      : { id: "aguardando-aprovacao", label: "Aguardando aprovação", acceptsOrders: false };
  }
  if (contract) {
    if (contract.exempt) return { id: "isento", label: "Isento", acceptsOrders: true };
    if (contract.end && now >= contract.end) {
      return { id: "periodo-encerrado", label: "Período encerrado", acceptsOrders: true };
    }
    const planId = contract.planId || "plano";
    return { id: planId, label: contract.plan?.name || planId, acceptsOrders: true };
  }
  if (trial?.trialEnd) {
    return now < trial.trialEnd
      ? { id: "teste", label: "Teste gratuito", acceptsOrders: true }
      : { id: "aguardando-escolha", label: "Aguardando escolha do plano", acceptsOrders: false };
  }
  if (trialReview) {
    return { id: "teste-em-revisao", label: "Teste em revisão administrativa",
      acceptsOrders: true };
  }
  return { id: "sem-adesao", label: "Sem adesão", acceptsOrders: true };
}

module.exports = { claimTrial, aliasSlug, identityKeys, trialNotice, validCnpj, periodOf, commercialState, ROOT, DAY };
