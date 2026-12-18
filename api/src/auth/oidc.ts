import type { FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { forbidden, unauthorized } from '../lib/errors.js';

export const ROLES = ['fleet_manager', 'driver', 'integration'] as const;
export type Role = (typeof ROLES)[number];

/** Identité extraite d'un jeton d'accès validé. */
export interface Principal {
  subject: string;
  name?: string;
  email?: string;
  roles: Role[];
}

export type TokenVerifier = (token: string) => Promise<Principal>;

interface KeycloakClaims extends JWTPayload {
  name?: string;
  preferred_username?: string;
  email?: string;
  realm_access?: { roles?: string[] };
}

export function principalFromClaims(claims: KeycloakClaims): Principal {
  if (!claims.sub) throw new Error('Jeton sans claim "sub"');
  const roles = (claims.realm_access?.roles ?? []).filter((r): r is Role => (ROLES as readonly string[]).includes(r));
  return { subject: claims.sub, name: claims.name ?? claims.preferred_username, email: claims.email, roles };
}

/**
 * Vérifie un jeton d'accès OAuth2 émis par le fournisseur OpenID Connect (Keycloak) :
 * signature (clés publiques JWKS), émetteur, audience, expiration, puis extrait les rôles.
 */
export function createTokenVerifier(opts: { issuer: string; audience: string; keys: JWTVerifyGetKey }): TokenVerifier {
  return async (token) => {
    const { payload } = await jwtVerify<KeycloakClaims>(token, opts.keys, {
      issuer: opts.issuer,
      audience: opts.audience,
      algorithms: ['RS256'],
      clockTolerance: 5,
    });
    return principalFromClaims(payload);
  };
}

/** Clés publiques récupérées chez le fournisseur et mises en cache par jose (rotation gérée). */
export const remoteKeys = (jwksUrl: string) => createRemoteJWKSet(new URL(jwksUrl));

/**
 * Crée un hook `preHandler` qui exige un jeton valide portant au moins un des rôles demandés.
 * Usage : `{ preHandler: authorize('fleet_manager') }`.
 */
export function createAuthorize(verify: TokenVerifier) {
  return (...allowed: Role[]) =>
    async (request: FastifyRequest): Promise<void> => {
      const header = request.headers.authorization;
      const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : undefined;
      if (!token) throw unauthorized();

      let principal: Principal;
      try {
        principal = await verify(token);
      } catch (err) {
        request.log.info({ err: (err as Error).message }, 'Jeton refusé');
        throw unauthorized('Jeton d’accès invalide ou expiré.');
      }
      if (allowed.length > 0 && !principal.roles.some((r) => allowed.includes(r))) throw forbidden();
      request.principal = principal;
    };
}

declare module 'fastify' {
  interface FastifyRequest {
    principal?: Principal;
  }
}

/** Renvoie l'identité de la requête ; à n'appeler que derrière `authorize(...)`. */
export function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw unauthorized();
  return request.principal;
}
