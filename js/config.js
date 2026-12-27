// Battleship Configuration Constants

export const GRID_SIZE = 8; // 8x8 tactical sea grid
export const PRODUCTION_URL = 'https://ms-hit.vercel.app/';

export const SHIPS_CONFIG = [
  { id: 'carrier', name: '항공모함', shortName: '항공모함', size: 5, color: '#e6f1ff', hullClass: 'hull-carrier' },
  { id: 'battleship', name: '전함', shortName: '전함', size: 4, color: '#6ec8ff', hullClass: 'hull-battleship' },
  { id: 'cruiser', name: '순양함', shortName: '순양함', size: 3, color: '#f4c553', hullClass: 'hull-cruiser' },
  { id: 'destroyer', name: '구축함', shortName: '구축함', size: 2, color: '#f06458', hullClass: 'hull-destroyer' }
];

export const GAME_MODES = {
  PASS_AND_PLAY: 'pass_and_play', // 1-Device 2-Player turn switch with auto curtain
  VS_AI: 'vs_ai',                 // 1-Player vs Tactical AI
  REMOTE_P2P: 'remote_p2p'        // 2-Device Room Code Multiplayer
};

export const CELL_STATES = {
  EMPTY: 0,
  SHIP: 1,
  HIT: 2,   // Coral-Red Hit Peg
  MISS: 3   // Ivory-White Miss Peg
};
