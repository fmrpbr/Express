"use strict";
/* Central do lojista: login único (mesma conta Firebase Auth do painel
 * e do Delivery) e escolha da área. Não cria conta, não aprova nada e
 * não mexe em pedido/pagamento: só reconhece o perfil no servidor e
 * leva para a área certa, sem pedir login de novo. */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const stay = new URLSearchParams(location.search).get("ficar") === "1";

  function feedback(id, message, kind = "") {
    const box = $(id);
    if (!box) return;
    box.hidden = !message;
    box.textContent = message || "";
    box.className = `feedback ${kind}`.trim();
  }
  function show(section) {
    $("#central-loading").hidden = section !== "loading";
    $("#central-login").hidden = section !== "login";
    $("#central-areas").hidden = section !== "areas";
  }

  const config = window.EXPRESS_FIREBASE_CONFIG || {};
  const fb = window.ExpressFirebase;
  const localEmulator = config.useEmulators === true &&
    ["localhost", "127.0.0.1"].includes(location.hostname) &&
    String(config.projectId || "").startsWith("demo-express-entregas");
  if (!config.apiKey || !fb?.initializeApp ||
      (config.projectId !== "express-entregas-2-testes" && !localEmulator)) {
    show("login");
    feedback("#central-login-feedback",
      "O login não está disponível neste endereço agora. Tente de novo em instantes.", "error");
    return;
  }
  const app = fb.initializeApp(config);
  const auth = fb.getAuth(app);
  const db = fb.getDatabase(app);
  const functions = fb.getFunctions(app, "southamerica-east1");
  if (localEmulator) {
    fb.connectAuthEmulator?.(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    fb.connectDatabaseEmulator?.(db, "127.0.0.1", 9000);
    fb.connectFunctionsEmulator?.(functions, "127.0.0.1", 5001);
  }
  const authReady = fb.setPersistence && fb.browserLocalPersistence
    ? fb.setPersistence(auth, fb.browserLocalPersistence).catch(() => {})
    : Promise.resolve();
  const callShop = async (action, input) =>
    (await fb.httpsCallable(functions, "shop", { timeout: 20000 })({ action, input })).data;
  const readProfile = async (path) => {
    try { const snap = await fb.get(fb.ref(db, path)); return snap.exists() ? snap.val() : null; }
    catch { return null; }
  };


  /* Login único (Fabio, 2026-12-31): e-mail e senha, sem escolher
   * tipo. Lojista/motoboy/admin são conta Firebase; cliente é conta
   * própria do Delivery (shop/customerAccount). O sistema tenta a
   * conta Firebase e, se ela não reconhecer o perfil, a conta de
   * cliente com as mesmas credenciais, e redireciona para a área
   * certa. Sessões existentes são preservadas. */
  let pendingCredentials = null;
  let smsContext = null;
  const customerDeviceId = () => window.DeliverySession?.deviceId?.() || "";
  function saveCustomerResult(result) {
    try {
      if (result.accountToken) {
        localStorage.setItem("express-delivery-conta-cliente", result.accountToken);
      }
      if (result.expressToken) {
        localStorage.setItem("express-delivery-cliente-express", result.expressToken);
      }
      for (const store of result.stores || []) {
        localStorage.setItem("express-delivery-cliente-" + store.slug,
          store.customerToken);
      }
    } catch { /* sessão continua na vitrine */ }
  }
  async function enterAsCustomer(result) {
    saveCustomerResult(result);
    pendingCredentials = null;
    /* Cliente não usa a sessão Firebase: encerra para não misturar
     * perfis neste aparelho. */
    try { await fb.signOut(auth); } catch { /* sem sessão Firebase */ }
    location.replace("../?aba=perfil");
  }
  async function tryCustomerLogin(email, password) {
    const result = await callShop("customerAccount", {
      operation: "login", email, password,
      deviceId: customerDeviceId(), stores: [],
    });
    if (result?.requiresSms) {
      smsContext = { phone: result.phone, challenge: result.challenge };
      $("#central-login-form").hidden = true;
      $("#central-sms").hidden = false;
      feedback("#central-login-feedback", "");
      if (!window.ExpressCustomerSms) {
        feedback("#central-sms-feedback",
          "SMS indisponível agora. Confira a conexão e tente de novo.", "error");
        return true;
      }
      try {
        await window.ExpressCustomerSms.sendCode(result.phone);
        feedback("#central-sms-feedback",
          "Código enviado ao celular cadastrado.", "ok");
      } catch (error) {
        feedback("#central-sms-feedback",
          error.message || "Não foi possível enviar o código SMS.", "error");
      }
      $("#central-sms-code").focus({ preventScroll: true });
      return true;
    }
    if (result?.account) { await enterAsCustomer(result); return true; }
    return false;
  }

  async function loadAreas(user) {
    show("loading");
    const [token, store, courier, managed] = await Promise.all([
      fb.getIdTokenResult(user).catch(() => null),
      readProfile(`profiles/stores/${user.uid}`),
      readProfile(`profiles/couriers/${user.uid}`),
      readProfile(`cityManagers/${user.uid}`),
    ]);
    if (auth.currentUser?.uid !== user.uid) return;
    const admin = token?.claims?.admin === true;
    const manager = Boolean(managed && Object.values(managed).some((v) => v === true));
    let storefront = null;
    if (store && (!store.accessStatus || store.accessStatus === "approved")) {
      try { storefront = (await callShop("myStore", {}))?.storefront || null; }
      catch { storefront = null; }
    }
    if (auth.currentUser?.uid !== user.uid) return;
    const result = window.CentralLogica.areasFor({ store, courier, admin, manager, storefront });
    if (result.kind === "none" && pendingCredentials) {
      const { email, password } = pendingCredentials;
      pendingCredentials = null;
      try {
        if (await tryCustomerLogin(email, password)) return;
      } catch { /* cai nos cartões com o aviso abaixo */ }
    }
    if (result.redirect && !stay) { location.replace(result.redirect); return; }
    $("#central-who").textContent = store?.name || courier?.name || user.email || "Sua conta Express";
    $("#central-cards").innerHTML = result.cards.map((card) => `
      <a class="area" href="${esc(card.href)}">
        <h2>${esc(card.title)}</h2>
        <p>${esc(card.desc)}</p>
        <span class="status">${esc(card.status)}</span>
        <span class="cta">${esc(card.cta)}</span>
      </a>`).join("");
    const allLinks = $("#central-all-links");
    if (allLinks && window.CentralLogica.linksFor) {
      allLinks.innerHTML = "<h2>Todos os links</h2>" +
        window.CentralLogica.linksFor({ storefront, admin }).map((group) => `
        <h3>${esc(group.title)}</h3>
        <ul>${group.links.map((item) => `
          <li><a href="${esc(item.href)}"${item.external
            ? ' target="_blank" rel="noopener noreferrer"' : ""}>${esc(item.label)}${item.external
            ? '<span class="out" aria-hidden="true">↗</span>' : ""}</a></li>`).join("")}
        </ul>`).join("");
      allLinks.hidden = false;
    }
    feedback("#central-areas-feedback", result.kind === "none"
      ? "Esta conta ainda não tem cadastro de cliente, lojista nem motoboy. Complete o cadastro ou fale com a Express."
      : "", result.kind === "none" ? "error" : "");
    show("areas");
  }

  $("#central-toggle-password").addEventListener("click", () => {
    const input = $("#central-password");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    const btn = $("#central-toggle-password");
    btn.setAttribute("aria-pressed", String(show));
    btn.setAttribute("aria-label", show ? "Ocultar senha" : "Mostrar senha");
    input.focus({ preventScroll: true });
  });
  $("#central-login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = $("#central-email").value.trim();
    const password = $("#central-password").value;
    if (!email || !password) {
      feedback("#central-login-feedback", "Informe o e-mail e a senha da sua conta Express.", "error");
      return;
    }
    const submit = $("#central-login-submit");
    submit.disabled = true; submit.textContent = "Entrando…";
    feedback("#central-login-feedback", "");
    try {
      await authReady;
      pendingCredentials = { email, password };
      try {
        await fb.signInWithEmailAndPassword(auth, email, password);
      } catch (firebaseError) {
        /* Não é conta Firebase (ou senha de outra conta): tenta a
         * conta de cliente do Delivery com as mesmas credenciais. */
        let customerError = null;
        try {
          if (await tryCustomerLogin(email, password)) {
            $("#central-password").value = "";
            pendingCredentials = null;
            return;
          }
        } catch (error) { customerError = error; }
        pendingCredentials = null;
        const locked = /Muitas tentativas/.test(customerError?.message || "");
        feedback("#central-login-feedback", locked
          ? customerError.message
          : window.CentralLogica.authErrorMessage(firebaseError), "error");
        return;
      }
      $("#central-password").value = "";
    } finally {
      submit.disabled = false; submit.innerHTML = 'Entrar <span aria-hidden="true">→</span>';
    }
  });
  $("#central-sms-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!smsContext || !window.ExpressCustomerSms) return;
    const submit = $("#central-sms-submit");
    submit.disabled = true; submit.textContent = "Confirmando…";
    try {
      const result = await window.ExpressCustomerSms.confirmCode(
        $("#central-sms-code").value, {
          operation: "confirmSmsLogin", phone: smsContext.phone,
          challenge: smsContext.challenge,
          deviceId: customerDeviceId(), stores: [],
        });
      smsContext = null;
      await enterAsCustomer(result);
    } catch (error) {
      feedback("#central-sms-feedback",
        error.message || "Código não confirmado. Confira e tente de novo.", "error");
      submit.disabled = false; submit.textContent = "Confirmar e entrar";
    }
  });
  $("#central-sms-resend").addEventListener("click", async () => {
    if (!smsContext || !window.ExpressCustomerSms) return;
    try {
      await window.ExpressCustomerSms.sendCode(smsContext.phone);
      feedback("#central-sms-feedback",
        "Novo código enviado ao celular cadastrado.", "ok");
    } catch (error) {
      feedback("#central-sms-feedback",
        error.message || "Não foi possível reenviar o código.", "error");
    }
  });
  $("#central-open-recovery").addEventListener("click", () => {
    $("#central-login-form").hidden = true;
    $("#central-recovery").hidden = false;
    $("#central-recovery-email").value = $("#central-email").value.trim();
    $("#central-password").value = "";
    $("#central-recovery-email").focus({ preventScroll: true });
  });
  $("#central-recovery-back").addEventListener("click", () => {
    $("#central-recovery").hidden = true;
    $("#central-login-form").hidden = false;
    $("#central-email").focus({ preventScroll: true });
  });
  $("#central-recovery-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = $("#central-recovery-email").value.trim();
    if (!email) {
      feedback("#central-recovery-feedback", "Informe o e-mail da conta.", "error");
      return;
    }
    const submit = $("#central-recovery-submit");
    submit.disabled = true; submit.textContent = "Enviando…";
    try {
      await authReady;
      await fb.sendPasswordResetEmail(auth, email);
    } catch (error) {
      if (!/user-not-found|invalid-email/.test(error?.code || "")) {
        feedback("#central-recovery-feedback", window.CentralLogica.authErrorMessage(error), "error");
        submit.disabled = false; submit.textContent = "Enviar link de recuperação";
        return;
      }
    }
    feedback("#central-recovery-feedback",
      "Se essa conta estiver cadastrada, você receberá um e-mail com o link para definir uma nova senha. Confira também o spam.", "ok");
    submit.disabled = false; submit.textContent = "Reenviar link";
  });
  $("#central-signout").addEventListener("click", async () => {
    try { await fb.signOut(auth); } catch { /* sessão já encerrada */ }
  });

  let checked = false;
  setTimeout(() => { if (!checked) show("login"); }, 8000);
  authReady.then(() => fb.onAuthStateChanged(auth, (user) => {
    checked = true;
    if (user) loadAreas(user).catch(() => {
      show("areas");
      feedback("#central-areas-feedback",
        "Não foi possível reconhecer sua conta agora. Confira a conexão e atualize a página.", "error");
    });
    else show("login");
  }));
})();
