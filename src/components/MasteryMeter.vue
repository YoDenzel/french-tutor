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
    class="level-ticks"
    :class="[size === 'lg' ? 'is-lg' : '', emphasis]"
    :aria-label="`Уровень ${level} из ${target}`"
  >
    <span v-for="i in 5" :key="i" class="tick" :class="{ 'is-filled': i <= level }" />
  </span>
</template>
