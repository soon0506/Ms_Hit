// Smart Tactical AI for Single Player Battleship (Easy / Normal / Hard)

import { GRID_SIZE, AI_DIFFICULTIES } from '../config.js';

export function normalizeDifficulty(difficulty) {
  if (difficulty === AI_DIFFICULTIES.EASY) return AI_DIFFICULTIES.EASY;
  if (difficulty === AI_DIFFICULTIES.HARD) return AI_DIFFICULTIES.HARD;
  // Backward compatibility: map legacy 'smart' or unknown values to 'normal'
  return AI_DIFFICULTIES.NORMAL;
}

export class TacticalAI {
  constructor(difficulty = AI_DIFFICULTIES.NORMAL) {
    this.difficulty = normalizeDifficulty(difficulty);
    this.targetQueue = []; // Candidate cells prioritized in Target Mode (Normal)
    this.activeHits = [];  // All hits belonging to ships not yet sunk
  }

  setDifficulty(difficulty) {
    this.difficulty = normalizeDifficulty(difficulty);
  }

  reset() {
    this.targetQueue = [];
    this.activeHits = [];
  }

  getNextTarget(opponentBoard) {
    const unshot = opponentBoard.getUnshotCells();
    if (unshot.length === 0) return null;

    if (this.difficulty === AI_DIFFICULTIES.EASY) {
      return this.getEasyTarget(opponentBoard, unshot);
    }

    if (this.difficulty === AI_DIFFICULTIES.HARD) {
      return this.getHardTarget(opponentBoard, unshot);
    }

    return this.getNormalTarget(opponentBoard);
  }

  // Easy: Pure random hunt, and casual ~55% random orthogonal follow-up without line inference
  getEasyTarget(opponentBoard, unshot) {
    if (this.activeHits.length > 0 && Math.random() < 0.55) {
      const neighbors = this.getAdjacentUnshotCells(this.activeHits, opponentBoard);
      if (neighbors.length > 0) {
        return neighbors[Math.floor(Math.random() * neighbors.length)];
      }
    }
    return unshot[Math.floor(Math.random() * unshot.length)];
  }

  // Normal: Checkerboard parity hunt + collinear line pursuit for contiguous hits
  getNormalTarget(opponentBoard) {
    if (this.activeHits.length > 0 && this.targetQueue.length === 0) {
      this.rebuildTargetQueue(opponentBoard);
    }

    while (this.targetQueue.length > 0) {
      const candidate = this.targetQueue.shift();
      if (!opponentBoard.shotsReceived.has(`${candidate.r},${candidate.c}`)) {
        return candidate;
      }
    }

    if (this.activeHits.length > 0) {
      const fallback = this.getAdjacentUnshotCells(this.activeHits, opponentBoard);
      if (fallback.length > 0) {
        return fallback[0];
      }
    }

    return this.hunt(opponentBoard);
  }

  // Hard: Fair Probability Density Heatmap using ONLY public info (shots, unsunk active hits, remaining ship lengths)
  getHardTarget(opponentBoard, unshot) {
    const activeHitSet = new Set(this.activeHits.map((h) => `${h.r},${h.c}`));
    const remainingSizes = opponentBoard.ships
      .filter((s) => !s.isSunk())
      .map((s) => s.size);
    const shipLengths = remainingSizes.length > 0 ? remainingSizes : [2];

    const scores = Array.from({ length: GRID_SIZE }, () => new Float64Array(GRID_SIZE));
    const isTargetMode = activeHitSet.size > 0;

    // A cell is blocked if it was already shot AND is NOT an active unsunk hit (i.e. MISS or already-SUNK ship)
    const isBlocked = (r, c) => {
      const key = `${r},${c}`;
      return opponentBoard.shotsReceived.has(key) && !activeHitSet.has(key);
    };

    const scorePlacement = (cells) => {
      let hitOverlap = 0;
      let unshotCount = 0;
      for (let i = 0; i < cells.length; i++) {
        const { r, c } = cells[i];
        if (isBlocked(r, c)) return;
        const key = `${r},${c}`;
        if (activeHitSet.has(key)) {
          hitOverlap++;
        } else {
          unshotCount++;
        }
      }

      if (unshotCount === 0) return;
      if (isTargetMode && hitOverlap === 0) return;

      // In Target Mode, strongly prioritize placements covering multiple collinear active hits
      const weight = isTargetMode ? Math.pow(hitOverlap, 3) * 16 : 1;
      for (let i = 0; i < cells.length; i++) {
        const { r, c } = cells[i];
        if (!opponentBoard.shotsReceived.has(`${r},${c}`)) {
          scores[r][c] += weight;
        }
      }
    };

    for (const len of shipLengths) {
      // Horizontal placements
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c <= GRID_SIZE - len; c++) {
          const cells = [];
          for (let k = 0; k < len; k++) cells.push({ r, c: c + k });
          scorePlacement(cells);
        }
      }
      // Vertical placements
      for (let r = 0; r <= GRID_SIZE - len; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cells = [];
          for (let k = 0; k < len; k++) cells.push({ r: r + k, c });
          scorePlacement(cells);
        }
      }
    }

    // Subtle parity tie-breaker in Hunt Mode based on shortest surviving ship length
    if (!isTargetMode) {
      const minLen = Math.min(...shipLengths);
      if (minLen >= 2) {
        for (let r = 0; r < GRID_SIZE; r++) {
          for (let c = 0; c < GRID_SIZE; c++) {
            if (scores[r][c] > 0 && (r + c) % minLen === 0) {
              scores[r][c] += 0.25;
            }
          }
        }
      }
    }

    let bestScore = 0;
    let bestCells = [];

    for (const cell of unshot) {
      const s = scores[cell.r][cell.c];
      if (s > bestScore + 1e-9) {
        bestScore = s;
        bestCells = [cell];
      } else if (s > 0 && Math.abs(s - bestScore) <= 1e-9) {
        bestCells.push(cell);
      }
    }

    if (bestCells.length > 0) {
      return bestCells[Math.floor(Math.random() * bestCells.length)];
    }

    // Defensive fallback if an unusual state yields zero heatmap weight
    if (isTargetMode) {
      const adj = this.getAdjacentUnshotCells(this.activeHits, opponentBoard);
      if (adj.length > 0) return adj[0];
    }
    return this.hunt(opponentBoard);
  }

  hunt(opponentBoard) {
    const unshot = opponentBoard.getUnshotCells();
    if (unshot.length === 0) return null;

    if (this.difficulty === AI_DIFFICULTIES.EASY) {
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

    if (this.difficulty === AI_DIFFICULTIES.NORMAL) {
      this.rebuildTargetQueue(opponentBoard);
    } else {
      this.targetQueue = [];
    }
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
      this.difficulty = normalizeDifficulty(data.difficulty);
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
    if (this.difficulty === AI_DIFFICULTIES.NORMAL && this.activeHits.length > 0 && this.targetQueue.length === 0) {
      this.rebuildTargetQueue(opponentBoard);
    }
  }
}
