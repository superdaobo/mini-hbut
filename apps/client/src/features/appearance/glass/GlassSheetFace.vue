<script setup lang="ts">
defineProps<{ search?: boolean, popover?: boolean, noGrip?: boolean }>()
</script>

<template>
  <div v-if="search || popover" class="glass-moving-rim" :class="{ 'home-search-optic': search }" aria-hidden="true">
    <div class="glass-sheet-optic"></div>
  </div>
  <div v-else class="glass-sheet-optic" aria-hidden="true"></div>
  <div v-if="!noGrip" class="glass-sheet-grip" aria-hidden="true"></div>
</template>
