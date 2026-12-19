import { fetchEnsRecords } from './ens-client.mjs?v=20261213-project-art';
import { loadEnsProjectArt, MAX_PROJECT_ART, normalizeProjectArt, projectArtFolder, projectArtUri,
  projectArtUrl, readProjectArt } from './project-art.mjs?v=20261218-art-select';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

export async function projectImageFile(file) {
  const type = IMAGE_TYPES[file.name.split('.').at(-1).toLowerCase()];
  if (!type) throw new Error(`Unsupported project image: ${file.name}`);
  file = new File([file], file.name, { type });
  if (type !== 'image/svg+xml') return file;
  const url = URL.createObjectURL(file), image = new Image();
  try {
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('The SVG has no usable dimensions');
    const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Could not prepare this SVG for video');
    return new File([blob], file.name.replace(/\.svg$/i, '.png'), { type: 'image/png' });
  } finally { URL.revokeObjectURL(url); }
}

export async function pinProjectImage(asset, upload) {
  const uri = projectArtUri(asset.uri);
  const response = await fetch(projectArtUrl(uri), { credentials: 'omit', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Project image unavailable (${response.status})`);
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 20 * 1024 * 1024) throw new Error('Project images must be no larger than 20 MB');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const extension = Object.entries(IMAGE_TYPES).find(([, type]) => type === response.headers.get('content-type')?.split(';')[0])?.[0] || 'png';
  const name = new URL(projectArtUrl(uri)).pathname.split('/').at(-1);
  const file = new File(chunks, /\.(png|jpe?g|gif|webp|svg)$/i.test(name) ? name : `project-image.${extension}`);
  if (/^ipfs:\/\/[^/]+$/.test(uri) && !/\.svg$/i.test(file.name)) return uri;
  return upload(await projectImageFile(file));
}

export function mountProjectArt(dialog, { people, draft, libraries, saveLibrary, place, applyStyle, upload, busy, say }) {
  const root = dialog.querySelector('[data-project-art]');
  root.innerHTML = `<h4>🎨 Project art &amp; style</h4>
    <p class="ads-how">A folder builds a reusable art library. For one image on one beat, use Scenes &amp; motion → Upload. ① Load a project ENS or folder. ② Tick images and credit unnamed art. ③ 📌 Pin the selection so scenes, motion and credits can use it. ④ 🎨 Apply its style to future scenes.</p>
    <p class="ads-meta">Nothing is published just by loading.</p>
    <label data-project-past-wrap hidden>Reuse a library from a past ad<select data-project-past><option value="">Choose a pinned library…</option></select></label>
    <label>Project ENS or manifest URL<input data-project-source maxlength="2048" placeholder="yourproject.decentagency.eth or ipfs://..."></label>
    <div class="ads-row"><button type="button" class="ads-btn" data-project-load>Load project art</button>
      <label class="ads-btn ads-ghost">Choose art folder<input type="file" data-project-folder webkitdirectory multiple hidden></label></div>
    <div data-project-library hidden>
      <div class="ads-row"><label>Credit unnamed artwork to<select data-project-credit data-people-select></select></label>
        <label>Project name<input data-project-name maxlength="120"></label>
        <label>Project ENS<input data-project-ens maxlength="255"></label>
        <label>Library release<input data-project-release maxlength="80" placeholder="v1"></label></div>
      <label>Style guidance<textarea data-project-style rows="3" maxlength="1500" placeholder="Palette, mood, camera movement, and how your logos must be treated"></textarea></label>
      <p class="ads-meta">Credits are declarations, not a license. Keep logos as original image layers for exact lettering; AI can distort them. Folder SVGs become PNGs for video.</p>
      <p class="ads-meta"><strong data-project-count></strong> · A big brand folder stays whole; tick up to ${MAX_PROJECT_ART} images for this library.</p>
      <div class="ads-scenes" data-project-images></div>
      <div class="ads-row"><button type="button" class="ads-btn" data-project-publish title="Pins the ticked images and a manifest on IPFS so they can be used and credited">③ 📌 Pin selected library</button>
        <button type="button" class="ads-btn ads-ghost" data-project-style-use title="Copies the style guidance into Look &amp; feel, which every painted scene and backdrop move follows">④ 🎨 Use this style</button>
        <button type="button" class="ads-btn ads-ghost" data-project-place title="Puts each ticked image on a beat that has no picture yet">⑤ 🖼 Place selected on empty beats</button></div>
      <p class="ads-meta" data-project-publication></p>
    </div><p class="ads-meta" data-project-status role="status" aria-live="polite"></p>`;
  const $ = selector => root.querySelector(selector);
  let library = null, loaded = '', previews = [], entries = [];
  const status = message => { $('[data-project-status]').textContent = message; };
  const clearPreviews = () => { previews.forEach(url => URL.revokeObjectURL(url)); previews = []; };
  const credit = () => people().find(person => person.name === $('[data-project-credit]').value);
  const chosen = () => entries.filter(entry => entry.selected !== false);
  const count = () => {
    const picked = chosen().length;
    const full = picked >= MAX_PROJECT_ART;
    $('[data-project-count]').textContent = `${picked} of ${MAX_PROJECT_ART} selected${entries.length > MAX_PROJECT_ART ? ` · ${entries.length} in folder` : ''}`;
    root.querySelectorAll('[data-project-selected]').forEach(input => { input.disabled = full && !input.checked; });
  };
  const credited = asset => {
    const person = asset.name ? asset : credit();
    if (!person?.name) throw new Error('Choose who made the unnamed artwork in People, art & music first');
    return { ...asset, name: person.name, wallet: person.wallet || '', ens: person.ens || '', role: asset.role || 'source artwork' };
  };
  const run = async work => {
    busy(true);
    try { await work(); }
    catch (error) { status(error.message); say(error.message); }
    finally { busy(false); }
  };
  const draw = () => {
    $('[data-project-library]').hidden = !library;
    if (!library) return;
    const m = library.manifest;
    for (const [key, value] of Object.entries({ name: m.project.name, ens: m.project.ens, release: m.release, style: m.style })) {
      $(`[data-project-${key}]`).value = value || '';
    }
    const selected = $('[data-project-credit]').value || draft()?.production.narratorBy;
    $('[data-project-credit]').innerHTML = '<option value="">Choose contributor...</option>' + people().filter(person => person.name)
      .map(person => `<option${person.name === selected ? ' selected' : ''}>${esc(person.name)}</option>`).join('');
    $('[data-project-images]').innerHTML = entries.map((asset, n) => `<figure class="ads-scene">
      <img src="${esc(asset.preview || projectArtUrl(asset.uri))}" alt="${esc(asset.label)}" loading="lazy" referrerpolicy="no-referrer">
      <figcaption><label><input type="checkbox" data-project-selected="${n}"${asset.selected !== false ? ' checked' : ''}> ${esc(asset.label)}</label>
        <small>${esc(asset.name || 'Choose artwork contributor above')}</small></figcaption>
      ${asset.uri ? `<a class="ads-btn ads-ghost" href="${esc(projectArtUrl(asset.uri))}" target="_blank" rel="noopener noreferrer">Original image / IPFS</a>
      <button type="button" class="ads-btn ads-ghost" data-project-palette="${n}">Use as palette</button>` : '<small>Local preview; not uploaded</small>'}
      </figure>`).join('');
    count();
    const publication = $('[data-project-publication]');
    publication.textContent = library.uri ? `Pinned library: ${library.uri}. No ENS transaction was sent.` :
      'Pin a library to make it reusable from ENS and future releases. Only checked images are included.';
  };
  const sync = () => {
    const ad = draft();
    const key = `${ad?.id}:${JSON.stringify(ad?.projectArt || null)}`;
    if (key === loaded) return;
    loaded = key;
    clearPreviews();
    library = ad?.projectArt ? structuredClone(ad.projectArt) : null;
    entries = library?.manifest.assets || [];
    $('[data-project-source]').value = library?.source || (ad?.template === 'canopy' ? 'decentcanopy.decentagency.eth' : '');
    const available = (libraries?.() || []).filter(item => item.id !== ad?.id && item.projectArt?.uri);
    $('[data-project-past]').innerHTML = '<option value="">Choose a pinned library…</option>' +
      available.map(item => `<option value="${esc(item.id)}">${esc(item.title)} · ${esc(item.projectArt.manifest.project.name || 'Project art')}</option>`).join('');
    $('[data-project-past-wrap]').hidden = !available.length;
    status('');
    draw();
  };
  $('[data-project-past]').addEventListener('change', () => void run(async () => {
    const source = (libraries?.() || []).find(item => item.id === $('[data-project-past]').value);
    if (!source?.projectArt) return;
    if (!await saveLibrary(structuredClone(source.projectArt))) return;
    sync();
    status(`Reused the pinned library from “${source.title}”.`);
  }));
  $('[data-project-load]').addEventListener('click', () => void run(async () => {
    const source = $('[data-project-source]').value.trim();
    status('Reading project art...');
    const result = /\.eth$/i.test(source) ? await loadEnsProjectArt(source, name => fetchEnsRecords(name, { refresh: true, projectArt: true }))
      : { source, uri: source.startsWith('ipfs://') ? projectArtUri(source) : '', manifest: await readProjectArt(source) };
    if (!await saveLibrary(result)) return;
    sync();
    status(`${result.manifest.assets.length} images found. Choose a contributor for unnamed ENS artwork, then a palette or beat placement.`);
  }));
  $('[data-project-folder]').addEventListener('change', event => void run(async () => {
    const result = projectArtFolder([...event.target.files]);
    clearPreviews();
    library = { source: '', uri: '', manifest: normalizeProjectArt({ format: 'decent-project-art', version: 1,
      project: { name: result.files[0].webkitRelativePath?.split('/')[0] || 'Project art' }, assets: [] }) };
    const many = result.files.length > MAX_PROJECT_ART;
    entries = result.files.map(file => {
      const preview = URL.createObjectURL(file);
      previews.push(preview);
      return { file, preview, label: (file.webkitRelativePath?.split('/').slice(1).join('/') || file.name).slice(-120), uri: '', role: 'source artwork', name: '', selected: !many };
    });
    draw();
    status(many
      ? `${entries.length} images in this folder; ${result.skipped.length} excluded. Tick up to ${MAX_PROJECT_ART} for this ad, then pin them.`
      : `${entries.length} local images ready for review; ${result.skipped.length} excluded. Pin selected library before placing local files.`);
  }));
  $('[data-project-publish]').addEventListener('click', () => void run(async () => {
    if (!library) throw new Error('Load project artwork first');
    const selectedEntries = chosen();
    const selected = selectedEntries.map(credited);
    if (!selected.length) throw new Error('Select at least one image');
    if (selected.length > MAX_PROJECT_ART) throw new Error(`Tick at most ${MAX_PROJECT_ART} images to pin`);
    const m = normalizeProjectArt({ ...library.manifest, project: { ...library.manifest.project,
      name: $('[data-project-name]').value, ens: $('[data-project-ens]').value },
      release: $('[data-project-release]').value, style: $('[data-project-style]').value, assets: [] });
    const uploader = upload();
    const pending = selected.filter(asset => asset.file);
    for (let n = 0; n < pending.length; n += 20) {
      status(`Pinning selected artwork ${n + 1}-${Math.min(n + 20, pending.length)} of ${pending.length}...`);
      const batch = pending.slice(n, n + 20);
      const uris = await uploader.batch(await Promise.all(batch.map(asset => projectImageFile(asset.file))));
      batch.forEach((asset, index) => {
        const original = entries.find(entry => entry.file === asset.file);
        asset.uri = uris[index]; delete asset.file;
        Object.assign(original, { uri: uris[index], name: asset.name, wallet: asset.wallet, ens: asset.ens });
        delete original.file;
      });
    }
    const seen = new Set(), unique = [];
    let duplicateCount = 0;
    for (const [index, asset] of selected.entries()) {
      if (seen.has(asset.uri)) {
        const entryIndex = entries.indexOf(selectedEntries[index]);
        const checkbox = root.querySelector(`[data-project-selected="${entryIndex}"]`);
        if (checkbox) checkbox.checked = false;
        if (entries[entryIndex]) entries[entryIndex].selected = false;
        duplicateCount++;
        continue;
      }
      seen.add(asset.uri);
      unique.push(asset);
    }
    m.assets = unique;
    const manifest = normalizeProjectArt(m);
    status('Pinning the versioned art and style manifest...');
    const uri = await uploader(new File([JSON.stringify(manifest, null, 2)], 'project-art.json', { type: 'application/json' }));
    if (!await saveLibrary({ source: manifest.project.ens || uri, uri, manifest })) return;
    sync();
    status(`Library pinned.${duplicateCount ? ` ${duplicateCount} exact duplicate image${duplicateCount === 1 ? '' : 's'} omitted.` : ''} No ENS transaction was sent.`);
  }));
  $('[data-project-images]').addEventListener('change', event => {
    const box = event.target.closest('[data-project-selected]');
    if (!box) return;
    entries[Number(box.dataset.projectSelected)].selected = box.checked;
    count();
  });
  $('[data-project-images]').addEventListener('click', event => {
    const button = event.target.closest('[data-project-palette]');
    if (!button) return;
    void run(async () => {
      await place([credited(entries[Number(button.dataset.projectPalette)])], true, library?.uri);
      status('Palette and matching old reference images replaced, with source credits. Other artwork and recordings were kept.');
    });
  });
  $('[data-project-place]').addEventListener('click', () => void run(async () => {
    const selected = chosen().map(credited);
    if (!selected.length) throw new Error('Select at least one image');
    if (selected.some(asset => !asset.uri)) throw new Error('Pin the selected local library first');
    await place(selected, false, library?.uri);
    status('Selected images placed on empty beats and credited. Existing pictures and screen recordings were kept.');
  }));
  $('[data-project-style-use]').addEventListener('click', () => void run(async () => {
    if (!library) throw new Error('Load project artwork first');
    await applyStyle($('[data-project-style]').value);
    status('Project style applied to future painted scenes; existing videos were not changed.');
  }));
  return { sync, dispose: clearPreviews };
}
