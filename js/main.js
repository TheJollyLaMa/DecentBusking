// js/main.js?v=20261030-ad-cutoff — DecentBusking boot loader
// Initialises the header, footer, stage interactions, and the 3-D space field.

import { initWallet } from './wallet.js';
import { initStage } from './stage.js?v=20261030-ad-cutoff';
import { initSpace } from './space.js?v=20261118-artist-artwork';
import { initTutorial } from './tutorial.js?v=20261123-split-admin-pies';
import { initDmtv } from './dmtv.mjs?v=20261217-wp-week';
import { initDBusker } from './dbusker.mjs?v=20261116-studio-polish';
import './recording-edit-panel.mjs?v=20261119-studio-entry';
import './right-side-panels.mjs?v=20261119-dhearse-retry';

// The shared header (decent-header) web component is loaded in index.html as a CDN module.

document.addEventListener('DOMContentLoaded', () => {
  // Initialise global MetaMask wallet state (auto-connect + event listeners)
  initWallet();
  // An invited listener still needs the guide if the 3-D renderer can't start.
  initDBusker();

  const discordLink = document.getElementById('footer-discord-link');
  if (discordLink) discordLink.href = window.DecentConfig?.discord || 'https://discord.gg/SCtcBggHPa';
  const footer = document.getElementById('radio-footer');
  if (footer && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      document.documentElement.style.setProperty('--radio-footer-height', `${Math.ceil(footer.getBoundingClientRect().height)}px`);
    }).observe(footer);
  }

  const navPanel = document.getElementById('nav-drawer-panel');
  const navTab = document.getElementById('nav-drawer-tab');
  if (navPanel && navTab) {
    const setNavOpen = open => {
      navPanel.hidden = !open;
      navTab.setAttribute('aria-expanded', String(open));
      navTab.title = open ? 'Tuck away the 3D controls' : 'Move around the 3D space';
      document.getElementById('nav-drawer')?.classList.toggle('is-open', open);
    };
    try { setNavOpen(localStorage.getItem('dbusk-nav-drawer') === 'open'); } catch { setNavOpen(false); }
    navTab.addEventListener('click', () => {
      const open = navPanel.hidden;
      setNavOpen(open);
      try { localStorage.setItem('dbusk-nav-drawer', open ? 'open' : 'stashed'); } catch { /* private mode */ }
    });
  }

  // Initialise the 3-D asteroid space field
  initSpace();

  // Initialise the hat / guitar-case stage interactions
  initStage();

  // Initialise the interactive onboarding tutorial
  initTutorial();
  initDmtv();
});
