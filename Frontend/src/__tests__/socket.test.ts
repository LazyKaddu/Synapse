import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { GameSocketClient } from '../network/socket.ts';
import { voiceManager } from '../network/voice.ts';
import { useGameStore } from '../store/gameStore.ts';
import { usePrefabStore } from '../store/prefabStore.ts';
import { useSocialStore } from '../store/socialStore.ts';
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
});
