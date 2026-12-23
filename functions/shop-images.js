"use strict";

// Upload de imagens da loja própria (logo, capa, foto de produto).
// Arquivo vai para o Cloud Storage for Firebase (bucket de mídia já
// existente, mesmo de foto do motoboy/logo de rastreio); no Realtime
// Database ficam só URL e caminho. Firestore não é usado: ele é banco de
// documentos, não armazenamento de arquivos.
//
// Segurança: escrita só por esta Function, com lojista autenticado dono
// da loja (checagem em shop.js). O objeto fica público somente na pasta
// shop-images/{storeUid}/...; o restante do bucket continua privado.
// Trocar/remover apaga o objeto anterior se ele for nosso.

const crypto = require("node:crypto");

const MAX_IMAGE_BYTES = 512 * 1024; // após compressão no dashboard
const KINDS = new Set(["logo", "cover", "product"]);
const PREFIX = "shop-images/";

const TYPES = [
  { ext: "jpg", contentType: "image/jpeg",
    match: b => b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff &&
      b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9 },
  { ext: "png", contentType: "image/png",
    match: b => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e &&
      b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a },
  { ext: "webp", contentType: "image/webp",
    match: b => b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" &&
      b.toString("ascii", 8, 12) === "WEBP" },
];

// Aceita data URL (image/jpeg|png|webp;base64,...) ou base64 puro.
// Devolve { bytes, ext, contentType } ou null. Tipo é conferido pelos
// magic bytes, nunca pelo nome/MIME declarado.
function decodeImage(data) {
  if (typeof data !== "string" || !data) return null;
  let base64 = data;
  const declared = data.match(/^data:image\/(jpeg|png|webp);base64,/);
  if (data.startsWith("data:")) {
    if (!declared) return null;
    base64 = data.slice(declared[0].length);
  }
  if (!base64 || base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length < 16 || bytes.length > MAX_IMAGE_BYTES) return null;
  if (bytes.toString("base64") !== base64) return null;
  const type = TYPES.find(candidate => candidate.match(bytes));
  return type ? { bytes, ext: type.ext, contentType: type.contentType } : null;
}

const isOwnPath = (path, storeUid) =>
  typeof path === "string" && path.startsWith(`${PREFIX}${storeUid}/`) &&
  /^[A-Za-z0-9_/-]+\.(jpg|png|webp)$/.test(path.slice(PREFIX.length));

// URL pública estável do objeto (leitura pública só desta pasta).
function publicUrl(bucketName, path) {
  return `https://storage.googleapis.com/${bucketName}/${path}`;
}

function createShopImages(openBucket, ShopError) {
  const fail = (condition, message, code = "failed-precondition") => {
    if (!condition) throw new ShopError(code, message);
  };

  function bucketOrFail() {
    const bucket = typeof openBucket === "function" ? openBucket() : null;
    fail(bucket && bucket.name,
      "O armazenamento de imagens ainda não foi habilitado. Avise o suporte da Express.");
    return bucket;
  }

  return {
    // Grava a imagem e devolve { path, url }. Quem chama salva a URL no
    // banco e depois chama discard(previousPath) para apagar a antiga.
    async upload({ storeUid, kind, productId, data }) {
      fail(KINDS.has(kind), "Tipo de imagem inválido.", "invalid-argument");
      const image = decodeImage(data);
      fail(image,
        "Envie uma imagem JPG, PNG ou WebP de até 512 KB após a compressão.",
        "invalid-argument");
      const bucket = bucketOrFail();
      const suffix = kind === "product" ? `product-${productId}` : kind;
      const path = `${PREFIX}${storeUid}/${suffix}-${crypto.randomBytes(8).toString("hex")}.${image.ext}`;
      const file = bucket.file(path);
      await file.save(image.bytes, {
        resumable: false,
        metadata: {
          contentType: image.contentType,
          cacheControl: "public, max-age=31536000, immutable",
          metadata: { storeUid, kind },
        },
      });
      try {
        await file.makePublic();
      } catch (error) {
        await file.delete({ ignoreNotFound: true }).catch(() => {});
        throw new ShopError("unavailable",
          "Não foi possível publicar a imagem. Tente novamente.");
      }
      return { path, url: publicUrl(bucket.name, path), bytes: image.bytes.length };
    },

    // Apaga objeto anterior somente se for da própria loja nesta pasta.
    async discard(storeUid, path) {
      if (!isOwnPath(path, storeUid)) return false;
      const bucket = typeof openBucket === "function" ? openBucket() : null;
      if (!bucket) return false;
      await bucket.file(path).delete({ ignoreNotFound: true });
      return true;
    },

    isOwnPath,
    publicUrl,
  };
}

module.exports = { createShopImages, decodeImage, isOwnPath, publicUrl, MAX_IMAGE_BYTES };
