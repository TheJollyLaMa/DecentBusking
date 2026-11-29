// Small ⓘ that reveals its note on hover, focus or tap, keeping pinner panels uncluttered.
// The note is placed in viewport coordinates so scrolling panels and card edges never clip it.
const open = new Set();

function place(tip) {
  const body = tip.querySelector('.pin-tip-body');
  const win = tip.ownerDocument.defaultView;
  if (!body || !win) return;
  const anchor = tip.getBoundingClientRect();
  const width = Math.min(300, win.innerWidth - 24);
  body.style.width = `${width}px`;
  const left = Math.min(Math.max(12, anchor.right + 8 - width), win.innerWidth - width - 12);
  const height = body.offsetHeight;
  const below = anchor.bottom + 8;
  const top = below + height > win.innerHeight - 12 && anchor.top - 8 - height >= 12 ? anchor.top - 8 - height : below;
  body.style.left = `${left}px`;
  body.style.top = `${Math.max(12, top)}px`;
}

function reposition() { open.forEach(tip => tip.isConnected ? place(tip) : open.delete(tip)); }

export function infoTip(doc, text, label = 'More info') {
  const tip = doc.createElement('button');
  tip.type = 'button';
  tip.className = 'pin-tip';
  tip.setAttribute('aria-label', label);
  tip.setAttribute('aria-expanded', 'false');
  tip.textContent = 'ⓘ';
  const body = doc.createElement('span');
  body.className = 'pin-tip-body';
  body.setAttribute('role', 'tooltip');
  for (const line of [].concat(text)) {
    const part = doc.createElement('span');
    part.textContent = line;
    body.append(part);
  }
  tip.append(body);
  const show = () => { open.add(tip); doc.defaultView?.requestAnimationFrame(() => place(tip)); };
  const hide = () => { if (tip.getAttribute('aria-expanded') !== 'true' && !tip.matches(':focus-visible')) open.delete(tip); };
  tip.addEventListener('pointerenter', show);
  tip.addEventListener('focus', show);
  tip.addEventListener('pointerleave', hide);
  tip.addEventListener('click', event => {
    event.stopPropagation();
    const expanded = tip.getAttribute('aria-expanded') !== 'true';
    tip.setAttribute('aria-expanded', String(expanded));
    if (expanded) show();
  });
  tip.addEventListener('blur', () => { tip.setAttribute('aria-expanded', 'false'); open.delete(tip); });
  if (!doc.pinTipListening) {
    doc.pinTipListening = true;
    doc.addEventListener('scroll', reposition, { capture: true, passive: true });
    doc.defaultView?.addEventListener('resize', reposition);
  }
  return tip;
}
