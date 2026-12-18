<script setup lang="ts">
import { RouterLink } from 'vue-router';

defineProps<{ title: string; text: string }>();
</script>

<template>
  <section class="card message">
    <h1>{{ title }}</h1>
    <p class="muted">{{ text }}</p>
    <RouterLink to="/" class="btn">Retour à l’accueil</RouterLink>
  </section>
</template>

<style scoped>
.message {
  width: min(460px, 100%);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  padding: 32px;
}

.message p {
  margin: 0;
}
</style>
