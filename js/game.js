// Battleship Main Game Engine & Controller

import { GAME_MODES, AI_DIFFICULTIES, AI_DIFFICULTY_META, GRID_SIZE, PRODUCTION_URL } from './config.js';
import { Board } from './models/Board.js';
import { TacticalAI, normalizeDifficulty } from './ai/TacticalAI.js';
import { PeerNet, extractRoomCode } from './network/PeerNet.js';
import { UIRenderer } from './ui/Render.js';
import { FXEngine } from './ui/FX.js';
import { createQRCodeSVG } from './ui/QRCode.js';
import { QRScannerController, decodeQRFromFile } from './ui/QRScanner.js';
import { soundEngine } from './audio.js';

const TUTORIAL_SLIDES = [
  {
    svg: '<svg class="ui-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3"/><path d="M12 19v3"/><path d="M2 12h3"/><path d="M19 12h3"/></svg>',
    title: '숨겨진 배 4척 찾기',
    desc: '8×8 바다에 숨은 상대 함선 4척(항공모함·전함·순양함·구축함)을 먼저 모두 격침하면 승리합니다.'
  },
  {
    svg: '<svg class="ui-icon" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="18" height="7" rx="2"/></svg>',
    title: '쉽고 빠른 함대 배치',
    desc: '빈 칸을 눌러 배를 놓고, 놓은 배를 다시 누르면 회전·끌면 이동합니다. 원하면 자동 배치로 바로 시작할 수 있어요.'
  },
  {
    svg: '<svg class="ui-icon" viewBox="0 0 24 24"><circle cx="8" cy="12" r="4" fill="#e8483c" stroke="#f4c553"/><circle cx="16.5" cy="12" r="3.5" fill="#eef6ff" stroke="#ffffff"/></svg>',
    title: '한 발씩 번갈아 공격',
    desc: '<span class="tut-peg-legend"><span><i class="tut-dot tut-dot-hit"></i>명중</span><span><i class="tut-dot tut-dot-miss"></i>빗나감</span></span><br>명중 여부와 상관없이 서로 한 발씩 번갈아 공격합니다.'
  },
  {
    svg: '<svg class="ui-icon" viewBox="0 0 24 24"><path d="M8.5 14.5A4.5 4.5 0 0 1 12 13a4.5 4.5 0 0 1 3.5 1.5"/><path d="M5.5 11.5A8.5 8.5 0 0 1 12 8.5a8.5 8.5 0 0 1 6.5 3"/><circle cx="12" cy="17.5" r="1.4" fill="currentColor" stroke="none"/></svg>',
    title: '혼자서도, 둘이서도',
    desc: '폰 하나로 가림막을 넘기며 대결하거나, 방 코드·QR 스캔으로 두 기기에서 실시간으로 플레이할 수 있습니다.'
  }
];

// Accessible copy helper with Async Clipboard + legacy fallback (Modern Web Guidance)
const copyTimers = new WeakMap();
let lastCopyAnnouncement = '';

function legacyCopyText(text) {
  const previousFocus = document.activeElement;
  const field = Object.assign(document.createElement('textarea'), { value: text });
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus({ preventScroll: true });
    }
  }
}

function reportCopyResult(button, ok) {
  const tip = button.nextElementSibling;
  clearTimeout(copyTimers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');

  let message = ok ? '복사됨 ✓' : '복사 실패';
  // VoiceOver skips identical consecutive live-region strings
  if (message === lastCopyAnnouncement) message += '\u00A0';
  lastCopyAnnouncement = message;

  if (tip) tip.textContent = '';
  void button.offsetWidth;
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  if (tip) {
    requestAnimationFrame(() => {
      tip.textContent = message;
    });
  }

  copyTimers.set(
    button,
    setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      if (tip) tip.textContent = '';
    }, 2000)
  );
}

async function copyTargetText(button, target) {
  const text = target.matches('input, textarea')
    ? target.value.trim()
    : target.textContent.trim();
  if (!text) return;

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
    } else if (!legacyCopyText(text)) {
      throw new Error('Clipboard unavailable');
    }
    reportCopyResult(button, true);
  } catch {
    try {
      if (legacyCopyText(text)) {
        reportCopyResult(button, true);
        return;
      }
    } catch {
      // Fall through to error feedback
    }
    reportCopyResult(button, false);
  }
}

const SAVE_STORAGE_KEY = 'mshit_saved_game_v1';
const AI_DIFFICULTY_STORAGE_KEY = 'mshit_ai_difficulty_v1';

class GameController {
  constructor() {
    this.mode = GAME_MODES.PASS_AND_PLAY;
    this.currentPhase = 'MODE_SELECT'; // MODE_SELECT, PLACEMENT, BATTLE, GAME_OVER

    this.player1Board = new Board();
    this.player2Board = new Board();

    this.activePlayerIndex = 0; // 0 = Player 1 (Local / Host), 1 = Player 2 / AI / Guest
    this.selectedShip = null;
    this.isHorizontal = true;

    // Enhanced manual placement state
    this.hoverCell = null;
    this.hoverPreview = null;
    this.dragState = null;
    this.lastPlacedShipId = null;
    this.shakeShipId = null;
    this.guideFeedback = null;
    this.guideFeedbackTimer = null;
    this.placementListenersBound = false;

    // Remote P2P sync state
    this.localFleetReady = false;
    this.remoteFleetReady = false;

    // Pause, 2-step exit, 2-tap reset, and local resume state
    this.isPaused = false;
    this.deferredAfterResume = null;
    this.reopenPauseAfterTutorial = false;
    this.pendingNextPlayerIndex = null;
    this.exitConfirmArmed = false;
    this.exitConfirmTimer = null;
    this.resetConfirmArmed = false;
    this.resetConfirmTimer = null;

    // Game-over / answer sheet state
    this.lastWinnerIndex = 0;

    // Session & timer guard to prevent stale callbacks after navigating back to menu
    this.sessionToken = 0;
    this.pendingTimers = new Set();

    this.aiDifficulty = this.loadSavedAIDifficulty();
    this.ai = new TacticalAI(this.aiDifficulty);
    this.net = null;
    this.qrScanner = null;
    this.matchRound = 1;
    this.ui = new UIRenderer();
    this.fx = new FXEngine('fx-canvas');

    this.isProcessingShot = false;
    this.tutorialSlideIdx = 0;

    this.initDialogFallbacks();
    this.initCopyCommands();
    this.initEventListeners();
    this.initLifecycleGuards();
    this.updateHeaderAction();
    this.refreshResumeBanner();
    this.checkDeepLinkRoom();
  }

