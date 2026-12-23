"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const WebPush = require("../../../public/web-push-environment");

function browser(userAgent, standalone, notifications = true) {
  return {
    navigator: { userAgent, platform: "iPhone", standalone, serviceWorker: {} },
    matchMedia: () => ({ matches: standalone }),
    isSecureContext: true,
    PushManager: notifications ? {} : null,
    Notification: notifications ? { permission: "default" } : null
  };
}

test("iOS Web Push needs a supported installed app and capability detection", () => {
  const iPhone = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) Version/16.4 Mobile Safari";
  assert.deepEqual(WebPush.inspect(browser(iPhone, true)), { apple: true, installed: true, ready: true });
  assert.match(WebPush.inspect(browser(iPhone, false)).message, /Tela de Início/);
  assert.match(WebPush.inspect(browser(iPhone.replace("16_4", "16_3"), true)).message, /16\.4/);
  assert.equal(WebPush.inspect(browser(iPhone, true, false)).ready, false);
});

test("VAPID is an uncompressed public point with standard base64url size", () => {
  assert.equal(WebPush.validKey(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url")), true);
  assert.equal(WebPush.validKey(Buffer.alloc(65, 1).toString("base64url")), false);
  assert.equal(WebPush.validKey("invalid"), false);
});
