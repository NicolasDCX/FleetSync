<script setup lang="ts">
import { computed } from 'vue';
import { formatEuros, formatLiters, formatMonth } from '../lib/format';

const props = defineProps<{ months: { month: string; amountEur: number; liters: number }[] }>();

const WIDTH = 520;
const HEIGHT = 200;
const PAD_BOTTOM = 26;
const PAD_TOP = 22;

const bars = computed(() => {
  const max = Math.max(...props.months.map((m) => m.amountEur), 1);
  const slot = WIDTH / Math.max(props.months.length, 1);
  const barWidth = Math.min(56, slot * 0.6);
  return props.months.map((m, i) => {
    const height = ((HEIGHT - PAD_BOTTOM - PAD_TOP) * m.amountEur) / max;
    return {
      ...m,
      x: i * slot + (slot - barWidth) / 2,
      y: HEIGHT - PAD_BOTTOM - height,
      width: barWidth,
      height,
      center: i * slot + slot / 2,
      current: i === props.months.length - 1,
    };
  });
});
</script>

<template>
  <figure class="chart">
    <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" aria-labelledby="fuel-chart-title">
      <title id="fuel-chart-title">Dépense carburant des six derniers mois</title>
      <line :x1="0" :x2="WIDTH" :y1="HEIGHT - PAD_BOTTOM" :y2="HEIGHT - PAD_BOTTOM" class="axis" />
      <g v-for="bar in bars" :key="bar.month">
        <rect
          :x="bar.x"
          :y="bar.y"
          :width="bar.width"
          :height="Math.max(bar.height, 1)"
          rx="4"
          :class="{ current: bar.current }"
        >
          <title>{{ formatMonth(bar.month) }} : {{ formatEuros(bar.amountEur) }}, {{ formatLiters(bar.liters) }}</title>
        </rect>
        <text :x="bar.center" :y="bar.y - 6" class="value">{{ Math.round(bar.amountEur).toLocaleString('fr-FR') }} €</text>
        <text :x="bar.center" :y="HEIGHT - 8" class="month">{{ formatMonth(bar.month) }}</text>
      </g>
    </svg>
    <figcaption class="sr-only">
      <ul>
        <li v-for="m in months" :key="m.month">{{ m.month }} : {{ formatEuros(m.amountEur) }}, {{ formatLiters(m.liters) }}</li>
      </ul>
    </figcaption>
  </figure>
</template>

<style scoped>
.chart {
  margin: 0;
}

svg {
  width: 100%;
  height: auto;
  display: block;
}

rect {
  fill: #9fd8d1;
}

rect.current {
  fill: var(--brand-500);
}

.axis {
  stroke: var(--line);
}

text {
  text-anchor: middle;
  font-size: 11px;
  fill: var(--ink-muted);
}

.value {
  font-weight: 600;
  fill: var(--ink);
}
</style>
