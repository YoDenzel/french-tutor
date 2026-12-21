<script setup lang="ts">
import { ACCENT_KEYS } from '../lib/french';

defineEmits<{
  insert: [char: string];
}>();
</script>

<template>
  <div class="accent-bar" role="group" aria-label="Французские акценты">
    <button
      v-for="ch in ACCENT_KEYS"
      :key="ch"
      class="accent-key"
      type="button"
      @mousedown.prevent
      @click="$emit('insert', ch)"
    >
      {{ ch }}
    </button>
  </div>
</template>
