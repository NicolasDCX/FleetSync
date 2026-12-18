import { reactive } from 'vue';
import { createApiClient } from './api';
import { getAccessToken, login, userManager } from './auth';
import type { Me, Role } from './types';

export const session = reactive<{ me: Me | null }>({ me: null });

export const api = createApiClient({
  baseUrl: import.meta.env.VITE_API_URL ?? '',
  getToken: getAccessToken,
  onUnauthorized: () => {
    session.me = null;
    void userManager.removeUser().then(() => login(window.location.pathname + window.location.search));
  },
});

let pending: Promise<Me | null> | null = null;

/** Profil de l'utilisateur connecté (rôles, fiche conducteur), demandé une fois à l'API puis gardé. */
export function ensureSession(force = false): Promise<Me | null> {
  if (session.me && !force) return Promise.resolve(session.me);
  pending ??= (async () => {
    try {
      if (!(await getAccessToken())) return null;
      session.me = await api.get<Me>('/api/me');
      return session.me;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

export const hasRole = (role: Role) => session.me?.roles.includes(role) ?? false;

/** Page d'accueil selon le rôle : le tableau de bord pour un gestionnaire, l'espace conducteur sinon. */
export function homeFor(me: Me): string {
  if (me.roles.includes('fleet_manager')) return '/tableau-de-bord';
  if (me.roles.includes('driver')) return '/conducteur';
  return '/acces-refuse';
}
