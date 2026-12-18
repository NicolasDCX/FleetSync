<script setup lang="ts">
/** Affiche le chargement, l'erreur (avec « Réessayer ») ou le contenu, de façon homogène dans toutes les pages. */
defineProps<{ loading: boolean; error: string | null; hasData: boolean; lines?: number }>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <div v-if="error" class="notice notice--danger" role="alert">
    <span>{{ error }}</span>
    <button type="button" class="btn btn--small btn--danger" @click="$emit('retry')">Réessayer</button>
  </div>
  <div v-else-if="loading && !hasData" aria-busy="true" aria-live="polite">
    <span class="sr-only">Chargement…</span>
    <div v-for="n in lines ?? 4" :key="n" class="skeleton" :style="{ width: `${90 - ((n * 17) % 35)}%` }" />
  </div>
  <slot v-else />
</template>
