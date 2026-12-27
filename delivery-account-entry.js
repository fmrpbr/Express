// Conta do cliente Express Delivery: SMS do Firebase Auth só para
// aparelho não reconhecido, recuperação de senha e reivindicação de
// cadastro rápido já existente. Login comum é celular + senha no
// servidor da Express; não há conta Google neste fluxo.
// App nomeado e persistência em memória: a sessão Firebase dura só a
// confirmação do código e é encerrada em seguida.
import { initializeApp } from "firebase/app";
import { initializeAuth, inMemoryPersistence,
  signInWithPhoneNumber, RecaptchaVerifier, signOut } from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";

let auth = null;
let shop = null;
let verifier = null;
let pending = null;
let pendingPhone = "";

function ensureAuth() {
  const cfg = window.EXPRESS_FIREBASE_CONFIG;
  if (!cfg?.apiKey || cfg.projectId !== "express-entregas-2-testes") {
    throw new Error("SMS indisponível agora. Confira a conexão e tente de novo.");
  }
  if (!auth) {
    const app = initializeApp(cfg, "delivery-consumer-account");
    auth = initializeAuth(app, { persistence: inMemoryPersistence });
    shop = httpsCallable(getFunctions(app, "southamerica-east1"), "shop");
  }
  return auth;
}

async function sendCode(phone) {
  const digits = String(phone || "").replace(/\D/g, "")
    .replace(/^55(?=\d{10,11}$)/, "");
  if (!/^[1-9]\d9?\d{8}$/.test(digits)) {
    throw new Error("Informe o celular cadastrado com DDD.");
  }
  ensureAuth();
  verifier?.clear();
  verifier = new RecaptchaVerifier(auth, "account-captcha",
    { size: "invisible" });
  pending = await signInWithPhoneNumber(auth, `+55${digits}`, verifier);
  pendingPhone = digits;
  return { phone: digits };
}

// Confirma o código e chama a operação da conta já autenticada pelo
// telefone verificado; o servidor confere número, provedor e horário.
async function confirmCode(code, input) {
  if (!pending) throw new Error("Peça o código SMS primeiro.");
  const clean = String(code || "").trim();
  if (!/^\d{4,8}$/.test(clean)) throw new Error("Digite o código recebido por SMS.");
  ensureAuth();
  try {
    await pending.confirm(clean);
    const result = await shop({ action: "customerAccount", input });
    return result.data;
  } finally {
    pending = null;
    pendingPhone = "";
    verifier?.clear();
    verifier = null;
    await signOut(auth).catch(() => {});
  }
}

window.ExpressCustomerSms = {
  sendCode,
  confirmCode,
  get pendingPhone() { return pendingPhone; },
};
