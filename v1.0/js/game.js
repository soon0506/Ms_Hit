// Battleship Main Game Engine & Controller

import { GAME_MODES, CELL_STATES } from './config.js';
import { Board } from './models/Board.js';
import { TacticalAI } from './ai/TacticalAI.js';
import { PeerNet } from './network/PeerNet.js';
import { UIRenderer } from './ui/Render.js';
import { FXEngine } from './ui/FX.js';
import { soundEngine } from './audio.js';

const TUTORIAL_SLIDES = [
  {
    icon: '🎯',
    title: '1. 게임의 승리 목표',
    desc: '8x8 전술 타격 레이더에서 상대방의 함선 4척(항공모함, 전함, 순양함, 구축함)의 숨겨진 위치를 먼저 모두 찾아 격침시키는 플레이어가 승리합니다!'
  },
  {
    icon: '🚢',
    title: '2. 함대 배치 방법',
    desc: '게임 시작 전, 내 진지에 4척의 함선을 가로/세로 방향으로 자유롭게 배치하세요. [자동 배치 🎲] 버튼을 누르면 1초 만에 랜덤으로 배치할 수 있습니다.'
  },
  {
    icon: '📍',
    title: '3. 핀 마커 & 1발씩 번갈아 사격 룰',
    desc: '• <strong style="color: #ff5555;">🔴 빨간색 핀</strong>: 적 함선 명중 (Hit)<br>• <strong style="color: #ffffff;">⚪ 흰색 핀</strong>: 빗나감 (Miss)<br><strong>규칙:</strong> 명중 여부와 상관없이 무조건 서로 1발씩 번갈아 가며 사격합니다!'
  },
  {
    icon: '📱',
    title: '4. 다양한 게임 모드',
    desc: '• <strong>📱 기기 1대 모드</strong>: 화면을 전달할 때 자동 가림막(암막)이 작동하여 딸/친구와 보안 대전!<br>• <strong>🤖 AI 대전 모드</strong>: 스마트 탐색 인공지능과 1인 연습!<br>• <strong>🌐 2기기 모드</strong>: 6자리 방 코드로 스마트폰 2대 실시간 대전!'
  }
];

class GameController {
  constructor() {
    this.mode = GAME_MODES.PASS_AND_PLAY;
    this.currentPhase = 'MODE_SELECT'; // MODE_SELECT, PLACEMENT, BATTLE, GAME_OVER

    this.player1Board = new Board();
    this.player2Board = new Board();

    this.activePlayerIndex = 0; // 0 = Player 1 (Local), 1 = Player 2 / AI
    this.selectedShip = null;
    this.isHorizontal = true;
    this.hoveringCell = { r: 0, c: 0, hovering: false };

    this.ai = new TacticalAI('smart');
    this.net = null;
    this.ui = new UIRenderer();
    this.fx = new FXEngine('fx-canvas');

    this.isProcessingShot = false;
    this.tutorialSlideIdx = 0;

    this.initEventListeners();
  }

