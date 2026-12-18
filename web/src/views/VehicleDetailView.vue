<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import AsyncState from '../components/AsyncState.vue';
import StatusBadge from '../components/StatusBadge.vue';
import {
  ALERT_LABELS,
  ANOMALY_LABELS,
  describeAnomalyDetails,
  dueLabel,
  dueTone,
  formatDate,
  formatDateTime,
  formatEuros,
  formatKm,
  formatLiters,
  FUEL_LABELS,
  VEHICLE_STATUS,
} from '../lib/format';
import { api } from '../lib/session';
import type { VehicleDetail, VehicleStatus } from '../lib/types';
import { useAsync } from '../lib/useAsync';

const props = defineProps<{ id: string }>();

const { data, error, loading, reload } = useAsync(
  () => api.get<VehicleDetail>(`/api/vehicles/${props.id}`),
  [() => props.id],
);
const drivers = useAsync(() =>
  api.get<{ id: string; fullName: string; clientId: string; vehiclePlate: string | null }[]>('/api/drivers'),
);

// Formulaire de gestion : prérempli avec la fiche, envoyé en PATCH (seuls les champs modifiés).
const form = reactive({ status: 'active' as VehicleStatus, nextServiceAt: '', nextInspectionAt: '', assignedDriverId: '' });
watch(data, (v) => {
  if (!v) return;
  Object.assign(form, {
    status: v.status,
    nextServiceAt: v.nextServiceAt ?? '',
    nextInspectionAt: v.nextInspectionAt ?? '',
    assignedDriverId: v.assignedDriverId ?? '',
  });
});

const changes = computed(() => {
  const v = data.value;
  if (!v) return {};
  const patch: Record<string, string | null> = {};
  if (form.status !== v.status) patch.status = form.status;
  if (form.nextServiceAt !== (v.nextServiceAt ?? '')) patch.nextServiceAt = form.nextServiceAt || null;
  if (form.nextInspectionAt !== (v.nextInspectionAt ?? '')) patch.nextInspectionAt = form.nextInspectionAt || null;
  if (form.assignedDriverId !== (v.assignedDriverId ?? '')) patch.assignedDriverId = form.assignedDriverId || null;
  return patch;
});

const clientDrivers = computed(() => (drivers.data.value ?? []).filter((d) => d.clientId === data.value?.clientId));

const saving = ref(false);
const saveMessage = ref<{ tone: 'success' | 'danger'; text: string } | null>(null);

