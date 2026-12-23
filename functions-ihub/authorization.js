const { randomUUID } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");
const { merchantId } = require("./orders");

const DOMAIN = "www.expressentregas.com.br";
const API = "https://ihub.arcn.com.br/api/auth/";
const LOCK_MS = 25000;

function publicSession(session) {
  if (session?.phase !== "ready" || session.expiresAt <= Date.now()) return null;
  const { sessionId, userCode, verificationUrl, expiresAt } = session;
  return { sessionId, userCode, verificationUrl, expiresAt };
}

async function callIhub(path, secret, payload) {
  if (!secret) throw new HttpsError("failed-precondition", "A conexão com o iHub aguarda configuração no Express.");
  let response;
  try {
    response = await fetch(API + path, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${secret}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new HttpsError("unavailable", "O iHub não respondeu. Tente novamente em instantes.");
  }
  if ([400, 404, 409, 422].includes(response.status) && path === "link-merchant") {
    throw new HttpsError("invalid-argument", "Confira o código de autorização. Se a conta iFood tiver várias lojas, informe o Merchant ID da unidade.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new HttpsError("failed-precondition", "A configuração do iHub precisa ser conferida pelo administrador.");
  }
  if (!response.ok) throw new HttpsError("unavailable", "O iHub está indisponível. Tente novamente em instantes.");
  try { return await response.json(); } catch {
    throw new HttpsError("unavailable", "O iHub retornou uma resposta inválida.");
  }
}

function officialPortal(value) {
  try {
    const url = new URL(value);
    if (url.origin === "https://portal.ifood.com.br" && !url.username && !url.password) return url.href;
  } catch { /* The provider may omit the complete link. */ }
  return "";
}

function sandboxDocumentation(value) {
  try {
    const url = new URL(value);
    return url.origin === "https://ihub.arcn.com.br" && /^\/docs\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

async function saveMerchant(db, uid, id, name) {
  const result = await db.ref(`ihub/merchants/${id}`).transaction(previous => {
    if (previous && previous.storeUid !== uid) return undefined;
    return { ...previous, storeUid: uid, linkedAt: previous?.linkedAt || Date.now(), ...(name ? { name } : {}) };
  });
  if (!result.committed) throw new HttpsError("already-exists", "Esse Merchant ID já está vinculado a outra loja do Express.");
  return { id, storeUid: uid, name: result.snapshot.val().name || "" };
}

async function finalizeLink(db, ref, uid, state) {
  let link;
  try {
    link = await saveMerchant(db, uid, state.merchant, state.name);
  } catch (error) {
    if (error.code === "already-exists") {
      await ref.transaction(current => current?.sessionId === state.sessionId && current.phase === "approved"
        ? { sessionId: state.sessionId, phase: "conflict" } : undefined).catch(() => {});
    }
    throw error;
  }
  await ref.transaction(current => current?.sessionId === state.sessionId && current.phase === "approved"
    ? { ...state, phase: "linked" } : undefined);
  return link;
}

async function connectionFor(db, uid) {
  const ref = db.ref(`ihub/authorizations/${uid}`);
  const [links, authorization] = await Promise.all([
    db.ref("ihub/merchants").orderByChild("storeUid").equalTo(uid).get(),
    ref.get(),
  ]);
  const merchants = [];
  links.forEach(link => merchants.push({ id: link.key, name: link.val().name || "" }));
  const state = authorization.val();
  if (state?.phase === "approved" && state.expiresAt > Date.now()) {
    try {
      const link = await finalizeLink(db, ref, uid, state);
      if (!merchants.some(merchant => merchant.id === link.id)) merchants.push({ id: link.id, name: link.name });
    } catch (error) {
      if (error.code !== "already-exists") throw error;
    }
  }
  return { merchants, session: publicSession(state) };
}

async function startAuthorization(db, uid, secret, replace) {
  if (!secret) throw new HttpsError("failed-precondition", "A conexão com o iHub aguarda configuração no Express.");
  const ref = db.ref(`ihub/authorizations/${uid}`);
  const sessionId = randomUUID();
  const now = Date.now();
  const lock = await ref.transaction(previous => {
    if ((!replace && publicSession(previous)) || previous?.lockUntil > now || previous?.issuedAt > now - 5000 ||
      (previous?.phase === "approved" && previous.expiresAt > now)) return undefined;
    return { sessionId, phase: "starting", lockUntil: now + LOCK_MS };
  });
  if (!lock.committed) {
    const current = publicSession(lock.snapshot.val());
    if (current && !replace) return { session: current };
    throw new HttpsError("aborted", "Há uma conexão sendo preparada. Tente novamente em instantes.");
  }

  try {
    const generated = await callIhub("generate-user-code", secret, {});
    const verificationUrl = officialPortal(generated?.verificationUrlComplete) || officialPortal(generated?.verificationUrl);
    if (!verificationUrl && [generated?.verificationUrlComplete, generated?.verificationUrl].some(sandboxDocumentation)) {
      throw new HttpsError("failed-precondition", "O iHub está em modo sandbox. Para testar pedidos, vincule a loja virtual em Administrador → Integrações. Para conectar uma loja real, desative o sandbox no iHub.");
    }
    const userCode = generated?.userCode;
    const verifier = generated?.authorizationCodeVerifier;
    if (!verificationUrl || typeof userCode !== "string" || !userCode.trim() || userCode.length > 120 ||
      typeof verifier !== "string" || !verifier.trim() || verifier.length > 2048) {
      throw new HttpsError("unavailable", "O iHub não retornou um link de autorização válido.");
    }
    const issuedAt = Date.now();
    const ttl = Number(generated.expiresIn);
    const expiresAt = issuedAt + (ttl > 0 ? Math.min(ttl, 600) : 600) * 1000;
    const session = { sessionId, phase: "ready", userCode, verificationUrl, verifier, issuedAt, expiresAt };
    const result = await ref.transaction(current => current?.sessionId === sessionId && current.phase === "starting" ? session : undefined);
    if (!result.committed) throw new HttpsError("aborted", "Gere um novo link para continuar.");
    return { session: publicSession(session) };
  } catch (error) {
    await ref.transaction(current => current?.sessionId === sessionId && current.phase === "starting" ? null : undefined).catch(() => {});
    throw error;
  }
}

async function finishAuthorization(db, uid, secret, input) {
  const ref = db.ref(`ihub/authorizations/${uid}`);
  const { sessionId } = input;
  const authorizationCode = typeof input.authorizationCode === "string" ? input.authorizationCode.trim() : "";
  const requestedId = merchantId(input.merchant);
  if (!merchantId(sessionId) || !authorizationCode || /\s/.test(authorizationCode) || authorizationCode.length > 1024 || (input.merchant && !requestedId)) {
    throw new HttpsError("invalid-argument", "Informe o código de autorização e confira o Merchant ID, se preenchido.");
  }
  if (requestedId) {
    const mapping = (await db.ref(`ihub/merchants/${requestedId}`).get()).val();
    if (mapping && mapping.storeUid !== uid) throw new HttpsError("already-exists", "Esse Merchant ID já está vinculado a outra loja do Express.");
  }

  let state = (await ref.get()).val();
  if (state?.sessionId !== sessionId) throw new HttpsError("failed-precondition", "Gere um novo código de autorização para continuar.");
  if (["approved", "linked"].includes(state.phase) && (state.expiresAt <= Date.now() || (requestedId && requestedId !== state.merchant))) {
    throw new HttpsError("failed-precondition", "Gere um novo código de autorização para continuar.");
  }
  if (state.phase === "linked") {
    const mapping = (await db.ref(`ihub/merchants/${state.merchant}`).get()).val();
    if (mapping?.storeUid !== uid) throw new HttpsError("failed-precondition", "Gere um novo código de autorização para continuar.");
    return { merchant: { id: state.merchant, storeUid: uid, name: mapping.name || "" } };
  }
  if (state.phase !== "approved") {
    if (!publicSession(state)) throw new HttpsError("failed-precondition", "A autorização venceu ou está em andamento. Gere um novo código se necessário.");
    const now = Date.now();
    const locked = await ref.transaction(previous => previous?.sessionId === sessionId && publicSession(previous)
      ? { ...previous, phase: "linking", lockUntil: now + LOCK_MS } : undefined);
    if (!locked.committed) throw new HttpsError("aborted", "Há uma autorização em andamento.");
    const pending = locked.snapshot.val();
    try {
      const result = await callIhub("link-merchant", secret, {
        domain: DOMAIN, authorizationCode, authorizationCodeVerifier: pending.verifier, ...(requestedId ? { merchantId: requestedId } : {}),
      });
      const id = merchantId(result?.merchant?.merchant_id);
      if (!id || (requestedId && id !== requestedId)) throw new HttpsError("unavailable", "O iHub não confirmou a unidade selecionada. Gere um novo código.");
      const name = typeof result.ifood_details?.name === "string" ? result.ifood_details.name.trim().slice(0, 120) : "";
      state = { sessionId, phase: "approved", merchant: id, name, expiresAt: Date.now() + 600000 };
      const saved = await ref.transaction(previous => previous?.sessionId === sessionId && previous.phase === "linking" ? state : undefined);
      if (!saved.committed) throw new HttpsError("aborted", "Confira o vínculo da loja antes de tentar novamente.");
    } catch (error) {
      await ref.transaction(previous => {
        if (previous?.sessionId !== sessionId || previous.phase !== "linking") return undefined;
        return error.code === "invalid-argument" ? { ...previous, phase: "ready", lockUntil: 0 } : null;
      }).catch(() => {});
      throw error;
    }
  }
  return { merchant: await finalizeLink(db, ref, uid, state) };
}

module.exports = { connectionFor, finishAuthorization, saveMerchant, startAuthorization };
