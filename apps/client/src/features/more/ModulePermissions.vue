<script setup lang="ts">
import { ref, watch } from 'vue'
import { TModal } from '../../components/templates'
import { useI18n } from '../../utils/app_i18n'
import { MODULE_PERMISSION_KEYS, type ModulePermission } from '../../utils/more_modules/grants'
import type { AccessStatus } from './useModuleAccess'

const props = defineProps<{
  visible: boolean
  status: AccessStatus
  available: ModulePermission[]
  granted: ModulePermission[]
}>()
const emit = defineEmits<{ close: []; save: [permissions: ModulePermission[]] }>()
const { t } = useI18n()
const selection = ref<ModulePermission[]>([])
watch(() => props.visible, (open) => {
  selection.value = open ? [...props.granted] : []
}, { immediate: true })
</script>

<template>
  <TModal :visible="visible" :title="t('more.permissions.title')" @close="emit('close')">
    <p role="status" class="access-note">{{ t(`more.permissions.${status}`) }}</p>
    <template v-if="status === 'available'">
      <label v-for="id in available" :key="id" class="access-option">
        <input v-model="selection" type="checkbox" :value="id">
        {{ t(MODULE_PERMISSION_KEYS[id]) }}
      </label>
    </template>
    <template #footer>
      <template v-if="status === 'available'">
        <button v-if="granted.length" type="button" class="access-revoke" @click="emit('save', [])">
          {{ t('more.permissions.revoke') }}
        </button>
        <button type="button" class="btn-primary" @click="emit('save', [...selection])">
          {{ t('common.save') }}
        </button>
      </template>
      <button v-else type="button" class="btn-primary" @click="emit('close')">
        {{ t('common.close') }}
      </button>
    </template>
  </TModal>
</template>

<style scoped>
.access-note {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 1.6;
  color: var(--ui-text-muted, var(--ui-text));
}

.access-option {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  padding: 8px 0;
  cursor: pointer;
}

.access-option input {
  flex: none;
  width: 20px;
  height: 20px;
  accent-color: var(--ui-primary);
}

.access-revoke {
  min-height: 42px;
  margin-inline-end: auto;
  color: var(--ui-primary);
}
</style>
