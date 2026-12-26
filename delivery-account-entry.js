// App nomeado, separado do login do lojista. A autenticação dura só esta operação.
import { initializeApp } from "firebase/app";
import { initializeAuth, inMemoryPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, signInWithPopup, signInWithPhoneNumber, RecaptchaVerifier, signOut } from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";

const root = document.getElementById("account-access");
const cfg = window.EXPRESS_FIREBASE_CONFIG;
if (root && cfg?.apiKey && cfg.projectId === "express-entregas-2-testes") {
  const app = initializeApp(cfg, "delivery-consumer");
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  const shop = httpsCallable(getFunctions(app, "southamerica-east1"), "shop");
  const request = async input => (await shop({ action: "deliveryAccount", input })).data;
  const msg = root.querySelector("[role=status]");
  const sessionKey = "express-delivery-cliente-express";
  const favKey = "express-delivery-favoritas";
  const operationPicker = document.getElementById("account-operation");
  try { if (!localStorage.getItem(sessionKey)) operationPicker.value = "restore"; } catch { /* contexto privado */ }
  function reflectChoice() { document.getElementById("recover-stores").hidden = operationPicker.value !== "link"; }
  operationPicker.addEventListener("change", reflectChoice);
  reflectChoice();
  let challenge, pending;
  root.hidden = false;

  async function manage(user) {
    try {
      const local = localStorage.getItem(sessionKey);
      const { linked } = await request({ operation: "status" });
      const identity = user.email || user.phoneNumber;
      const operation = operationPicker.value;
      if (operation !== "link" && !linked) {
        msg.textContent = "Nenhum perfil vinculado a este acesso. Vincule no aparelho de origem.";
        return;
      }
      if (operation === "link" && linked) {
        msg.textContent = "Já existe um vínculo. Desvincule antes de escolher novas lojas.";
        return;
      }
      if (operation === "restore" && local) {
        msg.textContent = "Este navegador já tem um perfil Express. Use outro perfil do navegador para não misturar cadastros.";
        return;
      }
      if (operation === "link" && !local) {
        msg.textContent = "Ative o uso de endereço entre lojas no aparelho original antes de vincular a conta.";
        return;
      }
      const choice = {
        link: "Vincular o cadastro Express deste aparelho à conta",
        unlink: "Desvincular a recuperação da conta",
        restore: "Recuperar o perfil Express e as lojas favoritas da conta",
      };
      if (!confirm(choice[operation] + " " + identity + "?")) {
        msg.textContent = "Nenhuma alteração realizada.";
        return;
      }
      if (operation === "restore" && !confirm("Use apenas um aparelho pessoal. O perfil ficará disponível neste navegador. Apenas os históricos que você vinculou serão recuperados.")) { msg.textContent = "Recuperação cancelada."; return; }
      const stores = [];
      if (operation === "link") {
        for (const field of document.querySelectorAll("[data-recover-store]:checked")) {
          const slug = field.dataset.recoverStore;
          stores.push({ slug, customerToken: localStorage.getItem("express-delivery-cliente-" + slug) });
        }
        if (stores.length > 20) { msg.textContent = "Selecione até 20 lojas."; return; }
        if (stores.length && !confirm("Incluir o histórico das lojas selecionadas nesta recuperação?")) { msg.textContent = "Vínculo cancelado."; return; }
      }
      const result = await request({ operation, confirm: true, ...(operation === "link" ? { expressToken: local, stores } : {}) });
      if (operation === "restore") {
        localStorage.setItem(sessionKey, result.expressToken);
        for (const entry of result.stores || []) {
          const key = "express-delivery-cliente-" + entry.slug;
          if (!localStorage.getItem(key)) localStorage.setItem(key, entry.customerToken);
        }
        const favorites = JSON.parse(localStorage.getItem(favKey) || "[]");
        if (!favorites.length) localStorage.setItem(favKey, JSON.stringify(result.favorites));
        location.reload();
      }
      msg.textContent = operation === "link" ? `Recuperação ativada. Históricos vinculados: ${result.included}.` : "Vínculo removido.";
    } finally { await signOut(auth); }
  }

  root.addEventListener("click", async event => {
    const btn = event.target.closest("[data-auth]");
    if (!btn || root.getAttribute("aria-busy") === "true") return;
    root.setAttribute("aria-busy", "true");
    msg.textContent = "Aguarde…";
    try {
      if (btn.dataset.auth === "google") {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        await manage((await signInWithPopup(auth, provider, browserPopupRedirectResolver)).user);
      } else if (btn.dataset.auth === "sms") {
        const phone = root.querySelector("[name=phone]").value.replace(/\D/g, "");
        if (!/^\d{10,11}$/.test(phone)) { msg.textContent = "Informe o telefone com DDD."; return; }
        challenge?.clear();
        challenge = new RecaptchaVerifier(auth, "account-captcha", { size: "invisible" });
        pending = await signInWithPhoneNumber(auth, "+55" + phone, challenge);
        root.querySelector("[data-code]").hidden = false;
        msg.textContent = "Digite o código recebido neste aparelho.";
      } else if (pending) {
        const code = root.querySelector("[name=code]");
        const result = await pending.confirm(code.value.trim());
        code.value = "";
        pending = null;
        root.querySelector("[data-code]").hidden = true;
        await manage(result.user);
      }
    } catch {
      msg.textContent = "Não foi possível confirmar a conta. Confira o provedor, o número e a conexão.";
    } finally { root.removeAttribute("aria-busy"); }
  });
}
