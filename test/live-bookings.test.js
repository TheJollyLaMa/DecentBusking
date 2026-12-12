const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Wallet, Interface, id } = require('../discord-bot/node_modules/ethers');
const owner = Wallet.createRandom();
const performer = Wallet.createRandom();
const outsider = Wallet.createRandom();
const when = Date.parse('2026-10-22T12:00:00Z');
const txHash = '0x'+'ab'.repeat(32);
const otherHash = '0x'+'cd'.repeat(32);
const input = () => ({ performer:'jose.metagame.wtf', displayName:'Jose', discordHandle:'joseacabrerav',
 eventId:'friday-live-performance:2026-10-23', title:'Friday Live Performance', startUtc:'2026-10-24T01:00:00Z', endUtc:'2026-10-24T02:00:00Z',
 amountUnits:'20000000', mode:'phase0', termsVersion:'DRAFT v1 pending approval', termsHash:id('specific terms'), termsUri:'ipfs://bafyterms',
 reviewWindow:259200, cancellationWindow:172800, killFeeBps:2500, claimDeadline:'2026-11-24T02:00:00Z' });
const routerAbi = [
 'event FundFunded(bytes32 indexed fundId,address indexed asset,address indexed funder,uint256 amount)',
 'event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)',
];
async function fixture(options = {}) {
 const { createLiveBookings } = await import('../discord-bot/live-bookings.js');
 const shared = await import('../js/live-bookings.mjs');
 let stored, clock = when, receipt = null, head = 100;
 let schedule = { ready:true, events:[], weeklySchedule:{} };
 const provider = { getNetwork:async()=>({ chainId:8453n }), getTransactionReceipt:async()=>receipt,
   getBlockNumber:async()=>head, getLogs:async()=>[] };
 const cfg = { provider, ownerWallet:owner.address, now:()=>clock, ensResolver:{ resolveName:async()=>({ name:'jose.metagame.wtf',address:performer.address }) },
   restore:async()=>stored, save:async next=>{ stored=structuredClone(next); return 'ipfs://bafycheckpoint'; },
   getSchedule:async()=>schedule, saveSchedule:async next=>{ schedule={ ready:true,...next }; }, ...options };
 const service = createLiveBookings(cfg);
 async function exec(command) { return service.execute({ ...command, revision:(await service.getState()).revision }); }
 const create = (booking = input(), bookingId = 'live:jose:2026-10-23') => exec({ action:'create',id:bookingId,booking });
 const ack = async()=>{
   const b=(await service.getState()).bookings[0];
   return exec({ action:'acknowledge',id:b.id,stewardApproved:true,performerSignature:await performer.signMessage(shared.liveAcknowledgement(b)) });
 };
 function funding(hash=txHash, overrides={}) {
   const iface=new Interface(routerAbi);
   const log=iface.encodeEventLog('FundFunded',[id(shared.LIVE_FUND),shared.LIVE_USDC,owner.address,20000000]);
   receipt={ status:1,to:shared.LIVE_ROUTER,blockNumber:99,logs:[{...log,address:shared.LIVE_ROUTER}],hash,...overrides };
 }
 return { service, exec, create, ack, funding, provider, cfg, shared, stored:()=>stored, schedule:()=>schedule,
   time:value=>{clock=value;}, receipt:value=>{receipt=value;}, head:value=>{head=value;} };
}
test('escrow cursor-only scans save hourly instead of pinning a checkpoint per scan (#499)', async()=>{
 let saves=0;
 const f=await fixture({escrowAddress:'0x'+'ef'.repeat(20),escrowStartBlock:100,
   save:async()=>{ saves++; return 'ipfs://bafycheckpoint'; }});
 f.head(110); await f.service.getState(); assert.equal(saves,1,'first scan records the cursor');
 for (const head of [111,112,113]) { f.head(head); await f.service.getState(); }
 assert.equal(saves,1,'cursor-only advances stay in memory');
 assert.equal((await f.service.getState()).revision,0);
 f.time(when+60*60*1000); f.head(114); await f.service.getState();
 assert.equal(saves,2,'an hour later the cursor is saved again');
 await f.create(); assert.equal(saves,3,'booking changes always save at once');
});
test('actual allocated completion gates new decisions without changing fee or original financial clocks', async()=>{
  let completion={known:true,pending:true,actualEndedAt:null};
  const f=await fixture({getBroadcastCompletion:()=>completion});
  const result=await f.create(); await f.ack(); f.funding();
  const b=result.bookings[0];
  await f.exec({action:'transaction',id:b.id,txAction:'funding',txHash});
  f.time(Date.parse(b.endUtc)+1000);
  const command={action:'decision',id:b.id,payoutBps:10000,reason:'Full agreed fee',reportUri:'ipfs://bafyreport',
   reportHash:id('truthful report'),remainderDisposition:'No remainder'};
  await assert.rejects(f.exec(command),/Actual broadcast completion/);
  const before=(await f.service.getState()).bookings[0];
  assert.equal(before.amountUnits,b.amountUnits);
  assert.equal(before.endUtc,b.endUtc);
  assert.equal(before.claimDeadline,b.claimDeadline);
  assert.equal(before.broadcastCompletion.pending,true);
  completion={known:true,pending:false,actualEndedAt:Date.parse(b.endUtc)+1000,endReason:'producer-finished'};
  const after=await f.exec(command);
  assert.equal(after.bookings[0].approvedUnits,b.amountUnits);
  assert.equal(f.stored().bookings[0].broadcastCompletion,undefined,'live metadata never rewrites the signed booking journal');
});
test('priority follow-up reuses real invitations with verified eligibility, immutable original terms and duplicate protection', async () => {
  const f = await fixture({ getBroadcastCompletion: () => ({ known: true, pending: false,
    actualEndedAt: when - 1000, priorityFollowup: true }) });
  const original = (await f.create()).bookings[0];
  const future = { ...input(), priorityFor: original.id, eventId: 'friday-live-performance:2026-10-30',
    startUtc: '2026-10-31T01:00:00Z', endUtc: '2026-10-31T02:00:00Z' };
  await assert.rejects(f.create({ ...future, performer: outsider.address }, 'priority:wrong-wallet'), /verified priority follow-up/);
  let result = await f.create(future, 'priority:next-week');
  assert.equal(result.bookings[0].priorityInvitation.state, 'prepared');
  const next = result.bookings[1];
  assert.equal(next.status, 'draft');
  assert.equal(next.acknowledged, false);
  await assert.rejects(f.create(future, 'priority:duplicate-retry'), /already prepared/);
  result = await f.exec({ action: 'acknowledge', id: next.id, stewardApproved: true,
    performerSignature: await performer.signMessage(f.shared.liveAcknowledgement(next)) });
  assert.equal(result.bookings[0].priorityInvitation.state, 'accepted');
  assert.equal(result.bookings[1].status, 'draft', 'acceptance is not funding');
  f.funding();
  result = await f.exec({ action: 'transaction', id: next.id, txAction: 'funding', txHash });
  assert.equal(result.bookings[0].priorityInvitation.state, 'funded');
  assert.equal(result.bookings[0].status, 'draft', 'funding the next invitation never pays or changes the original booking');
  assert.equal(result.bookings[0].amountUnits, original.amountUnits);
  assert.equal(result.bookings[0].startUtc, original.startUtc);
  assert.equal(result.bookings[0].claimDeadline, original.claimDeadline);
});

