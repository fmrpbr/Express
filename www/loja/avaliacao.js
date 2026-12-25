"use strict";
/* Avaliação pós-entrega/retirada — interface compartilhada pela
 * página da loja (acompanhamento + comentários públicos), vitrine/
 * Meu perfil, chat da loja e dashboard do lojista/admin.
 * Lógica pura testável em Node (avaliacao.test.cjs); montagem DOM
 * só no navegador. Nota exibida é sempre a do servidor (avaliações
 * reais): loja sem avaliação não ganha estrela inventada, e nota de
 * motoboy nunca aparece em tela pública. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LojaAvaliacao = api;
})(typeof self !== "undefined" ? self : this, function () {
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const avgText = (average) => Number(average).toFixed(1).replace(".", ",");

  const starSvg = (filled) =>
    `<svg class="rv-star${filled ? " on" : ""}" viewBox="0 0 24 24" ` +
    `aria-hidden="true"><path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7` +
    `-5.2 2.7 1-5.8L3.6 9.7l5.8-.8Z"/></svg>`;
  const starsHtml = (stars, label) =>
    `<span class="rv-stars" role="img" aria-label="${esc(label || `${stars} de 5 estrelas`)}">` +
    [1, 2, 3, 4, 5].map((n) => starSvg(n <= Math.round(stars))).join("") +
    "</span>";

  /* "4,8 · 12 avaliações" só com avaliação real; senão null. */
  function ratingText(rating) {
    if (!rating || !rating.count || rating.average == null) return null;
    return `${avgText(rating.average)} · ${rating.count} ` +
      (rating.count === 1 ? "avaliação" : "avaliações");
  }
  function ratingLineHtml(rating, emptyText) {
    const text = ratingText(rating);
    if (!text) {
      return emptyText ? `<span class="rv-empty">${esc(emptyText)}</span>` : "";
    }
    return `<span class="rv-rating">${starSvg(true)}` +
      `<strong>${esc(text)}</strong></span>`;
  }

  function distributionHtml(summary) {
    if (!summary?.count) {
      return '<p class="fine">Sem avaliações ainda. Quando um cliente ' +
        "avaliar um pedido entregue ou retirado, a média aparece aqui " +
        "e na página da loja.</p>";
    }
    const rows = [5, 4, 3, 2, 1].map((stars) => {
      const count = Number(summary.distribution?.[String(stars)]) || 0;
      const pct = Math.round(count / summary.count * 100);
      return `<div class="rv-dist-row"><span>${stars} ${starSvg(true)}</span>` +
        `<span class="rv-dist-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>` +
        `<small>${count} (${pct}%)</small></div>`;
    }).join("");
    return `<div class="rv-summary">${starsHtml(summary.average)}` +
      `<strong>${esc(ratingText(summary))}</strong></div>` +
      `<div class="rv-dist">${rows}</div>`;
  }

  /* Comentários públicos da página da loja (servidor já mascara
   * telefone/e-mail e omite ocultados; sem nome do cliente). */
  function publicCommentsHtml(rating, recentReviews) {
    const list = Array.isArray(recentReviews) ? recentReviews : [];
    if (!rating?.count && !list.length) return "";
    const items = list.map((review) =>
      `<li>${starsHtml(review.stars)}<p>${esc(review.comment)}</p></li>`).join("");
    return `<h2>Avaliações de clientes</h2>` +
      (ratingText(rating)
        ? `<p class="rv-public-avg">${starSvg(true)} <strong>${esc(ratingText(rating))}</strong></p>`
        : "") +
      (items ? `<ul class="rv-comments">${items}</ul>` : "");
  }

  function starPickerHtml(target, label) {
    return `<fieldset class="rv-picker"><legend>${esc(label)}</legend>` +
      `<div class="rv-picker-row" role="radiogroup" aria-label="${esc(label)}">` +
      [1, 2, 3, 4, 5].map((n) =>
        `<button type="button" class="rv-pick" data-rv-star="${target}" ` +
        `data-value="${n}" role="radio" aria-checked="false" ` +
        `aria-label="${n} ${n === 1 ? "estrela" : "estrelas"}">${starSvg(false)}</button>`
      ).join("") + "</div></fieldset>";
  }

  function formHtml(state, storeName) {
    const courier = state?.hasCourier;
    return `<div class="rv-box"><h3>Como foi seu pedido?</h3>` +
      `<p class="fine">Avalie ${esc(storeName || "a loja")}` +
      (courier ? " e o motoboy" : "") +
      ". É uma única vez e não dá para alterar depois.</p>" +
      starPickerHtml("store", `Nota da loja${storeName ? ` (${storeName})` : ""}`) +
      `<label class="rv-comment">Comentário sobre a loja (opcional)` +
      `<textarea data-rv-comment="store" maxlength="500" rows="2" ` +
      `placeholder="Ex.: chegou quentinho e no prazo"></textarea></label>` +
      (courier
        ? starPickerHtml("courier",
            `Nota do motoboy${state.courierFirstName ? ` (${state.courierFirstName})` : ""}`) +
          `<label class="rv-comment">Comentário sobre o motoboy (opcional)` +
          `<textarea data-rv-comment="courier" maxlength="500" rows="2" ` +
          `placeholder="Ex.: educado e rápido"></textarea></label>`
        : "") +
      `<p class="fine">Não coloque telefone nem endereço no comentário. ` +
      `A nota do motoboy é interna: só a loja e a Express veem.</p>` +
      `<p class="rv-error" data-rv-error role="alert" hidden></p>` +
      `<button type="button" class="btn-primary wide" data-rv-submit>` +
      `Enviar avaliação</button></div>`;
  }

  function submittedHtml(state) {
    const part = (label, value) => value
      ? `<p>${esc(label)}: ${starsHtml(value.stars)}` +
        (value.comment && !value.commentHidden
          ? ` <span class="rv-own-comment">“${esc(value.comment)}”</span>` : "") +
        "</p>"
      : "";
    return `<div class="rv-box rv-done"><h3>Obrigado pela avaliação!</h3>` +
      part("Loja", state?.store) + part("Motoboy", state?.courier) +
      `<p class="fine">Avaliação registrada uma única vez para este pedido.</p></div>`;
  }

  function validate(state, values) {
    const storeStars = Number(values?.storeStars) || 0;
    if (!Number.isInteger(storeStars) || storeStars < 1 || storeStars > 5) {
      return { ok: false, message: "Toque nas estrelas para dar a nota da loja." };
    }
    const input = { storeStars,
      storeComment: String(values?.storeComment || "").trim().slice(0, 500) };
    if (state?.hasCourier) {
      const courierStars = Number(values?.courierStars) || 0;
      if (!Number.isInteger(courierStars) || courierStars < 1 || courierStars > 5) {
        return { ok: false, message: "Toque nas estrelas para dar a nota do motoboy." };
      }
      input.courierStars = courierStars;
      input.courierComment =
        String(values?.courierComment || "").trim().slice(0, 500);
    }
    return { ok: true, input };
  }

  const fmtDay = (ms) => {
    if (!ms) return "";
    try {
      return new Intl.DateTimeFormat("pt-BR",
        { day: "2-digit", month: "2-digit", year: "numeric" })
        .format(new Date(ms));
    } catch { return ""; }
  };

  function reviewCardHtml(review) {
    const part = (label, value, target) => {
      if (!value) return "";
      const hidden = value.commentHidden === true;
      const moderation = value.comment
        ? `<button type="button" class="btn-ghost rv-mod" ` +
          `data-rv-moderate="${esc(review.orderId)}" data-target="${target}" ` +
          `data-hidden="${hidden ? "false" : "true"}">` +
          `${hidden ? "Reexibir comentário" : "Ocultar comentário"}</button>`
        : "";
      return `<div class="rv-part"><span class="rv-part-label">${esc(label)}</span>` +
        starsHtml(value.stars) +
        (value.comment
          ? (hidden
            ? `<p class="rv-hidden-note">Comentário ocultado` +
              `${value.hiddenAt ? ` em ${esc(fmtDay(value.hiddenAt))}` : ""}` +
              `${value.hiddenReason ? ` · motivo: ${esc(value.hiddenReason)}` : ""}. ` +
              `A nota continua na média.</p>` +
              `<p class="rv-comment-text rv-is-hidden">“${esc(value.comment)}”</p>`
            : `<p class="rv-comment-text">“${esc(value.comment)}”</p>`)
          : '<p class="fine">Sem comentário.</p>') +
        moderation + "</div>";
    };
    const courierLabel = review.courier
      ? `Motoboy${review.courier.courierFirstName
          ? ` ${review.courier.courierFirstName}` : ""}` +
        (review.courier.courierRating?.count
          ? ` · média interna ${esc(ratingText(review.courier.courierRating))}`
          : "")
      : "";
    return `<article class="rv-card"><div class="rv-card-head">` +
      `<strong>Pedido ${esc(review.orderCode || "")}</strong>` +
      `<small>${esc(review.kind === "pickup" ? "Retirada" : "Entrega")}` +
      `${review.at ? ` · ${esc(fmtDay(review.at))}` : ""}</small></div>` +
      part("Loja", review.store, "store") +
      part(courierLabel, review.courier, "courier") +
      "</article>";
  }

  function dashboardHtml(data) {
    const summary = data?.summary || { count: 0, average: null };
    const courier = data?.courierSummary;
    const courierLine = courier?.count
      ? `<p class="fine">Motoboys (nota interna dos clientes nesta loja): ` +
        `<strong>${esc(ratingText(courier))}</strong>. Não aparece na ` +
        `vitrine nem na página pública.</p>`
      : "";
    const list = (data?.reviews || []).map(reviewCardHtml).join("");
    return `<div class="panel rv-panel"><div class="panel-head">` +
      `<h2>Avaliações dos clientes</h2></div>` +
      distributionHtml(summary) + courierLine +
      (list || (summary.count
        ? '<p class="fine">Nenhuma avaliação listada agora.</p>' : "")) +
      `<p class="fine">Ocultar um comentário ofensivo não apaga a nota: ` +
      `ela continua na média e fica registrado quem ocultou.</p></div>`;
  }

  /* ---------- Montagem no navegador ---------- */
  function mountTrack(el, order, deps = {}) {
    if (!el || typeof document === "undefined") return;
    const state = order?.review;
    if (!state || (!state.canReview && !state.submitted)) {
      el.innerHTML = ""; el.hidden = true;
      delete el.dataset.rvCode;
      return;
    }
    el.hidden = false;
    if (state.submitted) {
      el.innerHTML = submittedHtml(state);
      el.dataset.rvCode = order.code || "";
      return;
    }
    // Polling de status não apaga o que o cliente já tocou/escreveu.
    if (el.dataset.rvCode === (order.code || "") &&
        el.querySelector("[data-rv-submit]")) return;
    el.dataset.rvCode = order.code || "";
    el.innerHTML = formHtml(state, order.storeName);
    const picked = { store: 0, courier: 0 };
    el.querySelectorAll("[data-rv-star]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.rvStar;
        picked[target] = Number(btn.dataset.value);
        el.querySelectorAll(`[data-rv-star="${target}"]`).forEach((other) => {
          const on = Number(other.dataset.value) <= picked[target];
          other.innerHTML = starSvg(on);
          other.setAttribute("aria-checked",
            String(Number(other.dataset.value) === picked[target]));
          other.classList.toggle("on", on);
        });
      });
    });
    el.querySelector("[data-rv-submit]").addEventListener("click", async (event) => {
      const btn = event.currentTarget;
      const errorEl = el.querySelector("[data-rv-error]");
      const comment = (target) =>
        el.querySelector(`[data-rv-comment="${target}"]`)?.value || "";
      const check = validate(state, {
        storeStars: picked.store, storeComment: comment("store"),
        courierStars: picked.courier, courierComment: comment("courier"),
      });
      if (!check.ok) {
        errorEl.textContent = check.message; errorEl.hidden = false;
        return;
      }
      errorEl.hidden = true;
      btn.disabled = true; btn.textContent = "Enviando…";
      try {
        const result = await deps.callShop("submitReview", {
          code: deps.code, phone: deps.phone,
          channel: deps.channel || "link", ...check.input,
        });
        el.innerHTML = submittedHtml(result.review || {
          store: { stars: check.input.storeStars,
            comment: check.input.storeComment },
          courier: check.input.courierStars
            ? { stars: check.input.courierStars,
                comment: check.input.courierComment } : null,
        });
        deps.toast?.(result.message || "Obrigado pela avaliação!");
        deps.onSubmitted?.(result);
      } catch (error) {
        errorEl.textContent = error?.message ||
          "Não foi possível enviar agora. Tente de novo.";
        errorEl.hidden = false;
        btn.disabled = false; btn.textContent = "Enviar avaliação";
      }
    });
  }

  // Cache curto por loja: Relatórios/Aprovações re-renderizam no
  // polling do dashboard e não devem refazer a busca nem piscar a
  // lista que o lojista está lendo. Moderação força a atualização.
  const dashboardCache = new Map();
  function mountDashboard(el, deps = {}) {
    if (!el || typeof document === "undefined") return;
    el._rvDeps = deps;
    const cacheKey = deps.demo ? "demo" : (deps.storeUid || "own");
    if (deps.demo) {
      el.innerHTML = `<div class="panel rv-panel"><div class="panel-head">` +
        `<h2>Avaliações dos clientes</h2></div>` +
        `<p class="fine">Na loja real, aqui aparecem a média, a ` +
        `distribuição das estrelas e os comentários dos pedidos ` +
        `entregues ou retirados. Demonstração sem nota inventada.</p></div>`;
      return;
    }
    if (!el.dataset.rvBound) {
      el.dataset.rvBound = "1";
      el.addEventListener("click", async (event) => {
        const btn = event.target.closest("[data-rv-moderate]");
        if (!btn) return;
        const current = el._rvDeps || {};
        const hidden = btn.dataset.hidden === "true";
        const ask = hidden
          ? "Ocultar este comentário? A nota continua contando na média."
          : "Reexibir este comentário na página da loja?";
        if (typeof window !== "undefined" && !window.confirm(ask)) return;
        let reason = "";
        if (hidden && typeof window !== "undefined") {
          reason = window.prompt(
            "Motivo (fica registrado para a loja e a Express):",
            "Comentário ofensivo") || "";
        }
        btn.disabled = true;
        try {
          const result = await current.callShop("moderateReview", {
            ...(current.storeUid ? { storeUid: current.storeUid } : {}),
            orderId: btn.dataset.rvModerate,
            target: btn.dataset.target, hidden, reason,
          });
          current.toast?.(result.message || "Moderação registrada.");
          mountDashboard(el, { ...current, force: true });
        } catch (error) {
          current.toast?.(error?.message ||
            "Não foi possível moderar agora.");
          btn.disabled = false;
        }
      });
    }
    const cached = dashboardCache.get(cacheKey);
    if (cached && !deps.force && Date.now() - cached.at < 60000) {
      el.innerHTML = cached.html;
      return;
    }
    if (!cached) {
      el.innerHTML = `<div class="panel rv-panel"><div class="panel-head">` +
        `<h2>Avaliações dos clientes</h2></div>` +
        `<p class="fine">Buscando avaliações…</p></div>`;
    } else {
      el.innerHTML = cached.html;
    }
    deps.callShop("listReviews",
      deps.storeUid ? { storeUid: deps.storeUid } : {})
      .then((data) => {
        const html = dashboardHtml(data);
        dashboardCache.set(cacheKey, { html, at: Date.now() });
        el.innerHTML = html;
      })
      .catch((error) => {
        if (cached) return;
        el.innerHTML = `<div class="panel rv-panel"><div class="panel-head">` +
          `<h2>Avaliações dos clientes</h2></div>` +
          `<p class="fine">${esc(error?.message ||
            "Avaliações indisponíveis agora. Tente de novo em instantes.")}</p></div>`;
      });
  }

  return { esc, starSvg, starsHtml, ratingText, ratingLineHtml,
    distributionHtml, publicCommentsHtml, formHtml, submittedHtml,
    validate, dashboardHtml, mountTrack, mountDashboard };
});
