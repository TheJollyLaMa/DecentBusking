const test = require('node:test');
const assert = require('node:assert/strict');

test('one-voice audition skips uploaded original takes and chooses the first beat needing voice', async () => {
  const { firstVoiceSampleBeat, needsLockedTake } = await import('../js/ad-canopy-cut.mjs');
  const original = { id: 'original', line: 'Original words', take: { uri: 'ipfs://source-audio', by: 'Speaker' } };
  const newLine = { id: 'new-line', line: 'New words', take: null };
  const production = { voice: { speed: 1, stability: 0.7, style: 0.2 } };
  const draft = { beats: [original, newLine], scenes: [
    { beat: original.id, kind: 'video', role: 'scene', screen: true },
    { beat: newLine.id, kind: 'video', role: 'scene', screen: true },
  ] };

  assert.equal(needsLockedTake(original, production, 'voice-id'), false);
  assert.equal(firstVoiceSampleBeat(draft, production, 'voice-id'), newLine);
  assert.equal(needsLockedTake(newLine, production, 'voice-id'), true);

  const sampled = { ...newLine, take: { file: 'sample.mp3', voiceId: 'voice-id' } };
  const afterSample = { ...draft, beats: [original, sampled], canopySample: { beat: sampled.id, file: sampled.take.file } };
  assert.equal(firstVoiceSampleBeat(afterSample, production, 'voice-id'), sampled,
    'repeat audition targets the same beat instead of advancing to another line');
});
