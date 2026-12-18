<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { completeLogin } from '../lib/auth';
import { ensureSession } from '../lib/session';

const router = useRouter();
const error = ref<string | null>(null);

onMounted(async () => {
  try {
    const redirect = await completeLogin();
    await ensureSession(true);
    await router.replace(redirect);
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'La connexion a échoué.';
  }
});
</script>

<template>
  <section class="card callback">
    <template v-if="error">
      <h1>Connexion impossible</h1>
      <p class="field__error" role="alert">{{ error }}</p>
      <RouterLink to="/connexion" class="btn">Réessayer</RouterLink>
    </template>
    <p v-else aria-live="polite">Connexion en cours…</p>
  </section>
</template>

<style scoped>
.callback {
  width: min(420px, 100%);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 14px;
  align-items: center;
}
</style>
