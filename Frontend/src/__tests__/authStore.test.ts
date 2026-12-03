import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useAuthStore } from '../store/authStore.ts';

describe('useAuthStore', () => {
  beforeEach(() => {
    useAuthStore.getState().logout();
  });

  it('stores and clears wsTicket and gameServerUrl', () => {
    useAuthStore.getState().setGameServerUrl('ws://127.0.0.1:8081/socket');
    useAuthStore.getState().setWsTicket('ticket-123');

    assert.equal(useAuthStore.getState().gameServerUrl, 'ws://127.0.0.1:8081/socket');
    assert.equal(useAuthStore.getState().wsTicket, 'ticket-123');

    useAuthStore.getState().logout();
    assert.equal(useAuthStore.getState().gameServerUrl, null);
    assert.equal(useAuthStore.getState().wsTicket, null);
    assert.equal(useAuthStore.getState().isAuthenticated, false);
  });

  it('setAuth sets tokens, accountId, characters, and isAuthenticated', () => {
    useAuthStore.getState().setAuth('acc', 'ref', '99', []);

    const state = useAuthStore.getState();
    assert.equal(state.accessToken, 'acc');
    assert.equal(state.refreshToken, 'ref');
    assert.equal(state.accountId, '99');
    assert.equal(state.isAuthenticated, true);
  });
});
