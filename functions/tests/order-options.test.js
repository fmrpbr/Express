'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { applyCommand } = require('../domain');
const { SEDE, mismatchedNeighborhoodZones } = require('../tariffs');
const defaultRates = require('../default-rates.json');

const now = Date.parse('2026-11-30T14:00:00Z');
const delivery = {
  serviceType: 'delivery', serviceDate: '2026-11-30', city: 'Aracruz', client: 'Ana Fictícia', phone: '',
  clientStreet: 'Rua das Flores', clientNumber: '25', clientNeighborhood: 'Centro', clientReference: 'Ap 2',
  selectedZone: SEDE, paymentMethod: 'pix'
};

function shops() {
  return { profiles: { stores: {
    store: { name: 'Loja fictícia', address: 'Rua da Loja, 5', accessStatus: 'approved' },
    other: { name: 'Outra loja', address: 'Rua da Loja, 3', accessStatus: 'approved' }
  } } };
}

function run(state, uid, action, id, input, newId = 'orderFirst') {
  const command = { action, requestId: `${action}_${newId}`, input, ...(id && { orderId: id }) };
  return applyCommand(state, { uid }, command, { now, newId, fingerprint: JSON.stringify(command) });
}

test('the active tariff matches the exact neighborhood or offers each known subsection', () => {
  const matches = (name, zone = SEDE) => mismatchedNeighborhoodZones({
    clientNeighborhood: name, selectedZone: zone
  }, defaultRates);
  assert.deepEqual(matches('  Cupido '), ['Cupido (Até viaduto)', 'Cupido (Após viaduto)']);
  assert.deepEqual(matches('Cupido - ATE VIADUTO'), ['Cupido (Até viaduto)']);
  assert.deepEqual(matches('Cupido - ATE VIADUTO', 'Cupido (Após viaduto)'), ['Cupido (Até viaduto)']);
  assert.deepEqual(matches('Cupido', 'Cupido (Após viaduto)'), []);
  assert.deepEqual(matches('GUARANA'), ['Guaraná']);
  assert.deepEqual(matches('CUPIDO NOVO'), []);
  assert.deepEqual(matches('Centro'), []);
});

test('only a confirmed general admin can mark live operations once without altering records', () => {
  const state = run(shops(), 'store', 'saveOrder', null, delivery).state;
  const command = { action: 'startLiveOperations', requestId: 'startup', input: { confirm: true } };
  const context = { now, fingerprint: 'start-live' };
  assert.throws(() => applyCommand(state, { uid: 'store' }, command, context), /administrador geral/);
  const admin = { uid: 'admin', token: { admin: true } };
  assert.throws(() => applyCommand(state, admin, { ...command, input: {} }, context), /Confirme/);
  const { state: live, result } = applyCommand(state, admin, command, context);
  assert.equal(result.operationsStartedAt, now);
  assert.equal(live.adminEvents.admin_startup.at, now);
  assert.deepEqual(live.orders, state.orders);
  assert.deepEqual(applyCommand(live, admin, command, context).result, result);
  assert.throws(() => applyCommand(live, admin, { ...command, requestId: 'again' }, context), /já foi registrado/);
});

test('new manual orders and changed neighborhoods must agree with the city tariff', () => {
  const state = shops();
  state.config = { cities: { aracruz: { id: 'aracruz', name: 'Aracruz', enabled: true, rates: {
    ...defaultRates, zones: { ...defaultRates.zones, 'Cupido (Até viaduto)': 12, 'Região Fictícia': 22 }
  } } } };
  const cupido = { ...delivery, clientNeighborhood: 'Cupido' };
  assert.throws(() => run(state, 'store', 'saveOrder', null, cupido), /Cupido \(Até viaduto\).*Cupido \(Após viaduto\)/);
  assert.throws(() => run(state, 'store', 'saveOrder', null, {
    ...cupido, selectedZone: 'Santa Joana'
  }), /trecho correto/);
  assert.throws(() => run(state, 'store', 'saveOrder', null, {
    ...delivery, clientNeighborhood: 'Regiao Ficticia'
  }), /Região Fictícia/);
  const selectedZone = 'Cupido (Até viaduto)';
  const correct = run(state, 'store', 'saveOrder', null, { ...cupido, selectedZone, expectedFee: 12 });
  assert.equal(correct.state.orders.orderFirst.priceSnapshot.zone, selectedZone);
  const local = run(state, 'store', 'saveOrder', null, delivery);
  assert.throws(() => run(local.state, 'store', 'saveOrder', 'orderFirst', cupido, 'editStep'), /novo pedido/);
  const legacy = local.state.orders.orderFirst;
  legacy.clientNeighborhood = 'CUPIDO';
  const edited = run(local.state, 'store', 'saveOrder', 'orderFirst', { ...cupido, notes: 'Novo recado' }, 'editNotes');
  assert.equal(edited.state.orders.orderFirst.fee, legacy.fee);
});

