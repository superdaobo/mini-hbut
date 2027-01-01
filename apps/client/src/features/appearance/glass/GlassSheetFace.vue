<script setup lang="ts">
defineProps<{ search?: boolean }>()
</script>

<template>
  <div v-if="search" class="home-search-optic" aria-hidden="true">
    <div class="glass-sheet-optic"></div>
  </div>
  <div v-else class="glass-sheet-optic" aria-hidden="true"></div>
  <div class="glass-sheet-grip" aria-hidden="true"></div>
</template>
