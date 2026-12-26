import test from 'node:test';
import assert from 'node:assert/strict';
import { Transaction, Wallet } from 'ethers';
import { createWorkerSigningCoordinator } from './worker-signing.js';
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
const key=new Wallet(`0x${'11'.repeat(32)}`);
function ambiguousLane(){
  const chain={clock:0,latest:7,pending:7,mined:new Set(),inPool:false,fail:true,nonceError:null,sent:[]};
  const provider={
    send:async(method,[,tag])=>{if(chain.nonceError)throw chain.nonceError;return `0x${(tag==='latest'?chain.latest:chain.pending).toString(16)}`;},
    getTransactionReceipt:async hash=>chain.mined.has(hash)?{status:1}:null,
    getTransaction:async()=>chain.inPool?{}:null,
  };
  const coordinator=createWorkerSigningCoordinator({enabled:true,now:()=>chain.clock,log:{warn(){}},makeWallet:()=>({
    address:key.address,
    signTransaction:tx=>key.signTransaction({chainId:8453,type:2,to:key.address,gasLimit:21000n,maxFeePerGas:1n,maxPriorityFeePerGas:1n,...tx}),
    async sendTransaction(tx){
      chain.hash=Transaction.from(await this.signTransaction(tx)).hash;chain.sent.push(tx.nonce);
      if(chain.fail)throw new Error('HTTP 429 during eth_sendRawTransaction');
      return {hash:chain.hash,wait:async()=>({status:1})};
    },
  })});
  return {chain,signer:coordinator.wallet('private',provider)};
}
test('promotion-off wallets preserve original sending behavior',async()=>{
  const signer={address:'0xabc',sendTransaction:async value=>value};
  const send=signer.sendTransaction;
  const coordinator=createWorkerSigningCoordinator({makeWallet:()=>signer});
  assert.equal(coordinator.wallet('private',{}).sendTransaction,send);
});
test('shared account sends serialize through mining across separate DJuke and DVert signers',async()=>{
  const mined=deferred(),order=[];
  let nonce=0;
  const provider={send:async()=>`0x${nonce.toString(16)}`};
  const coordinator=createWorkerSigningCoordinator({enabled:true,makeWallet:()=>({
    address:'0xabc',sendTransaction:async tx=>{
      order.push(tx.nonce);nonce++;
      return {hash:`0x${tx.nonce}`,wait:()=>tx.nonce===0?mined.promise:Promise.resolve({status:1})};
    },
  })});
  const first=coordinator.wallet('private',provider),second=coordinator.wallet('private',provider);
  const a=first.sendTransaction({}),b=second.sendTransaction({});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(order,[0]);
  mined.resolve({status:1});await Promise.all([a,b]);
  assert.deepEqual(order,[0,1]);
});
test('ambiguous transactions block reuse until explicitly reconciled; known mined reverts do not',async()=>{
  const provider={send:async()=> '0x0'};
  const coordinator=createWorkerSigningCoordinator({enabled:true,makeWallet:()=>({
    address:'0xabc',sendTransaction:async()=>{throw new Error('network interrupted');},
  })});
  const signer=coordinator.wallet('private',provider);
  await assert.rejects(signer.sendTransaction({}),/interrupted/);
  await assert.rejects(signer.sendTransaction({}),/signing paused/);
  coordinator.unblock(signer,'different hash');
  await assert.rejects(coordinator.exclusive(signer,async()=>true),/signing paused/);
  const safe=createWorkerSigningCoordinator({enabled:true,makeWallet:()=>({
    address:'0xdef',sendTransaction:async()=>{
      const error=new Error('mined revert');error.receipt={status:0};throw error;
    },
  })});
  const other=safe.wallet('private',provider);
  await assert.rejects(other.sendTransaction({}),/mined revert/);
  assert.equal(await safe.exclusive(other,async()=>true),true);
});
test('failures before signing leave the lane open because nothing was broadcast',async()=>{
  const {chain,signer}=ambiguousLane();
  chain.nonceError=new Error('HTTP 429 compute units per second');
  await assert.rejects(signer.sendTransaction({}),/compute units/);
  chain.nonceError=null;chain.fail=false;
  assert.equal((await signer.sendTransaction({})).hash,chain.hash);
});
test('an unconfirmed broadcast pauses the lane, then resumes once its nonce is provably unused',async()=>{
  const {chain,signer}=ambiguousLane();
  await assert.rejects(signer.sendTransaction({}),/HTTP 429/);
  chain.clock=60_000;
  await assert.rejects(signer.sendTransaction({}),/signing paused: ambiguous transaction 0x[0-9a-f]{64} \(nonce 7\)/);
  chain.clock=200_000;chain.pending=8;
  await assert.rejects(signer.sendTransaction({}),/signing paused/,'a pending successor keeps the lane paused');
  chain.clock=240_000;chain.pending=7;chain.inPool=true;
  await assert.rejects(signer.sendTransaction({}),/signing paused/,'a transaction still in the pool keeps the lane paused');
  chain.clock=280_000;chain.inPool=false;chain.fail=false;
  await signer.sendTransaction({});
  assert.deepEqual(chain.sent,[7,7],'the replacement reuses the dropped nonce so only one can land');
});
test('an unconfirmed broadcast resumes as soon as it is mined or its nonce is taken',async()=>{
  for(const settle of [chain=>chain.mined.add(chain.hash),chain=>{chain.latest=8;chain.pending=8;}]){
    const {chain,signer}=ambiguousLane();
    await assert.rejects(signer.sendTransaction({}),/HTTP 429/);
    settle(chain);chain.fail=false;
    await assert.rejects(signer.sendTransaction({}),/signing paused/,'checks are rate-limited');
    chain.clock=30_000;
    await signer.sendTransaction({});
    assert.equal(chain.sent.at(-1),chain.pending);
  }
});
