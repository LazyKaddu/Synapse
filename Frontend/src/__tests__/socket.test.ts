import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { GameSocketClient } from '../network/socket.ts';
import { voiceManager } from '../network/voice.ts';
import { useGameStore } from '../store/gameStore.ts';
import { usePrefabStore } from '../store/prefabStore.ts';
import { useSocialStore } from '../store/socialStore.ts';
import { useCharacterAppearanceStore } from '../store/characterAppearanceStore.ts';
import { DEFAULT_APPEARANCE } from '../engine/character/characterTypes.ts';
import { decodeDesignCode } from '../engine/character/characterDesignCode.ts';
import type { SocialMessage } from '../types/protocol.ts';

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  readyState = MockWebSocket.CONNECTING;
  binaryType = 'arraybuffer';
  url: string;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
  sent: Array<string | ArrayBuffer> = [];

  constructor(url: string) {
    this.url = url;
    MockWebSocket.lastInstance = this;
    queueMicrotask(() => {
      this.readyState = MockWebSocket.OPEN;
      this.onopen?.();
    });
  }

  static lastInstance: MockWebSocket | null = null;

  send(data: string | ArrayBuffer) {
    this.sent.push(data);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }

  simulateJson(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

const originalWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;

describe('GameSocketClient & VoiceManager', () => {
  let client: GameSocketClient;

  beforeEach(async () => {
    (globalThis as { WebSocket: unknown }).WebSocket = MockWebSocket;
    MockWebSocket.lastInstance = null;

    useGameStore.setState({
      worldSeed: 1337,
      playerCoords: { x: 0, y: 0 },
    });
    usePrefabStore.setState({
      placedWorldPrefabs: [],
    });
    useSocialStore.setState({
      isOpen: false,
      activeTab: 'direct',
      proximityMessages: [],
      friendLocations: {},
      unreadProximity: 0,
    });
    useCharacterAppearanceStore.setState({
      appearance: DEFAULT_APPEARANCE,
      remoteAppearances: new Map(),
    });

    client = new GameSocketClient();
    await client.connect('ws://127.0.0.1:8081/socket', 'test-ticket');
  });

  afterEach(() => {
    client.disconnect();
    (globalThis as { WebSocket?: unknown }).WebSocket = originalWebSocket;
  });

  it('connects with ticket query parameter', () => {
    assert.equal(client.isConnected, true);
    assert.equal(
      MockWebSocket.lastInstance?.url,
      'ws://127.0.0.1:8081/socket?ticket=test-ticket'
    );
  });

  it('sends WORLD_PREFAB_PLACE, WORLD_PREFAB_REMOVE, FRIEND_LOCATION_REQUEST, PHONE_ANSWER, and PHONE_HANGUP', () => {
    client.sendWorldPrefabPlace({
      prefab_id: 7,
      name: 'Cottage',
      world_x: 128,
      world_y: 256,
      anchor_z: 0,
      payload_base64: 'AQID',
    });
    client.sendWorldPrefabRemove('wp-1');
    client.requestFriendLocation('42');
    client.sendPhoneAnswer(1, 2, true);
    client.sendPhoneHangup('sess-99');

    const sent = MockWebSocket.lastInstance!.sent.map((s) => JSON.parse(String(s)));
    assert.deepEqual(sent[0], {
      type: 'WORLD_PREFAB_PLACE',
      prefab_id: 7,
      name: 'Cottage',
      world_x: 128,
      world_y: 256,
      anchor_z: 0,
      payload_base64: 'AQID',
    });
    assert.deepEqual(sent[1], { type: 'WORLD_PREFAB_REMOVE', id: 'wp-1' });
    assert.deepEqual(sent[2], { type: 'FRIEND_LOCATION_REQUEST', friend_user_id: '42' });
    assert.deepEqual(sent[3], {
      type: 'PHONE_ANSWER',
      caller_id: 1,
      target_id: 2,
      accepted: true,
    });
    assert.deepEqual(sent[4], { type: 'PHONE_HANGUP', session_id: 'sess-99' });
  });

  it('dispatches WORLD_INIT to useGameStore', () => {
    MockWebSocket.lastInstance!.simulateJson({
      type: 'WORLD_INIT',
      world_seed: 133742,
      chunk_size: 16,
      character_id: 10,
      pos_x: 320,
      pos_y: -64,
      appearance: {},
    });

    assert.equal(useGameStore.getState().worldSeed, 133742);
    assert.deepEqual(useGameStore.getState().playerCoords, { x: 320, y: -64 });
  });

  it('dispatches WORLD_PREFABS_SYNC, WORLD_PREFAB_PLACED, and WORLD_PREFAB_REMOVED to usePrefabStore', () => {
    MockWebSocket.lastInstance!.simulateJson({
      type: 'WORLD_PREFABS_SYNC',
      prefabs: [
        {
          id: 'wp-1',
          prefab_id: 5,
          account_id: 1,
          name: 'Well',
          chunk_x: 0,
          chunk_y: 0,
          world_x: 64,
          world_y: 64,
          anchor_z: 0,
          payload_base64: 'AAAA',
          created_at: '2026-12-03T00:00:00Z',
        },
      ],
    });
    assert.equal(usePrefabStore.getState().placedWorldPrefabs.length, 1);

    MockWebSocket.lastInstance!.simulateJson({
      type: 'WORLD_PREFAB_PLACED',
      prefab: {
        id: 'wp-2',
        prefab_id: null,
        account_id: 2,
        name: 'Arch',
        chunk_x: 0,
        chunk_y: 0,
        world_x: 128,
        world_y: 128,
        anchor_z: 1,
        payload_base64: 'BBBB',
        created_at: '2026-12-03T00:01:00Z',
      },
    });
    assert.equal(usePrefabStore.getState().placedWorldPrefabs.length, 2);

    MockWebSocket.lastInstance!.simulateJson({
      type: 'WORLD_PREFAB_REMOVED',
      id: 'wp-1',
    });
    assert.equal(usePrefabStore.getState().placedWorldPrefabs.length, 1);
    assert.equal(usePrefabStore.getState().placedWorldPrefabs[0].id, 'wp-2');
  });

  it('dispatches FRIEND_LOCATION_RESPONSE, CHAT_MSG, and CharacterActionBroadcast', () => {
    const received: SocialMessage[] = [];
    const unsubscribe = client.onSocial((msg) => received.push(msg));

    MockWebSocket.lastInstance!.simulateJson({
      type: 'FRIEND_LOCATION_RESPONSE',
      friend_user_id: '7',
      is_online: true,
      pos_x: 100,
      pos_y: 200,
      region: 'us-east-1',
    });

    MockWebSocket.lastInstance!.simulateJson({
      type: 'CHAT_MSG',
      channel: 'proximity',
      sender: 'Aria',
      content: 'Hello world!',
    });

    MockWebSocket.lastInstance!.simulateJson({
      type: 'CharacterActionBroadcast',
      character_id: 99,
      action_id: 2,
    });

    unsubscribe();

    assert.equal(useSocialStore.getState().friendLocations['7']?.pos_x, 100);
    assert.equal(useSocialStore.getState().proximityMessages.length, 1);
    assert.equal(useSocialStore.getState().proximityMessages[0].content, 'Hello world!');
    assert.equal(received.some((m) => m.type === 'CharacterActionBroadcast' && m.action_id === 2), true);
  });

  it('handles VOICE_JOIN and VOICE_SET_TRACKS via VoiceManager without throwing', () => {
    const originalConnect = voiceManager.connect.bind(voiceManager);
    const calls: Array<{ url: string; token: string }> = [];
    (voiceManager as unknown as { connect: (cfg: { url: string; token: string; roomName: string }) => Promise<void> }).connect =
      async (cfg) => {
        calls.push({ url: cfg.url, token: cfg.token });
      };

    try {
      MockWebSocket.lastInstance!.simulateJson({
        type: 'VOICE_JOIN',
        sfu_url: 'wss://livekit.local',
        token: 'lk-token-123',
      });

      MockWebSocket.lastInstance!.simulateJson({
        type: 'VOICE_SET_TRACKS',
        subscribe_to: ['user-2', 'user-3'],
      });

      assert.deepEqual(calls, [{ url: 'wss://livekit.local', token: 'lk-token-123' }]);
    } finally {
      (voiceManager as unknown as { connect: typeof originalConnect }).connect = originalConnect;
    }
  });

  it('routes VOICE_SYNC_ROOMS and VOICE_ROOMS_DELTA to VoiceManager', () => {
    const syncCalls: unknown[] = [];
    const deltaCalls: unknown[] = [];
    const vm = voiceManager as unknown as {
      handleServerVoiceSyncRooms: (msg: unknown) => Promise<void>;
      handleServerVoiceRoomsDelta: (msg: unknown) => Promise<void>;
    };
    const origSync = vm.handleServerVoiceSyncRooms.bind(voiceManager);
    const origDelta = vm.handleServerVoiceRoomsDelta.bind(voiceManager);

    vm.handleServerVoiceSyncRooms = async (msg) => {
      syncCalls.push(msg);
    };
    vm.handleServerVoiceRoomsDelta = async (msg) => {
      deltaCalls.push(msg);
    };

    try {
      MockWebSocket.lastInstance!.simulateJson({
        type: 'VOICE_SYNC_ROOMS',
        sfu_url: 'wss://livekit.local',
        publish_room: 'chunk_0_0',
        rooms: [{ room_name: 'chunk_0_0', token: 'tok-0-0' }],
      });

      MockWebSocket.lastInstance!.simulateJson({
        type: 'VOICE_ROOMS_DELTA',
        publish_room: 'chunk_1_0',
        join: [{ room_name: 'chunk_2_0', token: 'tok-2-0' }],
        leave: ['chunk_-1_0'],
      });

      assert.equal(syncCalls.length, 1);
      assert.equal(deltaCalls.length, 1);
    } finally {
      vm.handleServerVoiceSyncRooms = origSync;
      vm.handleServerVoiceRoomsDelta = origDelta;
    }
  });

  it('manages 9 rooms with autoSubscribe: false, publish-room handoff, and VOICE_SET_TRACKS filtering', async () => {
    interface MockPub {
      kind: string;
      subscribed: boolean | null;
      setSubscribed: (val: boolean) => void;
    }
    interface MockRemote {
      identity: string;
      audioTrackPublications: Map<string, MockPub>;
    }
    interface MockRoomInstance {
      connectionState: string;
      connectCalls: Array<{ url: string; token: string; opts?: { autoSubscribe?: boolean } }>;
      disconnectCount: number;
      micHistory: boolean[];
      localParticipant: {
        identity: string;
        setMicrophoneEnabled: (enabled: boolean) => Promise<void>;
      };
      remoteParticipants: Map<string, MockRemote>;
      connect: (url: string, token: string, opts?: { autoSubscribe?: boolean }) => Promise<void>;
      disconnect: () => Promise<void>;
      on: (event: string, listener: (...args: unknown[]) => void) => void;
    }

    const createdRooms: MockRoomInstance[] = [];
    const roomByToken = new Map<string, MockRoomInstance>();

    const makePub = (): MockPub => ({
      kind: 'audio',
      subscribed: null,
      setSubscribed(val: boolean) {
        this.subscribed = val;
      },
    });

    const mockLiveKit = {
      Room: class {
        connectionState = 'disconnected';
        connectCalls: Array<{ url: string; token: string; opts?: { autoSubscribe?: boolean } }> = [];
        disconnectCount = 0;
        micHistory: boolean[] = [];
        localParticipant = {
          identity: 'player_1',
          setMicrophoneEnabled: async (enabled: boolean) => {
            this.micHistory.push(enabled);
          },
        };
        remoteParticipants = new Map<string, MockRemote>();
        listeners = new Map<string, Array<(...args: unknown[]) => void>>();

        constructor() {
          createdRooms.push(this as unknown as MockRoomInstance);
        }

        async connect(url: string, token: string, opts?: { autoSubscribe?: boolean }) {
          this.connectCalls.push({ url, token, opts });
          this.connectionState = 'connected';
          roomByToken.set(token, this as unknown as MockRoomInstance);
        }

        async disconnect() {
          this.disconnectCount += 1;
          this.connectionState = 'disconnected';
        }

        on(event: string, listener: (...args: unknown[]) => void) {
          const list = this.listeners.get(event) ?? [];
          list.push(listener);
          this.listeners.set(event, list);
        }
      },
      RoomEvent: {
        ConnectionStateChanged: 'connectionStateChanged',
        ParticipantConnected: 'participantConnected',
        ParticipantDisconnected: 'participantDisconnected',
        TrackSubscribed: 'trackSubscribed',
        TrackUnsubscribed: 'trackUnsubscribed',
        LocalTrackPublished: 'localTrackPublished',
      },
      Track: { Kind: { Audio: 'audio' } },
      ConnectionState: { Connected: 'connected', Disconnected: 'disconnected' },
    };

    const vmInternal = voiceManager as unknown as {
      livekit: unknown;
      mediaStream: unknown;
    };
    const origLivekit = vmInternal.livekit;
    const origNavigator = (globalThis as { navigator?: unknown }).navigator;
    let getUserMediaCalls = 0;
    const fakeStream = {
      getTracks: () => [{ stop: () => {} }],
    };
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        mediaDevices: {
          getUserMedia: async () => {
            getUserMediaCalls += 1;
            return fakeStream;
          },
        },
      },
    });

    vmInternal.livekit = mockLiveKit;

    try {
      const initialRooms = [];
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          initialRooms.push({
            room_name: `chunk_${dx}_${dy}`,
            token: `tok_${dx}_${dy}`,
          });
        }
      }

      await voiceManager.handleServerVoiceSyncRooms({
        type: 'VOICE_SYNC_ROOMS',
        sfu_url: 'wss://livekit.local',
        publish_room: 'chunk_0_0',
        layer_id: 2,
        rooms: initialRooms,
      });

      assert.equal(voiceManager.getActiveRoomNames().length, 9);
      assert.equal(voiceManager.getPublishRoomName(), 'chunk_0_0');
      assert.equal(voiceManager.getLayerId(), 2);
      assert.equal(getUserMediaCalls, 1);

      for (const room of createdRooms) {
        assert.equal(room.connectCalls[0].opts?.autoSubscribe, false);
      }

      const centerRoom = roomByToken.get('tok_0_0')!;
      const adjRoom = roomByToken.get('tok_1_0')!;
      assert.deepEqual(centerRoom.micHistory, [true]);
      assert.deepEqual(adjRoom.micHistory, []);

      // Add remote participants in two different chunk rooms
      const pub2 = makePub();
      const pub3 = makePub();
      centerRoom.remoteParticipants.set('p2', {
        identity: 'player_2',
        audioTrackPublications: new Map([['t2', pub2]]),
      });
      adjRoom.remoteParticipants.set('p3', {
        identity: 'player_3',
        audioTrackPublications: new Map([['t3', pub3]]),
      });

      voiceManager.handleServerVoiceSetTracks({
        type: 'VOICE_SET_TRACKS',
        subscribe_to: ['player_3'],
      });

      assert.equal(pub2.subscribed, false);
      assert.equal(pub3.subscribed, true);

      // Walk across chunk boundary (0,0) -> (1,0): leave 3 rooms, join 3 rooms, handoff mic
      await voiceManager.handleServerVoiceRoomsDelta({
        type: 'VOICE_ROOMS_DELTA',
        publish_room: 'chunk_1_0',
        leave: ['chunk_-1_-1', 'chunk_-1_0', 'chunk_-1_1'],
        join: [
          { room_name: 'chunk_2_-1', token: 'tok_2_-1' },
          { room_name: 'chunk_2_0', token: 'tok_2_0' },
          { room_name: 'chunk_2_1', token: 'tok_2_1' },
        ],
      });

      assert.equal(voiceManager.getActiveRoomNames().length, 9);
      assert.equal(voiceManager.getPublishRoomName(), 'chunk_1_0');
      // Zero extra getUserMedia calls on chunk transition
      assert.equal(getUserMediaCalls, 1);
      // Old publish room disabled mic, new publish room enabled mic, no reconnect on adjRoom
      assert.deepEqual(centerRoom.micHistory, [true, false]);
      assert.deepEqual(adjRoom.micHistory, [true]);
      assert.equal(adjRoom.connectCalls.length, 1);
      assert.equal(adjRoom.disconnectCount, 0);
      assert.equal(roomByToken.get('tok_-1_0')!.disconnectCount, 1);

      await voiceManager.disconnect();
      assert.equal(voiceManager.getActiveRoomNames().length, 0);
      assert.equal(voiceManager.connected, false);
      assert.equal(voiceManager.getLayerId(), null);
    } finally {
      await voiceManager.disconnect();
      vmInternal.livekit = origLivekit;
      if (origNavigator === undefined) {
        delete (globalThis as { navigator?: unknown }).navigator;
      } else {
        Object.defineProperty(globalThis, 'navigator', {
          configurable: true,
          value: origNavigator,
        });
      }
    }
  });

  it('accepts SwitchLayerMessage in SocialMessage and sends SWITCH_LAYER', () => {
    const msg: SocialMessage = {
      type: 'SWITCH_LAYER',
      layer_id: 1,
    };
    client.sendSocialJson(msg);

    const sent = MockWebSocket.lastInstance!.sent.map((s) => JSON.parse(String(s)));
    assert.deepEqual(sent[0], { type: 'SWITCH_LAYER', layer_id: 1 });
  });

  it('dispatches CharacterDesignSync to useCharacterAppearanceStore.remoteAppearances', () => {
    const designCode = '12130123456';
    MockWebSocket.lastInstance!.simulateJson({
      type: 'CharacterDesignSync',
      character_id: 42,
      design_code: designCode,
    });

    const synced = useCharacterAppearanceStore.getState().remoteAppearances.get(42);
    assert.deepEqual(synced, decodeDesignCode(designCode));
  });

  it('dispatches WORLD_INIT with design_code to useCharacterAppearanceStore', () => {
    const designCode = '12130123456';
    MockWebSocket.lastInstance!.simulateJson({
      type: 'WORLD_INIT',
      world_seed: 133742,
      chunk_size: 16,
      character_id: 10,
      pos_x: 320,
      pos_y: -64,
      design_code: designCode,
    });

    const state = useCharacterAppearanceStore.getState() as {
      designCode?: string;
      appearance: unknown;
    };
    assert.equal(state.designCode, designCode);
    assert.deepEqual(state.appearance, decodeDesignCode(designCode));
  });
});
