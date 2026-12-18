import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signature des webhooks, entrants comme sortants, au format `t=<horodatage>,v1=<hmac>`.
 * Le HMAC-SHA256 porte sur `${t}.${corps brut}` : signer l'horodatage empêche de rejouer
 * un ancien message, et signer le corps brut évite toute ambiguïté de sérialisation JSON.
 */
export function signPayload(secret: string, body: string | Buffer, timestampSec = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac('sha256', secret).update(`${timestampSec}.`).update(body).digest('hex');
  return `t=${timestampSec},v1=${mac}`;
}

export interface VerifyOptions {
  /** Écart maximal accepté entre l'horodatage signé et l'heure du serveur. */
  toleranceSec?: number;
  nowSec?: number;
}

export function verifySignature(
  header: string | undefined,
  body: Buffer,
  secret: string,
  { toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000) }: VerifyOptions = {},
): boolean {
  if (!header) return false;
  const parts = new Map(
    header.split(',').map((part) => {
      const [key, ...rest] = part.trim().split('=');
      return [key, rest.join('=')] as const;
    }),
  );
  const timestamp = Number(parts.get('t'));
  const received = parts.get('v1');
  if (!Number.isInteger(timestamp) || !received || !/^[0-9a-f]{64}$/.test(received)) return false;
  if (Math.abs(nowSec - timestamp) > toleranceSec) return false;

  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest();
  // Comparaison à temps constant : ne révèle pas, par la durée de la réponse, combien de caractères sont justes.
  return timingSafeEqual(expected, Buffer.from(received, 'hex'));
}