  initEventListeners() {
    // Mode Select Buttons
    document.getElementById('btn-mode-pass').addEventListener('click', () => {
      this.startMode(GAME_MODES.PASS_AND_PLAY);
    });

    document.getElementById('btn-mode-ai').addEventListener('click', () => {
      this.startMode(GAME_MODES.VS_AI);
    });

    document.getElementById('btn-mode-remote').addEventListener('click', () => {
      this.showRemoteModal();
    });

    // Tutorial Buttons
    const openTut = () => this.showTutorialModal();
    document.getElementById('btn-tutorial').addEventListener('click', openTut);
    document.getElementById('btn-menu-tutorial').addEventListener('click', openTut);
    document.getElementById('btn-close-tutorial').addEventListener('click', () => {
      document.getElementById('modal-tutorial').classList.add('hidden');
    });

    document.getElementById('btn-tut-prev').addEventListener('click', () => {
      if (this.tutorialSlideIdx > 0) {
        this.tutorialSlideIdx--;
        this.renderTutorialSlide();
      }
    });

    document.getElementById('btn-tut-next').addEventListener('click', () => {
      if (this.tutorialSlideIdx < TUTORIAL_SLIDES.length - 1) {
        this.tutorialSlideIdx++;
        this.renderTutorialSlide();
      } else {
        document.getElementById('modal-tutorial').classList.add('hidden');
      }
    });

    // View Answer Sheet Button in Game Over Modal
    document.getElementById('btn-view-answers').addEventListener('click', () => {
      this.showAnswerSheetModal();
    });

    document.getElementById('btn-close-answer').addEventListener('click', () => {
      document.getElementById('modal-answer-sheet').classList.add('hidden');
    });

    // Audio Toggle Button
    const audioBtn = document.getElementById('btn-audio-toggle');
    if (audioBtn) {
      audioBtn.addEventListener('click', () => {
        const isMuted = soundEngine.toggleMute();
        audioBtn.textContent = isMuted ? '🔇 MUTE' : '🔊 SOUND';
        audioBtn.classList.toggle('muted', isMuted);
      });
    }

    // Ship Rotation Button
    document.getElementById('btn-rotate').addEventListener('click', () => {
      this.isHorizontal = !this.isHorizontal;
      document.getElementById('btn-rotate').textContent = `방향: ${this.isHorizontal ? '가로 ↔' : '세로 ↕'}`;
      this.updatePlacementUI();
    });

    // Auto Place Ships Button
    document.getElementById('btn-auto-place').addEventListener('click', () => {
      const activeBoard = this.getActivePlacementBoard();
      activeBoard.autoPlaceAllShips();
      this.selectedShip = null;
      soundEngine.playRadarPing();
      this.updatePlacementUI();
    });

    // Reset Ships Placement
    document.getElementById('btn-reset-place').addEventListener('click', () => {
      const activeBoard = this.getActivePlacementBoard();
      activeBoard.ships.forEach(s => activeBoard.removeShip(s));
      this.selectedShip = null;
      this.updatePlacementUI();
    });

    // Finish Placement / Start Battle
    document.getElementById('btn-start-battle').addEventListener('click', () => {
      this.onPlacementFinished();
    });

    // Restart / Back to Menu
    document.getElementById('btn-restart').addEventListener('click', () => {
      this.backToMenu();
    });
  }

  showTutorialModal() {
    this.tutorialSlideIdx = 0;
    document.getElementById('modal-tutorial').classList.remove('hidden');
    this.renderTutorialSlide();
  }

  renderTutorialSlide() {
    const slide = TUTORIAL_SLIDES[this.tutorialSlideIdx];
    const container = document.getElementById('tutorial-slide-container');
    if (container) {
      container.innerHTML = `
        <div class="tutorial-card">
          <div class="tut-icon">${slide.icon}</div>
          <h3 class="tut-slide-title">${slide.title}</h3>
          <p class="tut-slide-desc">${slide.desc}</p>
        </div>
      `;
    }

    // Dots
    const dotsEl = document.getElementById('tutorial-dots');
    if (dotsEl) {
      dotsEl.innerHTML = TUTORIAL_SLIDES.map((_, idx) => 
        `<div class="dot ${idx === this.tutorialSlideIdx ? 'active' : ''}"></div>`
      ).join('');
    }

    // Buttons
    document.getElementById('btn-tut-prev').style.visibility = this.tutorialSlideIdx === 0 ? 'hidden' : 'visible';
    const nextBtn = document.getElementById('btn-tut-next');
    if (this.tutorialSlideIdx === TUTORIAL_SLIDES.length - 1) {
      nextBtn.textContent = '이해했습니다! 👍';
    } else {
      nextBtn.textContent = '다음 ▶';
    }
  }

  showAnswerSheetModal() {
    document.getElementById('modal-gameover').classList.add('hidden');
    document.getElementById('modal-answer-sheet').classList.remove('hidden');

    const opponentBoard = (this.mode === GAME_MODES.PASS_AND_PLAY && this.activePlayerIndex === 1) 
      ? this.player1Board 
      : this.player2Board;

    this.ui.renderAnswerSheetBoard(opponentBoard);
  }

  startMode(mode) {
    this.mode = mode;
    this.player1Board.reset();
    this.player2Board.reset();
    this.ai.reset();

    this.activePlayerIndex = 0;
    this.selectedShip = null;
    this.isHorizontal = true;
    this.isProcessingShot = false;

    this.showScreen('screen-placement');
    this.currentPhase = 'PLACEMENT';

    if (this.mode === GAME_MODES.VS_AI) {
      // Auto place AI ships secretly on Player 2 board
      this.player2Board.autoPlaceAllShips();
    }

    this.setupPlacementGrid();
    this.updatePlacementUI();
  }

  getActivePlacementBoard() {
    return this.activePlayerIndex === 0 ? this.player1Board : this.player2Board;
  }

