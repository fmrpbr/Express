"use strict";

// Upload e leitura de imagens da loja própria (logo, capa, foto de produto).
// Arquivo vai para o Cloud Storage (bucket de mídia, mesmo de foto do
// motoboy/logo de rastreio); no Realtime Database ficam só URL e caminho.
// Firestore não é usado: ele é banco de documentos, não armazenamento.
//
// O objeto fica PRIVADO no bucket: nada de makePublic/objeto público
// (bucket com acesso público prevenido/uniform access recusa makePublic —
// foi a falha do upload em 2026-12-23). Quem serve a imagem ao cliente é
// a Function pública `shopImage` (index.js), que só lê a pasta
// shop-images/{storeUid}/... e devolve os bytes com content-type e cache
// longo. A URL salva no banco aponta para esse endpoint.
//
// Se o bucket ainda não existir, a primeira gravação tenta criá-lo
// (southamerica-east1, acesso uniforme + prevenção de acesso público).
// Se a conta de serviço não puder criar/gravar, o lojista recebe mensagem
// clara de que o armazenamento não foi habilitado — nunca erro genérico
// nem detalhe interno; o código do erro fica no log do servidor.

const crypto = require("node:crypto");

const MAX_IMAGE_BYTES = 512 * 1024; // após compressão no dashboard
const KINDS = new Set(["logo", "cover", "product"]);
const PREFIX = "shop-images/";
const BUCKET_LOCATION = "southamerica-east1";
const CACHE_CONTROL = "public, max-age=31536000, immutable";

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
const TYPE_BY_EXT = new Map(TYPES.map(type => [type.ext, type]));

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
  /^[A-Za-z0-9_/-]+\.(jpg|png|webp)$/.test(path.slice(PREFIX.length)) &&
  !path.includes("..");

// Caminho que a leitura pública aceita: exatamente
// shop-images/{storeUid}/{arquivo}.jpg|png|webp — nada fora dessa pasta
// (foto de motoboy/logo de rastreio continuam inacessíveis), sem
// subpasta, sem "..", sem outro tipo de arquivo.
const PUBLIC_PATH = /^shop-images\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,200}\.(jpg|png|webp)$/;
function parsePublicPath(raw) {
  if (typeof raw !== "string") return null;
  let path = raw.trim().replace(/^\/+/, "");
  try { path = decodeURIComponent(path); } catch { return null; }
  path = path.replace(/^\/+/, "");
  const match = PUBLIC_PATH.exec(path);
  return match ? { path, ext: match[1], contentType: TYPE_BY_EXT.get(match[1]).contentType } : null;
}

// URL salva no banco: endpoint público de leitura (Function shopImage),
// nunca o objeto no bucket. baseUrl vem do index.js
// (https://southamerica-east1-<projeto>.cloudfunctions.net/shopImage).
function publicUrl(baseUrl, path) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  return base ? `${base}/${path}` : `/${path}`;
}

const errorCode = error => Number(error?.code) || 0;

