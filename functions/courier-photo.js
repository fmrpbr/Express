"use strict";

const MAX_BYTES = 64 * 1024;
const MIME = "data:image/jpeg;base64,";
const missing = error => Number(error.code) === 404;

function jpegBytes(data) {
  if (typeof data !== "string" || !data.startsWith(MIME) || data.length > MIME.length + Math.ceil(MAX_BYTES / 3) * 4) return null;
  const base64 = data.slice(MIME.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const bytes = Buffer.from(base64, "base64");
  return bytes.length >= 16 && bytes.length <= MAX_BYTES && bytes.toString("base64") === base64 &&
    bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217
    ? bytes : null;
}

function createCourierPhotoService(db, openBucket, DomainError) {
  function canEdit(profile) {
    return profile && !profile.deletionPending &&
      (!profile.accessStatus || ["approved", "pending"].includes(profile.accessStatus));
  }

  const readProfile = async uid => (await db.ref("profiles/couriers/" + uid).get()).val();
  const photoFile = (bucket, uid) => bucket.file("private-courier-photos/" + uid + ".jpg");

  return {
    async call(auth, input) {
      const uid = auth?.uid;
      if (typeof uid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(uid))
        throw new DomainError("unauthenticated", "Entre na sua conta para gerenciar a foto.");
      if (!canEdit(await readProfile(uid)))
        throw new DomainError("permission-denied", "A foto pertence ao perfil autorizado do motoboy.");
      const action = input?.action;
      if (!["get", "save", "remove"].includes(action))
        throw new DomainError("invalid-argument", "Ação de foto inválida.");
      const bucket = openBucket();
      if (!bucket) {
        if (action === "get") return { enabled: false };
        throw new DomainError("failed-precondition", "O armazenamento privado de fotos ainda não foi habilitado.");
      }
      const file = photoFile(bucket, uid);
      if (action === "get") {
        const [data] = await file.download().catch(error => {
          if (!missing(error)) throw error;
          return [];
        });
        return { enabled: true, photo: data ? MIME + data.toString("base64") : null };
      }
      if (action === "remove") {
        await file.delete({ ignoreNotFound: true });
        await db.ref("profiles/couriers/" + uid + "/photoRegisteredAt").set(null);
      } else {
        const bytes = jpegBytes(input.photo);
        if (!bytes) throw new DomainError("invalid-argument", "Envie uma foto JPG de até 64 KB após a compactação.");
        await file.save(bytes, { resumable: false, metadata: { contentType: "image/jpeg", cacheControl: "private, no-store" } });
        if (!canEdit(await readProfile(uid))) {
          await file.delete({ ignoreNotFound: true });
          throw new DomainError("permission-denied", "O cadastro mudou durante o envio da foto.");
        }
        // Marca no perfil: a foto é obrigatória para aprovação do motoboy.
        await db.ref("profiles/couriers/" + uid + "/photoRegisteredAt").set(Date.now());
      }
      return { ok: true };
    },
    async removeForDeletedCourier(uid) {
      const bucket = openBucket();
      if (bucket) await photoFile(bucket, uid).delete({ ignoreNotFound: true });
    }
  };
}

module.exports = { createCourierPhotoService, jpegBytes, MIME };
