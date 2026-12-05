(function (root, factory) {
  const api = factory(root.indexedDB);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ExpressWebNotificationSound = api;
})(globalThis, function (indexedDB) {
  'use strict';

  const choices = {
    short: 'Toque curto (padrão)',
    soft: 'Toque suave',
    bell: 'Campainha do Express',
    system: 'Som do sistema',
    muted: 'Sem som'
  };
  const interval = 8000;
  const categoryIntervals = { update: 30000, reminder: 60000 };
  let database;
  let fallback = {};

  function mode(value) {
    return Object.hasOwn(choices, value) ? value : 'short';
  }

  function connect() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open('express-web-notification-sound', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('sound');
        request.onsuccess = () => {
          const connection = request.result;
          connection.onversionchange = () => {
            connection.close();
            database = undefined;
          };
          resolve(connection);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Outra aba está usando as preferências de som.'));
      }).catch(error => {
        database = undefined;
        throw error;
      });
    }
    return database;
  }

  async function access(change) {
    const connection = await connect();
    return new Promise((resolve, reject) => {
      const transaction = connection.transaction('sound', change ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('sound');
      const request = store.get('browser');
      let result;
      request.onsuccess = () => {
        const state = request.result || {};
        result = change ? change(state) : state;
        if (result.state) store.put(result.state, 'browser');
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  }

  function decide(state, category, { now = Date.now(), systemAvailable = true, test = false } = {}) {
    const selected = mode(state.mode);
    if (selected === 'muted' || (selected === 'system' && !systemAvailable)) return { mode: 'muted' };
    if (test) return { mode: selected };
    const recent = (previous, limit) => previous <= now && now - previous < limit;
    if (recent(state.lastSound, interval) ||
      (Object.hasOwn(categoryIntervals, category) && recent(state[category], categoryIntervals[category]))) {
      return { mode: 'muted' };
    }
    const next = { ...state, lastSound: now };
    if (Object.hasOwn(categoryIntervals, category)) next[category] = now;
    return { mode: selected, state: next };
  }

  async function preference() {
    try { return mode((await access()).mode); }
    catch (_) { return mode(fallback.mode); }
  }

  async function save(value) {
    const selected = mode(value);
    await access(state => ({ state: { ...state, mode: selected } }));
    fallback.mode = selected;
  }

  async function reserve(category, options) {
    try {
      return (await access(state => decide(state, category, options))).mode;
    } catch (_) {
      const result = decide(fallback, category, options);
      if (result.state) fallback = result.state;
      return result.mode;
    }
  }

  return { choices, preference, save, reserve, decide };
});
