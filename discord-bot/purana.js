import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Contract, Interface, ZeroAddress, formatUnits, id } from 'ethers';
import { ActivityType, ChannelType, Client, Events, GatewayIntentBits, PermissionFlagsBits, escapeMarkdown } from 'discord.js';
import { DISCORD_REST_OPTIONS, loginDiscordClient, watchDiscordSession } from './discord-login.js';
import { COMMUNITY_CHANNEL_ID, COMMUNITY_GUILD_ID } from './community-reminder.js';
import { CANOPY_CREATOR_MINTER as MINTER } from './canopy-campaigns.js';
import { CANOPY_REFERRAL_GIFT } from '../js/canopy-referral-split.mjs';
import { FIRST_PROJECT_USDC, publicCanopyCreators, signedPublicCreator } from './first-project.js';
import { SUPPORTER_TOKENS, supporterArtUrl } from '../js/supporter-tokens.mjs';

const NFT = CANOPY_REFERRAL_GIFT.contract;
const MARKET = '0x77a4d39e1926db9870de6172ab8079c2cfa68946';
const ESCROW = '0x31b07b83e99a9bdf379bf40225b8a80d3804c89d';
const portrait = fileURLToPath(new URL('../img/purana.png', import.meta.url));
const nft = new Interface([
  'event TransferSingle(address indexed operator,address indexed from,address indexed to,uint256 id,uint256 value)',
  'event TokenRegistered(uint256 indexed tokenId,address indexed creator,uint256 maxSupply,uint8 kind,string uri)',
  'function uri(uint256) view returns(string)',
]);
const sources = {
  [MINTER]: new Interface([
    'event CreatorProjectLinked(uint256 indexed tokenId,address indexed creator,bytes32 indexed projectHash)',
    'event CreatorEditionMinted(uint256 indexed tokenId,address indexed creator,address indexed to,uint256 amount)',
    'function productCreator(uint256) view returns(address)', 'function productProject(uint256) view returns(bytes32)',
  ]),
  [MARKET]: new Interface([
    'event Purchased(uint256 indexed listingId,address indexed buyer,address indexed seller,uint256 quantity,address payToken,uint256 totalPaid)',
    'function getListing(uint256) view returns(tuple(address seller,address creator,address collection,uint256 tokenId,address payToken,uint256 unitPrice,uint256 quantity,uint16 feeBps,uint16 royaltyBps,bool active))',
    'function creatorSource(address) view returns(address)',
  ]),
  [ESCROW]: new Interface([
    'event Purchased(uint256 indexed listingId,address indexed buyer,uint256 quantity,address indexed payToken,uint256 totalPaid)',
    'function listings(uint256) view returns(address collection,uint256 tokenId,uint256 priceETH,address priceToken,uint256 priceAmount,uint256 available,bool active,string note)',
  ]),
};
const topics = Object.fromEntries(Object.entries(sources).map(([address, abi]) =>
  [address, abi.getEvent(address === MINTER ? 'CreatorProjectLinked' : 'Purchased').topicHash]));
const lower = value => value.toLowerCase();
const hash = value => /^0x[0-9a-f]{64}$/i.test(value);
const CATCH_UP_WINDOWS = 10;
const keyOf = log => `purana:8453:${log.transactionHash}:${log.index}`;
const slug = value => typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value);
const https = value => { try { return new URL(value).protocol === 'https:'; } catch { return false; } };

// One-time community notes. Each id posts once; the expiry stops a lost checkpoint from replaying old news.
export function puranaAnnouncements(list) {
  if (!Array.isArray(list) || new Set(list.map(n => n?.id)).size !== list.length || !list.every(n =>
    slug(n.id) && slug(n.channel) && Number.isFinite(Date.parse(n.expires)) && https(n.url) &&
    (n.image === undefined || https(n.image)) && typeof n.title === 'string' && n.title.length <= 256 &&
    typeof n.description === 'string' && n.description.length <= 4096)) throw Error('Invalid Purana announcements');
  return list;
}
const ANNOUNCEMENTS = puranaAnnouncements(JSON.parse(readFileSync(new URL('./purana-announcements.json', import.meta.url), 'utf8')));

export function puranaAnnouncement(note) {
  return {
    allowedMentions:{parse:[]},
    embeds:[{ color:0x31d6a3, url:note.url, title:note.title, description:note.description,
      ...(note.image ? {image:{url:note.image}} : {}), footer:{text:`purana:announce:${note.id}`} }],
  };
}

