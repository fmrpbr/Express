"use strict";

// Revisão administrativa da elegibilidade ao teste de 30 dias (Express 4.0,
// só homologação). O vínculo manual aplica SOMENTE o período anterior
// (início/fim) ao cadastro atual: nunca transfere propriedade, clientes,
// pedidos, catálogo, saldo ou permissões, e não dá acesso à outra loja.
// Nome e endereço servem só para o administrador localizar cadastros.
// Contrato vigente, Fundador, isenções, filiais, pedidos e Entregas não
// são tocados. Decisão exige administrador no servidor, motivo registrado,
// versão esperada (dois administradores / tela desatualizada) e decisionId
// (clique duplo e repetição idempotentes).
const { identityKeys, periodOf, DAY } = require("./shop-trial");
const ROOT = "shopSubscriptions";
const REASONS = {
  "cnpj-ja-utilizado": "CNPJ já usado em outro cadastro — conferir se é o mesmo estabelecimento",
  "legado-sem-identificacao": "Cadastro antigo sem teste registrado — conferir o período anterior",
  "registro-ambiguo": "Registros de teste divergentes — vale o período mais antigo",
  "sem-identidade-confiavel": "Nova conta e novo endereço sem identidade confiável — confirmar primeiro cadastro ou vincular o anterior",
  "identidade-insuficiente": "Sem CNPJ nem endereço da loja para identificar o estabelecimento",
  manual: "Conferência manual do administrador",
};
const norm = value => String(value || "").normalize("NFD")
  .replace(/\p{M}/gu, "").toLowerCase();

