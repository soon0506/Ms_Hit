// Board Model Class for 10x10 Battleship Grid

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
