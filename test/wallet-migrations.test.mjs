import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { access, readFile } from 'node:fs/promises';
import { createWalletMigrations } from '../discord-bot/wallet-migrations.js';
import { buildWalletMigrationMessage, nftKey } from '../js/wallet-migration-data.mjs';
const { Wallet } = createRequire(new URL('../discord-bot/package.json', import.meta.url))('ethers');

const old = Wallet.createRandom();
const fresh = Wallet.createRandom();
const other = Wallet.createRandom();
const oldWallet = old.address.toLowerCase(), newWallet = fresh.address.toLowerCase();
const origin = 'https://thejollylama.github.io';
const token = { contract: other.address.toLowerCase(), tokenId: '42', balance: '2', name: 'A song' };
const discord = { id: '123456789012345678', displayName: 'Musician' };

async function fixture() {
  let checkpoint = null, time = Date.now();
  const holdings = { [oldWallet]: [token], [newWallet]: [{ ...token, balance: '1' }] };
  const links = { [oldWallet]: discord };
  const splits = [];
  const options = {
    restore: async () => structuredClone(checkpoint),
    save: async next => { checkpoint = structuredClone(next); return 'ipfs://checkpoint'; },
    now: () => time,
    readers: {
      holdings: async wallet => ({ tokens: holdings[wallet] || [] }),
      discord: async wallet => ({ discord: links[wallet] || null }),
      contributors: async () => ({ contributors: [] }),
      splits: async () => ({ items: splits }),
    },
  };
  const restore = async () => {
    const worker = createWalletMigrations(options);
    await worker.initialize();
    return worker;
  };
  async function sign(action, signer, { migrationId = '', from = oldWallet, to = newWallet, detail = '', ...extra } = {}) {
    const fields = { action, oldWallet: from, newWallet: to, migrationId, origin, nonce: randomUUID(),
      issuedAt: new Date(time).toISOString() };
    return { ...fields, ...extra, signature: await signer.signMessage(buildWalletMigrationMessage({ ...fields, detail })) };
  }
  return { worker: await restore(), holdings, links, splits, restore, sign, tick: () => { time += 25_000; },
    stored: () => checkpoint };
}

test('migration persists after restart and only completes after the NFT and original Discord account are verified', async () => {
  const f = await fixture();
  const started = await f.worker.execute(await f.sign('intent', old), origin);
  const args = { migrationId: started.migration.id };
  await assert.rejects(f.worker.execute(await f.sign('accept', other, args), origin), /required wallet/);
  await f.worker.execute(await f.sign('accept', fresh, args), origin);

  const worker = await f.restore();
  const signedMove = () => f.sign('move-identity', fresh, args);
  await assert.rejects(worker.execute(await signedMove(), origin), /Resolve the NFT checklist/);
  f.holdings[oldWallet] = [];
  f.tick();
  await assert.rejects(worker.execute(await signedMove(), origin), /Resolve the NFT checklist/,
    'a pre-existing copy on the new wallet does not verify a transfer');

  f.holdings[newWallet] = [{ ...token, balance: '3' }];
  delete f.links[oldWallet];
  f.links[newWallet] = { ...discord, id: '000000000000000001' };
  f.tick();
  const forwarded = await worker.execute(await signedMove(), origin);
  assert.equal(forwarded.status.steps.find(step => step.id === 'nfts').status, 'done');
  assert.equal(forwarded.status.steps.find(step => step.id === 'discord').status, 'active');
  assert.equal(worker.resolveWallet(oldWallet), newWallet);
  assert.deepEqual(worker.linkedWallets(newWallet), [oldWallet]);
  await assert.rejects(worker.execute({ action: 'complete', ...args }, origin), /Relink Discord/);

  f.links[newWallet] = discord;
  f.tick();
  const completed = await worker.execute({ action: 'complete', ...args }, origin);
  assert.equal(completed.status.complete, true);
  assert.equal(completed.migration.summary.nftsMoved, 1);
  assert.doesNotMatch(JSON.stringify(f.stored()), /"signature"/);
  const restarted = await f.restore();
  assert.equal((await restarted.get({ address: newWallet })).migration.completedAt, completed.migration.completedAt);
});

