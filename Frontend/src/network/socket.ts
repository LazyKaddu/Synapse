// GameSocket client managing WebSocket connection, binary stream, and social frames

import { type ServerBinaryPacket, type SocialMessage } from './opcodes.ts';
import {
  encodeClientInput,
  encodeClientTeleport,
  encodeClientAction,
  decodeServerBinaryPacket,
} from './binary.ts';
import { useSocialStore } from '../store/socialStore.ts';
import { useCharacterAppearanceStore } from '../store/characterAppearanceStore.ts';
import { useGameStore } from '../store/gameStore.ts';
import { usePrefabStore } from '../store/prefabStore.ts';
import { voiceManager } from './voice.ts';
import { type CharacterAppearance } from '../engine/character/characterTypes.ts';
import { encodeDesignCode } from '../engine/character/characterDesignCode.ts';

export type BinaryPacketCallback = (packet: ServerBinaryPacket) => void;
export type SocialPacketCallback = (message: SocialMessage) => void;
export type ConnectionCallback = (connected: boolean) => void;

export class GameSocketClient {
  private ws: WebSocket | null = null;
  private pendingWs: WebSocket | null = null;
  private connectionGen = 0;
  private binaryListeners: Set<BinaryPacketCallback> = new Set();
  private socialListeners: Set<SocialPacketCallback> = new Set();
  private connectionListeners: Set<ConnectionCallback> = new Set();

  connect(wsUrl: string, ticket: string): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        const gen = ++this.connectionGen;
        if (this.pendingWs) {
          this.pendingWs.close();
          this.pendingWs = null;
        }
        if (this.ws) {
          this.ws.close();
          this.ws = null;
        }

        const fullUrl = `${wsUrl}?ticket=${encodeURIComponent(ticket)}`;
        const socket = new WebSocket(fullUrl);
        socket.binaryType = 'arraybuffer';
        this.pendingWs = socket;

        socket.onopen = () => {
          if (this.pendingWs === socket) {
            this.pendingWs = null;
          }
          if (gen !== this.connectionGen) {
            socket.close();
            resolve();
            return;
          }
          this.ws = socket;
          this.notifyConnection(true);
          resolve();
        };

        socket.onerror = (err) => {
          if (this.pendingWs === socket) {
            this.pendingWs = null;
          }
          if (gen === this.connectionGen) {
            reject(err);
          } else {
            resolve();
          }
        };

        socket.onclose = () => {
          if (this.pendingWs === socket) {
            this.pendingWs = null;
          }
          if (this.ws === socket) {
            this.ws = null;
            this.notifyConnection(false);
          }
        };

