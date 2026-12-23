"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { createShopImages, decodeImage, isOwnPath, parsePublicPath, MAX_IMAGE_BYTES } = require("../shop-images");
const { ShopError } = require("../shop");
const BASE = "https://southamerica-east1-express-entregas-2-testes.cloudfunctions.net/shopImage";
const silent = { error() {}, info() {} };

// JPEG mínimo válido para os magic bytes (início FFD8FF, fim FFD9).
const jpeg = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1),
  Buffer.from([0xff, 0xd9]),
]);
const jpegDataUrl = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 2),
]);

function fakeBucket(name = "express-entregas-2-testes-midias", behavior = {}) {
  const objects = new Map();
  const bucket = {
    name, objects, existsCalls: 0, createCalls: [], makePublicCalls: 0,
    exists: async () => { bucket.existsCalls += 1; return [behavior.exists !== false]; },
    create: async options => {
      bucket.createCalls.push(options);
      if (behavior.createError) throw behavior.createError;
      behavior.exists = true;
    },
    file: path => ({
      save: async (bytes, options) => {
        if (behavior.saveErrors?.length) throw behavior.saveErrors.shift();
        if (behavior.saveError) throw behavior.saveError;
        if (behavior.exists === false) throw Object.assign(new Error("no bucket"), { code: 404 });
        objects.set(path, { bytes, options, public: false });
      },
      // Regressão 2026-12-23: makePublic NÃO pode ser chamado (bucket com
      // acesso público prevenido recusa e o upload quebrava).
      makePublic: async () => {
        bucket.makePublicCalls += 1;
        throw Object.assign(new Error("public access prevented"), { code: 403 });
      },
      download: async () => {
        if (behavior.downloadError) throw behavior.downloadError;
        const object = objects.get(path);
        if (!object) throw Object.assign(new Error("not found"), { code: 404 });
        return [object.bytes];
      },
      delete: async () => objects.delete(path),
    }),
  };
  return bucket;
}
const shopWith = (data, bucket) =>
  createShop(fakeDb(data), () => 1000, null, () => bucket, { baseUrl: BASE, logger: silent });

function fakeDb(data) {
  const parts = path => String(path || "").split("/").filter(Boolean);
  const node = path => parts(path).reduce((acc, part) => acc?.[part], data) ?? null;
  const ensure = path => parts(path).reduce((acc, part) => (acc[part] ??= {}), data);
  const setAt = (path, value) => {
    const list = parts(path); const last = list.pop();
    if (value === null || value === undefined) delete ensure(list.join("/"))[last];
    else ensure(list.join("/"))[last] = structuredClone(value);
  };
  return {
    data,
    ref: path => ({
      once: async () => ({ val: () => structuredClone(node(path)) }),
      set: async value => setAt(path, value),
      update: async values => {
        for (const [child, value] of Object.entries(values)) {
          if (parts(path).length) setAt(`${path}/${child}`, value);
          else setAt(child, value);
        }
      },
      remove: async () => setAt(path, null),
      transaction: async update => {
        const next = update(structuredClone(node(path)));
        if (next === undefined) {
          return { committed: false, snapshot: { val: () => structuredClone(node(path)) } };
        }
        setAt(path, next);
        return { committed: true, snapshot: { val: () => structuredClone(node(path)) } };
      },
      orderByChild: () => ({ equalTo: () => ({ once: async () => ({ val: () => ({}) }) }),
        endAt: () => ({ limitToFirst: () => ({ once: async () => ({ val: () => ({}) }) }) }) }),
    }),
  };
}

function seed() {
  return {
    profiles: { stores: {
      loja1: { name: "Loja Exemplo", accessStatus: "approved", city: "Aracruz" },
      pendente: { name: "Loja Pendente", accessStatus: "pending", city: "Aracruz" },
    } },
    config: {},
    storefronts: { loja1: { slug: "loja-exemplo", name: "Loja Exemplo",
      approvalStatus: "approved", logoUrl: "", coverUrl: "" } },
    catalogs: { loja1: {
      categories: { cat1: { name: "Lanches", order: 0, active: true } },
      products: { prod1: { categoryId: "cat1", name: "Açaí", priceCents: 1800,
        photoUrl: "", available: true } },
    } },
  };
}
const auth = { uid: "loja1" };

