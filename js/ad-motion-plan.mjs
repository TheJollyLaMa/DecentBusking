// The renderer and the camera path preview must agree even when a new reading extends a beat.
export function plannedSeconds(beat) {
  if (beat.take?.original) return beat.take.seconds;
  const room = beat.take?.seconds ? beat.take.seconds + (beat.music === 'finale' ? 11 : 1.2) : 0;
  return Math.max(beat.seconds, room);
}

export function backdropStretch(total, from, length) {
  return Math.max(0.5, (total - from) / length);
}

export function motionOrigin(beats, whole) {
  if (whole) return 0;
  const last = beats.findLastIndex(beat => beat.original?.original);
  return Number(beats.slice(0, last + 1).reduce((sum, beat) => sum + plannedSeconds(beat), 0).toFixed(3));
}

export function remixPath(draft, seconds = 8) {
  const { whole, opening, frame } = draft.remix;
  const seeds = whole ? [{ uri: `studio:${opening}`, label: 'First frame' }] : [];
  const missing = [];
  const last = draft.beats.findLastIndex(b => b.original?.original);
  if (!whole || last < 0) seeds.push({ uri: `studio:${frame}`, label: 'Original ending' });
  for (const [i, beat] of draft.beats.entries()) {
    if (!whole && i <= last) continue;
    const still = draft.scenes.find(s => s.beat === beat.id && s.role !== 'poster' && s.kind === 'image');
    if (still) seeds.push({ uri: still.file ? `studio:${still.file}` : still.uri, label: beat.label });
    else if (i > last) {
      missing.push(beat.id);
      seeds.push(null);
    }
    if (i === last) seeds.push({ uri: `studio:${frame}`, label: 'Original ending' });
  }
  // A missing still breaks a pair: it cannot reuse an old move between its neighbours.
  const moves = seeds.length - 1;
  const toFilm = seeds.slice(1).filter((to, i) => !to || !seeds[i] || !draft.motion?.segments.some(segment =>
    segment && segment.seconds === seconds && segment.from === seeds[i].uri && segment.to === to.uri)).length;
  return { seeds: seeds.filter(Boolean), missing, moves, toFilm };
}
