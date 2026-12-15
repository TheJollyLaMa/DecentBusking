const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('shared header markup and both stylesheets use one pinned compatible DecentHead revision', () => {
  const header = fs.readFileSync('js/components/header.js', 'utf8');
  const right = fs.readFileSync('js/components/header-right-ankh-override.js', 'utf8');
  const source = fs.readFileSync('js/components/header-source.mjs', 'utf8');
  assert.match(source, /DecentHead@7baa1c8c47ee33a2162b4dbd4570a14108a24d53/);
  for (const consumer of [header, right]) {
    assert.match(consumer, /import \{ DECENT_HEAD_BASE \} from '\.\/header-source\.mjs'/);
    assert.doesNotMatch(consumer, /DecentHead@main/);
  }
});
test('mobile ankhs sit beside the top-row IPFS and wallet controls without moving their DOM', () => {
  const source = fs.readFileSync('js/components/header.js', 'utf8');
  const mobileTitle = source.slice(source.indexOf('const MOBILE_APP_TITLE_STYLE'), source.indexOf('const BRAND_TITLE_STYLE'));
  assert.match(mobileTitle, /@media \(max-width: 600px\)/);
  assert.match(mobileTitle, /#app-title-wrapper\s*\{[^}]*position: relative/);
  assert.match(mobileTitle, /\.ankh-left, \.ankh-right\s*\{[^}]*position: absolute;[^}]*top: 7px/);
  assert.match(mobileTitle, /\.ankh-left \{ left: 56px; \}/);
  assert.match(mobileTitle, /\.ankh-right \{ right: 56px; \}/);
  assert.match(source, /installCoinHitArea\(appTitle\?\.shadowRoot, 'Left menu'\)/);
  assert.match(source, /installCoinHitArea\(appTitle\?\.shadowRoot\?\.querySelector\('right-ankh'\)\?\.shadowRoot, 'Right menu'\)/);
});

test('left ankh menu floats below the coin so opening it never moves the header', () => {
  const source = fs.readFileSync('js/components/header.js', 'utf8');
  const style = source.slice(source.indexOf('const LEFT_ANKH_MENU_STYLE'), source.indexOf('function installCoinHitArea'));
  assert.match(style, /\.ankh-left \.ankh-container \{ position: relative; \}/);
  assert.match(style, /\.ankh-left \.dropdown-menu\.right-ankh-menu \{[^}]*position: absolute;[^}]*top: calc\(100% \+ 6px\)/);
  assert.match(style, /max-height: calc\(100vh - 120px\);[^}]*overflow-y: auto/);
  assert.match(source, /injectStyle\(appTitle\?\.shadowRoot, 'decentbusking-left-ankh-menu', LEFT_ANKH_MENU_STYLE\)/);
});

test('header wallet uses the app connection path once and reflects account changes', () => {
  const vm = require('node:vm');
  const source = fs.readFileSync('js/components/header.js', 'utf8');
  const methods = source.slice(source.indexOf('  _installWallet() {'), source.indexOf('  _installBuskerAvatar('));
  const listeners = new Map();
  let click;
  let connects = 0;
  let disconnects = 0;
  let pickerOpens = 0;
  const wallets = [{}];
  const wallet = {
    shadowRoot: { querySelector: () => ({
      dataset: {},
      setAttribute() {},
      addEventListener(type, handler, options) {
        assert.equal(type, 'click');
        assert.equal(options.capture, true);
        click = handler;
      },
    }) },
    updateWalletUI() { this.renders = (this.renders || 0) + 1; },
  };
  const context = {
    clearTimeout,
    window: { ethereum: {}, _wallet: { address: null } },
    document: {
      addEventListener: (type, handler) => listeners.set(type, handler),
      removeEventListener: type => listeners.delete(type),
    },
    browserWallets: () => wallets,
    connectWallet: () => { connects++; },
    disconnectWallet: () => { disconnects++; },
    openWalletPicker: () => { pickerOpens++; },
  };
  vm.runInNewContext(`class Header { ${methods} } globalThis.Header = Header;`, context);
  const header = new context.Header();
  header.shadowRoot = { querySelector: () => wallet };
  header._installWallet();
  assert.equal(wallet.walletConnected, false);
  let stopped = false;
  click({ stopImmediatePropagation() { stopped = true; } });
  assert.equal(connects, 1);
  assert.equal(stopped, true);
  context.window._wallet.address = `0x${'1'.repeat(40)}`;
  listeners.get('wallet-connected')();
  assert.equal(wallet.walletAddress, context.window._wallet.address);
  assert.equal(wallet.walletConnected, true);
  click({ stopImmediatePropagation() {} });
  assert.equal(disconnects, 1);
  assert.equal(connects, 1, 'connected clicks must not request another connection');
  wallets.push({});
  click({ stopImmediatePropagation() {} });
  assert.equal(pickerOpens, 1, 'connected users can choose another extension from the fox');
  assert.equal(disconnects, 1);
  context.window._wallet.address = null;
  listeners.get('wallet-disconnected')();
  assert.equal(wallet.walletConnected, false);
  header.disconnectedCallback();
  assert.equal(listeners.size, 0);
});

