const test = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const bot = createRequire(require.resolve('../discord-bot/package.json'));
const { Interface, Wallet, ZeroAddress, id } = bot('ethers');
const { ChannelType, MessagePayload } = bot('discord.js');
const Records = require('../vendor/decent-canopy/e9fceef0/scripts/creator-records.js');

const nft = '0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b';
const minter = '0x3e62ef3e204799ffd658b37b32ff8a359c0af4ad';
const market = '0x77a4d39e1926db9870de6172ab8079c2cfa68946';
const escrow = '0x31b07b83e99a9bdf379bf40225b8a80d3804c89d';
const usdc = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const buyer = '0x'+'ab'.repeat(20);
const abi = new Interface([
  'event CreatorProjectLinked(uint256 indexed tokenId,address indexed creator,bytes32 indexed projectHash)',
  'event CreatorEditionMinted(uint256 indexed tokenId,address indexed creator,address indexed to,uint256 amount)',
  'event TokenRegistered(uint256 indexed tokenId,address indexed creator,uint256 maxSupply,uint8 kind,string uri)',
  'event TransferSingle(address indexed operator,address indexed from,address indexed to,uint256 id,uint256 value)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,address indexed seller,uint256 quantity,address payToken,uint256 totalPaid)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,uint256 quantity,address indexed payToken,uint256 totalPaid)',
  'function uri(uint256) view returns(string)', 'function productCreator(uint256) view returns(address)',
  'function productProject(uint256) view returns(bytes32)', 'function creatorSource(address) view returns(address)',
  'function getListing(uint256) view returns(tuple(address,address,address,uint256,address,uint256,uint256,uint16,uint16,bool))',
  'function listings(uint256) view returns(address,uint256,uint256,address,uint256,uint256,bool,string)',
]);

async function fixture(options = {announcements:[]}) {
  const { createPurana } = await import('../discord-bot/purana.js');
  const signer = Wallet.createRandom(), wallet = signer.address.toLowerCase();
  const project = id(`decent-project:${wallet}:rain`), updatedAt = '2026-12-01T00:00:00.000Z';
  const record = Records.validate({format:'decentcanopy-creator',version:2,consent:true,wallet,name:'Maker',
    projects:[{key:'rain',name:'Rain gardens',status:'active'}], revision:1,previousCid:null,updatedAt,journey:[],funding:[]});
  const message = Records.message(record), entry = {record,message,signature:await signer.signMessage(message),
    publishedAt:updatedAt,cid:'baf'+'a'.repeat(50)};
  const state = {head:90,block:91,logs:[],sent:[],saved:null,entry};
  function emit(address,name,values) {
    state.logs.push({address,index:state.logs.length,blockNumber:state.block,blockHash:id(String(state.block)),transactionHash:id('tx'),
      ...abi.encodeEventLog(abi.getEvent(name),values)});
  }
  state.mint = () => {
    emit(nft,'TokenRegistered',[90,minter,10,0,'ipfs://example']);
    emit(minter,'CreatorProjectLinked',[90,wallet,project]);
    for (const [to,n] of [[wallet,9],[buyer,1]]) {
      emit(nft,'TransferSingle',[minter,ZeroAddress,to,90,n]);
      emit(minter,'CreatorEditionMinted',[90,wallet,to,n]);
    }
  };
  state.sale = (resale=false) => {
    emit(market,'Purchased(uint256,address,address,uint256,address,uint256)',[resale?8:7,buyer,resale?buyer:wallet,2,usdc,4000000]);
    emit(nft,'TransferSingle',[market,market,buyer,90,2]);
  };
  state.official = () => {
    emit(escrow,'Purchased(uint256,address,uint256,address,uint256)',[1,buyer,1,usdc,10000000]);
    emit(nft,'TransferSingle',[escrow,escrow,buyer,79,1]);
  };
  const provider = {
    getNetwork:async()=>({chainId:8453n}),getBlockNumber:async()=>state.head,
    getBlock:async n=>({hash:id(String(n))}),
    getLogs:async f=>state.logs.filter(l=>l.blockNumber>f.fromBlock-1 && l.blockNumber<=f.toBlock &&
      f.address.includes(l.address) && f.topics[0].includes(l.topics[0])),
    getTransactionReceipt:async()=>({status:1,hash:id('tx'),blockNumber:state.block,blockHash:id(String(state.block)),logs:state.logs}),
    async call({data}) {
      const {name,args} = abi.parseTransaction({data});
      const result = {uri:['ipfs://example'],productCreator:[wallet],productProject:[project],creatorSource:[minter],
        getListing:[[args[0]===8n?buyer:wallet,wallet,nft,90,usdc,2000000,5,1000,500,true]],
        listings:[nft,79,0,usdc,10000000,0,false,'Supporter']};
      return abi.encodeFunctionResult(name,result[name]);
    },
  };
  const guild = {id:'943117480883265536',channels:{fetch:async()=>new Map([[lobby.id,lobby],[canopy.id,canopy]])}};
  const channel = (name,id) => ({guild,name,id,type:ChannelType.GuildText,isTextBased:()=>true,
    permissionsFor:()=>({has:()=>!state.denied}),messages:{fetch:async()=>state.sent.filter(m=>m.channelId===id)},
    async send(body) {
      assert.equal(state.saved.pending.channel,id);
      const sent = {...body,id:'123456789012345678',channelId:id,author:{id:'bot'},where:name};
      state.sent.push(sent);
      if (state.timeout) throw Error('timeout');
      return sent;
    }});
  const box = channel('themessagebox','943117480883265539'), lobby = channel('🦜・lobby','123456789012345679');
  const canopy = channel('🌱decentcanopy','123456789012345680');
  const client = {user:{id:'bot'},isReady:()=>true,channels:{fetch:async key=>key===box.id?box:null}};
  const store = {restore:async()=>structuredClone(state.saved),save:async next=>{
    if (state.noStorage) throw Error('storage offline');
    state.saved=structuredClone(next);return 'ipfs://receipt';
  }};
  state.restart = () => createPurana({getClient:()=>client,canAnnounce:()=>true,store,provider,
    creators:async()=>({index:{version:1,creators:[entry]}}),...options});
  state.bot=state.restart();
  await state.bot.tick();
  return state;
}

