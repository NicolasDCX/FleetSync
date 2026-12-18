<script setup lang="ts">
import { nextTick, reactive, ref } from 'vue';
import AsyncState from '../components/AsyncState.vue';
import StatusBadge from '../components/StatusBadge.vue';
import { EVENT_LABELS, formatDateTime } from '../lib/format';
import { api } from '../lib/session';
import type { WebhookDelivery, WebhookSubscription } from '../lib/types';
import { useAsync } from '../lib/useAsync';

const subscriptions = useAsync(() =>
  api.get<{ eventTypes: string[]; items: WebhookSubscription[] }>('/api/webhook-subscriptions'),
);
const deliveries = useAsync(() => api.get<WebhookDelivery[]>('/api/webhook-deliveries', { limit: 30 }));

const form = reactive({ url: '', description: '', eventTypes: [] as string[] });
const formError = ref<string | null>(null);
/** Le secret n'est montré qu'une fois, juste après la création. */
const createdSecret = ref<{ url: string; secret: string } | null>(null);

async function create() {
  formError.value = null;
  try {
    const created = await api.post<WebhookSubscription & { secret: string }>('/api/webhook-subscriptions', {
      url: form.url.trim(),
      eventTypes: form.eventTypes,
      description: form.description.trim() || undefined,
    });
    createdSecret.value = { url: created.url, secret: created.secret };
    Object.assign(form, { url: '', description: '', eventTypes: [] });
    // Le secret n'est montré qu'une fois : on l'amène à l'écran pour qu'il ne passe pas inaperçu.
    await nextTick();
    document.querySelector('.secret')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await subscriptions.reload();
  } catch (err) {
    formError.value = err instanceof Error ? err.message : String(err);
  }
}

async function ping(subscription: WebhookSubscription) {
  await api.post(`/api/webhook-subscriptions/${subscription.id}/ping`);
  await deliveries.reload();
}

async function remove(subscription: WebhookSubscription) {
  if (!window.confirm(`Supprimer l’abonnement vers ${subscription.url} ? Ce système ne recevra plus d’événements.`)) return;
  await api.delete(`/api/webhook-subscriptions/${subscription.id}`);
  await subscriptions.reload();
}

const DELIVERY_TONES = { delivered: 'success', failed: 'danger', pending: 'info' } as const;
const DELIVERY_LABELS = { delivered: 'Livré', failed: 'Échec', pending: 'En attente' };
</script>

