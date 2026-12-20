export const MAX_AD_COLLABORATORS = 20;
// A remix credits every take, painted scene and art reference, so one person can own dozens of sources.
// The whole-ad total keeps the signed submission well inside the worker's 32 KB request limit.
export const MAX_COLLABORATOR_FILES = 64;
export const MAX_AD_SOURCE_FILES = 96;
const IPFS_URI = /^ipfs:\/\/(?:b[a-z2-7]{20,120}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;

export function normalizeVoiceGrant(value) {
  const { grantor, scope, date, document, speaker, kind } = value || {};
  const name = text => typeof text === 'string' && !!text.trim() && text.length <= 80 && !/[\u0000-\u001f<>]/.test(text);
  const url = typeof document === 'string' && URL.canParse(document) ? new URL(document) : null;
  const linked = url && url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
  if (!name(grantor) || !name(speaker) || !['ad', 'series'].includes(scope) || !['self', 'written'].includes(kind) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
      typeof document !== 'string' || document.length > 512 || (kind === 'written' && !document) ||
      (document && !IPFS_URI.test(document) && !linked)) {
    throw new Error('Record the speaker, grantor, scope and date. Written permission needs a public HTTPS or IPFS document link.');
  }
  return { grantor: grantor.trim(), speaker: speaker.trim(), kind, scope, date, document };
}

export function normalizeAdCredits(value) {
  if (!value || !Array.isArray(value.collaborators) || value.collaborators.length > MAX_AD_COLLABORATORS ||
      typeof value.rolling !== 'boolean') throw new Error('Invalid ad collaborators or credit-strip setting');
  const text = (value, max, label) => {
    if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f<>]/.test(value)) {
      throw new Error(`Invalid collaborator ${label}`);
    }
    return value.trim();
  };
  const collaborators = value.collaborators.map(person => {
    if (!person || typeof person !== 'object') throw new Error('Invalid collaborator');
    const name = text(person.name, 80, 'name');
    const role = text(person.role, 60, 'contribution');
    const wallet = text(person.wallet || '', 42, 'wallet');
    const ens = text(person.ens || '', 255, 'ENS').toLowerCase();
    const fileUri = text(person.fileUri || '', 170, 'file');
    if (!name || !role) throw new Error('Each collaborator needs a name and contribution');
    if (wallet && !/^0x[0-9a-fA-F]{40}$/.test(wallet)) throw new Error('Enter a complete collaborator wallet');
    if (ens && (!ens.includes('.') || /\s|[/:\\?#]/.test(ens))) throw new Error('Enter an ENS name, not a URL');
    if (fileUri && !IPFS_URI.test(fileUri)) throw new Error('Enter the contributed file as ipfs://CID');
    if (person.files !== undefined && (!Array.isArray(person.files) || person.files.length > MAX_COLLABORATOR_FILES)) {
      throw new Error(`Up to ${MAX_COLLABORATOR_FILES} files per collaborator`);
    }
    const files = (person.files || []).map(file => {
      const uri = text(file?.uri, 170, 'file');
      if (!IPFS_URI.test(uri)) throw new Error('Enter each contributed file as ipfs://CID');
      return { uri, role: text(file.role || '', 60, 'file role') };
    });
    const terms = text(person.terms || '', 200, 'contribution terms');
    return { name, role, wallet, ens, fileUri, ...(terms ? { terms } : {}), ...(files.length ? { files } : {}) };
  });
  if (new Set(collaborators.map(p => p.name.toLowerCase())).size !== collaborators.length) {
    throw new Error('Use a distinct name for each collaborator so files and voices stay correctly attributed');
  }
  if (collaborators.reduce((sum, p) => sum + (p.files?.length || 0), 0) > MAX_AD_SOURCE_FILES) {
    throw new Error(`Up to ${MAX_AD_SOURCE_FILES} source files per ad`);
  }
  if (value.voiceGrants !== undefined && (!Array.isArray(value.voiceGrants) || value.voiceGrants.length > 12)) {
    throw new Error('Invalid voice permission records');
  }
  return { collaborators, rolling: value.rolling,
    ...(value.voiceGrants?.length ? { voiceGrants: value.voiceGrants.map(normalizeVoiceGrant) } : {}) };
}

export function rollingAdCreditText(value) {
  return [...value.collaborators.map(person => `${person.role}: ${person.name}${person.ens ? ` (${person.ens})` : ''}`),
    ...(value.voiceGrants || []).map(grant => `Voice used with permission of ${grant.grantor}`)].join('  •  ');
}

/** How far the credits may go wild in Runway's art. The clean burned-in ticker always rolls too, so every style stays readable. */
export const CREDIT_STYLES = Object.freeze({
  readable: { label: 'Readable', art: '' },
  flourish: { label: 'Flourish',
    art: text => `Along the bottom edge, a hand-lettered ribbon woven from the scenery itself reads "${text}"; keep it legible.` },
  wild: { label: 'Wild',
    art: text => `Let the words "${text}" grow wild through the scene as vines, fireflies and glowing letters; partly legible is fine.` },
  untamed: { label: 'Untamed',
    art: text => `The words "${text}" are alive in this world: carved, bloomed and flown by the scenery itself, legibility optional.` },
  // Burned in only: smaller drifting letters that cycle through colour, readable when paused. Paintings stay text-free.
  cosmic: { label: 'Cosmic drift', art: '' },
});

export const usedAdRobots = ({ beats = [], scenes = [], motion = null }) => [
  beats.some(b => !b.take?.original && (b.take?.file || b.take?.voiceId)) && 'elevenlabs',
  (scenes.some(s => s.provider === 'runway' || /^Runway\b/.test(s.by || '')) || !!motion?.segments?.some(Boolean)) && 'runway',
].filter(Boolean);

/** The credits line: the admin's own words if set, otherwise every person plus the AI tools this ad actually used. */
export function usedVoiceGrants(draft) {
  const grants = [...(draft.sourceGrants || []), ...(draft.beats || []).filter(b => b.take?.grant).map(b => b.take.grant)];
  return [...new Map(grants.map(grant => [JSON.stringify(grant), grant])).values()];
}

export function adCreditText(draft) {
  const own = String(draft.production?.creditText || '').trim();
  const permissions = usedVoiceGrants(draft).map(grant => `Voice used with permission of ${grant.grantor}`);
  if (own) return [own, ...permissions].join('  •  ');
  const people = rollingAdCreditText({ collaborators: draft.collaborators || [] });
  const fallback = !people && draft.music ? `music: ${draft.music.artist}` : '';
  return [people || fallback || `Made with DVert Ad Studio${draft.title ? ` · ${draft.title}` : ''}`,
    ...permissions, ...usedAdRobots(draft).map(robot => robot === 'elevenlabs' ? 'voice: ElevenLabs' : 'visuals: Runway')].join('  •  ');
}

/** The prompt sentence that brings the credits into Runway art for this style ('' keeps the art text-free). */
export function creditArtPrompt(draft, max = 220) {
  const style = CREDIT_STYLES[draft.production?.creditStyle] || CREDIT_STYLES.readable;
  if (!style.art || draft.rollingCredits === false) return '';
  const text = adCreditText(draft).replace(/"/g, "'").slice(0, max);
  return text ? style.art(text) : '';
}