function createTrialReview({ read, transact, requireAdmin, key, text, fail, clock, defaults }) {
  const storeView = (uid, storefront, subs) => {
    const contract = subs?.stores?.[uid] || null;
    const trial = periodOf(storefront?.commercialTrial) ||
      (contract?.trialEnd ? { start: contract.start || contract.trialEnd - 30 * DAY,
        trialEnd: contract.trialEnd } : null) ||
      periodOf(Object.values(subs?.trialEligibility || {})
        .find(r => r?.storeUids?.[uid]));
    return {
      uid, name: storefront?.name || storefront?.slug || uid,
      slug: storefront?.slug || "", city: storefront?.city || "",
      address: storefront?.pickupAddress || "",
      approvalStatus: storefront?.approvalStatus || "pending",
      createdAt: storefront?.createdAt || null,
      trial, trialActive: Boolean(trial && clock() < trial.trialEnd),
      contract: contract ? { planId: contract.planId || null,
        planName: contract.plan?.name || null, founder: contract.founder === true,
        exempt: contract.exempt === true, end: contract.end || null } : null,
    };
  };

  // Pendências para o painel: motivo simples, loja atual e candidatas
  // anteriores já localizadas pelo sistema (sem decidir por semelhança).
  async function pendencies(subs, storefronts) {
    const reviews = subs?.trialReviews || {};
    const rows = [];
    const uids = new Set([...Object.keys(reviews),
      ...Object.entries(storefronts || {})
        .filter(([, s]) => s?.commercialTrialReview).map(([uid]) => uid)]);
    for (const uid of uids) {
      const storefront = storefronts?.[uid];
      if (!storefront) continue;
      const review = reviews[uid] || { status: "pending", version: 0,
        reasonCode: storefront.commercialTrialReview, createdAt: null };
      if (!["pending", "postponed"].includes(review.status)) continue;
      const previous = (review.previousUids || [])
        .filter(id => id !== uid && storefronts[id])
        .map(id => storeView(id, storefronts[id], subs));
      rows.push({
        uid, status: review.status, version: review.version || 0,
        reasonCode: review.reasonCode || storefront.commercialTrialReview || "manual",
        reasonLabel: REASONS[review.reasonCode] || REASONS.manual,
        createdAt: review.createdAt || null,
        postponedBy: review.postponedBy || null,
        postponedAt: review.postponedAt || null,
        postponeReason: review.postponeReason || null,
        store: storeView(uid, storefront, subs), previous,
      });
    }
    return rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) ||
      a.store.name.localeCompare(b.store.name, "pt-BR"));
  }

  // Busca manual por nome, endereço ou slug. Semelhança nunca vincula:
  // só devolve candidatas para o administrador conferir e confirmar.
  async function candidates(auth, input = {}) {
    requireAdmin(auth);
    const uid = key(input.uid, "Loja");
    const query = norm(text(input.query, 80, true));
    fail(query.length >= 2, "Informe ao menos duas letras para buscar.", "invalid-argument");
    const [subs, storefronts] = await Promise.all([read(ROOT), read("storefronts")]);
    fail(storefronts?.[uid], "Loja inválida.", "not-found");
    const found = Object.entries(storefronts || {})
      .filter(([id, s]) => id !== uid && s &&
        norm([s.name, s.slug, s.pickupAddress, s.city].join(" ")).includes(query))
      .slice(0, 20)
      .map(([id, s]) => storeView(id, s, subs));
    return { store: storeView(uid, storefronts[uid], subs), candidates: found };
  }

  // Registra/atualiza a pendência quando a aprovação sinaliza revisão.
  // Repetir a aprovação não duplica nem apaga uma decisão já tomada.
  async function ensureReview(uid, claimed, now) {
    if (!claimed?.review) return;
    await transact(ROOT, previous => {
      const state = previous && typeof previous === "object" ? previous : {};
      state.trialReviews ||= {};
      const current = state.trialReviews[uid];
      if (current && ["linked", "distinct"].includes(current.status)) return state;
      if (current && current.reasonCode === claimed.review) {
        if (claimed.previousUids?.length && !current.previousUids?.length) {
          current.previousUids = claimed.previousUids;
        }
        return state;
      }
      state.trialReviews[uid] = {
        status: "pending", reasonCode: claimed.review,
        version: (current?.version || 0) + 1,
        createdAt: current?.createdAt || now, updatedAt: now,
        previousUids: claimed.previousUids || current?.previousUids || [],
      };
      return state;
    });
  }

  async function decide(auth, input = {}) {
    requireAdmin(auth);
    const uid = key(input.uid, "Loja");
    const decision = input.decision;
    fail(["link", "distinct", "postpone"].includes(decision),
      "Decisão inválida.", "invalid-argument");
    const reason = text(input.reason, 160, true);
    const decisionId = key(input.decisionId, "Decisão");
    fail(Number.isSafeInteger(input.expectedVersion) && input.expectedVersion >= 0,
      "Atualize o painel e confira novamente.", "invalid-argument");
    const previousUid = decision === "link" ? key(input.previousUid, "Loja anterior") : null;
    fail(previousUid !== uid, "A loja anterior deve ser outro cadastro.", "invalid-argument");
    const now = clock();
    const [storefront, profile, previousStore, subsBefore] = await Promise.all([
      read(`storefronts/${uid}`), read(`profiles/stores/${uid}`),
      previousUid ? read(`storefronts/${previousUid}`) : null, read(ROOT),
    ]);
    fail(storefront, "Loja inválida.", "not-found");
    if (previousUid) fail(previousStore, "Loja anterior não encontrada.", "not-found");
    const previousPeriod = previousUid
      ? storeView(previousUid, previousStore, subsBefore).trial : null;
    if (decision === "link") {
      fail(previousPeriod?.trialEnd,
        "O cadastro anterior não tem período de teste registrado.", "failed-precondition");
      if (input.expectedTrialEnd != null) {
        fail(input.expectedTrialEnd === previousPeriod.trialEnd,
          "Os dados mudaram. Atualize e confira novamente.", "failed-precondition");
      }
    }
    const keys = identityKeys(profile, storefront);
    let outcome;
    const result = await transact(ROOT, previous => {
      const state = previous && typeof previous === "object" ? previous : {};
      state.trialReviews ||= {};
      state.trialEligibility ||= {};
      state.history ||= {};
      const current = state.trialReviews[uid] || null;
      // Clique duplo / repetição da mesma decisão: mesmo resultado, sem
      // novo histórico nem nova versão.
      if (current?.decisionId === decisionId) {
        fail(current.decision === decision &&
          (current.previousUid || null) === previousUid,
          "Esta decisão já foi registrada com outros dados. Atualize o painel.");
        outcome = { ...current, already: true };
        return state;
      }
      // Dois administradores ou tela desatualizada: a versão conferida na
      // confirmação precisa ser a vigente.
      fail((current?.version || 0) === input.expectedVersion,
        "Esta pendência mudou. Atualize e confira novamente.");
      if (current && ["linked", "distinct"].includes(current.status) &&
          decision === "postpone") {
        fail(false, "Esta pendência já foi decidida. Atualize o painel.");
      }
      let trial = periodOf(storefront.commercialTrial);
      if (decision === "link") {
        // Reconfere o período anterior dentro da transação.
        const registered = periodOf(Object.values(state.trialEligibility)
          .find(r => r?.storeUids?.[previousUid]));
        const period = registered || previousPeriod;
        fail(period?.trialEnd === previousPeriod.trialEnd,
          "Os dados mudaram. Atualize e confira novamente.");
        trial = period;
        const merged = {
          start: period.start, trialEnd: period.trialEnd,
          identity: "admin-link",
          storeUids: {}, slugs: {},
        };
        for (const record of Object.values(state.trialEligibility)) {
          if (record?.storeUids?.[uid] || record?.storeUids?.[previousUid]) {
            Object.assign(merged.storeUids, record.storeUids);
            Object.assign(merged.slugs, record.slugs || {});
          }
        }
        merged.storeUids[uid] = true;
        merged.storeUids[previousUid] = true;
        for (const { slug } of keys) if (slug) merged.slugs[slug] = true;
        if (storefront.slug) merged.slugs[storefront.slug] = true;
        if (previousStore.slug) merged.slugs[previousStore.slug] = true;
        for (const [k, record] of Object.entries(state.trialEligibility)) {
          if (record?.storeUids?.[uid] || record?.storeUids?.[previousUid]) {
            state.trialEligibility[k] = merged;
          }
        }
        for (const { key: k } of keys) state.trialEligibility[k] = merged;
      } else if (decision === "distinct") {
        // Estabelecimento distinto confirmado: mantém o período próprio se
        // já existe; sem período (direito pendente), concede 30 dias da
        // decisão, sem punir a loja pela espera da revisão.
        if (!trial) trial = { start: now, trialEnd: now + 30 * DAY };
        const own = { start: trial.start, trialEnd: trial.trialEnd,
          identity: keys[0]?.kind || "admin-distinct",
          storeUids: { [uid]: true },
          slugs: Object.fromEntries(keys.filter(k => k.slug)
            .map(k => [k.slug, true])) };
        for (const { key: k } of keys) {
          const existingRecord = state.trialEligibility[k];
          // Não toma o registro de outro estabelecimento (ex.: CNPJ).
          if (existingRecord && !existingRecord.storeUids?.[uid] &&
              existingRecord.trialEnd !== trial.trialEnd) continue;
          state.trialEligibility[k] = existingRecord?.storeUids?.[uid]
            ? { ...existingRecord, ...own,
                storeUids: { ...existingRecord.storeUids, [uid]: true },
                slugs: { ...(existingRecord.slugs || {}), ...own.slugs } }
            : own;
        }
      }
      const status = decision === "link" ? "linked"
        : decision === "distinct" ? "distinct" : "postponed";
      const review = {
        status, decision, decisionId,
        reasonCode: current?.reasonCode || "manual",
        version: (current?.version || 0) + 1,
        createdAt: current?.createdAt || now, updatedAt: now,
        previousUids: current?.previousUids || (previousUid ? [previousUid] : []),
        previousUid, reason,
        decidedBy: auth.uid, decidedAt: now,
        trialStart: trial?.start || null, trialEnd: trial?.trialEnd || null,
        ...(decision === "postpone"
          ? { postponedBy: auth.uid, postponedAt: now, postponeReason: reason }
          : {}),
      };
      state.trialReviews[uid] = review;
      state.history["r" + (++state.revision)] = {
        at: now, by: auth.uid, uid, reason,
        label: (storefront.name || storefront.slug || uid) + " · " +
          (decision === "link" ? "Teste vinculado ao cadastro anterior"
            : decision === "distinct" ? "Teste confirmado como estabelecimento distinto"
            : "Revisão do teste adiada"),
        trialReview: { decision, previousUid,
          trialStart: review.trialStart, trialEnd: review.trialEnd,
          version: review.version },
      };
      outcome = { ...review, already: false };
      return state;
    });
    fail(result.committed && outcome, "Não foi possível registrar. Atualize o painel.");
    // Aplica só o período ao cadastro atual (retomável na repetição).
    // Propriedade, clientes, pedidos, catálogo, saldo e permissões ficam
    // exatamente como estão; nenhum acesso à loja anterior é concedido.
    if (decision !== "postpone" && outcome.trialEnd) {
      const plan = storefront.commercialTrial?.plan ||
        previousStore?.commercialTrial?.plan || defaults.profissional;
      await transact(`storefronts/${uid}`, current => {
        if (!current) return undefined;
        if ((current.trialReviewVersion || 0) >= outcome.version) return current;
        return { ...current, trialReviewVersion:outcome.version, commercialTrialReview: null,
          commercialTrial: { start: outcome.trialStart,
            trialEnd: outcome.trialEnd, plan } };
      });
    } else if (decision === "postpone") {
      await transact(`storefronts/${uid}`, current => current && (current.trialReviewVersion || 0) < outcome.version
        ? { ...current, trialReviewVersion:outcome.version,
            commercialTrialReview: current.commercialTrialReview ||
              outcome.reasonCode }
        : current);
    }
    return { uid, status: outcome.status, version: outcome.version,
      trialStart: outcome.trialStart, trialEnd: outcome.trialEnd,
      decidedBy: outcome.decidedBy, decidedAt: outcome.decidedAt,
      already: outcome.already === true };
  }

  return { pendencies, candidates, decide, ensureReview, storeView, REASONS };
}
module.exports = { createTrialReview, REASONS };
