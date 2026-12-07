// ── In-match voice chat ─────────────────────────────────────────────────────
// A peer-to-peer WebRTC mesh between the players in a room; the game socket
// carries only the SDP/ICE handshake (server/lined-game.ts relays it, it never
// sees audio). Each peer's stream is played through a spatial panner at their
// body, so voices come from where they stand — you can hear who is behind you.
//
// Privacy / ergonomics:
// - The microphone is only opened after the player turns voice on in Settings.
// - Transmit is push-to-talk (bind "Voice", default V); release stops it.
// - A mute key (default M) silences the outgoing track until pressed again.
// - Audio never touches the game server: it is peer-to-peer.
//
// Connectivity: host candidates cover players on the same network; the public
// STUN servers below let two ordinary home NATs find each other. There is no
// TURN relay, so a symmetric/restrictive NAT can still fail to connect (that
// peer simply stays silent; nobody else is affected).

export type VoiceSignal =
  | { kind: 'offer'; sdp: string }
  | { kind: 'answer'; sdp: string }
  | { kind: 'ice'; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };

export type VoicePeerSnapshot = {
  id: string;
  speaking: boolean;
  connected: boolean;
};

export type VoiceSnapshot = {
  enabled: boolean;
  supported: boolean;
  talking: boolean;
  muted: boolean;
  error: 'denied' | 'unavailable' | 'failed' | null;
  peers: VoicePeerSnapshot[];
};

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

// Time-domain RMS above which a peer counts as talking, and how long the
// indicator stays lit between syllables.
const SPEAKING_RMS = 0.02;
const SPEAKING_HOLD_MS = 320;
const SPEAKING_SAMPLE_MS = 80;
// setTargetAtTime time constant for panner/listener motion (seconds).
const PANNER_SMOOTH = 0.06;
// Peer voice attenuation: inverse distance, audible out to ~45 m.
const VOICE_REF_DISTANCE = 3;
const VOICE_MAX_DISTANCE = 45;
const VOICE_ROLLOFF = 1.4;

type Peer = {
  id: string;
  name: string;
  pc: RTCPeerConnection;
  stream: MediaStream | null;
  source: MediaStreamAudioSourceNode | null;
  panner: PannerNode | null;
  gain: GainNode | null;
  analyser: AnalyserNode | null;
  samples: Uint8Array<ArrayBuffer> | null;
  pendingIce: RTCIceCandidateInit[];
  remoteSet: boolean;
  offering: boolean;
  speakingUntil: number;
};

function voiceSupported(): boolean {
  return (
    typeof RTCPeerConnection !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

// The wire payload is untrusted JSON: keep only the shapes the handshake needs
// and cap the SDP size (a legitimate offer is a few KB).
function parseSignal(raw: unknown): VoiceSignal | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.kind === 'offer' || o.kind === 'answer') {
    return typeof o.sdp === 'string' && o.sdp.length > 0 && o.sdp.length <= 16_000
      ? { kind: o.kind, sdp: o.sdp }
      : null;
  }
  if (o.kind === 'ice') {
    if (typeof o.candidate !== 'string' || o.candidate.length === 0 || o.candidate.length > 1_000) return null;
    return {
      kind: 'ice',
      candidate: o.candidate,
      sdpMid: typeof o.sdpMid === 'string' ? o.sdpMid : null,
      sdpMLineIndex: typeof o.sdpMLineIndex === 'number' ? o.sdpMLineIndex : null,
    };
  }
  return null;
}

