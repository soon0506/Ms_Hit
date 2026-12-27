// Board Model Class for 8x8 Battleship Grid

import { GRID_SIZE, CELL_STATES, SHIPS_CONFIG } from '../config.js';
import { Ship } from './Ship.js';

export class Board {
  constructor() {
    this.gridSize = GRID_SIZE;
    this.grid = []; // 2D array [r][c] storing { state, shipId }
    this.ships = [];
    this.shotsReceived = new Set(); // "r,c"
    
    this.init();
  }

  init() {
    this.grid = Array(this.gridSize).fill(null).map(() => 
      Array(this.gridSize).fill(null).map(() => ({
        state: CELL_STATES.EMPTY,
        shipId: null
      }))
    );
    
    this.ships = SHIPS_CONFIG.map(cfg => new Ship(cfg));
    this.shotsReceived.clear();
  }

  reset() {
    this.init();
  }

  getShipById(id) {
    return this.ships.find(s => s.id === id);
  }

  getNextUnplacedShip() {
    return this.ships.find(s => !s.placed) || null;
  }

  /**
   * Computes a board-clamped top-left origin so ships near the right/bottom edges
   * snap cleanly inside the 8x8 grid instead of rejecting placement.
   */
  getClampedOrigin(ship, anchorR, anchorC, isHorizontal, grabOffset = 0) {
    const maxStart = this.gridSize - ship.size;
    if (isHorizontal) {
      const r = Math.max(0, Math.min(this.gridSize - 1, anchorR));
      const c = Math.max(0, Math.min(maxStart, anchorC - grabOffset));
      return { r, c };
    } else {
      const r = Math.max(0, Math.min(maxStart, anchorR - grabOffset));
      const c = Math.max(0, Math.min(this.gridSize - 1, anchorC));
      return { r, c };
    }
  }

  /**
   * Finds a valid in-place rotated placement for an already-placed ship around its pivot cell.
   * Tries the centered/clamped pivot first, then nearby shifts along the new axis.
   */
  findRotationPlacement(ship, pivotR = null, pivotC = null) {
    if (!ship || !ship.placed || ship.occupiedCells.length === 0) return null;

    const newHorizontal = !ship.horizontal;
    const midIdx = Math.floor(ship.occupiedCells.length / 2);
    const anchor = (pivotR !== null && pivotC !== null)
      ? { r: pivotR, c: pivotC }
      : ship.occupiedCells[midIdx];

    const half = Math.floor(ship.size / 2);
    const candidateOffsets = [half, 0];
    for (let d = 1; d < ship.size; d++) {
      if (!candidateOffsets.includes(half - d) && half - d >= 0) candidateOffsets.push(half - d);
      if (!candidateOffsets.includes(half + d) && half + d < ship.size) candidateOffsets.push(half + d);
    }

    const tried = new Set();
    for (const offset of candidateOffsets) {
      const origin = this.getClampedOrigin(ship, anchor.r, anchor.c, newHorizontal, offset);
      const key = `${origin.r},${origin.c}`;
      if (tried.has(key)) continue;
      tried.add(key);

      if (this.canPlaceShip(ship, origin.r, origin.c, newHorizontal)) {
        return { r: origin.r, c: origin.c, horizontal: newHorizontal };
      }
    }

    return null;
  }

  canPlaceShip(ship, startR, startC, isHorizontal) {
    for (let i = 0; i < ship.size; i++) {
      const r = isHorizontal ? startR : startR + i;
      const c = isHorizontal ? startC + i : startC;

      // Check boundary
      if (r < 0 || r >= this.gridSize || c < 0 || c >= this.gridSize) {
        return false;
      }

      // Check overlap
      if (this.grid[r][c].shipId !== null && this.grid[r][c].shipId !== ship.id) {
        return false;
      }
    }
    return true;
  }

  placeShip(ship, startR, startC, isHorizontal) {
    if (!this.canPlaceShip(ship, startR, startC, isHorizontal)) {
      return false;
    }

    // Clear old placement if already placed
    if (ship.placed) {
      this.removeShip(ship);
    }

    ship.horizontal = isHorizontal;
    const occupied = [];

    for (let i = 0; i < ship.size; i++) {
      const r = isHorizontal ? startR : startR + i;
      const c = isHorizontal ? startC + i : startC;
      this.grid[r][c].state = CELL_STATES.SHIP;
      this.grid[r][c].shipId = ship.id;
      occupied.push({ r, c });
    }

    ship.occupy(occupied);
    return true;
  }

  removeShip(ship) {
    if (!ship.placed) return;
    for (const cell of ship.occupiedCells) {
      if (this.grid[cell.r][cell.c].shipId === ship.id) {
        this.grid[cell.r][cell.c].state = CELL_STATES.EMPTY;
        this.grid[cell.r][cell.c].shipId = null;
      }
    }
    ship.clearPlacement();
  }

  autoPlaceAllShips() {
    // Reset placements first
    this.ships.forEach(s => this.removeShip(s));

    for (const ship of this.ships) {
      let placed = false;
      let attempts = 0;

      while (!placed && attempts < 200) {
        attempts++;
        const isHorizontal = Math.random() < 0.5;
        const maxR = isHorizontal ? this.gridSize - 1 : this.gridSize - ship.size;
        const maxC = isHorizontal ? this.gridSize - ship.size : this.gridSize - 1;

        const r = Math.floor(Math.random() * (maxR + 1));
        const c = Math.floor(Math.random() * (maxC + 1));

        placed = this.placeShip(ship, r, c, isHorizontal);
      }
    }
    return this.allShipsPlaced();
  }

  allShipsPlaced() {
    return this.ships.every(s => s.placed);
  }

