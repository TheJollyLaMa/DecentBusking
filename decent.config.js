// decent.config.js
// DecentBusking — Global Application Configuration
//
// This file is loaded as a plain <script> (no ES modules) so it is available
// synchronously via window.DecentConfig before any module scripts run.
//
// Fields:
//   appName        — Display name shown in the app header
//   subtitle       — Subtitle beneath the app name
//   chainId        — EVM chain ID (8453 = Base Mainnet)
//   contractAddress— DecentNFT contract address deployed via DecentMarket
//   ipfsUploadProvider — "pinata" in production or "local" for IPFS Desktop
//   ipfsUploadServiceUrl — Render worker URL; approval links can override it
//   ipfsApiUrl     — local Kubo API URL used when provider is "local"
//   ipfsGateway    — IPFS HTTP gateway for playback and image display
//   tokenSymbol    — Native currency symbol used for tips
//   uniswapUrl     — (optional) Uniswap link shown in the right-ankh dropdown
//   tokenAddress   — (optional) ERC-20 token address for tips / right-ankh balance
//   supporterDnft — exact Base listing terms for the About purchase card
//   discord        — Discord invite link (shown in the footer)
//   github         — GitHub repo URL (shown in the footer)

// The header web component reads window.DECENT_CONFIG; alias both names.
window.DECENT_CONFIG =
window.DecentConfig = {
  appName: "Decent Busking",
  subtitle: "🎙️⚸ ♀︎🎸 The Web3 Digital Town Square 🔊 🎶 🎶 🎶",

  // Chain — Base Mainnet
  chainId: 8453,
  chainName: "Base Mainnet",
  rpcUrl: "https://mainnet.base.org",
  blockExplorerUrl: "https://basescan.org",

  // v0.3 receives new batch mints; keep v0.2 in the archive and reconciliation scan.
  contractAddress: "0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3",
  additionalNftContractAddresses: ["0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B"],
  nftBatchMintEnabled: true,
  // DJuke v0.5: USDC purchases plus standard Base network gas.
  djukeContractAddress: "0xf51D2F7892cF9D49e14DF4afDf227a59ee170A51",
  djukeContractVersion: "0.5",
  djukePlaylistBatchEnabled: true,
  djukePlaylistBatchVersion: "0.5",
  djukePlaylistBatchAddress: "0xf51D2F7892cF9D49e14DF4afDf227a59ee170A51",
  djukePlaylistRadioReady: true,
  devertContractAddress: "0xc73c9623C6E8E9c43872b1883ae4A290F2BAdD6F",
  devertContractVersion: "0.2",
  devertQueueContractAddress: "0x3A771295af7F15B68c53251683916b65440eD8d3",
  ensRpcUrl: "https://ethereum-rpc.publicnode.com",
  adminWalletAddress: "0x807061DF657A7697c04045dA7d16D941861cAABc",
  marketUrl: "https://thejollylama.github.io/DecentMarket/",
  supporterDnft: {
    chainId: 8453,
    contract: "0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B",
    tokenId: "75",
    escrowAddress: "0x31b07b83e99A9bdF379bf40225b8A80d3804C89d",
    listingId: "22",
    paymentToken: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    expectedPriceAmount: "100000000",
    chain: {
      chainId: 8453,
      chainName: "Base",
      rpcUrls: ["https://mainnet.base.org"],
      blockExplorerUrls: ["https://basescan.org"],
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }
    }
  },

  // Sister-project Supporter DNFTs DecentBusking integrates, sold through the
  // same Base escrow and contract as supporterDnft. Each entry was checked
  // on-chain (active, USDC price, escrow stock) on 2026-11-29;
  // DCal listing 23 (12 editions) was opened that day; DMTv token 82 /
  // listing 24 (1,000 editions) was minted and listed on 2026-11-30.
  supporterListings: [
    { project: "DMTv", image: "img/supporters/art/dmtv.webp", name: "DMTv v0.1.0 Supporter DNFT", tokenId: "82", listingId: "24", expectedPriceAmount: "10000000", repo: "https://github.com/A-Decent-Agency/DMTv", site: "https://a-decent-agency.github.io/DMTv/" },
    { project: "DVert", image: "img/supporters/art/dvert.webp", name: "DVert v0.2.1 Supporter DNFT", tokenId: "73", listingId: "3", expectedPriceAmount: "10000000", repo: "https://github.com/TheJollyLaMa/DecentMarket", site: "https://thejollylama.github.io/DecentMarket/" },
    { project: "DJuke", image: "img/supporters/art/djuke.webp", name: "DecentJukebox v0.2.0 Supporter DNFT", tokenId: "72", listingId: "2", expectedPriceAmount: "10000000", repo: "https://github.com/A-Decent-Agency/DecentJukebox", site: "https://a-decent-agency.github.io/DecentJukebox/" },
    { project: "DecentCanopy", image: "img/supporters/art/canopy.webp", name: "DecentCanopy v0.1.0 Supporter DNFT", tokenId: "79", listingId: "25", expectedPriceAmount: "10000000", repo: "https://github.com/TheJollyLaMa/DecentCanopy", site: "https://thejollylama.github.io/DecentCanopy/" },
    { project: "BigNuten", image: "img/supporters/art/bignuten.webp", name: "BigNuten_Vanilla v3.3.0 Supporter DNFT", tokenId: "76", listingId: "14", expectedPriceAmount: "10000000", repo: "https://github.com/TheJollyLaMa/BigNuten_Vanilla", site: "https://thejollylama.github.io/BigNuten_Vanilla/" },
    { project: "DHearse", image: "img/supporters/art/dhearse.webp", name: "DHearse v0.1.1 Supporter DNFT", tokenId: "81", listingId: "21", expectedPriceAmount: "10000000", repo: "https://github.com/A-Decent-Agency/DHearse", site: "https://a-decent-agency.github.io/DHearse/" },
    { project: "DCal", image: "img/supporters/art/calendar.webp", name: "DecentCalendar v0.1.0 Supporter DNFT", tokenId: "77", listingId: "23", expectedPriceAmount: "10000000", repo: "https://github.com/TheJollyLaMa/DecentCalendar", site: "https://thejollylama.github.io/DecentCalendar/" }
  ],

  // IPFS uploads. This public URL never contains the server-side Pinata JWT.
  ipfsUploadProvider: "pinata",
  ipfsUploadServiceUrl: "https://decentbusking.onrender.com",
  dmtvEscrowAddress: "0x82a21D2039C239d141a26Fa82999bFC2b295aba6",
  // watch-party-escrow.decentbusking.decentagency.eth on Base (airtime split 50/50 Playback/Top10).
  watchPartyEscrowAddress: "0xB3dcFF996EB00E0b59b05D9748e75A7B6CD4B90e",
  // DMTv pays split songs to a deterministic split wallet from this factory; empty disables paid split videos.
  songSplitWalletFactory: "0x05D1151d75b4369343f983F5F0233bdcEc5ba84A",
  songSplitWalletImplementation: "0xC42D8aAE0EF078cAe573824CA784Da2e9743Da6D",
  ipfsApiUrl: "http://127.0.0.1:5001",
  ipfsGateway: "https://gateway.pinata.cloud/ipfs/",

  // Currency
  tokenSymbol: "ETH",
  // DecentBusking tip contract on Base (source-verified; the worker ledger reads its TipSent events).
  // Empty restores explicitly labelled legacy direct tips; failures never fall back.
  tipRouterAddress: "0xAa0207731e9F836273634F7B08cE87FfAA125183",
  // Split tip router (v0.2) for songs with several owners; empty keeps shared-song tips disabled.
  tipSplitRouterAddress: "0xf774E24cda0732Fa57B167A57D30204842df30DD",

  // Optional — right-ankh Uniswap link
  uniswapUrl: "",                                    // TODO: add Uniswap pool URL if desired
  tokenAddress: "",                                  // TODO: add ERC-20 tip token address if desired

  // Community links
  dbusker: {
    enabled: true,
    serviceUrl: "https://decentbusking-dbusker.onrender.com",
  },
  discord: "https://discord.gg/SCtcBggHPa",
  github: "https://github.com/TheJollyLaMa/DecentBusking",
  appUrl: "https://thejollylama.github.io/DecentBusking/",
};
