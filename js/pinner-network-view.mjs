import { fetchPinnerState } from './pinner-rewards-ui.mjs?v=20261129-pinner-auto';
import { PINNER_POLICY } from './pinner-rewards.mjs';
import { formatUsdcUnits } from './usdc-format.mjs';
import { infoTip } from './pinner-tip.mjs?v=20261129-pinner-auto';

export function pinnerHealth(pinner, now = Date.now()) {
  if (pinner.status !== 'active') return pinner.status;
  const age = now - Date.parse(pinner.lastVerifiedAt);
  if (!Number.isFinite(age) || age < 0 || age > PINNER_POLICY.staleAfterMs) return 'unverified';
  return pinner.lastCheck?.ok === false ? 'degraded' : 'verified';
}

export function pinnerNetworkSummary(state, now = Date.now()) {
  const participants = state.participants;
  return {
    enrolled: participants.length,
    approved: participants.filter(pinner => pinner.status === 'active').length,
    verified: participants.filter(pinner => pinnerHealth(pinner, now) === 'verified').length,
    qualified: participants.filter(pinner => pinner.qualified).length,
  };
}

export function monthlyPinnerCost({ watts, hoursPerDay, pricePerKwh, hosting }) {
  const values = [watts, hoursPerDay, pricePerKwh, hosting].map(value =>
    String(value).trim() ? Number(value) : NaN);
  if (values.some(value => !Number.isFinite(value) || value < 0) || values[1] > 24) {
    throw new Error('Enter nonnegative costs and 0–24 hours per day.');
  }
  return values[0] / 1000 * values[1] * 30 * values[2] + values[3];
}

