import { Contract, Interface, JsonRpcProvider, ZeroHash, id, namehash } from 'ethers';
import { ENS_BASE_REGISTRAR_ABI, ENS_CONTROLLER_ABI, ENS_GIFT_DURATION_SECONDS, ENS_MAINNET,
  ENS_REGISTRY_ABI, ENS_RESOLVER_ABI } from '../js/ens-name-gift.mjs';

const controllerInterface = new Interface(ENS_CONTROLLER_ABI);
const resolverInterface = new Interface(ENS_RESOLVER_ABI);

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
  const controller = () => new Contract(ENS_MAINNET.controller, ENS_CONTROLLER_ABI, readProvider());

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
      await assertMainnet();
      const contract = controller();
      const [available, quote] = await Promise.all([
        contract.available(label), contract.rentPrice(label, ENS_GIFT_DURATION_SECONDS),
      ]);
      return { available: Boolean(available), baseWei: BigInt(quote.base ?? quote[0]).toString(),
        premiumWei: BigInt(quote.premium ?? quote[1]).toString() };
    },

    async verifyCommit({ txHash, commitment, admin }) {
      const { receipt, transaction, block } = await confirmedTransaction(txHash, ENS_MAINNET.controller, admin);
      let parsed;
      try { parsed = controllerInterface.parseTransaction({ data: transaction.data, value: transaction.value }); } catch {}
      if (parsed?.name !== 'commit' || parsed.args.commitment.toLowerCase() !== commitment.toLowerCase()) {
        throw new Error('Transaction does not commit the approved ENS registration');
      }
      const recorded = BigInt(await controller().commitments(commitment));
      if (!recorded || recorded !== BigInt(block.timestamp)) throw new Error('ENS controller does not record this confirmed commitment');
      return { txHash: txHash.toLowerCase(), blockNumber: receipt.blockNumber, blockHash: receipt.blockHash,
        committedAt: new Date(Number(block.timestamp) * 1000).toISOString() };
    },

    async commitStatus(commitment) {
      await assertMainnet();
      const contract = controller();
      const [timestamp, maxAge, block] = await Promise.all([
        contract.commitments(commitment), contract.maxCommitmentAge(), readProvider().getBlock('latest'),
      ]);
      const committedAt = BigInt(timestamp);
      if (!committedAt) return 'missing';
      return BigInt(block.timestamp) > committedAt + BigInt(maxAge) ? 'expired' : 'active';
    },

    async verifyRegistration({ txHash, commitment, label, owner, admin, capWei }) {
      const { client, receipt, transaction, block } = await confirmedTransaction(txHash, ENS_MAINNET.controller, admin);
      let parsed;
      try { parsed = controllerInterface.parseTransaction({ data: transaction.data, value: transaction.value }); } catch {}
      if (parsed?.name !== 'register') throw new Error('Transaction is not an ENS registration');
      const registration = parsed.args.registration;
      const node = namehash(`${label}.eth`);
      const labelhash = id(label);
      if (registration.label !== label || registration.owner.toLowerCase() !== owner.toLowerCase() ||
          BigInt(registration.duration) !== BigInt(ENS_GIFT_DURATION_SECONDS) ||
          registration.resolver.toLowerCase() !== ENS_MAINNET.publicResolver.toLowerCase() ||
          Number(registration.reverseRecord) !== 0 || registration.referrer.toLowerCase() !== ZeroHash.toLowerCase() ||
          registration.data.length !== 1) throw new Error('ENS registration calldata differs from the approved one-year recipient-owned name');
      const setAddr = resolverInterface.parseTransaction({ data: registration.data[0] });
      if (setAddr?.name !== 'setAddr' || setAddr.args.node.toLowerCase() !== node.toLowerCase() ||
          setAddr.args.a.toLowerCase() !== owner.toLowerCase()) {
        throw new Error('ENS address record does not point to the recipient wallet');
      }
      const submittedCommitment = await controller().makeCommitment(registration);
      if (submittedCommitment.toLowerCase() !== commitment.toLowerCase()) {
        throw new Error('ENS registration does not match the confirmed commit');
      }
      if (BigInt(transaction.value) > BigInt(capWei)) throw new Error('ENS registration exceeded the approved mainnet ETH cap');
      const registered = receipt.logs.filter(log => log.address.toLowerCase() === ENS_MAINNET.controller.toLowerCase())
        .map(log => {
          try { return controllerInterface.parseLog(log); } catch { return null; }
        }).find(event => event?.name === 'NameRegistered' && event.args.labelhash.toLowerCase() === labelhash.toLowerCase());
      if (!registered || registered.args.label !== label || registered.args.owner.toLowerCase() !== owner.toLowerCase() ||
          BigInt(registered.args.premium) !== 0n || BigInt(registered.args.baseCost) > BigInt(capWei)) {
        throw new Error('ENS receipt does not prove a non-premium registration within the approved cap');
      }
      const registry = new Contract(ENS_MAINNET.registry, ENS_REGISTRY_ABI, client);
      const registrar = new Contract(ENS_MAINNET.baseRegistrar, ENS_BASE_REGISTRAR_ABI, client);
      const [resolver, registrarOwner, expires] = await Promise.all([
        registry.resolver(node), registrar.ownerOf(BigInt(labelhash)), registrar.nameExpires(BigInt(labelhash)),
      ]);
      if (resolver.toLowerCase() !== ENS_MAINNET.publicResolver.toLowerCase() ||
          registrarOwner.toLowerCase() !== owner.toLowerCase() || BigInt(registered.args.expires) !== BigInt(expires)) {
        throw new Error('On-chain ENS resolver or name ownership does not match the recipient');
      }
      const resolverContract = new Contract(resolver, ENS_RESOLVER_ABI, client);
      if ((await resolverContract.addr(node)).toLowerCase() !== owner.toLowerCase()) {
        throw new Error('ENS address record does not resolve to the recipient wallet');
      }
      const expiry = BigInt(expires);
      if (expiry <= BigInt(block.timestamp)) throw new Error('ENS name is already expired');
      return { txHash: txHash.toLowerCase(), blockNumber: receipt.blockNumber, blockHash: receipt.blockHash,
        deliveredAt: new Date(Number(block.timestamp) * 1000).toISOString(),
        expiresAt: new Date(Number(expiry) * 1000).toISOString(), owner: owner.toLowerCase() };
    },
  };
}
