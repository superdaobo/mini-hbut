<script setup lang="ts">
defineProps<{ selected: boolean }>()
</script>

<template>
  <span class="choice-mark" :class="{ checked: selected }" aria-hidden="true"></span>
</template>

<style scoped>
.choice-mark {
  width: 16px;
  height: 16px;
  flex: none;
  border: 1px solid var(--ui-muted);
  border-radius: 50%;
  display: grid;
  place-items: center;
}
.checked {
  background: #1857ce;
  border-color: #1857ce;
  box-shadow: 0 0 0 1px white;
}
.checked::before {
  content: '';
  width: 9px;
  height: 5px;
  border: solid white;
  border-width: 0 0 2px 2px;
  transform: translateY(-1px) rotate(-45deg);
}
</style>
