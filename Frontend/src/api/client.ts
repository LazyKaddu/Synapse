import { useAuthStore } from '../store/authStore.ts';
import type { WorldJoinResponse } from '../types/protocol.ts';
import { encodeDesignCode } from '../engine/character/characterDesignCode.ts';
import type { CharacterAppearance } from '../engine/character/characterTypes.ts';

const API_BASE_URL =
  (import.meta as { env?: { VITE_API_URL?: string } }).env?.VITE_API_URL ||
  'http://localhost:8080/api/v1';

export interface ApiResponse<T> {
  data: T;
  status: number;
}

class ApiClient {
  private async request<T>(
    method: string,
    url: string,
    options?: { data?: unknown; params?: object; _retry?: boolean }
  ): Promise<ApiResponse<T>> {
    const query = options?.params
      ? '?' +
        new URLSearchParams(
          Object.entries(options.params)
            .filter(([, v]) => v !== undefined && v !== null)
            .map(([k, v]) => [k, String(v)])
        ).toString()
      : '';

    const fullUrl = `${API_BASE_URL}${url}${query}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const token = useAuthStore.getState().accessToken;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(fullUrl, {
      method,
      headers,
      credentials: 'include',
      body: options?.data !== undefined ? JSON.stringify(options.data) : undefined,
    });

    if (res.status === 401 && !options?._retry) {
      const refreshed = await this.refreshToken();
      if (refreshed) {
        return this.request<T>(method, url, { ...options, _retry: true });
      }
      useAuthStore.getState().logout();
      if (typeof window !== 'undefined') {
        window.location.href = '/login';
      }
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(errText || `HTTP ${res.status}`);
    }

    const text = await res.text();
    const data = (text ? JSON.parse(text) : undefined) as T;
    return { data, status: res.status };
  }

  private async refreshToken(): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: '{}',
      });
      if (!res.ok) return false;
      const { accessToken } = (await res.json()) as { accessToken: string };
      useAuthStore.getState().setAccessToken(accessToken);
      return true;
    } catch {
      return false;
    }
  }

  // Auth endpoints
  async login(email: string, password: string) {
    const response = await this.post<any>('/auth/login', { email, password });
    return response.data;
  }

  async register(email: string, password: string, username: string) {
    const response = await this.post<any>('/auth/register', { email, password, username });
    return response.data;
  }

  async logout() {
    await this.post('/auth/logout');
  }

  async getCharacters() {
    const response = await this.get<any>('/characters');
    return response.data;
  }

  async createCharacter(name: string, classId: number) {
    const response = await this.post<any>('/characters', { name, classId });
    return response.data;
  }

  async selectCharacter(characterId: string) {
    const response = await this.post<any>('/characters/select', { characterId });
    return response.data;
  }

  async updateCharacterAppearance(characterId: string, appearance: CharacterAppearance) {
    const response = await this.put<any>(`/characters/${characterId}/appearance`, {
      appearance,
      design_code: encodeDesignCode(appearance),
    });
    return response.data;
  }

  async joinWorld(characterId: number | string, targetRegion = 'us-east-1'): Promise<WorldJoinResponse> {
    const response = await this.post<WorldJoinResponse>('/world/join', {
      character_id: Number(characterId),
      target_region: targetRegion,
    });
    return response.data;
  }

  // Generic methods
  get<T>(url: string, params?: object) {
    return this.request<T>('GET', url, { params });
  }

  post<T>(url: string, data?: object) {
    return this.request<T>('POST', url, { data });
  }

  put<T>(url: string, data?: object) {
    return this.request<T>('PUT', url, { data });
  }

  delete<T>(url: string) {
    return this.request<T>('DELETE', url);
  }
}

export const apiClient = new ApiClient();
export default apiClient;
