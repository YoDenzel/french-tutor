<script setup lang="ts">
defineProps<{
  level: number;
  target: number;
  size?: 'sm' | 'lg';
  emphasis?: '' | 'is-focus' | 'is-mastered';
}>();
</script>

<template>
  <span
    class="meter"
    :class="[size === 'lg' ? 'meter-lg' : '', emphasis]"
    :aria-label="`Уровень ${level} из ${target}`"
  >
    <span
      v-for="i in 5"
      :key="i"
      class="meter-seg"
      :class="{ 'is-filled': i <= level, 'is-target': i === target }"
    />
  </span>
</template>
