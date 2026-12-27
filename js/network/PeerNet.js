// Peer-to-Peer Network Controller using PeerJS (JSON WebRTC) & BroadcastChannel Fallback

const PEER_PREFIX = 'MSHIT-';
const FALLBACK_PEERJS_CDN = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';

const PEER_CONFIG = {
  debug: 1,
  pingInterval: 5000,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ]
  }
};

const HOST_REG_TIMEOUT_MS = 10000;
const GUEST_OPEN_TIMEOUT_MS = 10000;
const GUEST_ATTEMPT_TIMEOUT_MS = 8500;
const GUEST_RETRY_DELAY_MS = 2000;
const GUEST_MAX_ATTEMPTS = 8;
const HEARTBEAT_INTERVAL_MS = 4000;
const HEARTBEAT_TIMEOUT_MS = 15000;

/**
 * Extracts a clean 6-character room code from raw input, spaced text, or a full ?room=XXXXXX URL.
 */
export function extractRoomCode(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return '';
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  // Support full invite URLs like https://ms-hit.vercel.app/?room=WTFTQT
  const urlMatch = trimmed.match(/[?&]room=([A-Za-z0-9]{6})(?:[&#\s]|$)/i);
  if (urlMatch) {
    return urlMatch[1].toUpperCase();
  }

  // If the scanned/pasted string is a URL without ?room=XXXXXX, do NOT extract domain words like "VERCEL"
  if (/https?:\/\//i.test(trimmed) || /\.[a-z]{2,}\//i.test(trimmed)) {
    return '';
  }

  // Strip non-alphanumeric characters (spaces, hyphens, colons)
  const cleaned = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length <= 6) {
    return cleaned;
  }

  // Fallback: look for a standalone 6-char uppercase/alphanumeric token inside pasted chat text
  const tokenMatch = trimmed.toUpperCase().match(/\b([A-HJ-NP-Z2-9]{6})\b/);
  if (tokenMatch) {
    return tokenMatch[1];
  }

  return cleaned.slice(0, 6);
}

/**
 * Ensures window.Peer is loaded (waits for deferred vendor script or falls back to jsDelivr CDN).
 */
function ensurePeerLibrary() {
  if (typeof window !== 'undefined' && typeof window.Peer === 'function') {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(false);
      return;
    }

    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    const loadFallbackScript = () => {
      if (typeof window.Peer === 'function') {
        finish(true);
        return;
      }
      const script = document.createElement('script');
      script.src = FALLBACK_PEERJS_CDN;
      script.async = true;
      script.onload = () => finish(typeof window.Peer === 'function');
      script.onerror = () => finish(false);
      document.head.appendChild(script);
      setTimeout(() => finish(typeof window.Peer === 'function'), 7000);
    };

    const existing = document.querySelector('script[src*="peerjs"]');
    if (existing) {
      const waitTimer = setTimeout(loadFallbackScript, 3500);
      existing.addEventListener(
        'load',
        () => {
          clearTimeout(waitTimer);
          finish(typeof window.Peer === 'function');
        },
        { once: true }
      );
      existing.addEventListener(
        'error',
        () => {
          clearTimeout(waitTimer);
          loadFallbackScript();
        },
        { once: true }
      );
      // Poll briefly in case the script finished just before listeners attached
      setTimeout(() => {
        if (typeof window.Peer === 'function') {
          clearTimeout(waitTimer);
          finish(true);
        }
      }, 120);
    } else {
      loadFallbackScript();
    }
  });
}

