import { isAdminWallet } from './admin-access.mjs';

export function setPayrollBadge(target, count, label) {
  if (!target) return;
  let badge = target.querySelector(':scope > .payroll-action-badge');
  if (!badge) {
    badge = target.ownerDocument.createElement('span');
    badge.className = 'payroll-action-badge';
    badge.setAttribute('role', 'status');
    if (target.tagName === 'BUTTON') badge.setAttribute('aria-hidden', 'true');
    target.append(badge);
  }
  badge.hidden = !isAdminWallet() || !count;
  badge.textContent = count ? String(count) : '';
  badge.title = label;
  badge.setAttribute('aria-label', label);
}

export function renderPayrollTrail(doc, detail) {
  const nav = doc.getElementById('payroll-attention');
  if (!isAdminWallet()) {
    doc.querySelectorAll('.payroll-action-badge').forEach(badge => { badge.hidden = true; });
    if (nav) { nav.replaceChildren(); nav.hidden = true; delete nav.dataset.noticeKey; }
    return;
  }
  const sections = detail.sections || [];
  for (const [target, heading] of [
    ['weekly-artist-payroll', '#weekly-payroll-title'],
    ['payroll-queue-header', '#payroll-queue-header h3'],
  ]) {
    const section = sections.find(item => item.target === target);
    setPayrollBadge(doc.querySelector(heading), section?.error ? '!' : section?.count,
      section?.error || `${section?.count || 0} ${section?.label || 'payroll'} actions awaiting attention`);
  }
  if (!nav) return;
  const pending = sections.filter(section => section.count > 0 || section.error);
  nav.hidden = !pending.length;
  const key = JSON.stringify(pending);
  if (nav.dataset.noticeKey === key) return;
  nav.dataset.noticeKey = key;
  nav.replaceChildren();
  for (const section of pending) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'payroll-attention-link';
    button.textContent = section.label;
    setPayrollBadge(button, section.error ? '!' : section.count,
      section.error || `${section.count} actions awaiting attention`);
    button.addEventListener('click', () => {
      const target = doc.getElementById(section.target) ||
        (section.target.startsWith('pinner-') ? doc.getElementById('payroll-pinner-rewards') : null);
      if (!target) return;
      for (let parent = target; parent; parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS') parent.open = true;
      }
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    nav.append(button);
  }
}
