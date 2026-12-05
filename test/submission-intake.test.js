const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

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

test('selecting Song sends all 15.9 MB to IPFS and only offers Request NFT after pinning succeeds', async t => {
  const { createSubmissionIntake } = await import('../discord-bot/submission-intake.js');
  const media = await import('../discord-bot/media.js');
  const { uploadToIPFS } = await import('../discord-bot/ipfs.js');
  const { buildMintEmbed, buildMintRequestComponents, mintRequestKey } = await import('../discord-bot/embed.js');
  const { getAttachmentTitle } = await import('../discord-bot/jukeloop.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbusk-submission-'));
  const playlistPath = path.join(directory, 'playlist.json');
  const previousPath = process.env.JUKELOOP_PLAYLIST_PATH;
  process.env.JUKELOOP_PLAYLIST_PATH = playlistPath;
  t.after(() => {
    if (previousPath === undefined) delete process.env.JUKELOOP_PLAYLIST_PATH;
    else process.env.JUKELOOP_PLAYLIST_PATH = previousPath;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const store = await import('../discord-bot/playlist-store.js?submission-size-regression');
  const source = fs.readFileSync(path.join(__dirname, '../discord-bot/index.js'), 'utf8');
  // Exercise the entrypoint's real callback and pin handler without logging a second bot into Discord.
  const limit = source.match(/^const MAX_FILE_BYTES = .+;$/m)[0];
  const handler = source.slice(source.indexOf('async function handleAudioAttachment('), source.indexOf('// ── URL builder'));
  const wiring = source.slice(source.indexOf('  const submissionIntake = createSubmissionIntake({'),
    source.indexOf('  const verifyMintTransaction ='));
  const bytes = Buffer.alloc(Math.round(15.9 * 1024 * 1024), 0x5a);
  const attachment = { id: 'att', name: 'large-song.mp3', size: bytes.length,
    contentType: 'audio/mpeg', url: 'https://cdn.example/large-song.mp3' };
  const cid = 'bafybeidxx4rufx7xrn5lmt3npyaej6doupxajyh53ibb4fp43whdvgfm2u';
  const config = { siteUrl: 'https://example.com', disableMintFlow: false,
    ipfsUploadProvider: 'pinata', pinataJwt: 'test-jwt', pinataApiUrl: 'https://pin.example/v3/files' };

  for (const status of [200, 413]) {
    await t.test(`pin provider returns ${status}`, async t => {
      store.loadPlaylist([]);
      const downloads = [], uploads = [], replies = [], updates = [], errors = [];
      let acknowledgementRemoved = false;
      t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (url === attachment.url) {
          downloads.push(url);
          return new Response(bytes);
        }
        uploads.push({ url, options });
        return new Response(JSON.stringify({ data: { cid } }), { status });
      });
      const message = { id: 'msg', channelId: 'jukebox', author: { id: 'uploader', username: 'Test artist' },
        reply: async payload => {
          replies.push(payload);
          return { delete: async () => { acknowledgementRemoved = true; }, edit: async text => { errors.push(text); } };
        } };
      const context = vm.createContext({ ...media, ...store, config, console, Buffer, fetch,
        uploadToIPFS, buildMintEmbed, buildMintRequestComponents, getAttachmentTitle,
        createSubmissionIntake: options => createSubmissionIntake({ ...options,
          setTimer: () => ({ unref() {} }), clearTimer: () => {} }),
        inviterNudge: async () => null, creatorProfiles: null,
        handleDevertLoopSubmission: () => assert.fail('A selected song must never enter DVert'),
      });
      const intake = vm.runInContext(`${limit}\n${handler}\n${wiring}\nsubmissionIntake`, context);
      assert.ok(await intake.prompt(message, attachment, 'song'));
      assert.equal(replies[0].components[0].components[0].label, 'Song');
      await intake.handleInteraction({ isButton: () => true, customId: 'submission:choice:msg__att:song',
        user: { id: 'uploader' }, update: async payload => { updates.push(payload); } });

      assert.match(updates[0].content, /song\. Archiving to IPFS/);
      assert.equal(intake.pending.size, 0);
      assert.deepEqual(downloads, [attachment.url]);
      assert.equal(uploads.length, 1);
      assert.equal(uploads[0].url, config.pinataApiUrl);
      assert.equal(uploads[0].options.method, 'POST');
      assert.equal(uploads[0].options.body.get('network'), 'public');
      const file = uploads[0].options.body.get('file');
      assert.equal(file.name, attachment.name);
      assert.equal(file.type, attachment.contentType);
      assert.equal(file.size, attachment.size);
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
      const [saved] = JSON.parse(fs.readFileSync(playlistPath, 'utf8'));
      assert.equal(saved.trackId, attachment.id);
      assert.equal(saved.mintStatus, 'unminted');
      assert.notEqual(saved.isDevertAd, true);
      if (status === 200) {
        assert.equal(saved.pinStatus, 'pinned');
        assert.equal(saved.ipfsCid, cid);
        const reply = replies.find(payload => payload.embeds);
        assert.equal(reply.components[0].toJSON().components[0].custom_id, `mint-request:${mintRequestKey(saved.trackId)}`);
        assert.ok(reply.embeds[0].toJSON().fields.some(field => field.value.includes(cid)));
        assert.match(reply.embeds[0].toJSON().description, /no NFT is minted yet/);
        assert.equal(acknowledgementRemoved, true);
        assert.equal(errors.length, 0);
      } else {
        assert.equal(saved.pinStatus, 'failed');
        assert.equal(saved.ipfsCid, undefined);
        assert.match(errors[0], /Pinata upload failed \(413\)/);
        assert.equal(replies.some(payload => payload.embeds), false);
      }
    });
  }
});

test('exactly 20 MB is accepted; larger uploads get the song or advert route without misclassifying songs', async () => {
  const { createSubmissionIntake } = await import('../discord-bot/submission-intake.js');
  const replies = [];
  const intake = createSubmissionIntake({ siteUrl: 'https://example.com', onChoose: async () => ({ handled: true }),
    setTimer: () => ({ unref() {} }), clearTimer: () => {} });
  const message = {
    id: 'msg',
    channelId: 'jukebox',
    author: { id: 'uploader' },
    reply: async payload => { replies.push(payload); return payload; },
  };
  const attachment = { id: 'att', name: 'clip.mp4', size: 20 * 1024 * 1024, contentType: 'video/mp4' };
  const record = await intake.prompt(message, attachment, 'song');
  assert.ok(record);
  assert.equal(replies.pop().components[0].components[0].label, 'Song');
  intake.complete(record.key);
  attachment.size++;
  assert.equal(await intake.prompt(message, attachment, 'song'), null);
  assert.equal(intake.pending.size, 0);
  assert.match(replies[0].content, /clip\.mp4\*\* is 20\.0 MB\. DBusker can pin files up to 20 MB/);
  assert.match(replies[0].content, /\/jukebox submit/);
  assert.doesNotMatch(replies[0].content, /DVert|too big for Discord/);
  assert.equal(replies[0].components[0].components[0].label, 'Open DecentBusking');
  await intake.prompt(message, attachment, 'advert');
  assert.match(replies[1].content, /DVert panel/);
});
