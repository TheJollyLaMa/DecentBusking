// The Canopy starter's original tutorial and the approved project library's rainforest artwork.
export const CANOPY_DEMO = 'ipfs://bafybeianigvf4w6yhakfyrlhpmwyhhi6epso2dgvxbkzivtcqev2g2fv2m';
export const CANOPY_FOREST = 'ipfs://bafybeienobpyhvfrjnamtaa36zydug5erii4z5fzon34bljdpluamlhe6a';
/** Where the tutorial's Canopy map tour begins; the finale's last look at the map starts here. */
export const CANOPY_MAP_AT = 37;

export function canopyDemoBeats(draft) {
  const ids = new Set(draft.scenes.filter(s => s.kind === 'video' && s.uri === CANOPY_DEMO && s.role !== 'poster').map(s => s.beat));
  return draft.beats.filter(b => ids.has(b.id) && b.line.trim());
}

/** Narrated beats that carry a screen recording, in any project's ad (the Canopy tutorial counts as one). */
export function demoBeats(draft) {
  const ids = new Set(draft.scenes.filter(s => s.kind === 'video' && s.role !== 'poster' && (s.screen || s.uri === CANOPY_DEMO))
    .map(s => s.beat));
  return draft.beats.filter(b => ids.has(b.id) && b.line.trim());
}

export const keepsRecording = beat => !!beat.take && (beat.take.original || beat.keep === true ||
  (beat.keep !== false && !!beat.take.uri && !beat.take.voiceId));

export function needsLockedTake(beat, production, lockedId) {
  if (!beat.line.trim()) return false;
  const take = beat.take;
  if (keepsRecording(beat)) return false;
  return !take?.file || take.voiceId !== lockedId || (!take.fromReading &&
    (take.settings?.speed !== production.voice.speed || take.settings?.stability !== production.voice.stability ||
    (take.settings?.style !== undefined && take.settings.style !== production.voice.style)));
}

export function firstVoiceSampleBeat(draft, production, lockedId) {
  const previous = draft.beats.find(beat => beat.id === draft.canopySample?.beat && !keepsRecording(beat) &&
    beat.take?.file && beat.take.file === draft.canopySample.file);
  if (previous) return previous;
  const pending = draft.beats.filter(beat => needsLockedTake(beat, production, lockedId));
  return demoBeats(draft).find(beat => pending.includes(beat)) || pending[0] || null;
}
