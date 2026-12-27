"use strict";
/* Central do lojista (Fabio, 2026-12-26): uma conta só, duas áreas.
 * Lógica pura, sem DOM/rede, testável em Node. Não decide aprovação,
 * pagamento nem pedido: só descreve os cartões a partir do perfil que
 * o servidor já reconheceu. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CentralLogica = api;
})(typeof self !== "undefined" ? self : this, function () {
  const approved = (profile) => Boolean(profile) &&
    (!profile.accessStatus || profile.accessStatus === "approved");
  const statusLabel = (profile) => !profile ? ""
    : profile.accessStatus === "blocked" ? "Conta bloqueada — fale com a Express"
    : approved(profile) ? "Ativo"
    : "Aguardando aprovação da Express";

  /* entrada: { store, courier, admin, manager, storefront }
   * store/courier: perfil ou null; storefront: loja Delivery ou null
   * (null também quando ainda não montou). */
  function areasFor(input = {}) {
    const { store = null, courier = null, admin = false,
      manager = false, storefront = null } = input;
    if (admin || manager) {
      return { kind: "admin", redirect: null, cards: [
        { id: "entregas", title: "Express Entregas",
          desc: "Painel de corridas, motoboys, lojas e tarifas.",
          status: admin ? "Administrador" : "Gestor da cidade",
          href: "../entregas/", cta: "Abrir o Entregas" },
        { id: "delivery", title: "Express Delivery",
          desc: "Lojas próprias, aprovações, pedidos e cardápios.",
          status: admin ? "Administrador" : "Gestor da cidade",
          href: "../loja/", cta: "Abrir o Delivery" },
      ] };
    }
    if (store) {
      const storeApproved = approved(store);
      const sfStatus = storefront?.approvalStatus || null;
      const delivery = !storeApproved
        ? { status: "Disponível após a aprovação da conta",
            cta: "Ver o Delivery", href: "../loja/" }
        : !storefront
          ? { status: "Ainda não ativado nesta conta",
              cta: "Ativar minha loja", href: "../loja/" }
          : sfStatus === "blocked"
            ? { status: "Loja própria bloqueada — fale com a Express",
                cta: "Abrir o Delivery", href: "../loja/" }
            : sfStatus && sfStatus !== "approved"
              ? { status: "Loja própria aguardando aprovação",
                  cta: "Abrir o Delivery", href: "../loja/" }
              : { status: "Ativo", cta: "Abrir o Delivery", href: "../loja/" };
      return { kind: "store", redirect: null, cards: [
        { id: "entregas", title: "Express Entregas",
          desc: "Pedir motoboy, acompanhar corridas e ver tarifas.",
          status: statusLabel(store), href: "../entregas/", cta: "Abrir o Entregas" },
        { id: "delivery", title: "Express Delivery",
          desc: "Pedidos da sua loja, cardápio, clientes e pagamentos.",
          ...delivery },
      ] };
    }
    if (courier) {
      /* Motoboy entra pela mesma porta e cai direto na área dele. */
      return { kind: "courier", redirect: "../entregas/", cards: [
        { id: "motoboy", title: "Área do motoboy",
          desc: "Corridas disponíveis, aceite e ganhos.",
          status: statusLabel(courier), href: "../entregas/", cta: "Abrir minha área" },
      ] };
    }
    return { kind: "none", redirect: null, cards: [] };
  }

  function authErrorMessage(error) {
    const code = String(error?.code || "").replace(/^auth\//, "");
    if (["invalid-credential", "wrong-password", "user-not-found",
      "invalid-login-credentials"].includes(code)) {
      return "E-mail ou senha incorretos. Use a mesma conta do Express.";
    }
    if (code === "invalid-email") return "Confira o e-mail informado.";
    if (code === "user-disabled") return "Esta conta está desativada. Fale com o suporte da Express.";
    if (code === "too-many-requests") return "Muitas tentativas. Aguarde alguns minutos e tente de novo, ou recupere a senha.";
    if (code === "network-request-failed") return "Sem conexão agora. Confira a internet e tente de novo.";
    return "Não foi possível entrar agora. Confira a conexão e tente de novo.";
  }

  return { areasFor, authErrorMessage };
});