export function createPinnerNetworkView({ root, fetchImpl = fetch }) {
  const doc = root.ownerDocument;
  let state, selected = '', loading = false;
  const el = (tag, text, className = '') => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    node.className = className;
    return node;
  };
  const svgNode = (tag, attrs, text) => {
    const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const short = wallet => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;
  const choose = wallet => { selected = selected === wallet ? '' : wallet; render(); root.querySelector(`[data-node="${selected}"]`)?.focus(); };
  function pot() {
    const hero = el('section', undefined, 'pinner-pot');
    const amount = el('strong', undefined, 'pinner-pot-amount');
    amount.append(el('span', formatUsdcUnits(state.fund.availableUnits)), el('small', 'USDC'));
    const label = el('p', undefined, 'pinner-pot-label');
    label.append(el('span', 'This week’s pinning pot'), infoTip(doc, [
      'The weekly pot is shared by qualifying nodes, weighted by successful checks. More pinners add independent copies, but divide the same pot unless funding grows. Awards are finalized at the New York weekly cutoff and paid by owner-signed payroll.',
      `${formatUsdcUnits(state.fund.reservedUnits)} USDC reserved for unpaid awards.`,
      `Verifier last updated: ${state.lastCheckedAt ? new Date(state.lastCheckedAt).toLocaleString() : 'not yet reported'}. This is a snapshot, not continuous monitoring.`,
    ], 'About the weekly pot'));
    hero.append(label, amount);
    if (state.fund.warning) hero.append(el('p', state.fund.warning, 'pinner-status is-error'));
    return hero;
  }
  function legend() {
    const row = el('div', undefined, 'pinner-legend');
    for (const [kind, text] of [['verified', 'verified · 24h'], ['pending', 'pending / stale'], ['suspended', 'paused']]) {
      const chip = el('span', undefined, `pinner-legend-chip is-${kind}`);
      chip.append(el('i'), el('span', text));
      row.append(chip);
    }
    row.append(infoTip(doc, 'Lines show registered membership, not live swarm traffic or a geographic location. Tap a node to inspect it.', 'About the map'));
    return row;
  }
  function nodeCard(pinner) {
    const card = el('article', undefined, 'pinner-node-card');
    const you = pinner.wallet === window._wallet?.address?.toLowerCase();
    const health = pinnerHealth(pinner);
    card.append(el('strong', `${you ? '✨ You · ' : ''}${short(pinner.wallet)} · ${health}`));
    const meter = el('meter');
    meter.min = 0; meter.max = 100; meter.value = pinner.availabilityBps / 100;
    meter.setAttribute('aria-label', 'This week’s check availability');
    const facts = el('div', undefined, 'pinner-node-facts');
    facts.append(el('span', `✓ ${pinner.successfulChecks}`), el('span', `✕ ${pinner.failedChecks}`),
      el('span', `${(pinner.availabilityBps / 100).toFixed(1)}% / 90%`),
      el('span', pinner.qualified ? `≈ ${formatUsdcUnits(pinner.estimatedUnits)} USDC` : 'not qualified yet'));
    card.append(meter, facts);
    const notes = [`Peer ${pinner.peerId}`, pinner.qualified ? 'Estimate only; the closed-week receipt fixes the award.'
      : 'Needs at least 20 checks, 90% availability and a recent successful check.'];
    if (pinner.lastCheck) notes.push(`Last check ${new Date(pinner.lastCheck.at).toLocaleString()} · ${pinner.lastCheck.ok ? 'passed' : pinner.lastCheck.reason || 'failed'}`);
    card.append(infoTip(doc, notes, 'Node details'));
    return card;
  }
  function archiveCard() {
    const card = el('article', undefined, 'pinner-node-card is-archive');
    const owner = state.ownerWallet?.toLowerCase() || '';
    const operator = state.participants.find(pinner => pinner.wallet === owner);
    card.append(el('strong', '🎵 DBusk archive · operator node'),
      el('p', operator ? `Operator node ${pinnerHealth(operator)} · ${operator.successfulChecks} checks this week`
        : 'The operator keeps the founding copy. Its reward-node enrollment appears here once approved.'));
    return card;
  }
  function render() {
    root.replaceChildren();
    if (!state?.ready || state.rewardStatus !== 'active') {
      root.append(el('p', state?.lastError || 'Pinner verification is unavailable. Health and earnings cannot be confirmed.', 'pinner-status is-error'));
      return;
    }
    root.append(pot());
    const summary = pinnerNetworkSummary(state);
    const stats = el('div', undefined, 'pinner-network-stats');
    for (const [value, label] of [[summary.enrolled, 'nodes'], [summary.approved, 'approved'],
      [summary.verified, 'verified'], [summary.qualified, 'qualifying']]) {
      const card = el('div');
      card.append(el('strong', String(value)), el('span', label));
      stats.append(card);
    }
    root.append(stats);
    const svg = svgNode('svg', { viewBox: state.participants.length ? '0 0 640 330' : '200 70 240 180', role: 'group', 'aria-label': 'Registered pinners around the community archive. Lines show membership, not peer-to-peer connections.' });
    if (!state.participants.length) svg.classList.add('is-solo');
    const nodes = state.participants.slice(0, 40);
    const focusable = (group, wallet, label) => {
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', label);
      group.setAttribute('aria-pressed', String(selected === wallet));
      group.dataset.node = wallet;
      group.addEventListener('click', () => choose(wallet));
      group.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(wallet); } });
    };
    nodes.forEach((pinner, index) => {
      const angle = -Math.PI / 2 + 2 * Math.PI * index / nodes.length;
      const x = 320 + Math.cos(angle) * 245, y = 160 + Math.sin(angle) * 120;
      const health = pinnerHealth(pinner);
      svg.append(svgNode('line', { x1: 320, y1: 160, x2: x, y2: y, class: `pinner-map-link is-${health}` }));
      const group = svgNode('g', { class: `pinner-map-node is-${health}${selected === pinner.wallet ? ' is-selected' : ''}` });
      group.append(svgNode('circle', { cx: x, cy: y, r: 13 }),
        svgNode('text', { x, y: y + 29, 'text-anchor': 'middle' }, short(pinner.wallet)));
      focusable(group, pinner.wallet, `${pinner.wallet}: ${health}. Inspect node`);
      svg.append(group);
    });
    const core = svgNode('g', { class: `pinner-map-core-group${selected === 'archive' ? ' is-selected' : ''}` });
    core.append(svgNode('circle', { cx: 320, cy: 160, r: 64, class: 'pinner-map-pulse' }),
      svgNode('circle', { cx: 320, cy: 160, r: 47, class: 'pinner-map-core' }),
      svgNode('text', { x: 320, y: 155, 'text-anchor': 'middle', class: 'pinner-map-title' }, 'DBusk'),
      svgNode('text', { x: 320, y: 175, 'text-anchor': 'middle' }, 'archive'));
    focusable(core, 'archive', 'DBusk community archive. Inspect operator node');
    svg.append(core);
    const figure = el('figure', undefined, 'pinner-network-map');
    figure.append(svg);
    root.append(figure, legend());
    if (state.participants.length > nodes.length) root.append(el('p', `Showing ${nodes.length} of ${state.participants.length} nodes.`, 'pinner-help'));
    const mine = state.participants.find(pinner => pinner.wallet === selected);
    if (selected === 'archive') root.append(archiveCard());
    else if (mine) root.append(nodeCard(mine));
  }
  async function load() {
    if (loading) return;
    loading = true;
    root.textContent = 'Reading verified community nodes…';
    try {
      state = await fetchPinnerState({ fetchImpl });
      const you = window._wallet?.address?.toLowerCase();
      if (!selected && state.participants.some(pinner => pinner.wallet === you)) selected = you;
      render();
    } catch (error) {
      state = null;
      root.replaceChildren(el('p', `Network health unavailable: ${error.message}`, 'pinner-status is-error'));
    } finally { loading = false; }
  }
  return { load };
}
