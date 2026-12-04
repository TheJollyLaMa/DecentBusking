import { Interface, zeroPadValue } from 'ethers';
import { nftKey } from '../js/wallet-migration-data.mjs';

const events = new Interface([
  'event TransferSingle(address indexed operator,address indexed from,address indexed to,uint256 id,uint256 value)',
  'event TransferBatch(address indexed operator,address indexed from,address indexed to,uint256[] ids,uint256[] values)',
]);
const signatures = ['TransferSingle', 'TransferBatch'].map(name => events.getEvent(name).topicHash);

// Filter at the node by collection, sender and recipient; unrelated mints or transfers don't prove migration.
export async function readMigrationTransfers({ provider, oldWallet, newWallet, fromBlock, blockTag, tokens }) {
  const amounts = {}, known = new Set(tokens.map(nftKey));
  const address = [...new Set(tokens.map(token => token.contract))];
  if (!address.length) return amounts;
  for (let start = fromBlock; start <= blockTag; start += 2000) {
    const logs = await provider.getLogs({ address, fromBlock: start, toBlock: Math.min(start + 1999, blockTag),
      topics: [signatures, null, zeroPadValue(oldWallet, 32), zeroPadValue(newWallet, 32)] });
    for (const log of logs) {
      const event = events.parseLog(log);
      if (log.removed || !event || event.args.from.toLowerCase() !== oldWallet || event.args.to.toLowerCase() !== newWallet) continue;
      const ids = event.name === 'TransferSingle' ? [event.args[3]] : event.args[3];
      const values = event.name === 'TransferSingle' ? [event.args[4]] : event.args[4];
      if (ids.length !== values.length) throw new Error('Invalid ERC-1155 transfer event');
      ids.forEach((tokenId, i) => {
        const key = nftKey({ contract: log.address, tokenId });
        if (known.has(key)) amounts[key] = String(BigInt(amounts[key] || 0) + values[i]);
      });
    }
    if (tokens.every(token => BigInt(amounts[nftKey(token)] || 0) >= BigInt(token.startingOldBalance))) break;
  }
  return amounts;
}
