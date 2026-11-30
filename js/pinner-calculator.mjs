import { projectPinnerEarnings } from './pinner-network-view.mjs?v=20261205-pinner-calc';
import { infoTip } from './pinner-tip.mjs?v=20261205-pinner-calc';

const FIELDS = [
  ['hardware', '💻', 'Computer', '$ once', 260, 'A small always-on computer able to run IPFS Desktop, plus storage. Set 0 if you already own one that stays on.'],
  ['internet', '🌐', 'Internet', '$ / month', 60, 'Your standard internet bill.'],
  ['internetShare', '%', 'Internet for pinning', '% of bill', 100, 'Lower this if the connection is already paid for and pinning only uses part of it.'],
  ['watts', '⚡', 'Extra power', 'watts', 15],
  ['hoursPerDay', '⏱', 'Online', 'hours / day', 24],
  ['pricePerKwh', '🔌', 'Electricity', '$ / kWh', 0.15],
  ['otherMonthly', '☁', 'Other', '$ / month', 0, 'Hosting, extra storage or anything else.'],
  ['weeklyPot', '🎵', 'Weekly pot', 'USDC', 0, 'Prefilled from this week’s pinning pot.'],
  ['pinners', '📡', 'Pinners sharing', 'nodes', 1, 'Prefilled with the approved nodes, counting you.'],
];

const DISCLAIMER = [
  'For information only, not a promise of earnings. The curve simply repeats this week’s pot and pinner count.',
  'The pinning fund changes from week to week, and so does the number of pinners dividing it, so this projection can change any week.',
  'It is meant to show when holding the community data stops being worth it for someone. Each pinner decides for themself: go offline when it is not worth it, come back when it is, or ride out the storm and decide later when to cut the cord.',
  'Pinners who hang in and keep a node in consistently good status share the pot when others drop away, which makes staying longer more profitable.',
];

const money = value => `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: Math.abs(value) < 100 ? 2 : 0 })}`;

