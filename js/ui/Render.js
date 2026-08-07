// UI Renderer Component for Battleship Grids & Dynamic Elements

import { GRID_SIZE, CELL_STATES } from '../config.js';

export class UIRenderer {
  constructor() {
    this.placementGridEl = document.getElementById('placement-grid');
    this.playerGridEl = document.getElementById('player-grid');
    this.targetGridEl = document.getElementById('target-grid');
    this.shipDockEl = document.getElementById('ship-dock');
    this.turnBannerEl = document.getElementById('turn-banner');
    this.privacyOverlayEl = document.getElementById('privacy-overlay');
    this.answerGridEl = document.getElementById('answer-grid');
  }

  // Create HTML Grid Table
  buildGridContainer(containerEl, isTargetBoard = false, onCellClick = null, onCellHover = null) {
    if (!containerEl) return;
    containerEl.innerHTML = '';

    // Header row (A-H)
    const headerRow = document.createElement('div');
    headerRow.className = 'grid-row header-row';
    const cornerCell = document.createElement('div');
    cornerCell.className = 'cell header-cell';
    headerRow.appendChild(cornerCell);

    for (let c = 0; c < GRID_SIZE; c++) {
      const colCell = document.createElement('div');
      colCell.className = 'cell header-cell';
      colCell.textContent = String.fromCharCode(65 + c); // A, B, C...
      headerRow.appendChild(colCell);
    }
    containerEl.appendChild(headerRow);

    // Data rows
    for (let r = 0; r < GRID_SIZE; r++) {
      const row = document.createElement('div');
      row.className = 'grid-row';

      const rowLabel = document.createElement('div');
      rowLabel.className = 'cell header-cell';
      rowLabel.textContent = r + 1; // 1, 2, 3...
      row.appendChild(rowLabel);

      for (let c = 0; c < GRID_SIZE; c++) {
        const cell = document.createElement('div');
        cell.className = 'cell grid-cell';
        cell.dataset.row = r;
        cell.dataset.col = c;

        if (onCellClick) {
          cell.addEventListener('click', (e) => onCellClick(r, c, isTargetBoard, e));
        }

        if (onCellHover) {
          cell.addEventListener('mouseenter', () => onCellHover(r, c, true));
          cell.addEventListener('mouseleave', () => onCellHover(r, c, false));
        }

        row.appendChild(cell);
      }
      containerEl.appendChild(row);
    }
  }

  // Helper to determine ship cell position for bow/stern rounded styling
  getShipCellClass(board, ship, r, c) {
    const isHoriz = ship.horizontal;
    const cells = ship.occupiedCells;
    if (cells.length === 0) return '';

    const sorted = [...cells].sort((a, b) => isHoriz ? a.c - b.c : a.r - b.r);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];

