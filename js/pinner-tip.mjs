// Small ⓘ that reveals its note on hover, focus or tap, keeping pinner panels uncluttered.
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
  tip.addEventListener('click', event => {
    event.stopPropagation();
    const open = tip.getAttribute('aria-expanded') !== 'true';
    tip.setAttribute('aria-expanded', String(open));
  });
  tip.addEventListener('blur', () => tip.setAttribute('aria-expanded', 'false'));
  return tip;
}
