import { fetchPinnerState } from './pinner-rewards-ui.mjs?v=20261130-station-inbox';
import { PINNER_POLICY } from './pinner-rewards.mjs';
import { pinnerQualification, QUALIFICATION_EXPLAINER } from './pinner-qualification.mjs?v=20261206-qualifying';
import { formatUsdcUnits } from './usdc-format.mjs';
import { infoTip } from './pinner-tip.mjs?v=20261205-pinner-calc';
import { loadStationIdentity, stationHeader } from './pinner-identity.mjs?v=20261130-pinner-stations';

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

/** Cumulative month-by-month net if today's pot and pinner count simply repeated; informational only. */
export function projectPinnerEarnings({ weeklyPot, pinners, hardware, internet, internetShare = 100, watts, hoursPerDay,
  pricePerKwh, otherMonthly = 0, months }) {
  const [pot, sharing, upfront, line, share, horizon] = [weeklyPot, pinners, hardware, internet, internetShare, months]
    .map(value => String(value).trim() ? Number(value) : NaN);
  if ([pot, upfront, line, share].some(value => !Number.isFinite(value) || value < 0) || share > 100
    || !Number.isFinite(sharing) || sharing < 1 || !Number.isInteger(horizon) || horizon < 1 || horizon > 60) {
    throw new Error('Enter nonnegative amounts, at least 1 pinner, 0–100% internet share and 1–60 months.');
  }
  const monthlyCost = monthlyPinnerCost({ watts, hoursPerDay, pricePerKwh, hosting: otherMonthly }) + line * share / 100;
  const weekly = pot / sharing;
  const monthlyIncome = weekly * 52 / 12;
  const points = Array.from({ length: horizon + 1 }, (_, month) => ({ month, net: (monthlyIncome - monthlyCost) * month - upfront }));
  const margin = monthlyIncome - monthlyCost;
  return { weekly, monthlyIncome, monthlyCost, points, final: points.at(-1).net,
    breakEvenMonth: margin > 0 ? upfront / margin : upfront === 0 && margin === 0 ? 0 : null };
}

