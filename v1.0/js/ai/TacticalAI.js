// Smart Tactical AI for Single Player Battleship

import { GRID_SIZE } from '../config.js';

export class TacticalAI {
  constructor(difficulty = 'smart') {
    this.difficulty = difficulty;
    this.targetQueue = []; // Cells to target when a hit is made
    this.currentHits = []; // Active hits of current unsunk ship target
  }

  reset() {
    this.targetQueue = [];
    this.currentHits = [];
  }

  getNextTarget(opponentBoard) {
    // If targetQueue has valid targets, pop from queue
    while (this.targetQueue.length > 0) {
      const candidate = this.targetQueue.shift();
      if (!opponentBoard.shotsReceived.has(`${candidate.r},${candidate.c}`)) {
        return candidate;
      }
    }

    // Otherwise, perform Hunt Mode
    return this.hunt(opponentBoard);
  }

  hunt(opponentBoard) {
    const unshot = opponentBoard.getUnshotCells();
    if (unshot.length === 0) return null;

    if (this.difficulty === 'easy') {
      const idx = Math.floor(Math.random() * unshot.length);
      return unshot[idx];
    }

    // Smart Hunt: Checkerboard pattern preference (parity: (r + c) % 2 === 0)
    const parityCandidates = unshot.filter(cell => (cell.r + cell.c) % 2 === 0);
    const pool = parityCandidates.length > 0 ? parityCandidates : unshot;

    const chosenIndex = Math.floor(Math.random() * pool.length);
    return pool[chosenIndex];
  }

  registerAttackResult(r, c, attackResult) {
    if (attackResult.hit) {
      if (attackResult.sunk) {
        // Ship is sunk! Reset target queue for this ship
        this.currentHits = [];
        this.targetQueue = [];
      } else {
        // Ship hit but not sunk -> enter/expand Target Mode
        this.currentHits.push({ r, c });
        this.updateTargetQueue();
      }
    }
  }

  updateTargetQueue() {
    this.targetQueue = [];

    if (this.currentHits.length === 1) {
      // 1 hit: Add 4 cardinal neighbors
      const { r, c } = this.currentHits[0];
      const neighbors = [
        { r: r - 1, c },
        { r: r + 1, c },
        { r, c: c - 1 },
        { r, c: c + 1 }
      ];

      for (const n of neighbors) {
        if (n.r >= 0 && n.r < GRID_SIZE && n.c >= 0 && n.c < GRID_SIZE) {
          this.targetQueue.push(n);
        }
      }
    } else if (this.currentHits.length >= 2) {
      // 2+ hits: Determine orientation line (horizontal or vertical)
      const isHorizontal = this.currentHits[0].r === this.currentHits[1].r;

      if (isHorizontal) {
        const row = this.currentHits[0].r;
        const cols = this.currentHits.map(h => h.c).sort((a, b) => a - b);
        const minC = cols[0];
        const maxC = cols[cols.length - 1];

        if (minC - 1 >= 0) this.targetQueue.push({ r: row, c: minC - 1 });
        if (maxC + 1 < GRID_SIZE) this.targetQueue.push({ r: row, c: maxC + 1 });
      } else {
        const col = this.currentHits[0].c;
        const rows = this.currentHits.map(h => h.r).sort((a, b) => a - b);
        const minR = rows[0];
        const maxR = rows[rows.length - 1];

        if (minR - 1 >= 0) this.targetQueue.push({ r: minR - 1, c: col });
        if (maxR + 1 < GRID_SIZE) this.targetQueue.push({ r: maxR + 1, c: col });
      }
    }
  }
}
