"use strict";

// Avaliação pós-entrega/retirada do Express Delivery.
//
// Modelo RTDB (escrita só servidor; nenhuma leitura direta do cliente):
//   shopReviews/{storeUid}/{orderId}   avaliação única do pedido
//     { orderCode, slug, kind: "delivery"|"pickup", channel,
//       store: { stars, comment, commentHidden, hiddenBy, hiddenAt,
//                hiddenReason },
//       courier: null | { courierId, courierFirstName, stars, comment,
//                commentHidden, hiddenBy, hiddenAt, hiddenReason },
//       moderation: [{ target, hidden, by, role, at, reason }],
//       createdAt, updatedAt }
//     Sem nome/telefone/endereço do cliente: o vínculo é o pedido, e a
//     prova para avaliar é código do pedido + telefone (orderByCode).
//   shopRatingSummaries/{storeUid}     média pública da loja
//     { count, total, average, distribution: {"1".."5"}, updatedAt }
//   shopCourierRatingSummaries/{courierUid}  média interna do motoboy
//     (só lojista/admin veem; nunca vai para vitrine/página pública e
//     não se mistura com a nota lojista->motoboy de ratingSummaries).
//
// Regras: só pedido entregue (corrida "done") ou retirado
// (status "completed"); uma avaliação por pedido, sem edição — a
// segunda tentativa é recusada explicitamente. Com motoboy, a nota
// dele é obrigatória junto; sem motoboy (retirada), nota de motoboy
// é recusada. Moderação oculta só o comentário (ofensivo), mantendo
// a nota na média, com registro de quem ocultou/quando/por quê;
// nota nunca é apagada silenciosamente.

const COMMENT_MAX = 500;
const CHANNELS = ["link", "loja-chat", "muse", "vitrine", "perfil"];

// Telefone escrito no comentário nunca é exposto: sequências longas
// de dígitos (com DDD, espaços, parênteses ou hífen) viram máscara em
// toda leitura (pública, lojista e admin). O texto guardado é o que
// o cliente escreveu; quem lê vê a versão mascarada.
function maskComment(value) {
  return String(value || "")
    .replace(/(?:\+?\d[\s().-]{0,2}){9,}\d/g, "[telefone oculto]")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[e-mail oculto]");
}

function summaryView(raw) {
  const count = Number(raw?.count) || 0;
  const total = Number(raw?.total) || 0;
  const distribution = {};
  for (let stars = 1; stars <= 5; stars += 1) {
    distribution[String(stars)] =
      Number(raw?.distribution?.[String(stars)]) || 0;
  }
  return {
    count,
    average: count ? Math.round(total / count * 100) / 100 : null,
    distribution,
  };
}