  receiveAttack(r, c) {
    if (r < 0 || r >= this.gridSize || c < 0 || c >= this.gridSize) {
      return { valid: false, message: 'Out of bounds' };
    }

    const key = `${r},${c}`;
    if (this.shotsReceived.has(key)) {
      return { valid: false, message: 'Already targeted' };
    }

    this.shotsReceived.add(key);
    const cell = this.grid[r][c];

    if (cell.shipId !== null) {
      cell.state = CELL_STATES.HIT;
      const ship = this.getShipById(cell.shipId);
      ship.registerHit(r, c);
      const isSunk = ship.isSunk();

      return {
        valid: true,
        hit: true,
        sunk: isSunk,
        ship: ship,
        allSunk: this.allShipsSunk()
      };
    } else {
      cell.state = CELL_STATES.MISS;
      return {
        valid: true,
        hit: false,
        sunk: false,
        ship: null,
        allSunk: false
      };
    }
  }

  /**
   * Serializes placed ship coordinates for end-of-game Answer Sheet reveal in Remote P2P.
   */
  exportFleetLayout() {
    return this.ships
      .filter(s => s.placed && s.occupiedCells.length > 0)
      .map(s => ({
        id: s.id,
        horizontal: s.horizontal,
        cells: s.occupiedCells.map(({ r, c }) => ({ r, c }))
      }));
  }

  /**
   * Applies a remote opponent's revealed fleet layout while preserving all recorded shot states.
   */
  applyFleetLayout(fleetData) {
    if (!Array.isArray(fleetData)) return;
    for (const item of fleetData) {
      const ship = this.getShipById(item.id);
      if (!ship || !Array.isArray(item.cells) || item.cells.length !== ship.size) continue;
      const validCells = item.cells.every(
        cell =>
          Number.isInteger(cell.r) &&
          Number.isInteger(cell.c) &&
          cell.r >= 0 &&
          cell.r < this.gridSize &&
          cell.c >= 0 &&
          cell.c < this.gridSize
      );
      if (!validCells) continue;

      ship.horizontal = Boolean(item.horizontal);
      ship.occupy(item.cells.map(({ r, c }) => ({ r, c })));
      for (const { r, c } of ship.occupiedCells) {
        const gridCell = this.grid[r][c];
        gridCell.shipId = ship.id;
        if (gridCell.state === CELL_STATES.EMPTY) {
          gridCell.state = CELL_STATES.SHIP;
        } else if (gridCell.state === CELL_STATES.HIT) {
          ship.registerHit(r, c);
        }
      }
    }
  }

  /**
   * Records an attack result returned by a remote P2P defender on our local tracking board.
   */
  recordRemoteAttackResult(r, c, result) {
    if (r < 0 || r >= this.gridSize || c < 0 || c >= this.gridSize) return;
    const key = `${r},${c}`;
    this.shotsReceived.add(key);

    if (result.hit) {
      this.grid[r][c].state = CELL_STATES.HIT;
      if (result.sunk && result.shipId && Array.isArray(result.shipCells)) {
        const ship = this.getShipById(result.shipId);
        if (ship) {
          ship.horizontal = Boolean(result.shipHorizontal);
          ship.occupy(result.shipCells.map(cell => ({ r: cell.r, c: cell.c })));
          for (const cell of ship.occupiedCells) {
            if (cell.r >= 0 && cell.r < this.gridSize && cell.c >= 0 && cell.c < this.gridSize) {
              this.grid[cell.r][cell.c].shipId = ship.id;
              this.grid[cell.r][cell.c].state = CELL_STATES.HIT;
              ship.registerHit(cell.r, cell.c);
            }
          }
        }
      }
    } else {
      this.grid[r][c].state = CELL_STATES.MISS;
    }

    if (Array.isArray(result.fullFleet)) {
      this.applyFleetLayout(result.fullFleet);
    }
  }

  /**
   * Serializes complete board state (ship placements + received shots) for local persistence.
   */
  serialize() {
    return {
      ships: this.exportFleetLayout(),
      shots: Array.from(this.shotsReceived)
    };
  }

  /**
   * Restores a serialized board state with full coordinate validation and invariant integrity.
   */
  deserialize(data) {
    if (!data || typeof data !== 'object') return false;
    this.reset();

    if (Array.isArray(data.ships)) {
      for (const item of data.ships) {
        const ship = this.getShipById(item.id);
        if (!ship || !Array.isArray(item.cells) || item.cells.length !== ship.size) continue;
        const horizontal = Boolean(item.horizontal);
        const sorted = [...item.cells].sort((a, b) => (horizontal ? a.c - b.c : a.r - b.r));
        const origin = sorted[0];
        if (!origin || !Number.isInteger(origin.r) || !Number.isInteger(origin.c)) continue;
        this.placeShip(ship, origin.r, origin.c, horizontal);
      }
    }

    if (Array.isArray(data.shots)) {
      for (const key of data.shots) {
        if (typeof key !== 'string') continue;
        const [rStr, cStr] = key.split(',');
        const r = Number(rStr);
        const c = Number(cStr);
        if (Number.isInteger(r) && Number.isInteger(c)) {
          this.receiveAttack(r, c);
        }
      }
    }

    return true;
  }

  allShipsSunk() {
    return this.ships.every(s => s.isSunk());
  }

  getUnshotCells() {
    const list = [];
    for (let r = 0; r < this.gridSize; r++) {
      for (let c = 0; c < this.gridSize; c++) {
        if (!this.shotsReceived.has(`${r},${c}`)) {
          list.push({ r, c });
        }
      }
    }
    return list;
  }
}
