// Battleship Configuration Constants

export const GRID_SIZE = 8; // Default 8x8 grid as requested

export const SHIPS_CONFIG = [
  { id: 'carrier', name: '항공모함 (Carrier)', size: 5, color: '#00f3ff', icon: '⚓' },
  { id: 'battleship', name: '전함 (Battleship)', size: 4, color: '#00ff9d', icon: '⚔️' },
  { id: 'cruiser', name: '순양함 (Cruiser)', size: 3, color: '#ffb700', icon: '🛡️' },
  { id: 'destroyer', name: '구축함 (Destroyer)', size: 2, color: '#ff0055', icon: '🚀' }
];

export const GAME_MODES = {
  PASS_AND_PLAY: 'pass_and_play', // 1-Device 2-Player turn switch with auto curtain
  VS_AI: 'vs_ai',                 // 1-Player vs Tactical AI
  REMOTE_P2P: 'remote_p2p'        // 2-Device Room Code Multiplayer
};

export const CELL_STATES = {
  EMPTY: 0,
  SHIP: 1,
  HIT: 2,   // Classic Red Peg
  MISS: 3   // Classic White Peg
};
