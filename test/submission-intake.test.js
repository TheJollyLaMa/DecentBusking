const test = require('node:test');
const assert = require('node:assert/strict');

test('submission prompts default to song or advert and reject other users', async () => {
  const { createSubmissionIntake, buildSubmissionButtons } = await import('../discord-bot/submission-intake.js');
  const defaults = buildSubmissionButtons('key', 'advert')[0].components;
  assert.equal(defaults[0].label, 'Song');
  assert.equal(defaults[0].style, 2);
  assert.equal(defaults[1].style, 1);

  const timers = [];
  const replies = [];
  const selections = [];
  const intake = createSubmissionIntake({
    siteUrl: 'https://example.com',
    setTimer: callback => { timers.push(callback); return { unref() {} }; },
    clearTimer: () => {},
    isAdmin: interaction => interaction.user.id === 'admin',
    onChoose: async payload => { selections.push(payload.choice); return { handled: true }; },
  });
  const message = {
    id: 'msg',
    channelId: 'jukebox',
    author: { id: 'uploader' },
    attachments: new Map([['a', { id: 'att', name: 'clip.mp4', size: 10, contentType: 'video/mp4' }]]),
    reply: async payload => { replies.push(payload); return payload; },
  };
  await intake.prompt(message, message.attachments.values().next().value, 'song');
  assert.match(replies[0].content, /clip\.mp4/);
  assert.equal(replies[0].components[0].components[0].label, 'Song');

  const other = { isButton: () => true, customId: 'submission:choice:msg__att:song', user: { id: 'someone' },
    reply: async payload => { replies.push(payload); } };
  assert.equal(await intake.handleInteraction(other), true);
  assert.match(replies.at(-1).content, /Only the uploader can choose/);
  assert.equal(selections.length, 0);
  timers[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(selections[0], 'song');
});

test('a 15.9 MB song posted to Discord gets the Song/Advert prompt instead of a size rejection', async () => {
  const { createSubmissionIntake } = await import('../discord-bot/submission-intake.js');
  const replies = [];
  const intake = createSubmissionIntake({ siteUrl: 'https://example.com', setTimer: () => ({ unref() {} }), clearTimer: () => {} });
  const attachment = { id: 'att', name: 'AlicesRestaurant.mp3', size: Math.round(15.9 * 1024 * 1024), contentType: 'audio/mpeg' };
  const message = { id: 'msg', channelId: 'jukebox', author: { id: 'uploader' },
    reply: async payload => { replies.push(payload); return payload; } };
  assert.ok(await intake.prompt(message, attachment, 'song'));
  assert.match(replies[0].content, /AlicesRestaurant\.mp3/);
  assert.equal(replies[0].components[0].components[0].label, 'Song');
});

test('uploads over the 50 MB pinning cap get a route that matches song or advert, never a DVert detour for songs', async () => {
  const { createSubmissionIntake } = await import('../discord-bot/submission-intake.js');
  const replies = [];
  const intake = createSubmissionIntake({ siteUrl: 'https://example.com', onChoose: async () => ({ handled: true }) });
  const message = {
    id: 'msg',
    channelId: 'jukebox',
    author: { id: 'uploader' },
    reply: async payload => { replies.push(payload); return payload; },
  };
  const attachment = { id: 'att', name: 'clip.mp4', size: 50 * 1024 * 1024 + 1, contentType: 'video/mp4' };
  assert.equal(await intake.prompt(message, attachment, 'song'), null);
  assert.match(replies[0].content, /clip\.mp4\*\* is 50\.0 MB\. DBusker can pin files up to 50 MB/);
  assert.match(replies[0].content, /\/jukebox submit/);
  assert.doesNotMatch(replies[0].content, /DVert|too big for Discord/);
  assert.equal(replies[0].components[0].components[0].label, 'Open DecentBusking');
  await intake.prompt(message, attachment, 'advert');
  assert.match(replies[1].content, /DVert panel/);
});