async function save() {
  saving.value = true;
  saveMessage.value = null;
  try {
    data.value = await api.patch<VehicleDetail>(`/api/vehicles/${props.id}`, changes.value);
    saveMessage.value = { tone: 'success', text: 'Modifications enregistrées.' };
  } catch (err) {
    saveMessage.value = { tone: 'danger', text: err instanceof Error ? err.message : String(err) };
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <RouterLink to="/vehicules" class="back small">← Tous les véhicules</RouterLink>
  <AsyncState :loading="loading" :error="error" :has-data="!!data" :lines="10" @retry="reload">
    <template v-if="data">
      <header class="page-header">
        <div>
          <h1><span class="plate plate--big">{{ data.plate }}</span> {{ data.make }} {{ data.model }}</h1>
          <p>{{ data.clientName }} · {{ FUEL_LABELS[data.fuelType] }} · {{ formatKm(data.odometerKm) }}</p>
        </div>
        <StatusBadge :label="VEHICLE_STATUS[data.status].label" :tone="VEHICLE_STATUS[data.status].tone" />
      </header>

      <div class="grid grid--two">
        <div class="stack">
          <section class="card">
            <div class="card__header"><h2>Gestion</h2></div>
            <form class="stack" @submit.prevent="save">
              <div class="field">
                <label for="status">Statut</label>
                <select id="status" v-model="form.status">
                  <option v-for="(s, key) in VEHICLE_STATUS" :key="key" :value="key">{{ s.label }}</option>
                </select>
              </div>
              <div class="field">
                <label for="driver">Conducteur attribué</label>
                <select id="driver" v-model="form.assignedDriverId">
                  <option value="">Aucun</option>
                  <option v-for="d in clientDrivers" :key="d.id" :value="d.id">
                    {{ d.fullName }}{{ d.vehiclePlate && d.vehiclePlate !== data.plate ? ` (a déjà ${d.vehiclePlate})` : '' }}
                  </option>
                </select>
              </div>
              <div class="dates">
                <div class="field">
                  <label for="service">Prochain entretien</label>
                  <input id="service" v-model="form.nextServiceAt" type="date" />
                </div>
                <div class="field">
                  <label for="inspection">Prochain contrôle technique</label>
                  <input id="inspection" v-model="form.nextInspectionAt" type="date" />
                </div>
              </div>
              <p v-if="saveMessage" class="notice" :class="`notice--${saveMessage.tone}`" role="status">
                {{ saveMessage.text }}
              </p>
              <div>
                <button type="submit" class="btn" :disabled="saving || Object.keys(changes).length === 0">
                  {{ saving ? 'Enregistrement…' : 'Enregistrer' }}
                </button>
              </div>
            </form>
          </section>

          <section class="card">
            <div class="card__header"><h2>À surveiller</h2></div>
            <p v-if="!data.openAlerts.length && !data.openAnomalies.length" class="muted">Rien à signaler.</p>
            <ul class="watch-list">
              <li v-for="a in data.openAlerts" :key="`alert-${a.id}`">
                <StatusBadge :label="ALERT_LABELS[a.kind]" tone="warning" />
                {{ formatDate(a.dueDate) }}
              </li>
              <li v-for="a in data.openAnomalies" :key="`anomaly-${a.id}`">
                <StatusBadge :label="ANOMALY_LABELS[a.kind].label" tone="danger" />
                <span class="small">{{ describeAnomalyDetails(a.details) }}</span>
              </li>
            </ul>
            <dl class="dl small">
              <dt>Entretien</dt>
              <dd>{{ formatDate(data.nextServiceAt) }}</dd>
              <dt>Contrôle technique</dt>
              <dd>{{ formatDate(data.nextInspectionAt) }}</dd>
              <dt>Prochaine échéance</dt>
              <dd><StatusBadge :label="dueLabel(data.daysUntilDue)" :tone="dueTone(data.daysUntilDue)" /></dd>
              <dt>Réservoir</dt>
              <dd>{{ data.tankCapacityL ? formatLiters(data.tankCapacityL) : '—' }}</dd>
            </dl>
          </section>
        </div>

        <div class="stack">
          <section class="card card--flush">
            <div class="card__header"><h2>Derniers pleins</h2></div>
            <p v-if="!data.fuelTransactions.length" class="empty">Aucune transaction.</p>
            <div v-else class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Station</th>
                    <th class="num">Litres</th>
                    <th class="num">Montant</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="t in data.fuelTransactions" :key="t.id">
                    <td>{{ formatDateTime(t.occurredAt) }}</td>
                    <td>{{ t.station ?? '—' }}</td>
                    <td class="num">{{ formatLiters(t.liters) }}</td>
                    <td class="num">{{ formatEuros(t.amountEur) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="card card--flush">
            <div class="card__header"><h2>Relevés kilométriques</h2></div>
            <p v-if="!data.mileageReadings.length" class="empty">Aucun relevé.</p>
            <div v-else class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Saisi par</th>
                    <th class="num">Compteur</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in data.mileageReadings" :key="r.id">
                    <td>{{ formatDateTime(r.readAt) }}</td>
                    <td>{{ r.driverName ?? (r.source === 'import' ? 'Import' : 'Gestionnaire') }}</td>
                    <td class="num">{{ formatKm(r.readingKm) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </template>
  </AsyncState>
</template>

<style scoped>
.back {
  display: inline-block;
  margin-bottom: 12px;
  text-decoration: none;
}

.plate--big {
  font-size: 1.1rem;
  vertical-align: middle;
  margin-right: 6px;
}

.dates {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.watch-list {
  list-style: none;
  padding: 0;
  margin: 0 0 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.watch-list li {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}
</style>