test('IPFS header recognizes approved wallets independently of provider status and dismisses provider results', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = fs.readFileSync('js/components/header.js', 'utf8');
  const install = source.slice(source.indexOf('  _installIpfsStatus() {'), source.indexOf('  _installEnergyNetwork('));
  const disconnect = source.slice(source.indexOf('  disconnectedCallback() {'), source.indexOf('  _installBuskerAvatar('));
  let click, finish;
  const dotClasses = new Set(), events = [], listeners = new Map(), pending = [];
  const button = { addEventListener: (_, handler) => { click = handler; }, setAttribute() {} };
  const status = { hidden: true };
  const nodes = { '.header-ipfs-button': button, '.header-ipfs-status': status,
    '.header-ipfs-dot': { classList: {
      toggle: (value, enabled) => enabled ? dotClasses.add(value) : dotClasses.delete(value),
    } } };
  const context = {
    setTimeout, clearTimeout, AbortSignal,
    window: { DecentConfig: { ipfsUploadServiceUrl: 'https://worker.test' }, dispatchEvent: event => events.push(event),
      addEventListener() {}, removeEventListener() {} },
    document: { addEventListener: (key, fn) => listeners.set(key, fn), removeEventListener: key => listeners.delete(key) },
    readPinnerRegistry: () => new Promise(resolve => pending.push(resolve)),
    CustomEvent,
    fetch: () => new Promise(resolve => { finish = resolve; }),
  };
  require('node:vm').runInNewContext(`class Header { ${install} ${disconnect} } globalThis.Header = Header;`, context);
  const header = new context.Header();
  header.isConnected = true;
  header.shadowRoot = { querySelector: selector => nodes[selector] };
  header._installIpfsStatus();
  const succeed = async () => {
    const request = click();
    finish({ ok: true, json: async () => ({ ok: true, ipfsProvider: 'pinata' }) });
    await request;
  };
  await succeed();
  assert.equal(status.hidden, false);
  assert.ok(!dotClasses.has('ready'), 'shared Pinata cannot recognize a wallet');
  context.window._wallet = { address: 'A' };
  const obsolete = listeners.get('wallet-connected')();
  context.window._wallet.address = 'B';
  const current = listeners.get('wallet-connected')();
  pending[1]({ ready: true, participants: [{ wallet: 'b', status: 'pending' }] });
  await current;
  pending[0]({ ready: true, participants: [{ wallet: 'a', status: 'active' }] });
  await obsolete;
  assert.ok(!dotClasses.has('ready'), 'ignore the previous wallet’s delayed response');
  const approved = listeners.get('wallet-connected')();
  pending[2]({ ready: true, participants: [{ wallet: 'b', status: 'active', lastCheck: { ok: false } }] });
  await approved;
  assert.ok(dotClasses.has('ready'));
  assert.match(button.title, /Approved community pinner/);
  t.mock.timers.tick(3999);
  assert.equal(status.hidden, false);
  t.mock.timers.tick(1);
  assert.equal(status.hidden, true);

  await succeed();
  t.mock.timers.tick(3000);
  const retry = click();
  t.mock.timers.tick(2000);
  assert.equal(status.hidden, false, 'the previous dismissal must not hide a new check');
  assert.equal(button.disabled, true);
  finish({ ok: false, json: async () => ({}) });
  await retry;
  assert.ok(dotClasses.has('ready'), 'an upload failure does not revoke approval');
  assert.equal(button.disabled, false);
  assert.match(status.textContent, /Upload provider unavailable/);
  t.mock.timers.tick(4000);
  assert.equal(status.hidden, true);
  assert.match(button.title, /Upload provider unavailable/);
  assert.equal(events.filter(event => event.type === 'open-community-pinning').length, 3);

  await succeed();
  context.window._wallet = null;
  await listeners.get('wallet-disconnected')();
  assert.ok(!dotClasses.has('ready'));
  header.disconnectedCallback();
  t.mock.timers.tick(4000);
  assert.equal(status.hidden, false, 'disconnect cancels the outstanding DOM update');
});

