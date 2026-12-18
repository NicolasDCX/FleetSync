<script setup lang="ts">
import { ref } from 'vue';
import { useRoute } from 'vue-router';
import { login } from '../lib/auth';

const route = useRoute();
const error = ref<string | null>(null);
const busy = ref(false);

async function signIn() {
  busy.value = true;
  error.value = null;
  try {
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/';
    await login(redirect);
  } catch {
    error.value = 'Le service de connexion ne répond pas. Réessayez dans un instant.';
    busy.value = false;
  }
}
</script>

<template>
  <section class="login card">
    <img src="/favicon.svg" alt="" width="56" height="56" />
    <h1>FleetSync</h1>
    <p class="muted">
      La gestion de flotte de vos clients et l’espace de leurs conducteurs : véhicules, échéances, carburant et sinistres.
    </p>
    <button type="button" class="btn btn--block" :disabled="busy" @click="signIn">
      {{ busy ? 'Redirection…' : 'Se connecter' }}
    </button>
    <p v-if="error" class="field__error" role="alert">{{ error }}</p>
    <p class="small muted">Connexion sécurisée par votre compte d’entreprise (OpenID Connect).</p>
  </section>
</template>

<style scoped>
.login {
  width: min(420px, 100%);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 36px 32px;
}

.login p {
  margin: 0;
}
</style>