test('a signed keep applies only to held NFTs and an accepted wallet cannot join a conflicting migration', async () => {
  const f = await fixture();
  const { migration } = await f.worker.execute(await f.sign('intent', old), origin);
  const args = { migrationId: migration.id };
  await f.worker.execute(await f.sign('accept', fresh, args), origin);
  await assert.rejects(f.worker.execute(await f.sign('intent', other, { from: other.address, to: newWallet }), origin), /active migration/);
  const wrong = { ...token, tokenId: '43' };
  const keep = token => f.sign('keep-nft', old, { ...args, tokens: [token], detail: nftKey(token) });
  await assert.rejects(f.worker.execute(await keep(wrong), origin), /currently held/);
  const kept = await f.worker.execute(await keep(token), origin);
  assert.equal(kept.status.steps.find(step => step.id === 'nfts').items[0].status, 'kept');
  assert.equal(f.holdings[oldWallet][0].balance, '2');
});

test('removing an old DJuke recipient does not count as verifying the replacement', async () => {
  const f = await fixture();
  const { migration } = await f.worker.execute(await f.sign('intent', old), origin);
  const args = { migrationId: migration.id };
  const key = 'identity:split:song:track';
  const row = { key, kind: 'song', title: 'A song', id: 'track', recipients: [{ wallet: oldWallet, shareBps: 2500 }] };
  f.splits.push(row);
  await f.worker.execute(await f.sign('accept', fresh, args), origin);
  const evidence = async () => {
    f.tick();
    const { status } = await f.worker.get({ id: migration.id });
    return status.steps.find(step => step.id === 'identity').items.find(item => item.key === key);
  };
  f.splits.length = 0;
  assert.equal((await evidence()).status, 'needs-admin');
  f.splits.push({ ...row, recipients: [{ wallet: newWallet, shareBps: 1000 }] });
  assert.equal((await evidence()).status, 'needs-admin');
  f.splits[0].recipients[0].shareBps = 2500;
  assert.equal((await evidence()).status, 'done');
});