// Purana has his own Discord login, so every post carries his name and parrot avatar, never DBusker's.
export async function startPuranaClient({token, diagnostics, signal, log = console}) {
  if (!token) throw Error('Purana requires his own Discord token');
  const client = new Client({ rest:DISCORD_REST_OPTIONS, intents:[GatewayIntentBits.Guilds],
    presence:{activities:[{name:'the Canopy grow 🌱',type:ActivityType.Watching}]} });
  const detach = diagnostics?.attach(client), session = watchDiscordSession(client);
  client.on(Events.Error, error => log.error('[purana] Discord client:', error.message));
  try {
    await loginDiscordClient(client, token, { log, signal, notBefore:null });
    if (!client.user.avatar) await client.user.setAvatar(portrait).catch(error => log.warn('[purana] Avatar not set:', error.message));
    log.log(`[purana] Logged in as ${client.user.tag}`);
  } catch (error) {
    await client.destroy(); session.dispose(); detach?.();
    throw error;
  }
  return { client, closed:session.closed, stop() { client.destroy(); session.dispose(); detach?.(); } };
}

// Adapted from Canopy's purchaseProofs: one real ERC-1155 delivery per purchase,
// including when a smart account bundles several events in one receipt.
export async function puranaEvents(provider, hint, creators = publicCanopyCreators) {
  const receipt = await provider.getTransactionReceipt(hint.transactionHash);
  if (receipt?.status !== 1 || receipt.hash !== hint.transactionHash || receipt.blockNumber !== hint.blockNumber ||
      receipt.blockHash !== hint.blockHash || (await provider.getBlock(receipt.blockNumber))?.hash !== receipt.blockHash ||
      !receipt.logs.some(l => l.index === hint.index && l.address === hint.address && l.topics[0] === hint.topics[0])) {
    throw Error('Supporter receipt is not canonical');
  }
  const at = { blockTag: receipt.blockNumber };
  const collection = new Contract(NFT, nft, provider), minter = new Contract(MINTER, sources[MINTER], provider);
  const events = (address, abi, name) => receipt.logs.filter(l => !l.removed && lower(l.address) === address &&
    l.topics[0] === abi.getEvent(name).topicHash).map(l => ({ index:l.index, args:abi.parseLog(l).args }));
  const transfers = events(NFT,nft,'TransferSingle'), rows = [];
  let snapshot;
  for (const log of receipt.logs) {
    const source = lower(log.address);
    if (log.removed || !topics[source] || log.topics[0] !== topics[source]) continue;
    const args = sources[source].parseLog(log).args;
    let tokenId, creator, projectHash, quantity, amount, kind;
    if (source === MINTER) {
      ({ tokenId, creator, projectHash } = args);
      const registration = events(NFT,nft,'TokenRegistered').find(e => e.args.tokenId === tokenId &&
        e.args.kind === 0n && lower(e.args.creator) === MINTER);
      const issued = events(MINTER,sources[MINTER],'CreatorEditionMinted').filter(e =>
        e.args.tokenId === tokenId && e.args.creator === creator);
      if (!registration || !issued.some(e => e.args.to === creator) || !issued.every(e => transfers.some(({args:t}) =>
        lower(t.operator) === MINTER && t.from === ZeroAddress && t.to === e.args.to && t.id === tokenId && t.value === e.args.amount))) {
        throw Error('Missing Supporter registration or mint delivery');
      }
      quantity = issued.reduce((sum,e) => sum + e.args.amount, 0n);
      kind = 'mint';
    } else {
      const market = new Contract(source,sources[source],provider);
      const listing = await market[source === MARKET ? 'getListing' : 'listings'](args.listingId,at);
      if (lower(listing.collection) !== NFT) continue;
      tokenId = listing.tokenId;
      quantity = args.quantity;
      const delivery = transfers.findIndex(({index,args:t}) => index > log.index && lower(t.operator) === source &&
        lower(t.from) === source && t.to === args.buyer && t.value === quantity && t.id === tokenId);
      if (delivery < 0 || quantity <= 0n || args.totalPaid <= 0n) throw Error('Missing paid Supporter delivery');
      transfers.splice(delivery,1);
      if (source === MARKET) {
        if (listing.seller !== args.seller || listing.payToken !== args.payToken ||
            lower(await market.creatorSource(NFT,at)) !== MINTER) throw Error('Supporter seller or currency mismatch');
        creator = listing.creator;
        kind = args.seller === creator ? 'sale' : 'resale';
      } else {
        if (tokenId < 70n || tokenId > 84n) continue;
        kind = 'sale';
      }
      if (lower(args.payToken) === lower(FIRST_PROJECT_USDC)) amount = `${formatUnits(args.totalPaid,6)} USDC`;
      else if (args.payToken === ZeroAddress) amount = `${formatUnits(args.totalPaid,18)} ETH`;
      else continue;
    }
    const uri = await collection.uri(tokenId,at);
    const catalog = SUPPORTER_TOKENS.find(t => String(t.id) === String(tokenId));
    let name = catalog?.name;
    if (creator) {
      const [owner, bound] = await Promise.all([minter.productCreator(tokenId,at), minter.productProject(tokenId,at)]);
      if (owner !== creator || (projectHash && projectHash !== bound)) throw Error('Supporter creator or project mismatch');
      snapshot ||= await creators();
      const {record} = signedPublicCreator(snapshot.index,creator);
      const project = record.projects.find(p => id(`decent-project:${lower(creator)}:${p.key}`) === bound);
      if (!project) throw Error('Supporter project is missing from the signed Canopy record');
      name = project.name;
    }
    if (!name) continue;
    let art;
    if (catalog && (!catalog.metadataUri || uri === catalog.metadataUri)) {
      art = catalog.art.startsWith('ipfs://') ? supporterArtUrl(catalog) :
        `https://thejollylama.github.io/DecentBusking/img/supporters/art/${catalog.art}.webp`;
    }
    rows.push({ key:keyOf(log), tx:receipt.hash, kind, tokenId:String(tokenId), name, quantity:String(quantity), amount, art });
  }
  return rows;
}

