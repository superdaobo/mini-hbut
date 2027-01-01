<script setup lang="ts">
import type { Fields } from './profile'
import { useLocale } from '../../utils/app_i18n'
defineProps<{ fields: Fields }>()
const { t } = useLocale()
</script>

<template>
  <div class="preview">
    <img v-if="fields.avatar_url" :src="fields.avatar_url" alt="" />
    <span v-else class="material-symbols-outlined" aria-hidden="true">person</span>
    <div>
      <strong>{{ fields.nickname?.trim() || t('account.default') }}</strong>
      <div v-if="fields.bio">{{ fields.bio.trim() }}</div>
    </div>
  </div>
</template>

<style scoped>
.preview { display: flex; align-items: center; gap: .8rem; flex-wrap: wrap; }
.preview > div { flex: 1 1 8rem; min-width: 0; }
img, span {
  width: 3.5rem;
  height: 3.5rem;
  object-fit: cover;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--ui-primary, #245bc4) 12%, transparent);
}
</style>
