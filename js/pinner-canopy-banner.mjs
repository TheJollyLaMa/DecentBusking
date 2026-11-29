import { burstInto, replayClass } from './celebrate.mjs?v=20261204-ipfs-canopy';

export const BANNER_GLYPHS = ['⚸', '⅀', '𝞐', '+', '𝞨', '☿', '🎵', '-', '🜡', '+', 'ipfs', '+', '🜐', '+', 'ipfs', '+', '♀︎', '+', 'ipfs', '+', '🜑', '-', '🎶'];
const CRITTERS = [['🎶', 120, 12], ['🦋', 60, 8], ['🐦', 140, 14]];
const IPFS_LOGO = 'img/IPFS_Logo.png';

/** DecentCanopy-style header: glyphs strung along drifting trails with wandering critters; the middle IPFS glyph hosts the calculator orb. */
export function initPinnerBanner(head) {
  const doc = head?.ownerDocument;
  const win = doc?.defaultView;
  const scene = head?.querySelector('.pinner-canopy-scene');
  if (!scene) return { fuel() {}, setConnected() {} };
  const glyphLayer = scene.querySelector('.pinner-canopy-glyphs');
  const critterLayer = scene.querySelector('.pinner-canopy-critters');
  if (!glyphLayer.childElementCount) {
    BANNER_GLYPHS.forEach((glyph, index) => {
      const node = glyph === 'ipfs' ? Object.assign(doc.createElement('img'), { src: IPFS_LOGO, alt: '' }) : doc.createElement('span');
      if (glyph !== 'ipfs') node.textContent = glyph;
      node.className = `pinner-canopy-glyph${glyph === 'ipfs' ? ' is-ipfs' : /^[+-]$/.test(glyph) ? ' is-operator' : ''}`;
      node.style.setProperty('--i', index);
      glyphLayer.append(node);
    });
    for (const [critter] of CRITTERS) critterLayer.append(Object.assign(doc.createElement('span'), { className: 'pinner-canopy-critter', textContent: critter }));
  }
  const glyphs = [...glyphLayer.children];
  const paths = [...scene.querySelectorAll('.pinner-canopy-trails path')];
  const viewBox = scene.querySelector('.pinner-canopy-trails').viewBox.baseVal;
  glyphs.forEach((glyph, index) => {
    const path = paths[index % paths.length];
    const point = path.getPointAtLength(path.getTotalLength() * (0.03 + 0.94 * index / (glyphs.length - 1)));
    glyph.style.left = `${100 * (point.x - viewBox.x) / viewBox.width}%`;
    glyph.style.top = `${100 * (point.y - viewBox.y) / viewBox.height}%`;
  });
  const orb = head.querySelector('.pinner-calc-orb');
  const slot = glyphs.filter(glyph => glyph.classList.contains('is-ipfs'))[1];
  if (orb && slot) {
    orb.style.left = slot.style.left;
    orb.style.top = slot.style.top;
    slot.classList.add('is-orb-slot');
  }

  const animations = [];
  function routeCritters() {
    animations.splice(0).forEach(animation => animation.cancel());
    if (!head.isConnected || !head.offsetWidth || win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const bounds = critterLayer.getBoundingClientRect();
    const perches = glyphs.filter(glyph => !glyph.classList.contains('is-operator')).map(glyph => {
      const rect = glyph.getBoundingClientRect();
      return { x: rect.left + rect.width / 2 - bounds.left, y: rect.top - bounds.top - 4 };
    }).sort((a, b) => a.x - b.x);
    if (perches.length < 2) return;
    [...critterLayer.children].forEach((critter, index) => {
      const [, speed, lift] = CRITTERS[index];
      const offset = index * 3 % perches.length;
      const loop = [...perches.slice(offset), ...perches.slice(0, offset)];
      const route = [...loop, ...loop.slice(1, -1).reverse(), loop[0]];
      const frames = [];
      let elapsed = 0;
      route.slice(0, -1).forEach((start, step) => {
        const end = route[step + 1];
        const facing = end.x >= start.x ? 1 : -1;
        frames.push({ transform: `translate(${start.x}px, ${start.y}px) scaleX(${facing})`, offset: elapsed });
        elapsed += 0.9;
        frames.push({ transform: `translate(${start.x}px, ${start.y}px) scaleX(${facing})`, offset: elapsed });
        const travel = Math.max(0.6, Math.hypot(end.x - start.x, end.y - start.y) / speed);
        for (let sample = 1; sample <= 8; sample++) {
          const t = sample / 8;
          elapsed += travel / 8;
          frames.push({ transform: `translate(${start.x + (end.x - start.x) * t}px, ${start.y + (end.y - start.y) * t - Math.sin(Math.PI * t) * lift}px) scaleX(${facing})`, offset: elapsed });
        }
      });
      frames.push({ ...frames[0], offset: elapsed });
      frames.forEach(frame => { frame.offset /= elapsed; });
      const animation = critter.animate(frames, { duration: elapsed * 1000, iterations: Infinity });
      animation.currentTime = elapsed * 1000 * index / CRITTERS.length;
      animations.push(animation);
    });
  }
  if ('ResizeObserver' in win) new win.ResizeObserver(routeCritters).observe(head);
  routeCritters();

  return {
    reroute: routeCritters,
    setConnected(connected) { head.classList.toggle('is-connected', !!connected); },
    async fuel(host = head.closest('dialog') || head) {
      const title = head.querySelector('.pinner-canopy-brand') || head;
      await burstInto(host, { items: [IPFS_LOGO], count: 16, target: title, className: 'celebrate-particle is-ipfs' });
      replayClass(head, 'is-fueled', 5200);
    },
  };
}