test("decodeImage valida magic bytes, tipo e tamanho", () => {
  assert.equal(decodeImage(jpegDataUrl).ext, "jpg");
  assert.equal(decodeImage(`data:image/png;base64,${png.toString("base64")}`).ext, "png");
  assert.equal(decodeImage(`data:image/jpeg;base64,${png.toString("base64")}`).ext, "png");
  assert.equal(decodeImage("data:image/gif;base64,R0lGODlhAQABAAAAACw="), null);
  assert.equal(decodeImage(`data:image/jpeg;base64,${Buffer.alloc(64, 7).toString("base64")}`), null);
  const big = Buffer.concat([jpeg, Buffer.alloc(MAX_IMAGE_BYTES, 1),
    Buffer.from([0xff, 0xd9])]);
  assert.equal(decodeImage(`data:image/jpeg;base64,${big.toString("base64")}`), null);
  assert.equal(decodeImage(""), null);
  assert.equal(decodeImage(null), null);
});

test("isOwnPath só aceita pasta da própria loja", () => {
  assert.equal(isOwnPath("shop-images/loja1/logo-abc123.jpg", "loja1"), true);
  assert.equal(isOwnPath("shop-images/loja2/logo-abc123.jpg", "loja1"), false);
  assert.equal(isOwnPath("private-courier-photos/loja1.jpg", "loja1"), false);
  assert.equal(isOwnPath("shop-images/loja1/../loja2/logo.jpg", "loja1"), false);
});

test("uploadImage grava no bucket, salva URL no RTDB e apaga a anterior", async () => {
  const data = seed(); const bucket = fakeBucket();
  const shop = shopWith(data, bucket);
  const first = await shop(auth, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } });
  assert.match(first.url, new RegExp(`^${BASE.replace(/[/.]/g, "\\$&")}/shop-images/loja1/logo-[a-f0-9]+\\.jpg$`));
  assert.equal(first.url.includes("storage.googleapis.com"), false);
  assert.equal(data.storefronts.loja1.logoUrl, first.url);
  assert.equal(data.storefronts.loja1.logoPath, first.path);
  assert.equal(bucket.objects.get(first.path).public, false);
  assert.equal(bucket.makePublicCalls, 0);
  assert.equal(bucket.objects.get(first.path).options.metadata.contentType, "image/jpeg");

  const second = await shop(auth, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } });
  assert.notEqual(second.path, first.path);
  assert.equal(bucket.objects.has(first.path), false);
  assert.equal(data.storefronts.loja1.logoUrl, second.url);
});

test("uploadImage de produto e removeImage limpam URL e objeto", async () => {
  const data = seed(); const bucket = fakeBucket();
  const shop = shopWith(data, bucket);
  const uploaded = await shop(auth, { action: "uploadImage",
    input: { kind: "product", productId: "prod1", data: jpegDataUrl } });
  assert.match(uploaded.path, /^shop-images\/loja1\/product-prod1-[a-f0-9]+\.jpg$/);
  assert.equal(data.catalogs.loja1.products.prod1.photoUrl, uploaded.url);
  await shop(auth, { action: "removeImage",
    input: { kind: "product", productId: "prod1" } });
  assert.equal(data.catalogs.loja1.products.prod1.photoUrl, "");
  assert.equal(bucket.objects.has(uploaded.path), false);
});

test("uploadImage exige dono aprovado, produto existente e bucket habilitado", async () => {
  const data = seed(); const bucket = fakeBucket();
  const shop = shopWith(data, bucket);
  await assert.rejects(shop(null, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } }), /Entre na sua conta/);
  await assert.rejects(shop({ uid: "pendente" }, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } }), /Acesso pendente/);
  await assert.rejects(shop(auth, { action: "uploadImage",
    input: { kind: "product", productId: "nao-existe", data: jpegDataUrl } }),
    /Salve o produto antes/);
  await assert.rejects(shop(auth, { action: "uploadImage",
    input: { kind: "banner", data: jpegDataUrl } }), /Tipo de imagem inválido/);
  await assert.rejects(shop(auth, { action: "uploadImage",
    input: { kind: "logo", data: "data:image/jpeg;base64,AAAA" } }),
    /JPG, PNG ou WebP/);
  const semBucket = createShop(fakeDb(seed()), () => 1000, null, () => null);
  await assert.rejects(semBucket(auth, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } }),
    /armazenamento de imagens ainda não foi habilitado/);
});

test("bucket inexistente é criado privado na primeira gravação", async () => {
  const data = seed();
  const bucket = fakeBucket("express-entregas-2-testes-midias", { exists: false });
  const shop = shopWith(data, bucket);
  const uploaded = await shop(auth, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } });
  assert.equal(bucket.createCalls.length, 1);
  assert.equal(bucket.createCalls[0].location, "southamerica-east1");
  assert.equal(bucket.createCalls[0].iamConfiguration.publicAccessPrevention, "enforced");
  assert.equal(bucket.createCalls[0].iamConfiguration.uniformBucketLevelAccess.enabled, true);
  assert.equal(bucket.objects.has(uploaded.path), true);
  assert.equal(bucket.makePublicCalls, 0);
});

