// The Agency's own Supporter editions on Base (tokens #70–84, one contract, one escrow), with each
// project's ENS or brand art. Prices, listing numbers and stock are read live, never stored here.
const token = (id, name, art, blurb, opens = '') => Object.freeze({ id, name, art, blurb, opens });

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
  token(83, 'OutReach #83', 'outreach-83', 'A small bridge from creators to people', 'A key to the OutReach studio'),
  token(84, 'OutReach #84', 'outreach-84', 'Bring good ideas into reach', 'A key to OutReach campaigns'),
]);

export const supporterArtUrl = entry => new URL(`../img/supporters/art/${entry.art}.webp`, import.meta.url).href;