test('recording release projections are read-only and unavailable pipeline state is not persisted as success', async () => {
  let release = { known: false };
  const f = await fixture({ getRecordingRelease: () => release });
  const original = (await f.create()).bookings[0];
  assert.deepEqual(original.recordingRelease, { known: false });
  release = { known: true, state: 'minted', trackId: 'exact-recording', tokenId: '7' };
  assert.deepEqual((await f.service.getState()).bookings[0].recordingRelease, release);
  assert.equal(f.stored().bookings[0].recordingRelease, undefined);
  assert.equal(f.stored().bookings[0].status, 'draft');
});
test('ENS booking, immutable per-booking terms, duplicate occurrence and restart recovery',async()=>{
 const f=await fixture(); const result=await f.create();
 assert.equal(result.bookings[0].wallet,performer.address.toLowerCase());
 assert.equal(result.bookings[0].status,'draft');
 assert.equal(result.escrowConfigured,false);
 await assert.rejects(f.create(input(),'different-id'),/Occurrence already/);
 await assert.rejects(f.exec({action:'transaction',id:result.bookings[0].id,txAction:'funding',txHash}),/acknowledge/);
 await f.ack(); assert.ok((await f.service.getState()).bookings[0].acknowledged);
 const {createLiveBookings}=await import('../discord-bot/live-bookings.js');
 const restored=createLiveBookings({...f.cfg,restore:async()=>f.stored()});
 assert.deepEqual((await restored.getState()).bookings,(await f.service.getState()).bookings);
 await assert.rejects(f.service.execute({action:'cancel',id:result.bookings[0].id,revision:0,reason:'x',confirm:true}),/Stale/);
});
test('stale create rebases against current state while preserving duplicate occurrence protection',async()=>{
 const f=await fixture();
 await f.create();
 const second={...input(),eventId:'friday-live-performance:2026-10-30',
  startUtc:'2026-10-31T01:00:00Z',endUtc:'2026-10-31T01:20:00Z'};
 const rebased=await f.service.execute({action:'create',id:'live:jose:2026-10-30',booking:second,revision:0});
 assert.equal(rebased.bookings.length,2);
 assert.equal(rebased.bookings[1].eventId,second.eventId);
 await assert.rejects(f.service.execute({action:'create',id:'live:jose:duplicate',booking:second,revision:0}),/Occurrence already has a booking/);
 const overlapping={...second,eventId:'friday-live-performance-2110:2026-10-30',startUtc:'2026-10-31T01:10:00Z',endUtc:'2026-10-31T01:30:00Z'};
 await assert.rejects(f.service.execute({action:'create',id:'live:jose:overlap',booking:overlapping,revision:0}),/overlaps another booking/);
 const backToBack={...second,eventId:'friday-live-performance-2120:2026-10-30',startUtc:'2026-10-31T01:20:00Z',endUtc:'2026-10-31T01:40:00Z'};
 const both=await f.service.execute({action:'create',id:'live:jose:second-slot',booking:backToBack,revision:0});
 assert.deepEqual(both.bookings.slice(1).map(b=>b.eventId),[second.eventId,backToBack.eventId]);
 await assert.rejects(f.service.execute({action:'cancel',id:rebased.bookings[1].id,revision:0,reason:'x',confirm:true}),/Stale/);
});
test('invalid ENS/slot/series/policy/terms and undeployed escrow fail closed',async()=>{
 const f=await fixture();
 for(const change of [{eventId:'friday-live-performance'},{eventId:'friday-live-performance:2026-10-24'},{amountUnits:'0'},
   {killFeeBps:10001},{reviewWindow:0},{termsHash:'fake'},{termsUri:'javascript:bad'},{mode:'phase1'}]) {
   await assert.rejects(f.create({...input(),...change}));
 }
 const noEns=await fixture({ensResolver:{resolveName:async()=>({address:null})}});
 await assert.rejects(noEns.create(),/could not be resolved/);
});
test('performer acknowledgement must be signed by performer, not owner/outsider',async()=>{
 const f=await fixture(); await f.create(); const b=(await f.service.getState()).bookings[0];
 await assert.rejects(f.exec({action:'acknowledge',id:b.id,stewardApproved:true,performerSignature:await outsider.signMessage(f.shared.liveAcknowledgement(b))}),/mismatch/);
 await assert.rejects(f.exec({action:'acknowledge',id:b.id,stewardApproved:false,performerSignature:await performer.signMessage(f.shared.liveAcknowledgement(b))}),/Steward/);
});
test('performer can accept only the invited wallet’s steward-approved immutable draft',async()=>{
 const f=await fixture({escrowAddress:'0x'+'ef'.repeat(20),escrowStartBlock:100});
 const draft=await f.create({...input(),mode:'phase1',stewardApproved:true},'live:jose:approved');
 const booking=draft.bookings[0];
 const signature=await performer.signMessage(f.shared.liveAcknowledgement(booking));
 await assert.rejects(f.service.acknowledgePerformer({id:booking.id,address:outsider.address,signature}),/invited performer wallet/);
 await assert.rejects(f.service.acknowledgePerformer({id:booking.id,address:performer.address,signature:await outsider.signMessage(f.shared.liveAcknowledgement(booking))}),/mismatch/);
 const accepted=await f.service.acknowledgePerformer({id:booking.id,address:performer.address,signature});
 assert.equal(accepted.bookings[0].acknowledged,true);
 assert.equal(accepted.bookings[0].acknowledgedAt,new Date(when).toISOString());
 assert.match(accepted.bookings[0].termsStatus,/awaiting escrow funding/);
 assert.equal(accepted.bookings[0].status,'draft');
 assert.equal(accepted.bookings[0].transactions.funding,undefined);
 assert.deepEqual(await f.service.acknowledgePerformer({id:booking.id,address:performer.address,signature}),accepted);
});
test('performer acceptance is unavailable until the steward explicitly approves the draft',async()=>{
 const f=await fixture({escrowAddress:'0x'+'ef'.repeat(20),escrowStartBlock:100});
 const draft=await f.create({...input(),mode:'phase1'});
 const b=draft.bookings[0];
 await assert.rejects(f.service.acknowledgePerformer({id:b.id,address:performer.address,
   signature:await performer.signMessage(f.shared.liveAcknowledgement(b))}),/steward has not approved/);
});
test('expired invitations reject direct and owner-relayed acceptance without changing the agreement',async()=>{
 for (const offset of [0, 1, 86400_000]) {
  const f=await fixture({escrowAddress:'0x'+'ef'.repeat(20),escrowStartBlock:100});
  const b=(await f.create({...input(),mode:'phase1',stewardApproved:true})).bookings[0];
  const signature=await performer.signMessage(f.shared.liveAcknowledgement(b));
  f.time(Date.parse(b.startUtc)+offset);
  await assert.rejects(f.service.acknowledgePerformer({id:b.id,address:performer.address,signature}),/expired/);
  await assert.rejects(f.exec({action:'acknowledge',id:b.id,stewardApproved:true,performerSignature:signature}),/expired/);
  const unchanged=(await f.service.getState()).bookings[0];
  assert.equal(unchanged.acknowledged,false);
  assert.equal(unchanged.termsHash,b.termsHash);
  assert.deepEqual(unchanged.transactions,{});
 }
});

