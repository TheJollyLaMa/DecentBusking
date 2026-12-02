import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { PINNER_FUND, PINNER_POLICY } from '../../js/pinner-rewards.mjs';
import { SETTLEMENT_ROUTER_ADDRESS } from '../../js/fund-admin.mjs';
import { createPinnerRewardsView } from '../../js/pinner-rewards-ui.mjs';

const owner = '0x807061df657a7697c04045da7d16d941861caabc';
const node = '0x405bb3cdf23833bb27bad6629b7cd4f01688235f';

test('Payroll pinner dashboard shows glanceable fund and participant cards without a manual refresh button', async t => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => previousWindow ? Object.defineProperty(globalThis, 'window', previousWindow) : delete globalThis.window);
  globalThis.window = {
    DecentConfig: { ipfsUploadServiceUrl: 'https://worker.example', adminWalletAddress: owner },
    _wallet: { address: owner },
  };
  const state = {
    ready: true, rewardStatus: 'active', chainId: 8453, fundSlug: PINNER_FUND,
    routerAddress: SETTLEMENT_ROUTER_ADDRESS, ownerWallet: owner, nextCloseAt: '2026-12-08T05:00:00Z',
    policy: PINNER_POLICY, fund: { balanceUnits: '10000000', availableUnits: '7500000', reservedUnits: '2500000', warning: '' },
    participants: [{ wallet: node, peerId: '12D3KooWtest', status: 'pending', successfulChecks: 21,
      failedChecks: 1, estimatedUnits: '1250000', qualified: true }],
    receipts: [],
  };
  const dom = new JSDOM('<section id="pinners"></section>');
  const root = dom.window.document.getElementById('pinners');
  const view = createPinnerRewardsView({
    root, fetchImpl: async () => ({ ok: true, json: async () => state }),
    loadIdentity: async () => null,
  });
  await view.load();

  assert.match(root.querySelector('h4').textContent, /Community pinner rewards/i);
  assert.equal(root.querySelectorAll('.pinner-fund-bar').length, 1);
  assert.equal(root.querySelector('.pinner-fund-bar').getAttribute('aria-label'), '7.50 USDC available; 2.50 USDC reserved');
  assert.equal(root.querySelectorAll('.pinner-admin-card').length, 1);
  assert.match(root.querySelector('.pinner-admin-card').textContent, /21 checks/);
  assert.match(root.querySelector('.pinner-admin-card').textContent, /95% availability/);
  assert.match(root.querySelector('.pinner-admin-card').textContent, /1.25 USDC estimated/);
  assert.equal(root.querySelector('button.pin-tip')?.textContent.startsWith('ⓘ'), true);
  assert.equal([...root.querySelectorAll('button')].some(button => /refresh/i.test(button.textContent)), false);
  assert.equal(root.querySelector('.pinner-admin-card button').textContent, 'Verify & approve');
});
