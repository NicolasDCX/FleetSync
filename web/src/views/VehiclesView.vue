<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AsyncState from '../components/AsyncState.vue';
import StatusBadge from '../components/StatusBadge.vue';
import { dueLabel, dueTone, formatDate, formatKm, FUEL_LABELS, VEHICLE_STATUS } from '../lib/format';
import { api } from '../lib/session';
import type { Page, Vehicle } from '../lib/types';
import { useAsync } from '../lib/useAsync';

const route = useRoute();
const router = useRouter();

// Les filtres vivent dans l'URL : une vue filtrée se partage par lien et survit à un rafraîchissement.
const query = computed(() => ({
  search: typeof route.query.search === 'string' ? route.query.search : '',
  status: typeof route.query.status === 'string' ? route.query.status : '',
  dueWithinDays: typeof route.query.dueWithinDays === 'string' ? route.query.dueWithinDays : '',
  sort: typeof route.query.sort === 'string' ? route.query.sort : 'immatriculation',
  page: Number(route.query.page ?? 1) || 1,
}));

const PAGE_SIZE = 15;
const { data, error, loading, reload } = useAsync(
  () => api.get<Page<Vehicle>>('/api/vehicles', { ...query.value, pageSize: PAGE_SIZE }),
  [query],
);

function setQuery(patch: Record<string, string | number | undefined>) {
  const next = { ...route.query, ...patch };
  for (const [key, value] of Object.entries(next)) if (value === '' || value === undefined) delete next[key];
  // Changer un filtre renvoie à la première page.
  if (!('page' in patch)) delete next.page;
  void router.replace({ query: next as Record<string, string> });
}

// Recherche : on attend la fin de la frappe avant d'interroger l'API.
const search = ref(query.value.search);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(search, (value) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => setQuery({ search: value.trim() }), 300);
});

const pageCount = computed(() => (data.value ? Math.max(1, Math.ceil(data.value.total / PAGE_SIZE)) : 1));
</script>

<template>
  <header class="page-header">
    <div>
      <h1>Véhicules</h1>
      <p>{{ data ? `${data.total} véhicule(s)` : 'Parc de vos clients' }}</p>
    </div>
  </header>

  <section class="card card--flush">
    <div class="toolbar" role="search">
      <label class="sr-only" for="vehicle-search">Rechercher</label>
      <input
        id="vehicle-search"
        v-model="search"
        class="input--search"
        type="search"
        placeholder="Immatriculation, modèle, conducteur…"
        autocomplete="off"
      />
      <label class="sr-only" for="vehicle-status">Statut</label>
      <select id="vehicle-status" :value="query.status" @change="setQuery({ status: ($event.target as HTMLSelectElement).value })">
        <option value="">Tous les statuts</option>
        <option v-for="(s, key) in VEHICLE_STATUS" :key="key" :value="key">{{ s.label }}</option>
      </select>
      <label class="sr-only" for="vehicle-due">Échéance</label>
      <select
        id="vehicle-due"
        :value="query.dueWithinDays"
        @change="setQuery({ dueWithinDays: ($event.target as HTMLSelectElement).value })"
      >
        <option value="">Toutes les échéances</option>
        <option value="0">Échues</option>
        <option value="30">Sous 30 jours</option>
        <option value="90">Sous 90 jours</option>
      </select>
      <label class="sr-only" for="vehicle-sort">Trier par</label>
      <select id="vehicle-sort" :value="query.sort" @change="setQuery({ sort: ($event.target as HTMLSelectElement).value })">
        <option value="immatriculation">Tri : immatriculation</option>
        <option value="echeance">Tri : échéance la plus proche</option>
        <option value="kilometrage">Tri : kilométrage</option>
      </select>
    </div>

    <div class="table-body">
      <AsyncState :loading="loading" :error="error" :has-data="!!data" :lines="8" @retry="reload">
        <p v-if="data && data.items.length === 0" class="empty">Aucun véhicule ne correspond à ces critères.</p>
        <div v-else-if="data" class="table-wrap" :class="{ refreshing: loading }">
          <table>
            <thead>
              <tr>
                <th>Immatriculation</th>
                <th>Véhicule</th>
                <th>Conducteur</th>
                <th class="num">Kilométrage</th>
                <th>Prochaine échéance</th>
                <th>Statut</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="v in data.items"
                :key="v.id"
                class="clickable"
                tabindex="0"
                @click="router.push(`/vehicules/${v.id}`)"
                @keydown.enter="router.push(`/vehicules/${v.id}`)"
              >
                <td><span class="plate">{{ v.plate }}</span></td>
                <td>
                  {{ v.make }} {{ v.model }}
                  <div class="small muted">{{ FUEL_LABELS[v.fuelType] }} · {{ v.clientName }}</div>
                </td>
                <td>{{ v.driverName ?? '—' }}</td>
                <td class="num">{{ formatKm(v.odometerKm) }}</td>
                <td>
                  <StatusBadge :label="dueLabel(v.daysUntilDue)" :tone="dueTone(v.daysUntilDue)" />
                  <div v-if="v.nextDueAt" class="small muted">{{ formatDate(v.nextDueAt) }}</div>
                </td>
                <td><StatusBadge :label="VEHICLE_STATUS[v.status].label" :tone="VEHICLE_STATUS[v.status].tone" /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </AsyncState>
    </div>

    <nav v-if="data && pageCount > 1" class="pagination" aria-label="Pagination">
      <button
        type="button"
        class="btn btn--ghost btn--small"
        :disabled="query.page <= 1"
        @click="setQuery({ page: query.page - 1 })"
      >
        Précédent
      </button>
      <span>Page {{ query.page }} sur {{ pageCount }}</span>
      <button
        type="button"
        class="btn btn--ghost btn--small"
        :disabled="query.page >= pageCount"
        @click="setQuery({ page: query.page + 1 })"
      >
        Suivant
      </button>
    </nav>
  </section>
</template>

<style scoped>
.table-body > .notice,
.table-body > [aria-busy] {
  margin: 16px 20px;
}

.refreshing {
  opacity: 0.6;
  transition: opacity 0.2s;
}
</style>
