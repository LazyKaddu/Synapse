// LiveKit WebRTC room connection handlers for voice chat

import type { VoiceJoinMessage, VoiceSetTracksMessage } from '../types/protocol.ts';

interface LiveKitTrackPublication {
  kind: string;
  isMuted?: boolean;
  setSubscribed?: (subscribed: boolean) => void;
}

interface LiveKitTrack {
  kind: string;
  attach: () => HTMLMediaElement;
  detach: () => HTMLMediaElement[];
}

interface LiveKitParticipant {
  sid?: string;
  identity: string;
  audioTrackPublications?: Map<string, LiveKitTrackPublication>;
  getTrackPublication?: (kind: string) => LiveKitTrackPublication | undefined;
  setMicrophoneEnabled?: (enabled: boolean) => Promise<void>;
}

interface LiveKitRoom {
  connectionState: string;
  localParticipant: LiveKitParticipant;
  remoteParticipants: Map<string, LiveKitParticipant>;
  connect: (url: string, token: string, opts?: { autoSubscribe?: boolean }) => Promise<void>;
  disconnect: () => Promise<void>;
  on: (event: string, listener: (...args: any[]) => void) => void;
}

interface LiveKitModule {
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
  private room: LiveKitRoom | null = null;
  private livekit: LiveKitModule | null = null;
  private config: VoiceConfig | null = null;
  private localParticipant: LiveKitParticipant | null = null;
  private participantStates: Map<string, ParticipantVoiceState> = new Map();
  private isConnecting = false;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaStream: MediaStream | null = null;
  private volumeCheckInterval: ReturnType<typeof setInterval> | null = null;
  private handlers: Map<string, Set<Function>> = new Map();
  private subscribedIdentities: Set<string> | null = null;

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

  async connect(config: VoiceConfig): Promise<void> {
    if (
      this.isConnecting ||
      (this.room &&
        this.livekit &&
        this.room.connectionState === this.livekit.ConnectionState.Connected)
    ) {
      return;
    }

    this.config = config;
    this.isConnecting = true;

    try {
      const livekit = (await import(/* @vite-ignore */ LIVEKIT_MODULE)) as LiveKitModule;
      this.livekit = livekit;

      // Request microphone permission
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

      // Setup audio analysis for local volume detection
      this.setupAudioAnalysis();

      // Create LiveKit room
      this.room = new livekit.Room({
        adaptiveStream: true,
        dynacast: true,
      });

      this.setupRoomListeners(livekit);

      // Connect to room
      await this.room.connect(config.url, config.token, {
        autoSubscribe: true,
      });

      this.localParticipant = this.room.localParticipant;
      this.isConnecting = false;

      this.emit(VoiceManager.EVENTS.CONNECTED, { room: this.room });

      // Notify server we joined voice
      this.notifyServerVoiceJoin(true);

      // Apply any pending VOICE_SET_TRACKS subscriptions
      if (this.subscribedIdentities) {
        this.applyTrackSubscriptions();
      }

      // Start volume monitoring
      this.startVolumeMonitoring();
    } catch (error) {
      this.isConnecting = false;
      this.emit(VoiceManager.EVENTS.ERROR, error);
      throw error;
    }
  }

  private setupAudioAnalysis(): void {
    if (!this.mediaStream) return;

    this.audioContext = new AudioContext({ sampleRate: 48000 });
    const source = this.audioContext.createMediaStreamSource(this.mediaStream);
    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.8;
    source.connect(this.analyser);
  }

  private setupRoomListeners(livekit: LiveKitModule): void {
    if (!this.room) return;

    this.room.on(livekit.RoomEvent.ConnectionStateChanged, (state: string) => {
      if (state === livekit.ConnectionState.Disconnected) {
        this.handleDisconnect();
      }
    });

    this.room.on(livekit.RoomEvent.ParticipantConnected, (participant: LiveKitParticipant) => {
      this.handleParticipantJoined(participant);
    });

    this.room.on(livekit.RoomEvent.ParticipantDisconnected, (participant: LiveKitParticipant) => {
      this.handleParticipantLeft(participant);
    });

    this.room.on(
      livekit.RoomEvent.TrackSubscribed,
      (track: LiveKitTrack, _publication: LiveKitTrackPublication, participant: LiveKitParticipant) => {
        this.handleTrackSubscribed(track, participant);
      }
    );

    this.room.on(
      livekit.RoomEvent.TrackUnsubscribed,
      (track: LiveKitTrack, _publication: LiveKitTrackPublication, _participant: LiveKitParticipant) => {
        this.handleTrackUnsubscribed(track);
      }
    );

    this.room.on(livekit.RoomEvent.LocalTrackPublished, (publication: LiveKitTrackPublication) => {
      if (publication.kind === livekit.Track.Kind.Audio) {
        console.log('[VoiceManager] Local audio published');
      }
    });
  }

