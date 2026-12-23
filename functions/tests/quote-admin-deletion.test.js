'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { applyCommand, DomainError } = require('../domain');
const { deleteAccountWithAuth } = require('../admin-deletion');

const admin = { uid: 'admin', token: { admin: true } };
const store = { uid: 'shop', token: {} };
const courier = { uid: 'rider', token: {} };
const now = Date.parse('2026-12-04T15:00:00Z');
const token = 'b'.repeat(64);

function fixture() {
  return {
    config: { cities: { aracruz: { id: 'aracruz', name: 'Aracruz', enabled: true } } },
    profiles: {
      stores: { shop: { name: 'Loja de teste', address: 'Rua A', cityId: 'aracruz', created: 3 } },
      couriers: { rider: { name: 'Motoboy de teste', cityId: 'aracruz', created: 4 } }
    },
    courierPresence: { rider: { availableForWork: true } }
  };
}

function run(state, auth, action, orderId, input, requestId = action, accountDeletionPhase) {
  return applyCommand(state, auth, { action, orderId, input, requestId }, {
    now, token, newId: 'quote-id', fingerprint: requestId, accountDeletionPhase
  });
}

test('cotação para outro município chega aos motoboys da cidade da loja e segue pelo preço negociado', () => {
  const destination = { city: 'Ibiraçu', clientNeighborhood: 'Centro', serviceType: 'delivery', serviceDate: '2026-12-04' };
  const quoted = run(fixture(), store, 'saveOrder', null, { ...destination, isQuote: true }, 'create-quote').state;
  const id = 'quote-id';
  assert.equal(quoted.orders[id].city, 'IBIRAÇU');
  assert.equal(quoted.orders[id].operationCityId, 'aracruz');
  assert.equal(quoted.cityOperations.aracruz.quoteBoard[id].city, 'IBIRAÇU');
  assert.equal(quoted.cityOperations.ibiracu, undefined);
  const bid = run(quoted, courier, 'send-bid', id, { amount: 25 }).state;
  const accepted = run(bid, store, 'accept-bid', id, { courierId: 'rider', amount: 25 }).state;
  const details = { ...destination, client: 'Pessoa teste', clientStreet: 'Rua B', clientNumber: '10', paymentMethod: 'pix' };
  assert.throws(() => run(accepted, store, 'saveOrder', id, { ...details, city: 'Fundão' }, 'altered-quote'), /negociados/);
  const dispatched = run(accepted, store, 'saveOrder', id, details, 'complete-quote').state;
  assert.equal(dispatched.orders[id].status, 'open');
  assert.equal(dispatched.orders[id].assignedCourierId, 'rider');
  assert.equal(dispatched.orders[id].fee, 25);
  assert.throws(() => run(fixture(), store, 'saveOrder', null, details), /Pedir cotação/);
});

test('exclusão individual exige administrador geral, confirmação e revisão atual', () => {
  const state = fixture();
  state.cityManagers = { shop: { aracruz: true } };
  state.orders = { trip: { storeId: 'shop', orderCode: 'EXP-TESTE', revision: 2 } };
  assert.throws(() => run(state, store, 'deleteOrderPermanently', 'trip', { confirm: true, expectedRevision: 2 }), /administrador geral/);
  assert.throws(() => run(state, admin, 'deleteOrderPermanently', 'trip', { expectedRevision: 2 }), /Confirme/);
  assert.throws(() => run(state, admin, 'deleteOrderPermanently', 'trip', { confirm: true, expectedRevision: 1 }), /mudou/);
  assert.equal(state.orders.trip.revision, 2);
});

