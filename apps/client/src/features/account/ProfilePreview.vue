<script setup lang="ts">
import { ref, watch } from 'vue'
import type { Fields } from './profile'
import { useLocale } from '../../utils/app_i18n'

const props = defineProps<{ fields: Fields, editable?: boolean, disabled?: boolean }>()
defineEmits<{ pick: [event: Event], remove: [] }>()
const { t } = useLocale()
const broken = ref(false)
watch(() => props.fields.avatar_url, () => { broken.value = false })
</script>

<template>
  <div class="preview" :class="{ editable }">
    <div class="portrait">
      <img v-if="fields.avatar_url && !broken" :src="fields.avatar_url" alt="" @error="broken = true" />
      <span v-else class="material-symbols-outlined" aria-hidden="true">person</span>
      <template v-if="editable">
        <span class="edit-mark material-symbols-outlined" aria-hidden="true">photo_camera</span>
        <input id="public-profile-avatar" type="file" accept="image/jpeg,image/png" :disabled="disabled"
          @change="$emit('pick', $event)" />
      </template>
    </div>
    <div class="identity">
      <strong>{{ fields.nickname?.trim() || t('account.default') }}</strong>
      <div v-if="fields.bio?.trim()" class="bio">{{ fields.bio.trim() }}</div>
    </div>
    <div v-if="editable" class="avatar-actions">
      <label for="public-profile-avatar" :class="{ disabled }">
        {{ t(fields.avatar_url ? 'forum.me.changeAvatar' : 'forum.me.setAvatar') }}
      </label>
      <button v-if="fields.avatar_url" type="button" :disabled="disabled" @click="$emit('remove')">
        {{ t('account.remove') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.preview { display: flex; align-items: center; gap: 1rem; min-width: 0; }
.preview.editable { flex-direction: column; gap: .75rem; text-align: center; }
.portrait {
  position: relative;
  flex: none;
  width: 3.75rem;
  aspect-ratio: 1;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 12%, var(--ui-surface-card));
}
.editable .portrait { width: clamp(92px, 26vw, 112px); }
.portrait img, .portrait input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  object-fit: cover;
}
.portrait input { opacity: 0; cursor: pointer; }
.portrait input:disabled { cursor: wait; }
.portrait:focus-within { outline: 2px solid var(--ui-primary); outline-offset: 4px; }
.portrait > .material-symbols-outlined:first-child { font-size: 2.4rem; }
.editable .portrait > .material-symbols-outlined:first-child { font-size: 3.25rem; }
.edit-mark {
  position: absolute;
  bottom: 0;
  right: 0;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 2px solid var(--ui-surface-card);
  border-radius: 50%;
  color: var(--profile-on-accent, #fff);
  background: var(--ui-primary);
  font-size: 18px;
  line-height: 1;
}
.identity { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.avatar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0 .5rem;
  margin-block: -.5rem -.25rem;
}
label, button {
  border: none;
  padding: 0 .625rem;
  border-radius: .75rem;
  background: transparent;
  font: inherit;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--ui-primary);
  font-size: .9375rem;
  font-weight: 600;
  cursor: pointer;
}
button { color: var(--ui-text-secondary); }
button:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
label:not(.disabled):is(:hover, :active), button:enabled:is(:hover, :active) { background: var(--ui-primary-soft); }
label.disabled, button:disabled { color: var(--ui-text-secondary); cursor: wait; }
strong { display: block; font-size: 1.25rem; line-height: 1.35; }
.bio { margin-top: .25rem; color: var(--ui-text-secondary); font-size: .9375rem; }
.editable .bio { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>
