<script setup lang="ts">
defineProps<{ search?: boolean }>()
</script>

<template>
  <div class="glass-sheet-optic" :class="{ 'home-search-optic': search }" aria-hidden="true"></div>
  <div class="glass-sheet-grip" aria-hidden="true"></div>
</template>