export function puranaMessage(row) {
  const [color, headline] = {
    mint:[0x31d6a3,'🌱 New Supporter series'], sale:[0xffc34c,'✨ Supporter sale'], resale:[0x9f94ff,'🪶 Collector resale'],
  }[row.kind];
  const url = 'https://thejollylama.github.io/DecentCanopy/?' + new URLSearchParams({
    canopy:'creators',view:'1',entity:`supporter-edition:8453:${NFT}:${row.tokenId}`,focus:'1',details:'1',
  });
  const action = row.kind === 'mint' ? 'minted' : 'sold';
  return {
    allowedMentions:{parse:[]},
    embeds:[{ color, url,
      title:`${headline} · #${row.tokenId}`,
      description:`**${escapeMarkdown(row.name.slice(0,100))}** · ${row.quantity} ${action}${row.amount ? ` for ${row.amount}` : ''}\n` +
        `[View edition & check offers in Canopy](${url}) · [Base receipt](https://basescan.org/tx/${row.tx})`,
      ...(row.art ? {thumbnail:{url:row.art}} : {}), footer:{text:row.key} }],
  };
}

// `to` is null for #themessagebox, or the name of one DecentAgency text channel (decorative prefixes allowed).
async function destination(client, to) {
  const box = await client.channels.fetch(COMMUNITY_CHANNEL_ID);
  if (box?.guild?.id !== COMMUNITY_GUILD_ID) throw Error('Unverified DecentAgency server');
  let channel = box;
  if (to) {
    const matches = [...(await box.guild.channels.fetch()).values()].filter(c =>
      c?.type === ChannelType.GuildText && c.name.toLowerCase().replace(/^[^a-z0-9]+/,'') === to);
    if (matches.length !== 1) throw Error(`Expected one DecentAgency ${to} channel`);
    channel = matches[0];
  }
  if (channel.guild.id !== COMMUNITY_GUILD_ID || !channel.isTextBased() || typeof channel.send !== 'function') {
    throw Error('Invalid Purana destination');
  }
  const permissions = channel.permissionsFor(client.user);
  for (const name of ['ViewChannel','ReadMessageHistory','SendMessages','EmbedLinks']) {
    if (!permissions?.has(PermissionFlagsBits[name])) throw Error(`Purana requires ${name}`);
  }
  return channel;
}

export function puranaCheckpoint(value) {
  const marker = key => /^purana:8453:0x[a-f0-9]{64}:\d+$/i.test(key);
  const note = key => /^purana:announce:[a-z0-9-]{1,64}$/.test(key);
  if (value?.version !== 1 || !Number.isSafeInteger(value.through) || value.through < 1 || !hash(value.hash) ||
      !Array.isArray(value.sent) || !value.sent.every(marker) ||
      !Array.isArray(value.announced) || !value.announced.every(slug) || (value.pending !== null &&
        (!(marker(value.pending?.key) || note(value.pending?.key)) || !/^\d{17,20}$/.test(value.pending.channel) ||
          !(value.pending.to === null || slug(value.pending.to))))) {
    throw Error('Invalid Purana checkpoint');
  }
  return value;
}

