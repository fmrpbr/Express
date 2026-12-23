"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { decodeImage, isOwnPath, MAX_IMAGE_BYTES } = require("../shop-images");

// JPEG mínimo válido para os magic bytes (início FFD8FF, fim FFD9).
const jpeg = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1),
  Buffer.from([0xff, 0xd9]),
]);
const jpegDataUrl = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 2),
]);

function fakeBucket(name = "express-entregas-2-testes-midias") {
  const objects = new Map();
  return {
    name, objects,
    file: path => ({
      save: async (bytes, options) => objects.set(path, { bytes, options, public: false }),
      makePublic: async () => { objects.get(path).public = true; },
      delete: async () => objects.delete(path),
    }),
  };
}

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
  const shop = createShop(fakeDb(data), () => 1000, null, () => bucket);
  const first = await shop(auth, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } });
  assert.match(first.url, /^https:\/\/storage\.googleapis\.com\/express-entregas-2-testes-midias\/shop-images\/loja1\/logo-[a-f0-9]+\.jpg$/);
  assert.equal(data.storefronts.loja1.logoUrl, first.url);
  assert.equal(data.storefronts.loja1.logoPath, first.path);
  assert.equal(bucket.objects.get(first.path).public, true);
  assert.equal(bucket.objects.get(first.path).options.metadata.contentType, "image/jpeg");

  const second = await shop(auth, { action: "uploadImage",
    input: { kind: "logo", data: jpegDataUrl } });
  assert.notEqual(second.path, first.path);
  assert.equal(bucket.objects.has(first.path), false);
  assert.equal(data.storefronts.loja1.logoUrl, second.url);
});

test("uploadImage de produto e removeImage limpam URL e objeto", async () => {
  const data = seed(); const bucket = fakeBucket();
  const shop = createShop(fakeDb(data), () => 1000, null, () => bucket);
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
  const shop = createShop(fakeDb(data), () => 1000, null, () => bucket);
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
