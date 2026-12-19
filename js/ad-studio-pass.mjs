import { isAdminWallet } from './admin-access.mjs';

const account = () => window._wallet?.address?.toLowerCase() || '';
const pendingKey = wallet => `dvert-pass-submitted:${wallet}`;

export function mountStudioPass(button, access, enter) {
  const dialog = document.createElement('dialog');
  dialog.className = 'ad-studio ads-pass';
  dialog.setAttribute('aria-labelledby', 'ads-pass-title');
  dialog.innerHTML = `<header class="ads-head"><h2 id="ads-pass-title">🎟 Get your Studio pass</h2>
    <button class="ads-close" type="button" aria-label="Close pass panel">✕</button></header>
    <section class="ads-card">
      <strong data-pass-steps>① Connect → ② Get a pass → ③ 🎬 Studio opens</strong>
      <p>Your drafts and voices, plus $10 each week for Runway, ElevenLabs and DBusker scripts.</p>
      <div class="ads-pass-cards">${['DVert', 'DecentBusking'].map((name, n) => `<article data-pass="${n ? 75 : 73}">
        <img src="img/supporters/${name.toLowerCase()}.jpg" alt="" loading="lazy">
        <strong>${name} Supporter #${n ? 75 : 73}</strong>
        <small class="ads-meta"></small><button type="button" class="ads-btn" disabled>Checking Base…</button></article>`).join('')}</div>
      <div class="ads-row"><button class="ads-btn ads-ghost" type="button" data-check-pass>Connect to check my pass</button>
        <button type="button" class="ads-i" aria-label="How the pass works" aria-expanded="false">ⓘ</button></div>
      <p class="ads-meta" data-pass-help hidden>Either token opens Studio. A purchase checks Base, approves only the listed USDC if needed, then buys one edition. Wallet approvals are separate from signing into Studio.</p>
      <p role="status" aria-live="polite"></p><a data-pass-tx target="_blank" rel="noopener noreferrer" hidden>View purchase on BaseScan ↗</a>
    </section>`;
  document.body.append(dialog);
  const $ = selector => dialog.querySelector(selector);
  const close = $('.ads-close'), check = $('[data-check-pass]'), status = $('[role=status]');
  const cards = [...dialog.querySelectorAll('article')];
  let busy = false, unavailable = false;
  const message = text => { status.textContent = text; status.style.removeProperty('color'); };
  const update = () => {
    const pending = account() && localStorage.getItem(pendingKey(account()));
    const tx = $('[data-pass-tx]');
    tx.hidden = !/^0x[\da-f]{64}$/i.test(pending || '');
    if (!tx.hidden) tx.href = `https://basescan.org/tx/${pending}`;
    check.textContent = account() ? '↻ Check my pass' : 'Connect to check my pass';
    check.disabled = close.disabled = busy;
    for (const card of cards) {
      const buy = card.querySelector('button');
      buy.disabled = busy || unavailable || !!pending || !card.price;
      if (!busy && card.price) buy.textContent = pending ? 'Check transaction' : `Buy · ${card.price}`;
    }
    if (pending && !busy) message('Purchase submitted. Check your Base transaction, then recheck access here. Do not buy again.');
  };
  const openIfMember = async (wallet, fresh) => {
    if (!wallet) return false;
    const member = isAdminWallet(wallet) || await access(wallet, fetch, fresh);
    if (wallet !== account()) throw new Error('Wallet changed. Check access for the current wallet.');
    unavailable = false;
    if (!member) return false;
    localStorage.removeItem(pendingKey(wallet));
    dialog.close();
    await enter();
    return true;
  };
  const checkout = async card => {
    if (busy) return;
    busy = true;
    update();
    try {
      if (!account()) {
        message('① Connect your wallet…');
        if (window._wallet?.connect) await window._wallet.connect();
        else await window.DecentHead?.getWallet?.()?.connect();
      }
      const wallet = account();
      if (!wallet) throw new Error('Connect a wallet to check access. No purchase was made.');
      message('Checking your Base pass…');
      unavailable = true;
      if (await openIfMember(wallet, true)) return;
      const pending = localStorage.getItem(pendingKey(wallet));
      if (pending) {
        const provider = window._wallet.rawProvider;
        if (!card && provider && BigInt(await provider.request({ method: 'eth_chainId' })) === 8453n) {
          const receipt = await provider.request({ method: 'eth_getTransactionReceipt', params: [pending] });
          if (receipt?.status === '0x0' && receipt.transactionHash === pending && account() === wallet) {
            localStorage.removeItem(pendingKey(wallet));
            message('The purchase reverted on Base. You can try again.');
          }
        }
        return;
      }
      if (!card) {
        message('No pass found on Base. Either Supporter token opens Studio.');
        return;
      }
      const result = await card.buy({ address: wallet, raw: window._wallet.rawProvider,
        submitted: hash => localStorage.setItem(pendingKey(wallet), hash) });
      if (!result?.confirmed) {
        if (result && !result.uncertain) localStorage.removeItem(pendingKey(wallet));
        return;
      }
      update();
      message('✓ Purchase confirmed · checking access on Base…');
      for (let n = 0; n < 4; n++) {
        if (n) await new Promise(resolve => setTimeout(resolve, n * 1200));
        if (await openIfMember(wallet, true)) return;
      }
    } catch (error) { message(error.message); }
    finally { busy = false; update(); }
  };
  const list = async () => {
    const { buySupporterListing, loadVerifiedSupporterListing } = await import('./components/about-override.js?v=20261219-studio-pass');
    await Promise.all(cards.map(async card => {
      const buy = card.querySelector('button'), info = card.querySelector('small');
      const config = window.DecentConfig;
      const terms = card.dataset.pass === '75' ? config?.supporterDnft : config?.supporterListings?.find(l => l.project === 'DVert');
      try {
        if (!terms?.listingId || terms.tokenId !== card.dataset.pass) throw new Error('This pass is not configured.');
        const result = await loadVerifiedSupporterListing(terms.listingId);
        if (!result.ok) throw new Error(result.message);
        if (String(result.listing.tokenId) !== card.dataset.pass) throw new Error('Listing does not match this pass.');
        info.textContent = `Base · ${result.listing.available} left`;
        card.price = result.priceLabel;
        card.buy = context => buySupporterListing(result.id, result.listing.priceAmount, buy, status, context);
      } catch (error) {
        info.textContent = error.message;
        card.price = '';
        buy.textContent = error.message === 'Sold out' ? 'Sold out' : 'Unavailable';
      }
      update();
    }));
  };
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  $('.ads-i').onclick = event => {
    $('[data-pass-help]').hidden = !$('[data-pass-help]').hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!$('[data-pass-help]').hidden));
  };
  check.onclick = () => void checkout();
  for (const card of cards) card.querySelector('button').onclick = () => void checkout(card);
  button.hidden = false;
  button.onclick = async () => {
    button.disabled = true;
    try {
      unavailable = !!account();
      message('');
      try {
        if (await openIfMember(account(), !!account() && !!localStorage.getItem(pendingKey(account())))) return;
      } catch (error) {
        unavailable = true;
        message(error.message);
      }
      for (const card of cards) {
        card.price = '';
        card.querySelector('button').textContent = 'Checking Base…';
        card.querySelector('small').textContent = '';
      }
      update();
      dialog.showModal();
      await list();
    } catch (error) {
      unavailable = true;
      message(error.message);
      update();
      if (!dialog.open) dialog.showModal();
    } finally { button.disabled = false; }
  };
  for (const name of ['wallet-connected', 'wallet-disconnected']) {
    document.addEventListener(name, () => { if (dialog.open && !busy) void checkoutIfConnected(); });
  }
  function checkoutIfConnected() {
    if (account()) return checkout();
    unavailable = false;
    message('');
    update();
  }
}