export class PeerNet {
  constructor(onMessageCallback, onStatusCallback) {
    this.peer = null;
    this.conn = null;
    this.broadcastChannel = null;
    this.roomCode = null;
    this.isHost = false;
    this.connected = false;
    this.destroyed = false;
    this.hostRegistered = false;
    this.myId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    this.msgSeq = 0;
    this.seenMsgIds = new Set();
    this.onMessage = onMessageCallback;
    this.onStatus = onStatusCallback;

    // Timers & lifecycle retry state
    this.timers = new Set();
    this.hostRegTimer = null;
    this.hostReconnectTimer = null;
    this.hostInitialIdRetries = 0;
    this.hostReconnectAttempts = 0;

    this.guestOpenTimer = null;
    this.guestAttemptTimer = null;
    this.guestRetryTimer = null;
    this.guestAttempt = 0;
    this.guestSawIceProgress = false;
    this.iceRestarted = false;

    this.heartbeatInterval = null;
    this.lastActivityAt = 0;

    this.boundResumeHandler = null;
    this.boundVisibilityHandler = null;
  }

  setManagedTimeout(fn, ms) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (this.destroyed) return;
      fn();
    }, ms);
    this.timers.add(id);
    return id;
  }

  clearManagedTimeout(id) {
    if (id !== null && id !== undefined) {
      clearTimeout(id);
      this.timers.delete(id);
    }
    return null;
  }

  clearAllTimers() {
    for (const id of this.timers) {
      clearTimeout(id);
    }
    this.timers.clear();
    this.hostRegTimer = null;
    this.hostReconnectTimer = null;
    this.guestOpenTimer = null;
    this.guestAttemptTimer = null;
    this.guestRetryTimer = null;
    this.stopHeartbeat();
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  }

  formatPeerError(err, isHostSide = false) {
    const type = err?.type || err?.code || '';

    if (type === 'peer-unavailable') {
      return `방 [${this.roomCode}]을 찾지 못했습니다. 코드가 정확한지, 상대방 기기에서 '방 열림' 대기 화면이 켜져 있는지 확인해주세요.`;
    }
    if (type === 'browser-incompatible') {
      return '현재 브라우저(인앱 브라우저 등)에서는 실시간 P2P 연결을 지원하지 않습니다. Safari 또는 Chrome에서 열어주세요.';
    }
    if (type === 'ssl-unavailable') {
      return '보안 연결(HTTPS)이 필요합니다. https://ms-hit.vercel.app 주소로 접속해주세요.';
    }
    if (type === 'unavailable-id') {
      return isHostSide
        ? '같은 방 코드가 아직 서버에 남아 있습니다. 잠시 후 다시 방을 만들어주세요.'
        : '방 연결 중 ID 충돌이 발생했습니다. 다시 시도해주세요.';
    }
    if (type === 'ice-timeout' || type === 'webrtc') {
      return '방은 찾았으나 두 기기 간 직접 연결(WebRTC)이 통신망/방화벽에서 차단되었습니다. 두 기기를 같은 Wi-Fi에 연결한 뒤 다시 시도해주세요.';
    }
    if (
      type === 'network' ||
      type === 'server-error' ||
      type === 'socket-error' ||
      type === 'socket-closed' ||
      type === 'server-timeout' ||
      type === 'disconnected'
    ) {
      return '실시간 중계 서버(PeerJS)에 연결하지 못했습니다. 인터넷/Wi-Fi 연결을 확인한 뒤 다시 시도해주세요.';
    }
    if (type === 'library-load-failed') {
      return '실시간 연결 모듈을 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 페이지를 새로고침해주세요.';
    }

    return isHostSide
      ? '방을 여는 중 네트워크 오류가 발생했습니다. 다시 방 만들기를 눌러주세요.'
      : '방에 연결하지 못했습니다. 방 코드와 네트워크 상태를 확인 후 다시 시도해주세요.';
  }

  attachLifecycleListeners() {
    this.detachLifecycleListeners();

    this.boundResumeHandler = () => {
      if (this.destroyed) return;
      this.onAppForegrounded();
    };
    this.boundVisibilityHandler = () => {
      if (this.destroyed) return;
      if (document.visibilityState === 'visible') {
        this.lastActivityAt = Date.now();
        this.onAppForegrounded();
      }
    };

    window.addEventListener('online', this.boundResumeHandler);
    window.addEventListener('pageshow', this.boundResumeHandler);
    document.addEventListener('visibilitychange', this.boundVisibilityHandler);
  }

  detachLifecycleListeners() {
    if (this.boundResumeHandler) {
      window.removeEventListener('online', this.boundResumeHandler);
      window.removeEventListener('pageshow', this.boundResumeHandler);
      this.boundResumeHandler = null;
    }
    if (this.boundVisibilityHandler) {
      document.removeEventListener('visibilitychange', this.boundVisibilityHandler);
      this.boundVisibilityHandler = null;
    }
  }

  onAppForegrounded() {
    if (this.destroyed) return;

    // Host waiting in lobby: recover signaling socket immediately after iOS app switch (e.g. KakaoTalk share)
    if (this.isHost && !this.connected) {
      if (!this.peer || this.peer.destroyed || this.peer.disconnected || !this.hostRegistered) {
        this.scheduleHostReconnect(150);
      }
      return;
    }

    // Active game: quietly restore signaling socket if dropped without touching live DataChannel
    if (this.connected && this.peer && !this.peer.destroyed && this.peer.disconnected) {
      try {
        this.peer.reconnect();
      } catch {
        // Ignore; live WebRTC DataChannel works independently of signaling server
      }
    }
  }

  createRoom(customCode = null) {
    this.isHost = true;
    this.destroyed = false;
    this.connected = false;
    this.hostRegistered = false;
    this.hostInitialIdRetries = 0;
    this.hostReconnectAttempts = 0;
    this.roomCode = (customCode || this.generateRoomCode()).toUpperCase().trim();

    // Same-browser tab fallback
    this.initBroadcastChannel(this.roomCode);
    this.attachLifecycleListeners();

    this.onStatus({ type: 'HOST_REGISTERING', roomCode: this.roomCode });

    ensurePeerLibrary().then((loaded) => {
      if (this.destroyed || this.connected) return;
      if (!loaded) {
        this.onStatus({
          type: 'ERROR',
          code: 'library-load-failed',
          message: this.formatPeerError({ type: 'library-load-failed' }, true)
        });
        return;
      }
      this.openHostPeer(false);
    });

    return this.roomCode;
  }

  openHostPeer(isReconnect = false) {
    if (this.destroyed || this.connected) return;

    this.hostRegTimer = this.clearManagedTimeout(this.hostRegTimer);
    this.hostReconnectTimer = this.clearManagedTimeout(this.hostReconnectTimer);

    if (this.peer) {
      const oldPeer = this.peer;
      this.peer = null;
      try {
        oldPeer.removeAllListeners();
        oldPeer.destroy();
      } catch {
        // Ignore cleanup error
      }
    }

    const peerId = `${PEER_PREFIX}${this.roomCode}`;
    let peer;
    try {
      peer = new window.Peer(peerId, PEER_CONFIG);
    } catch (err) {
      this.onStatus({
        type: 'ERROR',
        code: 'peer-init-failed',
        message: this.formatPeerError(err, true)
      });
      return;
    }

    this.peer = peer;
    this.hostRegistered = false;

    this.hostRegTimer = this.setManagedTimeout(() => {
      if (this.destroyed || this.connected || this.hostRegistered || this.peer !== peer) return;
      if (isReconnect && this.hostReconnectAttempts < 4) {
        this.scheduleHostReconnect(1500);
        return;
      }
      this.onStatus({
        type: 'ERROR',
        code: 'server-timeout',
        message: this.formatPeerError({ type: 'server-timeout' }, true)
      });
    }, HOST_REG_TIMEOUT_MS);

    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.hostRegTimer = this.clearManagedTimeout(this.hostRegTimer);
      this.hostRegistered = true;
      this.hostReconnectAttempts = 0;
      if (!this.connected) {
        this.onStatus({ type: 'HOST_READY', roomCode: this.roomCode });
      }
    });

    peer.on('connection', (conn) => {
      if (this.destroyed || this.peer !== peer) {
        try { conn.close(); } catch {}
        return;
      }
      // Reject duplicate incoming connections while already actively paired
      if (this.connected && this.conn && this.conn.open) {
        try { conn.close(); } catch {}
        return;
      }
      if (this.conn && this.conn !== conn) {
        try { this.conn.close(); } catch {}
      }
      this.conn = conn;
      this.setupConnectionHandlers(conn);
    });

    peer.on('disconnected', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.hostRegistered = false;

      if (this.connected) {
        // Keep active DataChannel game running; quietly attempt signaling reconnect
        try {
          if (!peer.destroyed) peer.reconnect();
        } catch {}
        return;
      }

      this.onStatus({ type: 'HOST_RECONNECTING', roomCode: this.roomCode });
      this.scheduleHostReconnect(800);
    });

    peer.on('close', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.hostRegistered = false;
      if (!this.connected) {
        this.onStatus({ type: 'HOST_RECONNECTING', roomCode: this.roomCode });
        this.scheduleHostReconnect(1200);
      }
    });

    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      console.warn('PeerJS host error:', err?.type, err);
      this.hostRegTimer = this.clearManagedTimeout(this.hostRegTimer);

      if (this.connected) {
        // Don't tear down an active WebRTC game on transient signaling errors
        return;
      }

      const errType = err?.type || '';

      // Fresh room creation collided with an existing ID -> silently pick a fresh code
      if (errType === 'unavailable-id' && !isReconnect && this.hostInitialIdRetries < 3) {
        this.hostInitialIdRetries++;
        this.roomCode = this.generateRoomCode();
        this.initBroadcastChannel(this.roomCode);
        this.onStatus({ type: 'HOST_REGISTERING', roomCode: this.roomCode });
        this.setManagedTimeout(() => this.openHostPeer(false), 300);
        return;
      }

      // Returning from iOS background while old PeerServer ID is still expiring -> retry same code
      if (
        (errType === 'unavailable-id' ||
          errType === 'network' ||
          errType === 'socket-error' ||
          errType === 'socket-closed' ||
          errType === 'server-error') &&
        this.hostReconnectAttempts < 5
      ) {
        this.onStatus({ type: 'HOST_RECONNECTING', roomCode: this.roomCode });
        this.scheduleHostReconnect(errType === 'unavailable-id' ? 2000 : 1500);
        return;
      }

      this.hostRegistered = false;
      this.onStatus({
        type: 'ERROR',
        code: errType || 'host-error',
        message: this.formatPeerError(err, true)
      });
    });
  }

  scheduleHostReconnect(delayMs) {
    if (this.destroyed || this.connected || !this.isHost) return;
    if (this.hostReconnectTimer) return;

    this.hostReconnectAttempts++;
    if (this.hostReconnectAttempts > 6) {
      this.onStatus({
        type: 'ERROR',
        code: 'server-error',
        message: '서버와의 대기 연결이 끊어졌습니다. [새 방 만들기]를 눌러 방을 다시 열어주세요.'
      });
      return;
    }

    this.hostReconnectTimer = this.setManagedTimeout(() => {
      this.hostReconnectTimer = null;
      if (this.destroyed || this.connected) return;

      // Try in-place reconnect first if Peer object is alive & merely disconnected
      if (this.peer && !this.peer.destroyed && this.peer.disconnected) {
        try {
          this.peer.reconnect();
          // Fallback: if reconnect doesn't fire 'open' within 3.5s, recreate fresh Peer with same roomCode
          this.hostRegTimer = this.clearManagedTimeout(this.hostRegTimer);
          this.hostRegTimer = this.setManagedTimeout(() => {
            if (!this.destroyed && !this.connected && !this.hostRegistered) {
              this.openHostPeer(true);
            }
          }, 3500);
          return;
        } catch {
          // Fall through to full recreation
        }
      }

      this.openHostPeer(true);
    }, delayMs);
  }

  joinRoom(rawCode) {
    this.isHost = false;
    this.destroyed = false;
    this.connected = false;
    this.guestAttempt = 0;
    this.guestSawIceProgress = false;
    this.iceRestarted = false;
    this.roomCode = extractRoomCode(rawCode);

    if (this.roomCode.length !== 6) {
      this.onStatus({
        type: 'ERROR',
        code: 'invalid-code',
        message: '6자리 영문/숫자 방 코드를 정확히 입력해주세요.'
      });
      return;
    }

    this.initBroadcastChannel(this.roomCode);
    this.attachLifecycleListeners();

    // Probe same-browser tab fallback immediately
    this.sendBroadcast({ type: 'GUEST_JOIN_REQUEST', sender: this.myId });

    this.onStatus({
      type: 'GUEST_CONNECTING',
      roomCode: this.roomCode,
      attempt: 1,
      maxAttempts: GUEST_MAX_ATTEMPTS
    });

    ensurePeerLibrary().then((loaded) => {
      if (this.destroyed || this.connected) return;
      if (!loaded) {
        this.onStatus({
          type: 'ERROR',
          code: 'library-load-failed',
          message: this.formatPeerError({ type: 'library-load-failed' }, false)
        });
        return;
      }
      this.openGuestPeer();
    });
  }

  openGuestPeer() {
    if (this.destroyed || this.connected) return;

    this.guestOpenTimer = this.clearManagedTimeout(this.guestOpenTimer);

    if (this.peer) {
      const oldPeer = this.peer;
      this.peer = null;
      try {
        oldPeer.removeAllListeners();
        oldPeer.destroy();
      } catch {}
    }

    let peer;
    try {
      peer = new window.Peer(PEER_CONFIG);
    } catch (err) {
      this.onStatus({
        type: 'ERROR',
        code: 'peer-init-failed',
        message: this.formatPeerError(err, false)
      });
      return;
    }

    this.peer = peer;

    this.guestOpenTimer = this.setManagedTimeout(() => {
      if (this.destroyed || this.connected || this.peer !== peer || peer.open) return;
      this.onStatus({
        type: 'ERROR',
        code: 'server-timeout',
        message: this.formatPeerError({ type: 'server-timeout' }, false)
      });
    }, GUEST_OPEN_TIMEOUT_MS);

    peer.on('open', () => {
      if (this.destroyed || this.connected || this.peer !== peer) return;
      this.guestOpenTimer = this.clearManagedTimeout(this.guestOpenTimer);
      this.attemptGuestConnect();
    });

    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      console.warn('PeerJS join error:', err?.type, err);
      this.guestOpenTimer = this.clearManagedTimeout(this.guestOpenTimer);
      this.guestAttemptTimer = this.clearManagedTimeout(this.guestAttemptTimer);

      if (this.connected) return;

      const errType = err?.type || '';
      this.sendBroadcast({ type: 'GUEST_JOIN_REQUEST', sender: this.myId });

      // Host may still be registering or returning from KakaoTalk -> auto-retry gracefully!
      if (errType === 'peer-unavailable' && this.guestAttempt < GUEST_MAX_ATTEMPTS) {
        this.scheduleGuestRetry();
        return;
      }

      this.onStatus({
        type: 'ERROR',
        code: errType || 'join-error',
        message: this.formatPeerError(err, false)
      });
    });
  }

  attemptGuestConnect() {
    if (this.destroyed || this.connected || !this.peer || this.peer.destroyed) return;

    this.guestAttemptTimer = this.clearManagedTimeout(this.guestAttemptTimer);
    this.guestRetryTimer = this.clearManagedTimeout(this.guestRetryTimer);

    if (this.conn) {
      const oldConn = this.conn;
      this.conn = null;
      try { oldConn.close(); } catch {}
    }

    this.guestAttempt++;
    this.guestSawIceProgress = false;
    this.iceRestarted = false;

    this.onStatus({
      type: this.guestAttempt > 1 ? 'GUEST_RETRYING' : 'GUEST_CONNECTING',
      roomCode: this.roomCode,
      attempt: this.guestAttempt,
      maxAttempts: GUEST_MAX_ATTEMPTS
    });

    // Also probe BroadcastChannel on each attempt
    this.sendBroadcast({ type: 'GUEST_JOIN_REQUEST', sender: this.myId });

    const peerId = `${PEER_PREFIX}${this.roomCode}`;
    let conn;
    try {
      // serialization: 'json' avoids iOS Safari WebKit BinaryPack DataChannel issues
      conn = this.peer.connect(peerId, {
        reliable: true,
        serialization: 'json'
      });
    } catch (err) {
      this.onStatus({
        type: 'ERROR',
        code: 'webrtc',
        message: this.formatPeerError({ type: 'webrtc' }, false)
      });
      return;
    }

    if (!conn) {
      this.onStatus({
        type: 'ERROR',
        code: 'join-error',
        message: this.formatPeerError({ type: 'network' }, false)
      });
      return;
    }

    this.conn = conn;
    this.setupConnectionHandlers(conn);

    // Guard against hanging WebRTC ICE negotiation (e.g. symmetric cellular NAT without TURN)
    this.guestAttemptTimer = this.setManagedTimeout(() => {
      if (this.destroyed || this.connected || this.conn !== conn) return;

      const pc = conn.peerConnection;
      const iceState = pc?.iceConnectionState || '';
      const didStartIce =
        this.guestSawIceProgress ||
        iceState === 'checking' ||
        iceState === 'failed' ||
        iceState === 'disconnected';

      try { conn.close(); } catch {}

      if (didStartIce) {
        this.onStatus({
          type: 'ERROR',
          code: 'ice-timeout',
          message: this.formatPeerError({ type: 'ice-timeout' }, false)
        });
        return;
      }

      if (this.guestAttempt < GUEST_MAX_ATTEMPTS) {
        this.scheduleGuestRetry();
      } else {
        this.onStatus({
          type: 'ERROR',
          code: 'peer-unavailable',
          message: this.formatPeerError({ type: 'peer-unavailable' }, false)
        });
      }
    }, GUEST_ATTEMPT_TIMEOUT_MS);
  }

  scheduleGuestRetry() {
    if (this.destroyed || this.connected) return;
    if (this.guestRetryTimer) return;

    this.onStatus({
      type: 'GUEST_RETRYING',
      roomCode: this.roomCode,
      attempt: this.guestAttempt,
      maxAttempts: GUEST_MAX_ATTEMPTS
    });

    this.guestRetryTimer = this.setManagedTimeout(() => {
      this.guestRetryTimer = null;
      if (this.destroyed || this.connected) return;
      if (!this.peer || this.peer.destroyed || this.peer.disconnected) {
        this.openGuestPeer();
      } else {
        this.attemptGuestConnect();
      }
    }, GUEST_RETRY_DELAY_MS);
  }

  notifyConnected() {
    if (this.connected || this.destroyed) return;
    this.connected = true;
    this.lastActivityAt = Date.now();
    this.hostRegTimer = this.clearManagedTimeout(this.hostRegTimer);
    this.hostReconnectTimer = this.clearManagedTimeout(this.hostReconnectTimer);
    this.guestOpenTimer = this.clearManagedTimeout(this.guestOpenTimer);
    this.guestAttemptTimer = this.clearManagedTimeout(this.guestAttemptTimer);
    this.guestRetryTimer = this.clearManagedTimeout(this.guestRetryTimer);

    if (this.conn && this.conn.open) {
      this.startHeartbeat();
    }

    this.onStatus({ type: 'CONNECTED', role: this.isHost ? 'Host' : 'Guest' });
  }

  notifyDisconnected() {
    if (this.destroyed || !this.connected) return;
    this.connected = false;
    this.stopHeartbeat();
    this.onStatus({ type: 'DISCONNECTED' });
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.lastActivityAt = Date.now();

    this.heartbeatInterval = setInterval(() => {
      if (this.destroyed || !this.connected) {
        this.stopHeartbeat();
        return;
      }
      if (!this.conn || !this.conn.open) {
        this.notifyDisconnected();
        return;
      }

      try {
        this.conn.send({ _sys: 'PING', sender: this.myId });
      } catch {
        this.notifyDisconnected();
        return;
      }

      // Only enforce silence timeout while our own tab is actively visible
      if (document.visibilityState === 'visible') {
        const elapsed = Date.now() - this.lastActivityAt;
        if (elapsed > HEARTBEAT_TIMEOUT_MS) {
          this.notifyDisconnected();
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  stopHeartbeat() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  handleSystemPacket(data, conn) {
    if (!data || !data._sys) return false;
    this.lastActivityAt = Date.now();

    if (data._sys === 'HELLO') {
      try {
        if (conn && conn.open) {
          conn.send({ _sys: 'HELLO_ACK', sender: this.myId });
        }
      } catch {}
      this.notifyConnected();
      return true;
    }

    if (data._sys === 'HELLO_ACK') {
      this.notifyConnected();
      return true;
    }

    if (data._sys === 'PING') {
      try {
        if (conn && conn.open) {
          conn.send({ _sys: 'PONG', sender: this.myId });
        }
      } catch {}
      return true;
    }

    if (data._sys === 'PONG') {
      return true;
    }

    if (data._sys === 'LEAVE') {
      this.notifyDisconnected();
      return true;
    }

    return true;
  }

  dispatchIncoming(data) {
    if (!data || this.destroyed) return;
    if (data.sender === this.myId) return;
    this.lastActivityAt = Date.now();

    if (data.msgId) {
      if (this.seenMsgIds.has(data.msgId)) return;
      this.seenMsgIds.add(data.msgId);
      if (this.seenMsgIds.size > 300) {
        const oldest = this.seenMsgIds.values().next().value;
        this.seenMsgIds.delete(oldest);
      }
    }

    this.onMessage(data);
  }

  initBroadcastChannel(roomCode) {
    if (typeof window.BroadcastChannel !== 'function') return;
    if (this.broadcastChannel) {
      try { this.broadcastChannel.close(); } catch {}
    }
    this.broadcastChannel = new window.BroadcastChannel(`mshit_room_${roomCode}`);

    this.broadcastChannel.onmessage = (event) => {
      const data = event.data;
      if (!data || data.sender === this.myId || this.destroyed) return;

      if (data.type === 'GUEST_JOIN_REQUEST' && this.isHost) {
        this.sendBroadcast({ type: 'HOST_ACCEPT_JOIN', sender: this.myId });
        this.notifyConnected();
      } else if (data.type === 'HOST_ACCEPT_JOIN' && !this.isHost) {
        this.notifyConnected();
      } else if (data.type === 'PEER_LEAVE') {
        this.notifyDisconnected();
      } else {
        this.dispatchIncoming(data);
      }
    };
  }

  attachIceMonitoring(conn) {
    const pc = conn?.peerConnection;
    if (!pc || typeof pc.addEventListener !== 'function') return;

    pc.addEventListener('iceconnectionstatechange', () => {
      if (this.destroyed || this.conn !== conn) return;
      const state = pc.iceConnectionState;

      if (state === 'checking' || state === 'connected' || state === 'completed') {
        this.guestSawIceProgress = true;
      }

      if (state === 'failed') {
        if (!this.iceRestarted && typeof pc.restartIce === 'function') {
          this.iceRestarted = true;
          try {
            pc.restartIce();
          } catch {}
          return;
        }
        if (this.connected) {
          this.notifyDisconnected();
        } else if (!this.isHost) {
          this.guestAttemptTimer = this.clearManagedTimeout(this.guestAttemptTimer);
          this.onStatus({
            type: 'ERROR',
            code: 'ice-timeout',
            message: this.formatPeerError({ type: 'ice-timeout' }, false)
          });
        }
      }
    });
  }

  setupConnectionHandlers(conn) {
    if (!conn) return;

    this.attachIceMonitoring(conn);

    conn.on('open', () => {
      if (this.destroyed || this.conn !== conn) return;
      this.attachIceMonitoring(conn);
      this.lastActivityAt = Date.now();

      if (!this.isHost) {
        // Guest initiates 2-way handshake to prove bidirectional DataChannel delivery on iOS Safari
        try {
          conn.send({ _sys: 'HELLO', sender: this.myId });
        } catch {}
        // Backwards-compatibility fallback if connected to an older client that doesn't reply HELLO_ACK
        this.setManagedTimeout(() => {
          if (!this.destroyed && !this.connected && this.conn === conn && conn.open) {
            this.notifyConnected();
          }
        }, 650);
      } else {
        // Host waits briefly for Guest HELLO; falls back automatically for backwards compatibility
        this.setManagedTimeout(() => {
          if (!this.destroyed && !this.connected && this.conn === conn && conn.open) {
            try {
              conn.send({ _sys: 'HELLO_ACK', sender: this.myId });
            } catch {}
            this.notifyConnected();
          }
        }, 500);
      }
    });

    conn.on('data', (data) => {
      if (this.destroyed || this.conn !== conn) return;
      if (this.handleSystemPacket(data, conn)) return;
      if (!this.connected) {
        this.notifyConnected();
      }
      this.dispatchIncoming(data);
    });

    conn.on('close', () => {
      if (this.destroyed || this.conn !== conn) return;
      this.notifyDisconnected();
    });

    conn.on('error', (err) => {
      if (this.destroyed || this.conn !== conn) return;
      console.warn('PeerJS connection error:', err);
      if (this.connected) {
        this.notifyDisconnected();
      } else if (!this.isHost) {
        this.guestAttemptTimer = this.clearManagedTimeout(this.guestAttemptTimer);
        this.onStatus({
          type: 'ERROR',
          code: 'webrtc',
          message: this.formatPeerError({ type: 'webrtc' }, false)
        });
      }
    });
  }

  send(data) {
    const payload = {
      ...data,
      sender: this.myId,
      msgId: `${this.myId}:${++this.msgSeq}`
    };

    if (this.conn && this.conn.open) {
      try {
        this.conn.send(payload);
        return true;
      } catch (err) {
        console.warn('PeerJS send failed:', err);
        this.notifyDisconnected();
        return false;
      }
    }

    this.sendBroadcast(payload);
    return true;
  }

  sendBroadcast(data) {
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage(data);
      } catch {
        // Channel already closed
      }
    }
  }

  disconnect() {
    if (this.connected) {
      if (this.conn && this.conn.open) {
        try {
          this.conn.send({ _sys: 'LEAVE', sender: this.myId });
        } catch {}
      }
      this.sendBroadcast({ type: 'PEER_LEAVE', sender: this.myId });
    }
    this.destroyed = true;
    this.connected = false;
    this.hostRegistered = false;
    this.clearAllTimers();
    this.detachLifecycleListeners();

    if (this.conn) {
      try { this.conn.close(); } catch {}
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.removeAllListeners();
        this.peer.destroy();
      } catch {}
      this.peer = null;
    }
    if (this.broadcastChannel) {
      try { this.broadcastChannel.close(); } catch {}
      this.broadcastChannel = null;
    }
  }
}