test('exclusão de corrida apaga projeções e atualiza a vaga do motoboy sem apagar outra corrida', () => {
  const state = fixture();
  const trip = { orderCode: 'EXP-TESTE', storeId: 'shop', courierId: 'rider', revision: 3, status: 'run', trackingToken: token };
  state.orders = { trip, next: { ...trip, trackingToken: null, queuePosition: 2 } };
  state.cityOperations = { aracruz: { orders: { ...state.orders }, quoteBoard: { trip } } };
  state.storeOrders = { shop: { ...state.orders } };
  state.courierOrders = { rider: { ...state.orders } };
  state.courierOffers = { rider: { trip } };
  state.courierBids = { rider: { trip: { amount: 12 } } };
  state.publicTracking = { [token]: { orderCode: trip.orderCode } };
  state.trackingOrders = { [token]: 'trip' };
  state.trackingMapPoints = { [token]: { lat: -19 } };
  state.pushJobs = { trip: { orderId: 'trip' } };
  state.pushUpdates = { event: { orderId: 'trip' }, other: { orderId: 'next' } };
  state.pushUpdateRetries = { event: { nextAt: now } };
  state.operationReceipts = { shop: { old: { fingerprint: 'old', result: { orderId: 'trip', token } } } };
  state.orderRatings = { trip: { store: { targetRole: 'courier', targetId: 'rider', score: 5 } } };
  state.ratingSummaries = { courier: { rider: { total: 9, count: 2, average: 4.5 } } };
  state.storeCustomersByAddress = { shop: { address: { orders: { trip: true, next: true } } } };
  const input = { confirm: true, expectedRevision: 3 };
  const deleted = run(state, admin, 'deleteOrderPermanently', 'trip', input);
  assert.equal(deleted.result.count, 1);
  assert.deepEqual(Object.keys(deleted.state.orders), ['next']);
  assert.equal(deleted.state.courierOrders.rider.next.queuePosition, 1);
  assert.equal(deleted.state.courierPresence.rider.occupiedSlots, 1);
  assert.equal(deleted.state.storeOrders.shop.trip, undefined);
  assert.equal(deleted.state.cityOperations.aracruz.orders.trip, undefined);
  assert.equal(deleted.state.courierOffers.rider.trip, undefined);
  assert.equal(deleted.state.courierBids.rider.trip, undefined);
  assert.equal(deleted.state.publicTracking[token], undefined);
  assert.equal(deleted.state.trackingMapPoints[token], undefined);
  assert.equal(deleted.state.pushJobs.trip, undefined);
  assert.equal(deleted.state.pushUpdateRetries.event, undefined);
  assert.ok(deleted.state.pushUpdates.other);
  assert.deepEqual(deleted.state.operationReceipts.shop.old, { fingerprint: 'old', orderDeleted: true });
  assert.throws(() => run(deleted.state, store, 'saveOrder', null, {}, 'old'), /excluído definitivamente/);
  assert.equal(deleted.state.ratingSummaries.courier.rider.average, 4);
  assert.deepEqual(deleted.state.storeCustomersByAddress.shop.address.orders, { next: true });
  assert.deepEqual(run(deleted.state, admin, 'deleteOrderPermanently', 'trip', input).result, deleted.result);
});

test('viagens vinculadas são apagadas juntas mediante confirmação e corridas integradas são protegidas', () => {
  const state = fixture();
  state.orders = {
    trip: { storeId: 'shop', returnOrderId: 'return', roundtripGroupId: 'trip', revision: 1 },
    return: { storeId: 'shop', roundtripGroupId: 'trip', revision: 4 },
    integrated: { storeId: 'shop', externalOrder: { sourceKey: 'provider' }, revision: 0 }
  };
  assert.throws(() => run(state, admin, 'deleteOrderPermanently', 'return', { confirm: true, expectedRevision: 4 }), /viagens vinculadas/);
  assert.throws(() => run(state, admin, 'deleteOrderPermanently', 'integrated', { confirm: true, expectedRevision: 0 }), /integração/);
  const deleted = run(state, admin, 'deleteOrderPermanently', 'return', { confirm: true, expectedRevision: 4, includeGroup: true });
  assert.equal(deleted.result.count, 2);
  assert.deepEqual(Object.keys(deleted.state.orders), ['integrated']);
});

test('cadastro vinculado é preservado e uma falha do Auth permite concluir a exclusão com segurança', async () => {
  let state = fixture();
  state.orders = { trip: { storeId: 'shop', courierId: 'rider' } };
  state.fcmTokens = { rider: { phone: { token: 'token-de-teste' } }, shop: { phone: {} } };
  state.storeFavorites = { shop: { rider: { name: 'Motoboy de teste' } } };
  const command = { action: 'deleteAccountPermanently', requestId: 'remove-user', input: { uid: 'rider', role: 'courier', confirm: true, expectedCreated: 4 } };
  const execute = (auth, command, _, phase) => {
    const next = run(state, auth, command.action, command.orderId, command.input, command.requestId, phase);
    state = next.state;
    return next.result;
  };
  let authDeleted = false;
  let attempt = 0;
  const identity = {
    getUser: async () => {
      if (authDeleted) throw Object.assign(new Error('conta inexistente'), { code: 'auth/user-not-found' });
      return { uid: 'rider' };
    },
    deleteUser: async uid => {
      assert.equal(uid, 'rider');
      attempt++;
      if (attempt === 1) throw new Error('falha temporária');
      if (authDeleted) throw Object.assign(new Error('conta inexistente'), { code: 'auth/user-not-found' });
      authDeleted = true;
    }
  };
  const remove = auth => deleteAccountWithAuth(auth, command, execute, identity, DomainError);
  await assert.rejects(remove(store), /administrador geral/);
  await assert.rejects(remove(admin), /vinculada/);
  assert.equal(attempt, 0);
  delete state.orders.trip;
  await assert.rejects(remove(admin), /pendente/);
  assert.equal(state.profiles.couriers.rider.accessStatus, 'blocked');
  assert.equal(state.profiles.couriers.rider.deletionPending, true);
  assert.throws(() => run(state, admin, 'setAccountAccess', null,
    { uid: 'rider', role: 'courier', status: 'approved', expectedStatus: 'blocked' }), /processo de exclusão/);
  assert.equal((await remove(admin)).deleted, true);
  assert.equal(authDeleted, true);
  assert.equal(state.profiles.couriers.rider, undefined);
  assert.equal(state.fcmTokens.rider, undefined);
  assert.ok(state.fcmTokens.shop);
  assert.equal(state.storeFavorites.shop.rider, undefined);
  assert.equal((await remove(admin)).deleted, true);
  assert.throws(() => run(state, courier, 'createProfile', null, { role: 'courier' }), /excluída/);
});
