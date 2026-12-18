<script setup lang="ts">
import { ref } from 'vue';
import AsyncState from '../components/AsyncState.vue';
import StatusBadge from '../components/StatusBadge.vue';
import {
  CATEGORY_LABELS,
  formatDateTime,
  INCIDENT_STATUS,
  SEVERITY,
  TRIAGE_SOURCE_LABELS,
} from '../lib/format';
import { api } from '../lib/session';
import type { Incident, IncidentCategory, IncidentStatus, Severity } from '../lib/types';
import { useAsync } from '../lib/useAsync';

const showClosed = ref(false);
const { data, error, loading, reload } = useAsync(
  () => api.get<Incident[]>('/api/incidents', { open: showClosed.value ? undefined : true }),
  [showClosed],
);

const expanded = ref<string | null>(null);
const rowError = ref<{ id: string; text: string } | null>(null);

/** Une correction du tri (catégorie, gravité) est enregistrée tout de suite et marquée « validée par un gestionnaire ». */
async function update(
  incident: Incident,
  patch: Partial<{ status: IncidentStatus; category: IncidentCategory; severity: Severity; vehicleImmobilized: boolean }>,
) {
  rowError.value = null;
  try {
    const updated = await api.patch<Incident>(`/api/incidents/${incident.id}`, patch);
    data.value = (data.value ?? []).map((i) => (i.id === updated.id ? updated : i));
  } catch (err) {
    rowError.value = { id: incident.id, text: err instanceof Error ? err.message : String(err) };
  }
}

const valueOf = (event: Event) => (event.target as HTMLSelectElement).value;
</script>

<template>
  <header class="page-header">
    <div>
      <h1>Sinistres</h1>
      <p>Déclarés par les conducteurs, triés automatiquement (IA, ou règles en secours), les plus graves d’abord.</p>
    </div>
    <label class="checkbox"><input v-model="showClosed" type="checkbox" /> Afficher les sinistres clos</label>
  </header>

  <AsyncState :loading="loading" :error="error" :has-data="!!data" :lines="6" @retry="reload">
    <p v-if="data && data.length === 0" class="card empty">Aucun sinistre en cours.</p>
    <ul v-else-if="data" class="incidents">
      <li v-for="incident in data" :key="incident.id" class="card incident">
        <div class="incident__head">
          <div class="incident__title">
            <span class="plate">{{ incident.vehiclePlate }}</span>
            <strong>{{ incident.category ? CATEGORY_LABELS[incident.category] : 'Tri en cours…' }}</strong>
            <StatusBadge
              v-if="incident.severity"
              :label="`Gravité ${SEVERITY[incident.severity].label.toLowerCase()}`"
              :tone="SEVERITY[incident.severity].tone"
            />
            <StatusBadge v-if="incident.vehicleImmobilized" label="Véhicule immobilisé" tone="danger" />
          </div>
          <StatusBadge :label="INCIDENT_STATUS[incident.status].label" :tone="INCIDENT_STATUS[incident.status].tone" />
        </div>

        <p class="incident__summary">{{ incident.summary ?? incident.description }}</p>
        <p class="small muted">
          {{ incident.driverName ?? 'Conducteur inconnu' }} · {{ formatDateTime(incident.occurredAt) }}
          <template v-if="incident.triageSource"> · {{ TRIAGE_SOURCE_LABELS[incident.triageSource] }}</template>
        </p>

        <button
          type="button"
          class="btn btn--ghost btn--small"
          :aria-expanded="expanded === incident.id"
          @click="expanded = expanded === incident.id ? null : incident.id"
        >
          {{ expanded === incident.id ? 'Fermer' : 'Traiter' }}
        </button>

        <div v-if="expanded === incident.id" class="incident__edit">
          <blockquote class="small">{{ incident.description }}</blockquote>
          <div class="edit-grid">
            <div class="field">
              <label :for="`status-${incident.id}`">Statut</label>
              <select
                :id="`status-${incident.id}`"
                :value="incident.status"
                @change="update(incident, { status: valueOf($event) as IncidentStatus })"
              >
                <option v-for="(s, key) in INCIDENT_STATUS" :key="key" :value="key">{{ s.label }}</option>
              </select>
            </div>
            <div class="field">
              <label :for="`category-${incident.id}`">Catégorie</label>
              <select
                :id="`category-${incident.id}`"
                :value="incident.category ?? ''"
                @change="update(incident, { category: valueOf($event) as IncidentCategory })"
              >
                <option value="" disabled>—</option>
                <option v-for="(label, key) in CATEGORY_LABELS" :key="key" :value="key">{{ label }}</option>
              </select>
            </div>
            <div class="field">
              <label :for="`severity-${incident.id}`">Gravité</label>
              <select
                :id="`severity-${incident.id}`"
                :value="incident.severity ?? ''"
                @change="update(incident, { severity: valueOf($event) as Severity })"
              >
                <option value="" disabled>—</option>
                <option v-for="(s, key) in SEVERITY" :key="key" :value="key">{{ s.label }}</option>
              </select>
            </div>
            <label class="checkbox">
              <input
                type="checkbox"
                :checked="incident.vehicleImmobilized ?? false"
                @change="update(incident, { vehicleImmobilized: ($event.target as HTMLInputElement).checked })"
              />
              Véhicule immobilisé
            </label>
          </div>
          <p v-if="rowError?.id === incident.id" class="field__error" role="alert">{{ rowError.text }}</p>
        </div>
      </li>
    </ul>
  </AsyncState>
</template>

<style scoped>
.incidents {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.incident {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
}

.incident__head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  flex-wrap: wrap;
}

.incident__title {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.incident p {
  margin: 0;
}

.incident__summary {
  max-width: 80ch;
}

.incident__edit {
  width: 100%;
  border-top: 1px solid var(--line);
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

blockquote {
  margin: 0;
  padding: 10px 14px;
  background: var(--canvas);
  border-left: 3px solid var(--line);
  border-radius: 4px;
  white-space: pre-wrap;
}

.edit-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  align-items: end;
}
</style>
