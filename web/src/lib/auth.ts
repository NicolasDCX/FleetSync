import { UserManager } from 'oidc-client-ts';

export const oidcConfig = {
  authority: import.meta.env.VITE_OIDC_AUTHORITY || 'http://localhost:8080/realms/fleetsync',
  clientId: import.meta.env.VITE_OIDC_CLIENT_ID || 'fleetsync-web',
};

/**
 * Connexion OpenID Connect : flux « authorization code » avec PKCE (client public, aucun secret côté navigateur).
 * Le jeton d'accès est renouvelé en arrière-plan et gardé en sessionStorage (effacé à la fermeture de l'onglet).
 */
export const userManager = new UserManager({
  authority: oidcConfig.authority,
  client_id: oidcConfig.clientId,
  redirect_uri: `${window.location.origin}/auth/callback`,
  post_logout_redirect_uri: `${window.location.origin}/connexion`,
  response_type: 'code',
  scope: 'openid profile email',
  automaticSilentRenew: true,
});

export async function getAccessToken(): Promise<string | null> {
  const user = await userManager.getUser();
  return user && !user.expired ? user.access_token : null;
}

export function login(redirect = '/') {
  return userManager.signinRedirect({ state: { redirect } });
}

/** Termine la connexion au retour du fournisseur et renvoie la page demandée au départ. */
export async function completeLogin(): Promise<string> {
  const user = await userManager.signinRedirectCallback();
  const state = user.state as { redirect?: string } | undefined;
  // Seul un chemin interne est accepté, pour ne jamais rediriger vers un autre site.
  return state?.redirect?.startsWith('/') && !state.redirect.startsWith('//') ? state.redirect : '/';
}

export async function logout() {
  await userManager.signoutRedirect();
}
