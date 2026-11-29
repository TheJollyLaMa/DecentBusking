const reducedMotion = win => win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Fly decorative particles from the host's edges into a target point.
 * `items` are emoji strings or image URLs (anything containing "/" or ".png").
 */
export function burstInto(host, { items, count = 14, target, duration = 1100, className = 'celebrate-particle' } = {}) {
  const doc = host?.ownerDocument;
  const win = doc?.defaultView;
  if (!host || !items?.length || !win?.Element?.prototype.animate || reducedMotion(win)) return Promise.resolve();
  const box = host.getBoundingClientRect();
  const goal = (target || host).getBoundingClientRect();
  const end = { x: goal.left + goal.width / 2 - box.left, y: goal.top + goal.height / 2 - box.top };
  const layer = doc.createElement('div');
  layer.className = 'celebrate-layer';
  layer.setAttribute('aria-hidden', 'true');
  host.append(layer);
  const flights = Array.from({ length: count }, (_, index) => {
    const item = items[index % items.length];
    const particle = /[/.]/.test(item) ? Object.assign(doc.createElement('img'), { src: item, alt: '' }) : doc.createElement('span');
    if (particle.tagName === 'SPAN') particle.textContent = item;
    particle.className = className;
    layer.append(particle);
    const angle = (index / count) * Math.PI * 2 + Math.random() * 0.4;
    const reach = Math.hypot(box.width, box.height) * 0.55;
    const start = { x: box.width / 2 + Math.cos(angle) * reach, y: box.height / 2 + Math.sin(angle) * reach };
    const bend = { x: (start.x + end.x) / 2 + Math.sin(angle) * 60, y: (start.y + end.y) / 2 - Math.cos(angle) * 60 };
    return particle.animate([
      { transform: `translate(${start.x}px, ${start.y}px) scale(.6) rotate(0deg)`, opacity: 0 },
      { transform: `translate(${bend.x}px, ${bend.y}px) scale(1.15) rotate(180deg)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${end.x}px, ${end.y}px) scale(.3) rotate(360deg)`, opacity: 0 },
    ], { duration: duration + Math.random() * 400, delay: index * 45, easing: 'cubic-bezier(.3,.1,.3,1)', fill: 'both' }).finished;
  });
  return Promise.allSettled(flights).then(() => layer.remove());
}

/** Spray particles outward from the centre of the host. */
export function confetti(host, { items, count = 18, duration = 1300 } = {}) {
  const doc = host?.ownerDocument;
  const win = doc?.defaultView;
  if (!host || !items?.length || !win?.Element?.prototype.animate || reducedMotion(win)) return Promise.resolve();
  const box = host.getBoundingClientRect();
  const layer = doc.createElement('div');
  layer.className = 'celebrate-layer';
  layer.setAttribute('aria-hidden', 'true');
  host.append(layer);
  const origin = { x: box.width / 2, y: Math.min(box.height / 2, 160) };
  const flights = Array.from({ length: count }, (_, index) => {
    const particle = doc.createElement('span');
    particle.className = 'celebrate-particle';
    particle.textContent = items[index % items.length];
    layer.append(particle);
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.6;
    const reach = 90 + Math.random() * Math.min(220, box.width / 2);
    const peak = { x: origin.x + Math.cos(angle) * reach, y: origin.y + Math.sin(angle) * reach };
    return particle.animate([
      { transform: `translate(${origin.x}px, ${origin.y}px) scale(.4)`, opacity: 1 },
      { transform: `translate(${peak.x}px, ${peak.y}px) scale(1.2) rotate(${angle * 90}deg)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${peak.x}px, ${peak.y + 120}px) scale(.8) rotate(${angle * 180}deg)`, opacity: 0 },
    ], { duration: duration + Math.random() * 500, delay: index * 25, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'both' }).finished;
  });
  return Promise.allSettled(flights).then(() => layer.remove());
}

/** Restart a one-shot CSS animation class on an element. */
export function replayClass(element, className, ms = 1600) {
  if (!element) return;
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
  setTimeout(() => element.classList.remove(className), ms);
}
