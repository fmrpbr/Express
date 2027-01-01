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
    location.replace("../?aba=pedidos");
  }
  async function tryCustomerLogin(email, password) {
    const result = await callShop("customerAccount", {
      operation: "login", email, password,
      deviceId: customerDeviceId(), stores: [],
    });
    if (result?.requiresSms) {
      smsContext = { phone: result.phone, input: {
        operation: "confirmSmsLogin", phone: result.phone,
        challenge: result.challenge,
        deviceId: customerDeviceId(), stores: [],
      } };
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
        $("#central-sms-code").value, smsContext.input);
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
  /* Criar conta de cliente na propria tela de login unico, sem
   * formulario duplicado na aba Perfil (Fabio, 2027-01-01). */

  /* Endereço no cadastro (Fabio, 2027-01-01): CEP primeiro + GPS,
   * mesmo fluxo do checkout; coordenada nunca é guardada. */
  const regField = (id) => $(`#central-register-${id}`);
  const cepStatus = (message) => {
    const box = $("#central-register-cep-status");
    if (!box) return;
    box.hidden = !message;
    box.textContent = message || "";
    box.className = "feedback ok";
  };
  function applyRegisterSuggestion(suggestion) {
    if (!suggestion) return;
    if (suggestion.street) regField("street").value = suggestion.street;
    if (suggestion.number) regField("number").value = suggestion.number;
    if (suggestion.neighborhood)
      regField("neighborhood").value = suggestion.neighborhood;
  }
  async function lookupRegisterCep(digits) {
    cepStatus("Buscando seu CEP…");
    try {
      const response = await fetch(`https://viacep.com.br/ws/${digits}/json/`,
        { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("cep");
      const suggestion = window.LojaModo?.cepSuggestionFromViaCep(
        await response.json());
      if (!suggestion) throw new Error("cep-nao-encontrado");
      applyRegisterSuggestion(suggestion);
      cepStatus(`${suggestion.display}. Confira rua e bairro e complete o número.` +
        (suggestion.city && !/aracruz/i.test(suggestion.city)
          ? " Este CEP não é de Aracruz — confira antes de continuar." : ""));
      regField("number").focus({ preventScroll: true });
    } catch {
      cepStatus("Não encontrei esse CEP. Use sua localização ou preencha rua, número e bairro — funciona igual.");
    }
  }
  regField("cep")?.addEventListener("input", (event) => {
    const digits = event.target.value.replace(/\D/g, "").slice(0, 8);
    event.target.value = digits.length > 5
      ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
    if (digits.length === 8) lookupRegisterCep(digits);
  });
  $("#central-register-gps")?.addEventListener("click", async () => {
    if (!navigator.geolocation) {
      cepStatus("Localização indisponível neste aparelho. Preencha pelo CEP ou manualmente — funciona igual.");
      return;
    }
    cepStatus("Pedindo sua localização… você pode negar e preencher manualmente.");
    let position;
    try {
      position = await new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject,
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }));
    } catch (error) {
      cepStatus(error?.code === 1
        ? "Você negou a localização — sem problema. Preencha pelo CEP ou manualmente."
        : "Não consegui obter sua localização agora. Preencha pelo CEP ou manualmente.");
      return;
    }
    try {
      const { latitude, longitude } = position.coords;
      const response = await fetch(
        "https://nominatim.openstreetmap.org/reverse?format=jsonv2" +
        `&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}` +
        "&zoom=18&addressdetails=1", { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("reverse");
      const suggestion = window.LojaModo?.gpsSuggestionFromNominatim(
        await response.json());
      if (!suggestion) throw new Error("sem sugestão");
      applyRegisterSuggestion(suggestion);
      cepStatus(`Sugestão pela sua localização: ${suggestion.display || "bairro identificado"} (© OpenStreetMap). Confira e corrija rua, número e bairro — o GPS pode errar. A coordenada não foi guardada.`);
      if (!suggestion.number) regField("number").focus({ preventScroll: true });
    } catch {
      cepStatus("Obtive a localização, mas não consegui transformar em rua/bairro agora. Preencha manualmente — a coordenada não foi guardada.");
    }
  });
  const bairros = $("#central-bairros-aracruz");
  if (bairros && window.LojaModo?.ARACRUZ_NEIGHBORHOODS) {
    bairros.innerHTML = window.LojaModo.ARACRUZ_NEIGHBORHOODS
      .map((n) => `<option value="${esc(n)}">`).join("");
  }

  /* Cadastro em etapas (Fabio, 2027-01-01): 1 dados da conta,
   * 2 endereço, 3 confirmação e aceite — sem formulário gigante. */
  let registerStep = 1;
  const registerStepNames = ["Dados da conta", "Endereço", "Confirmação"];
  function registerAddress() {
    return {
      label: "Casa", isPrimary: true,
      cep: regField("cep").value.trim(),
      street: regField("street").value.trim(),
      number: regField("number").value.trim(),
      neighborhood: regField("neighborhood").value.trim(),
      complement: regField("complement").value.trim(),
      reference: regField("reference").value.trim(),
    };
  }
  function validateRegisterStep(step) {
    feedback("#central-register-feedback", "");
    if (step === 1) {
      const name = regField("name").value.trim();
      const email = regField("email").value.trim();
      const phone = regField("phone").value.replace(/\D/g, "")
        .replace(/^55(?=\d{10,11}$)/, "");
      const password = regField("password").value;
      if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
          phone.length < 10 || password.length < 8) {
        feedback("#central-register-feedback",
          "Confira nome, e-mail, WhatsApp com DDD e senha de pelo menos 8 caracteres.", "error");
        return false;
      }
      if (password !== regField("password-confirm").value) {
        feedback("#central-register-feedback", "As senhas não conferem.", "error");
        regField("password-confirm").focus({ preventScroll: true });
        return false;
      }
    }
    if (step === 2) {
      const address = registerAddress();
      if (!address.street || !address.number || !address.neighborhood) {
        feedback("#central-register-feedback",
          "Informe seu endereço de entrega: rua, número e bairro (comece pelo CEP ou use sua localização).", "error");
        (!address.street ? regField("street")
          : !address.number ? regField("number")
          : regField("neighborhood")).focus({ preventScroll: true });
        return false;
      }
      if (address.cep && address.cep.replace(/\D/g, "").length !== 8) {
        feedback("#central-register-feedback",
          "Confira o CEP: são 8 dígitos, ou apague o CEP e preencha rua, número e bairro.", "error");
        regField("cep").focus({ preventScroll: true });
        return false;
      }
    }
    return true;
  }
  function renderRegisterSummary() {
    const a = registerAddress();
    $("#central-register-summary").innerHTML =
      `<strong>${esc(regField("name").value.trim())}</strong><br>` +
      `${esc(regField("email").value.trim())} · WhatsApp ${esc(regField("phone").value.trim())}<br>` +
      `<strong>Entrega:</strong> ${esc(a.street)}, ${esc(a.number)}` +
      `${a.complement ? ` · ${esc(a.complement)}` : ""} — ${esc(a.neighborhood)}` +
      `${a.cep ? ` · CEP ${esc(a.cep)}` : ""}` +
      `${a.reference ? `<br>Referência: ${esc(a.reference)}` : ""}`;
  }
  function showRegisterStep(step) {
    registerStep = Math.min(3, Math.max(1, step));
    document.querySelectorAll("[data-reg-step]").forEach((el) => {
      el.hidden = Number(el.dataset.regStep) !== registerStep;
    });
    document.querySelectorAll("[data-reg-label]").forEach((el) => {
      el.classList.toggle("on", Number(el.dataset.regLabel) <= registerStep);
    });
    $("#central-register-progress-text").textContent =
      `Etapa ${registerStep} de 3 · ${registerStepNames[registerStep - 1]}`;
    $("#central-register-progress-bar").style.width =
      `${registerStep / 3 * 100}%`;
    $("#central-register-prev").hidden = registerStep === 1;
    $("#central-register-next").hidden = registerStep === 3;
    if (registerStep === 3) renderRegisterSummary();
    feedback("#central-register-feedback", "");
  }
  $("#central-register-next")?.addEventListener("click", () => {
    if (validateRegisterStep(registerStep)) showRegisterStep(registerStep + 1);
  });
  $("#central-register-prev")?.addEventListener("click", () =>
    showRegisterStep(registerStep - 1));

  /* Título/textos do card acompanham a tela: login x cadastro
   * (Fabio, 2027-01-01) — no cadastro não faz sentido falar em
   * "Entrar na sua conta" nem em identificar perfil. */
  function setCardMode(register) {
    $("#central-card-title").textContent =
      register ? "Criar sua conta" : "Entrar na sua conta";
    $("#central-identify").hidden = register;
    $("#central-open-register").hidden = register;
    document.querySelector(".divider").hidden = register;
    document.querySelector(".register-links").hidden = register;
  }
  $("#central-open-register").addEventListener("click", () => {
    $("#central-login-form").hidden = true;
    $("#central-recovery").hidden = true;
    $("#central-register").hidden = false;
    setCardMode(true);
    showRegisterStep(1);
    $("#central-register-email").value = $("#central-email").value.trim();
    $("#central-password").value = "";
    $("#central-register-name").focus({ preventScroll: true });
  });
  $("#central-register-back").addEventListener("click", () => {
    $("#central-register").hidden = true;
    setCardMode(false);
    $("#central-login-form").hidden = false;
    $("#central-email").focus({ preventScroll: true });
  });
  $("#central-register-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (registerStep < 3) {
      if (validateRegisterStep(registerStep)) showRegisterStep(registerStep + 1);
      return;
    }
    if (!validateRegisterStep(1)) { showRegisterStep(1); validateRegisterStep(1); return; }
    if (!validateRegisterStep(2)) { showRegisterStep(2); validateRegisterStep(2); return; }
    const name = $("#central-register-name").value.trim();
    const email = $("#central-register-email").value.trim();
    const phone = $("#central-register-phone").value.replace(/\D/g, "")
      .replace(/^55(?=\d{10,11}$)/, "");
    const password = $("#central-register-password").value;
    if (!name || !email || phone.length < 10 || password.length < 8) {
      feedback("#central-register-feedback",
        "Confira nome, e-mail, WhatsApp com DDD e senha de pelo menos 8 caracteres.", "error");
      return;
    }
    if (password !== $("#central-register-password-confirm").value) {
      feedback("#central-register-feedback", "As senhas não conferem.", "error");
      return;
    }
    const address = registerAddress();
    if (!address.street || !address.number || !address.neighborhood) {
      feedback("#central-register-feedback",
        "Informe seu endereço de entrega: rua, número e bairro (comece pelo CEP ou use sua localização).", "error");
      (!address.street ? regField("street")
        : !address.number ? regField("number")
        : regField("neighborhood")).focus({ preventScroll: true });
      return;
    }
    if (address.cep && address.cep.replace(/\D/g, "").length !== 8) {
      feedback("#central-register-feedback",
        "Confira o CEP: são 8 dígitos, ou apague o CEP e preencha rua, número e bairro.", "error");
      regField("cep").focus({ preventScroll: true });
      return;
    }
    const submit = $("#central-register-submit");
    submit.disabled = true; submit.textContent = "Criando conta…";
    feedback("#central-register-feedback", "");
    try {
      const input = { operation: "register", name, email, phone, password,
        deviceId: customerDeviceId(), consentAccepted: true,
        address, stores: [], favorites: [] };
      const result = await callShop("customerAccount", input);
      if (result?.requiresSms) {
        smsContext = { phone, input };
        $("#central-register").hidden = true;
        setCardMode(false);
        $("#central-sms").hidden = false;
        $("#central-sms-text").textContent =
          "Já existe um cadastro rápido neste celular. Para vincular " +
          "à sua conta com segurança, confirme o código SMS.";
        if (!window.ExpressCustomerSms) {
          feedback("#central-sms-feedback",
            "SMS indisponível agora. Confira a conexão e tente de novo.", "error");
          return;
        }
        try {
          await window.ExpressCustomerSms.sendCode(phone);
          feedback("#central-sms-feedback",
            "Código enviado ao celular cadastrado.", "ok");
        } catch (error) {
          feedback("#central-sms-feedback",
            error.message || "Não foi possível enviar o código SMS.", "error");
        }
        $("#central-sms-code").focus({ preventScroll: true });
        return;
      }
      if (result?.account) { await enterAsCustomer(result); return; }
      feedback("#central-register-feedback",
        "Não foi possível criar a conta agora. Tente de novo.", "error");
    } catch (error) {
      feedback("#central-register-feedback",
        error.message || "Não foi possível criar a conta agora.", "error");
    } finally {
      submit.disabled = false; submit.textContent = "Aceitar e criar conta";
    }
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
