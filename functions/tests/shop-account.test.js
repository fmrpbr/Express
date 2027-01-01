"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { NOW, seed, customer, orderInput, fakeMercadoPagoFetch } = require("./shop-fixture.cjs");

// Banco falso mínimo, mesmo padrão de shop-customers.test.js.
function fakeDb(data) {
  const parts = path => String(path || "").split("/").filter(Boolean);
  const node = path => parts(path).reduce((acc, part) => acc?.[part], data) ?? null;
  const ensure = path => parts(path).reduce((acc, part) => (acc[part] ??= {}), data);
  const setAt = (path, value) => {
    const list = parts(path);
    if (!list.length) return;
    const last = list.pop();
    if (value === null || value === undefined) delete ensure(list.join("/"))[last];
    else ensure(list.join("/"))[last] = structuredClone(value);
  };
  const query = (path, field, mode, value, limit) => ({
    once: async () => {
      let entries = Object.entries(node(path) || {})
        .filter(([, item]) => mode === "equal"
          ? item?.[field] === value
          : typeof item?.[field] === "number" && item[field] <= value);
      if (limit) entries = entries.slice(0, limit);
      return { val: () => structuredClone(Object.fromEntries(entries)) };
    },
    limitToFirst: count => query(path, field, mode, value, count),
  });
  return {
    data,
    ref: path => ({
      once: async () => ({ val: () => structuredClone(node(path)) }),
      set: async value => setAt(path, value),
      update: async values => {
        for (const [child, value] of Object.entries(values)) {
          setAt(parts(path).length ? `${path}/${child}` : child, value);
        }
      },
      remove: async () => setAt(path, null),
      transaction: async update => {
        const actual = structuredClone(node(path));
        let next = update(null);
        if (next === undefined) {
          return { committed: false,
            snapshot: { val: () => structuredClone(node(path)) } };
        }
        if (actual !== null) {
          next = update(actual);
          if (next === undefined) {
            return { committed: false,
              snapshot: { val: () => structuredClone(node(path)) } };
          }
        }
        setAt(path, next);
        return { committed: true,
          snapshot: { val: () => structuredClone(node(path)) } };
      },
      orderByChild: field => ({
        equalTo: value => query(path, field, "equal", value),
        endAt: value => query(path, field, "end", value),
      }),
    }),
  };
}

function setup() {
  const data = seed();
  let now = NOW;
  const shop = createShop(fakeDb(data), () => now, null, null, { mercadoPagoFetch: fakeMercadoPagoFetch().fetchImpl });
  const account = (auth, input) => shop(auth,
    { action: "customerAccount", input });
  return { data, shop, account, setNow: value => { now = value; } };
}
const PHONE = "27999990001";
const DEVICE = "aparelho-reconhecido-1";
const DEVICE2 = "aparelho-novo-0000002";
const smsAuth = (phone = PHONE, at = NOW) => ({
  uid: "firebase-phone-user",
  token: { phone_number: `+55${phone}`, auth_time: at / 1000,
    firebase: { sign_in_provider: "phone" } },
});
const registerInput = (overrides = {}) => ({
  operation: "register", name: "Maria Exemplo", phone: PHONE,
  email: "maria@exemplo.com",
  password: "senha-forte-1", consentAccepted: true, deviceId: DEVICE,
  addresses: [{ label: "Casa", cep: "29190-000", street: "Rua das Flores", number: "10",
    complement: "", reference: "Perto da praça", neighborhood: "Guanabara",
    zone: "Sede e Bairros", isPrimary: true }],
  ...overrides,
});

test("conta e-mail+senha: cadastro fora do pedido, hash e sessão", async () => {
  const { data, account } = setup();
  await assert.rejects(account(null, registerInput({ consentAccepted: false })),
    /aceite os termos/);
  await assert.rejects(account(null, registerInput({ password: "curta" })),
    /pelo menos 8/);
  const created = await account(null, registerInput());
  assert.equal(created.created, true);
  assert.equal(created.account.phone, PHONE);
  assert.equal(created.account.addresses[0].neighborhood, "Guanabara");
  assert.equal(created.account.addresses[0].cep, "29190-000");
  assert.ok(created.accountToken && created.expressToken);
  const stored = Object.values(data.shopCustomerAccounts)[0];
  assert.equal(stored.password.algo, "scrypt");
  assert.ok(!JSON.stringify(data).includes("senha-forte-1"));
  assert.ok(!JSON.stringify(data).includes(created.accountToken));
  await assert.rejects(account(null, registerInput()), /já tem conta/);
  const session = await account(null, { operation: "session",
    accountToken: created.accountToken, deviceId: DEVICE });
  assert.equal(session.account.name, "Maria Exemplo");
  await assert.rejects(account(null, { operation: "session",
    accountToken: created.accountToken, deviceId: DEVICE2 }), /Sessão expirada/);
});

