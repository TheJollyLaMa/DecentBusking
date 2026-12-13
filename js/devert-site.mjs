import * as radio from './radio-sync.js?v=20261030-ad-cutoff';
import { initDevertTab } from './devert-tab.mjs?v=20261107-review';
import { initDevertPaidQueue } from './devert-paid-queue.mjs?v=20261107-review';
import { initDevertHistory } from './devert-history.mjs?v=20261024-widget';
import { initRadioAdLinks } from './ad-playback-links.mjs';

function initialize() {
  initRadioAdLinks();
  initDevertTab({ radio });
  initDevertPaidQueue();
  initDevertHistory();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