    if (r === first.r && c === first.c) {
      return isHoriz ? 'ship-bow-h' : 'ship-bow-v';
    } else if (r === last.r && c === last.c) {
      return isHoriz ? 'ship-stern-h' : 'ship-stern-v';
    }
    return '';
  }

  // Render Placement Board State
  renderPlacementBoard(board, selectedShip = null, hoverInfo = null) {
    if (!this.placementGridEl) return;

    const cells = this.placementGridEl.querySelectorAll('.grid-cell');
    cells.forEach(cell => {
      const r = parseInt(cell.dataset.row);
      const c = parseInt(cell.dataset.col);
      const cellData = board.grid[r][c];

      cell.className = 'cell grid-cell';
      cell.removeAttribute('style');

      if (cellData.shipId) {
        const ship = board.getShipById(cellData.shipId);
        cell.classList.add('has-ship');
        if (ship) {
          const hullClass = this.getShipCellClass(board, ship, r, c);
          if (hullClass) cell.classList.add(hullClass);
        }
      }
    });

    // Render placement preview hover
    if (selectedShip && hoverInfo && hoverInfo.hovering) {
      const { r: startR, c: startC, isHorizontal } = hoverInfo;
      const valid = board.canPlaceShip(selectedShip, startR, startC, isHorizontal);

      for (let i = 0; i < selectedShip.size; i++) {
        const r = isHorizontal ? startR : startR + i;
        const c = isHorizontal ? startC + i : startC;

        if (r >= 0 && r < GRID_SIZE && c >= 0 && c < GRID_SIZE) {
          const targetCell = this.placementGridEl.querySelector(`[data-row="${r}"][data-col="${c}"]`);
          if (targetCell) {
            targetCell.classList.add(valid ? 'preview-valid' : 'preview-invalid');
          }
        }
      }
    }
  }

  // Render Battle Board (Player's Fleet) with Classic Red/White Pegs
  renderPlayerBoard(board) {
    if (!this.playerGridEl) return;
    const cells = this.playerGridEl.querySelectorAll('.grid-cell');

    cells.forEach(cell => {
      const r = parseInt(cell.dataset.row);
      const c = parseInt(cell.dataset.col);
      const cellData = board.grid[r][c];

      cell.className = 'cell grid-cell';
      cell.innerHTML = '';
      cell.removeAttribute('style');

      if (cellData.shipId) {
        const ship = board.getShipById(cellData.shipId);
        cell.classList.add('has-ship');
        if (ship) {
          const hullClass = this.getShipCellClass(board, ship, r, c);
          if (hullClass) cell.classList.add(hullClass);

          if (ship.isSunk()) {
            cell.classList.add('ship-sunk');
          }
        }
      }

      // Classic Peg Markers
      if (cellData.state === CELL_STATES.HIT) {
        cell.innerHTML = '<div class="peg peg-red" title="명중 (Hit)"></div>';
      } else if (cellData.state === CELL_STATES.MISS) {
        cell.innerHTML = '<div class="peg peg-white" title="빗나감 (Miss)"></div>';
      }
    });
  }

  // Render Target Radar Board with Classic Red/White Pegs
  renderTargetBoard(opponentBoard, isMyTurn = true) {
    if (!this.targetGridEl) return;
    const cells = this.targetGridEl.querySelectorAll('.grid-cell');

    cells.forEach(cell => {
      const r = parseInt(cell.dataset.row);
      const c = parseInt(cell.dataset.col);
      const cellData = opponentBoard.grid[r][c];
      const shotKey = `${r},${c}`;
      const isShot = opponentBoard.shotsReceived.has(shotKey);

      cell.className = 'cell grid-cell target-cell';
      cell.innerHTML = '';

      if (!isMyTurn) {
        cell.classList.add('disabled-radar');
      }

      if (isShot) {
        if (cellData.state === CELL_STATES.HIT) {
          cell.innerHTML = '<div class="peg peg-red" title="명중 (Hit)"></div>';
          if (cellData.shipId) {
            const ship = opponentBoard.getShipById(cellData.shipId);
            if (ship && ship.isSunk()) {
              cell.classList.add('ship-sunk');
            }
          }
        } else if (cellData.state === CELL_STATES.MISS) {
          cell.innerHTML = '<div class="peg peg-white" title="빗나감 (Miss)"></div>';
        }
      }
    });
  }

  // Render Final Answer Sheet Board (Full Opponent Board Revealed)
  renderAnswerSheetBoard(opponentBoard) {
    if (!this.answerGridEl) return;
    this.buildGridContainer(this.answerGridEl, false);
    const cells = this.answerGridEl.querySelectorAll('.grid-cell');

    cells.forEach(cell => {
      const r = parseInt(cell.dataset.row);
      const c = parseInt(cell.dataset.col);
      const cellData = opponentBoard.grid[r][c];

      cell.className = 'cell grid-cell';
      cell.innerHTML = '';

      // Reveal Opponent's Ships!
      if (cellData.shipId) {
        const ship = opponentBoard.getShipById(cellData.shipId);
        cell.classList.add('has-ship');
        if (ship) {
          const hullClass = this.getShipCellClass(opponentBoard, ship, r, c);
          if (hullClass) cell.classList.add(hullClass);
        }
      }

      // Overlay Hit / Miss Pegs
      if (cellData.state === CELL_STATES.HIT) {
        cell.innerHTML = '<div class="peg peg-red" title="명중"></div>';
      } else if (cellData.state === CELL_STATES.MISS) {
        cell.innerHTML = '<div class="peg peg-white" title="빗나감"></div>';
      }
    });
  }

  // Render Ship Inventory Dock
  renderShipDock(board, selectedShipId, onSelectShip) {
    if (!this.shipDockEl) return;
    this.shipDockEl.innerHTML = '';

    board.ships.forEach(ship => {
      const card = document.createElement('div');
      card.className = `ship-card ${ship.placed ? 'placed' : ''} ${ship.id === selectedShipId ? 'selected' : ''}`;
      card.style.borderColor = ship.color;

      card.innerHTML = `
        <div class="ship-info">
          <span class="ship-icon">${ship.icon}</span>
          <span class="ship-name">${ship.name}</span>
          <span class="ship-size">(${ship.size}칸)</span>
        </div>
        <div class="ship-status">${ship.placed ? '배치됨 ✓' : '대기중'}</div>
      `;

      card.addEventListener('click', () => {
        if (!ship.placed && onSelectShip) {
          onSelectShip(ship);
        }
      });

      this.shipDockEl.appendChild(card);
    });
  }

  // Render Fleet Sunk Status Summary
  renderFleetStatus(containerId, board, titleText) {
    const container = document.getElementById(containerId);
    if (!container) return;

    let html = `<div class="status-title">${titleText}</div><div class="status-list">`;
    board.ships.forEach(ship => {
      const sunk = ship.isSunk();
      html += `
        <div class="status-item ${sunk ? 'sunk' : 'active'}" style="border-left-color: ${ship.color}">
          <span>${ship.icon} ${ship.name}</span>
          <span>${sunk ? '🚨 침몰' : '✅ 무사'}</span>
        </div>
      `;
    });
    html += `</div>`;
    container.innerHTML = html;
  }

  // Privacy Overlay (Pass & Play Automatic Curtain Cover)
  showPrivacyOverlay(nextPlayerName, onReady) {
    if (!this.privacyOverlayEl) return;
    this.privacyOverlayEl.classList.remove('hidden');

    this.privacyOverlayEl.innerHTML = `
      <div class="overlay-card glow-box">
        <div class="overlay-icon">🔒</div>
        <h2>턴 완료 및 보안 가림막</h2>
        <p><strong class="highlight-pname">${nextPlayerName}</strong> 님에게 기기를 전달하세요.</p>
        <p class="sub-text">상대방이 준비되면 아래 버튼을 눌러 다음 턴을 진행하세요.</p>
        <button id="btn-ready-turn" class="btn btn-primary btn-large">턴 확인 및 맵 열기 🔓</button>
      </div>
    `;

    document.getElementById('btn-ready-turn').addEventListener('click', () => {
      this.privacyOverlayEl.classList.add('hidden');
      if (onReady) onReady();
    });
  }
}
