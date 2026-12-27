// Smart Tactical AI for Single Player Battleship

import { GRID_SIZE } from '../config.js';

export class TacticalAI {
  constructor(difficulty = 'smart') {
    this.difficulty = difficulty;
    this.targetQueue = []; // Candidate cells prioritized in Target Mode
    this.activeHits = [];  // All hits belonging to ships not yet sunk
  }

  reset() {
    this.targetQueue = [];
    this.activeHits = [];
  }

  getNextTarget(opponentBoard) {
    // Rebuild queue cleanly from active unsunk hits if needed
    if (this.activeHits.length > 0 && this.targetQueue.length === 0) {
      this.rebuildTargetQueue(opponentBoard);
    }

    while (this.targetQueue.length > 0) {
      const candidate = this.targetQueue.shift();
      if (!opponentBoard.shotsReceived.has(`${candidate.r},${candidate.c}`)) {
        return candidate;
      }
    }

    // Fallback: ensure no valid orthogonal neighbors around active unsunk hits were missed
    if (this.activeHits.length > 0) {
      const fallback = this.getAdjacentUnshotCells(this.activeHits, opponentBoard);
      if (fallback.length > 0) {
        return fallback[0];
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

  registerAttackResult(r, c, attackResult, opponentBoard = null) {
    if (!attackResult || !attackResult.hit) return;

    this.activeHits.push({ r, c });

    if (attackResult.sunk) {
      if (attackResult.ship && Array.isArray(attackResult.ship.occupiedCells) && attackResult.ship.occupiedCells.length > 0) {
        // Remove ONLY the sunk ship's cells so hits on adjacent unsunk ships remain tracked
        const sunkSet = new Set(attackResult.ship.occupiedCells.map(cell => `${cell.r},${cell.c}`));
        this.activeHits = this.activeHits.filter(h => !sunkSet.has(`${h.r},${h.c}`));
      } else {
        this.activeHits = [];
      }
    }

    this.rebuildTargetQueue(opponentBoard);
  }

  rebuildTargetQueue(opponentBoard = null) {
    this.targetQueue = [];
    if (this.activeHits.length === 0) return;

    const seen = new Set();
    const isValidTarget = (r, c) => {
      if (r < 0 || r >= GRID_SIZE || c < 0 || c >= GRID_SIZE) return false;
      const key = `${r},${c}`;
      if (seen.has(key)) return false;
      if (opponentBoard && opponentBoard.shotsReceived.has(key)) return false;
      return true;
    };

    const enqueue = (r, c) => {
      if (isValidTarget(r, c)) {
        seen.add(`${r},${c}`);
        this.targetQueue.push({ r, c });
      }
    };

    // 1. Prioritize collinear line extensions for contiguous runs of 2+ active hits
    const hitSet = new Set(this.activeHits.map(h => `${h.r},${h.c}`));
    for (const hit of this.activeHits) {
      // Horizontal contiguous pair
      if (hitSet.has(`${hit.r},${hit.c + 1}`)) {
        let minC = hit.c;
        let maxC = hit.c + 1;
        while (hitSet.has(`${hit.r},${minC - 1}`)) minC--;
        while (hitSet.has(`${hit.r},${maxC + 1}`)) maxC++;
        enqueue(hit.r, minC - 1);
        enqueue(hit.r, maxC + 1);
      }
      // Vertical contiguous pair
      if (hitSet.has(`${hit.r + 1},${hit.c}`)) {
        let minR = hit.r;
        let maxR = hit.r + 1;
        while (hitSet.has(`${minR - 1},${hit.c}`)) minR--;
        while (hitSet.has(`${maxR + 1},${hit.c}`)) maxR++;
        enqueue(minR - 1, hit.c);
        enqueue(maxR + 1, hit.c);
      }
    }

    // 2. Append orthogonal neighbors of all remaining active hits (handles parallel adjacent ships)
    const dirs = [
      { dr: -1, dc: 0 },
      { dr: 1, dc: 0 },
      { dr: 0, dc: -1 },
      { dr: 0, dc: 1 }
    ];
    for (const hit of this.activeHits) {
      for (const { dr, dc } of dirs) {
        enqueue(hit.r + dr, hit.c + dc);
      }
    }
  }

  getAdjacentUnshotCells(hits, opponentBoard) {
    const out = [];
    const seen = new Set();
    const dirs = [
      { dr: -1, dc: 0 },
      { dr: 1, dc: 0 },
      { dr: 0, dc: -1 },
      { dr: 0, dc: 1 }
    ];
    for (const hit of hits) {
      for (const { dr, dc } of dirs) {
        const r = hit.r + dr;
        const c = hit.c + dc;
        const key = `${r},${c}`;
        if (
          r >= 0 && r < GRID_SIZE &&
          c >= 0 && c < GRID_SIZE &&
          !seen.has(key) &&
          !opponentBoard.shotsReceived.has(key)
        ) {
          seen.add(key);
          out.push({ r, c });
        }
      }
    }
    return out;
  }

  serialize() {
    return {
      difficulty: this.difficulty,
      activeHits: this.activeHits.map(({ r, c }) => ({ r, c })),
      targetQueue: this.targetQueue.map(({ r, c }) => ({ r, c }))
    };
  }

  deserialize(data, opponentBoard = null) {
    this.reset();
    if (!data || typeof data !== 'object') return;
    if (typeof data.difficulty === 'string') {
      this.difficulty = data.difficulty;
    }
    const isValidCoord = (p) =>
      p &&
      Number.isInteger(p.r) &&
      Number.isInteger(p.c) &&
      p.r >= 0 &&
      p.r < GRID_SIZE &&
      p.c >= 0 &&
      p.c < GRID_SIZE;

    if (Array.isArray(data.activeHits)) {
      this.activeHits = data.activeHits.filter(isValidCoord).map(({ r, c }) => ({ r, c }));
    }
    if (Array.isArray(data.targetQueue)) {
      this.targetQueue = data.targetQueue.filter(isValidCoord).map(({ r, c }) => ({ r, c }));
    }
    if (this.activeHits.length > 0 && this.targetQueue.length === 0) {
      this.rebuildTargetQueue(opponentBoard);
    }
  }
}