test('identical manual customers are suggested and only link orders when the store confirms', () => {
  const first = run(shops(), 'store', 'saveOrder', null, delivery);
  assert.equal(first.result.customerMatch, undefined);
  const second = run(first.state, 'store', 'saveOrder', null, {
    ...delivery, client: 'ANA FICTICIA', clientStreet: ' rua das  flores ', manualOrigin: 'ifood'
  }, 'orderSecond');
  assert.equal(second.result.customerMatch, true);
  const customer = state => Object.values(state.storeCustomersByAddress.store)[0];
  assert.deepEqual(customer(second.state).orders, { orderFirst: true });
  assert.equal(second.state.orders.orderSecond.phone, '');
  assert.equal(second.state.orders.orderSecond.manualOrigin, 'ifood');
  assert.equal(second.state.orders.orderSecond.externalOrder, undefined);
  assert.throws(() => run(second.state, 'other', 'mergeManualCustomer', 'orderSecond', {}), /outra loja/);
  const merged = run(second.state, 'store', 'mergeManualCustomer', 'orderSecond', {});
  assert.deepEqual(customer(merged.state).orders, { orderFirst: true, orderSecond: true });
  const distinct = run(merged.state, 'store', 'saveOrder', null, { ...delivery, clientReference: 'Ap 3' }, 'orderThird');
  assert.equal(distinct.result.customerMatch, undefined);
  assert.equal(Object.keys(distinct.state.storeCustomersByAddress.store).length, 2);
  const separateShop = run(distinct.state, 'other', 'saveOrder', null, delivery, 'orderOther');
  assert.equal(separateShop.result.customerMatch, undefined);
});

test('the address can be linked to an existing phone directory entry without changing the delivery contact', () => {
  const state = shops();
  state.storeCustomers = { store: { '5527999000000': {
    name: delivery.client, street: delivery.clientStreet, number: delivery.clientNumber,
    neighborhood: delivery.clientNeighborhood, city: delivery.city, reference: delivery.clientReference
  } } };
  const created = run(state, 'store', 'saveOrder', null, delivery);
  assert.equal(created.result.customerMatch, true);
  const merged = run(created.state, 'store', 'mergeManualCustomer', 'orderFirst', {});
  const [customer] = Object.values(merged.state.storeCustomersByAddress.store);
  assert.equal(customer.phoneCustomerKey, '5527999000000');
  assert.equal(merged.state.orders.orderFirst.phone, '');
});

test('urgency accepts R$ 3,00, preserves the offer status and is charged once on two trips', () => {
  const normal = run(shops(), 'store', 'saveOrder', null, delivery).state.orders.orderFirst;
  const expectedFee = normal.fee + 3;
  const urgent = run(shops(), 'store', 'saveOrder', null, { ...delivery, urgencyCents: 300, expectedFee });
  const order = urgent.state.orders.orderFirst;
  assert.equal(order.fee, expectedFee);
  assert.equal(order.urgencyFee, 3);
  assert.equal(order.priceSnapshot.baseFee, normal.fee);
  assert.equal(order.priceSnapshot.fee, expectedFee);
  assert.equal(urgent.state.availableOrders.orderFirst.urgencyFee, 3);
  assert.equal(order.status, normal.status);
  assert.equal(order.created, normal.created);
  for (const urgencyCents of [299, -1, 300.5, '300']) {
    assert.throws(() => run(shops(), 'store', 'saveOrder', null, { ...delivery, urgencyCents }), /R\$ 3,00/);
  }
  assert.throws(() => run(shops(), 'store', 'saveOrder', null, { ...delivery, urgencyCents: 300, expectedFee: normal.fee }), /valor da corrida mudou/);

  const roundtrip = run(shops(), 'store', 'saveOrder', null, { ...delivery, serviceType: 'roundtrip', urgencyCents: 300 }).state.orders;
  assert.equal(roundtrip.orderFirst.urgencyFee, 3);
  assert.equal(roundtrip.orderFirst_return.urgencyFee, undefined);
  assert.equal(roundtrip.orderFirst.roundtripTotalFee, roundtrip.orderFirst.fee + roundtrip.orderFirst_return.fee);
  assert.equal(roundtrip.orderFirst.fee - roundtrip.orderFirst_return.fee, 3);
});