function createShopReviews(deps) {
  const { clock, read, transact, approvedStore,
    orderByCode, fail, text, intIn, key } = deps;

  const starsOf = (value, label) => intIn(value, 1, 5, label);
  const commentOf = value => text(value, COMMENT_MAX);

  async function publicSummary(storeUid) {
    return summaryView(await read(`shopRatingSummaries/${storeUid}`));
  }

  // Comentários recentes visíveis na página da loja: só estrelas,
  // texto mascarado e data — sem nome, código do pedido ou telefone.
  async function publicReviews(storeUid, limit = 10) {
    const all = await read(`shopReviews/${storeUid}`) || {};
    return Object.values(all)
      .filter(review => review?.store?.comment &&
        review.store.commentHidden !== true)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, limit)
      .map(review => ({
        stars: review.store.stars,
        comment: maskComment(review.store.comment),
        at: review.createdAt || null,
      }));
  }

  // Pedido concluído de verdade: retirado (completed) ou corrida
  // entregue (done). O motoboy só é identificado depois do aceite —
  // aqui o pedido já terminou, então primeiro nome pode aparecer
  // para o próprio cliente; o uid nunca sai em leitura pública.
  async function completion(order, delivery = null) {
    if (order.status === "completed") {
      return { done: true, kind: "pickup", courierId: null,
        courierFirstName: null };
    }
    const delivered = delivery ? delivery.done === true : null;
    if (!order.deliveryOrderId || delivered === false) {
      return { done: false, kind: null, courierId: null,
        courierFirstName: null };
    }
    const run = await read(`orders/${order.deliveryOrderId}`);
    if (!run || run.status !== "done") {
      return { done: false, kind: null, courierId: null,
        courierFirstName: null };
    }
    return {
      done: true, kind: "delivery",
      courierId: typeof run.courierId === "string" && run.courierId
        ? run.courierId : null,
      courierFirstName: run.courierName
        ? String(run.courierName).trim().split(/\s+/)[0].slice(0, 40)
        : (delivery?.courierFirstName || null),
    };
  }

  const ownView = part => part ? {
    stars: part.stars,
    comment: maskComment(part.comment || ""),
    commentHidden: part.commentHidden === true,
  } : null;

  // Estado da avaliação para quem provou código+telefone (tela de
  // acompanhamento, chat da loja, Meu perfil e contrato Muse).
  async function reviewState(order, delivery = null) {
    const done = await completion(order, delivery);
    const existing = done.done
      ? await read(`shopReviews/${order.storeUid}/${order.id}`) : null;
    const submitted = Boolean(existing);
    const hasCourier = done.done && Boolean(done.courierId);
    return {
      eligible: done.done,
      kind: done.kind,
      hasCourier,
      courierFirstName: hasCourier ? done.courierFirstName : null,
      submitted,
      canReview: done.done && !submitted,
      store: submitted ? ownView(existing.store) : null,
      courier: submitted ? ownView(existing.courier) : null,
      at: existing?.createdAt || null,
      prompt: done.done && !submitted
        ? `Você pode avaliar ${order.storeName || "a loja"}` +
          (hasCourier ? " e o motoboy" : "") +
          " com 1 a 5 estrelas (uma única vez)."
        : null,
    };
  }

  async function bumpSummary(path, stars, now) {
    await transact(path, current => {
      const base = summaryView(current);
      const count = base.count + 1;
      const total = (Number(current?.total) || 0) + stars;
      const distribution = { ...base.distribution };
      distribution[String(stars)] += 1;
      return { count, total,
        average: Math.round(total / count * 100) / 100,
        distribution, updatedAt: now };
    });
  }

  // Cliente avalia com código+telefone. Telefone sozinho não libera:
  // orderByCode exige os dois e responde "não encontrado" sem vazar.
  async function submitReview(input = {}) {
    const order = await orderByCode(input.code, input.phone);
    const storeStars = starsOf(input.storeStars, "Nota da loja");
    const storeComment = commentOf(input.storeComment);
    const channel = CHANNELS.includes(String(input.channel || ""))
      ? String(input.channel) : "link";
    const done = await completion(order);
    fail(done.done,
      "Avalie depois que o pedido for entregue ou retirado.",
      "failed-precondition");
    let courier = null;
    if (done.courierId) {
      courier = {
        courierId: done.courierId,
        courierFirstName: done.courierFirstName,
        stars: starsOf(input.courierStars, "Nota do motoboy"),
        comment: commentOf(input.courierComment),
        commentHidden: false, hiddenBy: null, hiddenAt: null,
        hiddenReason: "",
      };
    } else {
      fail(input.courierStars === undefined ||
          input.courierStars === null,
        "Este pedido não teve motoboy para avaliar.", "invalid-argument");
    }
    const now = clock();
    const record = {
      orderId: order.id, orderCode: order.code,
      storeUid: order.storeUid, slug: order.slug || "",
      kind: done.kind, channel,
      store: { stars: storeStars, comment: storeComment,
        commentHidden: false, hiddenBy: null, hiddenAt: null,
        hiddenReason: "" },
      courier,
      moderation: [],
      createdAt: now, updatedAt: now,
    };
    // Reivindicação transacional: uma avaliação por pedido. A
    // segunda tentativa (mesmo com outras notas) é recusada sem
    // alterar nada — não há edição silenciosa.
    let duplicate = false;
    const claim = await transact(
      `shopReviews/${order.storeUid}/${order.id}`, current => {
        if (current) { duplicate = true; return undefined; }
        return record;
      });
    fail(!duplicate && claim.committed,
      "Você já avaliou este pedido. A avaliação é única e não pode ser alterada.",
      "already-exists");
    await bumpSummary(`shopRatingSummaries/${order.storeUid}`,
      storeStars, now);
    if (courier) {
      await bumpSummary(
        `shopCourierRatingSummaries/${courier.courierId}`,
        courier.stars, now);
    }
    return {
      submitted: true,
      code: order.code,
      review: await reviewState(order),
      storeRating: await publicSummary(order.storeUid),
      message: "Obrigado pela avaliação! Ela ajuda a loja" +
        (courier ? " e o motoboy" : "") + " a melhorar.",
    };
  }

  // Lojista vê a própria loja; admin vê qualquer loja informando
  // storeUid. Lojista pedindo outra loja é recusado.
  async function resolveStore(auth, input = {}) {
    const isAdmin = auth?.token?.admin === true;
    if (input.storeUid !== undefined && input.storeUid !== null &&
        input.storeUid !== "") {
      const storeUid = key(input.storeUid, "Loja");
      if (isAdmin) return { storeUid, isAdmin };
      const { uid } = await approvedStore(auth);
      fail(uid === storeUid, "Avaliações de outra loja não estão disponíveis.",
        "permission-denied");
      return { storeUid, isAdmin };
    }
    if (isAdmin && auth?.uid) {
      // Admin com loja própria lista a dele; admin sem loja informa
      // storeUid (aba Lojas e aprovações).
      try {
        const { uid } = await approvedStore(auth);
        return { storeUid: uid, isAdmin };
      } catch {
        fail(false, "Informe a loja para ver as avaliações.",
          "invalid-argument");
      }
    }
    const { uid } = await approvedStore(auth);
    return { storeUid: uid, isAdmin };
  }

  const ownerPartView = part => part ? {
    stars: part.stars,
    comment: maskComment(part.comment || ""),
    commentHidden: part.commentHidden === true,
    hiddenBy: part.hiddenBy || null,
    hiddenAt: part.hiddenAt || null,
    hiddenReason: part.hiddenReason || "",
  } : null;

  async function listReviews(auth, input = {}) {
    const { storeUid } = await resolveStore(auth, input);
    const limit = input.limit !== undefined
      ? intIn(input.limit, 1, 100, "Limite") : 50;
    const [all, summary] = await Promise.all([
      read(`shopReviews/${storeUid}`), publicSummary(storeUid),
    ]);
    const entries = Object.values(all || {})
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    // Média interna dos motoboys nesta loja + média geral de cada
    // motoboy (shopCourierRatingSummaries). Só lojista/admin.
    const courierStars = entries
      .map(review => review.courier?.stars)
      .filter(stars => Number.isInteger(stars));
    const courierIds = [...new Set(entries
      .map(review => review.courier?.courierId).filter(Boolean))];
    const courierSummaries = {};
    await Promise.all(courierIds.map(async courierId => {
      courierSummaries[courierId] = summaryView(
        await read(`shopCourierRatingSummaries/${courierId}`));
    }));
    return {
      storeUid,
      summary,
      courierSummary: {
        count: courierStars.length,
        average: courierStars.length
          ? Math.round(courierStars.reduce((sum, s) => sum + s, 0) /
              courierStars.length * 100) / 100
          : null,
      },
      reviews: entries.slice(0, limit).map(review => ({
        orderId: review.orderId, orderCode: review.orderCode,
        kind: review.kind, channel: review.channel || "link",
        at: review.createdAt || null,
        store: ownerPartView(review.store),
        courier: review.courier ? {
          ...ownerPartView(review.courier),
          courierFirstName: review.courier.courierFirstName || null,
          courierRating: courierSummaries[review.courier.courierId] ||
            { count: 0, average: null },
        } : null,
        moderation: Array.isArray(review.moderation)
          ? review.moderation.slice(-10) : [],
      })),
    };
  }

  // Moderação básica: ocultar/reexibir comentário ofensivo. A nota
  // continua na média (resumo não é tocado) e fica registrado quem
  // ocultou, quando e o motivo. Nunca apaga a avaliação.
  async function moderateReview(auth, input = {}) {
    const { storeUid, isAdmin } = await resolveStore(auth, input);
    const orderId = key(input.orderId, "Pedido");
    fail(["store", "courier"].includes(input.target),
      "Informe se é o comentário da loja ou do motoboy.",
      "invalid-argument");
    fail(typeof input.hidden === "boolean",
      "Informe se o comentário deve ficar oculto.", "invalid-argument");
    const reason = text(input.reason, 200);
    const now = clock();
    const { value } = await transact(
      `shopReviews/${storeUid}/${orderId}`, current => {
        fail(current, "Avaliação não encontrada.", "not-found");
        const part = current[input.target];
        fail(part, input.target === "courier"
          ? "Este pedido não tem avaliação do motoboy."
          : "Avaliação não encontrada.", "not-found");
        fail(part.comment,
          "Esta avaliação não tem comentário para ocultar.",
          "failed-precondition");
        if (part.commentHidden === input.hidden) return undefined;
        const next = structuredClone(current);
        next[input.target] = { ...part,
          commentHidden: input.hidden,
          hiddenBy: input.hidden ? auth.uid : null,
          hiddenAt: input.hidden ? now : null,
          hiddenReason: input.hidden ? reason : "" };
        next.moderation = [...(Array.isArray(next.moderation)
          ? next.moderation : []), {
          target: input.target, hidden: input.hidden, by: auth.uid,
          role: isAdmin ? "admin" : "store", at: now, reason,
        }].slice(-20);
        next.updatedAt = now;
        return next;
      });
    fail(value, "Avaliação não encontrada.", "not-found");
    return {
      storeUid, orderId, target: input.target,
      commentHidden: value[input.target].commentHidden === true,
      hiddenBy: value[input.target].hiddenBy || null,
      hiddenAt: value[input.target].hiddenAt || null,
      // Média intacta: ocultar comentário não mexe na nota.
      summary: await publicSummary(storeUid),
      message: input.hidden
        ? "Comentário ocultado. A nota continua contando na média."
        : "Comentário visível de novo. A nota não mudou.",
    };
  }

  return { publicSummary, publicReviews, reviewState, submitReview,
    listReviews, moderateReview, summaryView };
}

module.exports = { createShopReviews, maskComment, summaryView,
  COMMENT_MAX };
