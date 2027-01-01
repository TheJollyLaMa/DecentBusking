// Primary offers from Canopy's signed public project records. No holder resales.
export const CREATOR_OFFERS = Object.freeze({
  85: { by: 'withinthevacuum', wallet: '0x405bb3cdf23833bb27bad6629b7cd4f01688235f', project: 'c3ca1e7b-28e0-4a72-be70-10e04a5354ec', listingId: 0 },
  86: { by: 'Joseph Goats', wallet: '0xe4fa0660aa101c000afd65fec97aa7ec7a544533', project: '2a3501b7-4f19-4b34-8442-73dfd1e952ee', listingId: 3 },
  87: { by: 'bertux', wallet: '0x476e2651bf97de8a26e4a05a9c8e00a6efa1390c', project: 'aebefcea-6bfd-41b1-8d8e-6c0a033f0c23', listingId: 4 },
  88: { by: 'Coi', wallet: '0xacd59e854adf632d2322404198624f757c868c97', project: '56212490-7750-4e24-b4e2-183b2eff4541', listingId: 5 },
  89: { by: 'Coi', wallet: '0xacd59e854adf632d2322404198624f757c868c97', project: '4e9fc44a-4d12-4149-ab78-9da01d8d7f63', listingId: 6 },
  90: { by: 'TheJollyLaMa', wallet: '0x807061df657a7697c04045da7d16d941861caabc', project: '606f2aed-eb5b-40bb-841f-1abadca8f811' },
});

export const canopyEntity = ({ wallet, project }) => `decent-project:${wallet.toLowerCase()}:${project}`;
export const canopyProjectUrl = offer => 'https://thejollylama.github.io/DecentCanopy/?' +
  new URLSearchParams({ canopy: 'creators', view: '1', entity: canopyEntity(offer), focus: '1', details: '1' });

const token = (id, name, art, blurb, opens = '') => Object.freeze({ id, name, art, blurb, opens });
// Pair the Base edition URI with its metadata.image, not a project avatar.
const cover = (id, name, coverRatio, metadataUri, art, blurb) => Object.freeze({ id, name, coverRatio, metadataUri, art, blurb });

export const SUPPORTER_TOKENS = Object.freeze([
  token(70, 'DecentHead', 'head', 'The web3 head every Decent dapp wears'),
  token(71, 'DecentMarket', 'market', 'The shop where Decent NFTs live'),
  token(72, 'DJuke', 'djuke', 'The jukebox that pays the artist'),
  token(73, 'DVert', 'dvert', 'Ads that pay the square', 'Opens the DVert Ad Studio'),
  token(74, 'DBusk Radio', 'radio', 'Community radio with listener votes'),
  token(75, 'DecentBusking', 'busking', 'The web3 digital town square', 'Opens the DVert Ad Studio'),
  token(76, 'BigNuten', 'bignuten', 'A decent way to track your biological progress'),
  token(77, 'DecentCalendar', 'calendar', 'Time, knowledge, wisdom and presence have value'),
  token(78, 'DecentPilgrimages', 'pilgrimages', 'A little support, a meaningful journey'),
  token(79, 'DecentCanopy', 'canopy', 'A living map of connected work'),
  token(80, 'DecentVoyager', 'voyager', 'Fly the Galactic Gauntlet'),
  token(81, 'DHearse', 'dhearse', 'A private rehearsal room for musicians'),
  token(82, 'DMTv', 'dmtv', 'Music videos from DBusk radio, on any page'),
  token(83, 'DReach #83', 'outreach-83', 'Decent OutReach · A small bridge from creators to people', 'A key to the OutReach studio'),
  token(84, 'DReach #84', 'outreach-84', 'Decent OutReach · Bring good ideas into reach', 'A key to OutReach campaigns'),
  cover(85, 'W8W Mandala', 1,
    'ipfs://bafkreigayqgjgyccxwc4w4sbcupxazeqdofp7375y2uef5n7rtdtrgtnye',
    'ipfs://bafkreidnftk6k43uhi6cjlmjukgpqdswpuqpoj633g6ax4d6cmukp57lxq',
    'withinthevacuum’s W8W Mandala Algorithm turns words, drawings and photos into patterns.'),
  cover(86, 'Impact Concerts', 848 / 1200,
    'ipfs://bafkreifgwnfuob5eewm2hskosjetbky56qdsuoyhskckmuabdhub7k5mna',
    'ipfs://bafkreiaxa5gm2enlcs2tczxwid6onhbxdhx23ow27ldvd2oaap4374cunu',
    'Joseph Goats brings musicians and communities together for concerts and crowdfunding.'),
  cover(87, 'Good Name Service', 4 / 3,
    'ipfs://bafkreieij5zjs3f4khg7kxqyoj5jvicd4uce2vqnrnh4m5ozxn7epp3pqe',
    'ipfs://bafkreidgq2ven4k6lg7rcfgff5inprjhdbijbbr75gphnsev7i47bt36x4',
    'bertux’s independent naming project gives people a .good name.'),
  cover(88, 'growecosystems', 1,
    'ipfs://bafkreid5lbazhhhlfudcunaaybxzvu4kwwihotise4kbvijdnslw62gszm',
    'ipfs://bafkreicbgh3g2o2tt55rrtc4difp5hfohn7nvefbns6egyjtpf2k5kp76y',
    'Coi’s growecosystems builds tools and economies to sustain the people doing the work in between.'),
  cover(89, 'GreenPill Brasil', 1,
    'ipfs://bafkreih3dyh4pawakk7cijehrswouwmh2pqcscbvdkv7yp35w5dldohlgy',
    'ipfs://bafkreihl7io6gy4worxn2kryda4n5my4zwxzoazbn65jwlqqze3jceanq4',
    'Coi’s GreenPill Brasil connects farmers, researchers, developers and community organizers working on regenerative economies.'),
  cover(90, 'qArt-code', 1,
    'ipfs://bafkreif3f5phhxr46nrfivux6vknvpnvfoeq63b6xheivchmsyiiukidem',
    'qart-code', 'TheJollyLaMa’s qArt-code turns a link into a personalized, scannable work of art.'),
  cover(250, 'Into Decent Canopy', 16 / 9,
    'ipfs://bafkreihttjt2xnhiiwddjkwvfa5ufyik5nxfyhrta3mgh64byb2tjcock4',
    'ipfs://bafkreibffrrdxnayiabej6e4jibymr2wddyvzlyev5lp3ulwhlyrusw5ji',
    'TheJollyLaMa × withinthevacuum · “Wonderful” · The collaborators split each sale equally.'),
]);

export const editionLabel = entry => entry.id === 250 ? 'DVert collaboration' : 'Supporter token';
export const ART_GATEWAYS = ['https://ipfs.filebase.io/ipfs/', 'https://gateway.pinata.cloud/ipfs/', 'https://ipfs.io/ipfs/'];
export const supporterArtUrl = entry => entry.art.startsWith('ipfs://')
  ? entry.art.replace('ipfs://', ART_GATEWAYS[0])
  : new URL(`../img/supporters/art/${entry.art}.webp`, import.meta.url).href;