test('confirmed funding submitted before start can still be reconciled after start',async()=>{
 const f=await fixture(); await f.create(); await f.ack(); f.funding();
 const b=(await f.service.getState()).bookings[0];
 f.time(Date.parse(b.startUtc)+1);
 const state=await f.exec({action:'transaction',id:b.id,txAction:'funding',txHash});
 assert.equal(state.bookings[0].status,'funded','expiry guards must not hide an already-mined deposit');
});

test('next Friday defaults use future New York time across date rollover and daylight saving',async()=>{
 const {nextFridayLiveStart}=await import('../js/live-performance-admin.mjs');
 const {newYorkInputToUtc}=await import('../js/radio-calendar.mjs');
 for (const [instant,expected] of [
  ['2026-10-24T08:21:00Z','2026-10-30T21:00'],
  ['2026-10-24T00:59:59Z','2026-10-23T21:00'],
  ['2026-10-24T01:00:00Z','2026-10-30T21:00'],
  ['2026-10-31T01:00:00Z','2026-11-06T21:00'],
 ]) {
  const value=nextFridayLiveStart(Date.parse(instant));
  assert.equal(value,expected);
  assert.ok(Date.parse(newYorkInputToUtc(value))>Date.parse(instant));
 }
 assert.equal(newYorkInputToUtc(nextFridayLiveStart(Date.parse('2026-10-31T01:00:00Z'))),'2026-11-07T02:00:00.000Z');
});

test('prefilled approved v2 terms match the immutable agreement file and still require per-booking approval',async()=>{
 const {readFileSync}=require('node:fs');
 const {keccak256}=require('../discord-bot/node_modules/ethers');
 const {LIVE_APPROVED_TERMS_V2}=await import('../js/live-bookings.mjs');
 assert.equal(LIVE_APPROVED_TERMS_V2.hash,keccak256(readFileSync(new URL('../docs/LIVE_PERFORMANCE_TERMS_V2.json',`file://${__filename}`))));
 assert.equal(LIVE_APPROVED_TERMS_V2.uri,'ipfs://bafkreidzxhbeub33romiprjlsjojgpitnwrqap52g6hpen3wowwhfi3zgq');
 const f=await fixture({escrowAddress:'0x'+'ef'.repeat(20),escrowStartBlock:100});
 const b=(await f.create({...input(),mode:'phase1',termsVersion:LIVE_APPROVED_TERMS_V2.version,
  termsUri:LIVE_APPROVED_TERMS_V2.uri,termsHash:LIVE_APPROVED_TERMS_V2.hash})).bookings[0];
 assert.equal(b.stewardApproved,false);
 await assert.rejects(f.service.acknowledgePerformer({id:b.id,address:performer.address,
  signature:await performer.signMessage(f.shared.liveAcknowledgement(b))}),/steward has not approved/);
});

