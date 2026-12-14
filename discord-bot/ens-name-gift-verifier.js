import * as ethers from 'ethers';
import { ENS_ETH_REGISTRY_ABI, ENS_GIFT_DURATION_SECONDS, ENS_GIFT_PAYMENT, ENS_MAINNET, ENS_REGISTRAR_ABI,
  ensGiftCommitState, ensGiftCommitment, ensGiftEthUsd, quoteEnsGiftName, usdcToWei } from '../js/ens-name-gift.mjs';

const { Contract, JsonRpcProvider, ZeroAddress, ZeroHash, id } = ethers;
const registrarInterface = new ethers.Interface(ENS_REGISTRAR_ABI);
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

export function createEnsNameGiftVerifier({ provider, rpcUrl = process.env.ENS_MAINNET_RPC_URL ||
  'https://ethereum-rpc.publicnode.com' } = {}) {
  let mainnet = provider;
  const readProvider = () => {
    if (!mainnet) mainnet = new JsonRpcProvider(rpcUrl);
    return mainnet;
  };
  async function assertMainnet() {
    const client = readProvider();
    if (BigInt((await client.getNetwork()).chainId) !== 1n) {
      throw new Error('ENS verification RPC is not connected to Ethereum mainnet');
    }
    return client;
  }
  const registrar = () => new Contract(ENS_MAINNET.registrar, ENS_REGISTRAR_ABI, readProvider());

  async function confirmedTransaction(txHash, expectedTo, expectedFrom) {
    if (!/^0x[0-9a-f]{64}$/i.test(txHash || '')) throw new Error('Enter a valid Ethereum mainnet transaction hash');
    const client = await assertMainnet();
    const [receipt, transaction] = await Promise.all([
      client.getTransactionReceipt(txHash), client.getTransaction(txHash),
    ]);
    if (!receipt || !transaction || Number(receipt.status) !== 1) throw new Error('ENS transaction is not confirmed successfully');
    if (await client.getBlockNumber() - receipt.blockNumber + 1 < 2) throw new Error('ENS transaction needs two confirmations');
    const block = await client.getBlock(receipt.blockNumber);
    if (!block?.hash || block.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) {
      throw new Error('ENS transaction is not in the canonical Ethereum block');
    }
    if (String(transaction.to || '').toLowerCase() !== expectedTo.toLowerCase() ||
        String(transaction.from || '').toLowerCase() !== expectedFrom.toLowerCase()) {
      throw new Error('ENS transaction target or admin signer does not match');
    }
    return { client, receipt, transaction, block };
  }

  return {
    async quote(label) {
      const quote = await quoteEnsGiftName(label, { ethers, provider: await assertMainnet() });
      return Object.fromEntries(Object.entries(quote).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]));
    },

    async verifyCommit({ txHash, commitment, admin }) {
      const { receipt, transaction, block } = await confirmedTransaction(txHash, ENS_MAINNET.registrar, admin);
      let parsed;
      try { parsed = registrarInterface.parseTransaction({ data: transaction.data, value: transaction.value }); } catch {}
      if (parsed?.name !== 'commit' || !same(parsed.args.commitment, commitment)) {
        throw new Error('Transaction does not commit the approved ENS registration');
      }
      const recorded = BigInt(await registrar().commitmentAt(commitment));
      if (!recorded || recorded !== BigInt(block.timestamp)) throw new Error('ENS registrar does not record this confirmed commitment');
      return { txHash: txHash.toLowerCase(), blockNumber: receipt.blockNumber, blockHash: receipt.blockHash,
        committedAt: new Date(Number(block.timestamp) * 1000).toISOString() };
    },

    async commitStatus(commitment) {
      return ensGiftCommitState(commitment, { ethers, provider: await assertMainnet() });
    },

    // ENSv2 registers ownership only, paid in USDC; the cap is checked at the current Chainlink ETH/USD price.
    async verifyRegistration({ txHash, commitment, label, owner, admin, capWei }) {
      const { client, receipt, transaction, block } = await confirmedTransaction(txHash, ENS_MAINNET.registrar, admin);
      let parsed;
      try { parsed = registrarInterface.parseTransaction({ data: transaction.data, value: transaction.value }); } catch {}
      if (parsed?.name !== 'register') throw new Error('Transaction is not an ENS registration');
      const args = parsed.args;
      if (args.label !== label || !same(args.owner, owner) || !same(args.subregistry, ZeroAddress) || !same(args.resolver, ZeroAddress) ||
          BigInt(args.duration) !== BigInt(ENS_GIFT_DURATION_SECONDS) || !same(args.paymentToken, ENS_GIFT_PAYMENT.usdc) ||
          !same(args.referrer, ZeroHash)) throw new Error('ENS registration calldata differs from the approved one-year recipient-owned name');
      const submitted = ensGiftCommitment(ethers, { label: args.label, owner: args.owner, secret: args.secret,
        subregistry: args.subregistry, resolver: args.resolver, duration: args.duration, referrer: args.referrer });
      if (!same(submitted, commitment)) throw new Error('ENS registration does not match the confirmed commit');
      const registered = receipt.logs.filter(log => same(log.address, ENS_MAINNET.registrar))
        .map(log => {
          try { return registrarInterface.parseLog(log); } catch { return null; }
        }).find(event => event?.name === 'NameRegistered' && event.args.label === label);
      if (!registered || !same(registered.args.owner, owner) || !same(registered.args.paymentToken, ENS_GIFT_PAYMENT.usdc) ||
          BigInt(registered.args.premium) !== 0n ||
          usdcToWei(registered.args.base, await ensGiftEthUsd({ ethers, provider: client })) > BigInt(capWei)) {
        throw new Error('ENS receipt does not prove a non-premium registration within the approved cap');
      }
      const state = await new Contract(ENS_MAINNET.ethRegistry, ENS_ETH_REGISTRY_ABI, client).getState(BigInt(id(label)));
      if (Number(state.status) !== 2 || !same(state.latestOwner, owner)) {
        throw new Error('On-chain ENS name ownership does not match the recipient');
      }
      const expiry = BigInt(state.expiry);
      if (expiry <= BigInt(block.timestamp)) throw new Error('ENS name is already expired');
      return { txHash: txHash.toLowerCase(), blockNumber: receipt.blockNumber, blockHash: receipt.blockHash,
        deliveredAt: new Date(Number(block.timestamp) * 1000).toISOString(),
        expiresAt: new Date(Number(expiry) * 1000).toISOString(), owner: owner.toLowerCase() };
    },
  };
}
