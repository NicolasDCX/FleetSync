import { randomInt, randomUUID } from 'node:crypto';
import { signPayload } from '../lib/hmac.js';

/**
 * Joue le rôle du fournisseur de cartes carburant : envoie un webhook signé à l'API.
 * Usage : npm run simulate:webhook -- [immatriculation] [litres]
 */
const apiUrl = process.env.API_URL ?? 'http://localhost:3000';
const secret = process.env.FUEL_PROVIDER_WEBHOOK_SECRET;
if (!secret) {
  console.error('Définissez FUEL_PROVIDER_WEBHOOK_SECRET (même valeur que l’API).');
  process.exit(1);
}

const [plate = 'GH-482-KL', liters = '42.5'] = process.argv.slice(2);
const event = {
  id: `evt_${randomUUID()}`,
  type: 'transaction.created',
  data: {
    transaction_id: `CBC-${randomInt(300_000, 999_999)}`,
    plate,
    card_last4: '4821',
    occurred_at: new Date().toISOString(),
    liters: Number(liters),
    amount_eur: Math.round(Number(liters) * 1.72 * 100) / 100,
    product: 'diesel',
    station: 'Esso Yvetot',
  },
};
const body = JSON.stringify(event);

const response = await fetch(`${apiUrl}/webhooks/fuel-cards`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-carbucard-signature': signPayload(secret, body) },
  body,
});
console.log(response.status, await response.text());
