<script setup lang="ts">
import { RouterLink } from 'vue-router';
import type { Tone } from '../lib/format';

defineProps<{ label: string; value: string | number; hint?: string; tone?: Tone; to?: string }>();
</script>

<template>
  <component :is="to ? RouterLink : 'div'" :to="to" class="kpi card" :class="tone ? `kpi--${tone}` : undefined">
    <span class="kpi__label">{{ label }}</span>
    <strong class="kpi__value">{{ value }}</strong>
    <span v-if="hint" class="kpi__hint">{{ hint }}</span>
  </component>
</template>

<style scoped>
.kpi {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-decoration: none;
  color: inherit;
  border-top: 3px solid var(--line);
  transition:
    transform 0.15s,
    box-shadow 0.15s;
}

a.kpi:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 20px rgb(16 40 52 / 10%);
}

.kpi--danger {
  border-top-color: var(--danger);
}

.kpi--warning {
  border-top-color: #e3a008;
}

.kpi--success {
  border-top-color: var(--accent);
}

.kpi--info {
  border-top-color: var(--info);
}

.kpi__label {
  font-size: 0.85rem;
  color: var(--ink-muted);
  font-weight: 500;
}

.kpi__value {
  font-size: 1.75rem;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}

.kpi__hint {
  font-size: 0.82rem;
  color: var(--ink-muted);
}

@media (prefers-reduced-motion: reduce) {
  .kpi {
    transition: none;
  }
}
</style>
