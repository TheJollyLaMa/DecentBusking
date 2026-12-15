// js/wallet.js — DecentBusking
//
// Single global wallet state, shared across all modules.
// Browser wallet connections are centralised here; other modules read
// window._wallet.signer / window._wallet.address instead of calling
// eth_requestAccounts themselves.
//
// Usage:
//   import { initWallet, connectWallet } from './wallet.js';
//   initWallet();  // called once from main.js on DOMContentLoaded
//
// Modules that need the signer:
//   const signer = window._wallet?.signer;
//   if (!signer) { /* prompt user to connect via header */ }
//
// Listen for wallet changes:
//   document.addEventListener('wallet-connected',    e => console.log(e.detail.address));
//   document.addEventListener('wallet-disconnected', () => { … });

// ─── Global wallet state object ───────────────────────────────────────────────

window._wallet = {
  address:  null,   // checksummed address of the connected account (or null)
  signer:   null,   // ethers.Signer  (or null when disconnected)
  provider: null,   // ethers.BrowserProvider (or null)
  rawProvider: null, // selected EIP-1193 transport (or null)
  chainId:  null,   // chain ID as a Number (or null)
};
const DISCONNECTED_KEY = 'decentbusking:wallet-disconnected';
const PROVIDER_KEY = 'decentbusking:wallet-provider';
let disconnected = false;
let preferred = '';
let revision = 0;
let connection = 0;
let detachProvider = null;
let initialized = false;
let renderPicker = null;
let pendingPicker = null;
const announced = [];
try {
  disconnected = window.sessionStorage?.getItem(DISCONNECTED_KEY) === '1';
  preferred = window.sessionStorage?.getItem(PROVIDER_KEY) || '';
} catch (error) {
  console.warn('[wallet] cannot read connection preference:', error.message);
}

// EIP-6963 identity/deduplication adapted from DecentHead's wallet-logic.js.
function onProvider({ detail }) {
  const { provider, info } = detail || {};
  if (typeof provider?.request !== 'function' || typeof info?.uuid !== 'string' || !info.uuid ||
      typeof info.name !== 'string' || !info.name.trim()) return;
  if (announced.some(entry => entry.provider === provider || entry.uuid === info.uuid)) return;
  announced.push({ provider, uuid: info.uuid, name: info.name.trim(), rdns: typeof info.rdns === 'string' ? info.rdns : '' });
  renderPicker?.();
}

export function browserWallets() {
  const injected = window.ethereum;
  const legacy = Array.isArray(injected?.providers) ? injected.providers : announced.length ? [] : [injected];
  const options = [...announced];
  for (const provider of legacy) {
    if (typeof provider?.request !== 'function' || options.some(entry => entry.provider === provider)) continue;
    const name = provider.isRainbow ? 'Rainbow' : provider.isMetaMask ? 'MetaMask' : 'Browser wallet';
    options.push({ provider, name, rdns: '' });
  }
  return options;
}

function defaultWallet(options) {
  if (!preferred) return options.length === 1 ? options[0] : null;
  const matches = options.filter(entry => entry.rdns === preferred);
  return matches.length === 1 ? matches[0] : null;
}

