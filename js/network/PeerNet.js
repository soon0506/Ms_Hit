// Peer-to-Peer Network Controller using PeerJS & BroadcastChannel Fallback

export class PeerNet {
  constructor(onMessageCallback, onStatusCallback) {
    this.peer = null;
    this.conn = null;
    this.broadcastChannel = null;
    this.roomCode = null;
    this.isHost = false;
    this.connected = false;
    this.destroyed = false;
    this.myId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    this.msgSeq = 0;
    this.seenMsgIds = new Set();
    this.onMessage = onMessageCallback;
    this.onStatus = onStatusCallback;
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  }

  createRoom(customCode = null) {
    this.isHost = true;
    this.destroyed = false;
    this.roomCode = (customCode || this.generateRoomCode()).toUpperCase().trim();

    // BroadcastChannel fallback for local tabs/same browser
    this.initBroadcastChannel(this.roomCode);

    if (window.Peer) {
      const peerId = `MSHIT-${this.roomCode}`;
      this.peer = new window.Peer(peerId, { debug: 1 });

      this.peer.on('open', () => {
        if (this.destroyed) return;
        this.onStatus({ type: 'HOST_CREATED', roomCode: this.roomCode });
      });

      this.peer.on('connection', (conn) => {
        if (this.destroyed) return;
        this.conn = conn;
        this.setupConnectionHandlers();
      });

      this.peer.on('error', (err) => {
        if (this.destroyed) return;
        console.warn('PeerJS host error, fallback active:', err);
        this.onStatus({
          type: 'HOST_CREATED',
          roomCode: this.roomCode,
          warning: err?.type || 'P2P Signal Fallback'
        });
      });
    } else {
      this.onStatus({ type: 'HOST_CREATED', roomCode: this.roomCode });
    }

    return this.roomCode;
  }

  joinRoom(code) {
    this.isHost = false;
    this.destroyed = false;
    this.roomCode = code.toUpperCase().trim();

    this.initBroadcastChannel(this.roomCode);
    // Probe same-browser tab fallback immediately
    this.sendBroadcast({ type: 'GUEST_JOIN_REQUEST', sender: this.myId });

    if (window.Peer) {
      const peerId = `MSHIT-${this.roomCode}`;
      this.peer = new window.Peer({ debug: 1 });

      this.peer.on('open', () => {
        if (this.destroyed || this.connected) return;
        this.conn = this.peer.connect(peerId, { reliable: true });
        this.setupConnectionHandlers();
      });

      this.peer.on('error', (err) => {
        if (this.destroyed) return;
        console.warn('PeerJS join error:', err);
        if (!this.connected) {
          this.sendBroadcast({ type: 'GUEST_JOIN_REQUEST', sender: this.myId });
          this.onStatus({
            type: 'ERROR',
            message: '방을 찾지 못했습니다. 방 코드를 다시 확인하거나 상대방이 방을 만들었는지 확인해주세요.'
          });
        }
      });
    }
  }

  notifyConnected() {
    if (this.connected || this.destroyed) return;
    this.connected = true;
    this.onStatus({ type: 'CONNECTED', role: this.isHost ? 'Host' : 'Guest' });
  }

  dispatchIncoming(data) {
    if (!data || this.destroyed) return;
    if (data.sender === this.myId) return;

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
      this.broadcastChannel.close();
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
        if (this.connected) {
          this.connected = false;
          this.onStatus({ type: 'DISCONNECTED' });
        }
      } else {
        this.dispatchIncoming(data);
      }
    };
  }

  setupConnectionHandlers() {
    if (!this.conn) return;

    this.conn.on('open', () => {
      this.notifyConnected();
    });

    this.conn.on('data', (data) => {
      this.dispatchIncoming(data);
    });

    this.conn.on('close', () => {
      if (this.destroyed) return;
      if (this.connected) {
        this.connected = false;
        this.onStatus({ type: 'DISCONNECTED' });
      }
    });

    this.conn.on('error', (err) => {
      if (this.destroyed) return;
      console.warn('PeerJS connection error:', err);
      this.onStatus({ type: 'ERROR', message: '연결 중 오류가 발생했습니다.' });
    });
  }

  send(data) {
    const payload = {
      ...data,
      sender: this.myId,
      msgId: `${this.myId}:${++this.msgSeq}`
    };

    if (this.conn && this.conn.open) {
      this.conn.send(payload);
    } else {
      this.sendBroadcast(payload);
    }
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
      this.sendBroadcast({ type: 'PEER_LEAVE', sender: this.myId });
    }
    this.destroyed = true;
    this.connected = false;
    if (this.conn) {
      try { this.conn.close(); } catch {}
      this.conn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch {}
      this.peer = null;
    }
    if (this.broadcastChannel) {
      try { this.broadcastChannel.close(); } catch {}
      this.broadcastChannel = null;
    }
  }
}
