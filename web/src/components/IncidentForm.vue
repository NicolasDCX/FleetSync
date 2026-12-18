<script setup lang="ts">
import { computed, ref } from 'vue';
import { api } from '../lib/session';
import type { Incident } from '../lib/types';
import { MIN_DESCRIPTION_LENGTH, toDateTimeLocal, validateIncident } from '../lib/validation';

const emit = defineEmits<{ saved: [incident: Incident] }>();

const occurredAt = ref(toDateTimeLocal(new Date()));
const description = ref('');
const submitted = ref(false);
const saving = ref(false);
const serverError = ref<string | null>(null);

const errors = computed(() => (submitted.value ? validateIncident(occurredAt.value, description.value) : {}));
const maxDate = computed(() => toDateTimeLocal(new Date()));

async function submit() {
  submitted.value = true;
  serverError.value = null;
  if (Object.keys(validateIncident(occurredAt.value, description.value)).length) return;
  saving.value = true;
  try {
    const incident = await api.post<Incident>('/api/me/incidents', {
      occurredAt: new Date(occurredAt.value).toISOString(),
      description: description.value.trim(),
    });
    description.value = '';
    occurredAt.value = toDateTimeLocal(new Date());
    submitted.value = false;
    emit('saved', incident);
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
      <label for="incident-date">Date et heure</label>
      <input
        id="incident-date"
        v-model="occurredAt"
        type="datetime-local"
        :max="maxDate"
        :aria-invalid="!!errors.occurredAt"
        aria-describedby="incident-date-error"
      />
      <span id="incident-date-error" class="field__error">{{ errors.occurredAt ?? '' }}</span>
    </div>
    <div class="field">
      <label for="incident-description">Que s’est-il passé ?</label>
      <textarea
        id="incident-description"
        v-model="description"
        maxlength="4000"
        placeholder="Lieu, circonstances, dégâts visibles, personnes blessées, le véhicule peut-il rouler ?"
        :aria-invalid="!!errors.description"
        aria-describedby="incident-description-hint incident-description-error"
      />
      <span id="incident-description-hint" class="field__hint">
        {{ description.trim().length }} caractère(s) · {{ MIN_DESCRIPTION_LENGTH }} minimum. Votre gestionnaire est prévenu
        dès l’envoi.
      </span>
      <span id="incident-description-error" class="field__error">{{ errors.description ?? '' }}</span>
    </div>
    <p v-if="serverError" class="notice notice--danger" role="alert">{{ serverError }}</p>
    <button type="submit" class="btn btn--block" :disabled="saving">{{ saving ? 'Envoi…' : 'Déclarer le sinistre' }}</button>
  </form>
</template>
