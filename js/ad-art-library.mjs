import { supporterAdLink } from './ad-supporter-link.mjs';

const ROOT = 'https://thejollylama.github.io/DecentCanopy/data/';
const clean = value => String(value || '').trim();
const repoName = value => clean(value).replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '').toLowerCase();
const words = value => clean(value).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]{3,}/g) || [];
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'this', 'that', 'into', 'our', 'you', 'your', 'decent', 'supporter', 'token', 'tokens', 'project', 'projects']);

export function artworkUri(value) {
  const text = clean(value);
  const cid = text.startsWith('ipfs://') ? text.slice(7) : text.match(/^https:\/\/[^/]+\/ipfs\/([^/?#]+)$/)?.[1];
  return /^(?:b[a-z2-7]{20,120}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid || '') ? `ipfs://${cid}` : '';
}

export function buildAdArtLibrary(supporters, agency, creators) {
  if (!Array.isArray(supporters?.tokens) || !Array.isArray(agency?.projects) || !Array.isArray(creators?.creators)) {
    throw new Error('The public artwork catalog has an unexpected format');
  }
  const assets = new Map();
  const publicPeople = creators.creators.map(c => c.record).filter(c => c?.consent === true);
  for (const token of supporters.tokens) {
    if (token.chainId !== 8453 || !(Number(token.totalMinted) > 0)) continue;
    const projects = (token.projects || []).filter(p => p.repo);
    if (!projects.length) continue;
    const repos = projects.map(p => repoName(p.repo));
    const tags = agency.projects.filter(p => repos.includes(repoName(p.repo))).flatMap(p => p.tags || []);
    const person = publicPeople.find(p => p.wallet?.toLowerCase() === token.creator?.toLowerCase());
    const linked = (person?.projects || []).filter(p => (p.repositories || []).some(r => repos.includes(repoName(r))));
    tags.push(...linked.map(p => clean(p.description).slice(0, 500)));
    const add = (uri, label, front = false) => {
      let url = '';
      const source = clean(uri);
      uri = artworkUri(source);
      if (!uri) {
        try {
          const parsed = new URL(source);
          if (parsed.protocol === 'https:' && repos.some(repo => {
            const [owner, name] = repo.split('/');
            return parsed.hostname === `${owner}.github.io` && parsed.pathname.toLowerCase().startsWith(`/${name}/`);
          }) && /\.(png|jpe?g|webp|gif)$/i.test(parsed.pathname)) url = parsed.href;
        } catch { /* Only IPFS and project-owned Pages image URLs enter this catalog. */ }
      }
      if ((!uri && !url) || assets.has(uri || url)) return;
      const link = front && supporterAdLink(token, projects[0].name, uri || url);
      assets.set(uri || url, { uri, url, label, ...(link ? { supporterLink: link } : {}), name: person?.name || token.properties?.creator || token.creator,
        wallet: token.creator || '', ens: '', role: 'source artwork', repo: projects[0].repo,
        tags: [...projects.flatMap(p => [p.name, p.repo, ...(p.aliases || [])]), ...tags],
        source: `${ROOT}supporter-dnfts.json`, tokenId: token.tokenId,
        metadataStatus: token.metadataStatus || 'unknown', license: token.properties?.license || 'Check permission with the creator' });
    };
    // Only published token artwork, never the frozen Artizen archive or an unreviewed repository crawl.
    add(token.image, `${projects[0].name} · Supporter front`, true);
    add(token.properties?.back_image, `${projects[0].name} · Supporter back`);
    for (const project of linked) {
      if (/artizen|banyan|season.?7/i.test(project.image || '')) continue;
      add(project.image, `${project.name} · project art`);
    }
  }
  return { assets: [...assets.values()], generatedAt: supporters.generatedAt,
    warning: supporters.chains?.['8453']?.status !== 'ok' && supporters.chains?.['8453']?.status !== 'complete'
      ? 'The Base catalog is partial; some artwork uses previously observed metadata. Check each source before use.' : '' };
}

export function matchAdArt(assets, prompt) {
  const text = clean(prompt).toLowerCase();
  const query = new Set(words(prompt).filter(word => !STOP.has(word)));
  return assets.map(asset => {
    const tags = [asset.label, ...(asset.tags || [])];
    const matches = tags.filter(tag => clean(tag).length > 3 && text.includes(clean(tag).toLowerCase()));
    const overlap = new Set(words(tags.join(' ')).filter(word => query.has(word)));
    return { ...asset, score: matches.length * 10 + overlap.size };
  }).filter(asset => asset.score > 0).sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
}

export async function loadAdArtLibrary(fetchImpl = fetch) {
  const read = async name => {
    const response = await fetchImpl(`${ROOT}${name}.json`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Artwork source ${name} is unavailable (${response.status})`);
    return response.json();
  };
  const [supporters, agency, creators] = await Promise.all(['supporter-dnfts', 'agency-map', 'decent-creators'].map(read));
  return buildAdArtLibrary(supporters, agency, creators);
}
