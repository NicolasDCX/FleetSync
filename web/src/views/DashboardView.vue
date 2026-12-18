<script setup lang="ts">
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import AsyncState from '../components/AsyncState.vue';
import FuelChart from '../components/FuelChart.vue';
import KpiCard from '../components/KpiCard.vue';
import StatusBadge from '../components/StatusBadge.vue';
import { ALERT_LABELS, dueLabel, dueTone, formatDate, formatDateTime, formatEuros } from '../lib/format';
import { api } from '../lib/session';
import type { Dashboard } from '../lib/types';
import { useAsync } from '../lib/useAsync';

const { data, error, loading, reload } = useAsync(() => api.get<Dashboard>('/api/dashboard'));
const kpis = computed(() => data.value?.kpis);

const fuelTrend = computed(() => (kpis.value ? `Mois dernier : ${formatEuros(kpis.value.fuelCostLastMonth)}` : undefined));

const reminderMessage = ref<string | null>(null);
// Le calcul tourne chaque matin dans le worker ; ce bouton le lance tout de suite (file BullMQ).
async function runReminders() {
  try {
    await api.post('/api/jobs/daily-reminders');
    reminderMessage.value = 'Calcul lancé : les alertes et les webhooks « échéance à venir » partent en arrière-plan.';
    await reload();
  } catch (err) {
    reminderMessage.value = err instanceof Error ? err.message : String(err);
  }
}
</script>

<template>
  <header class="page-header">
    <div>
      <h1>Tableau de bord</h1>
      <p v-if="data">Mis à jour le {{ formatDateTime(data.generatedAt) }}</p>
    </div>
    <button type="button" class="btn btn--ghost" :disabled="loading" @click="reload">Actualiser</button>
  </header>

  <AsyncState :loading="loading" :error="error" :has-data="!!data" :lines="8" @retry="reload">
    <template v-if="data && kpis">
      <section class="grid grid--kpis" aria-label="Indicateurs">
        <KpiCard
          label="Véhicules en service"
          :value="kpis.activeVehicles"
          :hint="`dont ${kpis.inMaintenance} en atelier`"
          tone="success"
          to="/vehicules"
        />
        <KpiCard
          label="Échéances sous 30 jours"
          :value="kpis.dueWithin30Days"
          hint="entretiens et contrôles techniques"
          :tone="kpis.dueWithin30Days ? 'warning' : undefined"
          to="/vehicules?dueWithinDays=30&sort=echeance"
        />
        <KpiCard
          label="Sinistres ouverts"
          :value="kpis.openIncidents"
          :hint="kpis.severeIncidents ? `${kpis.severeIncidents} de gravité élevée` : 'aucun grave'"
          :tone="kpis.severeIncidents ? 'danger' : undefined"
          to="/sinistres"
        />
        <KpiCard
          label="Anomalies carburant"
          :value="kpis.openAnomalies"
          hint="à vérifier"
          :tone="kpis.openAnomalies ? 'warning' : undefined"
          to="/anomalies"
        />
        <KpiCard label="Carburant ce mois-ci" :value="formatEuros(kpis.fuelCostThisMonth)" :hint="fuelTrend" tone="info" />
      </section>

      <div class="grid grid--two">
        <section class="card">
          <div class="card__header">
            <h2>Dépense carburant</h2>
            <p>6 derniers mois</p>
          </div>
          <FuelChart :months="data.fuelByMonth" />
        </section>

        <section class="card card--flush">
          <div class="card__header">
            <h2>Prochaines échéances</h2>
            <button type="button" class="btn btn--ghost btn--small" @click="runReminders">Générer les rappels</button>
          </div>
          <p v-if="reminderMessage" class="notice notice--success upcoming__notice" role="status">{{ reminderMessage }}</p>
          <p v-if="data.upcoming.length === 0" class="empty">Aucune échéance dans les 30 prochains jours.</p>
          <div v-else class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Véhicule</th>
                  <th>Échéance</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in data.upcoming" :key="`${item.vehicleId}-${item.kind}`">
                  <td>
                    <RouterLink :to="`/vehicules/${item.vehicleId}`" class="plate">{{ item.plate }}</RouterLink>
                    <div class="small muted">{{ item.make }} {{ item.model }}</div>
                  </td>
                  <td>{{ ALERT_LABELS[item.kind] }}</td>
                  <td>
                    <StatusBadge :label="dueLabel(item.daysLeft)" :tone="dueTone(item.daysLeft)" />
                    <div class="small muted">{{ formatDate(item.dueDate) }}</div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </template>
  </AsyncState>
</template>

<style scoped>
.upcoming__notice {
  margin: 0 20px 12px;
}

a.plate {
  color: inherit;
  text-decoration: none;
}
</style>
