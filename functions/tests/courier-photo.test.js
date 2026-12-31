"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCourierPhotoService } = require("../courier-photo");
const { DomainError } = require("../domain");

function setup(enabled = true) {
  const profiles = { first: { accessStatus: "pending" }, second: { accessStatus: "approved" },
    blocked: { accessStatus: "blocked" } };
  const objects = new Map();
  const db = { ref: route => ({
    get: async () => ({ val: () => profiles[route.split("/").at(-1)] || null }),
    set: async value => { const uid = route.split("/").at(-2); if (profiles[uid]) profiles[uid].photoRegisteredAt = value; }
  }) };
  const bucket = { file: path => ({
    save: async (bytes, options) => objects.set(path, { bytes, options }),
    download: async () => {
      if (!objects.has(path)) throw Object.assign(new Error("missing"), { code: 404 });
      return [objects.get(path).bytes];
    },
    delete: async () => { objects.delete(path); }
  }) };
  const service = createCourierPhotoService(db, () => enabled ? bucket : null, DomainError);
  return { service, objects, profiles };
}

const bytes = Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(20), Buffer.from([255, 217])]);
const validImageEnvelope = "data:image/jpeg;base64," + bytes.toString("base64");

test("foto de teste é privada, inclusive entre dois motoboys, e permite remoção", async () => {
  const { service, objects, profiles } = setup();
  await service.call({ uid: "first" }, { action: "save", photo: validImageEnvelope });
  assert.ok(profiles.first.photoRegisteredAt > 0);
  assert.equal(objects.get("private-courier-photos/first.jpg").options.metadata.cacheControl, "private, no-store");
  assert.equal((await service.call({ uid: "first" }, { action: "get" })).photo, validImageEnvelope);
  assert.equal((await service.call({ uid: "second" }, { action: "get", uid: "first" })).photo, null);
  await assert.rejects(service.call(null, { action: "get" }), { code: "unauthenticated" });
  await assert.rejects(service.call({ uid: "blocked" }, { action: "get" }), { code: "permission-denied" });
  await service.call({ uid: "first" }, { action: "remove" });
  assert.equal(objects.size, 0);
  assert.equal(profiles.first.photoRegisteredAt, null);
});

test("valida o conteúdo do arquivo e mantém a opção indisponível quando falta o armazenamento", async () => {
  const { service, objects } = setup();
  await assert.rejects(service.call({ uid: "second" }, { action: "save", photo: "data:image/jpeg;base64,eA==" }),
    { code: "invalid-argument" });
  assert.equal(objects.size, 0);
  const disabled = setup(false).service;
  assert.deepEqual(await disabled.call({ uid: "second" }, { action: "get" }), { enabled: false });
  await assert.rejects(disabled.call({ uid: "second" }, { action: "save", photo: validImageEnvelope }),
    { code: "failed-precondition" });
});
