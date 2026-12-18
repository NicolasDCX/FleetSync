import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.url(),
  // Absent : file de jobs et cache en mémoire (développement sans Docker).
  REDIS_URL: z.url().optional(),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  // Émetteur attendu dans les jetons (claim "iss") et audience de l'API (claim "aud").
  OIDC_ISSUER: z.url(),
  OIDC_AUDIENCE: z.string().default('fleetsync-api'),
  // URL des clés publiques ; dans Docker, l'API les lit par le réseau interne.
  OIDC_JWKS_URL: z.url().optional(),
  // Secret partagé avec le fournisseur de cartes carburant pour signer ses webhooks.
  FUEL_PROVIDER_WEBHOOK_SECRET: z.string().min(16),
  ANTHROPIC_API_KEY: z.string().optional(),
  // "on" / "off" pour forcer ; par défaut, l'IA est active si une clé API est fournie.
  AI_TRIAGE: z.enum(['on', 'off']).optional(),
  AI_TRIAGE_MODEL: z.string().default('claude-opus-5-5'),
});

export type Config = z.infer<typeof EnvSchema> & { aiTriageEnabled: boolean; jwksUrl: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')} : ${i.message}`).join('\n');
    throw new Error(`Configuration invalide :\n${details}`);
  }
  const c = parsed.data;
  return {
    ...c,
    aiTriageEnabled: c.AI_TRIAGE === 'on' || (c.AI_TRIAGE !== 'off' && Boolean(c.ANTHROPIC_API_KEY)),
    jwksUrl: c.OIDC_JWKS_URL ?? `${c.OIDC_ISSUER}/protocol/openid-connect/certs`,
  };
}