  private handleParticipantJoined(participant: LiveKitParticipant): void {
    const state: ParticipantVoiceState = {
      participantId: participant.sid || participant.identity,
      identity: participant.identity,
      speaking: false,
      volume: 0,
      audioLevel: 0,
    };
    this.participantStates.set(state.participantId, state);

    if (this.subscribedIdentities && participant.audioTrackPublications) {
      const shouldSubscribe = this.subscribedIdentities.has(participant.identity);
      participant.audioTrackPublications.forEach((publication) => {
        publication.setSubscribed?.(shouldSubscribe);
      });
    }

    this.emit(VoiceManager.EVENTS.PARTICIPANT_JOINED, { participant, state });
  }

  private handleParticipantLeft(participant: LiveKitParticipant): void {
    const participantId = participant.sid || participant.identity;
    this.participantStates.delete(participantId);

    this.emit(VoiceManager.EVENTS.PARTICIPANT_LEFT, {
      participantId,
      identity: participant.identity,
    });
  }

  private handleTrackSubscribed(track: LiveKitTrack, participant: LiveKitParticipant): void {
    const audioKind = this.livekit?.Track.Kind.Audio ?? 'audio';
    if (track.kind === audioKind) {
      const participantId = participant.sid || participant.identity;
      const state = this.participantStates.get(participantId);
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
        if (id !== this.localParticipant?.sid) {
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
    const currentState = this.participantStates.get(this.localParticipant?.sid || '');
    if (
      currentState &&
      currentState.speaking === speaking &&
      Math.abs(currentState.volume - volume) < 0.05
    ) {
      return;
    }

    if (this.localParticipant) {
      const participantId = this.localParticipant.sid || this.localParticipant.identity;
      const state: ParticipantVoiceState = {
        participantId,
        identity: this.localParticipant.identity,
        speaking,
        volume,
        audioLevel: volume,
      };
      this.participantStates.set(participantId, state);

      this.emit(VoiceManager.EVENTS.SPEAKING_CHANGE, { participantId, speaking, volume });
    }
  }

  private notifyServerVoiceJoin(joining: boolean): void {
    if (!this.config) return;
    console.log(`[VoiceManager] Voice ${joining ? 'joined' : 'left'} (${this.config.url})`);
  }

  // Handle incoming VOICE_JOIN message from game server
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

  // Handle incoming VOICE_SET_TRACKS message from game server
  handleServerVoiceSetTracks(message: VoiceSetTracksMessage): void {
    this.subscribedIdentities = new Set(message.subscribe_to);
    this.applyTrackSubscriptions();
  }

  private applyTrackSubscriptions(): void {
    if (!this.room || !this.subscribedIdentities) return;

    this.room.remoteParticipants.forEach((participant) => {
      const shouldSubscribe = this.subscribedIdentities!.has(participant.identity);
      participant.audioTrackPublications?.forEach((publication) => {
        publication.setSubscribed?.(shouldSubscribe);
      });
    });
  }

  // Toggle mute
  async setMuted(muted: boolean): Promise<void> {
    if (this.localParticipant?.setMicrophoneEnabled) {
      await this.localParticipant.setMicrophoneEnabled(!muted);
    }
  }

  isMuted(): boolean {
    const audioKind = this.livekit?.Track.Kind.Audio ?? 'audio';
    const audioPub = this.localParticipant?.getTrackPublication?.(audioKind);
    return audioPub?.isMuted ?? false;
  }

  getParticipantStates(): ParticipantVoiceState[] {
    return Array.from(this.participantStates.values());
  }

  getParticipantState(participantId: string): ParticipantVoiceState | undefined {
    return this.participantStates.get(participantId);
  }

  async disconnect(): Promise<void> {
    this.stopVolumeMonitoring();

    if (this.room) {
      this.notifyServerVoiceJoin(false);
      await this.room.disconnect();
      this.room = null;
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
    this.config = null;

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
    return Boolean(
      this.room &&
        this.livekit &&
        this.room.connectionState === this.livekit.ConnectionState.Connected
    );
  }

  get connectionState(): string {
    return this.room?.connectionState ?? 'disconnected';
  }
}

export const voiceManager = new VoiceManager();
export default voiceManager;