test('expired invitation UI offers no signature or transaction controls and no fictional claim',async t=>{
 const {renderPerformerBookingInvite}=await import('../js/live-performance-profile.mjs');
 const {bookingGroup,claimState,liveBookingRows}=await import('../js/live-bookings.mjs');
 const b={...input(),id:'past',wallet:performer.address,mode:'phase1',status:'draft',stewardApproved:true};
 const now=Date.parse(b.startUtc);
 const original=global.document;
 t.after(()=>{ if(original===undefined) delete global.document; else global.document=original; });
 global.document={createElement:tag=>({tag,children:[],textContent:'',setAttribute(){},append(...children){this.children.push(...children);}})};
 const invite=renderPerformerBookingInvite({booking:b,wallet:b.wallet,serviceUrl:'https://worker.example',now});
 assert.equal(invite.children.some(node=>node.tag==='button'||node.tag==='input'),false);
 assert.match(invite.children[0].textContent,/new date and agreement/);
 assert.equal(bookingGroup(b,now),'completed');
 assert.match(liveBookingRows([b],{now}),/Invitation expired/);
 assert.equal(claimState(b,owner.address,b.wallet,now).enabled,false);
 assert.match(claimState(b,owner.address,b.wallet,now).label,/No confirmed escrow/);
 b.status='approved';
 assert.match(claimState(b,owner.address,b.wallet,Date.parse(b.claimDeadline)+1).label,/deadline passed/);
});
test('community schedule invite is scoped to the exact wallet and event occurrence',async()=>{
 const {performerBookingForOccurrence}=await import('../js/radio-schedule-ui.mjs');
 const booking={eventId:'friday-live-performance:2026-10-23',wallet:performer.address,mode:'phase1',status:'draft',cancelled:false};
 const bookings=[booking,{...booking,eventId:'friday-live-performance:2026-10-30'},
  {...booking,mode:'phase0'},{...booking,status:'funded'},{...booking,cancelled:true}];
 assert.equal(performerBookingForOccurrence(bookings,booking.eventId,performer.address.toUpperCase()),booking);
 assert.equal(performerBookingForOccurrence(bookings,booking.eventId,outsider.address),null);
 assert.equal(performerBookingForOccurrence(bookings,`${booking.eventId}-other`,performer.address),null);
 assert.equal(performerBookingForOccurrence(bookings,booking.eventId,''),null);
 assert.equal(performerBookingForOccurrence(null,booking.eventId,performer.address),null);
});
test('20-minute live offer requires the agreed fee and slot and signs its human-readable payout rule',async()=>{
 const f=await fixture({escrowAddress:'0x'+'ef'.repeat(20),escrowStartBlock:100});
 const offer={...input(),mode:'phase1',startUtc:'2026-10-24T01:00:00Z',endUtc:'2026-10-24T01:20:00Z',
   amountUnits:'20000000',airtimeMinutes:20,fullPayoutLiveMinutes:15,termsVersion:'LIVE PERFORMANCE v2'};
 const result=await f.create(offer,'live:jose:offer-v2');
 const booking=result.bookings[0];
 assert.equal(booking.airtimeMinutes,20);
 assert.equal(booking.fullPayoutLiveMinutes,15);
 assert.match(f.shared.liveAcknowledgement(booking),/full fee at 15 live-music minutes; below that, fee × verified live minutes ÷ 15/);
 const mismatchedSlot=await fixture();
 await assert.rejects(mismatchedSlot.create({...offer,endUtc:'2026-10-24T01:21:00Z'}),/current live-performance offer/);
 const mismatchedFee=await fixture();
 await assert.rejects(mismatchedFee.create({...offer,amountUnits:'21000000'}),/current live-performance offer/);
 const {livePerformancePayoutBps}=f.shared;
 assert.equal(livePerformancePayoutBps(0),0);
 assert.equal(livePerformancePayoutBps(7),4666);
 assert.equal(livePerformancePayoutBps(14),9333);
 assert.equal(livePerformancePayoutBps(15),10000);
 assert.equal(livePerformancePayoutBps(20),10000);
 assert.throws(()=>livePerformancePayoutBps(-1),/non-negative/);
});
test('20-minute offer calculates prorated payout from verified live minutes server-side',async()=>{
 const f=await fixture();
 const draft=await f.create({...input(),mode:'phase0',startUtc:'2026-10-24T01:00:00Z',endUtc:'2026-10-24T01:20:00Z',
   amountUnits:'20000000',airtimeMinutes:20,fullPayoutLiveMinutes:15,termsVersion:'LIVE PERFORMANCE v2'},'live:jose:prorated');
 const booking=draft.bookings[0];
 await f.ack();
 f.funding();
 await f.exec({action:'transaction',id:booking.id,txAction:'funding',txHash});
 f.time(Date.parse(booking.endUtc)+1000);
 const decision={action:'decision',id:booking.id,reason:'Seven verified live minutes',
   reportUri:'ipfs://bafyreport',reportHash:idHash('report'),
   remainderDisposition:'Return the unused amount to the funder'};
 await assert.rejects(f.exec({...decision,liveMusicMinutes:21}),/verified live-music minutes/);
 const result=await f.exec({...decision,liveMusicMinutes:7});
 const updated=result.bookings[0];
 assert.equal(updated.decision.liveMusicMinutes,7);
 assert.equal(updated.decision.payoutBps,4666);
 assert.equal(updated.approvedUnits,'9332000');
 assert.equal(updated.remainderUnits,'10668000');
});
const pilotInput = () => ({
 ...input(), mode:'phase1', termsVersion:'LIVE PERFORMANCE PILOT v1', payoutPolicy:'pilot-guaranteed-v1',
 airtimeMinutes:20, endUtc:'2026-10-24T01:20:00Z', reviewWindow:86400, cancellationWindow:28800,
 killFeeBps:10000, claimDeadline:'2026-10-28T01:20:00Z', discordHandle:'',
 additionalOffer:'Four $10 prep tasks, paid separately; one supporter gift for participation, not contingent on technical success.',
});
test('producer-delayed decline and shortened set retain full guarantee and the original review/claim clocks',async()=>{
 for(const endReason of ['declined','producer-finished']) {
  let completion={known:true,pending:true,actualEndedAt:null};
  const f=await fixture({escrowAddress:owner.address,escrowStartBlock:100,getBroadcastCompletion:()=>completion});
  await f.create(pilotInput(),`live:delayed-${endReason}`); await f.ack();
  const snapshot=structuredClone(f.stored()), b=snapshot.bookings[0];
  b.status='funded';
  const original={startUtc:b.startUtc,endUtc:b.endUtc,amountUnits:b.amountUnits,
   reviewWindow:b.reviewWindow,claimDeadline:b.claimDeadline,termsHash:b.termsHash};
  const {createLiveBookings}=await import('../discord-bot/live-bookings.js');
  const service=createLiveBookings({...f.cfg,restore:async()=>snapshot});
  const decision={action:'decision',id:b.id,revision:snapshot.revision,payoutBps:10000,
   verifiedSeconds:endReason==='declined'?0:600,verifiedStart:endReason!=='declined',
   reason:'Producer delay; guaranteed cash unchanged',reportUri:'ipfs://delayreport',remainderDisposition:'None'};
  f.time(Date.parse(b.endUtc)+15*60000);
  await assert.rejects(service.execute(decision),/Actual broadcast completion/);
  const {claimState}=await import('../js/live-bookings.mjs');
  assert.equal(claimState({...b,broadcastCompletion:completion},owner.address,b.wallet,
   Date.parse(b.endUtc)+b.reviewWindow*1000).enabled,true,'original contract claim is never extended or forfeited');
  completion={known:true,pending:false,actualEndedAt:Date.parse(b.endUtc)+15*60000,endReason,
   priorityFollowup:endReason!=='declined'};
  await assert.rejects(service.execute({...decision,payoutBps:0}),/guarantees the full fee/);
  const paid=(await service.execute(decision)).bookings[0];
  assert.equal(paid.approvedUnits,'20000000');
  assert.equal(paid.remainderUnits,'0');
  assert.notEqual(paid.cancelled,true);
  assert.deepEqual(Object.fromEntries(Object.keys(original).map(key=>[key,paid[key]])),original);
  assert.equal(f.stored().bookings[0].broadcastCompletion,undefined);
 }
});
test('pilot rehearsal has all ten rungs, exact 75% completion and no invented start',async()=>{
 const {liveRehearsalPayoutBps}=await import('../js/live-bookings.mjs');
 assert.equal(liveRehearsalPayoutBps(0,1200,false),0);
 for (let step=0;step<10;step++) assert.equal(liveRehearsalPayoutBps(step*100,1200,true),(step+1)*1000);
 assert.equal(liveRehearsalPayoutBps(799,1200,true),8000);
 assert.equal(liveRehearsalPayoutBps(800,1200,true),9000);
 assert.equal(liveRehearsalPayoutBps(899,1200,true),9000);
 assert.equal(liveRehearsalPayoutBps(900,1200,true),10000);
 assert.equal(liveRehearsalPayoutBps(1200,1200,true),10000);
 for(const duration of [660,1200,1800,3540]) {
  for(let step=1;step<=9;step++) {
   const threshold=Math.ceil(duration*step/12);
   assert.equal(liveRehearsalPayoutBps(threshold-1,duration,true),step*1000);
   assert.equal(liveRehearsalPayoutBps(threshold,duration,true),(step+1)*1000);
  }
 }
 for(const args of [[1,1200,false],[-1,1200,true],[1201,1200,true],[1.5,1200,true],[0,0,true],[0,1200,undefined],[null,1200,true],['0',1200,true]]) {
  assert.throws(()=>liveRehearsalPayoutBps(...args),/verified start/);
 }
});
test('new pilot companion draft binds the revised conditional gift without weakening guaranteed cash or old signatures',async()=>{
 const f=await fixture({escrowAddress:owner.address,escrowStartBlock:100});
 const offer=f.shared.LIVE_PILOT_COMPANION_OFFER;
 assert.ok(offer.length<=1000);
 assert.match(offer,/all four prep tasks/);
 assert.match(offer,/both passed T-60 and T-15 soundchecks/);
 assert.match(offer,/at least 75% verified website-radio slot coverage/);
 assert.match(offer,/\$20 pilot cash fee remains guaranteed/);
 const b=(await f.create({...pilotInput(),additionalOffer:offer},'live:success-gift')).bookings[0];
 assert.ok(f.shared.liveAcknowledgement(b).includes(offer));
 assert.notEqual(f.shared.liveAcknowledgement({...b,additionalOffer:pilotInput().additionalOffer}),f.shared.liveAcknowledgement(b));
});
test('pilot policy signs guarantee and companion offer without changing legacy agreements',async()=>{
 const f=await fixture({escrowAddress:owner.address,escrowStartBlock:100});
 const b=(await f.create(pilotInput(),'live:pilot')).bookings[0];
 assert.equal(b.payoutPolicy,'pilot-guaranteed-v1');
 assert.equal(b.fullPayoutLiveMinutes,undefined);
 assert.equal(b.additionalOffer,pilotInput().additionalOffer);
 assert.equal(b.stewardApproved,false);
 const text=f.shared.liveAcknowledgement(b);
 assert.match(text,/Guaranteed pilot fee: \$20.00 USDC/);
 assert.match(text,/every 100 verified seconds/);
 assert.match(text,/60 and 15 minutes/);
 assert.match(text,/Four \$10 prep tasks/);
 assert.doesNotMatch(text,/no live minutes earns \$0/);
 assert.notEqual(f.shared.liveAcknowledgement({...b,additionalOffer:'Different gift'}),text);
 await f.ack();
 assert.equal((await f.service.getState()).bookings[0].acknowledged,true);
 const rows=f.shared.liveBookingRows([{...b,additionalOffer:'<script>gift</script>'}]);
 assert.match(rows,/&lt;script&gt;/);
 assert.match(rows,/see confirmed funding status/);
 assert.match(f.shared.liveAcknowledgement({...input(),wallet:performer.address}),/agreement v1/);
});
test('pilot rejects incompatible legacy terms, policy, custody and contract parameters',async()=>{
 const f=await fixture({escrowAddress:owner.address,escrowStartBlock:100});
 const changes=[
  {payoutPolicy:'unknown'}, {payoutPolicy:undefined}, {termsVersion:'LIVE PERFORMANCE v2'},
  {termsHash:f.shared.LIVE_APPROVED_TERMS_V2.hash}, {termsUri:f.shared.LIVE_APPROVED_TERMS_V2.uri},
  {fullPayoutLiveMinutes:15},{mode:'phase0'},{amountUnits:'10000000'},{endUtc:'2026-10-24T01:21:00Z'},
  {airtimeMinutes:10},{airtimeMinutes:60},{reviewWindow:1},{cancellationWindow:0},
  {killFeeBps:5000},{claimDeadline:'2026-10-29T01:20:00Z'},{additionalOffer:'x'.repeat(1001)},
 ];
 for(const change of changes) await assert.rejects(f.create({...pilotInput(),...change},'live:bad-pilot'));
 const b=(await f.create({...pilotInput(),airtimeMinutes:30,endUtc:'2026-10-24T01:30:00Z',claimDeadline:'2026-10-28T01:30:00Z'},'live:30-minute-pilot')).bookings[0];
 assert.match(f.shared.liveAcknowledgement(b),/every 150 verified seconds/);
 assert.match(f.shared.liveAcknowledgement(b),/22.5 minutes/);
});
test('funded pilot pays full fee even with zero coverage or schedule cancellation, never before booked end',async()=>{
 for(const cancelled of [false,true]) {
  const f=await fixture({escrowAddress:owner.address,escrowStartBlock:100});
  await f.create(pilotInput(),'live:pilot'); await f.ack();
  const snapshot=structuredClone(f.stored());
  snapshot.bookings[0].status='funded';
  snapshot.bookings[0].cancelled=cancelled;
  const {createLiveBookings}=await import('../discord-bot/live-bookings.js');
  const service=createLiveBookings({...f.cfg,restore:async()=>snapshot});
  const b=snapshot.bookings[0];
  const decision={action:'decision',id:b.id,revision:snapshot.revision,payoutBps:10000,verifiedSeconds:0,verifiedStart:false,
   reason:'No verified audio; guarantee honored honestly',reportUri:'ipfs://pilotreport',remainderDisposition:'None'};
  f.time(Date.parse(b.endUtc)-1);
  await assert.rejects(service.execute(decision),/funded completed/);
  f.time(Date.parse(b.endUtc));
  await assert.rejects(service.execute({...decision,payoutBps:0}),/guarantees the full fee/);
  await assert.rejects(service.execute({...decision,verifiedSeconds:1}),/verified start/);
  const result=await service.execute(decision);
  const reviewed=result.bookings[0];
  assert.equal(reviewed.approvedUnits,'20000000');
  assert.equal(reviewed.remainderUnits,'0');
  assert.equal(reviewed.decision.rehearsalPayoutBps,0);
  assert.equal(reviewed.status,'funded');
  assert.match(reviewed.financialStatus,/not yet confirmed/);
  assert.match(f.shared.liveBookingRows([reviewed]),/0 verified seconds, 0% simulated/);
  f.time(Date.parse(b.endUtc)+86400000);
  await assert.rejects(service.execute({...decision,revision:result.revision}),/Review window ended/);
 }
});
test('pending, reverted, insufficient confirmation, successful funding and payout evidence',async()=>{
 const f=await fixture(); await f.create(); await f.ack();
 const id=(await f.service.getState()).bookings[0].id;
 const submit=hash=>f.exec({action:'transaction',id,txAction:'funding',txHash:hash});
 assert.equal((await submit(txHash)).bookings[0].status,'funding pending');
 f.funding(txHash,{status:0}); assert.equal((await submit(txHash)).bookings[0].status,'failed');
 f.funding(txHash,{blockNumber:100}); assert.equal((await submit(txHash)).bookings[0].status,'funding pending');
 f.funding(); assert.equal((await submit(txHash)).bookings[0].status,'funded');
 assert.equal((await submit(txHash)).bookings[0].status,'funded');
 await assert.rejects(submit(otherHash),/already confirmed/);
 f.time(Date.parse('2026-10-24T02:01:00Z'));
 await f.exec({action:'decision',id,payoutBps:5000,reason:'Shortened set',reportUri:'ipfs://bafyreport',reportHash:idHash('report'),remainderDisposition:'Remaining 10 USDC earmarked for future shows'});
 const b=(await f.service.getState()).bookings[0];
 assert.equal(b.approvedUnits,'10000000'); assert.equal(b.status,'funded');
 const iface=new Interface(routerAbi);
 const log=iface.encodeEventLog('PayrollPaid',[idHash(f.shared.LIVE_FUND),f.shared.LIVE_USDC,performer.address,10000000,idHash(f.shared.workReference(b)),idHash('repo'),idHash('jose'),'ipfs://bafyreport',b.termsHash]);
 f.receipt({status:1,to:f.shared.LIVE_ROUTER,blockNumber:99,logs:[{...log,address:f.shared.LIVE_ROUTER}]});
 const paid=await f.exec({action:'transaction',id,txAction:'payout',txHash:otherHash});
 assert.equal(paid.bookings[0].status,'paid'); assert.equal(paid.bookings[0].paidUnits,'10000000');
});
function idHash(s){ return id(s); }
test('wrong asset, amount, target, recipient, and stale funding evidence never mark funded',async()=>{
 const f=await fixture(); await f.create(); await f.ack(); const b=(await f.service.getState()).bookings[0];
 for(const overrides of [{to:outsider.address},{logs:[]}]) {
   f.funding(txHash,overrides);
   await assert.rejects(f.exec({action:'transaction',id:b.id,txAction:'funding',txHash}));
   assert.equal((await f.service.getState()).bookings[0].status,'draft');
 }
});
test('required reports, reason/remainder, review timing, and duplicate confirmations',async()=>{
 const f=await fixture(); await f.create(); await f.ack(); f.funding(); const b=(await f.service.getState()).bookings[0];
 await f.exec({action:'transaction',id:b.id,txAction:'funding',txHash});
 const decision={action:'decision',id:b.id,payoutBps:0,reason:'No show',reportUri:'ipfs://bafyreport',reportHash:idHash('report'),remainderDisposition:'Retained earmarked in fund'};
 await assert.rejects(f.exec(decision),/completed show/);
 f.time(Date.parse('2026-10-24T02:01:00Z'));
 for(const change of [{reason:''},{reportUri:''},{remainderDisposition:''},{payoutBps:10001}]) await assert.rejects(f.exec({...decision,...change}));
 const result=await f.exec(decision); assert.equal(result.bookings[0].approvedUnits,'0'); assert.equal(result.bookings[0].remainderUnits,'20000000');
});
test('dated occurrence links artist; cancellation persists reason and only cancels that Friday',async()=>{
 const f=await fixture(); const result=await f.create(); const b=result.bookings[0];
 await f.exec({action:'schedule',id:b.id}); assert.match(f.schedule().events[0].title,/Jose/);
 await assert.rejects(f.exec({action:'cancel',id:b.id,reason:'Unavailable'}),/confirmation/);
 const cancelled=await f.exec({action:'cancel',id:b.id,reason:'Artist unavailable',confirm:true});
 assert.equal(cancelled.bookings[0].scheduleStatus,'synced'); assert.equal(f.schedule().events[0].status,'cancelled');
 assert.equal(f.schedule().events[0].id,'friday-live-performance:2026-10-23');
 const { defaultRadioSchedule, resolveRadioEvent }=await import('../js/radio-schedule.mjs');
 assert.ok(defaultRadioSchedule().some(e=>e.id==='friday-live-performance'));
 assert.match(cancelled.bookings[0].financialStatus,/No confirmed deposit/);
});
test('schedule failure persists separate financial/schedule state and supports safe retry',async()=>{
 let fail=true;
 const f=await fixture({saveSchedule:async()=>{if(fail)throw Error('checkpoint offline');}});
 await f.create(); const b=(await f.service.getState()).bookings[0];
 const cancelled=await f.exec({action:'cancel',id:b.id,reason:'Public reason',confirm:true});
 assert.equal(cancelled.bookings[0].scheduleStatus,'failed'); assert.ok(cancelled.bookings[0].cancelled);
 fail=false; assert.equal((await f.exec({action:'schedule',id:b.id})).bookings[0].scheduleStatus,'synced');
});
test('resyncing a live booking preserves its calendar announcement preference',async()=>{
const f=await fixture();
await f.create(); const b=(await f.service.getState()).bookings[0];
await f.exec({action:'schedule',id:b.id});
Object.assign(f.schedule().events[0],{announce:false,announceLeadMinutes:1440});
await f.exec({action:'schedule',id:b.id});
assert.equal(f.schedule().events[0].announce,false);
assert.equal(f.schedule().events[0].announceLeadMinutes,1440);
});
test('failed checkpoint never publishes an undurable booking',async()=>{
 const f=await fixture({save:async()=>{throw Error('durability unavailable');}});
 await assert.rejects(f.create(),/durability/);
 assert.equal((await f.service.getState()).bookings.length,0);
});
test('claim UI and receipt states are gated, performer-only, no double receipt',async()=>{
 const {claimState,liveBookingRows}=await import('../js/live-bookings.mjs');
 const {liveReceiptEntry}=await import('../js/live-performance-profile.mjs');
 const b={...input(),id:'a',wallet:performer.address.toLowerCase(),status:'funded',mode:'phase1',transactions:{},paidUnits:'0'};
 assert.equal(claimState(b,'',b.wallet,when).enabled,false);
 assert.equal(claimState(b,owner.address,outsider.address,when).enabled,false);
 assert.equal(claimState(b,owner.address,b.wallet,Date.parse(b.endUtc)+b.reviewWindow*1000).enabled,true);
 b.status='approved'; assert.equal(claimState(b,owner.address,b.wallet,when).enabled,true);
 b.status='paid'; assert.equal(claimState(b,owner.address,b.wallet,when).enabled,false);
 b.paidUnits='20000000'; b.transactions.PerformancePaid={hash:txHash,blockNumber:99};
 assert.equal(liveReceiptEntry([b],b.wallet).units,20000000n);
 assert.match(liveBookingRows([{...b,displayName:'<script>',reason:'<bad>'}]),/&lt;script&gt;/);
});
test('configured escrow indexes confirmed events behind capability gate with exact partial refund accounting',async()=>{
 const {LIVE_ESCROW_ABI}=await import('../js/live-bookings.mjs');
 const iface=new Interface(LIVE_ESCROW_ABI);
 const f=await fixture({escrowAddress:owner.address,escrowStartBlock:1});
 await f.create({...input(),mode:'phase1'}); const b=(await f.service.getState()).bookings[0];
 const make=(name,args,index)=>({ ...iface.encodeEventLog(name,args),address:owner.address,blockNumber:101,index,transactionHash:txHash });
 const views=new Interface(['function bookings(bytes32) view returns ((address performer,address funder,uint256 amount,uint256 payoutAmount,uint64 showStart,uint64 showEnd,uint64 claimDeadline,uint32 reviewWindow,uint32 cancellationWindow,uint16 killFeeBps,bytes32 termsHash,uint8 status))']);
 f.provider.call=async()=>views.encodeFunctionResult('bookings',[[performer.address,owner.address,20000000,10000000,Date.parse(b.startUtc)/1000,Date.parse(b.endUtc)/1000,Date.parse(b.claimDeadline)/1000,b.reviewWindow,b.cancellationWindow,b.killFeeBps,b.termsHash,3]]);
 f.head(103);
 f.provider.getLogs=async()=>[
   make('BookingFunded',[id(b.id),performer.address,owner.address,20000000,b.termsHash,b.termsUri],0),
   make('PerformanceApproved',[id(b.id),5000,10000000,10000000,'ipfs://report',b.termsHash],1),
   make('BookingRefunded',[id(b.id),owner.address,10000000,'ipfs://report',b.termsHash],2),
   make('PerformancePaid',[id(b.id),performer.address,10000000,b.termsHash],3),
 ];
 const indexed=await f.service.getState();
 assert.equal(indexed.bookings[0].status,'paid'); assert.equal(indexed.bookings[0].refundUnits,'10000000');
 assert.equal(indexed.bookings[0].paidUnits,'10000000');
 assert.equal((await f.service.getState()).bookings[0].refundUnits,'10000000');
});
test('worker API enforces owner signatures, origin, signed command integrity and exposes honest funds rows',async()=>{
 const {createWorkerRequestHandler}=await import('../discord-bot/ipfs-worker.js');
 const {liveAuthorization,LIVE_FUND}=await import('../js/live-bookings.mjs');
 const f=await fixture();
 const handler=createWorkerRequestHandler({allowedOrigins:['https://decentbusking.org'],ownerWallet:owner.address,now:()=>when,liveBookings:f.service,
   getFunds:async()=>({ready:true,funds:{[LIVE_FUND]:{slug:LIVE_FUND}}})});
 const server=http.createServer(handler); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url=`http://127.0.0.1:${server.address().port}`;
 try {
   const body={address:owner.address,origin:'https://decentbusking.org',issuedAt:new Date(when).toISOString(),command:{action:'create',revision:0,id:'new-booking',booking:{...input(),stewardApproved:true}}};
   body.signature=await owner.signMessage(liveAuthorization(body));
   const post=b=>fetch(url+'/api/live-bookings',{method:'POST',headers:{'content-type':'application/json',origin:body.origin},body:JSON.stringify(b)});
   const bad={...body,address:outsider.address}; bad.signature=await outsider.signMessage(liveAuthorization(bad));
   assert.equal((await post(bad)).status,400);
   const good=await post(body); assert.equal(good.status,200,JSON.stringify(await good.clone().json()));
   assert.equal((await post(body)).status,400);
   const draft=(await good.json()).bookings[0];
   const performerBody={id:draft.id,address:performer.address,signature:await performer.signMessage((await import('../js/live-bookings.mjs')).liveAcknowledgement(draft))};
   const accept=await fetch(url+'/api/live-bookings/acknowledge',{method:'POST',headers:{'content-type':'application/json',origin:body.origin},body:JSON.stringify(performerBody)});
   assert.equal(accept.status,200,JSON.stringify(await accept.clone().json()));
   assert.equal((await accept.json()).bookings[0].acknowledged,true);
   const funds=await (await fetch(url+'/api/funds')).json();
   assert.match(funds.funds[LIVE_FUND].description,/NOT escrowed/); assert.equal(funds.funds[LIVE_FUND].bookings.length,1);
 } finally {await new Promise(resolve=>server.close(resolve));}
});

