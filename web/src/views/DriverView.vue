<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import AsyncState from '../components/AsyncState.vue';
import IncidentForm from '../components/IncidentForm.vue';
import MileageForm from '../components/MileageForm.vue';
import StatusBadge from '../components/StatusBadge.vue';
import {
  CATEGORY_LABELS,
  dueLabel,
  dueTone,
  formatDate,
  formatDateTime,
  formatKm,
  FUEL_LABELS,
  INCIDENT_STATUS,
} from '../lib/format';
import { api, ensureSession, session } from '../lib/session';
import type { Incident } from '../lib/types';
import { useAsync } from '../lib/useAsync';

const me = computed(() => session.me);
const vehicle = computed(() => me.value?.vehicle ?? null);
const firstName = computed(() => me.value?.driver?.fullName.split(' ')[0] ?? '');

const incidents = useAsync(() => api.get<Incident[]>('/api/me/incidents'));
const flash = ref<string | null>(null);

// Sur téléphone, la confirmation en haut de page serait hors de vue : on y remonte.
async function confirm(message: string) {
  flash.value = message;
  await nextTick();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function onMileageSaved(km: number) {
  await confirm(`Relevé de ${formatKm(km)} enregistré. Merci !`);
  await ensureSession(true);
}

async function onIncidentSaved() {
  await confirm('Sinistre déclaré : votre gestionnaire de flotte est prévenu.');
  await incidents.reload();
}
</script>

<template>
  <header class="page-header">
    <div>
      <h1>Bonjour {{ firstName }}</h1>
      <p>{{ me?.driver?.clientName }}</p>
    </div>
  </header>

  <p v-if="flash" class="notice notice--success flash" role="status">
    <span>{{ flash }}</span>
    <button type="button" class="btn btn--ghost btn--small" @click="flash = null">OK</button>
  </p>

  <p v-if="!me?.driver" class="notice notice--danger">
    Aucun profil conducteur n’est associé à votre compte : contactez votre gestionnaire de flotte.
  </p>
  <p v-else-if="!vehicle" class="notice notice--info">
    Aucun véhicule ne vous est attribué pour le moment : contactez votre gestionnaire de flotte.
  </p>

  <div v-if="vehicle" class="stack">
    <section class="card vehicle">
      <span class="plate plate--big">{{ vehicle.plate }}</span>
      <h2>{{ vehicle.make }} {{ vehicle.model }}</h2>
      <p class="muted">{{ FUEL_LABELS[vehicle.fuelType] }} · {{ formatKm(vehicle.odometerKm) }}</p>
      <div class="due">
        <span>Prochaine échéance</span>
        <StatusBadge :label="dueLabel(vehicle.daysUntilDue)" :tone="dueTone(vehicle.daysUntilDue)" />
        <span v-if="vehicle.nextDueAt" class="small muted">{{ formatDate(vehicle.nextDueAt) }}</span>
      </div>
    </section>

    <section class="card">
      <div class="card__header">
        <h2>Relevé kilométrique</h2>
        <p>Une fois par semaine</p>
      </div>
      <MileageForm :current-km="vehicle.odometerKm" @saved="onMileageSaved" />
    </section>

    <section class="card">
      <div class="card__header"><h2>Déclarer un sinistre</h2></div>
      <IncidentForm @saved="onIncidentSaved" />
    </section>

    <section class="card">
      <div class="card__header"><h2>Mes déclarations</h2></div>
      <AsyncState
        :loading="incidents.loading.value"
        :error="incidents.error.value"
        :has-data="!!incidents.data.value"
        @retry="incidents.reload"
      >
        <p v-if="incidents.data.value?.length === 0" class="muted">Aucune déclaration.</p>
        <ul v-else class="mine">
          <li v-for="i in incidents.data.value" :key="i.id">
            <div>
              <strong>{{ i.category ? CATEGORY_LABELS[i.category] : 'En cours d’analyse' }}</strong>
              <div class="small muted">{{ formatDateTime(i.occurredAt) }}</div>
            </div>
            <StatusBadge :label="INCIDENT_STATUS[i.status].label" :tone="INCIDENT_STATUS[i.status].tone" />
          </li>
        </ul>
      </AsyncState>
    </section>
  </div>
</template>

<style scoped>
.flash {
  margin-bottom: 16px;
}

.vehicle {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  border-top: 4px solid var(--accent);
}

.vehicle p {
  margin: 0;
}

.plate--big {
  font-size: 1.25rem;
  padding: 4px 12px;
}

.due {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 6px;
  font-size: 0.9rem;
}

.mine {
  list-style: none;
  margin: 0;
  padding: 0;
}

.mine li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--line);
}

.mine li:last-child {
  border-bottom: none;
}
</style>
