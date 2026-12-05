const assert = require('node:assert/strict');
const test = require('node:test');
const { decide } = require('../../browser/web-notification-sound.js');

test('browser sounds default to a short tone and group all categories within eight seconds', () => {
  const first = decide({}, 'order', { now: 1000 });
  assert.equal(first.mode, 'short');
  assert.deepEqual(decide(first.state, 'quote', { now: 8999 }), { mode: 'muted' });
  assert.equal(decide(first.state, 'order', { now: 9000 }).mode, 'short');
});

test('routine updates and reminders have their own longer limits', () => {
  const update = decide({ mode: 'soft' }, 'update', { now: 1000 });
  const reminder = decide(update.state, 'reminder', { now: 9000 });
  assert.equal(decide(reminder.state, 'order', { now: 17000 }).mode, 'soft');
  assert.equal(decide(reminder.state, 'update', { now: 30999 }).mode, 'muted');
  assert.equal(decide(reminder.state, 'update', { now: 31000 }).mode, 'soft');
  assert.equal(decide(reminder.state, 'reminder', { now: 68999 }).mode, 'muted');
  assert.equal(decide(reminder.state, 'reminder', { now: 69000 }).mode, 'soft');
});

test('an unavailable system notification does not consume the next sound', () => {
  const state = { mode: 'system' };
  assert.deepEqual(decide(state, 'order', { systemAvailable: false }), { mode: 'muted' });
  assert.equal(decide(state, 'order').mode, 'system');
});

test('preview and remote tests leave the timer alone and respect mute', () => {
  const lastSound = Date.now();
  assert.deepEqual(decide({ mode: 'bell', lastSound }, 'update', { now: lastSound + 10, test: true }),
    { mode: 'bell' });
  assert.deepEqual(decide({ mode: 'muted' }, 'order', { test: true }), { mode: 'muted' });
});