test("sem permissão para criar bucket: erro claro, sem genérico nem detalhe interno", async () => {
  const bucket = fakeBucket("express-entregas-2-testes-midias", {
    exists: false,
    createError: Object.assign(new Error("storage.buckets.create denied for sa@x"), { code: 403 }),
  });
  const shop = shopWith(seed(), bucket);
  await assert.rejects(shop(auth, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } }), error => {
    assert.equal(error.code, "failed-precondition");
    assert.match(error.message, /armazenamento de imagens ainda não foi habilitado/);
    assert.equal(error.message.includes("sa@x"), false);
    return true;
  });
});

test("falha no save vira mensagem real (403=habilitar, outro=tente de novo)", async () => {
  const denied = shopWith(seed(), fakeBucket("b", {
    saveError: Object.assign(new Error("forbidden"), { code: 403 }) }));
  await assert.rejects(denied(auth, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } }),
    /armazenamento de imagens ainda não foi habilitado/);
  const broken = shopWith(seed(), fakeBucket("b", {
    saveError: Object.assign(new Error("boom interno"), { code: 500 }) }));
  await assert.rejects(broken(auth, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } }), error => {
    assert.equal(error.code, "unavailable");
    assert.match(error.message, /Não foi possível salvar a imagem agora\. Tente novamente/);
    assert.equal(error.message.includes("boom"), false);
    return true;
  });
});

test("leitura pública serve só shop-images com content-type e cache longo", async () => {
  const bucket = fakeBucket();
  const images = createShopImages(() => bucket, ShopError, { baseUrl: BASE, logger: silent });
  const uploaded = await images.upload({ storeUid: "loja1", kind: "logo", data: jpegDataUrl });
  const served = await images.readPublic(uploaded.path);
  assert.deepEqual(served.bytes, jpeg);
  assert.equal(served.contentType, "image/jpeg");
  assert.match(served.cacheControl, /max-age=31536000, immutable/);
  assert.equal((await images.readPublic(`/${uploaded.path}`)).contentType, "image/jpeg");
  // Inexistente e conteúdo que não é imagem do tipo declarado: null.
  assert.equal(await images.readPublic("shop-images/loja1/logo-0000000000000000.jpg"), null);
  bucket.objects.set("shop-images/loja1/logo-fake.jpg", { bytes: Buffer.alloc(64, 7) });
  assert.equal(await images.readPublic("shop-images/loja1/logo-fake.jpg"), null);
});

test("caminho público inválido/privado é recusado", async () => {
  const bucket = fakeBucket();
  bucket.objects.set("private-courier-photos/motoboy1.jpg", { bytes: jpeg });
  bucket.objects.set("store-tracking-logos/abc.jpg", { bytes: jpeg });
  const images = createShopImages(() => bucket, ShopError, { logger: silent });
  for (const path of [
    "private-courier-photos/motoboy1.jpg",
    "store-tracking-logos/abc.jpg",
    "shop-images/loja1/../private-courier-photos/motoboy1.jpg",
    "shop-images/loja1/sub/logo-abc.jpg",
    "shop-images/loja1/logo-abc.gif",
    "shop-images/loja1/logo-abc.jpg/extra",
    "shop-images//logo-abc.jpg",
    "shop-images/loja1/logo abc.jpg",
    "", null, undefined, 42,
  ]) {
    assert.equal(parsePublicPath(path), null, String(path));
    assert.equal(await images.readPublic(path), null, String(path));
  }
  assert.equal(parsePublicPath("shop-images/loja1/product-prod1-0123456789abcdef.png").contentType,
    "image/png");
});

test("download falhando vira unavailable claro, 404 vira null", async () => {
  const images = createShopImages(
    () => fakeBucket("b", { downloadError: Object.assign(new Error("x"), { code: 503 }) }),
    ShopError, { logger: silent });
  await assert.rejects(images.readPublic("shop-images/loja1/logo-0123456789abcdef.jpg"),
    error => error.code === "unavailable" && /indisponível/.test(error.message));
});

test("save 404 (bucket sumiu) cria e grava de novo uma vez", async () => {
  const bucket = fakeBucket("b", {
    saveErrors: [Object.assign(new Error("no bucket"), { code: 404 })] });
  const shop = shopWith(seed(), bucket);
  const uploaded = await shop(auth, { action: "uploadImage",
    input: { kind: "cover", data: jpegDataUrl } });
  assert.equal(bucket.createCalls.length, 1);
  assert.equal(bucket.objects.has(uploaded.path), true);
});
