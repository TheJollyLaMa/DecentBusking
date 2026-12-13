export const MAX_AD_LINKS = 8;

function httpsUrl(value, label) {
  if (typeof value !== 'string') throw new Error(`Enter a complete HTTPS ${label}`);
  value = value.trim();
  if (value.length > 2048 || /[\u0000-\u0020]/.test(value)) {
    throw new Error(`Enter a complete HTTPS ${label}`);
  }
  let url;
  try { url = new URL(value); } catch { throw new Error(`Enter a complete HTTPS ${label}`); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error(`Use HTTPS without login details for the ${label}`);
  return url.href;
}

export function normalizeAdLinks(value) {
  if (!Array.isArray(value) || value.length > MAX_AD_LINKS) throw new Error(`Use up to ${MAX_AD_LINKS} ad website links`);
  const seen = new Set();
  return value.map(link => {
    const url = httpsUrl(link?.url, 'website');
    if (seen.has(url)) throw new Error('Each ad website link must be distinct');
    seen.add(url);
    const label = link.label === undefined || link.label === '' ? new URL(url).hostname : link.label;
    if (typeof label !== 'string' || !label.trim() || label.length > 80 || /[\u0000-\u001f<>]/.test(label)) {
      throw new Error('Use a short plain-text website label');
    }
    const icon = link.icon ? httpsUrl(link.icon, 'icon URL') : '';
    return { url, label: label.trim(), ...(icon ? { icon } : {}) };
  });
}
