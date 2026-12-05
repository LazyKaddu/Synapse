// LiveKit WebRTC room connection handlers for voice chat

import type {
  VoiceJoinMessage,
  VoiceRoomsDeltaMessage,
  VoiceSetTracksMessage,
  VoiceSyncRoomsMessage,
} from '../types/protocol.ts';

export interface LiveKitTrackPublication {
  kind: string;
  isMuted?: boolean;
  setSubscribed?: (subscribed: boolean) => void;
}

export interface LiveKitTrack {
  kind: string;
  attach: () => HTMLMediaElement;
  detach: () => HTMLMediaElement[];
}

export interface LiveKitParticipant {
  sid?: string;
  identity: string;
  audioTrackPublications?: Map<string, LiveKitTrackPublication>;
  getTrackPublication?: (kind: string) => LiveKitTrackPublication | undefined;
  setMicrophoneEnabled?: (enabled: boolean) => Promise<void>;
}

export interface LiveKitRoom {
  connectionState: string;
  localParticipant: LiveKitParticipant;
  remoteParticipants: Map<string, LiveKitParticipant>;
  connect: (url: string, token: string, opts?: { autoSubscribe?: boolean }) => Promise<void>;
  disconnect: () => Promise<void>;
  on: (event: string, listener: (...args: any[]) => void) => void;
}

export interface LiveKitModule {
  Room: new (opts?: { adaptiveStream?: boolean; dynacast?: boolean }) => LiveKitRoom;
  RoomEvent: {
    ConnectionStateChanged: string;
    ParticipantConnected: string;
    ParticipantDisconnected: string;
    TrackSubscribed: string;
    TrackUnsubscribed: string;
    LocalTrackPublished: string;
  };
  Track: {
    Kind: {
      Audio: string;
    };
  };
  ConnectionState: {
    Connected: string;
    Disconnected: string;
  };
}

const LIVEKIT_MODULE = 'livekit-client';

interface VoiceConfig {
  url: string;
  token: string;
  roomName: string;
}

interface ParticipantVoiceState {
  participantId: string;
  identity: string;
  speaking: boolean;
  volume: number;
  audioLevel: number;
}

class VoiceManager {
  private rooms: Map<string, LiveKitRoom> = new Map();
  private publishRoomName: string | null = null;
  private currentLayerId: number | null = null;
  private sfuUrl: string | null = null;
  private livekit: LiveKitModule | null = null;
  private config: VoiceConfig | null = null;
  private localParticipant: LiveKitParticipant | null = null;
  private participantStates: Map<string, ParticipantVoiceState> = new Map();
  private isConnecting = false;
  private isMutedState = false;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaStream: MediaStream | null = null;
  private localAudioPromise: Promise<void> | null = null;
  private volumeCheckInterval: ReturnType<typeof setInterval> | null = null;
  private handlers: Map<string, Set<Function>> = new Map();
  private subscribedIdentities: Set<string> | null = null;
  private syncQueue: Promise<void> = Promise.resolve();

  // Event types
  static readonly EVENTS = {
    CONNECTED: 'voice:connected',
    DISCONNECTED: 'voice:disconnected',
    PARTICIPANT_JOINED: 'voice:participant_joined',
    PARTICIPANT_LEFT: 'voice:participant_left',
    SPEAKING_CHANGE: 'voice:speaking_change',
    VOLUME_CHANGE: 'voice:volume_change',
    ERROR: 'voice:error',
    LOCAL_AUDIO_LEVEL: 'voice:local_audio_level',
  } as const;

  private async ensureLiveKitModule(): Promise<LiveKitModule> {
    if (this.livekit) {
      return this.livekit;
    }
    const livekit = (await import(/* @vite-ignore */ LIVEKIT_MODULE)) as LiveKitModule;
    this.livekit = livekit;
    return livekit;
  }

