"use strict";
(function(root) {
  const deviceKey = "express-delivery-aparelho-id";
  const accountKey = "express-delivery-conta-cliente";
  const signoutKey = "express-delivery-saida";
  const privateKeys = new Set([accountKey,"express-delivery-favoritas","express-delivery-ultimas"]);
  const privatePrefixes = ["express-delivery-cliente-","express-delivery-consentimento-","express.delivery.bag.v1."];
  let temporary;
  function deviceId() {
    try {
      const stored = root.localStorage.getItem(deviceKey);
      if (stored && stored !== "aparelho-sem-storage-1" && /^[A-Za-z0-9_-]{16,128}$/.test(stored)) return stored;
    } catch { /* armazenamento indisponível */ }
    if (!temporary) {
      const bytes = root.crypto.getRandomValues(new Uint8Array(24));
      temporary = Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
    }
    try { root.localStorage.setItem(deviceKey,temporary); } catch { /* apenas nesta aba */ }
    return temporary;
  }
  function removeMatching(storage,match) {
    for (let i=storage.length-1;i>=0;i--) {
      const key=storage.key(i);
      if (key && match(key)) storage.removeItem(key);
    }
  }
  function forgetChat() {
    try { removeMatching(root.sessionStorage,k=>k.startsWith("express-loja-chat-")); }
    catch { return false; }
    return true;
  }
  function clear() {
    const ok=forgetChat();
    try {
      const storage=root.localStorage;
      removeMatching(storage,k=>privateKeys.has(k) || privatePrefixes.some(prefix=>k.startsWith(prefix)));
      storage.setItem(signoutKey,String(Date.now()));
      return ok;
    } catch { return false; }
  }
  function watch(onExit) {
    const marker=()=>{ try { return root.localStorage.getItem(signoutKey); } catch { return null; } };
    let seen=marker();
    function check() {
      const current=marker();
      if (seen===current) return;
      seen=current;
      forgetChat();
      onExit();
    }
    root.addEventListener("storage",e=>{ if(e.key===signoutKey) check(); });
    root.addEventListener("pageshow",e=>{ if(e.persisted) check(); });
  }
  const api = {deviceId,clear,watch};
  if (typeof module !== "undefined") module.exports=api;
  else root.DeliverySession=api;
})(globalThis);