const W = 640, H = 360, CX = 320, CY = 172, SQUASH = 0.6, MAX_NODES = 40;
const GOLDEN_ANGLE = 2.399963229728653;
const stableUnit = key => {
  let hash = 2166136261;
  for (const char of String(key)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967295;
};

export function createPinnerNetworkView({ root, fetchImpl = fetch, onLoad = () => {} }) {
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
      'The weekly pot is shared by qualified nodes (20+ checks, 90% passing, a pass in the last 24 hours), weighted by successful checks. More pinners add independent copies, but divide the same pot unless funding grows. Awards are finalized at the New York weekly cutoff and paid by owner-signed payroll.',
      `${formatUsdcUnits(state.fund.reservedUnits)} USDC reserved for unpaid awards.`,
      `Verifier last updated: ${state.lastCheckedAt ? new Date(state.lastCheckedAt).toLocaleString() : 'not yet reported'}. This is a snapshot, not continuous monitoring.`,
    ], 'About the weekly pot'));
    hero.append(label, amount);
    if (state.fund.warning) hero.append(el('p', state.fund.warning, 'pinner-status is-error'));
    return hero;
  }
  function legend() {
    const row = el('div', undefined, 'pinner-legend');
    for (const [kind, text] of [['verified', 'verified · 24h'], ['pending', 'pending / stale'], ['suspended', 'paused'], ['pinata', 'shared Pinata']]) {
      const chip = el('span', undefined, `pinner-legend-chip is-${kind}`);
      chip.append(el('i'), el('span', text));
      row.append(chip);
    }
    row.append(infoTip(doc, 'Each star is a copy of the DecentBusking archive. Lines show registered membership, not live swarm traffic or a geographic location. Tap a star to inspect it.', 'About the map'));
    return row;
  }
  function nodeCard(pinner) {
    const card = el('article', undefined, 'pinner-node-card');
    const you = pinner.wallet === window._wallet?.address?.toLowerCase();
    const health = pinnerHealth(pinner);
    card.classList.add('is-station');
    card.append(stationHeader(doc, pinner.wallet, { mine: you, health, fetchImpl }),
      el('strong', `${you ? 'Your node' : 'Node'} · ${health}`, 'pinner-station-health'));
    const standing = pinnerQualification(pinner, { now: Date.now(), closeAt: Date.parse(state.nextCloseAt) });
    const meter = el('meter');
    meter.min = 0; meter.max = standing.meter.max; meter.value = standing.meter.value;
    meter.setAttribute('aria-label', `Checks this week toward the ${standing.needChecks} needed`);
    const facts = el('div', undefined, 'pinner-node-facts');
    facts.append(el('span', `✓ ${pinner.successfulChecks}`), el('span', `✕ ${pinner.failedChecks}`),
      el('span', standing.headline, `pinner-standing is-${standing.state}`),
      el('span', pinner.qualified ? `≈ ${formatUsdcUnits(pinner.estimatedUnits)} USDC` : 'not in this week’s split yet'));
    card.append(meter, facts);
    const notes = [`Peer ${pinner.peerId}`, standing.detail, ...(pinner.qualified ? ['Estimate only; the closed-week receipt fixes the award.'] : QUALIFICATION_EXPLAINER)];
    if (pinner.lastCheck) notes.push(`Last check ${new Date(pinner.lastCheck.at).toLocaleString()} · ${pinner.lastCheck.ok ? 'passed' : pinner.lastCheck.reason || 'failed'}`);
    card.append(infoTip(doc, notes, 'Node details'));
    return card;
  }
  function archiveCard() {
    const card = el('article', undefined, 'pinner-node-card is-archive');
    const owner = state.ownerWallet?.toLowerCase() || '';
    const operator = state.participants.find(pinner => pinner.wallet === owner);
    if (operator) card.append(stationHeader(doc, operator.wallet, { mine: operator.wallet === window._wallet?.address?.toLowerCase(),
      health: pinnerHealth(operator), fetchImpl }));
    card.append(el('strong', '🎵 DBusk archive · operator node'),
      el('p', operator ? `Operator node ${pinnerHealth(operator)} · ${operator.successfulChecks} checks this week`
        : 'The operator keeps the founding copy. Its reward-node enrollment appears here once approved.'));
    return card;
  }
  function pinataCard() {
    const card = el('article', undefined, 'pinner-node-card is-pinata');
    card.append(el('strong', '☁ Shared Pinata · primary copy'),
      el('p', 'The shared pinning service holds the primary copy of every song, album and playlist CID. Community nodes add independent copies around it.'));
    return card;
  }
  function focusable(group, key, label) {
    group.setAttribute('tabindex', '0');
    group.setAttribute('role', 'button');
    group.setAttribute('aria-label', label);
    group.setAttribute('aria-pressed', String(selected === key));
    group.dataset.node = key;
    group.addEventListener('click', () => choose(key));
    group.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(key); } });
  }
  function constellation() {
    const nodes = state.participants.slice(0, MAX_NODES);
    const you = window._wallet?.address?.toLowerCase();
    const svg = svgNode('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group',
      'aria-label': 'DecentBusking data canopy: nodes holding community copies around the archive. Lines show membership, not peer-to-peer traffic or geography.' });
    const defs = svgNode('defs', {});
    const glow = svgNode('radialGradient', { id: 'pinner-hub-glow' });
    glow.append(svgNode('stop', { offset: '0%', 'stop-color': '#50edca', 'stop-opacity': '.35' }), svgNode('stop', { offset: '100%', 'stop-color': '#50edca', 'stop-opacity': '0' }));
    const clip = svgNode('clipPath', { id: 'pinner-hub-clip' });
    clip.append(svgNode('circle', { cx: CX, cy: CY, r: 36 }));
    defs.append(glow, clip);
    svg.append(defs);
    const sky = svgNode('g', { class: 'pinner-map-sky', 'aria-hidden': 'true' });
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let star = 0; star < 64; star++) {
      sky.append(svgNode('circle', { cx: (rand() * W).toFixed(1), cy: (rand() * H).toFixed(1), r: (rand() * 1.1 + 0.3).toFixed(2),
        class: 'pinner-star', style: `--d:${(rand() * 4).toFixed(2)}s;opacity:${(rand() * 0.4 + 0.15).toFixed(2)}` }));
    }
    for (const radius of [92, 170, 250]) sky.append(svgNode('ellipse', { cx: CX, cy: CY, rx: radius, ry: radius * SQUASH, class: 'pinner-map-orbit' }));
    sky.append(svgNode('circle', { cx: CX, cy: CY, r: 110, fill: 'url(#pinner-hub-glow)' }));
    svg.append(sky);
    const edges = svgNode('g', { class: 'pinner-map-edges', 'aria-hidden': 'true' });
    const dots = svgNode('g', {});
    const curve = (key, x, y) => {
      const bend = 0.18 + stableUnit(key) * 0.18;
      const mx = (CX + x) / 2, my = (CY + y) / 2, dx = x - CX, dy = y - CY;
      return `M ${CX} ${CY} Q ${(mx - dy * bend).toFixed(1)} ${(my + dx * bend).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
    };
    const bounds = { x0: CX - 70, x1: CX + 70, y0: CY - 60, y1: CY + 72 };
    let clips = 0;
    const portrait = (group, wallet, x, y, size) => {
      void loadStationIdentity(wallet, { fetchImpl }).then(identity => {
        if (!identity?.avatar.length || !group.isConnected) return;
        const id = `pinner-node-clip-${++clips}-${wallet.slice(2, 10)}`;
        const clip = svgNode('clipPath', { id });
        clip.append(svgNode('circle', { cx: x, cy: y, r: size - 1 }));
        defs.append(clip);
        const picture = svgNode('image', { x: x - size, y: y - size, width: size * 2, height: size * 2,
          'clip-path': `url(#${id})`, preserveAspectRatio: 'xMidYMid slice', class: 'pinner-map-portrait' });
        const tryAvatar = index => {
          if (index >= identity.avatar.length) { picture.remove(); group.classList.remove('has-portrait'); return; }
          picture.onerror = () => tryAvatar(index + 1);
          picture.setAttribute('href', identity.avatar[index]);
        };
        group.querySelector('.pinner-map-status')?.before(picture);
        group.querySelector('.pinner-map-glyph')?.remove();
        group.classList.add('has-portrait');
        tryAvatar(0);
        const title = group.querySelector('.pinner-map-label');
        if (title && !title.dataset.you) title.textContent = identity.name.length > 16 ? `${identity.name.slice(0, 15)}…` : identity.name;
      });
    };
    const star = (key, x, y, health, label, { size = 11, name, avatar, wallet, mine } = {}) => {
      bounds.x0 = Math.min(bounds.x0, x - 44); bounds.x1 = Math.max(bounds.x1, x + 44);
      bounds.y0 = Math.min(bounds.y0, y - 30); bounds.y1 = Math.max(bounds.y1, y + size + 26);
      edges.append(svgNode('path', { d: curve(key, x, y), class: `pinner-map-link is-${health}` }));
      const group = svgNode('g', { class: `pinner-map-node is-${health}${mine ? ' is-mine' : ''}${selected === key ? ' is-selected' : ''}` });
      group.append(svgNode('circle', { cx: x, cy: y, r: size * 2.3, class: 'pinner-map-halo' }),
        svgNode('circle', { cx: x, cy: y, r: size, class: 'pinner-map-dot' }),
        svgNode('circle', { cx: x + size * 0.68, cy: y - size * 0.68, r: 3.2, class: 'pinner-map-status' }));
      if (avatar) group.append(svgNode('text', { x, y: y + 4.5, 'text-anchor': 'middle', class: 'pinner-map-glyph' }, avatar));
      if (mine) group.append(svgNode('circle', { cx: x, cy: y, r: size + 4, class: 'pinner-map-mine-ring' }));
      if (name) {
        const title = svgNode('text', { x, y: y + size + 15, 'text-anchor': 'middle', class: 'pinner-map-label' }, name);
        if (mine) title.dataset.you = 'true';
        group.append(title);
      }
      focusable(group, key, label);
      dots.append(group);
      if (wallet) portrait(group, wallet, x, y, size);
    };
    const pinataAngle = -2.55;
    star('pinata', CX + Math.cos(pinataAngle) * 92, CY + Math.sin(pinataAngle) * 92 * SQUASH, 'pinata',
      'Shared Pinata primary copy. Inspect', { size: 10, name: 'Pinata', avatar: '☁' });
    nodes.forEach((pinner, index) => {
      const angle = index * GOLDEN_ANGLE + stableUnit(pinner.wallet) * 0.08;
      const radius = 135 + (nodes.length > 1 ? Math.sqrt(index / (nodes.length - 1)) * 110 : 0);
      const health = pinnerHealth(pinner);
      const mine = pinner.wallet === you;
      star(pinner.wallet, CX + Math.cos(angle) * radius, CY + Math.sin(angle) * radius * SQUASH, health,
        `${mine ? 'Your node' : pinner.wallet}: ${health}. Inspect node`,
        { size: mine ? 15 : pinner.qualified ? 13 : 12, avatar: mine ? '✨' : '', wallet: pinner.wallet, mine, name: nodes.length <= 12 || mine || selected === pinner.wallet ? (mine ? 'you' : short(pinner.wallet)) : '' });
    });
    const core = svgNode('g', { class: `pinner-map-core-group${selected === 'archive' ? ' is-selected' : ''}` });
    const avatar = svgNode('image', { href: 'img/D_Busker.jpeg', x: CX - 36, y: CY - 36, width: 72, height: 72, 'clip-path': 'url(#pinner-hub-clip)', preserveAspectRatio: 'xMidYMid slice' });
    core.append(svgNode('circle', { cx: CX, cy: CY, r: 52, class: 'pinner-map-pulse' }),
      svgNode('circle', { cx: CX, cy: CY, r: 40, class: 'pinner-map-core' }), avatar,
      svgNode('circle', { cx: CX, cy: CY, r: 36, class: 'pinner-map-core-ring' }),
      svgNode('text', { x: CX, y: CY + 58, 'text-anchor': 'middle', class: 'pinner-map-title' }, 'DBusk archive'));
    focusable(core, 'archive', 'DBusk community archive. Inspect operator node');
    svg.append(edges, dots, core);
    const fitW = Math.max(root.clientWidth > 600 ? 600 : 360, bounds.x1 - bounds.x0 + 40), fitH = Math.max(root.clientWidth > 600 ? 300 : 230, bounds.y1 - bounds.y0 + 40);
    const midX = (bounds.x0 + bounds.x1) / 2, midY = (bounds.y0 + bounds.y1) / 2;
    svg.setAttribute('viewBox', `${(midX - fitW / 2).toFixed(1)} ${(midY - fitH / 2).toFixed(1)} ${fitW.toFixed(1)} ${fitH.toFixed(1)}`);
    const figure = el('figure', undefined, 'pinner-network-map');
    const badge = el('span', undefined, 'pinner-map-badge');
    badge.append(el('span', '◎ DecentBusking data canopy'), el('small', `${nodes.length + 1} holder${nodes.length ? 's' : ''} · ${pinnerNetworkSummary(state).verified} verified`));
    const caption = el('figcaption', undefined, 'pinner-map-footer');
    caption.append(badge, legend());
    figure.append(svg, caption);
    return figure;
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
      [summary.verified, 'verified'], [summary.qualified, 'qualified']]) {
      const card = el('div');
      card.append(el('strong', String(value)), el('span', label));
      if (label === 'qualified') card.append(infoTip(doc, QUALIFICATION_EXPLAINER, 'What qualified means'));
      stats.append(card);
    }
    root.append(stats);
    root.append(constellation());
    if (state.participants.length > MAX_NODES) root.append(el('p', `Showing ${MAX_NODES} of ${state.participants.length} nodes.`, 'pinner-help'));
    const mine = state.participants.find(pinner => pinner.wallet === selected);
    if (selected === 'archive') root.append(archiveCard());
    else if (selected === 'pinata') root.append(pinataCard());
    else if (mine) root.append(nodeCard(mine));
  }
  async function load() {
    if (loading) return;
    loading = true;
    root.textContent = 'Reading verified community nodes…';
    try {
      state = await fetchPinnerState({ fetchImpl });
      const you = window._wallet?.address?.toLowerCase();
      const mine = state.participants.find(pinner => pinner.wallet === you);
      render();
      onLoad({ mineHealth: mine ? pinnerHealth(mine) : null, state });
    } catch (error) {
      state = null;
      root.replaceChildren(el('p', `Network health unavailable: ${error.message}`, 'pinner-status is-error'));
    } finally { loading = false; }
  }
  return { load };
}
