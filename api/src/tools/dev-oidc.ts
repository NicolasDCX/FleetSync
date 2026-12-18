/**
 * Fournisseur OpenID Connect de DÉVELOPPEMENT, pour faire tourner FleetSync sans Docker ni Keycloak.
 * Il imite les adresses de Keycloak (realm « fleetsync ») et implémente juste ce qu'il faut :
 * découverte, clés publiques (JWKS), authorization code + PKCE (S256), client credentials et déconnexion.
 * À la place d'un formulaire de mot de passe, il propose de choisir un des comptes de démonstration.
 * Ne jamais l'utiliser ailleurs qu'en local : il n'authentifie personne.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { DEMO_DRIVER_SUBJECT } from '../db/seed.js';

const REALM_PATH = '/realms/fleetsync';
const TOKEN_LIFETIME_S = 3600;
const ALLOWED_REDIRECT_ORIGINS = ['http://localhost:5173', 'http://localhost:8081'];
const DATA_CLIENT = { id: 'fleetsync-data', secret: 'fleetsync-data-dev-secret' };

const DEMO_USERS = [
  {
    sub: '5b0e8f4a-1c2d-4e3f-9a8b-7c6d5e4f3a21',
    username: 'manager@demo.fr',
    name: 'Claire Dubois',
    roles: ['fleet_manager'],
    label: 'Gestionnaire de flotte',
  },
  {
    sub: DEMO_DRIVER_SUBJECT,
    username: 'chauffeur@demo.fr',
    name: 'Camille Martin',
    roles: ['driver'],
    label: 'Conducteur (GH-482-KL)',
  },
];

interface PendingCode {
  sub: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  nonce?: string;
  expiresAt: number;
}

export async function startDevOidcProvider({ port = 8080, audience = 'fleetsync-api' } = {}) {
  const issuer = `http://localhost:${port}${REALM_PATH}`;
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'dev-key', alg: 'RS256', use: 'sig' }] };
  const codes = new Map<string, PendingCode>();

  const sign = (claims: Record<string, unknown>, sub: string, aud: string | string[], key: CryptoKey) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'dev-key', typ: 'JWT' })
      .setIssuer(issuer)
      .setSubject(sub)
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime(`${TOKEN_LIFETIME_S}s`)
      .setJti(randomUUID())
      .sign(key);

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', issuer);
    const path = url.pathname.replace(REALM_PATH, '');
    // Le front (autre origine) lit la découverte, les clés et le jeton depuis le navigateur.
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type, authorization');
    if (req.method === 'OPTIONS') return send(res, 204);

    if (path === '/.well-known/openid-configuration') {
      return json(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
        token_endpoint: `${issuer}/protocol/openid-connect/token`,
        jwks_uri: `${issuer}/protocol/openid-connect/certs`,
        end_session_endpoint: `${issuer}/protocol/openid-connect/logout`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'client_credentials'],
        code_challenge_methods_supported: ['S256'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        scopes_supported: ['openid', 'profile', 'email'],
      });
    }
    if (path === '/protocol/openid-connect/certs') return json(res, 200, jwks);

    if (path === '/protocol/openid-connect/auth' && req.method === 'GET') {
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      if (!isAllowedRedirect(redirectUri)) return send(res, 400, 'redirect_uri non autorisée');
      if (url.searchParams.get('code_challenge_method') !== 'S256' || !url.searchParams.get('code_challenge')) {
        return send(res, 400, 'PKCE (S256) obligatoire');
      }
      // Renouvellement silencieux (iframe, prompt=none) : pas d'interaction possible.
      if (url.searchParams.get('prompt') === 'none') {
        return redirect(res, withParams(redirectUri, { error: 'login_required', state: url.searchParams.get('state') }));
      }
      const chosen = url.searchParams.get('login_as');
      const user = DEMO_USERS.find((u) => u.username === chosen);
      if (!user) return html(res, chooserPage(url));
      const code = randomBytes(24).toString('base64url');
      codes.set(code, {
        sub: user.sub,
        clientId: url.searchParams.get('client_id') ?? '',
        redirectUri,
        codeChallenge: url.searchParams.get('code_challenge')!,
        nonce: url.searchParams.get('nonce') ?? undefined,
        expiresAt: Date.now() + 60_000,
      });
      return redirect(res, withParams(redirectUri, { code, state: url.searchParams.get('state') }));
    }

    if (path === '/protocol/openid-connect/token' && req.method === 'POST') {
      const form = new URLSearchParams(await readBody(req));
      const grant = form.get('grant_type');

      if (grant === 'authorization_code') {
        const pending = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (!pending || pending.expiresAt < Date.now() || pending.redirectUri !== form.get('redirect_uri')) {
          return json(res, 400, { error: 'invalid_grant' });
        }
        if (challenge !== pending.codeChallenge) {
          return json(res, 400, { error: 'invalid_grant', error_description: 'code_verifier incorrect' });
        }
        const user = DEMO_USERS.find((u) => u.sub === pending.sub)!;
        const profile = { name: user.name, email: user.username, preferred_username: user.username };
        return json(res, 200, {
          token_type: 'Bearer',
          expires_in: TOKEN_LIFETIME_S,
          scope: 'openid profile email',
          access_token: await sign(
            { ...profile, azp: pending.clientId, realm_access: { roles: user.roles } },
            user.sub,
            audience,
            privateKey,
          ),
          id_token: await sign({ ...profile, nonce: pending.nonce }, user.sub, pending.clientId, privateKey),
        });
      }

      if (grant === 'client_credentials') {
        const [basicId, basicSecret] = basicCredentials(req);
        const clientId = form.get('client_id') ?? basicId;
        const secret = form.get('client_secret') ?? basicSecret;
        if (clientId !== DATA_CLIENT.id || secret !== DATA_CLIENT.secret) {
          return json(res, 401, { error: 'invalid_client' });
        }
        return json(res, 200, {
          token_type: 'Bearer',
          expires_in: TOKEN_LIFETIME_S,
          access_token: await sign(
            { azp: clientId, preferred_username: `service-account-${clientId}`, realm_access: { roles: ['integration'] } },
            `service-account-${clientId}`,
            audience,
            privateKey,
          ),
        });
      }
      return json(res, 400, { error: 'unsupported_grant_type' });
    }

    if (path === '/protocol/openid-connect/logout') {
      const target = url.searchParams.get('post_logout_redirect_uri');
      return target && isAllowedRedirect(target) ? redirect(res, target) : html(res, '<p>Déconnecté.</p>');
    }
    return send(res, 404, 'Introuvable');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => send(res, 500, err instanceof Error ? err.message : 'Erreur'));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { issuer, jwksUrl: `${issuer}/protocol/openid-connect/certs`, close: () => server.close() };
}

function isAllowedRedirect(uri: string): boolean {
  try {
    return ALLOWED_REDIRECT_ORIGINS.includes(new URL(uri).origin);
  } catch {
    return false;
  }
}

function withParams(base: string, params: Record<string, string | null>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) if (value !== null) url.searchParams.set(key, value);
  return url.toString();
}

function basicCredentials(req: IncomingMessage): [string | null, string | null] {
  const header = req.headers.authorization;
  if (!header?.startsWith('Basic ')) return [null, null];
  const [id, secret] = Buffer.from(header.slice(6), 'base64').toString().split(':');
  return [decodeURIComponent(id ?? ''), decodeURIComponent(secret ?? '')];
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, text = '') {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
}

function html(res: ServerResponse, body: string) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
}

function redirect(res: ServerResponse, location: string) {
  res.writeHead(302, { location }).end();
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function chooserPage(url: URL): string {
  const links = DEMO_USERS.map((user) => {
    const target = new URL(url);
    target.searchParams.set('login_as', user.username);
    return `<a href="${escapeHtml(target.pathname + target.search)}"><strong>${escapeHtml(user.name)}</strong>
      <span>${escapeHtml(user.label)} · ${escapeHtml(user.username)}</span></a>`;
  }).join('');
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <title>Connexion · FleetSync (développement)</title>
  <style>
    body{font-family:'Segoe UI',system-ui,sans-serif;background:#0f3d4c;margin:0;min-height:100vh;display:grid;place-items:center;color:#17232b}
    main{background:#fff;border-radius:12px;padding:32px;width:min(420px,90vw);box-shadow:0 10px 40px rgb(0 0 0/25%)}
    h1{font-size:1.3rem;margin:0 0 4px}p{color:#5b6b75;margin:0 0 20px;font-size:.9rem}
    a{display:flex;flex-direction:column;gap:2px;padding:14px 16px;border:1px solid #dde4e8;border-radius:8px;
      text-decoration:none;color:inherit;margin-bottom:10px}a:hover{border-color:#2bb3a3;background:#f3faf9}
    span{font-size:.85rem;color:#5b6b75}
  </style></head><body><main>
  <h1>Choisir un compte de démonstration</h1>
  <p>Fournisseur OpenID Connect de développement (à la place de Keycloak).</p>${links}
  </main></body></html>`;
}
