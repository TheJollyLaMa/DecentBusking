import { youtubeVideoId } from '../js/watch-party-plan.mjs';

const CACHE_MS = 6 * 60 * 60_000;
const MAX_CACHE = 200;
const BROWSER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';

// The calendar cannot read YouTube directly (CORS), so the worker looks up title, length and embed permission.
export function createYoutubeLookup({ fetchImpl = globalThis.fetch, now = Date.now, timeoutMs = 8000 } = {}) {
  const cache = new Map();
  const get = async url => {
    const response = await fetchImpl(url, { headers: { 'user-agent': BROWSER_AGENT, 'accept-language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw Object.assign(new Error(`YouTube answered ${response.status}`), { status: response.status });
    return response;
  };
  return async function lookup(input) {
    const id = youtubeVideoId(input);
    if (!id) throw Object.assign(new Error('Not a YouTube video link'), { statusCode: 400 });
    const hit = cache.get(id);
    if (hit && now() - hit.at < CACHE_MS) return hit.value;
    const watchUrl = `https://www.youtube.com/watch?v=${id}`;
    let oembed;
    try {
      oembed = await (await get(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`)).json();
    } catch (error) {
      // oEmbed refuses private, removed and embed-disabled videos with 401/403/404.
      if ([401, 403, 404].includes(error.status)) {
        throw Object.assign(new Error('This video is private, removed or does not allow embedding'), { statusCode: 422 });
      }
      throw Object.assign(new Error('YouTube lookup is unavailable right now'), { statusCode: 502 });
    }
    const page = await get(watchUrl).then(response => response.text()).catch(() => '');
    const seconds = Number(page.match(/"lengthSeconds":"(\d+)"/)?.[1]);
    const embeddable = !/"playableInEmbed":false/.test(page);
    const value = { youtubeId: id, title: String(oembed.title || '').slice(0, 200), author: String(oembed.author_name || ''),
      lengthSeconds: Number.isInteger(seconds) && seconds > 0 ? seconds : null, embeddable };
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(id, { at: now(), value });
    return value;
  };
}