test("login aparelho reconhecido só senha; novo exige SMS Firebase", async () => {
  const { account } = setup();
  await account(null, registerInput());
  await assert.rejects(account(null, { operation: "login", phone: PHONE,
    password: "errada-123", deviceId: DEVICE }), /incorretos/);
  const same = await account(null, { operation: "login", phone: PHONE,
    password: "senha-forte-1", deviceId: DEVICE });
  assert.ok(same.accountToken);
  assert.equal(same.requiresSms, undefined);
  const fresh = await account(null, { operation: "login", phone: PHONE,
    password: "senha-forte-1", deviceId: DEVICE2 });
  assert.equal(fresh.requiresSms, true);
  assert.equal(fresh.reason, "unrecognized-device");
  await assert.rejects(account(null, { operation: "confirmSmsLogin",
    phone: PHONE, deviceId: DEVICE2, challenge: fresh.challenge }),
  /Código SMS não confirmado/);
  await assert.rejects(account(smsAuth("27999990002"),
    { operation: "confirmSmsLogin", phone: PHONE, deviceId: DEVICE2,
      challenge: fresh.challenge }), /Código SMS não confirmado/);
  const confirmed = await account(smsAuth(), { operation: "confirmSmsLogin",
    phone: PHONE, deviceId: DEVICE2, challenge: fresh.challenge });
  assert.ok(confirmed.accountToken);
  // Depois do SMS, o aparelho novo vira reconhecido.
  const again = await account(null, { operation: "login", phone: PHONE,
    password: "senha-forte-1", deviceId: DEVICE2 });
  assert.ok(again.accountToken);
});

test("tentativas erradas travam e recuperação SMS troca a senha", async () => {
  const { account, setNow } = setup();
  await account(null, registerInput());
  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(account(null, { operation: "login", phone: PHONE,
      password: "errada-123", deviceId: DEVICE }), /incorretos/);
  }
  await assert.rejects(account(null, { operation: "login", phone: PHONE,
    password: "senha-forte-1", deviceId: DEVICE }), /Muitas tentativas/);
  await assert.rejects(account(null, { operation: "resetPassword",
    phone: PHONE, password: "nova-senha-2", deviceId: DEVICE2 }),
  /Confirme o código SMS/);
  const reset = await account(smsAuth(), { operation: "resetPassword",
    phone: PHONE, password: "nova-senha-2", deviceId: DEVICE2 });
  assert.ok(reset.accountToken);
  setNow(NOW + 16 * 60 * 1000);
  await assert.rejects(account(null, { operation: "login", phone: PHONE,
    password: "senha-forte-1", deviceId: DEVICE }), /incorretos/);
  const login = await account(null, { operation: "login", phone: PHONE,
    password: "nova-senha-2", deviceId: DEVICE2 });
  assert.ok(login.accountToken);
});

test("cadastro rápido existente só é reivindicado com sessão ou SMS", async () => {
  const { data, shop, account } = setup();
  const order = await shop(null, { action: "createOrder", input: orderInput({
    customerConsent: { explicit: true, reuse: true, storeOffers: true,
      expressOffers: true, crossStore: true },
  }) });
  const claim = await account(null, registerInput());
  assert.equal(claim.requiresSms, true);
  assert.equal(claim.reason, "claim");
  assert.equal(data.shopCustomerAccounts, undefined);
  const created = await account(smsAuth(), registerInput({
    stores: [{ slug: "loja-exemplo",
      customerToken: order.customerProfile.customerToken }],
  }));
  assert.equal(created.created, true);
  assert.equal(created.includedStores, 1);
  assert.equal(created.account.addresses[0].street, "Rua das Flores");
  // Login em aparelho novo restaura o token da loja vinculada.
  const fresh = await account(null, { operation: "login", phone: PHONE,
    password: "senha-forte-1", deviceId: DEVICE2 });
  const confirmed = await account(smsAuth(), { operation: "confirmSmsLogin",
    phone: PHONE, deviceId: DEVICE2, challenge: fresh.challenge });
  assert.equal(confirmed.stores.length, 1);
  const profile = await shop(null, { action: "customerProfile",
    input: confirmed.stores[0] });
  assert.equal(profile.profile.orders.length, 1);
});

