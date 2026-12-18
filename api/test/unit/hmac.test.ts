import { describe, expect, it } from 'vitest';
import { signPayload, verifySignature } from '../../src/lib/hmac.js';

const SECRET = 'un-secret-partage-suffisamment-long';
const body = Buffer.from('{"id":"evt_1","type":"transaction.created"}');
const now = 1_800_000_000;

describe('signature HMAC des webhooks', () => {
  it('accepte une signature valide', () => {
    const header = signPayload(SECRET, body, now);
    expect(verifySignature(header, body, SECRET, { nowSec: now + 10 })).toBe(true);
  });

  it('refuse un corps modifié après signature', () => {
    const header = signPayload(SECRET, body, now);
    const tampered = Buffer.from(body.toString().replace('evt_1', 'evt_2'));
    expect(verifySignature(header, tampered, SECRET, { nowSec: now })).toBe(false);
  });

  it('refuse un autre secret', () => {
    expect(verifySignature(signPayload('autre-secret-de-test', body, now), body, SECRET, { nowSec: now })).toBe(false);
  });

  it('refuse un message trop ancien (rejeu)', () => {
    const header = signPayload(SECRET, body, now);
    expect(verifySignature(header, body, SECRET, { nowSec: now + 301 })).toBe(false);
  });

  it.each([undefined, '', 'v1=abc', 't=abc,v1=00', `t=${now}`, `t=${now},v1=${'z'.repeat(64)}`])(
    'refuse un en-tête mal formé : %s',
    (header) => {
      expect(verifySignature(header, body, SECRET, { nowSec: now })).toBe(false);
    },
  );
});
