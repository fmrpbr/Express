const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const html = fs.readFileSync(require('node:path').join(__dirname, '../../www/index.html'), 'utf8');
const source = html.slice(html.indexOf('  function gpsDistanceMeters('), html.indexOf('  function createTrackingToken('));
const nativeUpload = html.slice(html.indexOf('  async function sendGpsPosition('), html.indexOf('  const callIhubIntegration'));
function harness(overrides = {}) {
  const calls = [], removed = [], storage = new Map();
  const listeners = {};
  const background = {
    async addWatcher(options, callback) { calls.push({ options, callback }); return 'watcher-1'; },
    async removeWatcher(value) { removed.push(value.id); },
    ...overrides.background
  };
  const push = {
    async checkPermissions() { return { receive: 'granted' }; },
    async requestPermissions() { return { receive: 'denied' }; },
    ...overrides.push
  };
  const context = vm.createContext({
    window: { Capacitor: { isNativePlatform: () => !overrides.apple }, ExpressNativePush: { BackgroundGeolocation: background, PushNotifications: push, CapacitorHttp:overrides.http } },
    document: { visibilityState:'visible',addEventListener(event,handler){listeners[event]=handler;} }, navigator: overrides.navigator || {},
    trackingOrderId: null, nativeGpsWatcher: null, watchId: null,
    gpsGeneration: 0, gpsBlockedOrderId: null, gpsBlockReason: '', appleGpsOwner: '', gpsErrorShown: false,
    lastGpsWriteAt: 0, lastGpsCoords: null, gpsWriteInFlight: false, arrivalMonitor: null,
    currentUser: { uid:'courier',getIdToken:async()=> 'fixture-user-token' }, data: { orders: [{ id: 'ride', status: 'run', courierId: 'courier' }] },
    localEmulator:false,crypto:{randomUUID:()=> 'local-request'},role:'courier',storeTrackingDialog:null,
    courierRunningOrders:()=>[{id:'ride'}],
    localStorage: { setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) },
    toast() {}, render() {}, webPushEnvironment: () => ({ apple: !!overrides.apple }), command: async () => {}, Date,
  });
  vm.runInContext(nativeUpload+source, context);
  return { context, calls, removed, storage, listeners };
}

