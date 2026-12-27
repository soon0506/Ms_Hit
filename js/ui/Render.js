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

  // Create HTML Grid Table with ARIA & Keyboard Navigation
  buildGridContainer(containerEl, isTargetBoard = false, onCellClick = null, onCellHover = null, options = {}) {
    if (!containerEl) return;
    containerEl.innerHTML = '';

    const interactive = Boolean(onCellClick || options.interactive);

    // Header row (A-H)
    const headerRow = document.createElement('div');
    headerRow.className = 'grid-row header-row';
    headerRow.setAttribute('role', 'row');
    const cornerCell = document.createElement('div');
    cornerCell.className = 'cell header-cell';
    cornerCell.setAttribute('role', 'columnheader');
    cornerCell.setAttribute('aria-hidden', 'true');
    headerRow.appendChild(cornerCell);

    for (let c = 0; c < GRID_SIZE; c++) {
      const colCell = document.createElement('div');
      colCell.className = 'cell header-cell';
      colCell.setAttribute('role', 'columnheader');
      colCell.textContent = String.fromCharCode(65 + c); // A..H
      headerRow.appendChild(colCell);
    }
    containerEl.appendChild(headerRow);

    // Data rows
    for (let r = 0; r < GRID_SIZE; r++) {
      const row = document.createElement('div');
      row.className = 'grid-row';
      row.setAttribute('role', 'row');

      const rowLabel = document.createElement('div');
      rowLabel.className = 'cell header-cell';
      rowLabel.setAttribute('role', 'rowheader');
      rowLabel.textContent = String(r + 1); // 1..8
      row.appendChild(rowLabel);

      for (let c = 0; c < GRID_SIZE; c++) {
        const cell = document.createElement('div');
        cell.className = 'cell grid-cell';
        cell.dataset.row = String(r);
        cell.dataset.col = String(c);
        cell.setAttribute('role', 'gridcell');
        cell.setAttribute('aria-label', `${String.fromCharCode(65 + c)}${r + 1}`);

        if (interactive) {
          cell.tabIndex = (r === 0 && c === 0) ? 0 : -1;
          cell.addEventListener('keydown', (e) => {
            let nr = r;
            let nc = c;
            if (e.key === 'ArrowUp') nr = Math.max(0, r - 1);
            else if (e.key === 'ArrowDown') nr = Math.min(GRID_SIZE - 1, r + 1);
            else if (e.key === 'ArrowLeft') nc = Math.max(0, c - 1);
            else if (e.key === 'ArrowRight') nc = Math.min(GRID_SIZE - 1, c + 1);
            else if ((e.key === 'Enter' || e.key === ' ') && onCellClick) {
              e.preventDefault();
              onCellClick(r, c, isTargetBoard, e);
              return;
            } else {
              return;
            }

            e.preventDefault();
            const nextCell = containerEl.querySelector(`[data-row="${nr}"][data-col="${nc}"]`);
            if (nextCell) {
              cell.tabIndex = -1;
              nextCell.tabIndex = 0;
              nextCell.focus();
              if (onCellHover) onCellHover(nr, nc, true);
            }
          });
        }

        if (onCellClick) {
          cell.addEventListener('click', (e) => onCellClick(r, c, isTargetBoard, e));
        }

        if (onCellHover) {
          cell.addEventListener('mouseenter', () => onCellHover(r, c, true));
          cell.addEventListener('mouseleave', () => onCellHover(r, c, false));
          cell.addEventListener('focus', () => onCellHover(r, c, true));
          cell.addEventListener('blur', () => onCellHover(r, c, false));
        }

        row.appendChild(cell);
      }
      containerEl.appendChild(row);
    }
  }

  // Helper to determine ship cell position for bow/stern rounded styling
  getShipCellPosition(ship, r, c) {
    const isHoriz = ship.horizontal;
    const cells = ship.occupiedCells;
    if (cells.length === 0) return { hullClass: '', isBow: false };

    const sorted = [...cells].sort((a, b) => (isHoriz ? a.c - b.c : a.r - b.r));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];

    if (r === first.r && c === first.c) {
      return { hullClass: isHoriz ? 'ship-bow-h' : 'ship-bow-v', isBow: true };
    }
    if (r === last.r && c === last.c) {
      return { hullClass: isHoriz ? 'ship-stern-h' : 'ship-stern-v', isBow: false };
    }
    return { hullClass: '', isBow: false };
  }

  // Render Placement Board State with Per-Ship Color, Bow Badge & Hull-Shaped Preview
  renderPlacementBoard(board, options = {}) {
    if (!this.placementGridEl) return;
    const {
      selectedShip = null,
      preview = null,
      lastPlacedShipId = null,
      shakeShipId = null
    } = options;

    const cells = this.placementGridEl.querySelectorAll('.grid-cell');
    cells.forEach(cell => {
      const r = parseInt(cell.dataset.row, 10);
      const c = parseInt(cell.dataset.col, 10);
      const cellData = board.grid[r][c];
      const coord = `${String.fromCharCode(65 + c)}${r + 1}`;

      cell.className = 'cell grid-cell';
      cell.innerHTML = '';
      cell.removeAttribute('style');
      cell.setAttribute('aria-label', coord);

      if (cellData.shipId) {
        const ship = board.getShipById(cellData.shipId);
        cell.classList.add('has-ship');
        if (ship) {
          cell.style.setProperty('--ship-color', ship.color);
          const { hullClass, isBow } = this.getShipCellPosition(ship, r, c);
          if (hullClass) cell.classList.add(hullClass);

          if (isBow) {
            const badge = document.createElement('span');
            badge.className = 'ship-cell-badge';
            badge.setAttribute('aria-hidden', 'true');
            badge.textContent = ship.icon;
            cell.appendChild(badge);
          }

          if (selectedShip && selectedShip.placed && selectedShip.id === ship.id) {
            cell.classList.add('ship-selected');
          }
          if (lastPlacedShipId === ship.id) {
            cell.classList.add('ship-just-placed');
          }
          if (shakeShipId === ship.id) {
            cell.classList.add('ship-shake');
          }

          cell.setAttribute('aria-label', `${coord} ${ship.shortName} 배치됨`);
        }
      }
    });

    // Render hull-shaped ghost preview for mouse hover or touch drag
    if (preview && preview.ship) {
      const { ship, startR, startC, isHorizontal, valid } = preview;

      for (let i = 0; i < ship.size; i++) {
        const r = isHorizontal ? startR : startR + i;
        const c = isHorizontal ? startC + i : startC;

        if (r >= 0 && r < GRID_SIZE && c >= 0 && c < GRID_SIZE) {
          const targetCell = this.placementGridEl.querySelector(`[data-row="${r}"][data-col="${c}"]`);
          if (targetCell) {
            targetCell.classList.add(valid ? 'preview-valid' : 'preview-invalid');
            if (i === 0) {
              targetCell.classList.add(isHorizontal ? 'ship-bow-h' : 'ship-bow-v');
            } else if (i === ship.size - 1) {
              targetCell.classList.add(isHorizontal ? 'ship-stern-h' : 'ship-stern-v');
            }

            // Clearly mark colliding cells with X when invalid
            const occupant = board.grid[r][c].shipId;
            if (!valid && occupant && occupant !== ship.id) {
              targetCell.innerHTML = '';
              const mark = document.createElement('span');
              mark.className = 'preview-x';
              mark.setAttribute('aria-hidden', 'true');
              mark.textContent = '✕';
              targetCell.appendChild(mark);
            }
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
      const r = parseInt(cell.dataset.row, 10);
      const c = parseInt(cell.dataset.col, 10);
      const cellData = board.grid[r][c];
      const coord = `${String.fromCharCode(65 + c)}${r + 1}`;

      cell.className = 'cell grid-cell';
      cell.innerHTML = '';
      cell.removeAttribute('style');

      let labelParts = [coord];

      if (cellData.shipId) {
        const ship = board.getShipById(cellData.shipId);
        cell.classList.add('has-ship');
        if (ship) {
          cell.style.setProperty('--ship-color', ship.color);
          const { hullClass } = this.getShipCellPosition(ship, r, c);
          if (hullClass) cell.classList.add(hullClass);
          labelParts.push(ship.shortName);

          if (ship.isSunk()) {
            cell.classList.add('ship-sunk');
            labelParts.push('침몰');
          }
        }
      }

      // Classic Peg Markers
      if (cellData.state === CELL_STATES.HIT) {
        const peg = document.createElement('div');
        peg.className = 'peg peg-red';
        peg.title = '명중 (Hit)';
        cell.appendChild(peg);
        labelParts.push('명중');
      } else if (cellData.state === CELL_STATES.MISS) {
        const peg = document.createElement('div');
        peg.className = 'peg peg-white';
        peg.title = '빗나감 (Miss)';
        cell.appendChild(peg);
        labelParts.push('빗나감');
      }

      cell.setAttribute('aria-label', labelParts.join(' '));
    });
  }

  // Render Target Radar Board with Classic Red/White Pegs
  renderTargetBoard(opponentBoard, isMyTurn = true) {
    if (!this.targetGridEl) return;
    const cells = this.targetGridEl.querySelectorAll('.grid-cell');

    cells.forEach(cell => {
      const r = parseInt(cell.dataset.row, 10);
      const c = parseInt(cell.dataset.col, 10);
      const cellData = opponentBoard.grid[r][c];
      const shotKey = `${r},${c}`;
      const isShot = opponentBoard.shotsReceived.has(shotKey);
      const coord = `${String.fromCharCode(65 + c)}${r + 1}`;

      cell.className = 'cell grid-cell target-cell';
      cell.innerHTML = '';
      cell.removeAttribute('style');

      if (!isMyTurn || isShot) {
        cell.classList.add('disabled-radar');
      }

      let label = `${coord} 타격 가능`;

      if (isShot) {
        if (cellData.state === CELL_STATES.HIT) {
          const peg = document.createElement('div');
          peg.className = 'peg peg-red';
          peg.title = '명중 (Hit)';
          cell.appendChild(peg);
          label = `${coord} 명중`;

          if (cellData.shipId) {
            const ship = opponentBoard.getShipById(cellData.shipId);
            if (ship && ship.isSunk()) {
              cell.classList.add('ship-sunk');
              label = `${coord} ${ship.shortName} 침몰`;
            }
          }
        } else if (cellData.state === CELL_STATES.MISS) {
          const peg = document.createElement('div');
          peg.className = 'peg peg-white';
          peg.title = '빗나감 (Miss)';
          cell.appendChild(peg);
          label = `${coord} 빗나감`;
        }
      } else if (!isMyTurn) {
        label = `${coord} 대기 중`;
      }

      cell.setAttribute('aria-label', label);
    });
  }

  // Render Final Answer Sheet Board (Full Opponent Board Revealed)
  renderAnswerSheetBoard(opponentBoard) {
    if (!this.answerGridEl) return;
    this.buildGridContainer(this.answerGridEl, false);
    const cells = this.answerGridEl.querySelectorAll('.grid-cell');

    cells.forEach(cell => {
      const r = parseInt(cell.dataset.row, 10);
      const c = parseInt(cell.dataset.col, 10);
      const cellData = opponentBoard.grid[r][c];

      cell.className = 'cell grid-cell';
      cell.innerHTML = '';
      cell.removeAttribute('style');

      // Reveal Opponent's Ships!
      if (cellData.shipId) {
        const ship = opponentBoard.getShipById(cellData.shipId);
        cell.classList.add('has-ship');
        if (ship) {
          cell.style.setProperty('--ship-color', ship.color);
          const { hullClass } = this.getShipCellPosition(ship, r, c);
          if (hullClass) cell.classList.add(hullClass);
          if (ship.isSunk()) cell.classList.add('ship-sunk');
        }
      }

      // Overlay Hit / Miss Pegs
      if (cellData.state === CELL_STATES.HIT) {
        const peg = document.createElement('div');
        peg.className = 'peg peg-red';
        peg.title = '명중';
        cell.appendChild(peg);
      } else if (cellData.state === CELL_STATES.MISS) {
        const peg = document.createElement('div');
        peg.className = 'peg peg-white';
        peg.title = '빗나감';
        cell.appendChild(peg);
      }
    });
  }

  // Render Ship Inventory Dock with Visual Miniature Hull Blocks
  renderShipDock(board, selectedShipId, onSelectShip) {
    if (!this.shipDockEl) return;
    this.shipDockEl.innerHTML = '';

    board.ships.forEach(ship => {
      const isSelected = ship.id === selectedShipId;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `ship-card ${ship.placed ? 'placed' : ''} ${isSelected ? 'selected' : ''}`;
      card.style.setProperty('--ship-color', ship.color);
      card.setAttribute('aria-pressed', String(isSelected));

      const topRow = document.createElement('div');
      topRow.className = 'ship-card-top';

      const info = document.createElement('div');
      info.className = 'ship-info';
      const iconSpan = document.createElement('span');
      iconSpan.setAttribute('aria-hidden', 'true');
      iconSpan.textContent = ship.icon;
      const nameSpan = document.createElement('span');
      nameSpan.textContent = ship.shortName;
      const sizeSpan = document.createElement('span');
      sizeSpan.className = 'ship-size-label';
      sizeSpan.textContent = `${ship.size}칸`;
      info.append(iconSpan, nameSpan, sizeSpan);

      const status = document.createElement('span');
      status.className = 'ship-status';
      if (isSelected) {
        status.textContent = ship.placed ? '수정 중' : '배치 중';
      } else if (ship.placed) {
        status.textContent = '완료 ✓';
      } else {
        status.textContent = '대기';
      }

      topRow.append(info, status);

      // Visual segmented hull blocks
      const blocks = document.createElement('div');
      blocks.className = 'ship-blocks';
      blocks.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < ship.size; i++) {
        const seg = document.createElement('span');
        seg.className = 'ship-block';
        blocks.appendChild(seg);
      }

      card.append(topRow, blocks);

      card.addEventListener('click', () => {
        if (onSelectShip) onSelectShip(ship);
      });

      this.shipDockEl.appendChild(card);
    });
  }

  // Render Fleet Sunk Status Summary (Safe DOM construction)
  renderFleetStatus(containerId, board, titleText) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '';

    const title = document.createElement('div');
    title.className = 'status-title';
    title.textContent = titleText;

    const list = document.createElement('div');
    list.className = 'status-list';

    board.ships.forEach(ship => {
      const sunk = ship.isSunk();
      const item = document.createElement('div');
      item.className = `status-item ${sunk ? 'sunk' : 'active'}`;
      item.style.borderLeftColor = ship.color;

      const left = document.createElement('span');
      left.textContent = `${ship.icon} ${ship.name}`;

      const right = document.createElement('span');
      right.textContent = sunk ? '🚨 침몰' : '✅ 무사';

      item.append(left, right);
      list.appendChild(item);
    });

    container.append(title, list);
  }

  // Privacy Overlay (Pass & Play Automatic Security Curtain using Native <dialog>)
  showPrivacyOverlay(nextPlayerName, onReady) {
    const dialog = this.privacyOverlayEl;
    if (!dialog) return;

    dialog.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'overlay-card glow-box';

    const icon = document.createElement('div');
    icon.className = 'overlay-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '🔒';

    const heading = document.createElement('h1');
    heading.id = 'privacy-title';
    heading.className = 'dialog-heading';
    heading.textContent = '턴 완료 및 보안 가림막';

    const pMain = document.createElement('p');
    pMain.style.marginTop = '12px';
    const strongName = document.createElement('strong');
    strongName.className = 'highlight-pname';
    strongName.textContent = nextPlayerName;
    pMain.append(strongName, document.createTextNode(' 님에게 기기를 전달하세요.'));

    const pSub = document.createElement('p');
    pSub.className = 'sub-text';
    pSub.textContent = '상대방이 준비되면 아래 버튼을 눌러 다음 턴을 진행하세요.';

    const btn = document.createElement('button');
    btn.id = 'btn-ready-turn';
    btn.type = 'button';
    btn.className = 'btn btn-primary btn-large';
    btn.autofocus = true;
    btn.textContent = '턴 확인 및 맵 열기 🔓';

    card.append(icon, heading, pMain, pSub, btn);
    dialog.appendChild(card);

    const preventCancel = (e) => e.preventDefault();
    dialog.addEventListener('cancel', preventCancel);

    btn.addEventListener('click', () => {
      dialog.removeEventListener('cancel', preventCancel);
      if (dialog.open) dialog.close();
      dialog.innerHTML = '';
      if (onReady) onReady();
    });

    if (!dialog.open) {
      dialog.showModal();
    }
  }

  hidePrivacyOverlay() {
    const dialog = this.privacyOverlayEl;
    if (dialog) {
      if (dialog.open) dialog.close();
      dialog.innerHTML = '';
    }
  }
}