  getActivePlayerName() {
    if (this.mode === GAME_MODES.VS_AI) {
      return this.activePlayerIndex === 0 ? '플레이어 (나)' : '인공지능 (AI)';
    } else {
      return this.activePlayerIndex === 0 ? '플레이어 1' : '플레이어 2';
    }
  }

  setupPlacementGrid() {
    this.ui.buildGridContainer(
      document.getElementById('placement-grid'),
      false,
      (r, c) => this.handlePlacementCellClick(r, c),
      (r, c, hovering) => {
        this.hoveringCell = { r, c, hovering };
        this.updatePlacementUI();
      }
    );
  }

  handlePlacementCellClick(r, c) {
    const board = this.getActivePlacementBoard();

    // Select existing ship on grid if none selected
    const cellData = board.grid[r][c];
    if (cellData.shipId && !this.selectedShip) {
      const ship = board.getShipById(cellData.shipId);
      board.removeShip(ship);
      this.selectedShip = ship;
      soundEngine.playRadarPing();
      this.updatePlacementUI();
      return;
    }

    // Place selected ship
    if (this.selectedShip) {
      const placed = board.placeShip(this.selectedShip, r, c, this.isHorizontal);
      if (placed) {
        soundEngine.playSonarPulse();
        this.selectedShip = null;
      } else {
        soundEngine.playSplash();
      }
      this.updatePlacementUI();
    }
  }

  updatePlacementUI() {
    const board = this.getActivePlacementBoard();
    const titleEl = document.getElementById('placement-title');
    if (titleEl) {
      titleEl.textContent = `[${this.getActivePlayerName()}] 함대 배치 단계`;
    }

    this.ui.renderPlacementBoard(board, this.selectedShip, {
      ...this.hoveringCell,
      isHorizontal: this.isHorizontal
    });

    this.ui.renderShipDock(board, this.selectedShip ? this.selectedShip.id : null, (ship) => {
      this.selectedShip = ship;
      this.updatePlacementUI();
    });

    const ready = board.allShipsPlaced();
    const btnStart = document.getElementById('btn-start-battle');
    if (btnStart) {
      btnStart.disabled = !ready;
      btnStart.classList.toggle('glow-btn', ready);
    }
  }

  onPlacementFinished() {
    if (this.mode === GAME_MODES.PASS_AND_PLAY) {
      if (this.activePlayerIndex === 0) {
        // Player 1 finished placement -> Curtain overlay -> Player 2 placement
        this.ui.showPrivacyOverlay('플레이어 2 (함대 배치)', () => {
          this.activePlayerIndex = 1;
          this.selectedShip = null;
          this.setupPlacementGrid();
          this.updatePlacementUI();
        });
      } else {
        // Player 2 finished placement -> Curtain overlay ONE MORE TIME -> Hand back to Player 1 for Turn 1!
        this.ui.showPrivacyOverlay('플레이어 1 (전투 개시)', () => {
          this.activePlayerIndex = 0; // Player 1 starts Battle Turn 1
          this.startBattlePhase();
        });
      }
    } else if (this.mode === GAME_MODES.REMOTE_P2P) {
      if (this.net) {
        this.net.send({ type: 'FLEET_READY' });
      }
      this.startBattlePhase();
    } else {
      // vs AI mode
      this.startBattlePhase();
    }
  }

  startBattlePhase() {
    this.currentPhase = 'BATTLE';
    this.showScreen('screen-battle');

    this.setupBattleGrids();
    this.updateBattleUI();
    soundEngine.playSonarPulse();
  }

  setupBattleGrids() {
    // Player's Own Fleet Grid
    this.ui.buildGridContainer(document.getElementById('player-grid'), false);

    // Target Radar Grid
    this.ui.buildGridContainer(
      document.getElementById('target-grid'),
      true,
      (r, c) => this.handleTargetCellClick(r, c)
    );
  }

