// Payroll → Campaign payouts: one glanceable card per campaign claim (who, which campaign, proof, payout legs).
import { campaignAsset, formatAssetUnits, isBuskingCampaign, referralLegAsset, isMixedAssetReferral, campaignMoneyText, rewardAsset } from './promotions.mjs?v=20261211-ens-name-gift';
import { fetchPromotionsState, signedPromotionCommand, payPromotion, enablePromotionRecipient, promotionPaymentWallet,
  sendCampaignGift, reconcileCampaignGift, releaseCampaignGiftPreparation } from './promotions-ui.mjs?v=20261126-eth-gifts';
import { isAdminWallet } from './admin-access.mjs';
import { setPayrollBadge } from './payroll-badges.mjs';

const OPEN = ['submitted', 'needs-evidence', 'approved', 'payment-pending'];
const DONE = ['approved', 'payment-pending', 'paid'];
const ROLE = { referrer: '🛸 Inviter', musician: '🎵 Musician' };
const lower = value => String(value || '').toLowerCase();
const last4 = wallet => `…${String(wallet).slice(-4)}`;
const day = iso => iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
const fallbackIdentify = wallet => Promise.resolve({ wallet, label: `${wallet.slice(0, 6)}…${wallet.slice(-4)}`, avatar: '' });
async function defaultIdentify(wallet) {
  const { referrerLabel } = await import('./inviter-prompt.mjs');
  return referrerLabel(wallet);
}

/** The owner's open payout work, oldest first; paid and rejected claims drop off the queue. */
export function campaignPayoutClaims(state = {}) {
  const campaigns = new Map((state.campaigns || []).filter(isBuskingCampaign).map(campaign => [campaign.id, campaign]));
  return (state.claims || []).filter(claim => campaigns.has(claim.campaignId) && OPEN.includes(claim.status))
    .sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0))
    .map(claim => ({ claim, campaign: campaigns.get(claim.campaignId) }));
}

/** Checkable evidence for one claim: each line is either confirmed or still missing. */
export function claimProofs(claim, campaign, state = {}) {
  const proofs = [];
  const subject = lower(claim.subjectWallet);
  if (subject) {
    const inviter = (state.inviters || []).find(item => item.wallet === subject);
    proofs.push({ id: 'inviter', ok: !!inviter && inviter.referrer === lower(claim.wallet),
      text: inviter ? `Inviter recorded ${day(inviter.at)}${inviter.source ? ` via ${inviter.source}` : ''}` : 'Inviter record missing' });
  }
  const track = claim.qualification?.track;
  if (track || subject) {
    const recipient = track?.mintRecipient;
    const member = state.members?.find(m => m.campaignId === campaign.id && m.wallet === subject);
    proofs.push({ id: 'song', ok: track?.mintStatus === 'minted' && (!subject || recipient === subject ||
      !!recipient && member?.uploadMintRecipients?.[track.trackId] === recipient),
      text: track ? `Minted “${track.title || 'song'}” #${track.tokenId}` : 'Minted song missing', tokenId: track?.tokenId });
  }
  if (claim.qualification?.voteCount != null) {
    const need = campaign.requiredVotes ?? claim.qualification.voteCount;
    proofs.push({ id: 'votes', ok: claim.qualification.voteCount >= need, text: `Radio votes ${claim.qualification.voteCount}/${need}` });
  }
  if (claim.qualification?.activity) {
    proofs.push({ id: 'activity', ok: true, text: `${claim.qualification.activity.length} referral plays · ${claim.qualification.window || ''}`.trim() });
  }
  if (claim.purchaseHash) proofs.push({ id: 'purchase', ok: true, text: 'DVert purchase', txHash: claim.purchaseHash });
  proofs.push({ id: 'terms', ok: claim.termsVersion == null || claim.termsVersion === campaign.version,
    text: `Terms v${claim.termsVersion ?? campaign.version} accepted`, campaignId: campaign.id });
  const deadline = Date.parse(campaign.claimDeadline || campaign.endsAt);
  if (deadline) proofs.push({ id: 'deadline', ok: Date.now() < deadline || claim.status !== 'submitted', text: `Settle by ${day(campaign.claimDeadline || campaign.endsAt)}` });
  return proofs;
}

