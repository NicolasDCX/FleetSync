<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { RouterLink } from 'vue-router';
import AsyncState from '../components/AsyncState.vue';
import StatusBadge from '../components/StatusBadge.vue';
import {
  ANOMALY_LABELS,
  describeAnomalyDetails,
  formatDate,
  formatDateTime,
  formatEuros,
} from '../lib/format';
import { api } from '../lib/session';
import type { Anomaly, AnomalyKind } from '../lib/types';
import { useAsync } from '../lib/useAsync';

const kind = ref<AnomalyKind | ''>('');
const showResolved = ref(false);
const { data, error, loading, reload } = useAsync(
  () => api.get<Anomaly[]>('/api/anomalies', { open: !showResolved.value, kind: kind.value }),
  [kind, showResolved],
);

const countsByKind = computed(() => {
  const counts: Partial<Record<AnomalyKind, number>> = {};
  for (const a of data.value ?? []) counts[a.kind] = (counts[a.kind] ?? 0) + 1;
  return counts;
});

const resolving = ref<number | null>(null);
const note = ref('');
const resolveError = ref<string | null>(null);

async function startResolve(anomaly: Anomaly) {
  resolving.value = anomaly.id;
  note.value = '';
  resolveError.value = null;
  // Le champ de note prend le focus : on peut écrire tout de suite (et valider avec Entrée).
  await nextTick();
  document.getElementById(`note-${anomaly.id}`)?.focus();
}

async function resolve(anomaly: Anomaly) {
  resolveError.value = null;
  try {
    await api.post(`/api/anomalies/${anomaly.id}/resolve`, { note: note.value.trim() });
    resolving.value = null;
    await reload();
  } catch (err) {
    resolveError.value = err instanceof Error ? err.message : String(err);
  }
}
</script>

<template>
  <header class="page-header">
    <div>
      <h1>Anomalies carburant</h1>
      <p>
        Détectées chaque mois par le rapprochement des transactions des cartes carburant avec le parc et les kilométrages.
      </p>
    </div>
  </header>

  <section class="card card--flush">
    <div class="toolbar">
      <label class="sr-only" for="anomaly-kind">Type d’anomalie</label>
      <select id="anomaly-kind" v-model="kind">
        <option value="">Tous les types</option>
        <option v-for="(k, key) in ANOMALY_LABELS" :key="key" :value="key">
          {{ k.label }}{{ countsByKind[key] && !kind ? ` (${countsByKind[key]})` : '' }}
        </option>
      </select>
      <label class="checkbox"><input v-model="showResolved" type="checkbox" /> Inclure les anomalies traitées</label>
    </div>

    <div class="body">
      <AsyncState :loading="loading" :error="error" :has-data="!!data" :lines="6" @retry="reload">
        <p v-if="data && data.length === 0" class="empty">Aucune anomalie à vérifier. 🎉</p>
        <ul v-else-if="data" class="anomalies">
          <li v-for="a in data" :key="a.id" class="anomaly">
            <div class="anomaly__main">
              <div class="anomaly__title">
                <StatusBadge :label="ANOMALY_LABELS[a.kind].label" :tone="a.resolvedAt ? 'neutral' : 'danger'" />
                <RouterLink v-if="a.vehicleId" :to="`/vehicules/${a.vehicleId}`" class="plate">{{ a.plate }}</RouterLink>
                <span v-else class="plate">{{ a.plate ?? '?' }}</span>
              </div>
              <p class="small">{{ ANOMALY_LABELS[a.kind].hint }}</p>
              <p class="small muted">
                <template v-if="a.transactionExternalId">
                  Transaction {{ a.transactionExternalId }} du {{ formatDateTime(a.transactionAt) }}
                  · {{ a.station ?? 'station inconnue' }} · {{ formatEuros(a.amountEur) }} ·
                </template>
                {{ describeAnomalyDetails(a.details) }}
              </p>
              <p v-if="a.resolvedAt" class="small resolved">
                Traitée le {{ formatDate(a.resolvedAt) }} : {{ a.resolutionNote }}
              </p>
            </div>

            <div v-if="!a.resolvedAt" class="anomaly__actions">
              <form v-if="resolving === a.id" class="resolve" @submit.prevent="resolve(a)">
                <label class="sr-only" :for="`note-${a.id}`">Note de vérification</label>
                <input
                  :id="`note-${a.id}`"
                  v-model="note"
                  placeholder="Ex. : plein d’un véhicule de remplacement"
                  minlength="3"
                  required
                />
                <button type="submit" class="btn btn--small" :disabled="note.trim().length < 3">Valider</button>
                <button type="button" class="btn btn--ghost btn--small" @click="resolving = null">Annuler</button>
                <p v-if="resolveError" class="field__error" role="alert">{{ resolveError }}</p>
              </form>
              <button v-else type="button" class="btn btn--ghost btn--small" @click="startResolve(a)">
                Marquer comme vérifiée
              </button>
            </div>
          </li>
        </ul>
      </AsyncState>
    </div>
  </section>
</template>

<style scoped>
.body > .notice,
.body > [aria-busy] {
  margin: 16px 20px;
}

.anomalies {
  list-style: none;
  margin: 0;
  padding: 0;
}

.anomaly {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--line);
  flex-wrap: wrap;
}

.anomaly:last-child {
  border-bottom: none;
}

.anomaly__main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1 1 420px;
}

.anomaly__main p {
  margin: 0;
}

.anomaly__title {
  display: flex;
  align-items: center;
  gap: 10px;
}

a.plate {
  color: inherit;
  text-decoration: none;
}

.resolved {
  color: var(--success);
}

.resolve {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}

.resolve input {
  min-width: 260px;
}
</style>
