const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(storage = new Map(), providerFactory) {
  const handlers = new Map(), events = [], requests = [];
  const address = `0x${'1'.repeat(40)}`;
  const browser = new EventTarget();
  const window = {
    addEventListener: browser.addEventListener.bind(browser),
    dispatchEvent: browser.dispatchEvent.bind(browser),
    sessionStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    ethereum: {
      on: (name, handler) => handlers.set(name, handler),
      request: async ({ method }) => { requests.push(method); return [address]; },
    },
  };
  const context = {
    window, console, Event,
    document: { dispatchEvent: event => events.push(event) },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    ethers: { BrowserProvider: function () {
      return providerFactory ? providerFactory() : { getSigner: async () => ({}), getNetwork: async () => ({ chainId: 8453 }) };
    } },
  };
  const source = fs.readFileSync('js/wallet.js', 'utf8').replace(/^export /gm, '');
  vm.runInNewContext(source + '\nglobalThis.api = { initWallet, connectWallet, disconnectWallet };', context);
  return { ...context.api, window, events, requests, handlers, storage };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('disconnect clears app authority, ignores provider events and survives reload until explicit connect', async () => {
  const f = fixture();
  f.initWallet();
  await settle();
  assert.ok(f.window._wallet.address);
  f.disconnectWallet();
  for (const key of ['address', 'signer', 'provider', 'chainId']) assert.equal(f.window._wallet[key], null);
  assert.equal(f.events.at(-1).type, 'wallet-disconnected');
  await f.handlers.get('accountsChanged')([`0x${'2'.repeat(40)}`]);
  await f.handlers.get('chainChanged')();
  assert.equal(f.window._wallet.address, null);
  const reloaded = fixture(f.storage);
  reloaded.initWallet();
  await settle();
  assert.deepEqual(reloaded.requests, []);
  await reloaded.connectWallet();
  assert.ok(reloaded.window._wallet.address);
  assert.equal(typeof reloaded.window._wallet.disconnect, 'function');
});

test('disconnect cancels in-flight provider initialization', async () => {
  let finish;
  const f = fixture(new Map(), () => ({
    getSigner: () => new Promise(resolve => { finish = resolve; }),
    getNetwork: async () => ({ chainId: 8453 }),
  }));
  f.initWallet();
  await settle();
  f.disconnectWallet();
  finish({});
  await settle();
  assert.equal(f.window._wallet.address, null);
  assert.equal(f.events.filter(event => event.type === 'wallet-connected').length, 0);
});
