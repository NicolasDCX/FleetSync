import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { ensureSession, homeFor } from './lib/session';
import type { Role } from './lib/types';

declare module 'vue-router' {
  interface RouteMeta {
    /** Page accessible sans connexion. */
    public?: boolean;
    /** Rôle exigé (Keycloak, realm role). */
    role?: Role;
    title?: string;
  }
}

const manager = { role: 'fleet_manager' as const };

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: { render: () => null },
    beforeEnter: async () => {
      const me = await ensureSession();
      return me ? homeFor(me) : '/connexion';
    },
  },
  { path: '/connexion', name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
  { path: '/auth/callback', component: () => import('./views/CallbackView.vue'), meta: { public: true } },
  {
    path: '/tableau-de-bord',
    component: () => import('./views/DashboardView.vue'),
    meta: { ...manager, title: 'Tableau de bord' },
  },
  { path: '/vehicules', component: () => import('./views/VehiclesView.vue'), meta: { ...manager, title: 'Véhicules' } },
  {
    path: '/vehicules/:id',
    component: () => import('./views/VehicleDetailView.vue'),
    props: true,
    meta: { ...manager, title: 'Fiche véhicule' },
  },
  { path: '/sinistres', component: () => import('./views/IncidentsView.vue'), meta: { ...manager, title: 'Sinistres' } },
  {
    path: '/anomalies',
    component: () => import('./views/AnomaliesView.vue'),
    meta: { ...manager, title: 'Anomalies carburant' },
  },
  {
    path: '/integrations',
    component: () => import('./views/IntegrationsView.vue'),
    meta: { ...manager, title: 'Intégrations' },
  },
  {
    path: '/conducteur',
    component: () => import('./views/DriverView.vue'),
    meta: { role: 'driver', title: 'Mon véhicule' },
  },
  {
    path: '/acces-refuse',
    name: 'forbidden',
    component: () => import('./views/MessageView.vue'),
    props: {
      title: 'Accès refusé',
      text: 'Votre compte n’a pas accès à cette page. Si c’est une erreur, contactez votre gestionnaire de flotte.',
    },
    meta: { public: true, title: 'Accès refusé' },
  },
  {
    path: '/:pathMatch(.*)*',
    component: () => import('./views/MessageView.vue'),
    props: { title: 'Page introuvable', text: 'Cette adresse ne correspond à aucune page de FleetSync.' },
    meta: { public: true, title: 'Page introuvable' },
  },
];

export const router = createRouter({ history: createWebHistory(), routes });

router.beforeEach(async (to) => {
  if (to.meta.public) return true;
  const me = await ensureSession().catch(() => null);
  if (!me) return { name: 'login', query: { redirect: to.fullPath } };
  if (to.meta.role && !me.roles.includes(to.meta.role)) return { name: 'forbidden' };
  return true;
});

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} · FleetSync` : 'FleetSync';
});
