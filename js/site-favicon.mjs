// Adapted from DecentCanopy scripts/project-panel.js (faviconCandidates/faviconFor): a site's declared
// <link rel=icon> when it allows cross-site reads, then common icon files that an <img> can test without CORS.
const COMMON_ICONS = ['apple-touch-icon.png', 'favicon-192.png', 'favicon.png', 'favicon.svg', 'favicon.ico'];

const https = value => {
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : ''; } catch { return ''; }
};

export async function siteIconCandidates(pageUrl, {
  fetchPage = (url, init) => fetch(url, init),
  parse = html => new DOMParser().parseFromString(html, 'text/html'),
} = {}) {
  const page = https(pageUrl);
  if (!page) return [];
  const found = [];
  try {
    const response = await fetchPage(page, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000) });
    if (response.ok && /html/i.test(response.headers.get('content-type') || '')) {
      const doc = parse(await response.text());
      const icons = [...doc.querySelectorAll('link[rel][href]')].filter(l => /(^|\s)(icon|apple-touch-icon)(\s|$)/i.test(l.getAttribute('rel')));
      const size = l => /svg/i.test(l.getAttribute('type') || l.getAttribute('href')) ? 1e4 : Math.max(0, ...(l.getAttribute('sizes') || '').split(/\s+/).map(v => parseInt(v, 10) || 0));
      icons.sort((a, b) => size(b) - size(a)).forEach(l => found.push(new URL(l.getAttribute('href'), response.url || page).href));
    }
  } catch { /* the site does not allow cross-site reads; try the common files */ }
  for (const name of COMMON_ICONS) found.push(new URL(name, page).href, new URL(`/${name}`, page).href);
  return [...new Set(found.map(https).filter(Boolean))];
}

export const imageLoads = src => new Promise(resolve => {
  const img = new Image();
  img.referrerPolicy = 'no-referrer';
  img.onload = () => resolve(img.naturalWidth > 0);
  img.onerror = () => resolve(false);
  img.src = src;
});

const found = new Map();
/** The first icon that actually loads for a website, or '' when it has none. */
export function findSiteIcon(pageUrl, { loads = imageLoads, ...options } = {}) {
  const page = https(pageUrl);
  if (!page) return Promise.resolve('');
  if (!found.has(page)) found.set(page, siteIconCandidates(page, options).then(async list => {
    for (const src of list) if (await loads(src)) return src;
    return '';
  }));
  return found.get(page);
}