function createShopImages(openBucket, ShopError, options = {}) {
  const logger = options.logger || console;
  const baseUrl = typeof options.baseUrl === "function"
    ? options.baseUrl : () => options.baseUrl || "";
  const ensured = new WeakSet();
  const fail = (condition, message, code = "failed-precondition") => {
    if (!condition) throw new ShopError(code, message);
  };
  const notEnabled = () => new ShopError("failed-precondition",
    "O armazenamento de imagens ainda não foi habilitado para a Express. " +
    "Avise o suporte para habilitar e tente de novo.");
  const logFailure = (stage, error) =>
    logger.error(`shop-images ${stage} falhou`, error?.code || error?.name || "erro");

  function bucketOrFail() {
    const bucket = typeof openBucket === "function" ? openBucket() : null;
    fail(bucket && bucket.name,
      "O armazenamento de imagens ainda não foi habilitado para a Express. " +
      "Avise o suporte para habilitar e tente de novo.");
    return bucket;
  }

  async function createBucket(bucket) {
    const createOptions = {
      location: BUCKET_LOCATION,
      storageClass: "STANDARD",
      iamConfiguration: {
        uniformBucketLevelAccess: { enabled: true },
        publicAccessPrevention: "enforced",
      },
    };
    if (typeof bucket.create === "function") await bucket.create(createOptions);
    else if (typeof bucket.storage?.createBucket === "function") {
      await bucket.storage.createBucket(bucket.name, createOptions);
    } else {
      throw Object.assign(new Error("createBucket indisponível"), { code: 501 });
    }
  }

  // Garante o bucket na primeira gravação: se não existir, cria privado.
  // exists() falhando (ex.: sem permissão de leitura do bucket) não
  // bloqueia: quem decide é o save, tratado em saveImage.
  async function ensureBucket(bucket) {
    if (ensured.has(bucket) || typeof bucket.exists !== "function") return;
    let exists;
    try {
      [exists] = await bucket.exists();
    } catch (error) {
      logFailure("exists", error);
      return;
    }
    if (!exists) {
      try {
        await createBucket(bucket);
        logger.info?.("shop-images bucket criado", bucket.name, BUCKET_LOCATION);
      } catch (error) {
        if (errorCode(error) !== 409) { // 409 = já existe (corrida/outro dono): save decide
          logFailure("createBucket", error);
          throw notEnabled();
        }
      }
    }
    ensured.add(bucket);
  }

  async function saveImage(bucket, path, image, storeUid, kind) {
    const save = () => bucket.file(path).save(image.bytes, {
      resumable: false,
      metadata: {
        contentType: image.contentType,
        cacheControl: CACHE_CONTROL,
        metadata: { storeUid, kind },
      },
    });
    try {
      await save();
    } catch (error) {
      const code = errorCode(error);
      if (code === 404) {
        // Bucket sumiu/não foi criado no ensure: tenta criar e gravar 1x.
        try { await createBucket(bucket); } catch (createError) {
          if (errorCode(createError) !== 409) {
            logFailure("createBucket-apos-404", createError);
            throw notEnabled();
          }
        }
        try { await save(); return; } catch (retryError) {
          logFailure("save-retry", retryError);
          if ([401, 403, 404].includes(errorCode(retryError))) throw notEnabled();
          throw new ShopError("unavailable",
            "Não foi possível salvar a imagem agora. Tente novamente em instantes.");
        }
      }
      logFailure("save", error);
      if (code === 401 || code === 403) throw notEnabled();
      throw new ShopError("unavailable",
        "Não foi possível salvar a imagem agora. Tente novamente em instantes.");
    }
  }

  return {
    // Grava a imagem privada e devolve { path, url }. Quem chama salva a
    // URL no banco e depois chama discard(previousPath) p/ apagar a antiga.
    async upload({ storeUid, kind, productId, data }) {
      fail(KINDS.has(kind), "Tipo de imagem inválido.", "invalid-argument");
      const image = decodeImage(data);
      fail(image,
        "Envie uma imagem JPG, PNG ou WebP de até 512 KB após a compressão.",
        "invalid-argument");
      const bucket = bucketOrFail();
      await ensureBucket(bucket);
      const suffix = kind === "product" ? `product-${productId}` : kind;
      const path = `${PREFIX}${storeUid}/${suffix}-${crypto.randomBytes(8).toString("hex")}.${image.ext}`;
      await saveImage(bucket, path, image, storeUid, kind);
      return { path, url: publicUrl(baseUrl(), path), bytes: image.bytes.length };
    },

    // Leitura pública (Function shopImage): só shop-images/{uid}/arquivo
    // de imagem. Devolve { bytes, contentType, cacheControl } ou null
    // (caminho inválido/objeto inexistente/conteúdo não é a imagem do
    // tipo declarado). Falha de armazenamento vira ShopError unavailable.
    async readPublic(rawPath) {
      const parsed = parsePublicPath(rawPath);
      if (!parsed) return null;
      const bucket = typeof openBucket === "function" ? openBucket() : null;
      if (!bucket) {
        logger.error("shop-images readPublic sem bucket configurado");
        throw new ShopError("unavailable", "Imagem indisponível no momento.");
      }
      let bytes;
      try {
        [bytes] = await bucket.file(parsed.path).download();
      } catch (error) {
        if (errorCode(error) === 404) return null;
        logFailure("download", error);
        throw new ShopError("unavailable", "Imagem indisponível no momento.");
      }
      const type = TYPE_BY_EXT.get(parsed.ext);
      if (!bytes || bytes.length < 16 || bytes.length > MAX_IMAGE_BYTES ||
          !type.match(bytes)) return null;
      return { bytes, contentType: parsed.contentType, cacheControl: CACHE_CONTROL };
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
    parsePublicPath,
    publicUrl: path => publicUrl(baseUrl(), path),
  };
}

module.exports = {
  createShopImages, decodeImage, isOwnPath, parsePublicPath, publicUrl,
  MAX_IMAGE_BYTES, CACHE_CONTROL,
};
