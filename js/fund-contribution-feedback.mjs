import { announcePaymentCelebration } from './payment-celebration.mjs';
import { burstInto, replayClass } from './celebrate.mjs';

const FUND_ICONS = {
  'dbusk-playback': '🎧', 'dbusk-top10': '🏆', 'dbusk-repo-dev': '🛠',
  'dbusk-pinners': '📌', 'dbusk-live-performers': '🎤', 'dbusk-promotionals': '✨',
  'dbusk-referrals': '🤝', 'dbusk-pinner-campaigns': '🌐',
};

export function createContributionFeedback(dialog) {
  const doc = dialog.ownerDocument;
  const win = doc.defaultView;
  const waiting = doc.createElement('section');
  waiting.className = 'fund-payment-wait';
  waiting.hidden = true;
  waiting.setAttribute('aria-label', 'Verifying your contribution');
  waiting.innerHTML = `<div class="fund-payment-portal" aria-hidden="true"><i></i><i></i><span>⚸</span><b>✦</b></div>
    <h2>Your gift is on its way</h2>
    <p class="fund-payment-step" role="status" aria-live="polite"></p>
    <p class="fund-payment-count"></p>
    <small>Stay here while Base verifies the receipts. An approval is not a donation.</small>`;
  dialog.append(waiting);
  const step = waiting.querySelector('.fund-payment-step');
  const count = waiting.querySelector('.fund-payment-count');
  let arrival, timer, observer;
  const positionArrival = () => {
    if (!arrival) return;
    const top = Math.max(100, doc.getElementById('artist-filter-bar')?.getBoundingClientRect().bottom || 0) + 16;
    let bottom = 130;
    for (const footer of doc.querySelectorAll('decent-foot, #radio-footer')) {
      const bounds = footer.getBoundingClientRect();
      if (bounds.height && bounds.top > win.innerHeight / 2) bottom = Math.max(bottom, win.innerHeight - bounds.top + 12);
    }
    arrival.style.setProperty('--fund-arrival-top', `${top}px`);
    const destinations = arrival.querySelector('.fund-arrival-destinations');
    destinations.style.maxHeight = `${Math.max(40, (win.innerHeight - top - bottom - 20) * .4)}px`;
    const celebration = doc.getElementById('payment-celebration-root');
    celebration?.style.setProperty('--fund-return-bottom', `${bottom}px`);
    celebration?.style.setProperty('--fund-return-height', `${Math.max(60, win.innerHeight - bottom - destinations.getBoundingClientRect().bottom - 16)}px`);
  };
  const clearArrival = () => {
    win.clearTimeout(timer);
    observer?.disconnect();
    win.removeEventListener('resize', positionArrival);
    arrival?.remove();
    arrival = null;
    doc.removeEventListener('visibilitychange', onVisibility);
  };
  const onVisibility = () => { if (doc.hidden) clearArrival(); };
  const end = () => {
    waiting.hidden = true;
    dialog.removeAttribute('aria-busy');
  };
  const complete = legs => {
    if (!legs.length || legs.some(leg => leg.status !== 'confirmed' || !/^0x[0-9a-f]{64}$/i.test(leg.txHash))) {
      throw new Error('Only verified contributions can return home and celebrate');
    }
    end();
    dialog.close();
    doc.getElementById('fund-breakdown-dialog')?.close();
    doc.dispatchEvent(new CustomEvent('fund-contribution-home'));
    const result = announcePaymentCelebration({
      chainId: 8453, txHash: legs.at(-1).txHash, source: 'fund-us',
      title: 'Thank you for growing DecentBusking!',
      summary: `${legs.length} verified contribution${legs.length === 1 ? '' : 's'} · your gifts have landed`,
      txLabel: 'Confirmed on Base · receipts below each funded destination',
    });
    if (!result.accepted) return;
    clearArrival();
    arrival = doc.createElement('section');
    arrival.className = 'fund-arrival';
    arrival.setAttribute('aria-label', 'Verified donation destinations');
    const destinations = doc.createElement('div');
    destinations.className = 'fund-arrival-destinations';
    const targets = new Map();
    for (const leg of legs) {
      let target = targets.get(leg.slug);
      if (!target) {
        target = doc.createElement('article');
        target.className = 'fund-arrival-destination';
        target.dataset.fundedSlug = leg.slug;
        const title = doc.createElement('strong');
        title.textContent = `${FUND_ICONS[leg.slug] || '✦'} ${leg.label}`;
        target.append(title);
        destinations.append(target);
        targets.set(leg.slug, target);
      }
      const receipt = doc.createElement('a');
      receipt.href = `https://basescan.org/tx/${leg.txHash}`;
      receipt.target = '_blank';
      receipt.rel = 'noopener noreferrer';
      receipt.textContent = `+${leg.amountText} ${leg.assetText} ✓`;
      target.append(receipt);
    }
    arrival.append(destinations);
    doc.body.append(arrival);
    positionArrival();
    win.addEventListener('resize', positionArrival);
    if (win.ResizeObserver) {
      observer = new win.ResizeObserver(positionArrival);
      for (const element of doc.querySelectorAll('#artist-filter-bar, decent-foot, #radio-footer')) observer.observe(element);
    }
    const config = win.DecentConfig?.radioFunds || { playback: 'dbusk-playback', topTen: 'dbusk-top10' };
    for (const [slug, destination] of targets) {
      const header = doc.getElementById(slug === config.topTen ? 'dbusk-top10-button'
        : slug === config.playback ? 'dbusk-playback-button' : '');
      const target = header || destination;
      replayClass(target, 'fund-arrival-lit', 4500);
      void burstInto(arrival, { target, items: ['💸', '🪙', '✨'], count: 8, duration: 1900 })
        .catch(error => console.warn('[fund-contribution] Destination animation failed:', error));
    }
    doc.addEventListener('visibilitychange', onVisibility);
    timer = win.setTimeout(clearArrival, 9000);
  };
  return {
    begin() {
      clearArrival();
      waiting.hidden = false;
      dialog.setAttribute('aria-busy', 'true');
      step.textContent = 'Preparing your wallet and checking Base…';
      count.textContent = '';
    },
    update(text) { if (!waiting.hidden) step.textContent = text; },
    progress(legs) {
      if (!waiting.hidden) count.textContent = `${legs.filter(leg => leg.status === 'confirmed').length} / ${legs.length} contributions verified`;
    },
    end,
    complete,
  };
}
