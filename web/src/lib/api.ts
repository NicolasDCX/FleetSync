/** Erreur de l'API, avec le message lisible du format Problem Details (RFC 9457). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fieldErrors: { field?: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  /** Appelé quand l'API refuse le jeton (expiré ou révoqué) : on renvoie vers la connexion. */
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

type RequestOptions = Omit<RequestInit, 'body'> & { json?: unknown; query?: Record<string, unknown> };

export function createApiClient({ baseUrl, getToken, onUnauthorized, fetchImpl = fetch }: ApiClientOptions) {
  async function request<T>(path: string, { json, query, headers, ...init }: RequestOptions = {}): Promise<T> {
    const finalHeaders = new Headers(headers);
    finalHeaders.set('accept', 'application/json');
    const token = await getToken();
    if (token) finalHeaders.set('authorization', `Bearer ${token}`);
    if (json !== undefined) finalHeaders.set('content-type', 'application/json');

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}${toQueryString(query)}`, {
        ...init,
        headers: finalHeaders,
        body: json === undefined ? undefined : JSON.stringify(json),
      });
    } catch {
      throw new ApiError(0, 'Le serveur est injoignable. Vérifiez votre connexion puis réessayez.');
    }

    if (response.status === 401) {
      onUnauthorized?.();
      throw new ApiError(401, 'Votre session a expiré : reconnectez-vous.');
    }
    if (!response.ok) throw await toApiError(response);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  return {
    get: <T>(path: string, query?: Record<string, unknown>) => request<T>(path, { query }),
    post: <T>(path: string, json?: unknown) => request<T>(path, { method: 'POST', json }),
    patch: <T>(path: string, json: unknown) => request<T>(path, { method: 'PATCH', json }),
    delete: (path: string) => request<void>(path, { method: 'DELETE' }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** Les paramètres vides sont omis : un filtre non renseigné n'apparaît pas dans l'URL. */
export function toQueryString(query?: Record<string, unknown>): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

async function toApiError(response: Response): Promise<ApiError> {
  const isJson = response.headers.get('content-type')?.includes('json');
  const problem = isJson
    ? ((await response.json().catch(() => null)) as {
        title?: string;
        detail?: string;
        errors?: { field?: string; message: string }[];
      } | null)
    : null;
  const fallback =
    response.status === 403
      ? 'Vous n’avez pas les droits nécessaires.'
      : response.status >= 500
        ? 'Le serveur a rencontré une erreur. Réessayez dans un instant.'
        : `Erreur ${response.status}`;
  return new ApiError(response.status, problem?.detail ?? problem?.title ?? fallback, problem?.errors ?? []);
}