  handleTargetCellClick(r, c) {
    if (this.currentPhase !== 'BATTLE' || this.isProcessingShot) return;

    // In VS_AI mode, player can only shoot when activePlayerIndex === 0
    if (this.mode === GAME_MODES.VS_AI && this.activePlayerIndex !== 0) return;

    // Check if it's my turn in P2P mode
    if (this.mode === GAME_MODES.REMOTE_P2P && this.net) {
      const isMyTurn = (this.net.isHost && this.activePlayerIndex === 0) || (!this.net.isHost && this.activePlayerIndex === 1);
      if (!isMyTurn) return;
    }

    const opponentBoard = (this.mode === GAME_MODES.PASS_AND_PLAY && this.activePlayerIndex === 1) 
      ? this.player1Board 
      : this.player2Board;

    const shotKey = `${r},${c}`;
    if (opponentBoard.shotsReceived.has(shotKey)) {
      return; // Already targeted
    }

    this.isProcessingShot = true;

    // Launch Missile Attack!
    soundEngine.playLaunch();

    setTimeout(() => {
      const result = opponentBoard.receiveAttack(r, c);
      if (!result.valid) {
        this.isProcessingShot = false;
        return;
      }

      // Trigger FX Canvas
      const targetCellEl = document.querySelector(`#target-grid [data-row="${r}"][data-col="${c}"]`);
      if (targetCellEl) {
        const rect = targetCellEl.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;

        if (result.hit) {
          this.fx.spawnHitExplosion(centerX, centerY);
          soundEngine.playExplosion();
          if (result.sunk) {
            this.fx.spawnSunkShockwave(centerX, centerY);
            soundEngine.playSunkAlarm();
          }
        } else {
          this.fx.spawnWaterSplash(centerX, centerY);
          soundEngine.playSplash();
        }
      }

      this.updateBattleUI();

      // Remote P2P message transmission
      if (this.mode === GAME_MODES.REMOTE_P2P && this.net) {
        this.net.send({ type: 'ATTACK_SHOT', r, c, result });
      }

      // Check Win Condition
      if (result.allSunk) {
        this.isProcessingShot = false;
        this.handleGameOver(this.getActivePlayerName());
        return;
      }

      // STRICT 1-SHOT ALTERNATING TURN RULE: ALWAYS switch turn after EVERY shot!
      if (this.mode === GAME_MODES.VS_AI) {
        // Player shot 1 shot -> Always switch turn to AI after 1s
        this.activePlayerIndex = 1;
        this.updateBattleUI();
        setTimeout(() => this.executeAITurn(), 1000);
      } else if (this.mode === GAME_MODES.PASS_AND_PLAY) {
        // Allow 1.2s to view attack result (Red or White Peg), then auto curtain overlay
        setTimeout(() => {
          this.isProcessingShot = false;
          const nextIndex = this.activePlayerIndex === 0 ? 1 : 0;
          const nextName = nextIndex === 0 ? '플레이어 1' : '플레이어 2';
          
          this.ui.showPrivacyOverlay(nextName, () => {
            this.activePlayerIndex = nextIndex;
            this.updateBattleUI();
          });
        }, 1200);
      } else if (this.mode === GAME_MODES.REMOTE_P2P) {
        this.isProcessingShot = false;
        this.activePlayerIndex = this.activePlayerIndex === 0 ? 1 : 0;
        this.updateBattleUI();
      }
    }, 300);
  }

  executeAITurn() {
    if (this.currentPhase !== 'BATTLE' || this.activePlayerIndex !== 1) return;

    const target = this.ai.getNextTarget(this.player1Board);
    if (!target) return;

    soundEngine.playLaunch();

    setTimeout(() => {
      const result = this.player1Board.receiveAttack(target.r, target.c);
      this.ai.registerAttackResult(target.r, target.c, result);

      // Trigger FX Canvas on Player's Fleet Grid (My Board)
      const cellEl = document.querySelector(`#player-grid [data-row="${target.r}"][data-col="${target.c}"]`);
      if (cellEl) {
        const rect = cellEl.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;

        if (result.hit) {
          this.fx.spawnHitExplosion(centerX, centerY);
          soundEngine.playExplosion();
          if (result.sunk) {
            this.fx.spawnSunkShockwave(centerX, centerY);
            soundEngine.playSunkAlarm();
          }
        } else {
          this.fx.spawnWaterSplash(centerX, centerY);
          soundEngine.playSplash();
        }
      }

      this.updateBattleUI();

      if (result.allSunk) {
        this.isProcessingShot = false;
        this.handleGameOver('인공지능 (AI)');
        return;
      }

      // STRICT 1-SHOT ALTERNATING TURN RULE: AI fires 1 shot -> ALWAYS switch turn back to Player!
      this.isProcessingShot = false;
      this.activePlayerIndex = 0;
      this.updateBattleUI();
    }, 500);
  }

