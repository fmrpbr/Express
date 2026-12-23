'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { applyCommand, setTrackingArrivalPreference } = require('../domain');
const { createPublicDeliveryRoute } = require('../public-delivery-route');

const now = Date.parse('2026-11-30T16:30:00Z');
const token = 'ab'.repeat(32);
const location = { lat: -19.8, lng: -40.2, updatedAt: now - 1000 };

function fixture() {
  const order = {
    orderCode: 'EXP-TEST', clientStreet: 'Rua de Teste', clientNumber: '10', city: 'Aracruz',
    storeId: 'store', courierId: 'courier', status: 'run', serviceType: 'delivery',
    trackingToken: token, trackingExpiresAt: now + 600000, queuePosition: 1, revision: 0,
    accepted: now - 10000, picked: now - 5500, location
  };
  return {
    orders: { delivery: order }, trackingOrders: { [token]: 'delivery' },
    publicTracking: { [token]: { status: 'run', phase: 'to-delivery', revoked: false, expiresAt: order.trackingExpiresAt, location } },
    profiles: { stores: { store: { name: 'Loja de teste' } },
      couriers: { courier: { name: 'Motoboy de teste' }, other: { name: 'Outra conta' } } }
  };
}

function alert(state, action, attempt, uid = 'courier') {
  const requestId = 'arrival_' + attempt;
  const command = { action, orderId: 'delivery', requestId, input: {} };
  return applyCommand(state, { uid }, command, { now: now + attempt * 1000, fingerprint: JSON.stringify(command) });
}

test('the first arrival notice and two resends are logged once and projected without customer data', () => {
  const first = alert(fixture(), 'arrived', 1);
  assert.deepEqual(first.result.arrivalNotice, { status: 'published', count: 1 });
  assert.equal(first.state.publicTracking[token].arrivalAlertsEnabled, true);
  assert.deepEqual(first.state.publicTracking[token].arrivalNotice, { number: 1, at: now + 1000 });
  const repeated = alert(first.state, 'arrived', 1);
  assert.equal(Object.keys(repeated.state.orders.delivery.arrivalAlerts.attempts).length, 1);
  assert.throws(() => alert(first.state, 'resend-arrival', 2, 'other'), /motoboy|corrida/i);
  const second = alert(first.state, 'resend-arrival', 2);
  const third = alert(second.state, 'resend-arrival', 3);
  const fourth = alert(third.state, 'resend-arrival', 4);
  assert.deepEqual(fourth.result.arrivalNotice, { status: 'limit', count: 3 });
  assert.equal(third.state.storeOrders.store.delivery.arrivalAlerts.attempts.notice3.at, now + 3000);
  assert.equal(third.state.orderEvents.delivery.courier_arrival_3.arrivalNotice.count, 3);
  assert.equal(fourth.state.publicTracking[token].arrivalNotice.number, 3);
  assert.equal(fourth.state.publicTracking[token].clientStreet, undefined);
  const finished = alert(fourth.state, 'finish', 5);
  assert.equal(finished.state.storeOrders.store.delivery.status, 'done');
  assert.equal(Object.keys(finished.state.storeOrders.store.delivery.arrivalAlerts.attempts).length, 3);
  assert.equal(finished.state.publicTracking[token].arrivalNotice, null);
});

test('a client can opt out before pickup and both the preference and a suppressed attempt appear in the order', () => {
  const state = fixture();
  delete state.trackingOrders[token];
  state.publicTracking[token].phase = 'at-store';
  state.orders.delivery.picked = null;
  const muted = setTrackingArrivalPreference(state, token, false, now);
  assert.equal(muted.state.publicTracking[token].arrivalAlertsEnabled, false);
  assert.equal(muted.state.orders.delivery.arrivalAlerts.disabledAt, now);
  assert.equal(state.orders.delivery.arrivalAlerts, undefined);
  assert.equal(Object.values(muted.state.orderEvents.delivery)[0].actorType, 'tracking-link');
  const noop = setTrackingArrivalPreference(muted.state, token, false, now + 10);
  assert.equal(noop.state, muted.state);
  muted.state.orders.delivery.picked = now + 20;
  const suppressed = alert(muted.state, 'arrived', 1);
  assert.deepEqual(suppressed.result.arrivalNotice, { status: 'disabled', count: 0 });
  assert.equal(suppressed.state.orders.delivery.arrivalAlerts.lastSuppressedAt, now + 1000);
  assert.equal(suppressed.state.publicTracking[token].arrivalNotice, null);
  const restored = setTrackingArrivalPreference(suppressed.state, token, true, now + 1500);
  assert.equal(restored.state.orders.delivery.arrivalAlerts.disabledAt, now);
  const sent = alert(restored.state, 'resend-arrival', 2);
  assert.equal(sent.result.arrivalNotice.count, 1);
});

test('revoked, expired and terminal tracking links cannot change preferences', () => {
  assert.equal(setTrackingArrivalPreference(fixture(), 'x', false, now), null);
  const state = fixture();
  assert.equal(setTrackingArrivalPreference(state, token, false, now + 600000), null);
  state.orders.delivery.status = 'done';
  assert.equal(setTrackingArrivalPreference(state, token, false, now), null);
  state.orders.delivery.status = 'run';
  state.publicTracking[token].revoked = true;
  assert.equal(setTrackingArrivalPreference(state, token, false, now), null);
});

test('the validated tracking link still returns the cached destination when the route limit is reached', async () => {
  const state = fixture();
  const destination = { lat: -19.81, lng: -40.21 };
  state.trackingMapPoints = { [token]: { ...destination, expiresAt: state.publicTracking[token].expiresAt } };
  state.trackingEstimateLimits = { delivery: now - 1000 };
  const db = { ref(path) {
    const [collection, id] = path.split('/');
    const value = state[collection]?.[id];
    return { get: async () => ({ val: () => value }), transaction: async run => ({ committed: run(value) !== undefined }) };
  } };
  const route = createPublicDeliveryRoute(db, () => 'test', async () => assert.fail('Route must not exceed its limit'), () => now);
  assert.deepEqual(await route(token), { phase: 'to-delivery', destination });
  state.publicTracking[token].arrivedAt = now;
  assert.deepEqual(await route(token), { phase: 'to-delivery', destination });
  state.publicTracking[token].revoked = true;
  assert.equal(await route(token), null);
});