test('one gifted mint, primary sale, resale and official sale route to the correct channels after confirmations', async () => {
  const f=await fixture();
  f.mint();f.sale();f.sale(true);f.official();
  f.head=101;await f.bot.tick();assert.equal(f.sent.length,0);
  f.head=102;await Promise.all([f.bot.tick(),f.bot.tick()]);
  assert.deepEqual(f.sent.map(m=>m.where),['🦜・lobby','themessagebox','themessagebox','themessagebox']);
  const [mint,primary,resale,office] = f.sent.map(m=>m.embeds[0]);
  assert.match(mint.description,/Rain gardens.*10 minted/);
  assert.match(primary.description,/2 sold for 4\.0 USDC/);
  assert.match(resale.title,/resale/); assert.match(office.title,/#79/);
  assert.equal(new URL(mint.url).searchParams.get('entity'),`supporter-edition:8453:${nft}:90`);
  const payload = MessagePayload.create({client:{options:{jsonTransformer:value=>value}}},f.sent[0]).resolveBody();
  assert.deepEqual(payload.body.allowed_mentions.parse,[]);
  await f.restart().tick(); assert.equal(f.sent.length,4);
});

test('a backlog several thousand blocks deep is announced in one tick, not one 1000-block window per poll', async () => {
  const f=await fixture();f.block=3091;f.mint();f.head=3102;
  await f.bot.tick();
  assert.deepEqual(f.sent.map(m=>m.where),['🦜・lobby']);
  assert.equal(f.saved.through,3091);
});

test('failed storage or permission checks cannot send; a lost Discord acknowledgement recovers without a duplicate', async () => {
  const f=await fixture();f.mint();f.head=110;
  f.denied=true;await assert.rejects(f.bot.tick(),/ViewChannel/);
  f.denied=false;f.noStorage=true;await assert.rejects(f.bot.tick(),/storage offline/);
  assert.equal(f.sent.length,0);
  f.noStorage=false;f.timeout=true;await assert.rejects(f.bot.tick(),/timeout/);
  assert.equal(f.sent.length,1);assert.ok(f.saved.pending);
  await f.restart().tick();assert.equal(f.sent.length,1);assert.equal(f.saved.pending,null);
});

test('no history flood, fake project, missing delivery or reorganized checkpoint', async () => {
  const f=await fixture();f.sale();f.head=120;
  f.saved=null;await f.restart().tick();assert.equal(f.sent.length,0);
  f.logs.pop();await assert.rejects(f.bot.tick(),/delivery/);
  f.logs=[];f.mint();f.entry.signature='0x';await assert.rejects(f.bot.tick(),/signature/i);
  f.saved.hash=id('reorg');await assert.rejects(f.restart().tick(),/reorganized/);
  assert.equal(f.sent.length,0);
});

test('a one-time announcement posts once to its named channel; expired or unroutable notes never block Supporter posts', async t => {
  const note = {id:'brand-folders',channel:'decentcanopy',expires:'2027-01-08T00:00:00Z',title:'🎨 Brand folders',
    url:'https://decentagency.space/go/brand/',description:'Every creator has a branding folder.'};
  const options = {announcements:[{...note,id:'old-news',expires:'2026-12-01T00:00:00Z'},{...note,id:'elsewhere',channel:'nowhere'},note],
    now:()=>Date.parse('2027-01-01T12:00:00Z')};
  const errors = t.mock.method(console,'error',()=>{});
  const f=await fixture(options);assert.equal(f.sent.length,0);
  f.mint();f.head=110;await f.bot.tick();await f.bot.tick();
  assert.deepEqual(f.sent.map(m=>m.where),['🌱decentcanopy','🦜・lobby']);
  assert.equal(f.sent[0].embeds[0].footer.text,'purana:announce:brand-folders');
  assert.deepEqual(f.sent[0].allowedMentions.parse,[]);
  assert.deepEqual(f.saved.announced,['brand-folders']);
  assert.equal(errors.mock.callCount(),1);assert.match(errors.mock.calls[0].arguments[0],/elsewhere waiting/);
  await f.restart().tick();assert.equal(f.sent.length,2);
  const lost=await fixture(options);lost.timeout=true;
  await assert.rejects(lost.bot.tick(),/timeout/);assert.equal(lost.saved.pending.key,'purana:announce:brand-folders');
  await lost.restart().tick();assert.equal(lost.sent.length,1);assert.deepEqual(lost.saved.announced,['brand-folders']);
});
