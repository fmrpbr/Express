"use strict";
const crypto = require("node:crypto");
const {buildPixBrCode} = require("./pix-brcode");
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const mask = key => key ? "***" + key.slice(-4) : "nenhuma";
const path = uid => "shopPixSecurity/" + uid;

// Only the owner callable can create a challenge. The client never supplies the destination.
function security({approvedStore, transact, clock, fail, validPixKey, lookup}) {
  return async (auth, action, input = {}, context = {}) => {
    const {uid} = await approvedStore(auth);
    const now = clock(), user = await lookup(uid);
    const email = user.email?.toLowerCase();
    const emergency = action === "blockDirectPix";
    fail(!user.disabled && email && user.emailVerified && auth.token?.email_verified &&
      auth.token.email?.toLowerCase() === email, "Verifique o e-mail do proprietário.", "permission-denied");
    const age = now - Number(auth.token.auth_time)*1000;
    fail(emergency || (age >= 0 && age < 300000 &&
      Number(auth.token.auth_time)*1000 >= Date.parse(user.tokensValidAfterTime || 0)-1000),
      "Entre novamente para alterar o Pix.", "unauthenticated");
    const id = crypto.randomUUID();
    const event = {at:now, owner:uid, device:String(context.device || "Indisponível").slice(0,150),
      location:context.location || "Indisponível", ip:context.ip || "Indisponível"};
    let target;
    if (action === "startDirectPix" && input.disable !== true) {
      const key = validPixKey(input.key);
      fail(key && key === validPixKey(input.repeatKey), "As chaves precisam coincidir.", "invalid-argument");
      const clean = (s,n) => String(s || "").trim().replace(/\s+/g," ").slice(0,n);
      target = {key,receiverName:clean(input.receiverName,25),city:clean(input.city,15),version:id};
      fail(target.receiverName && target.city, "Informe beneficiário e cidade.", "invalid-argument");
      buildPixBrCode({...target,amountCents:100,txid:"VALIDACAO"});
    }
    const {value} = await transact(path(uid), old => {
      const s = old || {};
      fail(emergency || !s.email || s.email === email, "E-mail alterado. Solicite revisão da conta.", "permission-denied");
      s.email ||= email;
      s.events ||= {};
      const base = {...event,email:s.email,previous:mask(s.active?.key)};
      if (action === "startDirectPix") {
        fail(!s.blocked, "Pix bloqueado. Solicite revisão de segurança.", "failed-precondition");
        fail(!(s.lockUntil > now || s.lastRequest > now-60000), "Aguarde antes de solicitar outro código.", "resource-exhausted");
        s.lastRequest = now;
        s.pending = {id, target:target || null, expires:now+600000, attempts:0};
        s.events[id] = {...base,type:"Solicitação",next:mask(target?.key),beneficiary:target?.receiverName || "Desativar"};
        return s;
      }
      if (!emergency) {
        const p = s.pending;
        fail(!s.blocked && p && p.id === input.id && p.expires > now && p.attempts < 5,
          "Solicitação expirada ou bloqueada.", "failed-precondition");
        fail(p.hash, "Aguarde o envio do código.", "failed-precondition");
        if (digest(p.id+String(input.code)) !== p.hash) {
          if (++p.attempts >= 5) { s.lockUntil = now+900000; delete s.pending; }
          return s;
        }
        s.active = p.target || null;
      } else {
        fail(!s.blocked, "Pix já bloqueado.", "failed-precondition");
        s.blocked = true;
        delete s.active;
      }
      delete s.pending;
      s.events[id] = {...base,type:emergency ? "Bloqueio" : s.active ? "Ativação ou alteração" : "Desativação",
        next:mask(s.active?.key),beneficiary:s.active?.receiverName || "—"};
      return s;
    });
    fail(value?.events?.[id], "Código inválido. Após cinco erros o acesso fica suspenso por 15 minutos.", "permission-denied");
    return {id,enabled:Boolean(value.active)};
  };
}

// The trigger alone has access to the mail secret. Retries use the same code and idempotency key.
async function notify({db,uid,id,event,secret,from,send=fetch,now=Date.now()}) {
  const challenge = event.type === "Solicitação";
  let code = "";
  if (challenge) {
    const bytes = crypto.createHmac("sha256",secret).update(id).digest();
    code = String(bytes.readUIntBE(0,6)%100000000).padStart(8,"0");
    const ref = db.ref(path(uid)+"/pending");
    if (!(await ref.once("value")).val()) return;
    const result = await ref.transaction(p => !p ? null : p.id === id && p.expires > now ? {...p,hash:digest(id+code)} : undefined);
    if (!result.committed || !result.snapshot.val()) return;
  }
  const date = new Date(event.at).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
  const text = [event.type+" de Pix direto", date+" (Brasília)", "Conta "+uid,
    "De "+event.previous+" para "+event.next, "Beneficiário "+event.beneficiary,
    "Local aproximado "+event.location, "IP "+event.ip, "Dispositivo "+event.device,
    challenge ? "Código "+code+" válido por 10 minutos. Nunca compartilhe." : "",
    "Não reconhece? Acesse https://www.expressentregas.com.br/loja/ e bloqueie o Pix em Pagamentos."].join("\n");
  const response = await send("https://api.resend.com/emails",{method:"POST",
    headers:{Authorization:"Bearer "+secret,"Content-Type":"application/json","Idempotency-Key":id},
    body:JSON.stringify({from,to:[event.email],subject:"Express Delivery | Segurança do Pix",text})});
  if (!response.ok) throw new Error("Falha no envio de segurança");
}
module.exports = {security,notify};