<template>
  <header class="page-header">
    <div>
      <h1>Intégrations</h1>
      <p>
        Les outils de vos clients (ERP, comptabilité, messagerie) reçoivent les événements de FleetSync par webhook, signés
        HMAC-SHA256.
      </p>
    </div>
  </header>

  <div class="grid grid--two">
    <section class="card">
      <div class="card__header"><h2>Nouvel abonnement</h2></div>
      <div v-if="createdSecret" class="notice notice--success secret" role="status">
        <div>
          <strong>Abonnement créé.</strong> Copiez ce secret dans le système destinataire : il ne sera plus affiché.
          <code>{{ createdSecret.secret }}</code>
        </div>
        <button type="button" class="btn btn--ghost btn--small" @click="createdSecret = null">J’ai copié</button>
      </div>
      <form class="stack" @submit.prevent="create">
        <div class="field">
          <label for="hook-url">URL du destinataire</label>
          <input id="hook-url" v-model="form.url" type="url" required placeholder="https://erp.client.fr/webhooks/fleetsync" />
        </div>
        <div class="field">
          <label for="hook-description">Description</label>
          <input id="hook-description" v-model="form.description" maxlength="200" placeholder="ERP de Transports Martin" />
        </div>
        <fieldset class="field events">
          <legend class="label">Événements</legend>
          <label v-for="type in subscriptions.data.value?.eventTypes ?? []" :key="type" class="checkbox">
            <input v-model="form.eventTypes" type="checkbox" :value="type" />
            {{ EVENT_LABELS[type] ?? type }} <code class="small muted">{{ type }}</code>
          </label>
        </fieldset>
        <p v-if="formError" class="field__error" role="alert">{{ formError }}</p>
        <div>
          <button type="submit" class="btn" :disabled="!form.url || form.eventTypes.length === 0">Créer l’abonnement</button>
        </div>
      </form>
    </section>

    <section class="card card--flush">
      <div class="card__header"><h2>Abonnements</h2></div>
      <div class="pad">
        <AsyncState
          :loading="subscriptions.loading.value"
          :error="subscriptions.error.value"
          :has-data="!!subscriptions.data.value"
          @retry="subscriptions.reload"
        >
          <p v-if="subscriptions.data.value?.items.length === 0" class="empty">Aucun abonnement pour l’instant.</p>
          <ul v-else class="subs">
            <li v-for="s in subscriptions.data.value?.items" :key="s.id">
              <div>
                <strong class="url">{{ s.url }}</strong>
                <div class="small muted">{{ s.description ?? 'Sans description' }}</div>
                <div class="small">{{ s.eventTypes.map((t) => EVENT_LABELS[t] ?? t).join(', ') }}</div>
                <StatusBadge v-if="s.failedDeliveries" :label="`${s.failedDeliveries} échec(s) de livraison`" tone="danger" />
              </div>
              <div class="actions">
                <button type="button" class="btn btn--ghost btn--small" @click="ping(s)">Tester</button>
                <button type="button" class="btn btn--danger btn--small" @click="remove(s)">Supprimer</button>
              </div>
            </li>
          </ul>
        </AsyncState>
      </div>
    </section>
  </div>

  <section class="card card--flush deliveries">
    <div class="card__header">
      <h2>Dernières livraisons</h2>
      <button type="button" class="btn btn--ghost btn--small" @click="deliveries.reload">Actualiser</button>
    </div>
    <div class="pad">
      <AsyncState
        :loading="deliveries.loading.value"
        :error="deliveries.error.value"
        :has-data="!!deliveries.data.value"
        @retry="deliveries.reload"
      >
        <p v-if="deliveries.data.value?.length === 0" class="empty">Aucune livraison.</p>
        <div v-else class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Événement</th>
                <th>Destinataire</th>
                <th>Statut</th>
                <th class="num">Tentatives</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="d in deliveries.data.value" :key="d.id">
                <td>{{ formatDateTime(d.createdAt) }}</td>
                <td>{{ EVENT_LABELS[d.eventType] ?? d.eventType }}</td>
                <td class="url small">{{ d.url }}</td>
                <td>
                  <StatusBadge :label="DELIVERY_LABELS[d.status]" :tone="DELIVERY_TONES[d.status]" />
                  <div v-if="d.lastError" class="small muted">{{ d.lastError }}</div>
                </td>
                <td class="num">{{ d.attempts }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </AsyncState>
    </div>
  </section>
</template>

<style scoped>
.pad > .notice,
.pad > [aria-busy] {
  margin: 0 20px 16px;
}

.deliveries {
  margin-top: 16px;
}

.events {
  border: none;
  padding: 0;
  margin: 0;
}

.events .checkbox {
  font-weight: 400;
}

.secret {
  margin-bottom: 16px;
  align-items: flex-start;
}

.secret code {
  display: block;
  margin-top: 8px;
  padding: 8px;
  background: #fff;
  border-radius: 6px;
  word-break: break-all;
  color: var(--ink);
}

.subs {
  list-style: none;
  margin: 0;
  padding: 0;
}

.subs li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 20px;
  border-top: 1px solid var(--line);
}

.subs li > div:first-child {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  align-items: flex-start;
}

.url {
  word-break: break-all;
}

.actions {
  display: flex;
  gap: 8px;
  align-items: flex-start;
}
</style>
