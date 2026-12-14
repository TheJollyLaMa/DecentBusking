export const MAX_AD_COLLABORATORS = 20;
export const MAX_COLLABORATOR_FILES = 12;
const IPFS_URI = /^ipfs:\/\/(?:b[a-z2-7]{20,120}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;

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
  return { collaborators, rolling: value.rolling };
}

export function rollingAdCreditText(value) {
  return value.collaborators.map(person => `${person.role}: ${person.name}${person.ens ? ` (${person.ens})` : ''}`).join('  •  ');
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
});

export const usedAdRobots = ({ beats = [], scenes = [], motion = null }) => [
  beats.some(b => b.take?.file || b.take?.voiceId) && 'elevenlabs',
  (scenes.some(s => s.provider === 'runway' || /^Runway\b/.test(s.by || '')) || !!motion?.segments?.some(Boolean)) && 'runway',
].filter(Boolean);

/** The credits line: the admin's own words if set, otherwise every person plus the AI tools this ad actually used. */
export function adCreditText(draft) {
  const own = String(draft.production?.creditText || '').trim();
  if (own) return own;
  const people = rollingAdCreditText({ collaborators: draft.collaborators || [] });
  const fallback = !people && draft.music ? `music: ${draft.music.artist}` : '';
  return [people || fallback || `Made with DVert Ad Studio${draft.title ? ` · ${draft.title}` : ''}`,
    ...usedAdRobots(draft).map(robot => robot === 'elevenlabs' ? 'voice: ElevenLabs' : 'visuals: Runway')].join('  •  ');
}

/** The prompt sentence that brings the credits into Runway art for this style ('' keeps the art text-free). */
export function creditArtPrompt(draft, max = 220) {
  const style = CREDIT_STYLES[draft.production?.creditStyle] || CREDIT_STYLES.readable;
  if (!style.art || draft.rollingCredits === false) return '';
  const text = adCreditText(draft).replace(/"/g, "'").slice(0, max);
  return text ? style.art(text) : '';
}
