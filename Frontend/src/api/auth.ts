import { apiClient } from './client.ts';
import { useAuthStore } from '../store/authStore.ts';
import type { Character, LoginResponse, RegisterResponse, WorldJoinResponse } from '../types/protocol.ts';

function normalizeCharacter(raw: any): Character {
  return {
    ...raw,
    id: String(raw?.id ?? raw?.character_id ?? ''),
    name: raw?.name ?? raw?.display_name ?? 'Explorer',
  };
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface RegisterCredentials {
  email: string;
  password: string;
  username: string;
}

export interface CharacterCreateData {
  name: string;
  classId: number;
}

export interface CharacterSelectData {
  characterId: string;
}

class AuthService {
  async login(credentials: LoginCredentials): Promise<LoginResponse> {
    const response = await apiClient.login(credentials.email, credentials.password);
    const { accessToken, refreshToken, accountId } = response;
    const characters = Array.isArray(response.characters)
      ? response.characters.map(normalizeCharacter)
      : [];

    useAuthStore.getState().setAuth(accessToken, refreshToken, String(accountId), characters);
    return { ...response, characters };
  }

  async register(credentials: RegisterCredentials): Promise<RegisterResponse> {
    const response = await apiClient.register(credentials.email, credentials.password, credentials.username);
    const { accessToken, refreshToken, accountId } = response;
    const characters = Array.isArray(response.characters)
      ? response.characters.map(normalizeCharacter)
      : [];

    useAuthStore.getState().setAuth(accessToken, refreshToken, String(accountId), characters);
    return { ...response, characters };
  }

  async logout(): Promise<void> {
    try {
      await apiClient.logout();
    } finally {
      useAuthStore.getState().logout();
    }
  }

  async fetchCharacters(): Promise<Character[]> {
    const response = await apiClient.getCharacters();
    const characters = Array.isArray(response.characters)
      ? response.characters.map(normalizeCharacter)
      : [];
    useAuthStore.getState().setCharacters(characters);
    return characters;
  }

  async createCharacter(data: CharacterCreateData): Promise<Character> {
    const response = await apiClient.createCharacter(data.name, data.classId);
    const character = normalizeCharacter(response.character);
    const characters = useAuthStore.getState().characters;
    useAuthStore.getState().setCharacters([...characters, character]);
    return character;
  }

  async selectCharacter(data: CharacterSelectData): Promise<{ character: Character; gameServerUrl: string }> {
    const response = await apiClient.selectCharacter(data.characterId);
    const character = normalizeCharacter(response.character);
    useAuthStore.getState().setSelectedCharacter(character);
    useAuthStore.getState().setGameServerUrl(response.gameServerUrl);
    return { ...response, character };
  }

  async joinWorld(characterId: string | number, targetRegion = 'us-east-1'): Promise<WorldJoinResponse> {
    const response = await apiClient.joinWorld(characterId, targetRegion);
    useAuthStore.getState().setGameServerUrl(response.ws_url);
    useAuthStore.getState().setWsTicket(response.ticket);
    return response;
  }

  getStoredAuth(): { accessToken: string | null; accountId: string | null } {
    const state = useAuthStore.getState();
    return {
      accessToken: state.accessToken,
      accountId: state.accountId,
    };
  }

  isAuthenticated(): boolean {
    return !!useAuthStore.getState().accessToken;
  }
}

export const authService = new AuthService();
export default authService;