test('Phase 0 cancelled booking has separate kill-fee decision, payout and confirmed recovery',async()=>{
 const f=await fixture(); await f.create(); await f.ack(); f.funding();
 const b=(await f.service.getState()).bookings[0];
 await f.exec({action:'transaction',id:b.id,txAction:'funding',txHash});
 await f.exec({action:'cancel',id:b.id,reason:'Platform cancelled',confirm:true});
 const decision={action:'decision',id:b.id,cancellation:true,payoutBps:2500,reason:'Agreed late kill fee',reportUri:'ipfs://bafyreport',reportHash:idHash('report'),remainderDisposition:'15 USDC returned to original funder'};
 await assert.rejects(f.exec({...decision,payoutBps:10000}),/kill-fee/);
 const d=await f.exec(decision); assert.equal(d.bookings[0].approvedUnits,'5000000');
 assert.equal(d.bookings[0].remainderUnits,'15000000');
 const iface=new Interface(['event FundRecovered(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount)']);
 const log=iface.encodeEventLog('FundRecovered',[id(f.shared.LIVE_FUND),f.shared.LIVE_USDC,owner.address,15000000]);
 f.receipt({status:1,to:f.shared.LIVE_ROUTER,blockNumber:99,logs:[{...log,address:f.shared.LIVE_ROUTER}]});
 const recovered=await f.exec({action:'transaction',id:b.id,txAction:'recovery',txHash:otherHash});
 assert.equal(recovered.bookings[0].refundUnits,'15000000');
 assert.match(recovered.bookings[0].financialStatus,/confirmed/);
});
test('non-confirming checkpoint return is not a successful save',async()=>{
 const f=await fixture({save:async()=>undefined});
 await assert.rejects(f.create(),/did not confirm/);
 assert.equal((await f.service.getState()).bookings.length,0);
});
test('Live performances earnings group renders proof and exact total with fake document',async()=>{
 const {buildEarningsReceipt}=await import('../js/creator-profile.mjs');
 const {liveReceiptEntry}=await import('../js/live-performance-profile.mjs');
 const b={...input(),wallet:performer.address,mode:'phase1',paidUnits:'20000000',transactions:{PerformancePaid:{hash:txHash,blockNumber:99}}};
 const entry=liveReceiptEntry([b],performer.address);
 const make=tag=>{ const el={tag,children:[],_text:'',append(...nodes){this.children.push(...nodes);}}; Object.defineProperty(el,'textContent',{get(){return this._text+this.children.map(c=>c.textContent||'').join('');},set(v){this._text=v;}});return el; };
 const find=(node,tag)=>[...(node.tag===tag?[node]:[]),...node.children.flatMap(child=>find(child,tag))];
 const receipt=buildEarningsReceipt(entry,{createElement:make});
 assert.equal(find(receipt,'a')[0].href,`https://basescan.org/tx/${txHash}`);
 assert.match(find(receipt,'tfoot')[0].textContent,/20\.00 USDC/);
 assert.match(find(receipt,'tbody')[0].textContent,/Live performances/);
});

