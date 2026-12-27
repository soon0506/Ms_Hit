// Ship Model Class

export class Ship {
  constructor(config) {
    this.id = config.id;
    this.name = config.name;
    this.shortName = config.shortName || config.name;
    this.size = config.size;
    this.color = config.color;
    this.icon = config.icon;
    
    this.placed = false;
    this.horizontal = true; // true = horizontal, false = vertical
    this.occupiedCells = []; // array of { r, c }
    this.hits = new Set();    // set of cell keys "r,c" hit
  }

  occupy(cells) {
    this.occupiedCells = cells;
    this.placed = true;
  }

  clearPlacement() {
    this.occupiedCells = [];
    this.placed = false;
    this.hits.clear();
  }

  registerHit(r, c) {
    const key = `${r},${c}`;
    if (this.occupiedCells.some(cell => cell.r === r && cell.c === c)) {
      this.hits.add(key);
      return true;
    }
    return false;
  }

  isSunk() {
    return this.placed && this.hits.size >= this.size;
  }
}
