"use strict";
/* Loja própria — lógica de modo (demonstração x loja real), sem DOM e sem
 * rede, para poder ser testada em Node (loja-modo.test.cjs) e reusada pela
 * página. Contrato do backend: docs/LOJA-PROPRIA-BACKEND.md (PR #23),
 * Function callable `shop` com { action, input }. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LojaModo = api;
})(typeof self !== "undefined" ? self : this, function () {
  // Mesmo formato aceito pelo backend (validSlug em functions/shop.js).
  const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/;
  const RESERVED = new Set(["loja", "cadastro", "download", "rastreio", "admin", "api"]);

  function normalizeSlug(value) {
    const slug = String(value || "").trim().toLowerCase();
    return SLUG_RE.test(slug) && !RESERVED.has(slug) ? slug : null;
  }

  /* Slug da loja real, nesta ordem:
   * 1. ?loja=<slug> (forma que funciona sem rewrite novo de hosting);
   * 2. /loja/<slug> no caminho (só chega aqui se o hosting entregar esta
   *    página nesse caminho — hoje exigiria rewrite /loja/**, que NÃO é
   *    criado neste PR para não tocar nos rewrites existentes).
   * Sem slug válido => null => página é a demonstração identificada. */
  function slugFromUrl(search, pathname) {
    try {
      const fromQuery = new URLSearchParams(search || "").get("loja");
      if (fromQuery) return normalizeSlug(fromQuery);
    } catch { /* query malformada: cai para o caminho/demonstração */ }
    const parts = String(pathname || "").split("/").filter(Boolean);
    const i = parts.lastIndexOf("loja");
    if (i >= 0 && parts[i + 1]) {
      try { return normalizeSlug(decodeURIComponent(parts[i + 1])); }
      catch { return null; }
    }
    return null;
  }

  /* O que fazer quando getStorefront falha: nunca fingir loja real.
   * Volta para a demonstração identificada, com aviso do motivo. */
  function fallbackNotice(error) {
    const code = String(error?.code || "");
    if (code === "functions/not-found" || code === "functions/invalid-argument") {
      return "Não encontramos uma loja ativa neste endereço. Você está vendo a demonstração da loja própria — nada aqui é uma loja real.";
    }
    if (code === "functions/unimplemented" || code === "functions/unavailable" ||
        code === "functions/deadline-exceeded" || code === "functions/internal") {
      return "A loja real ainda não está disponível neste endereço (serviço não publicado ou fora do ar). Você está vendo a demonstração — nenhum pedido real é feito aqui.";
    }
    return "Não foi possível carregar a loja real agora. Você está vendo a demonstração — nenhum pedido real é feito aqui.";
  }

  function acceptingLabel(store) {
    if (!store) return "Indisponível";
    if (store.paused) return "Loja pausada";
    if (!store.openNow) return "Loja fechada";
    if (!store.pixConfigured) return "Pix não configurado";
    if (!Array.isArray(store.areas) || store.areas.length === 0) return "Sem área de entrega";
    return "Aberta agora";
  }

  /* Catálogo do servidor -> formato que a página já renderiza.
   * Preço exibido é prévia; quem precifica o pedido é o servidor. */
  function mapCatalog(store) {
    const catName = new Map((store?.categories || []).map((c) => [String(c.id), c.name]));
    return (store?.products || []).map((p) => ({
      id: String(p.id),
      cat: catName.get(String(p.categoryId)) || "Cardápio",
      name: String(p.name || ""),
      desc: String(p.description || ""),
      price: (Number(p.priceCents) || 0) / 100,
      available: p.available !== false,
      photoUrl: /^https:\/\//.test(p.photoUrl || "") ? p.photoUrl : "",
      hue: 210,
      initials: String(p.name || "LO").slice(0, 2).toUpperCase(),
      // Grupos de montagem (açaí: tamanho/cobertura/frutas/complementos).
      optionGroups: (Array.isArray(p.optionGroups) ? p.optionGroups : []).map((g) => ({
        id: String(g.id), name: String(g.name || ""),
        min: Number(g.min) || 0, max: Number(g.max) || 1,
        options: (Array.isArray(g.options) ? g.options : []).map((o) => ({
          id: String(o.id), name: String(o.name || ""),
          price: (Number(o.priceCents) || 0) / 100,
          available: o.available !== false,
        })),
      })),
    }));
  }

  /* Payload de createOrder conforme o contrato. Nenhum preço vai daqui:
   * só productId/qty/escolhas; itens, adicionais, taxa e total são
   * recalculados no servidor. A sacola é uma lista de linhas (o mesmo
   * produto pode entrar em montagens diferentes); Map antigo também é
   * aceito por compatibilidade. */
  function buildCreateOrderInput({ slug, requestId, cart, form }) {
    const lines = Array.isArray(cart)
      ? cart.map((line) => ({
          productId: String(line.productId), qty: line.qty,
          ...(line.note ? { note: String(line.note) } : {}),
          ...(Array.isArray(line.options) && line.options.length
            ? { options: line.options.map((o) => ({
                groupId: String(o.groupId), optionId: String(o.optionId) })) }
            : {}),
        }))
      : [...cart.entries()].map(([productId, qty]) => ({ productId: String(productId), qty }));
    return {
      slug,
      requestId,
      items: lines,
      customer: {
        name: form.nome.trim(),
        phone: form.telefone.replace(/\D/g, ""),
        street: form.rua.trim(),
        number: form.numero.trim(),
        complement: (form.complemento || "").trim(),
        reference: (form.referencia || "").trim(),
      },
      neighborhood: form.bairroNome.trim(),
      selectedZone: form.zona,
      notes: (form.observacao || "").trim(),
    };
  }

  /* requestId idempotente: retry do MESMO payload reusa o id (o servidor
   * devolve o mesmo pedido); payload diferente ganha id novo. */
  function requestIdFor(payloadSansId, previous, generate) {
    const fingerprint = JSON.stringify(payloadSansId);
    if (previous && previous.fingerprint === fingerprint) return previous;
    return { fingerprint, requestId: generate() };
  }

  /* Estado do pedido (servidor) -> passo da linha do tempo da página
   * (0 recebido, 1 Pix confirmado, 2 preparo, 3 saiu, 4 entregue). */
  function statusStep(order) {
    if (!order) return 0;
    if (order.delivery?.done) return 4;
    switch (order.status) {
      case "awaiting_payment":
      case "awaiting_confirmation": return 0;
      case "confirmed": return 1;
      case "preparing":
      case "ready": return 2;
      case "dispatched": return 3;
      default: return 0; // rejected/expired: mensagem do servidor explica
    }
  }

  function isTerminal(order) {
    return Boolean(order) && (order.delivery?.done ||
      order.status === "rejected" || order.status === "expired");
  }

  function hoursSummary(hours) {
    if (!hours || !Object.keys(hours).length) return "";
    const days = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
    const parts = [];
    for (let d = 0; d <= 6; d += 1) {
      const r = hours[String(d)] || hours[d];
      if (r?.open && r?.close) parts.push(`${days[d]} ${r.open}–${r.close}`);
    }
    return parts.join(" · ");
  }

  return {
    normalizeSlug, slugFromUrl, fallbackNotice, acceptingLabel,
    mapCatalog, buildCreateOrderInput, requestIdFor, statusStep,
    isTerminal, hoursSummary,
  };
});