/** Cost & earnings calculator opened from the banner's IPFS orb. Values stay in this tab. */
export function createPinnerCalculator({ root }) {
  const doc = root.ownerDocument;
  const el = (tag, text, className = '') => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    node.className = className;
    return node;
  };
  const svg = (tag, attrs, text) => {
    const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  let months = 24, edited = new Set();

  const form = el('form', undefined, 'pinner-calc-fields');
  form.setAttribute('aria-label', 'Costs and earnings');
  const inputs = {};
  for (const [name, icon, label, unit, value, tip] of FIELDS) {
    const field = el('label', undefined, 'pinner-calc-field');
    const head = el('span', undefined, 'pinner-calc-label');
    head.append(el('span', icon, 'pinner-calc-icon'), el('span', label));
    const input = Object.assign(doc.createElement('input'), { type: 'number', name, min: '0', step: 'any', value: String(value), inputMode: 'decimal' });
    if (name === 'internetShare') input.max = '100';
    if (name === 'hoursPerDay') input.max = '24';
    if (name === 'pinners') { input.min = '1'; input.step = '1'; }
    input.addEventListener('input', () => { edited.add(name); render(); });
    inputs[name] = input;
    field.append(head, input, el('small', unit));
    form.append(field);
    if (tip) head.append(infoTip(doc, tip, `About ${label.toLowerCase()}`));
  }
  form.addEventListener('submit', event => event.preventDefault());
  doc.defaultView?.addEventListener('resize', () => { if (!root.hidden) render(); });

  const horizon = el('div', undefined, 'pinner-calc-horizon');
  horizon.setAttribute('role', 'group');
  horizon.setAttribute('aria-label', 'Projection length');
  for (const length of [12, 24]) {
    const option = el('button', length === 12 ? '1 year' : '2 years');
    option.type = 'button';
    option.dataset.months = String(length);
    option.addEventListener('click', () => { months = length; render(); });
    horizon.append(option);
  }

  const hero = el('div', undefined, 'pinner-calc-hero');
  const chart = el('figure', undefined, 'pinner-calc-chart');
  const status = el('p', '', 'pinner-calc-status');
  status.setAttribute('aria-live', 'polite');
  const chartHead = el('div', undefined, 'pinner-mine-head');
  chartHead.append(el('h4', 'Earnings curve'), infoTip(doc, DISCLAIMER, 'Projection disclaimer'), horizon);
  root.replaceChildren(hero, chartHead, chart, status, form);

  function stat(icon, value, label, tone = '') {
    const node = el('div', undefined, `pinner-calc-stat ${tone}`.trim());
    node.append(el('span', icon, 'pinner-calc-icon'), el('strong', value), el('small', label));
    return node;
  }

  function drawChart({ points, breakEvenMonth }) {
    const narrow = (doc.defaultView?.innerWidth || 1024) < 560;
    const W = narrow ? 380 : 640, H = narrow ? 230 : 240, L = 54, R = 16, T = 22, B = 30;
    const values = points.map(point => point.net);
    const top = Math.max(0, ...values), bottom = Math.min(0, ...values);
    const span = top - bottom || 1;
    const x = month => L + (W - L - R) * month / months;
    const y = net => T + (H - T - B) * (top - net) / span;
    const zero = y(0);
    const line = points.map((point, index) => `${index ? 'L' : 'M'}${x(point.month).toFixed(1)} ${y(point.net).toFixed(1)}`).join(' ');
    const area = `${line} L${x(months)} ${zero} L${x(0)} ${zero} Z`;
    const graph = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img',
      'aria-label': `Cumulative net from ${money(values[0])} to ${money(values.at(-1))} over ${months} months` });
    const defs = svg('defs', {});
    const id = `pinner-calc-${Math.random().toString(36).slice(2, 8)}`;
    defs.append(svg('clipPath', { id: `${id}-up` }), svg('clipPath', { id: `${id}-down` }));
    defs.children[0].append(svg('rect', { x: 0, y: 0, width: W, height: zero }));
    defs.children[1].append(svg('rect', { x: 0, y: zero, width: W, height: H - zero }));
    graph.append(defs);
    const step = narrow && months > 12 ? 12 : 6;
    for (const month of Array.from({ length: months / step + 1 }, (_, index) => index * step)) {
      graph.append(svg('line', { x1: x(month), x2: x(month), y1: T, y2: H - B, class: 'pinner-calc-grid' }),
        svg('text', { x: x(month), y: H - 10, class: 'pinner-calc-axis', 'text-anchor': 'middle' }, month ? `${month} mo` : 'now'));
    }
    for (const value of new Set([top, 0, bottom])) {
      graph.append(svg('text', { x: L - 8, y: y(value) + 4, class: 'pinner-calc-axis', 'text-anchor': 'end' }, money(value)));
    }
    graph.append(svg('path', { d: area, class: 'pinner-calc-area is-green', 'clip-path': `url(#${id}-up)` }),
      svg('path', { d: area, class: 'pinner-calc-area is-red', 'clip-path': `url(#${id}-down)` }),
      svg('line', { x1: L, x2: W - R, y1: zero, y2: zero, class: 'pinner-calc-zero' }),
      svg('path', { d: line, class: 'pinner-calc-line is-green', 'clip-path': `url(#${id}-up)`, pathLength: 1 }),
      svg('path', { d: line, class: 'pinner-calc-line is-red', 'clip-path': `url(#${id}-down)`, pathLength: 1 }));
    if (breakEvenMonth !== null && breakEvenMonth > 0 && breakEvenMonth <= months) {
      const marker = svg('g', { class: 'pinner-calc-even', transform: `translate(${x(breakEvenMonth)} ${zero})` });
      marker.append(svg('circle', { r: 7 }), svg('text', { y: -14, 'text-anchor': 'middle' }, `in the green ≈ ${breakEvenMonth.toFixed(1)} mo`));
      graph.append(marker);
    }
    chart.replaceChildren(graph);
  }

  function render() {
    horizon.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.months) === months)));
    const values = Object.fromEntries(Object.entries(inputs).map(([name, input]) => [name, input.value]));
    let result;
    try { result = projectPinnerEarnings({ ...values, months }); }
    catch (error) { status.textContent = error.message; status.classList.add('is-error'); return; }
    status.textContent = '';
    status.classList.remove('is-error');
    const green = result.final >= 0;
    hero.replaceChildren(
      stat('🎵', money(result.weekly), 'your share / week'),
      stat('🧾', money(result.monthlyCost), 'costs / month'),
      stat(green ? '🌱' : '🥀', money(result.final), `after ${months === 12 ? '1 year' : '2 years'}`, green ? 'is-green' : 'is-red'));
    drawChart(result);
  }

  render();
  return {
    /** Prefill pot and pinner count from live state unless the user already changed them. */
    update(state) {
      if (!state?.fund) return;
      const wallet = doc.defaultView?._wallet?.address?.toLowerCase();
      const active = state.participants.filter(pinner => pinner.status === 'active');
      const counted = active.length + (active.some(pinner => pinner.wallet === wallet) ? 0 : 1);
      if (!edited.has('weeklyPot')) inputs.weeklyPot.value = String(Number(state.fund.availableUnits || 0) / 1e6);
      if (!edited.has('pinners')) inputs.pinners.value = String(Math.max(1, counted));
      render();
    },
    render,
  };
}