test('migration dialog resumes a rejected batch after reload and waits for the original Discord link', async t => {
  const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  let chromium;
  try { ({ chromium } = createRequire(new URL('../discord-bot/package.json', import.meta.url))('playwright-core')); }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
  if (!chromium || !await access(chrome).then(() => true, () => false)) return t.skip('Playwright and Chromium are required');

  const f = await fixture();
  const second = { ...token, tokenId: '62', balance: '1', name: 'Another song' };
  const third = { contract: oldWallet, tokenId: '77', balance: '1', name: 'Supporter' };
  f.holdings[oldWallet] = [token, second, third];
  const attempts = [];
  let reject = true;
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const dialogHtml = index.match(/<dialog id="wallet-migration"[\s\S]+?<\/dialog>/)[0];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(`<!doctype html><link rel="stylesheet" href="/css/wallet-migration.css">${dialogHtml}`);
      }
      if (!/^(?:\/js\/[\w.-]+\.mjs|\/css\/wallet-migration\.css)$/.test(url.pathname)) { res.writeHead(404); return res.end(); }
      const source = await readFile(new URL(`..${url.pathname}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': url.pathname.endsWith('.mjs') ? 'text/javascript' : 'text/css' });
      res.end(source);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: chrome, headless: true, timeout: 15_000 });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/\/api\/(?:wallet-migration|creator\/.+)/, async route => {
    const request = route.request(), url = new URL(request.url());
    try {
      let result;
      if (request.method() === 'GET') result = await f.worker.get(Object.fromEntries(url.searchParams));
      else if (url.pathname.endsWith('/unlink-discord')) {
        delete f.links[oldWallet]; f.tick(); result = {};
      } else if (url.pathname.endsWith('/link-discord')) {
        result = { code: 'MOCK-CODE', expiresAt: new Date(Date.now() + 300_000).toISOString() };
      } else result = await f.worker.execute(request.postDataJSON(), base);
      await route.fulfill({ json: result });
    } catch (error) { await route.fulfill({ status: 400, json: { error: error.message } }); }
  });
  await page.exposeFunction('signFixtureMessage', (address, message) => (address === oldWallet ? old : fresh).signMessage(message));
  await page.exposeFunction('confirmFixtureBatch', (from, to, contract, ids, amounts) => {
    assert.equal(from, oldWallet);
    assert.equal(to, newWallet);
    attempts.push({ contract, ids, amounts });
    if (contract === third.contract && reject) { reject = false; throw new Error('Second batch declined'); }
    for (const id of ids) {
      const moved = f.holdings[from].find(item => item.contract === contract && item.tokenId === id);
      assert.equal(moved.balance, amounts[ids.indexOf(id)]);
      f.holdings[from] = f.holdings[from].filter(item => item !== moved);
      const before = f.holdings[to].find(item => item.contract === contract && item.tokenId === id);
      f.holdings[to] = f.holdings[to].filter(item => item !== before);
      f.holdings[to].push({ ...moved, balance: String(BigInt(moved.balance) + BigInt(before?.balance || '0')) });
    }
    f.tick();
    return { status: 1 };
  });
  await page.addInitScript(({ oldWallet, newWallet }) => {
    window.DecentConfig = { ipfsUploadServiceUrl: location.origin };
    const connect = () => {
      const address = sessionStorage.getItem('mock-wallet') || oldWallet;
      window._wallet = { address, chainId: 8453, connect, signer: {
        provider: { getNetwork: async () => ({ chainId: 8453 }) },
        signMessage: message => window.signFixtureMessage(address, message),
      } };
      document.dispatchEvent(new Event('wallet-connected'));
    };
    window.ethereum = { request: async () => {
      sessionStorage.setItem('mock-wallet', window._wallet.address === oldWallet ? newWallet : oldWallet);
    } };
    window.ethers = { Contract: class {
      constructor(contract) { this.contract = contract; }
      async safeBatchTransferFrom(from, to, ids, amounts) {
        const receipt = await window.confirmFixtureBatch(from, to, this.contract, ids.map(String), amounts.map(String));
        return { wait: async () => receipt };
      }
    } };
    connect();
  }, { oldWallet, newWallet });
  const open = () => page.evaluate(async () => {
    await import('/js/wallet-migration.mjs');
    document.dispatchEvent(new CustomEvent('open-wallet-migration'));
  });
  await page.goto(base);
  await open();
  const modal = page.getByRole('dialog', { name: 'Migrate wallets' });
  const press = name => modal.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
  await modal.getByRole('textbox', { name: 'New wallet' }).fill(newWallet);
  await press(`Sign with ${oldWallet.slice(0, 6)}…${oldWallet.slice(-4)}`);
  await press('Switch account');
  await press('Sign acceptance');
  await modal.getByRole('checkbox', { name: 'Send A song', exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await modal.locator('.wm-nft-list input:checked').count(), 3);
  await press('Switch account');
  await press('Send 3 NFTs (4 copies) · 2 transactions');
  await modal.getByText('Second batch declined', { exact: false }).waitFor({ timeout: 5000 });
  await modal.getByRole('button', { name: 'Send 1 NFT · 1 transaction', exact: true }).waitFor({ timeout: 5000 });
  await page.reload();
  await open();
  await press('Send 1 NFT · 1 transaction');
  await press('Switch account');
  await press('Link my profile');
  await press('Switch account');
  await press('Unlink old');
  await press('Switch account');
  await press('Get link code');
  await modal.getByText('/creator-link code:MOCK-CODE').waitFor({ timeout: 5000 });
  assert.equal(await modal.locator('[data-migration-complete]').count(), 0);
  f.links[newWallet] = discord; f.tick();
  await press('Re-read wallets, chain and Discord');
  await modal.getByText('Wallet checklist complete').waitFor({ timeout: 5000 });
  await modal.locator('.wm-step.is-done').last().waitFor({ timeout: 5000 });
  assert.equal(await modal.locator('.wm-step.is-done').count(), 4);
  assert.deepEqual(attempts.map(({ ids, amounts }) => [ids, amounts]), [
    [['42', '62'], ['2', '1']], [['77'], ['1']], [['77'], ['1']],
  ]);
  assert.deepEqual(errors, []);
});