export function createCampaignPayouts({ root, fetchState = fetchPromotionsState, sign = signedPromotionCommand,
  pay = payPromotion, enable = enablePromotionRecipient, sendGift = sendCampaignGift,
  reconcileGift = reconcileCampaignGift, releaseGift = releaseCampaignGiftPreparation,
  identify = defaultIdentify, storage = globalThis.localStorage, ask = globalThis.prompt,
  confirmAction = globalThis.confirm, isBusy = () => false, setBusy = () => {} } = {}) {
  let state = null, busy = false, line;
  const doc = root.ownerDocument;
  const el = (tag, className = '', text = '') => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const link = (href, text) => {
    const a = el('a', '', text);
    a.href = href; a.target = '_blank'; a.rel = 'noopener';
    return a;
  };
  const status = (message, error = false) => {
    if (line) { line.textContent = message; line.classList.toggle('is-error', error); }
  };
  const command = async input => {
    state = await sign({ revision: state?.revision, ...input });
    return state;
  };

  function person(wallet, role) {
    const chip = el('span', 'cp-person');
    const avatar = el('span', 'cp-avatar', role === 'referrer' ? '🛸' : '👽');
    const name = el('strong', '', last4(wallet));
    const tail = el('small', '', last4(wallet));
    const scan = link(`https://basescan.org/address/${wallet}`, '');
    scan.title = wallet;
    scan.append(name, tail);
    chip.append(avatar, scan);
    void Promise.resolve().then(() => identify(wallet)).catch(() => fallbackIdentify(wallet)).then(found => {
      if (found?.label && !found.label.startsWith('0x')) name.textContent = found.label;
      if (!found?.avatar) return;
      const img = el('img');
      img.alt = ''; img.src = found.avatar; img.onerror = () => img.remove();
      avatar.replaceChildren(img);
    });
    return chip;
  }

  function proofList(claim, campaign) {
    const list = el('ul', 'cp-proofs');
    for (const proof of claimProofs(claim, campaign, state)) {
      const item = el('li', proof.ok ? 'is-ok' : 'is-missing');
      item.dataset.proof = proof.id;
      item.append(el('span', 'cp-tick', proof.ok ? '✅' : '⚠️'), el('span', '', proof.text));
      const contract = globalThis.window?.DecentConfig?.contractAddress;
      if (proof.tokenId && contract) item.append(' ', link(`https://basescan.org/nft/${contract}/${proof.tokenId}`, 'proof'));
      if (proof.txHash) item.append(' ', link(`https://basescan.org/tx/${proof.txHash}`, 'proof'));
      if (proof.campaignId) {
        const terms = el('a', '', 'terms');
        terms.href = `?promotion=${encodeURIComponent(proof.campaignId)}`;
        item.append(' ', terms);
      }
      list.append(item);
    }
    return list;
  }

  function steps(claim) {
    const list = el('ol', 'cp-steps');
    const at = claim.status === 'paid' ? 3 : DONE.includes(claim.status) ? 2 : 1;
    [['🔍', 'Review'], ['✓', 'Approved'], ['💸', 'Paid']].forEach(([icon, label], index) => {
      const item = el('li', index + 1 < at ? 'is-done' : index + 1 === at ? 'is-now' : '', `${icon} ${label}`);
      list.append(item);
    });
    if (claim.status === 'needs-evidence') list.firstChild.textContent = '⏳ Evidence requested';
    return list;
  }

  function actionButton(row, label, run, primary = false, needsAction = primary) {
    const b = el('button', `payroll-btn ${primary ? 'payroll-btn-primary' : 'payroll-btn-secondary'}`, label);
    b.type = 'button';
    b.disabled = busy || isBusy() || !isAdminWallet();
    b.addEventListener('click', () => guard(run));
    row.append(b);
    setPayrollBadge(b, needsAction ? 1 : 0, 'Campaign action awaiting admin attention');
    return b;
  }

  function payoutRows(claim, campaign) {
    const box = el('div', 'cp-legs');
    const legs = claim.legs || [{ id: '', kind: 'wallet', recipient: claim.wallet, amountUnits: claim.amountUnits,
      status: claim.status, txHash: claim.txHash, single: true }];
    for (const leg of legs) {
      const asset = leg.single ? campaignAsset(campaign) : referralLegAsset(campaign, leg.id);
      const recipient = leg.kind === 'wallet' ? promotionPaymentWallet(claim, leg.single ? null : leg) : '';
      const row = el('div', `cp-leg is-${leg.status}`);
      row.dataset.leg = leg.id || 'claim';
      row.append(el('span', 'cp-leg-role', ROLE[leg.recipientRole] || (leg.fund ? `🏦 ${leg.fund}` : '💸 Payout')),
        el('strong', 'cp-leg-amount', formatAssetUnits(leg.amountUnits || 0, asset)));
      if (recipient) {
        const to = el('span', 'cp-leg-to', `→ ${last4(recipient)}`);
        to.title = recipient;
        row.append(to);
      }
      row.append(el('span', `cp-chip is-${leg.status}`, leg.status === 'pending' ? 'awaiting review' : leg.status));
      if (leg.match) row.append(el('small', '', `+ ${formatAssetUnits(leg.match.usdcUnits)} USDC match · settles in Fund matches above`));
      const target = leg.single ? {} : { legId: leg.id };
      const journalKey = `decentbusking:promotion-payment:${claim.id}${leg.single ? '' : `:${leg.id}`}`;
      if (leg.kind === 'wallet' && leg.status === 'approved') {
        actionButton(row, `Pay ${formatAssetUnits(leg.amountUnits || 0, asset)}`, async () => {
          if (campaign.template === 'sponsor' && !confirmAction('Have you rechecked the published refund and attribution-dispute policy before this payment?')) return 'Payment not started.';
          const subject = { ...claim, wallet: recipient, status: 'approved', amountUnits: leg.amountUnits };
          await enable({ claim: subject, snapshot: state, status: line, confirmAction });
          await pay({ claim, ...(leg.single ? {} : { leg }), snapshot: state, command, status: line,
            sponsorReviewConfirmed: campaign.template === 'sponsor' });
          return 'Payment verified on Base.';
        }, true);
      }
      if (leg.kind === 'wallet' && leg.status === 'payment-pending') {
        actionButton(row, 'Check receipt', async () => {
          let journal = null;
          try { journal = JSON.parse(storage.getItem(journalKey) || 'null'); } catch { /* fall back to typed hash */ }
          const hash = String(ask('Base transaction hash (update if replaced)', leg.txHash || journal?.hash || '') || '').trim();
          if (!hash) return 'No hash entered; nothing changed.';
          const result = await command({ action: 'reconcile', claimId: claim.id, ...target, txHash: hash });
          const updated = result.claims.find(c => c.id === claim.id);
          const now = leg.single ? updated : updated?.legs?.find(item => item.id === leg.id);
          if (now && (now.status === 'paid' || now.lastRevertedHash === hash.toLowerCase() ||
            !['payment-pending', 'pending'].includes(now.status))) storage.removeItem(journalKey);
          return now?.status === 'paid' ? 'Receipt verified.' : 'Still unresolved; do not send again.';
        }, false, true);
        if (!leg.txHash) actionButton(row, 'Review unsent', async () => {
          if (!confirmAction('Inspect the owner wallet history. Confirm only if no payment transaction was broadcast. Releasing this preparation does not change its payout destination.')) return 'Nothing changed.';
          const reason = String(ask('Record why no payment was broadcast:') || '').trim();
          if (!reason) return 'A wallet-history reason is required.';
          await command({ action: 'release-payment-preparation', claimId: claim.id, ...target, confirmNoBroadcast: true, reason });
          storage.removeItem(journalKey);
          return 'Unbroadcast preparation released.';
        });
      }
      if (leg.kind === 'funding-needed' && leg.status !== 'paid') {
        row.append(el('small', '', 'Transfer this exact allocation separately, then verify.'));
        actionButton(row, 'Verify fund deposit', async () => {
          const hash = String(ask('Fund deposit transaction hash', leg.txHash || '') || '').trim();
          if (!hash) return 'No hash entered; nothing changed.';
          await command({ action: 'reconcile-funding-leg', claimId: claim.id, legId: leg.id, txHash: hash });
          return 'Fund deposit checked.';
        }, false, true);
      }
      if (leg.txHash) row.append(link(`https://basescan.org/tx/${leg.txHash}`, 'receipt'));
      box.append(row);
    }
    for (const award of (campaign.bonusAwards || []).filter(item => item.claimId === claim.id)) {
      const row = el('div', `cp-leg is-${award.status}`);
      row.dataset.bonus = award.id;
      row.append(el('span', 'cp-leg-role', '🎁 Bonus'), el('strong', 'cp-leg-amount', formatAssetUnits(award.amountUnits || 0, rewardAsset(award.asset))),
        el('span', `cp-chip is-${award.status}`, award.status));
      if (award.status === 'approved') actionButton(row, 'Pay bonus', async () => {
        await sendGift({ campaign, award, snapshot: state, command, status: line });
        return 'Bonus verified on Base.';
      }, true);
      if (award.status === 'payment-pending') {
        actionButton(row, 'Check receipt', async () => {
          const hash = String(ask('Bonus transaction hash', award.txHash || '') || '').trim();
          await reconcileGift({ campaign, award, command, txHash: hash });
          return 'Bonus receipt checked.';
        }, false, true);
        if (!award.txHash) actionButton(row, 'Review unsent', async () => {
          if (!confirmAction('Inspect the owner wallet history. Confirm only if no bonus payment was broadcast.')) return 'Nothing changed.';
          await releaseGift({ campaign, award, command, reason: String(ask('Record why this bonus was not broadcast:') || '') });
          return 'Unbroadcast bonus released.';
        });
      }
      if (award.txHash) row.append(link(`https://basescan.org/tx/${award.txHash}`, 'receipt'));
      box.append(row);
    }
    return box;
  }

  function reviewControls(claim, campaign, proofs) {
    const box = el('div', 'cp-review');
    if (!['submitted', 'needs-evidence', 'approved'].includes(claim.status)) return box;
    const note = el('input', 'cp-note');
    note.maxLength = 2000;
    note.setAttribute('aria-label', 'Review note (public)');
    note.value = proofs.every(proof => proof.ok)
      ? `Checked: ${proofs.filter(proof => proof.id !== 'deadline').map(proof => proof.text).join('; ')}` : '';
    note.placeholder = 'Review note (public, required)';
    box.append(note);
    const sponsor = campaign.template === 'sponsor';
    const checks = sponsor ? ['New advertiser reviewed', 'Refund and attribution dispute policy reviewed'].map(text => {
      const label = el('label', 'cp-check');
      const box2 = el('input'); box2.type = 'checkbox';
      label.append(box2, ` ${text}`); box.append(label); return box2;
    }) : [];
    const review = decision => async () => {
      if (!note.value.trim()) return 'Add a review note first.';
      await command({ action: 'review', claimId: claim.id, decision, reason: note.value.trim(),
        confirmNewAdvertiser: checks[0]?.checked === true, confirmRefundAndDisputeReview: checks[1]?.checked === true });
      return decision === 'approved' ? 'Approved — reward reserved. Pay each line when ready.' : 'Review recorded.';
    };
    if (claim.status === 'approved') actionButton(box, 'Reject approved claim', review('rejected'));
    else {
      actionButton(box, '✓ Approve', review('approved'), true, claim.status === 'submitted');
      actionButton(box, 'Ask for evidence', review('needs-evidence'));
      actionButton(box, 'Reject', review('rejected'));
    }
    return box;
  }

  function card({ claim, campaign }) {
    const proofs = claimProofs(claim, campaign, state);
    const article = el('article', `cp-card is-${claim.status}`);
    article.dataset.claim = claim.id;
    const head = el('h5', 'cp-head');
    const title = el('a', '', `🎟 ${campaign.title || 'Campaign'}`);
    title.href = `?promotion=${encodeURIComponent(campaign.id)}`;
    head.append(title, el('span', 'cp-total', isMixedAssetReferral(campaign)
      ? campaignMoneyText(campaign, 'rewardUnits') : formatAssetUnits(claim.amountUnits || 0, campaignAsset(campaign))));
    setPayrollBadge(head, claim.status === 'needs-evidence' ? 0 : 1, 'Campaign review or settlement awaiting admin attention');
    const people = el('div', 'cp-people');
    people.append(person(claim.wallet, claim.subjectWallet ? 'referrer' : 'claimant'));
    if (claim.subjectWallet) people.append(el('span', 'cp-arrow', '→'), person(claim.subjectWallet, 'musician'));
    const details = el('details', 'cp-audit');
    details.append(el('summary', '', 'Full evidence & history'), el('p', '', claim.evidence || ''));
    for (const h of claim.history || []) details.append(el('p', '', `${day(h.at)} · ${last4(h.reviewer)} · ${h.action}: ${h.reason}`));
    article.append(head, people, proofList(claim, campaign), steps(claim), payoutRows(claim, campaign),
      reviewControls(claim, campaign, proofs), details);
    return article;
  }

  function render() {
    const items = campaignPayoutClaims(state);
    const head = el('div', 'supporter-payroll-head');
    head.append(el('h4', '', '🎟 Campaign payouts'), el('span', 'supporter-payroll-count', `${items.length}`));
    const attention = items.filter(({ claim }) => claim.status !== 'needs-evidence').length;
    setPayrollBadge(head.querySelector('h4'), attention, `${attention} campaign claims awaiting admin attention`);
    root.replaceChildren(head, el('p', 'rc-help', 'Each card shows who did the work, their proof, and each payout. Approve, then pay each line on Base.'));
    const grid = el('div', 'cp-grid');
    for (const item of items) grid.append(card(item));
    root.append(grid);
    line = el('p', 'payroll-status');
    line.setAttribute('role', 'status');
    root.append(line);
    if (!items.length) status('No campaign payouts waiting. ✨');
  }

  async function guard(run) {
    if (busy || isBusy()) { status('Another Payroll action is in progress.', true); return; }
    busy = true; setBusy(true);
    let message = '', failed = false;
    try {
      render();
      status('Working…');
      message = await run() || '';
    } catch (error) {
      failed = true;
      message = `${error.shortMessage || error.message}. Preserve pending receipts; do not send again.`;
    } finally {
      busy = false; setBusy(false);
      try { state = await fetchState(); }
      catch (error) { failed = true; message = `${message} Refresh failed: ${error.message}`; }
      render();
      status(message, failed);
    }
  }

  return {
    async load() {
      if (busy) return;
      try { state = await fetchState(); render(); }
      catch (error) { root.textContent = `Campaign payouts unavailable: ${error.message}`; }
    },
  };
}

let mounted;
export async function loadCampaignPayouts(doc = globalThis.document, options = {}) {
  const root = doc?.getElementById('payroll-campaign-payouts');
  if (!root) return;
  if (mounted?.root !== root) mounted = { root, view: createCampaignPayouts({ root, ...options }) };
  await mounted.view.load();
}
