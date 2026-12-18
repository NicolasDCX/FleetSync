<script setup lang="ts">
import { computed, ref } from 'vue';
import { api } from '../lib/session';
import { parseMileage, validateMileage } from '../lib/validation';

const props = defineProps<{ currentKm: number }>();
const emit = defineEmits<{ saved: [readingKm: number] }>();

const value = ref('');
const touched = ref(false);
const serverError = ref<string | null>(null);
const saving = ref(false);

const error = computed(() => (touched.value ? validateMileage(value.value, props.currentKm) : null));

async function submit() {
  touched.value = true;
  serverError.value = null;
  if (validateMileage(value.value, props.currentKm)) return;
  saving.value = true;
  try {
    const readingKm = parseMileage(value.value);
    await api.post('/api/me/mileage', { readingKm });
    value.value = '';
    touched.value = false;
    emit('saved', readingKm);
  } catch (err) {
    serverError.value = err instanceof Error ? err.message : String(err);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form class="stack" novalidate @submit.prevent="submit">
    <div class="field">
      <label for="mileage">Kilométrage au compteur</label>
      <input
        id="mileage"
        v-model="value"
        class="input--big"
        inputmode="numeric"
        autocomplete="off"
        :placeholder="currentKm.toLocaleString('fr-FR')"
        :aria-invalid="!!error"
        aria-describedby="mileage-hint mileage-error"
        @blur="touched = value !== '' || touched"
      />
      <span id="mileage-hint" class="field__hint">Dernier relevé : {{ currentKm.toLocaleString('fr-FR') }} km</span>
      <span id="mileage-error" class="field__error" role="alert">{{ error ?? serverError ?? '' }}</span>
    </div>
    <button type="submit" class="btn btn--block" :disabled="saving">
      {{ saving ? 'Envoi…' : 'Envoyer le relevé' }}
    </button>
  </form>
</template>