test('repeated active-order updates create only one native watcher', async () => {
  const h = harness();
  await Promise.all([h.context.startGpsTracking('ride'), h.context.startGpsTracking('ride')]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.context.nativeGpsWatcher, 'watcher-1');
  assert.equal(h.storage.size, 0);
});
test('logout during notification permission check never starts the GPS service', async () => {
  let resolve;
  const h = harness({ push: { checkPermissions: () => new Promise(r => { resolve = r; }) } });
  const start = h.context.startGpsTracking('ride');
  h.context.stopGpsTracking(); h.context.currentUser = null;
  resolve({ receive: 'granted' }); await start;
  assert.equal(h.calls.length, 0);
  assert.equal(h.context.trackingOrderId, null);
});
test('denied notification permission pauses GPS without repeatedly asking on database updates', async () => {
  let requests = 0;
  const h = harness({ push: {
    checkPermissions: async () => ({ receive: 'prompt' }),
    requestPermissions: async () => { requests++; return { receive: 'denied' }; }
  } });
  await h.context.startGpsTracking('ride');
  await h.context.startGpsTracking('ride');
  assert.equal(requests, 1);
  assert.equal(h.calls.length, 0);
  assert.equal(h.context.gpsBlockedOrderId, 'ride');
});
test('native watcher resolving after logout is removed instead of retained', async () => {
  let resolve, began;
  const ready = new Promise(r => { began = r; });
  const h = harness({ background: { addWatcher: () => new Promise(r => { resolve = r; began(); }) } });
  const start = h.context.startGpsTracking('ride');
  await ready;
  assert.equal(h.storage.get('express_gps_start_pending'), '1');
  h.context.stopGpsTracking();
  resolve('late-watcher'); await start;
  assert.deepEqual(h.removed, ['late-watcher']);
  assert.equal(h.context.nativeGpsWatcher, null);
});
test('a rejected native start is paused and does not create a crash-restart loop', async () => {
  let attempts = 0;
  const h = harness({ background: { addWatcher: async () => { attempts++; throw { code: 'GPS_START_FAILED' }; } } });
  await h.context.startGpsTracking('ride');
  await h.context.startGpsTracking('ride');
  assert.equal(attempts, 1);
  assert.equal(h.context.gpsBlockedOrderId, 'ride');
  assert.equal(h.storage.size, 0);
});
test('backgrounded app waits until visible to start the location service', async () => {
  const h = harness(); h.context.document.visibilityState = 'hidden';
  await h.context.startGpsTracking('ride');
  assert.equal(h.calls.length, 0);
  assert.equal(h.context.gpsBlockedOrderId, null);
  h.context.document.visibilityState='visible';
  h.listeners.visibilitychange();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.length,1);
});
test('iPhone Web waits for a tap and gives iOS instructions after denied location', async () => {
  let watcher;
  const h = harness({ apple: true, navigator: {
    permissions: { query: async () => ({ state: 'prompt' }) },
    geolocation: { watchPosition(_ready, denied) { watcher = denied; return 1; }, clearWatch() {} }
  } });
  await h.context.startGpsTracking('ride');
  assert.equal(watcher, undefined);
  assert.equal(h.context.gpsBlockReason, 'apple-consent');
  h.context.gpsBlockedOrderId = null;
  await h.context.startGpsTracking('ride', true);
  watcher({ code: 1 });
  assert.equal(h.context.gpsBlockReason, 'permission');
  assert.match(h.context.gpsPermissionMessage(), /iPhone.*Serviços de Localização/);
  assert.doesNotMatch(h.context.gpsPermissionMessage(), /Android|bolhas/);
});
test('native watcher sends positions through the Android HTTP transport', async () => {
  const sent=[];
  const h=harness({http:{post:async request=>{
    sent.push(request);return {status:200,data:{result:{ok:true}}};
  }}});
  await h.context.startGpsTracking('ride');
  h.calls[0].callback({latitude:-19.82,longitude:-40.27,accuracy:15});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sent.length,1);
  assert.equal(sent[0].headers.Authorization,'Bearer fixture-user-token');
  assert.equal(sent[0].data.data.action,'location');
  assert.equal(sent[0].data.data.orderId,'ride');
  assert.equal(sent[0].data.data.input.lat,-19.82);
});
test('changing priority between two active orders preserves the existing physical GPS watcher', async () => {
  const h=harness();
  await h.context.startGpsTracking('ride');
  const a={status:'run',courierId:'courier',queuePosition:2,accepted:1};
  const b={status:'run',courierId:'courier',queuePosition:1,accepted:2};
  Object.assign(h.context,{actor:'courier',role:'courier',gpsStartInterrupted:false,ownBids:{},pendingPushOrderId:null,pendingCourierRunId:null,
    carePreviews:new Map(),orderSources:new Map([['courier',new Map([['ride',a],['next',b]])]]),render(){}});
  vm.runInContext(html.slice(html.indexOf('  function courierRunningOrders('),html.indexOf('  function courierOccupiedSlots('))+
    html.slice(html.indexOf('  function mergeOrders('),html.indexOf('  function listenOrders(')),h.context);
  h.context.mergeOrders();
  assert.equal(h.context.trackingOrderId,'ride');
  assert.equal(h.calls.length,1);
  assert.equal(h.removed.length,0);
  assert.equal(h.context.arrivalMonitor.orderId,'next');
});

test('arrival waits for accurate GPS samples and a sustained stop before prompting once', async () => {
  const { context } = harness();
  let renders = 0;
  Object.assign(context, {
    view: 'run', navigator: { onLine: true },
    render() { renders++; },
    callCourierArrivalPoint: async () => ({ data: { point: { lat: -19.82, lng: -40.27 } } }),
  });
  const sample = (at, accuracy, lat = -19.82) =>
    context.checkCourierArrival({ lat, lng: -40.27, accuracy }, at, 'courier');
  await sample(1000, 70);
  assert.equal(context.arrivalMonitor.point, null);
  await sample(2000, 15);
  await sample(18000, 15, -19.823);
  await sample(21000, 15);
  await sample(40000, 15);
  assert.equal(renders, 0);
  await sample(41000, 15);
  await sample(42000, 15);
  assert.equal(renders, 1);
  assert.equal(context.arrivalMonitor.prompted, true);
});
