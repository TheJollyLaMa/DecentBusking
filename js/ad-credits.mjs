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
    return { name, role, wallet, ens, fileUri, ...(files.length ? { files } : {}) };
  });
  return { collaborators, rolling: value.rolling };
}

export function rollingAdCreditText(value) {
  return value.collaborators.map(person => `${person.role}: ${person.name}${person.ens ? ` (${person.ens})` : ''}`).join('  •  ');
}