        socket.onmessage = (event) => {
          if (this.ws !== socket) return;
          if (event.data instanceof ArrayBuffer) {
            const decoded = decodeServerBinaryPacket(event.data);
            if (decoded) {
              for (const listener of this.binaryListeners) {
                listener(decoded);
              }
            }
          } else if (typeof event.data === 'string') {
            try {
              const social = JSON.parse(event.data) as SocialMessage;
              // Dispatch store updates before notifying listeners so World sees updated seed/prefabs
              useSocialStore.getState().handleSocialMessage(social);
              this.dispatchSocialMessage(social);
              for (const listener of this.socialListeners) {
                listener(social);
              }
            } catch (err) {
              console.error('Failed to parse social JSON frame:', err);
            }
          }
        };
      } catch (err) {
        reject(err);
      }
    });
  }

  private dispatchSocialMessage(social: SocialMessage): void {
    switch (social.type) {
      case 'CharacterAppearanceSync':
        useCharacterAppearanceStore
          .getState()
          .setRemoteAppearance(social.character_id, social.appearance);
        break;
      case 'CharacterDesignSync':
        useCharacterAppearanceStore
          .getState()
          .setRemoteDesignCode(social.character_id, social.design_code);
        break;
      case 'WORLD_INIT':
        useGameStore.getState().setWorldSeed(social.world_seed);
        useGameStore.getState().setPlayerCoordinates(social.pos_x, social.pos_y);
        if (typeof social.design_code === 'string' && social.design_code.length > 0) {
          useCharacterAppearanceStore.getState().setDesignCode(social.design_code);
        } else if (
          social.appearance &&
          typeof social.appearance === 'object' &&
          'colors' in social.appearance
        ) {
          useCharacterAppearanceStore
            .getState()
            .setAppearance(social.appearance as CharacterAppearance);
        }
        break;
      case 'WORLD_PREFABS_SYNC':
        usePrefabStore.getState().syncWorldPrefabs(social.prefabs);
        break;
      case 'WORLD_PREFAB_PLACED':
        usePrefabStore.getState().upsertPlacedWorldPrefab(social.prefab);
        break;
      case 'WORLD_PREFAB_REMOVED':
        usePrefabStore.getState().removePlacedWorldPrefab(social.id);
        break;
      case 'VOICE_JOIN':
        voiceManager.handleServerVoiceJoin(social);
        break;
      case 'VOICE_SYNC_ROOMS':
        voiceManager.handleServerVoiceSyncRooms(social);
        break;
      case 'VOICE_ROOMS_DELTA':
        voiceManager.handleServerVoiceRoomsDelta(social);
        break;
      case 'VOICE_SET_TRACKS':
        voiceManager.handleServerVoiceSetTracks(social);
        break;
      default:
        break;
    }
  }

  private notifyConnection(connected: boolean): void {
    for (const listener of this.connectionListeners) {
      try {
        listener(connected);
      } catch (err) {
        console.error('Connection listener error:', err);
      }
    }
  }

  sendInput(seq: number, dx: number, dy: number, sprint: boolean, dtMs: number): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const packet = encodeClientInput(seq, dx, dy, sprint, dtMs);
      this.ws.send(packet as unknown as BufferSource);
    }
  }

  sendTeleport(posX: number, posY: number): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const packet = encodeClientTeleport(posX, posY);
      this.ws.send(packet as unknown as BufferSource);
    }
  }

  /** @deprecated Use sendTeleport or sendInput. */
  sendMovement(posX: number, posY: number): void {
    this.sendTeleport(posX, posY);
  }

  sendAction(actionId: number): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const packet = encodeClientAction(actionId);
      this.ws.send(packet as unknown as BufferSource);
    }
  }

  sendAppearanceUpdate(appearance: CharacterAppearance): void {
    this.sendSocialJson({
      type: 'CharacterAppearanceUpdate',
      appearance,
      design_code: encodeDesignCode(appearance),
    });
  }

  sendChatMessage(channel: string, sender: string, content: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const msg: SocialMessage = {
        type: 'CHAT_MSG',
        channel,
        sender,
        content,
      };
      this.ws.send(JSON.stringify(msg));
    }
  }

  sendSocialJson(message: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  sendFriendRequest(targetUserId: string): void {
    this.sendSocialJson({
      type: 'FRIEND_REQUEST_SEND',
      target_user_id: targetUserId,
    });
  }

  acceptFriendRequest(requestId: string): void {
    this.sendSocialJson({
      type: 'FRIEND_REQUEST_ACCEPT',
      request_id: requestId,
    });
  }

  declineFriendRequest(requestId: string): void {
    this.sendSocialJson({
      type: 'FRIEND_REQUEST_DECLINE',
      request_id: requestId,
    });
  }

  sendDirectMessage(recipientId: string, content: string): void {
    this.sendSocialJson({
      type: 'DIRECT_MSG_SEND',
      recipient_id: recipientId,
      content,
    });
  }

  sendGroupMessage(groupId: string, content: string): void {
    this.sendSocialJson({
      type: 'GROUP_MSG_SEND',
      group_id: groupId,
      content,
    });
  }

  createGroup(name: string, initialMembers: string[] = []): void {
    this.sendSocialJson({
      type: 'GROUP_CREATE',
      name,
      initial_members: initialMembers,
    });
  }

  inviteToGroup(groupId: string, targetUserId: string): void {
    this.sendSocialJson({
      type: 'GROUP_INVITE',
      group_id: groupId,
      target_user_id: targetUserId,
    });
  }

  fetchChatHistory(targetType: 'direct' | 'group', targetId: string, limit?: number): void {
    this.sendSocialJson({
      type: 'FETCH_CHAT_HISTORY',
      target_type: targetType,
      target_id: targetId,
      limit,
    });
  }

  sendWorldPrefabPlace(prefab: {
    prefab_id?: number | null;
    name: string;
    world_x: number;
    world_y: number;
    anchor_z: number;
    payload_base64: string;
  }): void {
    this.sendSocialJson({
      type: 'WORLD_PREFAB_PLACE',
      ...prefab,
    });
  }

  sendWorldPrefabRemove(id: string): void {
    this.sendSocialJson({
      type: 'WORLD_PREFAB_REMOVE',
      id,
    });
  }

  requestFriendLocation(friendUserId: string): void {
    this.sendSocialJson({
      type: 'FRIEND_LOCATION_REQUEST',
      friend_user_id: friendUserId,
    });
  }

  sendPhoneAnswer(callerId: number, targetId: number, accepted: boolean): void {
    this.sendSocialJson({
      type: 'PHONE_ANSWER',
      caller_id: callerId,
      target_id: targetId,
      accepted,
    });
  }

  sendPhoneHangup(sessionId: string): void {
    this.sendSocialJson({
      type: 'PHONE_HANGUP',
      session_id: sessionId,
    });
  }

  onBinary(callback: BinaryPacketCallback): () => void {
    this.binaryListeners.add(callback);
    return () => this.binaryListeners.delete(callback);
  }

  onSocial(callback: SocialPacketCallback): () => void {
    this.socialListeners.add(callback);
    return () => this.socialListeners.delete(callback);
  }

  onConnection(callback: ConnectionCallback): () => void {
    this.connectionListeners.add(callback);
    return () => this.connectionListeners.delete(callback);
  }

  disconnect(): void {
    this.connectionGen++;
    if (this.pendingWs) {
      this.pendingWs.close();
      this.pendingWs = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }
}

export const gameSocket = new GameSocketClient();
