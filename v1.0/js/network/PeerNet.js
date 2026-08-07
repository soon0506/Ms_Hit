// Peer-to-Peer Network Controller using PeerJS & BroadcastChannel Fallback

export class PeerNet {
  constructor(onMessageCallback, onStatusCallback) {
    this.peer = null;
    this.conn = null;
    this.broadcastChannel = null;
    this.roomCode = null;
    this.isHost = false;
    this.connected = false;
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
    this.roomCode = customCode || this.generateRoomCode();
    
    // BroadcastChannel fallback for local tabs/same browser
    this.initBroadcastChannel(this.roomCode);

    if (window.Peer) {
      const peerId = `MSHIT-${this.roomCode}`;
      this.peer = new window.Peer(peerId, {
        debug: 1
      });

      this.peer.on('open', (id) => {
        this.onStatus({ type: 'HOST_CREATED', roomCode: this.roomCode });
      });

      this.peer.on('connection', (conn) => {
        this.conn = conn;
        this.setupConnectionHandlers();
      });

      this.peer.on('error', (err) => {
        console.warn('PeerJS host error, fallback active:', err);
        this.onStatus({ type: 'HOST_CREATED', roomCode: this.roomCode, warning: 'P2P Signal Fallback' });
      });
    } else {
      this.onStatus({ type: 'HOST_CREATED', roomCode: this.roomCode });
    }

    return this.roomCode;
  }

  joinRoom(code) {
    this.isHost = false;
    this.roomCode = code.toUpperCase().trim();

    this.initBroadcastChannel(this.roomCode);

    if (window.Peer) {
      const peerId = `MSHIT-${this.roomCode}`;
      this.peer = new window.Peer({ debug: 1 });

      this.peer.on('open', () => {
        this.conn = this.peer.connect(peerId);
        this.setupConnectionHandlers();
      });

      this.peer.on('error', (err) => {
        console.warn('PeerJS join error:', err);
        // Try fallback
        this.sendBroadcast({ type: 'GUEST_JOIN_REQUEST' });
      });
    } else {
      this.sendBroadcast({ type: 'GUEST_JOIN_REQUEST' });
    }
  }

  initBroadcastChannel(roomCode) {
    if (window.BroadcastChannel) {
      if (this.broadcastChannel) this.broadcastChannel.close();
      this.broadcastChannel = new window.BroadcastChannel(`mshit_room_${roomCode}`);
      
      this.broadcastChannel.onmessage = (event) => {
        const data = event.data;
        if (data && data.sender !== this.myId) {
          if (data.type === 'GUEST_JOIN_REQUEST' && this.isHost) {
            this.connected = true;
            this.sendBroadcast({ type: 'HOST_ACCEPT_JOIN' });
            this.onStatus({ type: 'CONNECTED', role: 'Host' });
          } else if (data.type === 'HOST_ACCEPT_JOIN' && !this.isHost) {
            this.connected = true;
            this.onStatus({ type: 'CONNECTED', role: 'Guest' });
          } else {
            this.onMessage(data);
          }
        }
      };

      this.myId = Math.random().toString(36).substring(2, 9);
    }
  }

  setupConnectionHandlers() {
    if (!this.conn) return;

    this.conn.on('open', () => {
      this.connected = true;
      this.onStatus({ type: 'CONNECTED', role: this.isHost ? 'Host' : 'Guest' });
    });

    this.conn.on('data', (data) => {
      this.onMessage(data);
    });

    this.conn.on('close', () => {
      this.connected = false;
      this.onStatus({ type: 'DISCONNECTED' });
    });
  }

  send(data) {
    data.sender = this.myId;
    if (this.conn && this.conn.open) {
      this.conn.send(data);
    }
    this.sendBroadcast(data);
  }

  sendBroadcast(data) {
    if (this.broadcastChannel) {
      this.broadcastChannel.postMessage(data);
    }
  }

  disconnect() {
    if (this.conn) this.conn.close();
    if (this.peer) this.peer.destroy();
    if (this.broadcastChannel) this.broadcastChannel.close();
    this.connected = false;
  }
}