  updateBattleUI() {
    let myBoard, oppBoard;

    if (this.mode === GAME_MODES.PASS_AND_PLAY) {
      // Pass & Play swaps view based on activePlayerIndex (0 = P1, 1 = P2)
      const isP1 = this.activePlayerIndex === 0;
      myBoard = isP1 ? this.player1Board : this.player2Board;
      oppBoard = isP1 ? this.player2Board : this.player1Board;
    } else {
      // VS_AI & REMOTE_P2P: ALWAYS fixed to Local Player (P1)'s view!
      myBoard = this.player1Board;
      oppBoard = this.player2Board;
    }

    const bannerEl = document.getElementById('turn-banner');
    if (bannerEl) {
      let statusText = '';
      if (this.mode === GAME_MODES.VS_AI) {
        statusText = (this.activePlayerIndex === 0)
          ? '🎯 현재 사격 턴: 플레이어 (나)'
          : '🤖 인공지능 (AI) 조준 중...';
      } else {
        const activeName = this.getActivePlayerName();
        statusText = `🎯 현재 사격 턴: ${activeName}`;
      }

      const isMyTurn = (this.activePlayerIndex === 0);
      bannerEl.innerHTML = `
        <span class="turn-indicator ${isMyTurn ? 'p1-turn' : 'p2-turn'}">
          ${statusText}
        </span>
      `;
    }

    this.ui.renderPlayerBoard(myBoard);
    this.ui.renderTargetBoard(oppBoard, this.activePlayerIndex === 0 && !this.isProcessingShot);

    this.ui.renderFleetStatus('my-fleet-status', myBoard, '아군 함대 상태');
    this.ui.renderFleetStatus('opp-fleet-status', oppBoard, '적군 함대 상태 (추정)');
  }

  handleGameOver(winnerName) {
    this.currentPhase = 'GAME_OVER';
    const isWin = winnerName.includes('플레이어 1') || winnerName.includes('나');

    if (isWin) {
      soundEngine.playVictory();
    } else {
      soundEngine.playDefeat();
    }

    const modal = document.getElementById('modal-gameover');
    if (modal) {
      modal.classList.remove('hidden');
      document.getElementById('gameover-winner').textContent = `🏆 승리자: ${winnerName}!`;
      document.getElementById('gameover-desc').textContent = `축하합니다! 상대방의 모든 전함을 격침시켰습니다!`;
    }
  }

  showRemoteModal() {
    const modal = document.getElementById('modal-remote');
    if (!modal) return;
    modal.classList.remove('hidden');

    document.getElementById('btn-create-room').onclick = () => {
      this.initPeerNet(true);
    };

    document.getElementById('btn-join-room').onclick = () => {
      const code = document.getElementById('input-room-code').value.trim();
      if (code.length === 6) {
        this.initPeerNet(false, code);
      } else {
        alert('6자리 방 코드를 입력해주세요.');
      }
    };

    document.getElementById('btn-close-remote').onclick = () => {
      modal.classList.add('hidden');
    };
  }

  initPeerNet(isHost, code = null) {
    this.net = new PeerNet(
      (msg) => this.handlePeerMessage(msg),
      (status) => this.handlePeerStatus(status)
    );

    if (isHost) {
      const roomCode = this.net.createRoom();
      document.getElementById('remote-status').innerHTML = `
        <div class="code-box">
          <span>방 코드: <strong class="code-text">${roomCode}</strong></span>
          <p class="sub-info">상대방 스마트폰이나 컴퓨터에 이 6자리 코드를 알려주세요!</p>
        </div>
      `;
    } else {
      this.net.joinRoom(code);
      document.getElementById('remote-status').textContent = '상대방 방에 연결 시도 중...';
    }
  }

  handlePeerStatus(status) {
    if (status.type === 'CONNECTED') {
      const modal = document.getElementById('modal-remote');
      if (modal) modal.classList.add('hidden');
      this.startMode(GAME_MODES.REMOTE_P2P);
    }
  }

  handlePeerMessage(msg) {
    if (msg.type === 'ATTACK_SHOT') {
      // Remote attack incoming
    }
  }

  showScreen(screenId) {
    document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
    const target = document.getElementById(screenId);
    if (target) target.classList.remove('hidden');
    const modal = document.getElementById('modal-gameover');
    if (modal) modal.classList.add('hidden');
  }

  backToMenu() {
    this.currentPhase = 'MODE_SELECT';
    if (this.net) {
      this.net.disconnect();
      this.net = null;
    }
    this.showScreen('screen-menu');
  }
}

// Start Game Engine on DOM ready
window.addEventListener('DOMContentLoaded', () => {
  window.game = new GameController();
});
