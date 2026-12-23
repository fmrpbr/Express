"use strict";

const { randomBytes } = require("node:crypto");
const { jpegBytes, MIME } = require("./courier-photo");
const { LOGO_ID } = require("./store-tracking-brand");

function createStoreLogoService(db, openBucket, { DomainError, setStoreTrackingLogo, brandingScope }, clock = Date.now) {
  const read = async path => (await db.ref(path).get()).val();
  const fileFor = (bucket, logoId) => bucket.file("store-tracking-logos/" + logoId + ".jpg");
  async function picture(bucket, id) {
    if (!bucket || !LOGO_ID.test(id || "")) return null;
    const [bytes] = await fileFor(bucket, id).download().catch(error => {
      if (Number(error.code) !== 404) throw error;
      return [];
    });
    return bytes ? MIME + bytes.toString("base64") : null;
  }
  const discard = (bucket, id) => LOGO_ID.test(id || "")
    ? fileFor(bucket, id).delete({ ignoreNotFound: true }) : Promise.resolve();

  return {
    async call(auth, input) {
      const uid = auth?.uid;
      if (!uid || !/^[A-Za-z0-9_-]{1,128}$/.test(uid))
        throw new DomainError("unauthenticated", "Entre na conta da loja.");
      const state = {
        profiles: { stores: { [uid]: await read("profiles/stores/" + uid) } },
        storeUnits: { [uid]: input?.unitId ? await read("storeUnits/" + uid) : {} }
      };
      const scope = brandingScope(state, uid, input?.unitId);
      const action = input?.action;
      if (!["get", "save", "remove"].includes(action))
        throw new DomainError("invalid-argument", "Ação inválida.");
      const bucket = openBucket();
      if (action === "get") {
        const id = bucket ? await read("storeTrackingBrands/" + uid + "/" + scope + "/logoId") : null;
        return { enabled: Boolean(bucket), logo: await picture(bucket, id) };
      }
      if (!bucket) throw new DomainError("failed-precondition", "O armazenamento de logomarcas ainda não foi habilitado.");
      const bytes = action === "save" ? jpegBytes(input.logo) : null;
      if (action === "save" && !bytes)
        throw new DomainError("invalid-argument", "Envie uma imagem JPG de até 64 KB após a compactação.");
      const id = bytes ? randomBytes(16).toString("hex") : null;
      if (id) await fileFor(bucket, id).save(bytes, {
        resumable: false, metadata: { contentType: "image/jpeg", cacheControl: "private, no-store" }
      });
      let previous;
      let failure;
      try {
        const transaction = await db.ref().transaction(current => {
          if (current === null) return {};
          try {
            previous = setStoreTrackingLogo(current, uid, input?.unitId, id, clock());
            failure = undefined;
            return current;
          } catch (error) {
            failure = error;
            return undefined;
          }
        }, undefined, false);
        if (failure) throw failure;
        if (!transaction.committed || transaction.snapshot.child("storeTrackingBrands/" + uid + "/" + scope + "/logoId").val() !== id)
          throw new DomainError("unavailable", "A alteração da logomarca não foi confirmada.");
      } catch (error) {
        if (id) {
          // A resposta pode se perder depois da gravação. Preserve o objeto considerado atual.
          try {
            if (await read("storeTrackingBrands/" + uid + "/" + scope + "/logoId") !== id) await discard(bucket, id);
          } catch {}
        }
        throw error;
      }
      if (previous !== id) await discard(bucket, previous).catch(() => {});
      return { ok: true, logoId: id };
    },

    async publicLogo(token) {
      if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
      const brand = await read("publicTracking/" + token);
      if (brand?.revoked !== false || !(brand.expiresAt > clock())) return null;
      return picture(openBucket(), brand.storeBrand?.logoId);
    },

    async removeForDeletedStore(uid) {
      const bucket = openBucket();
      if (!bucket) return;
      const brands = await read("storeTrackingBrands/" + uid);
      await Promise.all(Object.values(brands || {}).map(brand => discard(bucket, brand.logoId)));
    }
  };
}

module.exports = { createStoreLogoService };