  // Safari fallback for <dialog closedby="any"> (Modern Web Guidance)
  initDialogFallbacks() {
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const isOutsideDialog = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside =
          dialog.getAttribute('closedby') === 'any' && isOutsideDialog(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (
          pressedOutside &&
          dialog.getAttribute('closedby') === 'any' &&
          isOutsideDialog(e, dialog) &&
          dialog.open
        ) {
          dialog.close();
        }
        pressedOutside = false;
      });
    }
  }

  // Invoker Commands (--copy) with click fallback when CommandEvent is unsupported
  initCopyCommands() {
    if ('CommandEvent' in window) {
      document.addEventListener(
        'command',
        (event) => {
          if (event.command === '--copy' && event.source && event.target) {
            copyTargetText(event.source, event.target);
          }
        },
        true
      );
    } else {
      document.addEventListener('click', (event) => {
        if (event.defaultPrevented) return;
        const button = event.target.closest('button[command="--copy"]');
        if (!button) return;
        const target = document.getElementById(button.getAttribute('commandfor'));
        if (target) copyTargetText(button, target);
      });
    }
  }

  scheduleTimer(fn, ms) {
    const token = this.sessionToken;
    const id = setTimeout(() => {
      this.pendingTimers.delete(id);
      if (token !== this.sessionToken) return;
      fn();
    }, ms);
    this.pendingTimers.add(id);
    return id;
  }

  clearPendingTimers() {
    for (const id of this.pendingTimers) {
      clearTimeout(id);
    }
    this.pendingTimers.clear();
    if (this.guideFeedbackTimer) {
      clearTimeout(this.guideFeedbackTimer);
      this.guideFeedbackTimer = null;
    }
    this.disarmExitConfirm();
    this.disarmResetConfirm();
  }

  openDialog(id) {
    const dlg = document.getElementById(id);
    if (dlg && !dlg.open) {
      dlg.showModal();
    }
  }

  closeDialog(id) {
    const dlg = document.getElementById(id);
    if (dlg && dlg.open) {
      dlg.close();
    }
  }

  closeAllDialogs() {
    this.stopQRScanner();
    [
      'modal-pause',
      'modal-ai-difficulty',
      'modal-qr',
      'modal-qr-scanner',
      'modal-remote',
      'modal-gameover',
      'modal-answer-sheet',
      'modal-tutorial'
    ].forEach((id) => this.closeDialog(id));
    this.ui.hidePrivacyOverlay();
    this.isPaused = false;
    this.reopenPauseAfterTutorial = false;
  }

  loadSavedAIDifficulty() {
    try {
      const saved = window.localStorage.getItem(AI_DIFFICULTY_STORAGE_KEY);
      if (saved) return normalizeDifficulty(saved);
    } catch {
      // Ignore storage restrictions
    }
    return AI_DIFFICULTIES.NORMAL;
  }

  saveAIDifficulty(difficulty) {
    try {
      window.localStorage.setItem(AI_DIFFICULTY_STORAGE_KEY, normalizeDifficulty(difficulty));
    } catch {
      // Ignore storage restrictions
    }
  }

  getAIDifficultyLabel(difficulty = this.aiDifficulty) {
    const key = normalizeDifficulty(difficulty);
    return AI_DIFFICULTY_META[key]?.label || AI_DIFFICULTY_META.normal.label;
  }

  showAIDifficultyModal() {
    const current = normalizeDifficulty(this.aiDifficulty);
    let selectedBtn = null;
    document.querySelectorAll('#modal-ai-difficulty .difficulty-card').forEach((btn) => {
      const isSelected = btn.dataset.difficulty === current;
      btn.classList.toggle('difficulty-selected', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
      const tag = btn.querySelector('.diff-recent-tag');
      if (tag) tag.classList.toggle('hidden', !isSelected);
      if (isSelected) selectedBtn = btn;
    });
    this.openDialog('modal-ai-difficulty');
    if (selectedBtn && typeof selectedBtn.focus === 'function') {
      selectedBtn.focus({ preventScroll: true });
    }
  }

  selectAIDifficultyAndStart(difficulty) {
    this.aiDifficulty = normalizeDifficulty(difficulty);
    this.saveAIDifficulty(this.aiDifficulty);
    this.ai.setDifficulty(this.aiDifficulty);
    this.closeDialog('modal-ai-difficulty');
    this.startMode(GAME_MODES.VS_AI);
  }

  // Lifecycle guards: auto-save on background/hide & warn before closing mid-game
  initLifecycleGuards() {
    window.addEventListener('beforeunload', (e) => {
      if (this.hasActiveUnsavedSession()) {
        this.saveGameSnapshot();
        e.preventDefault();
        e.returnValue = '';
      }
    });

    window.addEventListener('pagehide', () => {
      this.saveGameSnapshot();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.saveGameSnapshot();
      }
    });
  }

  hasActiveUnsavedSession() {
    if (this.currentPhase === 'BATTLE') return true;
    if (this.mode === GAME_MODES.REMOTE_P2P && this.net && this.net.connected && this.currentPhase === 'PLACEMENT') {
      return true;
    }
    if (this.currentPhase === 'PLACEMENT') {
      const placed = this.getActivePlacementBoard().ships.filter((s) => s.placed).length;
      return placed >= 2 || this.activePlayerIndex === 1;
    }
    return false;
  }

  isPersistableMode() {
    return this.mode === GAME_MODES.PASS_AND_PLAY || this.mode === GAME_MODES.VS_AI;
  }

  hasWorthSavingProgress() {
    if (!this.isPersistableMode()) return false;
    if (this.currentPhase === 'BATTLE') return true;
    if (this.currentPhase === 'PLACEMENT') {
      if (this.activePlayerIndex === 1) return true;
      return this.player1Board.ships.some((s) => s.placed);
    }
    return false;
  }

  saveGameSnapshot() {
    if (!this.hasWorthSavingProgress()) return;
    try {
      const effectiveActiveIndex =
        this.pendingNextPlayerIndex !== null ? this.pendingNextPlayerIndex : this.activePlayerIndex;
      const snapshot = {
        version: 1,
        savedAt: Date.now(),
        mode: this.mode,
        phase: this.currentPhase,
        activePlayerIndex: effectiveActiveIndex,
        aiDifficulty: this.mode === GAME_MODES.VS_AI ? this.aiDifficulty : null,
        player1Board: this.player1Board.serialize(),
        player2Board: this.player2Board.serialize(),
        ai: this.mode === GAME_MODES.VS_AI ? this.ai.serialize() : null
      };
      window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }

  loadGameSnapshot() {
    try {
      const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || data.version !== 1) return null;
      if (data.mode !== GAME_MODES.PASS_AND_PLAY && data.mode !== GAME_MODES.VS_AI) return null;
      if (data.phase !== 'PLACEMENT' && data.phase !== 'BATTLE') return null;
      if (data.activePlayerIndex !== 0 && data.activePlayerIndex !== 1) return null;
      if (!data.player1Board || !data.player2Board) return null;
      return data;
    } catch {
      return null;
    }
  }

  clearGameSnapshot() {
    try {
      window.localStorage.removeItem(SAVE_STORAGE_KEY);
    } catch {
      // Ignore storage restrictions
    }
    this.refreshResumeBanner();
  }

  formatSavedMeta(snapshot) {
    const modeLabel =
      snapshot.mode === GAME_MODES.VS_AI
        ? `AI 대결 · ${this.getAIDifficultyLabel(snapshot.aiDifficulty || snapshot.ai?.difficulty)}`
        : '둘이서 한 폰으로';
    if (snapshot.phase === 'PLACEMENT') {
      if (snapshot.mode === GAME_MODES.PASS_AND_PLAY && snapshot.activePlayerIndex === 1) {
        const count = Array.isArray(snapshot.player2Board?.ships) ? snapshot.player2Board.ships.length : 0;
        return `${modeLabel} · 플레이어 2 배치 중 (${count}/4)`;
      }
      const count = Array.isArray(snapshot.player1Board?.ships) ? snapshot.player1Board.ships.length : 0;
      return `${modeLabel} · 함대 배치 중 (${count}/4)`;
    }
    const shots1 = Array.isArray(snapshot.player1Board?.shots) ? snapshot.player1Board.shots.length : 0;
    const shots2 = Array.isArray(snapshot.player2Board?.shots) ? snapshot.player2Board.shots.length : 0;
    const totalShots = shots1 + shots2;
    const turnNum = Math.floor(totalShots / 2) + 1;
    return `${modeLabel} · ${turnNum}턴 진행 중`;
  }

  refreshResumeBanner() {
    const box = document.getElementById('resume-game-box');
    const meta = document.getElementById('resume-game-meta');
    if (!box) return;

    const snapshot = this.loadGameSnapshot();
    if (!snapshot) {
      box.classList.add('hidden');
      if (meta) meta.textContent = '';
      return;
    }

    if (meta) {
      meta.textContent = this.formatSavedMeta(snapshot);
    }
    box.classList.remove('hidden');
  }

  resumeSavedGame() {
    const snapshot = this.loadGameSnapshot();
    if (!snapshot) {
      this.refreshResumeBanner();
      return;
    }

    this.sessionToken++;
    this.clearPendingTimers();
    this.closeAllDialogs();
    this.fx.clear();

    if (this.net) {
      this.net.disconnect();
      this.net = null;
    }

    this.mode = snapshot.mode;
    this.player1Board.deserialize(snapshot.player1Board);
    this.player2Board.deserialize(snapshot.player2Board);

    // Guard against restoring an already-finished battle snapshot
    if (
      snapshot.phase === 'BATTLE' &&
      (this.player1Board.allShipsSunk() || this.player2Board.allShipsSunk())
    ) {
      this.clearGameSnapshot();
      return;
    }

    if (this.mode === GAME_MODES.VS_AI) {
      const restoredDiff = normalizeDifficulty(
        snapshot.aiDifficulty || snapshot.ai?.difficulty || this.aiDifficulty
      );
      this.aiDifficulty = restoredDiff;
      this.ai.setDifficulty(restoredDiff);
      if (!this.player2Board.allShipsPlaced()) {
        this.player2Board.autoPlaceAllShips();
      }
      this.ai.deserialize(snapshot.ai, this.player1Board);
      this.ai.setDifficulty(restoredDiff);
    } else {
      this.ai.reset();
    }

    this.activePlayerIndex = snapshot.activePlayerIndex;
    this.pendingNextPlayerIndex = null;
    this.isHorizontal = true;
    this.isProcessingShot = false;
    this.localFleetReady = false;
    this.remoteFleetReady = false;
    this.hoverCell = null;
    this.hoverPreview = null;
    this.dragState = null;
    this.lastPlacedShipId = null;
    this.shakeShipId = null;
    this.clearGuideFeedback();

    const finishResume = () => {
      if (snapshot.phase === 'PLACEMENT') {
        this.currentPhase = 'PLACEMENT';
        this.selectedShip = this.getActivePlacementBoard().getNextUnplacedShip();
        this.showScreen('screen-placement');
        this.setupPlacementGrid();
        this.updatePlacementUI();
      } else {
        this.currentPhase = 'BATTLE';
        this.showScreen('screen-battle');
        this.setupBattleGrids();
        this.updateBattleUI();
        if (this.mode === GAME_MODES.VS_AI && this.activePlayerIndex === 1) {
          this.isProcessingShot = true;
          this.updateBattleUI();
          this.scheduleTimer(() => this.executeAITurn(), 450);
        }
      }
      soundEngine.playSonarPulse();
    };

    // Pass & Play security rule: ALWAYS show privacy curtain before revealing board on resume!
    if (this.mode === GAME_MODES.PASS_AND_PLAY) {
      const targetScreen = snapshot.phase === 'PLACEMENT' ? 'screen-placement' : 'screen-battle';
      this.currentPhase = snapshot.phase;
      this.showScreen(targetScreen);
      this.ui.showPrivacyOverlay(this.getActivePlayerName(), () => finishResume());
    } else {
      finishResume();
    }
  }

  updateHeaderAction() {
    const btn = document.getElementById('btn-restart');
    if (!btn) return;

    if (this.currentPhase === 'MODE_SELECT') {
      btn.classList.add('hidden');
      return;
    }

    btn.classList.remove('hidden');
    const label = btn.querySelector('.pause-label');
    if (this.currentPhase === 'GAME_OVER') {
      if (label) label.textContent = '메인으로';
      else btn.textContent = '메인으로';
      btn.classList.remove('btn-pause', 'btn-ghost');
      btn.classList.add('btn-primary');
    } else {
      if (label) label.textContent = '일시정지';
      else btn.textContent = '일시정지';
      btn.classList.remove('btn-primary');
      btn.classList.add('btn-pause', 'btn-ghost');
    }
  }

  syncAudioButtons(isMuted) {
    const headerBtn = document.getElementById('btn-audio-toggle');
    if (headerBtn) {
      const iconOn = headerBtn.querySelector('.icon-sound-on');
      const iconOff = headerBtn.querySelector('.icon-sound-off');
      const label = headerBtn.querySelector('.audio-label');
      if (iconOn) iconOn.classList.toggle('hidden', isMuted);
      if (iconOff) iconOff.classList.toggle('hidden', !isMuted);
      if (label) label.textContent = isMuted ? '음소거' : '소리';
      headerBtn.classList.toggle('muted', isMuted);
      headerBtn.setAttribute('aria-pressed', String(isMuted));
    }

    const pauseBtn = document.getElementById('btn-pause-audio');
    if (pauseBtn) {
      pauseBtn.textContent = isMuted ? '소리 꺼짐' : '소리 켜짐';
      pauseBtn.classList.toggle('muted', isMuted);
      pauseBtn.setAttribute('aria-pressed', String(isMuted));
    }
  }

  openPauseModal() {
    if (this.currentPhase === 'MODE_SELECT') return;
    if (this.currentPhase === 'GAME_OVER') {
      this.backToMenu();
      return;
    }

    this.isPaused = true;
    this.disarmExitConfirm();
    this.syncAudioButtons(soundEngine.muted);

    const badge = document.getElementById('pause-status-badge');
    const desc = document.getElementById('pause-status-desc');

    if (badge) {
      if (this.mode === GAME_MODES.REMOTE_P2P) {
        badge.textContent = '실시간 대전 · 연결 유지 중';
      } else if (this.mode === GAME_MODES.VS_AI) {
        badge.textContent = `AI 대결 · ${this.getAIDifficultyLabel()} · 자동 저장됨`;
      } else {
        badge.textContent = '둘이서 한 폰으로 · 자동 저장됨';
      }
    }

    if (desc) {
      desc.textContent =
        this.mode === GAME_MODES.REMOTE_P2P
          ? '상대방과의 연결은 그대로 유지됩니다. 계속하기를 누르면 바로 돌아갑니다.'
          : '현재 보드와 차례가 자동으로 저장되어 언제든 이어할 수 있습니다.';
    }

    this.openDialog('modal-pause');
  }

  disarmExitConfirm() {
    this.exitConfirmArmed = false;
    if (this.exitConfirmTimer) {
      clearTimeout(this.exitConfirmTimer);
      this.exitConfirmTimer = null;
    }
    const exitBtn = document.getElementById('btn-pause-exit');
    const warning = document.getElementById('pause-exit-warning');
    if (exitBtn) {
      exitBtn.textContent = '메인으로 나가기';
      exitBtn.classList.remove('btn-danger-armed');
    }
    if (warning) {
      warning.classList.remove('visible');
      warning.textContent = '';
    }
  }

  handlePauseExitClick() {
    if (!this.exitConfirmArmed) {
      this.exitConfirmArmed = true;
      const exitBtn = document.getElementById('btn-pause-exit');
      const warning = document.getElementById('pause-exit-warning');

      if (exitBtn) {
        exitBtn.textContent = '한 번 더 눌러 나가기';
        exitBtn.classList.add('btn-danger-armed');
      }
      if (warning) {
        warning.textContent =
          this.mode === GAME_MODES.REMOTE_P2P
            ? '지금 나가면 상대방과의 실시간 연결이 종료됩니다.'
            : '현재 상태가 자동 저장되어 메인에서 다시 이어할 수 있습니다.';
        warning.classList.add('visible');
      }

      soundEngine.playRadarPing();
      if (this.exitConfirmTimer) clearTimeout(this.exitConfirmTimer);
      this.exitConfirmTimer = setTimeout(() => this.disarmExitConfirm(), 6000);
      return;
    }

    // Confirmed exit! Save local progress if applicable, then return cleanly to menu.
    if (this.isPersistableMode() && this.hasWorthSavingProgress()) {
      this.saveGameSnapshot();
      this.backToMenu({ keepSave: true });
    } else {
      this.backToMenu({ keepSave: false });
    }
  }

  disarmResetConfirm() {
    this.resetConfirmArmed = false;
    if (this.resetConfirmTimer) {
      clearTimeout(this.resetConfirmTimer);
      this.resetConfirmTimer = null;
    }
    const resetBtn = document.getElementById('btn-reset-place');
    if (resetBtn) {
      resetBtn.textContent = '초기화';
      resetBtn.classList.remove('btn-reset-armed');
    }
  }

  getShareBaseUrl() {
    const { protocol, hostname, href } = window.location;
    const isHttp = protocol === 'https:' || protocol === 'http:';
    const isLocalHost = !hostname || hostname === 'localhost' || hostname === '127.0.0.1';
    if (isHttp && !isLocalHost) {
      return { url: new URL('./', href).href, isFallback: false };
    }
    return { url: PRODUCTION_URL, isFallback: true };
  }

  initEventListeners() {
    // Auto-Save Resume & Discard Buttons
    const resumeBtn = document.getElementById('btn-resume-game');
    if (resumeBtn) {
      resumeBtn.addEventListener('click', () => {
        this.resumeSavedGame();
      });
    }

    const discardSaveBtn = document.getElementById('btn-discard-save');
    if (discardSaveBtn) {
      discardSaveBtn.addEventListener('click', () => {
        this.clearGameSnapshot();
        soundEngine.playRotate();
      });
    }

    // Mode Select Buttons
    document.getElementById('btn-mode-pass').addEventListener('click', () => {
      this.startMode(GAME_MODES.PASS_AND_PLAY);
    });

    document.getElementById('btn-mode-ai').addEventListener('click', () => {
      this.showAIDifficultyModal();
    });

    document.getElementById('btn-mode-remote').addEventListener('click', () => {
      this.showRemoteModal();
    });

    // AI Difficulty Modal Buttons
    document.querySelectorAll('#modal-ai-difficulty .difficulty-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const diff = btn.dataset.difficulty;
        this.selectAIDifficultyAndStart(diff);
      });
    });

    document.getElementById('btn-close-ai-diff')?.addEventListener('click', () => {
      this.closeDialog('modal-ai-difficulty');
    });

    // Main Screen QR Share & In-App QR Scanner Buttons
    document.getElementById('btn-open-qr').addEventListener('click', () => {
      this.showQRModal();
    });

    document.getElementById('btn-close-qr').addEventListener('click', () => {
      this.closeDialog('modal-qr');
    });

    const openScanner = () => this.openQRScannerModal();
    document.getElementById('btn-scan-room-qr')?.addEventListener('click', openScanner);
    document.getElementById('btn-remote-scan-qr')?.addEventListener('click', openScanner);
    document.getElementById('btn-close-scanner')?.addEventListener('click', () => {
      this.closeDialog('modal-qr-scanner');
    });
    document.getElementById('btn-retry-camera')?.addEventListener('click', () => {
      this.startQRScannerCamera();
    });

    const scannerDialog = document.getElementById('modal-qr-scanner');
    if (scannerDialog) {
      scannerDialog.addEventListener('close', () => {
        this.stopQRScanner();
      });
    }

    const fileInput = document.getElementById('qr-file-input');
    document.getElementById('btn-scan-from-file')?.addEventListener('click', () => {
      if (fileInput) fileInput.click();
    });
    if (fileInput) {
      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        fileInput.value = '';
        if (!file) return;
        this.setScannerStatus('사진에서 QR 코드를 분석하는 중...', false, false);
        try {
          const decoded = await decodeQRFromFile(file);
          if (!decoded) {
            this.setScannerStatus(
              '사진에서 QR 코드를 찾지 못했습니다. QR이 선명하게 나온 화면을 다시 선택해주세요.',
              true,
              true
            );
            return;
          }
          this.handleScannedQRPayload(decoded, { fromFile: true });
        } catch {
          this.setScannerStatus('이미지를 읽는 중 오류가 발생했습니다. 다시 시도해주세요.', true, true);
        }
      });
    }

    const nativeShareBtn = document.getElementById('btn-native-share');
    if (nativeShareBtn && typeof navigator.share === 'function') {
      nativeShareBtn.classList.remove('hidden');
      nativeShareBtn.addEventListener('click', async () => {
        const { url } = this.getShareBaseUrl();
        try {
          await navigator.share({
            title: '배틀쉽',
            text: '8×8 배틀쉽 한 판 어때요?',
            url
          });
        } catch {
          // User canceled share sheet
        }
      });
    }

    // Pause Modal Listeners
    const pauseDialog = document.getElementById('modal-pause');
    const pauseResumeBtn = document.getElementById('btn-pause-resume');
    const pauseExitBtn = document.getElementById('btn-pause-exit');
    const pauseTutBtn = document.getElementById('btn-pause-tutorial');
    const pauseAudioBtn = document.getElementById('btn-pause-audio');

    if (pauseResumeBtn) {
      pauseResumeBtn.addEventListener('click', () => {
        this.closeDialog('modal-pause');
      });
    }

    if (pauseExitBtn) {
      pauseExitBtn.addEventListener('click', () => {
        this.handlePauseExitClick();
      });
    }

    if (pauseTutBtn) {
      pauseTutBtn.addEventListener('click', () => {
        this.reopenPauseAfterTutorial = true;
        this.closeDialog('modal-pause');
        this.showTutorialModal();
      });
    }

    if (pauseAudioBtn) {
      pauseAudioBtn.addEventListener('click', () => {
        const isMuted = soundEngine.toggleMute();
        this.syncAudioButtons(isMuted);
      });
    }

    if (pauseDialog) {
      pauseDialog.addEventListener('close', () => {
        this.disarmExitConfirm();
        if (this.reopenPauseAfterTutorial) return;
        this.isPaused = false;
        if (this.deferredAfterResume) {
          const deferred = this.deferredAfterResume;
          this.deferredAfterResume = null;
          deferred();
        }
      });
    }

    // Remote Modal Listeners (bound once cleanly)
    document.getElementById('btn-create-room').addEventListener('click', () => {
      this.initPeerNet(true);
    });

    const roomInput = document.getElementById('input-room-code');
    const joinRoomAction = () => {
      const code = extractRoomCode(roomInput ? roomInput.value : '');
      if (roomInput) roomInput.value = code;
      if (code.length === 6) {
        this.initPeerNet(false, code);
      } else {
        this.renderRemoteError('6자리 방 코드나 초대 링크를 정확히 입력해 주세요.');
        if (roomInput) roomInput.focus();
      }
    };

    if (roomInput) {
      roomInput.addEventListener('paste', (e) => {
        const pasted = e.clipboardData?.getData('text') || '';
        const extracted = extractRoomCode(pasted);
        if (extracted.length === 6) {
          e.preventDefault();
          roomInput.value = extracted;
        }
      });
      roomInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          joinRoomAction();
        }
      });
    }

    document.getElementById('btn-join-room').addEventListener('click', joinRoomAction);

    document.getElementById('btn-close-remote').addEventListener('click', () => {
      this.closeDialog('modal-remote');
    });

    // Cleanup pending unjoined host/guest PeerNet if remote modal is dismissed before connecting
    const remoteDialog = document.getElementById('modal-remote');
    if (remoteDialog) {
      remoteDialog.addEventListener('close', () => {
        this.setRemoteModalDismissLock('idle');
        if (this.currentPhase === 'MODE_SELECT' && this.net && !this.net.connected) {
          this.net.disconnect();
          this.net = null;
        }
      });
    }

    // Tutorial Buttons
    const openTut = () => this.showTutorialModal();
    document.getElementById('btn-tutorial').addEventListener('click', openTut);
    document.getElementById('btn-menu-tutorial').addEventListener('click', openTut);
    document.getElementById('btn-close-tutorial').addEventListener('click', () => {
      this.closeDialog('modal-tutorial');
    });

    const tutorialDialog = document.getElementById('modal-tutorial');
    if (tutorialDialog) {
      tutorialDialog.addEventListener('close', () => {
        if (this.reopenPauseAfterTutorial) {
          this.reopenPauseAfterTutorial = false;
          if (this.currentPhase === 'PLACEMENT' || this.currentPhase === 'BATTLE') {
            this.openPauseModal();
          }
        }
      });
    }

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
        this.closeDialog('modal-tutorial');
      }
    });

    // Game Over & Answer Sheet Buttons
    document.getElementById('btn-view-answers').addEventListener('click', () => {
      this.showAnswerSheetModal();
    });

    document.getElementById('btn-rematch').addEventListener('click', () => {
      this.startRematch();
    });

    document.getElementById('btn-gameover-menu').addEventListener('click', () => {
      this.backToMenu();
    });

    document.getElementById('btn-close-answer').addEventListener('click', () => {
      this.closeDialog('modal-answer-sheet');
      if (this.currentPhase === 'GAME_OVER') {
        this.openDialog('modal-gameover');
      }
    });

    document.getElementById('btn-answer-rematch').addEventListener('click', () => {
      this.startRematch();
    });

    document.getElementById('btn-answer-menu').addEventListener('click', () => {
      this.backToMenu();
    });

    // Audio Toggle Button
    const audioBtn = document.getElementById('btn-audio-toggle');
    if (audioBtn) {
      audioBtn.addEventListener('click', () => {
        const isMuted = soundEngine.toggleMute();
        this.syncAudioButtons(isMuted);
      });
    }

    // Placement Controls
    document.getElementById('btn-rotate').addEventListener('click', () => {
      this.disarmResetConfirm();
      this.handleRotateAction();
    });

    document.getElementById('btn-unplace-selected').addEventListener('click', () => {
      if (this.currentPhase !== 'PLACEMENT' || this.localFleetReady) return;
      this.disarmResetConfirm();
      const board = this.getActivePlacementBoard();
      if (this.selectedShip && this.selectedShip.placed) {
        const ship = this.selectedShip;
        board.removeShip(ship);
        this.selectedShip = ship;
        this.hoverPreview = null;
        soundEngine.playRadarPing();
        this.updatePlacementUI();
      }
    });

    // Auto Place Ships Button
    document.getElementById('btn-auto-place').addEventListener('click', () => {
      if (this.currentPhase !== 'PLACEMENT' || this.localFleetReady) return;
      this.disarmResetConfirm();
      const activeBoard = this.getActivePlacementBoard();
      activeBoard.autoPlaceAllShips();
      this.selectedShip = null;
      this.hoverPreview = null;
      this.clearGuideFeedback();
      soundEngine.playRadarPing();
      this.updatePlacementUI();
    });

    // Reset Ships Placement (2-tap safety guard when >= 2 ships are already placed)
    document.getElementById('btn-reset-place').addEventListener('click', () => {
      if (this.currentPhase !== 'PLACEMENT' || this.localFleetReady) return;
      const activeBoard = this.getActivePlacementBoard();
      const placedCount = activeBoard.ships.filter((s) => s.placed).length;

      if (placedCount >= 2 && !this.resetConfirmArmed) {
        this.resetConfirmArmed = true;
        const resetBtn = document.getElementById('btn-reset-place');
        if (resetBtn) {
          resetBtn.textContent = '정말 초기화?';
          resetBtn.classList.add('btn-reset-armed');
        }
        soundEngine.playRadarPing();
        if (this.resetConfirmTimer) clearTimeout(this.resetConfirmTimer);
        this.resetConfirmTimer = setTimeout(() => this.disarmResetConfirm(), 3500);
        return;
      }

      this.disarmResetConfirm();
      activeBoard.ships.forEach((s) => activeBoard.removeShip(s));
      this.isHorizontal = true;
      this.selectedShip = activeBoard.getNextUnplacedShip();
      this.hoverPreview = null;
      this.clearGuideFeedback();
      soundEngine.playRotate();
      this.updatePlacementUI();
    });

    // Finish Placement / Start Battle
    document.getElementById('btn-start-battle').addEventListener('click', () => {
      this.disarmResetConfirm();
      this.onPlacementFinished();
    });

    // Header Pause / Safe Menu Button
    document.getElementById('btn-restart').addEventListener('click', () => {
      if (this.currentPhase === 'PLACEMENT' || this.currentPhase === 'BATTLE') {
        this.openPauseModal();
      } else {
        this.backToMenu();
      }
    });

    // Keyboard Shortcut (R key rotates ship during placement)
    window.addEventListener('keydown', (e) => {
      if (this.currentPhase !== 'PLACEMENT' || this.localFleetReady) return;
      if (document.querySelector('dialog[open]')) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        this.handleRotateAction();
      }
    });
  }

  checkDeepLinkRoom() {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawRoom = params.get('room');
      if (!rawRoom) return;

      const cleanCode = extractRoomCode(rawRoom);
      if (cleanCode.length === 6) {
        if (window.history && typeof window.history.replaceState === 'function') {
          window.history.replaceState(null, '', window.location.pathname);
        }
        this.showRemoteModal();
        const input = document.getElementById('input-room-code');
        if (input) input.value = cleanCode;
        this.initPeerNet(false, cleanCode);
      }
    } catch {
      // Ignore malformed query strings
    }
  }

  showQRModal() {
    const { url, isFallback } = this.getShareBaseUrl();
    const mount = document.getElementById('qr-code-mount');
    const urlEl = document.getElementById('qr-share-url');
    const noteEl = document.getElementById('qr-url-note');

    if (mount) {
      mount.innerHTML = '';
      mount.appendChild(createQRCodeSVG(url, { label: `배틀쉽 접속 QR 코드 (${url})` }));
    }
    if (urlEl) {
      urlEl.textContent = url;
    }
    if (noteEl) {
      if (isFallback) {
        noteEl.textContent = '로컬 환경에서는 바로 접속할 수 있도록 배포 주소(ms-hit.vercel.app) QR을 표시합니다.';
        noteEl.classList.remove('hidden');
      } else {
        noteEl.textContent = '';
        noteEl.classList.add('hidden');
      }
    }

    this.openDialog('modal-qr');
  }

  setScannerStatus(message, isError = false, showRetryCamera = false) {
    const statusEl = document.getElementById('qr-scanner-status');
    const retryBtn = document.getElementById('btn-retry-camera');
    const viewport = document.querySelector('#modal-qr-scanner .scanner-viewport');

    if (statusEl) {
      statusEl.textContent = message;
      statusEl.classList.toggle('status-error', isError);
    }
    if (retryBtn) {
      retryBtn.classList.toggle('hidden', !showRetryCamera);
    }
    if (viewport) {
      viewport.classList.toggle('scanner-paused', isError || showRetryCamera);
    }
  }

  openQRScannerModal() {
    this.setScannerStatus('카메라를 준비하고 있습니다.', false, false);
    this.openDialog('modal-qr-scanner');
    this.startQRScannerCamera();
  }

  startQRScannerCamera() {
    const videoEl = document.getElementById('qr-scanner-video');
    if (!videoEl) return;

    this.stopQRScanner();
    this.qrScanner = new QRScannerController({
      videoEl,
      onDecode: (rawValue) => this.handleScannedQRPayload(rawValue, { fromFile: false }),
      onStateChange: (_state, msg) => {
        this.setScannerStatus(msg, false, false);
      },
      onError: (errMsg) => {
        this.setScannerStatus(errMsg, true, true);
      }
    });
    this.qrScanner.start();
  }

  stopQRScanner() {
    if (this.qrScanner) {
      this.qrScanner.stop();
      this.qrScanner = null;
    }
    const viewport = document.querySelector('#modal-qr-scanner .scanner-viewport');
    if (viewport) viewport.classList.add('scanner-paused');
  }

  handleScannedQRPayload(rawValue, { fromFile = false } = {}) {
    const code = extractRoomCode(rawValue);
    if (code.length !== 6) {
      this.setScannerStatus(
        '방 초대 QR이 아닙니다. 상대방이 연 방 QR을 비춰주세요.',
        true,
        fromFile
      );
      return false;
    }

    this.stopQRScanner();
    soundEngine.playSonarPulse();
    this.closeDialog('modal-qr-scanner');

    const remoteDlg = document.getElementById('modal-remote');
    if (remoteDlg && !remoteDlg.open) {
      this.showRemoteModal();
    }

    const input = document.getElementById('input-room-code');
    if (input) input.value = code;

    this.initPeerNet(false, code);
    return true;
  }

  showTutorialModal() {
    this.tutorialSlideIdx = 0;
    this.renderTutorialSlide();
    this.openDialog('modal-tutorial');
  }

  renderTutorialSlide() {
    const slide = TUTORIAL_SLIDES[this.tutorialSlideIdx];
    const container = document.getElementById('tutorial-slide-container');
    if (container) {
      container.innerHTML = `
        <div class="tutorial-card">
          <div class="tut-icon-wrap" aria-hidden="true">${slide.svg}</div>
          <h2 class="tut-slide-title">${slide.title}</h2>
          <p class="tut-slide-desc">${slide.desc}</p>
        </div>
      `;
    }

    const dotsEl = document.getElementById('tutorial-dots');
    if (dotsEl) {
      dotsEl.innerHTML = TUTORIAL_SLIDES.map(
        (_, idx) => `<div class="dot ${idx === this.tutorialSlideIdx ? 'active' : ''}"></div>`
      ).join('');
    }

    const prevBtn = document.getElementById('btn-tut-prev');
    if (prevBtn) {
      prevBtn.style.visibility = this.tutorialSlideIdx === 0 ? 'hidden' : 'visible';
    }
    const nextBtn = document.getElementById('btn-tut-next');
    if (nextBtn) {
      nextBtn.textContent =
        this.tutorialSlideIdx === TUTORIAL_SLIDES.length - 1 ? '확인' : '다음';
    }
  }

  showAnswerSheetModal() {
    this.closeDialog('modal-gameover');

    const tabsEl = document.getElementById('answer-sheet-tabs');
    const titleEl = document.getElementById('answer-sheet-board-title');
    const subtitleEl = document.getElementById('answer-sheet-subtitle');

    if (this.mode === GAME_MODES.PASS_AND_PLAY && tabsEl) {
      tabsEl.innerHTML = '';
      tabsEl.classList.remove('hidden');

      const showP2First = this.lastWinnerIndex === 0;
      const renderTab = (which) => {
        const board = which === 1 ? this.player1Board : this.player2Board;
        if (titleEl) {
          titleEl.textContent = which === 1 ? '플레이어 1 함대 배치' : '플레이어 2 함대 배치';
        }
        this.ui.renderAnswerSheetBoard(board);
        tabsEl.querySelectorAll('button').forEach((btn) => {
          btn.classList.toggle('active-tab', btn.dataset.player === String(which));
        });
      };

      const btnP1 = document.createElement('button');
      btnP1.type = 'button';
      btnP1.className = 'btn btn-small';
      btnP1.dataset.player = '1';
      btnP1.textContent = '플레이어 1';
      btnP1.addEventListener('click', () => renderTab(1));

      const btnP2 = document.createElement('button');
      btnP2.type = 'button';
      btnP2.className = 'btn btn-small';
      btnP2.dataset.player = '2';
      btnP2.textContent = '플레이어 2';
      btnP2.addEventListener('click', () => renderTab(2));

      tabsEl.append(btnP1, btnP2);
      if (subtitleEl) {
        subtitleEl.textContent = '두 플레이어의 함선 위치와 공격 기록을 확인해 보세요.';
      }
      renderTab(showP2First ? 2 : 1);
    } else {
      if (tabsEl) {
        tabsEl.innerHTML = '';
        tabsEl.classList.add('hidden');
      }
      if (titleEl) {
        titleEl.textContent = '상대 함대 배치';
      }
      if (subtitleEl) {
        subtitleEl.textContent = '상대 함선 위치와 공격 기록입니다.';
      }
      this.ui.renderAnswerSheetBoard(this.player2Board);
    }

    this.openDialog('modal-answer-sheet');
  }

  startMode(mode, keepNet = false) {
    this.sessionToken++;
    this.clearPendingTimers();
    this.closeAllDialogs();
    this.fx.clear();

    if (!keepNet && mode !== GAME_MODES.REMOTE_P2P && this.net) {
      this.net.disconnect();
      this.net = null;
    }

    if (mode === GAME_MODES.PASS_AND_PLAY || mode === GAME_MODES.VS_AI) {
      this.clearGameSnapshot();
    }

    this.mode = mode;
    this.player1Board.reset();
    this.player2Board.reset();
    if (this.mode === GAME_MODES.VS_AI) {
      this.ai.setDifficulty(this.aiDifficulty);
    }
    this.ai.reset();

    this.activePlayerIndex = 0;
    this.pendingNextPlayerIndex = null;
    this.deferredAfterResume = null;
    this.isHorizontal = true;
    this.isProcessingShot = false;
    this.localFleetReady = false;
    this.remoteFleetReady = false;
    this.hoverCell = null;
    this.hoverPreview = null;
    this.dragState = null;
    this.lastPlacedShipId = null;
    this.shakeShipId = null;
    this.clearGuideFeedback();

    if (this.mode === GAME_MODES.VS_AI) {
      this.player2Board.autoPlaceAllShips();
    }

    // Auto-select the first unplaced ship immediately for effortless manual placement!
    this.selectedShip = this.getActivePlacementBoard().getNextUnplacedShip();

    this.currentPhase = 'PLACEMENT';
    this.showScreen('screen-placement');

    this.setupPlacementGrid();
    this.updatePlacementUI();
  }

  startRematch() {
    if (this.mode === GAME_MODES.REMOTE_P2P) {
      if (this.net && this.net.connected) {
        this.matchRound++;
        this.net.send({ type: 'REMATCH_START', round: this.matchRound });
        this.startMode(GAME_MODES.REMOTE_P2P, true);
      } else {
        this.backToMenu();
        this.showRemoteModal();
      }
      return;
    }
    this.startMode(this.mode);
  }

  getActivePlacementBoard() {
    return this.activePlayerIndex === 0 ? this.player1Board : this.player2Board;
  }

  getActivePlayerName() {
    if (this.mode === GAME_MODES.VS_AI) {
      return this.activePlayerIndex === 0 ? '나' : 'AI';
    }
    if (this.mode === GAME_MODES.REMOTE_P2P) {
      return this.isLocalTurn() ? '나' : '상대방';
    }
    return this.activePlayerIndex === 0 ? '플레이어 1' : '플레이어 2';
  }

  isLocalTurn() {
    if (this.mode === GAME_MODES.PASS_AND_PLAY) {
      return true;
    }
    if (this.mode === GAME_MODES.VS_AI) {
      return this.activePlayerIndex === 0;
    }
    if (this.mode === GAME_MODES.REMOTE_P2P && this.net) {
      return (this.net.isHost && this.activePlayerIndex === 0) ||
        (!this.net.isHost && this.activePlayerIndex === 1);
    }
    return false;
  }

  showGuideFeedback(text, type = 'error', duration = 2200) {
    this.guideFeedback = { text, type };
    if (this.guideFeedbackTimer) clearTimeout(this.guideFeedbackTimer);
    this.updatePlacementGuide();
    this.guideFeedbackTimer = setTimeout(() => {
      this.guideFeedback = null;
      this.shakeShipId = null;
      this.guideFeedbackTimer = null;
      if (this.currentPhase === 'PLACEMENT') {
        this.updatePlacementUI();
      }
    }, duration);
  }

  clearGuideFeedback() {
    this.guideFeedback = null;
    if (this.guideFeedbackTimer) {
      clearTimeout(this.guideFeedbackTimer);
      this.guideFeedbackTimer = null;
    }
  }

  triggerShipSnap(shipId) {
    this.lastPlacedShipId = shipId;
    this.scheduleTimer(() => {
      if (this.lastPlacedShipId === shipId) {
        this.lastPlacedShipId = null;
        if (this.currentPhase === 'PLACEMENT') this.renderPlacementBoardOnly();
      }
    }, 280);
  }

  triggerShipShake(shipId) {
    this.shakeShipId = shipId;
    this.renderPlacementBoardOnly();
    this.scheduleTimer(() => {
      if (this.shakeShipId === shipId) {
        this.shakeShipId = null;
        if (this.currentPhase === 'PLACEMENT') this.renderPlacementBoardOnly();
      }
    }, 360);
  }

  computePreviewForCell(ship, r, c, isHorizontal, grabOffset = 0) {
    const board = this.getActivePlacementBoard();
    const origin = board.getClampedOrigin(ship, r, c, isHorizontal, grabOffset);
    const valid = board.canPlaceShip(ship, origin.r, origin.c, isHorizontal);
    return {
      ship,
      startR: origin.r,
      startC: origin.c,
      isHorizontal,
      valid
    };
  }

  getCellFromClientPoint(clientX, clientY) {
    const el = document.elementFromPoint(clientX, clientY);
    if (!el) return null;
    const cell = el.closest('#placement-grid .grid-cell');
    if (!cell) return null;
    return {
      r: parseInt(cell.dataset.row, 10),
      c: parseInt(cell.dataset.col, 10)
    };
  }

  setupPlacementGrid() {
    const gridEl = document.getElementById('placement-grid');
    if (!gridEl) return;

    // Build keyboard-accessible grid; pointer interactions are delegated below to prevent double-firing
    this.ui.buildGridContainer(
      gridEl,
      false,
      (r, c, _isTarget, e) => {
        // Only handle keyboard activation here (mouse/touch clicks are handled by pointerup)
        if (e && e.type === 'keydown') {
          this.handlePlacementKeyboardActivate(r, c);
        }
      },
      (r, c, entering) => {
        if (this.dragState || this.localFleetReady) return;
        if (!entering) {
          if (this.hoverCell && this.hoverCell.r === r && this.hoverCell.c === c) {
            this.hoverCell = null;
            this.hoverPreview = null;
            this.renderPlacementBoardOnly();
          }
          return;
        }
        this.hoverCell = { r, c };
        this.refreshHoverPreview();
        this.renderPlacementBoardOnly();
      },
      { interactive: true }
    );

    if (this.placementListenersBound) return;
    this.placementListenersBound = true;

    // Right-click on placement grid rotates immediately
    gridEl.addEventListener('contextmenu', (e) => {
      if (this.currentPhase !== 'PLACEMENT' || this.localFleetReady) return;
      e.preventDefault();
      this.handleRotateAction();
    });

    gridEl.addEventListener('pointerdown', (e) => {
      if (this.currentPhase !== 'PLACEMENT' || this.localFleetReady) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const cellEl = e.target.closest('.grid-cell');
      if (!cellEl) return;

      const r = parseInt(cellEl.dataset.row, 10);
      const c = parseInt(cellEl.dataset.col, 10);
      const board = this.getActivePlacementBoard();
      const occupantId = board.grid[r][c].shipId;

      this.disarmResetConfirm();
      this.clearGuideFeedback();

      // Case 1: An unplaced ship is selected -> aim & drop (works smoothly with tap or touch-slide!)
      if (this.selectedShip && !this.selectedShip.placed) {
        this.dragState = {
          pointerId: e.pointerId,
          mode: 'place',
          ship: this.selectedShip,
          grabOffset: 0,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          currentAnchorR: r,
          currentAnchorC: c
        };
        if (typeof gridEl.setPointerCapture === 'function') {
          try { gridEl.setPointerCapture(e.pointerId); } catch {}
        }
        this.hoverPreview = this.computePreviewForCell(this.selectedShip, r, c, this.isHorizontal, 0);
        this.renderPlacementBoardOnly();
        return;
      }

      // Case 2: User pressed on an already-placed ship -> tap to select/rotate, drag to move!
      if (occupantId) {
        const ship = board.getShipById(occupantId);
        if (!ship) return;
        const sorted = [...ship.occupiedCells].sort((a, b) => (ship.horizontal ? a.c - b.c : a.r - b.r));
        const origin = sorted[0];
        const grabOffset = Math.max(
          0,
          sorted.findIndex((cell) => cell.r === r && cell.c === c)
        );

        this.dragState = {
          pointerId: e.pointerId,
          mode: 'move',
          ship,
          grabOffset,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          originR: origin.r,
          originC: origin.c,
          originHorizontal: ship.horizontal,
          wasAlreadySelected: Boolean(this.selectedShip && this.selectedShip.id === ship.id),
          currentAnchorR: r,
          currentAnchorC: c
        };
        if (typeof gridEl.setPointerCapture === 'function') {
          try { gridEl.setPointerCapture(e.pointerId); } catch {}
        }
        return;
      }

      // Case 3: A placed ship is selected and user pressed an empty cell -> move it there (or slide!)
      if (this.selectedShip && this.selectedShip.placed) {
        const ship = this.selectedShip;
        const sorted = [...ship.occupiedCells].sort((a, b) => (ship.horizontal ? a.c - b.c : a.r - b.r));
        const origin = sorted[0];
        this.dragState = {
          pointerId: e.pointerId,
          mode: 'move-target',
          ship,
          grabOffset: 0,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          originR: origin.r,
          originC: origin.c,
          originHorizontal: ship.horizontal,
          currentAnchorR: r,
          currentAnchorC: c
        };
        if (typeof gridEl.setPointerCapture === 'function') {
          try { gridEl.setPointerCapture(e.pointerId); } catch {}
        }
        this.hoverPreview = this.computePreviewForCell(ship, r, c, this.isHorizontal, 0);
        this.renderPlacementBoardOnly();
      }
    });

    gridEl.addEventListener('pointermove', (e) => {
      if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
      const ds = this.dragState;
      const dist = Math.hypot(e.clientX - ds.startX, e.clientY - ds.startY);

      if (!ds.moved && dist >= 8) {
        ds.moved = true;
        if (ds.mode === 'move') {
          // Lift ship from board only once user actually drags so tapping never flickers
          const board = this.getActivePlacementBoard();
          this.selectedShip = ds.ship;
          this.isHorizontal = ds.ship.horizontal;
          board.removeShip(ds.ship);
        }
      }

      const cellPos = this.getCellFromClientPoint(e.clientX, e.clientY);
      if (cellPos) {
        ds.currentAnchorR = cellPos.r;
        ds.currentAnchorC = cellPos.c;
        if (ds.mode === 'place' || ds.mode === 'move-target' || ds.moved) {
          this.hoverPreview = this.computePreviewForCell(
            ds.ship,
            cellPos.r,
            cellPos.c,
            this.isHorizontal,
            ds.mode === 'move' ? ds.grabOffset : 0
          );
        }
      } else if (ds.moved) {
        this.hoverPreview = null;
      }

      this.renderPlacementBoardOnly();
    });

    const finishDrag = (e, canceled = false) => {
      if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
      const ds = this.dragState;
      this.dragState = null;

      if (typeof gridEl.releasePointerCapture === 'function') {
        try { gridEl.releasePointerCapture(e.pointerId); } catch {}
      }

      const board = this.getActivePlacementBoard();

      if (canceled) {
        if (ds.mode === 'move' && ds.moved) {
          board.placeShip(ds.ship, ds.originR, ds.originC, ds.originHorizontal);
        }
        this.hoverPreview = null;
        this.updatePlacementUI();
        return;
      }

      if (ds.mode === 'place') {
        if (this.hoverPreview && this.hoverPreview.valid) {
          board.placeShip(
            ds.ship,
            this.hoverPreview.startR,
            this.hoverPreview.startC,
            this.hoverPreview.isHorizontal
          );
          soundEngine.playSonarPulse();
          this.triggerShipSnap(ds.ship.id);
          this.selectedShip = board.getNextUnplacedShip();
        } else {
          soundEngine.playError();
          this.showGuideFeedback('다른 함선과 겹칩니다. 빈 칸을 선택하거나 방향을 바꿔보세요.');
        }
      } else if (ds.mode === 'move') {
        if (!ds.moved) {
          // Clean tap on a placed ship: first tap selects, second tap rotates in-place!
          if (ds.wasAlreadySelected) {
            this.rotatePlacedShip(ds.ship, ds.currentAnchorR, ds.currentAnchorC);
          } else {
            this.selectedShip = ds.ship;
            this.isHorizontal = ds.ship.horizontal;
            soundEngine.playRadarPing();
          }
        } else {
          // Dragged placed ship to new spot
          if (this.hoverPreview && this.hoverPreview.valid) {
            board.placeShip(
              ds.ship,
              this.hoverPreview.startR,
              this.hoverPreview.startC,
              this.hoverPreview.isHorizontal
            );
            soundEngine.playSonarPulse();
            this.triggerShipSnap(ds.ship.id);
            this.selectedShip = board.getNextUnplacedShip();
          } else {
            // Snap back gracefully if dropped out of bounds or overlapping
            board.placeShip(ds.ship, ds.originR, ds.originC, ds.originHorizontal);
            soundEngine.playError();
            this.triggerShipShake(ds.ship.id);
            this.showGuideFeedback('놓을 수 없는 위치여서 원래 자리로 되돌렸습니다.');
          }
        }
      } else if (ds.mode === 'move-target') {
        if (this.hoverPreview && this.hoverPreview.valid) {
          board.placeShip(
            ds.ship,
            this.hoverPreview.startR,
            this.hoverPreview.startC,
            this.hoverPreview.isHorizontal
          );
          soundEngine.playSonarPulse();
          this.triggerShipSnap(ds.ship.id);
          this.selectedShip = board.getNextUnplacedShip();
        } else {
          soundEngine.playError();
          this.showGuideFeedback('다른 함선과 겹쳐 이동할 수 없습니다.');
        }
      }

      this.hoverPreview = null;
      this.updatePlacementUI();
    };

    gridEl.addEventListener('pointerup', (e) => finishDrag(e, false));
    gridEl.addEventListener('pointercancel', (e) => finishDrag(e, true));
  }

  handlePlacementKeyboardActivate(r, c) {
    if (this.currentPhase !== 'PLACEMENT' || this.localFleetReady) return;
    const board = this.getActivePlacementBoard();
    const occupantId = board.grid[r][c].shipId;

    if (this.selectedShip && !this.selectedShip.placed) {
      const preview = this.computePreviewForCell(this.selectedShip, r, c, this.isHorizontal, 0);
      if (preview.valid) {
        board.placeShip(this.selectedShip, preview.startR, preview.startC, preview.isHorizontal);
        soundEngine.playSonarPulse();
        this.triggerShipSnap(this.selectedShip.id);
        this.selectedShip = board.getNextUnplacedShip();
      } else {
        soundEngine.playError();
        this.showGuideFeedback('다른 함선과 겹칩니다. 다른 칸을 선택하거나 R 키로 회전해 보세요.');
      }
      this.updatePlacementUI();
      return;
    }

    if (occupantId) {
      const ship = board.getShipById(occupantId);
      if (this.selectedShip && this.selectedShip.id === ship.id) {
        this.rotatePlacedShip(ship, r, c);
      } else {
        this.selectedShip = ship;
        this.isHorizontal = ship.horizontal;
        soundEngine.playRadarPing();
      }
      this.updatePlacementUI();
      return;
    }

    if (this.selectedShip && this.selectedShip.placed) {
      const preview = this.computePreviewForCell(this.selectedShip, r, c, this.isHorizontal, 0);
      if (preview.valid) {
        board.placeShip(this.selectedShip, preview.startR, preview.startC, preview.isHorizontal);
        soundEngine.playSonarPulse();
        this.triggerShipSnap(this.selectedShip.id);
        this.selectedShip = board.getNextUnplacedShip();
      } else {
        soundEngine.playError();
        this.showGuideFeedback('이동할 공간이 부족합니다.');
      }
      this.updatePlacementUI();
    }
  }

  rotatePlacedShip(ship, pivotR = null, pivotC = null) {
    const board = this.getActivePlacementBoard();
    const rotated = board.findRotationPlacement(ship, pivotR, pivotC);
    if (rotated) {
      board.placeShip(ship, rotated.r, rotated.c, rotated.horizontal);
      this.isHorizontal = rotated.horizontal;
      this.selectedShip = ship;
      soundEngine.playRotate();
      this.triggerShipSnap(ship.id);
      this.clearGuideFeedback();
      this.updatePlacementUI();
    } else {
      soundEngine.playError();
      this.triggerShipShake(ship.id);
      this.showGuideFeedback('주변 함선 때문에 회전할 공간이 부족합니다. 먼저 빈 곳으로 옮겨주세요.');
    }
  }

  handleRotateAction() {
    if (this.currentPhase !== 'PLACEMENT' || this.localFleetReady) return;
    if (this.selectedShip && this.selectedShip.placed) {
      this.rotatePlacedShip(this.selectedShip);
      return;
    }

    this.isHorizontal = !this.isHorizontal;
    soundEngine.playRotate();
    this.refreshHoverPreview();
    this.updatePlacementUI();
  }

  refreshHoverPreview() {
    if (!this.hoverCell || !this.selectedShip) {
      this.hoverPreview = null;
      return;
    }
    const board = this.getActivePlacementBoard();
    const { r, c } = this.hoverCell;

    if (!this.selectedShip.placed) {
      this.hoverPreview = this.computePreviewForCell(this.selectedShip, r, c, this.isHorizontal, 0);
    } else if (board.grid[r][c].shipId !== this.selectedShip.id) {
      this.hoverPreview = this.computePreviewForCell(this.selectedShip, r, c, this.isHorizontal, 0);
    } else {
      this.hoverPreview = null;
    }
  }

  renderPlacementBoardOnly() {
    const board = this.getActivePlacementBoard();
    this.ui.renderPlacementBoard(board, {
      selectedShip: this.selectedShip,
      preview: this.hoverPreview,
      lastPlacedShipId: this.lastPlacedShipId,
      shakeShipId: this.shakeShipId
    });
  }

  updatePlacementGuide() {
    const board = this.getActivePlacementBoard();
    const placedCount = board.ships.filter((s) => s.placed).length;
    const totalCount = board.ships.length;

    const guideEl = document.getElementById('placement-guide');
    const progressEl = document.getElementById('placement-progress');
    const hintEl = document.getElementById('placement-hint');
    const unplaceBtn = document.getElementById('btn-unplace-selected');

    if (progressEl) {
      progressEl.textContent = `${placedCount}/${totalCount}`;
    }

    if (unplaceBtn) {
      const canUnplace = Boolean(this.selectedShip && this.selectedShip.placed && !this.localFleetReady);
      unplaceBtn.classList.toggle('hidden', !canUnplace);
    }

    if (!guideEl || !hintEl) return;

    guideEl.classList.remove('guide-ready', 'guide-error');

    if (this.guideFeedback) {
      guideEl.classList.add(this.guideFeedback.type === 'ready' ? 'guide-ready' : 'guide-error');
      hintEl.textContent = this.guideFeedback.text;
      return;
    }

    const dirText = this.isHorizontal ? '가로' : '세로';

    if (this.localFleetReady) {
      guideEl.classList.add('guide-ready');
      hintEl.textContent = '배치 완료. 상대방이 준비될 때까지 기다리고 있습니다.';
    } else if (this.selectedShip && !this.selectedShip.placed) {
      hintEl.textContent = `${this.selectedShip.shortName} (${this.selectedShip.size}칸 · ${dirText}) — 놓을 칸을 누르거나 끌어 배치하세요.`;
    } else if (this.selectedShip && this.selectedShip.placed) {
      hintEl.textContent = `${this.selectedShip.shortName} 수정 중 — 다시 탭하면 회전, 빈 칸으로 끌면 이동합니다.`;
    } else if (board.allShipsPlaced()) {
      guideEl.classList.add('guide-ready');
      hintEl.textContent = '모든 함선을 배치했습니다. 전투를 시작하거나 위치를 미세 조정하세요.';
    } else {
      hintEl.textContent = '배치할 함선을 위 목록에서 선택하세요.';
    }
  }

  updatePlacementUI() {
    const board = this.getActivePlacementBoard();
    const titleEl = document.getElementById('placement-title');
    if (titleEl) {
      if (this.mode === GAME_MODES.PASS_AND_PLAY) {
        titleEl.textContent = `${this.getActivePlayerName()} · 함대 배치`;
      } else if (this.mode === GAME_MODES.VS_AI) {
        titleEl.textContent = `AI ${this.getAIDifficultyLabel()} · 함대 배치`;
      } else {
        titleEl.textContent = '함대 배치';
      }
    }

    const rotateBtn = document.getElementById('btn-rotate');
    if (rotateBtn) {
      if (this.selectedShip && this.selectedShip.placed) {
        rotateBtn.textContent = `${this.selectedShip.shortName} 회전`;
      } else {
        rotateBtn.textContent = this.isHorizontal ? '가로 방향' : '세로 방향';
      }
      rotateBtn.disabled = this.localFleetReady;
    }

    const autoBtn = document.getElementById('btn-auto-place');
    const resetBtn = document.getElementById('btn-reset-place');
    if (autoBtn) autoBtn.disabled = this.localFleetReady;
    if (resetBtn) resetBtn.disabled = this.localFleetReady;

    this.renderPlacementBoardOnly();
    this.updatePlacementGuide();

    this.ui.renderShipDock(board, this.selectedShip ? this.selectedShip.id : null, (ship) => {
      if (this.localFleetReady) return;
      this.clearGuideFeedback();
      if (this.selectedShip && this.selectedShip.id === ship.id && ship.placed) {
        // Deselect placed ship if clicked again in dock
        this.selectedShip = board.getNextUnplacedShip();
      } else {
        this.selectedShip = ship;
        if (ship.placed) {
          this.isHorizontal = ship.horizontal;
        }
      }
      this.hoverPreview = null;
      this.disarmResetConfirm();
      soundEngine.playRadarPing();
      this.updatePlacementUI();
    });

    const ready = board.allShipsPlaced();
    const btnStart = document.getElementById('btn-start-battle');
    if (btnStart) {
      btnStart.disabled = !ready || this.localFleetReady;
      btnStart.classList.toggle('glow-btn', ready && !this.localFleetReady);
      btnStart.textContent = this.localFleetReady ? '상대방 준비 대기 중' : '전투 시작';
    }

    const waitingBanner = document.getElementById('p2p-waiting-banner');
    if (waitingBanner) {
      waitingBanner.classList.toggle('hidden', !(this.mode === GAME_MODES.REMOTE_P2P && this.localFleetReady && !this.remoteFleetReady));
    }

    this.saveGameSnapshot();
  }

  onPlacementFinished() {
    const board = this.getActivePlacementBoard();
    if (!board.allShipsPlaced()) return;

    if (this.mode === GAME_MODES.PASS_AND_PLAY) {
      if (this.activePlayerIndex === 0) {
        // Player 1 finished placement -> Curtain overlay -> Player 2 placement
        this.pendingNextPlayerIndex = 1;
        this.saveGameSnapshot();
        this.ui.showPrivacyOverlay(
          '플레이어 2',
          () => {
            this.pendingNextPlayerIndex = null;
            this.activePlayerIndex = 1;
            this.isHorizontal = true;
            this.hoverPreview = null;
            this.hoverCell = null;
            this.clearGuideFeedback();
            this.selectedShip = this.getActivePlacementBoard().getNextUnplacedShip();
            this.setupPlacementGrid();
            this.updatePlacementUI();
          },
          '기기를 넘긴 뒤 화면을 열어 함대를 배치하세요.'
        );
      } else {
        // Player 2 finished placement -> Curtain overlay -> Hand back to Player 1 for Turn 1!
        this.pendingNextPlayerIndex = 0;
        this.ui.showPrivacyOverlay(
          '플레이어 1',
          () => {
            this.pendingNextPlayerIndex = null;
            this.activePlayerIndex = 0;
            this.startBattlePhase();
          },
          '배치가 끝났습니다. 기기를 넘겨 첫 공격을 시작하세요.'
        );
      }
    } else if (this.mode === GAME_MODES.REMOTE_P2P) {
      this.localFleetReady = true;
      this.selectedShip = null;
      this.hoverPreview = null;
      if (this.net) {
        this.net.send({ type: 'FLEET_READY' });
      }
      if (this.remoteFleetReady) {
        this.activePlayerIndex = 0; // Host (0) always fires first
        this.startBattlePhase();
      } else {
        soundEngine.playRadarPing();
        this.updatePlacementUI();
      }
    } else {
      // vs AI mode
      this.startBattlePhase();
    }
  }

  startBattlePhase() {
    this.currentPhase = 'BATTLE';
    this.isProcessingShot = false;
    this.pendingNextPlayerIndex = null;
    this.showScreen('screen-battle');

    this.setupBattleGrids();
    this.updateBattleUI();
    this.saveGameSnapshot();
    soundEngine.playSonarPulse();
  }

  setupBattleGrids() {
    this.ui.buildGridContainer(document.getElementById('player-grid'), false);
    this.ui.buildGridContainer(
      document.getElementById('target-grid'),
      true,
      (r, c) => this.handleTargetCellClick(r, c)
    );
  }

  spawnCellFX(gridId, r, c, result) {
    const cellEl = document.querySelector(`#${gridId} [data-row="${r}"][data-col="${c}"]`);
    if (!cellEl) return;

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

  handleTargetCellClick(r, c) {
    if (this.currentPhase !== 'BATTLE' || this.isProcessingShot) return;

    if (this.mode === GAME_MODES.VS_AI && this.activePlayerIndex !== 0) return;

    if (this.mode === GAME_MODES.REMOTE_P2P) {
      if (!this.net || !this.net.connected || !this.isLocalTurn()) return;
      if (this.player2Board.shotsReceived.has(`${r},${c}`)) return;

      this.isProcessingShot = true;
      soundEngine.playLaunch();
      this.updateBattleUI();

      // Send attack request; opponent validates against their real board and returns ATTACK_RESULT
      this.net.send({ type: 'ATTACK_REQUEST', r, c });
      return;
    }

    const opponentBoard =
      this.mode === GAME_MODES.PASS_AND_PLAY && this.activePlayerIndex === 1
        ? this.player1Board
        : this.player2Board;

    if (opponentBoard.shotsReceived.has(`${r},${c}`)) {
      return;
    }

    this.isProcessingShot = true;
    this.updateBattleUI();
    soundEngine.playLaunch();

    this.scheduleTimer(() => {
      if (this.currentPhase !== 'BATTLE') return;

      const result = opponentBoard.receiveAttack(r, c);
      if (!result.valid) {
        this.isProcessingShot = false;
        this.updateBattleUI();
        return;
      }

      this.spawnCellFX('target-grid', r, c, result);
      this.updateBattleUI();

      // Check Win Condition
      if (result.allSunk) {
        this.isProcessingShot = false;
        this.lastWinnerIndex = this.activePlayerIndex;
        this.handleGameOver(this.getActivePlayerName(), true);
        return;
      }

      // STRICT 1-SHOT ALTERNATING TURN RULE: ALWAYS switch turn after EVERY shot!
      if (this.mode === GAME_MODES.VS_AI) {
        this.activePlayerIndex = 1;
        this.updateBattleUI();
        this.saveGameSnapshot();
        this.scheduleTimer(() => {
          if (this.isPaused) {
            this.deferredAfterResume = () => this.executeAITurn();
            return;
          }
          this.executeAITurn();
        }, 900);
      } else if (this.mode === GAME_MODES.PASS_AND_PLAY) {
        const nextIndex = this.activePlayerIndex === 0 ? 1 : 0;
        const nextName = nextIndex === 0 ? '플레이어 1' : '플레이어 2';
        this.pendingNextPlayerIndex = nextIndex;
        this.saveGameSnapshot();

        const openNextCurtain = () => {
          this.isProcessingShot = false;
          this.ui.showPrivacyOverlay(nextName, () => {
            this.pendingNextPlayerIndex = null;
            this.activePlayerIndex = nextIndex;
            this.updateBattleUI();
            this.saveGameSnapshot();
          });
        };

        this.scheduleTimer(() => {
          if (this.isPaused) {
            this.deferredAfterResume = openNextCurtain;
            return;
          }
          openNextCurtain();
        }, 1100);
      }
    }, 300);
  }

  executeAITurn() {
    if (this.currentPhase !== 'BATTLE' || this.activePlayerIndex !== 1) return;

    const target = this.ai.getNextTarget(this.player1Board);
    if (!target) {
      this.isProcessingShot = false;
      this.activePlayerIndex = 0;
      this.updateBattleUI();
      this.saveGameSnapshot();
      return;
    }

    soundEngine.playLaunch();

    this.scheduleTimer(() => {
      if (this.currentPhase !== 'BATTLE') return;

      const result = this.player1Board.receiveAttack(target.r, target.c);
      this.ai.registerAttackResult(target.r, target.c, result, this.player1Board);

      this.spawnCellFX('player-grid', target.r, target.c, result);
      this.updateBattleUI();

      if (result.allSunk) {
        this.isProcessingShot = false;
        this.lastWinnerIndex = 1;
        this.handleGameOver('AI', false);
        return;
      }

      // STRICT 1-SHOT ALTERNATING TURN RULE
      this.isProcessingShot = false;
      this.activePlayerIndex = 0;
      this.updateBattleUI();
      this.saveGameSnapshot();
    }, 500);
  }

  updateBattleUI() {
    let myBoard;
    let oppBoard;

    if (this.mode === GAME_MODES.PASS_AND_PLAY) {
      const isP1 = this.activePlayerIndex === 0;
      myBoard = isP1 ? this.player1Board : this.player2Board;
      oppBoard = isP1 ? this.player2Board : this.player1Board;
    } else {
      myBoard = this.player1Board;
      oppBoard = this.player2Board;
    }

    const canShootNow = this.isLocalTurn() && !this.isProcessingShot && this.currentPhase === 'BATTLE';

    const bannerEl = document.getElementById('turn-banner');
    if (bannerEl) {
      let statusText = '';
      let isPrimaryStyle = true;

      if (this.mode === GAME_MODES.VS_AI) {
        isPrimaryStyle = this.activePlayerIndex === 0;
        statusText = isPrimaryStyle
          ? '내 차례 · 적 해역을 눌러 공격하세요'
          : 'AI가 공격할 위치를 고르는 중';
      } else if (this.mode === GAME_MODES.REMOTE_P2P) {
        isPrimaryStyle = this.isLocalTurn();
        statusText = isPrimaryStyle
          ? '내 차례 · 적 해역을 눌러 공격하세요'
          : '상대 차례 · 잠시 기다려주세요';
      } else {
        isPrimaryStyle = this.activePlayerIndex === 0;
        statusText = `${this.getActivePlayerName()} 차례 · 적 해역을 눌러 공격하세요`;
      }

      bannerEl.innerHTML = '';
      const indicator = document.createElement('span');
      indicator.className = `turn-indicator ${isPrimaryStyle ? 'p1-turn' : 'p2-turn'}`;

      const dot = document.createElement('span');
      dot.className = 'turn-dot';
      dot.setAttribute('aria-hidden', 'true');

      const textSpan = document.createElement('span');
      textSpan.textContent = statusText;

      indicator.append(dot, textSpan);
      bannerEl.appendChild(indicator);
    }

    this.ui.renderPlayerBoard(myBoard);
    this.ui.renderTargetBoard(oppBoard, canShootNow);

    this.ui.renderFleetStatus('my-fleet-status', myBoard, '내 함대');
    const oppTitle =
      this.mode === GAME_MODES.VS_AI
        ? `적 함대 · ${this.getAIDifficultyLabel()}`
        : '적 함대';
    this.ui.renderFleetStatus('opp-fleet-status', oppBoard, oppTitle);
  }

  handleGameOver(winnerName, isPositiveVictory = true) {
    this.currentPhase = 'GAME_OVER';
    this.pendingNextPlayerIndex = null;
    this.deferredAfterResume = null;
    this.isPaused = false;
    this.closeDialog('modal-pause');
    this.clearGameSnapshot();
    this.updateHeaderAction();

    const playWinFanfare = this.mode === GAME_MODES.PASS_AND_PLAY || isPositiveVictory;

    if (playWinFanfare) {
      soundEngine.playVictory();
    } else {
      soundEngine.playDefeat();
    }

    const iconEl = document.getElementById('gameover-icon');
    const winnerEl = document.getElementById('gameover-winner');
    const descEl = document.getElementById('gameover-desc');

    if (iconEl) {
      iconEl.className = playWinFanfare ? 'result-emblem' : 'result-emblem emblem-defeat';
      iconEl.innerHTML = playWinFanfare
        ? '<svg class="ui-icon" viewBox="0 0 24 24"><path d="M6 4h12v5a6 6 0 0 1-12 0V4Z"/><path d="M6 6H3v2a3 3 0 0 0 3 3"/><path d="M18 6h3v2a3 3 0 0 1-3 3"/><path d="M12 15v4"/><path d="M8 20h8"/></svg>'
        : '<svg class="ui-icon" viewBox="0 0 24 24"><path d="M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3Z"/><path d="m9.5 9.5 5 5"/><path d="m14.5 9.5-5 5"/></svg>';
    }

    if (winnerEl) {
      if (this.mode === GAME_MODES.PASS_AND_PLAY) {
        winnerEl.textContent = `${winnerName} 승리`;
      } else {
        winnerEl.textContent = isPositiveVictory ? '승리했습니다' : '패배했습니다';
      }
    }

    if (descEl) {
      if (this.mode === GAME_MODES.PASS_AND_PLAY) {
        const subject = winnerName.endsWith('1') ? `${winnerName}이` : `${winnerName}가`;
        descEl.textContent = `${subject} 상대 함선 4척을 모두 격침했습니다.`;
      } else if (this.mode === GAME_MODES.VS_AI) {
        const diffLabel = this.getAIDifficultyLabel();
        descEl.textContent = isPositiveVictory
          ? `${diffLabel} AI의 함선 4척을 모두 격침했습니다.`
          : '내 함대가 모두 격침되었습니다. 상대 배치를 확인해 보세요.';
      } else {
        descEl.textContent = isPositiveVictory
          ? '상대 함선 4척을 모두 격침했습니다.'
          : '내 함대가 모두 격침되었습니다. 상대 배치를 확인해 보세요.';
      }
    }

    this.openDialog('modal-gameover');
  }

  showRemoteModal() {
    const statusEl = document.getElementById('remote-status');
    if (statusEl) statusEl.innerHTML = '';
    this.setRemoteModalDismissLock('idle');
    this.openDialog('modal-remote');
  }

  setRemoteModalDismissLock(mode = 'idle') {
    const dlg = document.getElementById('modal-remote');
    const closeBtn = document.getElementById('btn-close-remote');
    if (dlg) {
      const lock = mode === 'host' || mode === 'guest';
      dlg.setAttribute('closedby', lock ? 'closerequest' : 'any');
    }
    if (closeBtn) {
      if (mode === 'host') {
        closeBtn.textContent = '방 닫기';
      } else if (mode === 'guest') {
        closeBtn.textContent = '연결 취소';
      } else {
        closeBtn.textContent = '닫기';
      }
    }
  }

  renderRemoteError(message, onRetry = null) {
    const statusEl = document.getElementById('remote-status');
    if (!statusEl) return;
    statusEl.innerHTML = '';

    const box = document.createElement('div');
    box.className = 'remote-error';
    box.setAttribute('role', 'alert');

    const msgEl = document.createElement('p');
    msgEl.textContent = message;
    box.appendChild(msgEl);

    if (typeof onRetry === 'function') {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-tiny btn-primary';
      retryBtn.textContent = '다시 시도';
      retryBtn.addEventListener('click', () => onRetry());
      box.appendChild(retryBtn);
    }

    statusEl.appendChild(box);
  }

  renderHostRoomCard(roomCode, state = 'registering') {
    const statusEl = document.getElementById('remote-status');
    if (!statusEl) return;

    // If reconnecting an already-shown room card, update only the live status pill cleanly in place
    const existingCode = document.getElementById('generated-room-code');
    const existingPill = document.getElementById('host-live-pill');
    if (existingCode && existingCode.textContent === roomCode && existingPill) {
      if (state === 'ready') {
        existingPill.className = 'room-live-pill pill-ready';
        existingPill.textContent = '방 열림 · 입장 대기 중';
      } else if (state === 'reconnecting') {
        existingPill.className = 'room-live-pill pill-pending';
        existingPill.textContent = '서버 재연결 중 · 코드 유지';
      }
      return;
    }

    if (state === 'registering') {
      statusEl.innerHTML = '';
      const card = document.createElement('div');
      card.className = 'remote-connecting';

      const main = document.createElement('div');
      main.className = 'remote-connecting-main';
      main.textContent = '방을 여는 중...';

      const sub = document.createElement('div');
      sub.className = 'remote-connecting-sub';
      sub.textContent = '준비가 끝나면 6자리 방 코드와 QR이 표시됩니다.';

      card.append(main, sub);
      statusEl.appendChild(card);
      return;
    }

    const { url } = this.getShareBaseUrl();
    const joinUrl = `${url}?room=${roomCode}`;

    statusEl.innerHTML = '';

    const box = document.createElement('div');
    box.className = 'code-box';

    const pill = document.createElement('div');
    pill.id = 'host-live-pill';
    pill.className = state === 'ready' ? 'room-live-pill pill-ready' : 'room-live-pill pill-pending';
    pill.textContent =
      state === 'ready'
        ? '방 열림 · 입장 대기 중'
        : '서버 재연결 중 · 코드 유지';

    const codeRow = document.createElement('div');
    codeRow.className = 'code-row';

    const codeText = document.createElement('strong');
    codeText.id = 'generated-room-code';
    codeText.className = 'code-text selectable';
    codeText.textContent = roomCode;

    const copyWrap = document.createElement('span');
    copyWrap.className = 'copy-control';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-tiny';
    copyBtn.setAttribute('command', '--copy');
    copyBtn.setAttribute('commandfor', 'generated-room-code');
    copyBtn.textContent = '코드 복사';

    const copyTip = document.createElement('span');
    copyTip.className = 'copy-tip';
    copyTip.setAttribute('role', 'status');

    copyWrap.append(copyBtn, copyTip);
    codeRow.append(codeText, copyWrap);

    const qrWrap = document.createElement('div');
    qrWrap.className = 'room-qr-frame';
    qrWrap.appendChild(createQRCodeSVG(joinUrl, { label: `방 코드 ${roomCode} 자동 입장 QR 코드` }));

    // Hidden selectable join URL target for one-tap invite link copy
    const hiddenLink = document.createElement('span');
    hiddenLink.id = 'generated-room-link';
    hiddenLink.className = 'visually-hidden';
    hiddenLink.textContent = joinUrl;

    const shareRow = document.createElement('div');
    shareRow.className = 'room-share-row';

    const linkCopyWrap = document.createElement('span');
    linkCopyWrap.className = 'copy-control';

    const linkCopyBtn = document.createElement('button');
    linkCopyBtn.type = 'button';
    linkCopyBtn.className = 'btn btn-tiny';
    linkCopyBtn.setAttribute('command', '--copy');
    linkCopyBtn.setAttribute('commandfor', 'generated-room-link');
    linkCopyBtn.textContent = '초대 링크 복사';

    const linkCopyTip = document.createElement('span');
    linkCopyTip.className = 'copy-tip';
    linkCopyTip.setAttribute('role', 'status');

    linkCopyWrap.append(linkCopyBtn, linkCopyTip);
    shareRow.appendChild(linkCopyWrap);

    if (typeof navigator.share === 'function') {
      const shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'btn btn-tiny btn-primary';
      shareBtn.textContent = '초대 보내기';
      shareBtn.addEventListener('click', async () => {
        try {
          await navigator.share({
            title: `배틀쉽 대전 초대 (${roomCode})`,
            text: `방 코드 ${roomCode}로 바로 입장하세요.`,
            url: joinUrl
          });
        } catch {
          // User canceled share sheet
        }
      });
      shareRow.appendChild(shareBtn);
    }

    const info = document.createElement('p');
    info.className = 'sub-info';
    info.textContent =
      '상대방이 입장할 때까지 이 화면을 유지하세요. 초대 링크를 보내고 돌아와도 방은 유지됩니다.';

    box.append(pill, codeRow, qrWrap, hiddenLink, shareRow, info);
    statusEl.appendChild(box);
  }

  renderGuestConnecting(roomCode, attempt = 1, maxAttempts = 8, isRetrying = false) {
    const statusEl = document.getElementById('remote-status');
    if (!statusEl) return;
    statusEl.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'remote-connecting';

    const main = document.createElement('div');
    main.className = 'remote-connecting-main';
    main.textContent = isRetrying
      ? `방 ${roomCode} 찾는 중 (${attempt}/${maxAttempts})`
      : `방 ${roomCode} 연결 중...`;

    const sub = document.createElement('div');
    sub.className = 'remote-connecting-sub';
    sub.textContent = isRetrying
      ? '상대방이 메신저에서 돌아오는 중이면 자동으로 연결됩니다.'
      : '상대방 기기에 방 열림 화면이 켜져 있어야 연결됩니다.';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-tiny';
    cancelBtn.textContent = '연결 취소';
    cancelBtn.addEventListener('click', () => {
      if (this.net && !this.net.connected) {
        this.net.disconnect();
        this.net = null;
      }
      this.setRemoteModalDismissLock('idle');
      statusEl.innerHTML = '';
    });

    card.append(main, sub, cancelBtn);
    statusEl.appendChild(card);
  }

  initPeerNet(isHost, code = null) {
    if (this.net) {
      this.net.disconnect();
      this.net = null;
    }

    const cleanCode = code ? extractRoomCode(code) : null;
    this.lastRemoteIntent = { isHost: Boolean(isHost), code: cleanCode };

    this.net = new PeerNet(
      (msg) => this.handlePeerMessage(msg),
      (status) => this.handlePeerStatus(status)
    );

    if (isHost) {
      this.setRemoteModalDismissLock('host');
      this.net.createRoom();
    } else {
      this.setRemoteModalDismissLock('guest');
      this.net.joinRoom(cleanCode || '');
    }
  }

  handlePeerStatus(status) {
    if (status.type === 'HOST_REGISTERING') {
      this.setRemoteModalDismissLock('host');
      this.renderHostRoomCard(status.roomCode, 'registering');
    } else if (status.type === 'HOST_READY') {
      this.setRemoteModalDismissLock('host');
      this.renderHostRoomCard(status.roomCode, 'ready');
      soundEngine.playRadarPing();
    } else if (status.type === 'HOST_RECONNECTING') {
      this.setRemoteModalDismissLock('host');
      this.renderHostRoomCard(status.roomCode, 'reconnecting');
    } else if (status.type === 'GUEST_CONNECTING') {
      this.setRemoteModalDismissLock('guest');
      this.renderGuestConnecting(status.roomCode, status.attempt, status.maxAttempts, false);
    } else if (status.type === 'GUEST_RETRYING') {
      this.setRemoteModalDismissLock('guest');
      this.renderGuestConnecting(status.roomCode, status.attempt, status.maxAttempts, true);
    } else if (status.type === 'CONNECTED') {
      this.matchRound = 1;
      this.setRemoteModalDismissLock('idle');
      this.closeDialog('modal-remote');
      this.startMode(GAME_MODES.REMOTE_P2P, true);
    } else if (status.type === 'ERROR') {
      this.setRemoteModalDismissLock('idle');
      const intent = this.lastRemoteIntent;
      const retryFn = intent
        ? () => this.initPeerNet(intent.isHost, intent.code)
        : null;
      this.renderRemoteError(
        status.message || '연결에 실패했습니다. 다시 시도해 주세요.',
        retryFn
      );
    } else if (status.type === 'DISCONNECTED') {
      if (this.mode === GAME_MODES.REMOTE_P2P && this.currentPhase !== 'MODE_SELECT') {
        this.isProcessingShot = false;
        const bannerEl = document.getElementById('turn-banner');
        if (bannerEl) {
          bannerEl.innerHTML = '';
          const indicator = document.createElement('span');
          indicator.className = 'turn-indicator p2-turn';
          const textSpan = document.createElement('span');
          textSpan.textContent = '상대방과 연결이 끊어졌습니다. 일시정지에서 메인으로 나가 다시 연결하세요.';
          indicator.appendChild(textSpan);
          bannerEl.appendChild(indicator);
        }
        if (this.currentPhase === 'PLACEMENT') {
          this.localFleetReady = false;
          this.remoteFleetReady = false;
          this.updatePlacementUI();
          this.showGuideFeedback('상대방과 연결이 끊어졌습니다.', 'error', 5000);
        }
      }
    }
  }

  handlePeerMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'FLEET_READY') {
      this.remoteFleetReady = true;
      if (this.currentPhase === 'PLACEMENT') {
        if (this.localFleetReady) {
          this.activePlayerIndex = 0; // Host shoots first
          this.startBattlePhase();
        } else {
          soundEngine.playRadarPing();
          this.showGuideFeedback('상대방이 배치를 마쳤습니다. 완료하면 바로 전투가 시작됩니다.', 'ready', 4000);
        }
      }
      return;
    }

    if (msg.type === 'ATTACK_REQUEST') {
      if (this.currentPhase !== 'BATTLE') return;
      const r = Number(msg.r);
      const c = Number(msg.c);
      if (!Number.isInteger(r) || !Number.isInteger(c)) return;
      if (r < 0 || r >= GRID_SIZE || c < 0 || c >= GRID_SIZE) return;

      const result = this.player1Board.receiveAttack(r, c);
      if (!result.valid) return;

      this.spawnCellFX('player-grid', r, c, result);

      if (this.net) {
        this.net.send({
          type: 'ATTACK_RESULT',
          r,
          c,
          hit: result.hit,
          sunk: result.sunk,
          shipId: result.ship ? result.ship.id : null,
          shipHorizontal: result.ship ? result.ship.horizontal : true,
          shipCells: result.sunk && result.ship ? result.ship.occupiedCells : null,
          allSunk: result.allSunk,
          fullFleet: result.allSunk ? this.player1Board.exportFleetLayout() : null
        });
      }

      if (result.allSunk) {
        this.updateBattleUI();
        this.handleGameOver('상대방', false);
      } else {
        this.activePlayerIndex = this.activePlayerIndex === 0 ? 1 : 0;
        this.updateBattleUI();
      }
      return;
    }

    if (msg.type === 'ATTACK_RESULT') {
      if (this.currentPhase !== 'BATTLE') return;
      const r = Number(msg.r);
      const c = Number(msg.c);
      if (!Number.isInteger(r) || !Number.isInteger(c)) return;

      this.player2Board.recordRemoteAttackResult(r, c, msg);
      this.spawnCellFX('target-grid', r, c, msg);
      this.isProcessingShot = false;

      if (msg.allSunk) {
        if (this.net) {
          this.net.send({
            type: 'FLEET_REVEAL',
            fullFleet: this.player1Board.exportFleetLayout()
          });
        }
        this.updateBattleUI();
        this.handleGameOver('나', true);
      } else {
        this.activePlayerIndex = this.activePlayerIndex === 0 ? 1 : 0;
        this.updateBattleUI();
      }
      return;
    }

    if (msg.type === 'FLEET_REVEAL') {
      this.player2Board.applyFleetLayout(msg.fullFleet);
      const answerModal = document.getElementById('modal-answer-sheet');
      if (answerModal && answerModal.open) {
        this.ui.renderAnswerSheetBoard(this.player2Board);
      }
      return;
    }

    if (msg.type === 'REMATCH_START') {
      const incomingRound = Number.isInteger(msg.round) ? msg.round : this.matchRound + 1;
      if (incomingRound <= this.matchRound) return;
      this.matchRound = incomingRound;
      this.startMode(GAME_MODES.REMOTE_P2P, true);
    }
  }

  showScreen(screenId) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.add('hidden'));
    const target = document.getElementById(screenId);
    if (target) target.classList.remove('hidden');
    this.updateHeaderAction();
  }

  backToMenu(options = {}) {
    const keepSave = Boolean(options && options.keepSave);
    this.sessionToken++;
    this.clearPendingTimers();
    this.closeAllDialogs();
    this.fx.clear();

    this.currentPhase = 'MODE_SELECT';
    this.isProcessingShot = false;
    this.isPaused = false;
    this.deferredAfterResume = null;
    this.pendingNextPlayerIndex = null;
    this.localFleetReady = false;
    this.remoteFleetReady = false;
    this.dragState = null;
    this.hoverPreview = null;
    this.selectedShip = null;

    if (this.net) {
      this.net.disconnect();
      this.net = null;
    }

    if (!keepSave) {
      this.clearGameSnapshot();
    }

    this.showScreen('screen-menu');
    this.refreshResumeBanner();
  }
}

// Start Game Engine on DOM ready
window.addEventListener('DOMContentLoaded', () => {
  window.game = new GameController();
});