  private async ensureLocalAudioCapture(): Promise<void> {
    if (this.mediaStream) {
      return;
    }
    if (this.localAudioPromise) {
      return this.localAudioPromise;
    }

    this.localAudioPromise = (async () => {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        this.mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            sampleRate: 48000,
            channelCount: 1,
          },
          video: false,
        });
        this.setupAudioAnalysis();
      }
    })();

    try {
      await this.localAudioPromise;
    } finally {
      this.localAudioPromise = null;
    }
  }

  private setupAudioAnalysis(): void {
    if (!this.mediaStream || this.audioContext || typeof AudioContext === 'undefined') {
      return;
    }

    this.audioContext = new AudioContext({ sampleRate: 48000 });
    const source = this.audioContext.createMediaStreamSource(this.mediaStream);
    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.8;
    source.connect(this.analyser);
  }

  private async connectRoom(
    roomName: string,
    url: string,
    token: string,
    autoSubscribe: boolean
  ): Promise<LiveKitRoom> {
    const livekit = await this.ensureLiveKitModule();
    const existing = this.rooms.get(roomName);
    if (existing && existing.connectionState === livekit.ConnectionState.Connected) {
      return existing;
    }

    const room = new livekit.Room({
      adaptiveStream: true,
      dynacast: true,
    });

    this.setupRoomListeners(room, roomName, livekit);
    await room.connect(url, token, { autoSubscribe });
    this.rooms.set(roomName, room);
    return room;
  }

  private async leaveRoom(roomName: string): Promise<void> {
    const room = this.rooms.get(roomName);
    if (!room) {
      return;
    }
    this.rooms.delete(roomName);
    if (this.publishRoomName === roomName) {
      this.publishRoomName = null;
    }
    await room.disconnect();
    this.pruneDisconnectedParticipantStates();
  }

  private pruneDisconnectedParticipantStates(): void {
    const activeIdentities = new Set<string>();
    if (this.localParticipant?.identity) {
      activeIdentities.add(this.localParticipant.identity);
    }
    for (const room of this.rooms.values()) {
      room.remoteParticipants.forEach((participant) => {
        activeIdentities.add(participant.identity);
      });
    }
    for (const identity of this.participantStates.keys()) {
      if (!activeIdentities.has(identity)) {
        this.participantStates.delete(identity);
      }
    }
  }

  private async switchPublishRoom(newPublishRoom: string | null): Promise<void> {
    if (this.publishRoomName && this.publishRoomName !== newPublishRoom) {
      const oldRoom = this.rooms.get(this.publishRoomName);
      if (oldRoom?.localParticipant?.setMicrophoneEnabled) {
        await oldRoom.localParticipant.setMicrophoneEnabled(false);
      }
    }

    this.publishRoomName = newPublishRoom;
    if (newPublishRoom) {
      const nextRoom = this.rooms.get(newPublishRoom);
      if (nextRoom) {
        this.localParticipant = nextRoom.localParticipant;
        if (nextRoom.localParticipant?.setMicrophoneEnabled) {
          await nextRoom.localParticipant.setMicrophoneEnabled(!this.isMutedState);
        }
      }
    } else {
      this.localParticipant = null;
    }
  }

  async connect(config: VoiceConfig): Promise<void> {
    if (
      this.isConnecting ||
      (this.rooms.has(config.roomName) &&
        this.livekit &&
        this.rooms.get(config.roomName)?.connectionState === this.livekit.ConnectionState.Connected)
    ) {
      return;
    }

    this.config = config;
    this.sfuUrl = config.url;
    this.isConnecting = true;

    try {
      await this.ensureLiveKitModule();
      await this.ensureLocalAudioCapture();

      const room = await this.connectRoom(config.roomName, config.url, config.token, true);
      this.publishRoomName = config.roomName;
      this.localParticipant = room.localParticipant;
      this.isConnecting = false;

      this.emit(VoiceManager.EVENTS.CONNECTED, { room });
      this.notifyServerVoiceJoin(true);

      if (this.subscribedIdentities) {
        this.applyTrackSubscriptions();
      }

      this.startVolumeMonitoring();
    } catch (error) {
      this.isConnecting = false;
      this.emit(VoiceManager.EVENTS.ERROR, error);
      throw error;
    }
  }

  private setupRoomListeners(room: LiveKitRoom, roomName: string, livekit: LiveKitModule): void {
    room.on(livekit.RoomEvent.ConnectionStateChanged, (state: string) => {
      if (state === livekit.ConnectionState.Disconnected && this.rooms.get(roomName) === room) {
        this.rooms.delete(roomName);
        if (this.publishRoomName === roomName) {
          this.publishRoomName = null;
        }
        if (this.rooms.size === 0) {
          this.handleDisconnect();
        }
      }
    });

    room.on(livekit.RoomEvent.ParticipantConnected, (participant: LiveKitParticipant) => {
      this.handleParticipantJoined(participant);
    });

    room.on(livekit.RoomEvent.ParticipantDisconnected, (participant: LiveKitParticipant) => {
      this.handleParticipantLeft(participant);
    });

    room.on(
      livekit.RoomEvent.TrackSubscribed,
      (track: LiveKitTrack, _publication: LiveKitTrackPublication, participant: LiveKitParticipant) => {
        this.handleTrackSubscribed(track, participant);
      }
    );

    room.on(
      livekit.RoomEvent.TrackUnsubscribed,
      (track: LiveKitTrack, _publication: LiveKitTrackPublication, _participant: LiveKitParticipant) => {
        this.handleTrackUnsubscribed(track);
      }
    );

    room.on(livekit.RoomEvent.LocalTrackPublished, (publication: LiveKitTrackPublication) => {
      if (publication.kind === livekit.Track.Kind.Audio) {
        console.log(`[VoiceManager] Local audio published in ${roomName}`);
      }
    });
  }

  private isParticipantInAnyRoom(identity: string): boolean {
    for (const room of this.rooms.values()) {
      for (const participant of room.remoteParticipants.values()) {
        if (participant.identity === identity) {
          return true;
        }
      }
    }
    return false;
  }

  private handleParticipantJoined(participant: LiveKitParticipant): void {
    const key = participant.identity;
    const state: ParticipantVoiceState = this.participantStates.get(key) ?? {
      participantId: key,
      identity: participant.identity,
      speaking: false,
      volume: 0,
      audioLevel: 0,
    };
    this.participantStates.set(key, state);

    if (this.subscribedIdentities && participant.audioTrackPublications) {
      const shouldSubscribe = this.subscribedIdentities.has(participant.identity);
      participant.audioTrackPublications.forEach((publication) => {
        publication.setSubscribed?.(shouldSubscribe);
      });
    }

    this.emit(VoiceManager.EVENTS.PARTICIPANT_JOINED, { participant, state });
  }

  private handleParticipantLeft(participant: LiveKitParticipant): void {
    const key = participant.identity;
    if (this.isParticipantInAnyRoom(key)) {
      return;
    }
    this.participantStates.delete(key);

    this.emit(VoiceManager.EVENTS.PARTICIPANT_LEFT, {
      participantId: key,
      identity: participant.identity,
    });
  }

  private handleTrackSubscribed(track: LiveKitTrack, participant: LiveKitParticipant): void {
    const audioKind = this.livekit?.Track.Kind.Audio ?? 'audio';
    if (track.kind === audioKind) {
      const state = this.participantStates.get(participant.identity);
      if (state && typeof document !== 'undefined') {
        const audioElement = track.attach();
        audioElement.volume = 1.0;
        document.body.appendChild(audioElement);
        audioElement.play().catch(console.error);
      }
    }
  }

  private handleTrackUnsubscribed(track: LiveKitTrack): void {
    const audioKind = this.livekit?.Track.Kind.Audio ?? 'audio';
    if (track.kind === audioKind) {
      track.detach().forEach((element) => element.remove());
    }
  }

  private startVolumeMonitoring(): void {
    if (this.volumeCheckInterval) {
      return;
    }

    this.volumeCheckInterval = setInterval(() => {
      if (this.analyser && this.localParticipant) {
        const dataArray = new Uint8Array(this.analyser.frequencyBinCount);
        this.analyser.getByteFrequencyData(dataArray);

        const sum = dataArray.reduce((acc, val) => acc + val, 0);
        const average = sum / dataArray.length;
        const normalizedVolume = Math.min(average / 128, 1);

        this.emit(VoiceManager.EVENTS.LOCAL_AUDIO_LEVEL, { volume: normalizedVolume });

        const speaking = normalizedVolume > 0.05;
        this.updateLocalSpeakingState(speaking, normalizedVolume);
      }

      this.participantStates.forEach((state, id) => {
        if (id !== this.localParticipant?.identity) {
          this.emit(VoiceManager.EVENTS.VOLUME_CHANGE, {
            participantId: id,
            volume: state.volume,
            speaking: state.speaking,
          });
        }
      });
    }, 100);
  }

  private updateLocalSpeakingState(speaking: boolean, volume: number): void {
    if (!this.localParticipant) {
      return;
    }

    const key = this.localParticipant.identity;
    const currentState = this.participantStates.get(key);
    if (
      currentState &&
      currentState.speaking === speaking &&
      Math.abs(currentState.volume - volume) < 0.05
    ) {
      return;
    }

    const state: ParticipantVoiceState = {
      participantId: key,
      identity: this.localParticipant.identity,
      speaking,
      volume,
      audioLevel: volume,
    };
    this.participantStates.set(key, state);

    this.emit(VoiceManager.EVENTS.SPEAKING_CHANGE, { participantId: key, speaking, volume });
  }

  private notifyServerVoiceJoin(joining: boolean): void {
    if (!this.sfuUrl) return;
    console.log(`[VoiceManager] Voice ${joining ? 'joined' : 'left'} (${this.sfuUrl})`);
  }

  // Handle incoming VOICE_JOIN message from game server (1-on-1 calls / legacy)
  handleServerVoiceJoin(message: VoiceJoinMessage): void {
    if (!message.sfu_url || !message.token) return;
    if (
      this.config?.url === message.sfu_url &&
      this.config?.token === message.token &&
      (this.connected || this.isConnecting)
    ) {
      return;
    }

    this.connect({
      url: message.sfu_url,
      token: message.token,
      roomName: message.sfu_url,
    }).catch(console.error);
  }

  // Handle incoming VOICE_SYNC_ROOMS message from game server (3x3 AOI rooms)
  handleServerVoiceSyncRooms(message: VoiceSyncRoomsMessage): Promise<void> {
    const task = this.syncQueue.then(async () => {
      if (!message.sfu_url || !Array.isArray(message.rooms)) {
        return;
      }

      this.isConnecting = true;
      this.sfuUrl = message.sfu_url;
      this.currentLayerId = message.layer_id ?? null;

      try {
        await this.ensureLiveKitModule();
        await this.ensureLocalAudioCapture();

        const targetNames = new Set(message.rooms.map((r) => r.room_name));
        const leaves = Array.from(this.rooms.keys())
          .filter((name) => !targetNames.has(name))
          .map((name) => this.leaveRoom(name));
        await Promise.all(leaves);

        const joins = message.rooms
          .filter((r) => !this.rooms.has(r.room_name))
          .map((r) => this.connectRoom(r.room_name, message.sfu_url, r.token, false));
        await Promise.all(joins);

        await this.switchPublishRoom(message.publish_room);
        this.isConnecting = false;

        this.emit(VoiceManager.EVENTS.CONNECTED, {
          room: this.publishRoomName ? (this.rooms.get(this.publishRoomName) ?? null) : null,
          rooms: Array.from(this.rooms.keys()),
        });
        this.notifyServerVoiceJoin(true);

        if (this.subscribedIdentities) {
          this.applyTrackSubscriptions();
        }
        this.startVolumeMonitoring();
      } catch (error) {
        this.isConnecting = false;
        this.emit(VoiceManager.EVENTS.ERROR, error);
        throw error;
      }
    });

    this.syncQueue = task.catch((error) => {
      console.error('[VoiceManager] handleServerVoiceSyncRooms error:', error);
    });
    return task;
  }

  // Handle incoming VOICE_ROOMS_DELTA message from game server (chunk boundary crossing)
  handleServerVoiceRoomsDelta(message: VoiceRoomsDeltaMessage): Promise<void> {
    const task = this.syncQueue.then(async () => {
      if (!this.sfuUrl) {
        return;
      }

      try {
        await this.ensureLiveKitModule();
        await this.ensureLocalAudioCapture();

        if (Array.isArray(message.leave) && message.leave.length > 0) {
          await Promise.all(message.leave.map((roomName) => this.leaveRoom(roomName)));
        }

        if (Array.isArray(message.join) && message.join.length > 0) {
          await Promise.all(
            message.join
              .filter((r) => !this.rooms.has(r.room_name))
              .map((r) => this.connectRoom(r.room_name, this.sfuUrl!, r.token, false))
          );
        }

        if (message.publish_room !== this.publishRoomName) {
          await this.switchPublishRoom(message.publish_room);
        } else if (this.publishRoomName) {
          this.localParticipant =
            this.rooms.get(this.publishRoomName)?.localParticipant ?? this.localParticipant;
        }

        if (this.subscribedIdentities) {
          this.applyTrackSubscriptions();
        }
      } catch (error) {
        this.emit(VoiceManager.EVENTS.ERROR, error);
        throw error;
      }
    });

    this.syncQueue = task.catch((error) => {
      console.error('[VoiceManager] handleServerVoiceRoomsDelta error:', error);
    });
    return task;
  }

  // Handle incoming VOICE_SET_TRACKS message from game server
  handleServerVoiceSetTracks(message: VoiceSetTracksMessage): void {
    this.subscribedIdentities = new Set(message.subscribe_to);
    this.applyTrackSubscriptions();
  }

  private applyTrackSubscriptions(): void {
    if (!this.subscribedIdentities) return;

    for (const room of this.rooms.values()) {
      room.remoteParticipants.forEach((participant) => {
        const shouldSubscribe = this.subscribedIdentities!.has(participant.identity);
        participant.audioTrackPublications?.forEach((publication) => {
          publication.setSubscribed?.(shouldSubscribe);
        });
      });
    }
  }

  // Toggle mute
  async setMuted(muted: boolean): Promise<void> {
    this.isMutedState = muted;
    const publishRoom = this.publishRoomName ? this.rooms.get(this.publishRoomName) : undefined;
    const targetParticipant = publishRoom?.localParticipant ?? this.localParticipant;
    if (targetParticipant?.setMicrophoneEnabled) {
      await targetParticipant.setMicrophoneEnabled(!muted);
    }
  }

  isMuted(): boolean {
    const audioKind = this.livekit?.Track.Kind.Audio ?? 'audio';
    const publishRoom = this.publishRoomName ? this.rooms.get(this.publishRoomName) : undefined;
    const targetParticipant = publishRoom?.localParticipant ?? this.localParticipant;
    const audioPub = targetParticipant?.getTrackPublication?.(audioKind);
    return audioPub?.isMuted ?? this.isMutedState;
  }

  getParticipantStates(): ParticipantVoiceState[] {
    return Array.from(this.participantStates.values());
  }

  getParticipantState(participantId: string): ParticipantVoiceState | undefined {
    return this.participantStates.get(participantId);
  }

  getActiveRoomNames(): string[] {
    return Array.from(this.rooms.keys());
  }

  getPublishRoomName(): string | null {
    return this.publishRoomName;
  }

  getLayerId(): number | null {
    return this.currentLayerId;
  }

  async disconnect(): Promise<void> {
    this.stopVolumeMonitoring();

    const roomsToDisconnect = Array.from(this.rooms.values());
    this.rooms.clear();
    if (roomsToDisconnect.length > 0) {
      this.notifyServerVoiceJoin(false);
      await Promise.all(roomsToDisconnect.map((room) => room.disconnect()));
    }

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }

    if (this.audioContext) {
      await this.audioContext.close();
      this.audioContext = null;
      this.analyser = null;
    }

    this.participantStates.clear();
    this.localParticipant = null;
    this.publishRoomName = null;
    this.currentLayerId = null;
    this.sfuUrl = null;
    this.config = null;
    this.subscribedIdentities = null;
    this.isConnecting = false;

    this.emit(VoiceManager.EVENTS.DISCONNECTED, {});
  }

  private stopVolumeMonitoring(): void {
    if (this.volumeCheckInterval) {
      clearInterval(this.volumeCheckInterval);
      this.volumeCheckInterval = null;
    }
  }

  private handleDisconnect(): void {
    this.stopVolumeMonitoring();
    this.participantStates.clear();
    this.emit(VoiceManager.EVENTS.DISCONNECTED, {});
  }

  on(event: string, handler: Function): () => void {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, new Set());
    }
    this.handlers.get(event)!.add(handler);
    return () => this.off(event, handler);
  }

  off(event: string, handler: Function): void {
    this.handlers.get(event)?.delete(handler);
  }

  private emit(event: string, data: unknown): void {
    this.handlers.get(event)?.forEach((handler) => {
      try {
        handler(data);
      } catch (error) {
        console.error(`[VoiceManager] Handler error for ${event}:`, error);
      }
    });
  }

  get connected(): boolean {
    if (!this.livekit || this.rooms.size === 0) {
      return false;
    }
    for (const room of this.rooms.values()) {
      if (room.connectionState === this.livekit.ConnectionState.Connected) {
        return true;
      }
    }
    return false;
  }

  get connectionState(): string {
    if (this.connected && this.livekit) {
      return this.livekit.ConnectionState.Connected;
    }
    if (this.isConnecting) {
      return 'connecting';
    }
    return 'disconnected';
  }
}

export const voiceManager = new VoiceManager();
export default voiceManager;
