import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { PINNER_FUND, PINNER_POLICY, buildPinnerReceipt, pinnerPayrollSections } from '../../js/pinner-rewards.mjs';
import { SETTLEMENT_ROUTER_ADDRESS } from '../../js/fund-admin.mjs';
import { createPinnerRewardsView } from '../../js/pinner-rewards-ui.mjs';
import { renderPayrollTrail } from '../../js/payroll-badges.mjs';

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
  assert.equal(root.querySelector('.pinner-admin-card button').firstChild.textContent, 'Verify & approve');
  assert.equal(root.querySelector('.pinner-admin-card button .payroll-action-badge').textContent, '1');
});

test('unpaid prior-week pinner awards form a section-to-receipt-to-button trail and only paid references clear it', async t => {
  const previous = globalThis.window;
  const dom = new JSDOM('<nav id="payroll-attention"></nav><section id="payroll-pinner-rewards"></section>');
  t.after(() => { globalThis.window = previous; dom.window.close(); });
  globalThis.window = { DecentConfig: { ipfsUploadServiceUrl: 'https://worker.example', adminWalletAddress: owner }, _wallet: { address: owner } };
  const allocation = buildPinnerReceipt({ week: 'NY-2026-11-30', budgetUnits: 16800000n,
    pinners: [{ wallet: owner, successfulChecks: 149, failedChecks: 3, lastVerifiedAt: '2026-12-07T04:05:39.268Z' }],
    routerAddress: SETTLEMENT_ROUTER_ADDRESS, checksUri: 'ipfs://checks', checksHash: `0x${'1'.repeat(64)}`, generatedAt: '2026-12-07T05:00:46.423Z' });
  const state = { ready: true, rewardStatus: 'active', chainId: 8453, fundSlug: PINNER_FUND,
    routerAddress: SETTLEMENT_ROUTER_ADDRESS, ownerWallet: owner, nextCloseAt: '2026-12-14T05:00:00Z',
    policy: PINNER_POLICY, fund: { balanceUnits: '16800000', availableUnits: '0', reservedUnits: '16800000' },
    participants: [{ wallet: owner, peerId: '12D3KooWtest', status: 'active', successfulChecks: 6, failedChecks: 0, estimatedUnits: '0', qualified: false }],
    receipts: [{ allocation, metadataUri: 'ipfs://receipt', paidWorkReferences: [] }],
  };
  const doc = dom.window.document, root = doc.getElementById('payroll-pinner-rewards');
  const view = createPinnerRewardsView({ root, fetchImpl: async () => ({ ok: true, json: async () => state }), loadIdentity: async () => null });
  await view.load();
  const selectors = ['h4 > .payroll-action-badge', '#pinner-weekly-receipts h5 > .payroll-action-badge',
    '.pinner-admin-receipt > strong > .payroll-action-badge', '.pinner-admin-receipt button > .payroll-action-badge'];
  for (const selector of selectors) assert.equal(root.querySelector(selector)?.hidden, false, selector);
  assert.equal(root.querySelector('#pinner-payroll-nodes h5 > .payroll-action-badge').hidden, true, 'active nodes do not need approval or suspension');
  const sections = pinnerPayrollSections(state, Date.parse('2026-12-07T10:00:00Z'));
  assert.equal(sections[0].count, 1, 'new-week qualification does not erase an older award');
  assert.equal(pinnerPayrollSections(state, Date.parse(allocation.endAt) - 1)[0].count, 0, 'open weeks do not light the payment trail');
  renderPayrollTrail(doc, { sections });
  const shortcut = doc.querySelector('#payroll-attention button');
  shortcut.focus();
  renderPayrollTrail(doc, { sections });
  assert.equal(doc.activeElement, shortcut, 'unchanged polling must not replace the focused shortcut');
  assert.equal(root.dataset.payrollAttention, JSON.stringify(sections), 'polling can recognize the already-rendered pinner state');
  let scrolled = false;
  doc.getElementById('pinner-weekly-receipts').scrollIntoView = () => { scrolled = true; };
  doc.querySelector('#payroll-attention button').click();
  assert.equal(scrolled, true);
  assert.equal(doc.activeElement.id, 'pinner-weekly-receipts');
  for (const selector of selectors) assert.equal(root.querySelector(selector)?.hidden, false, 'navigation is not completion');
  state.receipts[0].paidWorkReferences.push(allocation.entries[0].workReferenceText);
  await view.load();
  renderPayrollTrail(doc, { sections: pinnerPayrollSections(state) });
  assert.equal(doc.getElementById('payroll-attention').hidden, true);
  assert.equal(root.querySelector('h4 > .payroll-action-badge').hidden, true);
  assert.equal(root.querySelector('.pinner-admin-receipt button'), null);
  state.receipts[0].paidWorkReferences = [];
  await view.load();
  window._wallet.address = node;
  renderPayrollTrail(doc, { sections });
  assert.ok([...doc.querySelectorAll('.payroll-action-badge')].every(badge => badge.hidden));
  assert.throws(() => pinnerPayrollSections({ ...state, lastError: 'RPC unavailable' }), /unavailable/);
});
