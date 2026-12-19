export const PROJECT_ART_RECORD = 'eth.decentagency.assets';
export const PROJECT_ART_KEYS = ['avatar', 'header', 'banner', 'com.twitter.header', PROJECT_ART_RECORD, 'com.github'];
export const MAX_PROJECT_ART = 64;
// A brand folder can hold more than one library; only MAX_PROJECT_ART of them are pinned together.
export const MAX_PROJECT_FOLDER = 500;
export const MAX_PROJECT_ART_BYTES = 512 * 1024;
const CID = /^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,120})$/;
const check = (ok, message) => { if (!ok) throw new Error(message); };
const text = (value, max, field, multiline = false) => {
  check(typeof value === 'string' && value.length <= max &&
    !(multiline ? /[\u0000-\u0008\u000b-\u001f<>]/ : /[\u0000-\u001f<>]/).test(value), `Invalid ${field}`);
  return value.trim();
};

export function projectArtUri(value, { ipfsOnly = false } = {}) {
  const input = text(value, 2048, 'artwork URI');
  let uri = input;
  if (CID.test(uri)) uri = `ipfs://${uri}`;
  if (uri.startsWith('https://')) {
    const url = new URL(uri);
    check(!url.username && !url.password && !url.hash &&
      !/^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[)/i.test(url.hostname) &&
      !/\.(?:local|localhost)$/i.test(url.hostname), 'Use a public artwork URL without credentials or fragments');
    const match = url.pathname.match(/^\/ipfs\/(.+)$/);
    if (match && !url.search) uri = `ipfs://${match[1]}`;
    else {
      check(!ipfsOnly, 'Publish an immutable IPFS manifest before updating ENS');
      return url.href;
    }
  }
  check(uri.startsWith('ipfs://'), 'Use an IPFS URI or public HTTPS artwork URL');
  const [cid, ...parts] = uri.slice(7).split('/');
  check(CID.test(cid), 'Invalid artwork CID');
  const path = parts.map(part => {
    let decoded;
    try { decoded = decodeURIComponent(part); } catch { throw new Error('Invalid IPFS artwork path'); }
    check(decoded && decoded !== '.' && decoded !== '..' && !/[\\/?#\u0000-\u001f]/.test(decoded), 'Invalid IPFS artwork path');
    return encodeURIComponent(decoded);
  });
  return `ipfs://${cid}${path.length ? '/' + path.join('/') : ''}`;
}

export const projectArtUrl = value => {
  const uri = projectArtUri(value);
  return uri.startsWith('ipfs://') ? `https://gateway.pinata.cloud/ipfs/${uri.slice(7)}` : uri;
};

export function projectArtEns(value) {
  const name = text(value || '', 255, 'project ENS name').toLowerCase();
  check(!name || /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+eth$/.test(name), 'Enter a project .eth name');
  return name;
}

export function normalizeProjectArt(value) {
  check(value?.format === 'decent-project-art' && value.version === 1, 'Unsupported project art manifest');
  check(Array.isArray(value.assets) && value.assets.length <= MAX_PROJECT_ART, `Use up to ${MAX_PROJECT_ART} project images`);
  const project = value.project || {};
  const repo = text(project.repo || '', 180, 'project repository');
  check(!repo || /^[\w.-]+\/[\w.-]+$/.test(repo), 'Use owner/repository for the project source');
  const seen = new Set();
  const assets = value.assets.map(asset => {
    check(asset && typeof asset === 'object', 'Invalid project image');
    const uri = projectArtUri(asset.uri);
    check(!seen.has(uri), 'Duplicate image in the project library');
    seen.add(uri);
    const wallet = text(asset.wallet || '', 42, 'artwork contributor wallet');
    check(!wallet || /^0x[0-9a-fA-F]{40}$/.test(wallet), 'Invalid artwork contributor wallet');
    check(asset.tags === undefined || Array.isArray(asset.tags) && asset.tags.length <= 20, 'Use up to 20 artwork tags');
    return { uri, label: text(asset.label || 'Project image', 120, 'artwork label'),
      name: text(asset.name || '', 80, 'artwork contributor'), wallet, ens: projectArtEns(asset.ens || ''),
      role: text(asset.role || 'source artwork', 60, 'artwork contribution'),
      license: text(asset.license || 'Confirm permission with the creator', 200, 'artwork permission'),
      tags: (asset.tags || []).map(tag => text(tag, 60, 'artwork tag')) };
  });
  return { format: 'decent-project-art', version: 1,
    project: { name: text(project.name || '', 120, 'project name'), ens: projectArtEns(project.ens || ''), repo },
    release: text(value.release || '', 80, 'library release'),
    style: text(value.style || '', 1500, 'project style guidance', true), assets };
}

export function normalizeDraftArt(value) {
  if (value === null) return null;
  check(value && typeof value === 'object', 'Invalid saved project art library');
  return { source: text(value.source || '', 2048, 'project art source'),
    uri: value.uri ? projectArtUri(value.uri, { ipfsOnly: true }) : '',
    manifest: normalizeProjectArt(value.manifest) };
}

export async function readProjectArt(uri, fetchImpl = fetch) {
  const response = await fetchImpl(projectArtUrl(uri), { credentials: 'omit', signal: AbortSignal.timeout(20000) });
  check(response.ok, `Project art manifest unavailable (${response.status})`);
  check(Number(response.headers.get('content-length') || 0) <= MAX_PROJECT_ART_BYTES, 'Project art manifest is too large');
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      check(size <= MAX_PROJECT_ART_BYTES, 'Project art manifest is too large');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let parsed;
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('Project art manifest must be JSON'); }
  return normalizeProjectArt(parsed);
}

export async function loadEnsProjectArt(name, readRecords, fetchImpl = fetch) {
  name = projectArtEns(name);
  check(name, 'Enter a project ENS name');
  const records = await readRecords(name);
  const errors = Object.keys(records.errors || {});
  check(!errors.length, `ENS records could not be read: ${errors.join(', ')}. Retry; unavailable does not mean empty.`);
  const texts = records.texts || {};
  const uri = texts[PROJECT_ART_RECORD] ? projectArtUri(texts[PROJECT_ART_RECORD], { ipfsOnly: true }) : '';
  const manifest = uri ? await readProjectArt(uri, fetchImpl) : normalizeProjectArt({
    format: 'decent-project-art', version: 1, project: { name, ens: name, repo: texts['com.github'] || '' }, assets: [],
  });
  check(!manifest.project.ens || manifest.project.ens === name, 'The art manifest belongs to a different ENS project');
  const seen = new Set(manifest.assets.map(asset => asset.uri));
  for (const [key, label] of [['header', 'ENS header'], ['banner', 'ENS banner'], ['com.twitter.header', 'ENS social header'], ['avatar', 'ENS avatar']]) {
    const raw = key === 'avatar' ? (texts.avatar?.startsWith('eip155:') ? records.avatar : texts.avatar || records.avatar) : texts[key];
    if (!raw) continue;
    const image = projectArtUri(raw);
    if (!seen.has(image)) {
      manifest.assets.push({ uri: image, label, name: '', role: 'source artwork' });
      seen.add(image);
    }
  }
  check(manifest.assets.length, 'This ENS name has no project art manifest, avatar or banner');
  return normalizeDraftArt({ source: name, uri, manifest });
}

export function projectArtFolder(files) {
  const accepted = [], skipped = [];
  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    if (path.split('/').some(part => part.startsWith('.')) || /artizen|banyan|season[\W_]*7/i.test(path) ||
        !/\.(?:png|jpe?g|webp|gif|svg)$/i.test(file.name)) { skipped.push(path); continue; }
    check(file.size > 0 && file.size <= 20 * 1024 * 1024, `${file.name}: images must be between 1 byte and 20 MB`);
    accepted.push(file);
  }
  check(accepted.length <= MAX_PROJECT_FOLDER, `Choose an art folder with at most ${MAX_PROJECT_FOLDER} supported images`);
  check(accepted.length, 'No supported project images in this folder');
  return { files: accepted.sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name)), skipped };
}

export function projectArtReviewLink(name, uri, release = '') {
  name = projectArtEns(name);
  check(name, 'Enter the project ENS name before reviewing its record');
  return 'https://thejollylama.github.io/DecentCanopy/?' + new URLSearchParams({
    'ens-tree': 'project', 'ens-name': name, 'ens-assets': projectArtUri(uri, { ipfsOnly: true }), 'ens-version': release,
  });
}
