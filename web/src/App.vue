<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, RouterView, useRoute } from 'vue-router';
import { logout } from './lib/auth';
import { session } from './lib/session';

const route = useRoute();
const isManager = computed(() => session.me?.roles.includes('fleet_manager') ?? false);
const showShell = computed(() => !route.meta.public && session.me !== null);
const displayName = computed(() => session.me?.driver?.fullName ?? session.me?.name ?? 'Utilisateur');

const managerLinks = [
  { to: '/tableau-de-bord', label: 'Tableau de bord', icon: 'M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z' },
  {
    to: '/vehicules',
    label: 'Véhicules',
    icon: 'M5 11l1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11v6h-2v2h-2v-2H9v2H7v-2H5zm2.5 3a1.5 1.5 0 1 0 0-.01zm9 0a1.5 1.5 0 1 0 0-.01zM7 11h10l-1-3H8z',
  },
  { to: '/sinistres', label: 'Sinistres', icon: 'M12 2 1 21h22zm1 15h-2v-2h2zm0-4h-2V9h2z' },
  {
    to: '/anomalies',
    label: 'Anomalies carburant',
    icon: 'M14 3H6a2 2 0 0 0-2 2v16h12v-6h1v3.5a2.5 2.5 0 0 0 5 0V9l-3-3-1.4 1.4L19 8.8V18.5a.5.5 0 0 1-1 0V13h-2V5a2 2 0 0 0-2-2m0 6H6V5h8z',
  },
  {
    to: '/integrations',
    label: 'Intégrations',
    icon: 'M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5a3 3 0 1 1 4.2 4.2l-2 2-1.4-1.4 2-2a1 1 0 1 0-1.4-1.4L12 13.4a1 1 0 0 1-1.4 0M13.4 10.6a1 1 0 0 1 0 1.4l-3.5 3.5a3 3 0 1 1-4.2-4.2l2-2 1.4 1.4-2 2a1 1 0 1 0 1.4 1.4l3.5-3.5a1 1 0 0 1 1.4 0',
  },
];
</script>

<template>
  <a class="skip-link" href="#contenu">Aller au contenu</a>
  <div v-if="showShell" class="shell" :class="{ 'shell--driver': !isManager }">
    <header class="topbar">
      <RouterLink to="/" class="brand" aria-label="FleetSync, accueil">
        <img src="/favicon.svg" alt="" width="28" height="28" />
        <span>FleetSync</span>
      </RouterLink>
      <div class="topbar__user">
        <span class="topbar__name">{{ displayName }}</span>
        <button type="button" class="btn btn--ghost btn--small" @click="logout">Se déconnecter</button>
      </div>
    </header>
    <nav v-if="isManager" class="sidenav" aria-label="Navigation principale">
      <RouterLink v-for="link in managerLinks" :key="link.to" :to="link.to" class="sidenav__link">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path :d="link.icon" fill="currentColor" /></svg>
        <span>{{ link.label }}</span>
      </RouterLink>
      <a class="sidenav__link sidenav__link--muted" href="/docs" target="_blank" rel="noopener">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M8 3h8l5 5v13H3V3zm7 1.5V9h4.5zM7 13h10v-2H7zm0 4h10v-2H7z" fill="currentColor" />
        </svg>
        <span>Documentation de l’API</span>
      </a>
    </nav>
    <main id="contenu" class="content" tabindex="-1">
      <RouterView />
    </main>
  </div>
  <main v-else id="contenu" class="standalone" tabindex="-1">
    <RouterView />
  </main>
</template>