function rememberDisconnected(value) {
  disconnected = value;
  try {
    if (value) window.sessionStorage?.setItem(DISCONNECTED_KEY, '1');
    else window.sessionStorage?.removeItem(DISCONNECTED_KEY);
  } catch (error) {
    console.warn('[wallet] cannot save connection preference:', error.message);
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function _dispatch(eventName) {
  document.dispatchEvent(new CustomEvent(eventName, {
    bubbles: true,
    detail: {
      address:  window._wallet.address,
      chainId:  window._wallet.chainId,
    },
  }));
}

function clearWallet() {
  Object.assign(window._wallet, { address: null, signer: null, provider: null, rawProvider: null, chainId: null });
  _dispatch('wallet-disconnected');
}

async function buildWallet(raw, address) {
  const provider = new ethers.BrowserProvider(raw, 'any');
  const signer = await provider.getSigner(address);
  const network = await provider.getNetwork();
  return { address, signer, provider, rawProvider: raw, chainId: Number(network.chainId) };
}

async function _applyAccounts(raw, accounts, request) {
  if (disconnected || request !== revision) return;
  if (!accounts?.length) { clearWallet(); return; }
  const next = await buildWallet(raw, accounts[0]);
  if (disconnected || request !== revision) return;
  Object.assign(window._wallet, next);
  _dispatch('wallet-connected');
}

function watchProvider(raw) {
  detachProvider?.();
  const update = async accounts => {
    if (detachProvider !== detach || disconnected) return;
    const request = ++revision;
    // Drop the previous signer immediately on account/network changes.
    window._wallet.signer = null;
    try {
      await _applyAccounts(raw, accounts ?? await raw.request({ method: 'eth_accounts' }), request);
    } catch (error) {
      if (request === revision) clearWallet();
      console.warn('[wallet] Wallet changed but could not reconnect:', error.message);
    }
  };
  const chainChanged = () => update();
  const lost = () => update([]);
  const detach = () => {
    raw.removeListener?.('accountsChanged', update);
    raw.removeListener?.('chainChanged', chainChanged);
    raw.removeListener?.('disconnect', lost);
  };
  detachProvider = detach;
  raw.on?.('accountsChanged', update);
  raw.on?.('chainChanged', chainChanged);
  raw.on?.('disconnect', lost);
}

async function requestConnection({ provider, rdns }, isCurrent = () => true) {
  const attempt = ++connection;
  const accounts = await provider.request({ method: 'eth_requestAccounts' });
  if (connection !== attempt || !isCurrent()) return;
  if (!accounts?.length) throw new Error('The wallet returned no accounts. Unlock it and try again.');
  const next = await buildWallet(provider, accounts[0]);
  if (connection !== attempt || !isCurrent()) return;
  rememberDisconnected(false);
  revision++;
  watchProvider(provider);
  Object.assign(window._wallet, next);
  preferred = rdns;
  try {
    if (preferred) window.sessionStorage?.setItem(PROVIDER_KEY, preferred);
    else window.sessionStorage?.removeItem(PROVIDER_KEY);
  } catch (error) {
    console.warn('[wallet] cannot save wallet choice:', error.message);
  }
  _dispatch('wallet-connected');
}

export function openWalletPicker(message = '') {
  if (pendingPicker) return pendingPicker;
  const dialog = document.getElementById('wallet-picker');
  if (!dialog) throw new Error('Wallet picker is unavailable. Reload the page and try again.');
  const choices = dialog.querySelector('[data-wallet-choices]');
  const status = dialog.querySelector('[data-wallet-picker-status]');
  const disconnect = dialog.querySelector('[data-wallet-picker-disconnect]');
  let busy = false;
  let notice = message;
  const render = () => {
    const active = window._wallet.rawProvider;
    const options = browserWallets();
    choices.replaceChildren(...options.map(entry => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rc-pill';
      button.textContent = entry.provider === active ? `${entry.name} · Connected` : entry.name;
      button.disabled = busy || entry.provider === active;
      button.onclick = async () => {
        busy = true;
        status.textContent = notice = 'Check your wallet to connect.';
        for (const control of choices.children) control.disabled = true;
        disconnect.disabled = true;
        try {
          await requestConnection(entry, () => dialog.open && renderPicker === render);
          if (window._wallet.rawProvider !== entry.provider) throw new Error('Wallet did not connect. Try again.');
          if (renderPicker === render && dialog.open) dialog.close();
        } catch (error) {
          console.warn('[wallet] connection failed:', error.message);
          notice = error.shortMessage || error.message;
        } finally {
          busy = false;
          if (renderPicker === render && dialog.open) render();
        }
      };
      return button;
    }));
    status.textContent = options.length ? notice : 'No browser wallet detected. Enable a wallet extension or open this page in your wallet app.';
    disconnect.hidden = !active;
    disconnect.disabled = busy;
  };
  renderPicker = render;
  disconnect.onclick = () => { disconnectWallet(); dialog.close(); };
  pendingPicker = new Promise(resolve => {
    dialog.addEventListener('close', () => {
      renderPicker = null;
      pendingPicker = null;
      resolve();
    }, { once: true });
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  render();
  dialog.showModal();
  return pendingPicker;
}

export async function connectWallet() {
  const options = browserWallets();
  const choice = options.find(entry => entry.provider === window._wallet.rawProvider) || defaultWallet(options);
  if (!choice) return openWalletPicker();
  try {
    await requestConnection(choice);
  } catch (error) {
    console.warn('[wallet] connect cancelled or failed:', error.message);
    return openWalletPicker(error.shortMessage || error.message);
  }
}

export function disconnectWallet() {
  rememberDisconnected(true);
  connection++;
  revision++;
  detachProvider?.();
  detachProvider = null;
  clearWallet();
}

export function initWallet() {
  if (initialized) return;
  initialized = true;
  window._wallet.connect = connectWallet;
  window._wallet.disconnect = disconnectWallet;
  window._wallet.wallets = browserWallets;
  window._wallet.choose = openWalletPicker;

  window.addEventListener('eip6963:announceProvider', onProvider);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  const choice = defaultWallet(browserWallets());
  if (disconnected || !choice) return;
  const raw = choice.provider;
  watchProvider(raw);
  const request = ++revision;
  raw.request({ method: 'eth_accounts' })
    .then(accounts => {
      if (accounts?.length) return _applyAccounts(raw, accounts, request);
    })
    .catch(err => {
      console.warn('[wallet] auto-connect check failed:', err.message);
    });
}