test('mobile fund pills flank a compact search field and hide only their text labels and Archive toggle', () => {
  const css = fs.readFileSync('css/styles.css', 'utf8');
  assert.match(css, /\.fund-header-label \{ display: none; \}/);
  assert.match(css, /\.fund-header-left \{ grid-column: 1; grid-row: 1; justify-self: start; \}/);
  assert.match(css, /\.fund-header-right \{ grid-column: 3; grid-row: 1; justify-self: end; \}/);
  assert.match(css, /\.artist-filter-core \{ flex: none; grid-column: 2; grid-row: 1; \}/);
  assert.match(css, /#scene-music-search \{ min-height: 28px; padding: 3px 6px; font-size: \.7rem; \}/);
  assert.match(css, /#dnft-archive-toggle \{ display: none; \}/);
});

test('header uses the Frankenstein tagline on desktop and animated icons flanking the mobile title', () => {
  const source = fs.readFileSync('js/components/header.js', 'utf8');
  assert.match(source, /text: ' Another Decent Frankenstein ', className: 'jam-tagline'/);
  assert.match(source, /#app-subtitle\s*\{\s*display: none;/);
  assert.match(source, /\.mobile-jam-left \{ right: 100%; \}/);
  assert.match(source, /\.mobile-jam-right \{ left: 100%; \}/);
  assert.match(source, /icon\.cloneNode\(true\)/);
  assert.doesNotMatch(source, /The Web3 Digital Town Square/);
});

test('mobile hides camera buttons while retaining timeline navigation and touch controls', () => {
  const css = fs.readFileSync('css/styles.css', 'utf8');
  assert.match(css, /@media \(max-width: 600px\)\s*\{\s*#camera-tools \{ display: none; \}/);
  const space = fs.readFileSync('js/space.js', 'utf8');
  assert.match(space, /new THREE\.OrbitControls\(_camera, _renderer\.domElement\)/);
  assert.match(space, /_controls\.enablePan = true/);
});

test('mobile translucent subheader overlaps the lower avatar and raises the side tabs', () => {
  const css = fs.readFileSync('css/styles.css', 'utf8');
  assert.match(css, /:root \{ --left-tab-top: 136px; \}/);
  assert.match(css, /#artist-filter-bar\s*\{[^}]*top: calc\(var\(--header-height, 112px\) - 32px\);[^}]*z-index: 101;[^}]*background: rgba\(5, 3, 18, \.72\)/);
});

test('mobile uses a single-row timeline, shorter tabs and tighter drawer clearance', () => {
  const css = fs.readFileSync('css/styles.css', 'utf8');
  assert.match(css, /#timeline-slider-wrap \{ flex-direction: row; gap: 4px; \}/);
  assert.match(css, /#top-ten-tab, #djuke-tab, button#devert-tab \{ height: 62px; min-height: 62px/);
  assert.match(css, /#djuke-tab \{ top: calc\(var\(--left-tab-top\) \+ 66px\)/);
  assert.match(css, /#devert-tab \{ top: calc\(var\(--left-tab-top\) \+ 132px\)/);
  assert.match(css, /#djuke-panel, #devert-panel \{ bottom: calc\(var\(--radio-footer-height, 96px\) \+ 8px\)/);
});

test('Friday Hype festival panel stops above the radio footer so 👍/👎 stay reachable (#600)', () => {
  const css = fs.readFileSync('css/styles.css', 'utf8');
  const rules = [...css.matchAll(/#top-ten-panel\.is-hype-festival \{([^}]*)\}/g)].map(match => match[1]);
  const bottoms = rules.map(rule => rule.match(/bottom:\s*([^;]+);/)?.[1]).filter(Boolean);
  assert.equal(bottoms.length, 2, 'desktop and mobile festival rules set a bottom');
  for (const bottom of bottoms) assert.match(bottom, /^calc\(var\(--radio-footer-height, \d+px\) \+ 8px\)$/);
});

test('all local consumers share one space, stage and radio module instance', () => {
  const versions = new Map();
  for (const directory of ['js', 'js/components']) {
    for (const name of fs.readdirSync(directory).filter(name => /\.(js|mjs)$/.test(name))) {
      const source = fs.readFileSync(`${directory}/${name}`, 'utf8');
      for (const match of source.matchAll(/(?:\.\/|\.\.\/)(space\.js|stage\.js|radio-sync\.js)\?v=([^'"]+)/g)) {
        if (!versions.has(match[1])) versions.set(match[1], new Set());
        versions.get(match[1]).add(match[2]);
      }
    }
  }
  for (const [name, values] of versions) {
    assert.equal(values.size, 1, `${name} must not load duplicate stateful modules`);
  }
});

test('DecentHead CDN imports are pinned to an immutable commit, never a moving branch', () => {
  for (const file of ['js/components/header.js', 'js/components/header-right-ankh-override.js']) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /DecentHead@(main|master|latest)\b/, `${file} must not track a moving DecentHead branch`);
    assert.match(source, /import \{ DECENT_HEAD_BASE \} from '\.\/header-source\.mjs'/);
  }
  assert.match(fs.readFileSync('js/components/header-source.mjs', 'utf8'), /DecentHead@[0-9a-f]{40}\//);
});
