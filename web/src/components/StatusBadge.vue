<script setup lang="ts">
import type { Tone } from '../lib/format';

defineProps<{ label: string; tone?: Tone }>();
</script>

<template>
  <span class="badge" :class="tone && tone !== 'neutral' ? `badge--${tone}` : undefined">{{ label }}</span>
</template>