export class VoiceChat {
  private enabled = false;
  private supported = voiceSupported();
  private error: VoiceSnapshot['error'] = null;
  private localId = '';
  private stream: MediaStream | null = null;
  private track: MediaStreamTrack | null = null;
  private ctx: AudioContext | null = null;
  private muted = false;
  private transmitting = false;
  private lowSpec = false;
  private peers = new Map<string, Peer>();
  private lastSampleMs = 0;
  // Guards a getUserMedia prompt that is still open: a second enable() must not
  // open a second mic, and disable() during the prompt must win.
  private starting = false;
  private startGen = 0;
  // Cached listener pose, re-applied whenever the AudioContext is created.
  private listener = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0 };
  private resumeGesture: (() => void) | null = null;

  constructor(
    private readonly opts: {
      // Send one handshake message to a peer (the Game routes it via the room).
      onSignal: (to: string, data: VoiceSignal) => void;
      // Something HUD-visible changed (enable/disable/peer state).
      onChange: () => void;
    },
  ) {}

  // ── Lifecycle ────────────────────────────────────────────────────────────

  // Open the mic + audio graph. Safe to call repeatedly; an already-enabled
  // session only adopts a new local id (reconnect) and keeps the peer mesh.
  async enable(localId: string): Promise<void> {
    const changedId = localId !== this.localId;
    this.localId = localId;
    if (this.enabled) {
      if (changedId) this.closePeers();
      return;
    }
    // A previous failure (permission denied) can be retried by enabling again.
    if (!voiceSupported()) {
      this.supported = false;
      this.error = 'unavailable';
      this.opts.onChange();
      return;
    }
    if (this.starting) return;
    this.starting = true;
    const gen = ++this.startGen;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      // Voice was switched off while the permission prompt was open.
      if (gen !== this.startGen) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.stream = stream;
      this.track = stream.getAudioTracks()[0] ?? null;
      this.applyTrack(); // push-to-talk: silent until held
      const ctx = new AudioContext();
      this.ctx = ctx;
      this.applyListener();
      this.attachResumeGesture(ctx);
      void ctx.resume().catch(() => undefined);
      this.enabled = true;
      this.error = null;
    } catch (err) {
      if (gen !== this.startGen) return;
      const name = err instanceof DOMException ? err.name : '';
      this.error = name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'failed';
      this.enabled = false;
      this.teardownAudio();
    } finally {
      if (gen === this.startGen) this.starting = false;
    }
    this.opts.onChange();
  }

  // Close the mic + mesh (voice switched off, match left, or spectating).
  disable(): void {
    this.startGen++; // invalidate an in-flight enable()
    this.starting = false;
    if (!this.enabled && !this.stream && !this.ctx && this.peers.size === 0) return;
    this.closePeers();
    this.teardownAudio();
    this.enabled = false;
    this.transmitting = false;
    this.muted = false;
    this.opts.onChange();
  }

  dispose(): void {
    this.closePeers();
    this.teardownAudio();
    this.enabled = false;
  }

  // Reconnected to the server: the mesh is stale, but the mic stays hot.
  reconnect(localId: string): void {
    this.localId = localId;
    this.closePeers();
    this.opts.onChange();
  }

  // ── Roster + signaling ───────────────────────────────────────────────────

  setRoster(peers: ReadonlyArray<{ clientId: string; name: string }>): void {
    if (!this.enabled) return;
    for (const p of peers) this.ensurePeer(p.clientId, p.name, this.isInitiator(p.clientId));
    this.opts.onChange();
  }

  peerState(id: string, name: string, on: boolean): void {
    if (!this.enabled) return;
    if (!on) {
      this.closePeer(id);
    } else {
      this.ensurePeer(id, name, this.isInitiator(id));
    }
    this.opts.onChange();
  }

  async signal(from: string, raw: unknown): Promise<void> {
    if (!this.enabled) return;
    const msg = parseSignal(raw);
    if (!msg) return;
    let peer = this.peers.get(from);
    if (!peer) {
      // Candidates/answers for a session we never created are noise.
      if (msg.kind === 'ice') return;
      const created = this.ensurePeer(from, '', false);
      if (!created) return;
      peer = created;
    }
    try {
      if (msg.kind === 'offer') {
        if (peer.pc.signalingState !== 'stable') return;
        await peer.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        peer.remoteSet = true;
        await this.flushIce(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        this.opts.onSignal(from, { kind: 'answer', sdp: answer.sdp ?? '' });
      } else if (msg.kind === 'answer') {
        if (peer.pc.signalingState !== 'have-local-offer') return;
        await peer.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        peer.remoteSet = true;
        await this.flushIce(peer);
      } else if (peer.remoteSet) {
        await peer.pc.addIceCandidate({
          candidate: msg.candidate,
          sdpMid: msg.sdpMid,
          sdpMLineIndex: msg.sdpMLineIndex,
        });
      } else {
        peer.pendingIce.push({
          candidate: msg.candidate,
          sdpMid: msg.sdpMid,
          sdpMLineIndex: msg.sdpMLineIndex,
        });
      }
    } catch {
      // A malformed or duplicate handshake must never break the match.
    }
  }

  // ── Microphone control ───────────────────────────────────────────────────

  setTransmitting(on: boolean): void {
    if (this.transmitting === on) return;
    this.transmitting = on;
    this.applyTrack();
    if (on && this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => undefined);
  }

  setMuted(on: boolean): void {
    if (this.muted === on) return;
    this.muted = on;
    this.applyTrack();
    this.opts.onChange();
  }

  toggleMute(): void {
    this.setMuted(!this.muted);
  }

  isMuted(): boolean {
    return this.muted;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setLowSpec(on: boolean): void {
    this.lowSpec = on;
    for (const p of this.peers.values()) {
      if (p.panner) p.panner.panningModel = on ? 'equalpower' : 'HRTF';
    }
  }

  // ── Spatialization ───────────────────────────────────────────────────────

  setListener(
    x: number, y: number, z: number,
    fx: number, fy: number, fz: number,
    ux: number, uy: number, uz: number,
  ): void {
    this.listener = { x, y, z, fx, fy, fz, ux, uy, uz };
    this.applyListener();
  }

  setPeerPosition(id: string, x: number, y: number, z: number): void {
    const panner = this.peers.get(id)?.panner;
    const ctx = this.ctx;
    if (!panner || !ctx) return;
    const at = ctx.currentTime;
    panner.positionX.setTargetAtTime(x, at, PANNER_SMOOTH);
    panner.positionY.setTargetAtTime(y, at, PANNER_SMOOTH);
    panner.positionZ.setTargetAtTime(z, at, PANNER_SMOOTH);
  }

  // Sample remote streams for the "talking" indicator (cheap: 80 ms cadence).
  update(nowMs: number): void {
    if (!this.enabled || nowMs - this.lastSampleMs < SPEAKING_SAMPLE_MS) return;
    this.lastSampleMs = nowMs;
    for (const p of this.peers.values()) {
      if (!p.analyser || !p.samples) continue;
      p.analyser.getByteTimeDomainData(p.samples);
      let sum = 0;
      for (let i = 0; i < p.samples.length; i++) {
        const v = (p.samples[i] - 128) / 128;
        sum += v * v;
      }
      if (Math.sqrt(sum / p.samples.length) > SPEAKING_RMS) p.speakingUntil = nowMs + SPEAKING_HOLD_MS;
    }
  }

  snapshot(): VoiceSnapshot {
    const now = performance.now();
    const peers: VoicePeerSnapshot[] = [];
    for (const p of this.peers.values()) {
      peers.push({
        id: p.id,
        speaking: now < p.speakingUntil,
        connected: p.pc.connectionState === 'connected' || p.pc.iceConnectionState === 'completed',
      });
    }
    return {
      enabled: this.enabled,
      supported: this.supported,
      talking: this.enabled && this.transmitting && !this.muted,
      muted: this.muted,
      error: this.error,
      peers,
    };
  }

  // ── Peer plumbing ────────────────────────────────────────────────────────

  private isInitiator(id: string): boolean {
    return this.localId !== '' && this.localId < id;
  }

  private ensurePeer(id: string, name: string, initiator: boolean): Peer | null {
    if (!this.enabled || !this.ctx || !this.stream) return null;
    let peer = this.peers.get(id);
    if (!peer) {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const created: Peer = {
        id,
        name,
        pc,
        stream: null,
        source: null,
        panner: null,
        gain: null,
        analyser: null,
        samples: null,
        pendingIce: [],
        remoteSet: false,
        offering: false,
        speakingUntil: 0,
      };
      pc.onicecandidate = (e) => {
        if (!e.candidate) return;
        const c = e.candidate;
        this.opts.onSignal(id, {
          kind: 'ice',
          candidate: c.candidate,
          sdpMid: c.sdpMid ?? null,
          sdpMLineIndex: c.sdpMLineIndex ?? null,
        });
      };
      pc.ontrack = (e) => {
        const stream = e.streams[0];
        if (stream) this.attachRemote(created, stream);
        this.opts.onChange();
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') this.closePeer(id);
        this.opts.onChange();
      };
      for (const track of this.stream.getTracks()) pc.addTrack(track, this.stream);
      this.peers.set(id, created);
      peer = created;
    }
    if (name) peer.name = name;
    if (initiator) void this.offer(peer);
    return peer;
  }

  private async offer(peer: Peer): Promise<void> {
    // Offer once per connection: a repeated roster must not renegotiate an
    // established peer (remoteDescription is set as soon as either side answers).
    if (peer.offering || peer.pc.signalingState !== 'stable' || peer.pc.remoteDescription) return;
    peer.offering = true;
    try {
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      this.opts.onSignal(peer.id, { kind: 'offer', sdp: offer.sdp ?? '' });
    } catch {
      // Peer vanished mid-handshake; the close handler / roster cleans up.
    } finally {
      peer.offering = false;
    }
  }

  private async flushIce(peer: Peer): Promise<void> {
    const queued = peer.pendingIce.splice(0);
    for (const c of queued) {
      try {
        await peer.pc.addIceCandidate(c);
      } catch {
        // ignore a stale candidate
      }
    }
  }

  private attachRemote(peer: Peer, stream: MediaStream): void {
    const ctx = this.ctx;
    if (!ctx || peer.stream === stream) return;
    this.detachRemote(peer);
    peer.stream = stream;
    const source = ctx.createMediaStreamSource(stream);
    const panner = ctx.createPanner();
    panner.panningModel = this.lowSpec ? 'equalpower' : 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = VOICE_REF_DISTANCE;
    panner.maxDistance = VOICE_MAX_DISTANCE;
    panner.rolloffFactor = VOICE_ROLLOFF;
    panner.coneInnerAngle = 360;
    const gain = ctx.createGain();
    gain.gain.value = 1;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.4;
    source.connect(panner);
    panner.connect(gain);
    gain.connect(ctx.destination);
    source.connect(analyser);
    peer.source = source;
    peer.panner = panner;
    peer.gain = gain;
    peer.analyser = analyser;
    peer.samples = new Uint8Array(new ArrayBuffer(analyser.fftSize));
  }

  private detachRemote(peer: Peer): void {
    if (peer.source) {
      try {
        peer.source.disconnect();
      } catch {
        // already disconnected
      }
    }
    if (peer.panner) {
      try {
        peer.panner.disconnect();
      } catch {
        // already disconnected
      }
    }
    if (peer.gain) {
      try {
        peer.gain.disconnect();
      } catch {
        // already disconnected
      }
    }
    peer.source = null;
    peer.panner = null;
    peer.gain = null;
    peer.analyser = null;
    peer.samples = null;
    peer.stream = null;
  }

  private closePeer(id: string): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.detachRemote(peer);
    try {
      peer.pc.close();
    } catch {
      // already closed
    }
    this.peers.delete(id);
  }

  private closePeers(): void {
    for (const id of [...this.peers.keys()]) this.closePeer(id);
  }

  // ── Audio graph ──────────────────────────────────────────────────────────

  private applyTrack(): void {
    if (this.track) this.track.enabled = this.enabled && this.transmitting && !this.muted;
  }

  private applyListener(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const l = ctx.listener;
    const { x, y, z, fx, fy, fz, ux, uy, uz } = this.listener;
    const at = ctx.currentTime;
    l.positionX.setTargetAtTime(x, at, PANNER_SMOOTH);
    l.positionY.setTargetAtTime(y, at, PANNER_SMOOTH);
    l.positionZ.setTargetAtTime(z, at, PANNER_SMOOTH);
    l.forwardX.setTargetAtTime(fx, at, PANNER_SMOOTH);
    l.forwardY.setTargetAtTime(fy, at, PANNER_SMOOTH);
    l.forwardZ.setTargetAtTime(fz, at, PANNER_SMOOTH);
    l.upX.setTargetAtTime(ux, at, PANNER_SMOOTH);
    l.upY.setTargetAtTime(uy, at, PANNER_SMOOTH);
    l.upZ.setTargetAtTime(uz, at, PANNER_SMOOTH);
  }

  // Browsers suspend an AudioContext created outside a gesture; resume on the
  // player's next click/keypress so remote voices are audible.
  private attachResumeGesture(ctx: AudioContext): void {
    const resume = () => {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    };
    this.resumeGesture = resume;
    window.addEventListener('pointerdown', resume);
    window.addEventListener('keydown', resume);
  }

  private detachResumeGesture(): void {
    const resume = this.resumeGesture;
    if (!resume) return;
    window.removeEventListener('pointerdown', resume);
    window.removeEventListener('keydown', resume);
    this.resumeGesture = null;
  }

  private teardownAudio(): void {
    this.detachResumeGesture();
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // already stopped
        }
      }
    }
    this.stream = null;
    this.track = null;
    if (this.ctx) void this.ctx.close().catch(() => undefined);
    this.ctx = null;
  }
}
