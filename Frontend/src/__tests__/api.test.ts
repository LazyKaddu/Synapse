import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { apiClient } from '../api/client.ts';
import { authService } from '../api/auth.ts';
import { useAuthStore } from '../store/authStore.ts';

const originalFetch = globalThis.fetch;

describe('apiClient & authService', () => {
  beforeEach(() => {
    useAuthStore.setState({
      accessToken: null,
      refreshToken: null,
      accountId: null,
      username: null,
      email: null,
      characters: [],
      selectedCharacter: null,
      gameServerUrl: null,
      wsTicket: null,
      isAuthenticated: false,
      isLoading: false,
      error: null,
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('joinWorld sends POST /world/join and stores gameServerUrl + wsTicket', async () => {
    useAuthStore.getState().setAccessToken('jwt-abc');

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          ws_url: 'ws://127.0.0.1:8081/socket',
          ticket: 'ticket-xyz',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const res = await authService.joinWorld('42', 'us-east-1');

    assert.equal(res.ws_url, 'ws://127.0.0.1:8081/socket');
    assert.equal(res.ticket, 'ticket-xyz');
    assert.equal(useAuthStore.getState().gameServerUrl, 'ws://127.0.0.1:8081/socket');
    assert.equal(useAuthStore.getState().wsTicket, 'ticket-xyz');
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.endsWith('/world/join'));
    assert.equal(calls[0].init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
      character_id: 42,
      target_region: 'us-east-1',
    });
  });

  it('normalizes backend CharacterDto (character_id, display_name) on login and fetchCharacters', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) {
        return new Response(
          JSON.stringify({
            accessToken: 'acc-tok',
            refreshToken: 'ref-tok',
            accountId: 7,
            characters: [{ character_id: 101, display_name: 'Knight' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          characters: [{ character_id: 102, display_name: 'Mage' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const loginRes = await authService.login({ email: 'a@b.com', password: 'secret' });
    assert.equal(loginRes.characters[0].id, '101');
    assert.equal(loginRes.characters[0].name, 'Knight');
    assert.equal(useAuthStore.getState().accountId, '7');

    const fetched = await authService.fetchCharacters();
    assert.equal(fetched[0].id, '102');
    assert.equal(fetched[0].name, 'Mage');
  });

  it('apiClient.joinWorld returns raw WorldJoinResponse', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ ws_url: 'ws://localhost:8081/socket', ticket: 't1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const data = await apiClient.joinWorld(5);
    assert.deepEqual(data, { ws_url: 'ws://localhost:8081/socket', ticket: 't1' });
  });
});
