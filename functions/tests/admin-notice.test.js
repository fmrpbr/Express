"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { applyCommand } = require("../domain");

const admin = { uid: "admin", token: { admin: true } };
const now = 1800000000000;
const form = { kind: "app-update", title: "Nova versão disponível", body: "Atualize o app Express.", hours: 24 };
const fixture = {
  profiles: { stores: { shop: { name: "Loja" } } },
  systemNotices: { rain_active: { title: "Chuva", createdAt: now - 10, expiresAt: now + 60000 } }
};
const run = (state, auth, action, input, requestId, at = now) =>
  applyCommand(state, auth, { action, input, requestId }, { now: at, newId: requestId, fingerprint: requestId });

test("só o administrador geral publica e encerra avisos em destaque", () => {
  for (const action of ["publishAdminNotice", "endAdminNotice"]) {
    assert.throws(() => run(fixture, { uid: "shop", token: {} }, action, form, "unauthorized"), /administrador geral/);
  }
  assert.throws(() => run(fixture, admin, "publishAdminNotice", { ...form, hours: 99 }, "duration"), /período/);
  assert.throws(() => run(fixture, admin, "publishAdminNotice", { ...form, title: " " }, "empty"), /título/);
});

test("novos destaques substituem o anterior e podem ser encerrados sem afetar os avisos automáticos", () => {
  const first = run(fixture, admin, "publishAdminNotice", form, "first");
  assert.deepEqual(first.state.systemNotices.admin_first, {
    source: "admin", topic: "express-admin-notice", kind: "app-update", title: form.title, body: form.body,
    createdAt: now, expiresAt: now + 86400000
  });
  assert.equal(first.state.pushUpdates, undefined);
  assert.deepEqual(run(first.state, admin, "publishAdminNotice", form, "first").result, first.result);
  const second = run(first.state, admin, "publishAdminNotice", { ...form, kind: "notice", hours: 1 }, "second", now + 1);
  assert.equal(second.state.systemNotices.admin_first.supersededAt, now + 1);
  const ended = run(second.state, admin, "endAdminNotice", { noticeId: "admin_second" }, "end", now + 2);
  assert.equal(ended.state.systemNotices.admin_second.expiresAt, now + 2);
  assert.equal(ended.state.systemNotices.admin_second.endedAt, now + 2);
  assert.deepEqual(ended.state.systemNotices.rain_active, fixture.systemNotices.rain_active);
  assert.throws(() => run(ended.state, admin, "endAdminNotice", { noticeId: "rain_active" }, "invalid"), /não encontrado/);
});