test("pedido com conta reaproveita aceite e não duplica perfil da loja", async () => {
  const { data, shop, account } = setup();
  const created = await account(null, registerInput());
  const order = await shop(null, { action: "createOrder", input: orderInput({
    accountToken: created.accountToken, accountDeviceId: DEVICE,
  }) });
  assert.equal(order.customerProfile.saved, true);
  assert.equal(order.customerProfile.accountLinked, true);
  assert.equal(Object.values(data.shopCustomers.loja1).length, 1);
  const profile = Object.values(data.shopCustomers.loja1)[0];
  assert.equal(profile.summary.orders, 1);
  assert.equal(profile.consents.reuse.granted, true);
  const byAccount = await shop(null, { action: "customerProfile", input: {
    slug: "loja-exemplo", accountToken: created.accountToken,
    accountDeviceId: DEVICE,
  } });
  assert.equal(byAccount.profile.orders.length, 1);
  assert.equal(byAccount.account.phone, PHONE);
  // Telefone do pedido diferente do celular da conta não usa a conta.
  const other = await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-outro-telefone",
    customer: { ...customer, phone: "27999990009" },
    accountToken: created.accountToken, accountDeviceId: DEVICE,
  }) });
  assert.equal(other.customerProfile, null);
});

test("atualizar consentimento, trocar senha, sair e apagar conta", async () => {
  const { data, account } = setup();
  const created = await account(null, registerInput());
  const authInput = { accountToken: created.accountToken, deviceId: DEVICE };
  const updated = await account(null, { operation: "update", ...authInput,
    consent: { crossStore: false, expressOffers: false } });
  assert.equal(updated.account.consent.crossStore, false);
  assert.deepEqual(data.shopExpressReuse, {});
  await assert.rejects(account(null, { operation: "changePassword",
    ...authInput, currentPassword: "errada-123", password: "outra-senha-3" }),
  /Senha atual incorreta/);
  const changed = await account(null, { operation: "changePassword",
    ...authInput, currentPassword: "senha-forte-1",
    password: "outra-senha-3" });
  assert.ok(changed.accountToken);
  await assert.rejects(account(null, { operation: "session", ...authInput }),
    /Sessão expirada/);
  await account(null, { operation: "logout",
    accountToken: changed.accountToken, deviceId: DEVICE });
  await assert.rejects(account(null, { operation: "session",
    accountToken: changed.accountToken, deviceId: DEVICE }), /Sessão expirada/);
  const login = await account(null, { operation: "login", phone: PHONE,
    password: "outra-senha-3", deviceId: DEVICE });
  await assert.rejects(account(null, { operation: "delete",
    accountToken: login.accountToken, deviceId: DEVICE,
    password: "errada-123" }), /não foi apagada/);
  const deleted = await account(null, { operation: "delete",
    accountToken: login.accountToken, deviceId: DEVICE,
    password: "outra-senha-3" });
  assert.equal(deleted.deleted, true);
  assert.deepEqual(data.shopCustomerAccounts, {});
});

test("saída revoga todas as sessões deste aparelho e mantém a outra sessão e o cadastro",async()=>{
  const {account}=setup();
  const initial=await account(null,registerInput());
  const login=deviceId=>account(null,{operation:"login",phone:PHONE,password:"senha-forte-1",deviceId});
  const second=await login(DEVICE);
  const challenge=await login(DEVICE2);
  const other=await account(smsAuth(),{operation:"confirmSmsLogin",phone:PHONE,
    deviceId:DEVICE2,challenge:challenge.challenge});
  const session=(accountToken,deviceId)=>account(null,{operation:"session",accountToken,deviceId});
  await assert.rejects(session(initial.accountToken,undefined),/Aparelho inválido/);
  await assert.rejects(session(initial.accountToken,DEVICE2),/Sessão expirada/);
  await account(null,{operation:"logout",deviceId:DEVICE,accountToken:second.accountToken});
  for(const token of [initial.accountToken,second.accountToken])
    await assert.rejects(session(token,DEVICE),/Sessão expirada/);
  const remaining=await session(other.accountToken,DEVICE2);
  assert.equal(remaining.account.name,initial.account.name);
  assert.deepEqual(remaining.account.addresses,initial.account.addresses);
});

test("cadastro exige e-mail e WhatsApp; login por e-mail e legado por celular", async () => {
  const { data, account } = setup();
  await assert.rejects(account(null, registerInput({ email: "" })),
    /e-mail válido/);
  await assert.rejects(account(null, registerInput({ email: "sem-arroba" })),
    /e-mail válido/);
  const created = await account(null, registerInput());
  assert.equal(created.account.email, "maria@exemplo.com");
  assert.ok(!JSON.stringify(data.shopCustomerAccountEmails)
    .includes("maria@exemplo.com"));
  const byEmail = await account(null, { operation: "login",
    email: "MARIA@exemplo.com", password: "senha-forte-1",
    deviceId: DEVICE });
  assert.ok(byEmail.accountToken);
  await assert.rejects(account(null, registerInput({
    phone: "27999990002" })), /e-mail já tem conta/);
});