test('at-start and in-progress cancellation suppress recurring live slot and preserve next Friday',async()=>{
 const {resolveActiveShow}=await import('../js/radio-schedule.mjs');
 for(const offset of [0,30*60*1000]) {
   const f=await fixture(); await f.create(); const b=(await f.service.getState()).bookings[0];
   await f.exec({action:'schedule',id:b.id});
   const instant=Date.parse(b.startUtc)+offset; f.time(instant);
   await f.exec({action:'cancel',id:b.id,reason:'Platform incident',confirm:true});
   assert.notEqual(resolveActiveShow({now:instant,livePerformanceEvents:f.schedule().events}).type,'live_performance');
   const nextFriday=resolveActiveShow({now:instant+7*86400000,livePerformanceEvents:f.schedule().events});
   assert.equal(nextFriday.type,'normal_rotation');
   assert.ok(nextFriday.unbookedLiveOccurrenceId);
   assert.equal(nextFriday.cancelledOccurrenceId,undefined);
   assert.equal(f.schedule().events[0].cancellationReason,'Platform incident');
 }
});

test('pilot Supporter success gift moves through the shared NFT escrow lot', async () => {
 const { pilotGiftToken, liveGiftEscrowView, liveGiftWorkLabel } = await import('../js/live-gift-escrow.mjs');
 const { LIVE_PILOT_POLICY, LIVE_PILOT_COMPANION_OFFER } = await import('../js/live-bookings.mjs');
 const { renderLiveGiftEscrow } = await import('../js/live-performance-admin.mjs');
 const b = { id:'friday-live-performance:2026-12-04:abc', wallet:'0xAbC0000000000000000000000000000000000001', payoutPolicy:LIVE_PILOT_POLICY,
  additionalOffer:LIVE_PILOT_COMPANION_OFFER, startUtc:'2026-12-05T01:00:00Z', endUtc:'2026-12-05T02:00:00Z' };
 assert.deepEqual(pilotGiftToken(b), { contract:'0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b', tokenId:'75', quantity:1n });
 assert.equal(pilotGiftToken({ ...b, gift:{ tokenId:'75' } }), null, 'asset bookings keep their own booking-escrow gift');
 assert.equal(pilotGiftToken({ ...b, payoutPolicy:'' }), null);
 assert.match(liveGiftWorkLabel(b, pilotGiftToken(b)), /^decentbusking:live-gift:friday-live-performance:2026-12-04:abc:0xabc0+1:0xe63e/);
 const before = Date.parse('2026-12-01T00:00:00Z'), after = Date.parse('2026-12-06T00:00:00Z'), closed = Date.parse('2026-12-20T00:00:00Z');
 const actions = (lot, now, booking = b) => liveGiftEscrowView({ b:booking, lot, now }).actions.map(([name]) => name);
 assert.deepEqual(actions({ held:0n, accepted:true }, before), ['giftEscrowDeposit']);
 assert.deepEqual(actions({ held:1n, accepted:true }, before), [], 'no release before the performance');
 assert.deepEqual(actions({ held:1n, accepted:true }, after), ['giftEscrowRelease']);
 assert.deepEqual(actions({ held:1n, accepted:true }, after, { ...b, cancelled:true }), [], 'canceled gifts wait for reclaim');
 assert.deepEqual(actions({ held:1n, accepted:true }, closed), ['giftEscrowReclaim']);
 assert.deepEqual(actions({ held:0n, accepted:true, released:true }, after), []);
 assert.deepEqual(actions({ held:0n, accepted:false }, before), [], 'non-allowlisted collections keep the wallet path');
 assert.deepEqual(actions({ error:'rpc down' }, before), [], 'unreadable escrow offers no actions');
 assert.match(renderLiveGiftEscrow(b, { held:1n, accepted:true }, after), /data-live-action="giftEscrowRelease"/);
 assert.equal(renderLiveGiftEscrow({ ...b, payoutPolicy:'' }, null, after), '');
});
