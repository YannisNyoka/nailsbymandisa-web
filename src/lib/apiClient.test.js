import { describe, it, expect, vi, beforeEach } from 'vitest';
import { apiClient, setAccessToken } from './apiClient.js';

function jsonResponse(body, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  );
}

describe('apiClient reference-data cache', () => {
  let fetchMock;
  beforeEach(() => {
    setAccessToken(null);
    fetchMock = vi.fn(() => jsonResponse({ services: [{ name: 'Gel' }] }));
    globalThis.fetch = fetchMock;
  });

  it('shares one request between pages asking for the same list', async () => {
    const [a, b] = await Promise.all([apiClient.get('/services'), apiClient.get('/services')]);
    await apiClient.get('/services');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
  });

  it('gives each caller its own copy', async () => {
    const first = await apiClient.get('/services');
    first.services.push({ name: 'Mutated' });
    const second = await apiClient.get('/services');
    expect(second.services).toHaveLength(1);
  });

  it('refetches after a write to the same resource', async () => {
    await apiClient.get('/services');
    await apiClient.patch('/services/abc', { name: 'Acrylic' });
    await apiClient.get('/services');
    // GET, PATCH, GET again
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('refetches after signing in or out', async () => {
    await apiClient.get('/staff');
    setAccessToken('token-1');
    await apiClient.get('/staff');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never caches a failed request', async () => {
    fetchMock.mockImplementationOnce(() => jsonResponse({ error: { message: 'down' } }, 503));
    await expect(apiClient.get('/settings')).rejects.toThrow('down');
    await apiClient.get('/settings');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not cache anything else', async () => {
    await apiClient.get('/appointments');
    await apiClient.get('/appointments');
    await apiClient.get('/services?category=gel');
    await apiClient.get('/services?category=gel');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
