import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, toQueryString } from '../src/lib/api';

function jsonResponse(status: number, body: unknown, contentType = 'application/json') {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': contentType } });
}

function client(fetchImpl: typeof fetch, token: string | null = 'jeton-test', onUnauthorized = vi.fn()) {
  return { api: createApiClient({ baseUrl: 'http://api.test', getToken: async () => token, fetchImpl, onUnauthorized }), onUnauthorized };
}

describe('client de l’API', () => {
  it('ajoute le jeton OAuth2 et sérialise le corps en JSON', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(201, { id: 1 }));
    const { api } = client(fetchImpl);

    await expect(api.post('/api/me/mileage', { readingKm: 48_750 })).resolves.toEqual({ id: 1 });

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://api.test/api/me/mileage');
    const headers = init!.headers as Headers;
    expect(headers.get('authorization')).toBe('Bearer jeton-test');
    expect(headers.get('content-type')).toBe('application/json');
    expect(init!.body).toBe('{"readingKm":48750}');
  });

  it('n’envoie pas d’en-tête Authorization sans session', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, []));
    await client(fetchImpl, null).api.get('/api/vehicles');
    expect((fetchImpl.mock.calls[0]![1]!.headers as Headers).has('authorization')).toBe(false);
  });

  it('remonte le message Problem Details de l’API', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        422,
        { title: 'Requête invalide', detail: 'Le kilométrage ne peut pas être inférieur au dernier relevé (48000 km).' },
        'application/problem+json',
      ),
    );
    const error = await client(fetchImpl).api.post('/api/me/mileage', { readingKm: 1 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 422, message: expect.stringContaining('inférieur au dernier relevé') });
  });

  it('renvoie vers la connexion quand le jeton est refusé', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
    const { api, onUnauthorized } = client(fetchImpl);
    await expect(api.get('/api/me')).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('donne un message clair quand le serveur est injoignable', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(client(fetchImpl).api.get('/api/me')).rejects.toThrow('Le serveur est injoignable');
  });

  it('omet les filtres vides de l’URL', () => {
    expect(toQueryString({ search: '', status: 'active', page: 2, kind: undefined, open: false })).toBe(
      '?status=active&page=2&open=false',
    );
    expect(toQueryString({ search: '' })).toBe('');
  });
});