export function createPurana({provider,store,getClient,canAnnounce,creators,announcements = ANNOUNCEMENTS,now = Date.now}) {
  let state, savedThrough, running = false;
  const notes = puranaAnnouncements(announcements), skipped = new Set();
  async function save(next) {
    const uri = await store.save(puranaCheckpoint(next));
    if (!uri?.startsWith('ipfs://')) throw Error('Purana checkpoint not confirmed');
    state = next;
    savedThrough = state.through;
  }
  async function tick() {
    const client = getClient();
    if (running || !client?.isReady() || !canAnnounce()) return;
    running = true;
    try {
      if ((await provider.getNetwork()).chainId !== 8453n) throw Error('Purana requires Base');
      const head = await provider.getBlockNumber();
      if (!state) {
        const restored = await store.restore();
        if (restored === null) {
          // Activation starts at the current tip. Never replay the entire market.
          return await save({version:1,through:head,hash:(await provider.getBlock(head)).hash,sent:[],announced:[],pending:null});
        }
        state = puranaCheckpoint(restored);
        savedThrough = state.through;
      }
      if ((await provider.getBlock(state.through))?.hash !== state.hash) throw Error('Purana checkpoint reorganized; review before resuming');
      if (state.pending) {
        const {key,to,channel} = state.pending;
        const dest = await destination(client,to);
        if (dest.id !== channel) throw Error('Purana destination changed during recovery');
        const messages = await dest.messages.fetch({limit:100});
        if (![...messages.values()].some(m => m.author.id === client.user.id && m.embeds.some(e => e.footer?.text === key))) {
          throw Error('Uncertain Purana delivery; check Discord before retrying');
        }
        const announced = key.startsWith('purana:announce:') ? [...state.announced,key.slice(16)] : state.announced;
        await save({...state,announced,sent:key.startsWith('purana:announce:') ? state.sent : [...state.sent,key],pending:null});
      }
      let count = 0;
      for (const note of notes) {
        if (state.announced.includes(note.id) || now() >= Date.parse(note.expires)) continue;
        if (count >= 5 || !canAnnounce() || !client.isReady()) return;
        let channel;
        try { channel = await destination(client,note.channel); } catch (error) {
          // A missing channel or permission skips only this note; Supporter mints and sales keep flowing.
          if (!skipped.has(note.id)) console.error(`[purana] Announcement ${note.id} waiting: ${error.message}`);
          skipped.add(note.id);
          continue;
        }
        await save({...state,pending:{key:`purana:announce:${note.id}`,channel:channel.id,to:note.channel}});
        const posted = await channel.send(puranaAnnouncement(note));
        if (!posted?.id || posted.channelId !== channel.id) throw Error('No matching Discord receipt');
        await save({...state,pending:null,announced:[...state.announced,note.id]});
        count++;
      }
      // A backlog (after a pause or restart) drains up to ten 1000-block windows per tick instead of one.
      for (let pass = 0; pass < CATCH_UP_WINDOWS; pass++) {
        const through = Math.min(head - 11,state.through + 1000);
        if (through <= state.through) return;
        const anchor = await provider.getBlock(through);
        const logs = await provider.getLogs({address:Object.keys(sources),topics:[Object.values(topics)],fromBlock:state.through+1,toBlock:through});
        const seen = new Set();
        for (const log of logs) {
          if (log.removed || topics[lower(log.address)] !== log.topics[0] || seen.has(log.transactionHash)) continue;
          seen.add(log.transactionHash);
          for (const row of await puranaEvents(provider,log,creators)) {
            if (state.sent.includes(row.key)) continue;
            if (count >= 5 || !canAnnounce() || !client.isReady()) return;
            const to = row.kind === 'mint' ? 'lobby' : null, channel = await destination(client,to);
            const message = puranaMessage(row);
            await save({...state,pending:{key:row.key,channel:channel.id,to}});
            const posted = await channel.send(message);
            if (!posted?.id || posted.channelId !== channel.id) throw Error('No matching Discord receipt');
            await save({...state,pending:null,sent:[...state.sent,row.key]});
            count++;
          }
        }
        if (!anchor || (await provider.getBlock(through))?.hash !== anchor.hash) throw Error('Base changed during Purana scan');
        const next = {version:1,through,hash:anchor.hash,sent:[],announced:state.announced,pending:null};
        if (state.sent.length || through - savedThrough >= 1800) await save(next);
        else state = next;
      }
    } finally { running = false; }
  }
  return {tick};
}
