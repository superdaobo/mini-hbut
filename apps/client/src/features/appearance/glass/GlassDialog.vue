<script setup lang="ts">
import { useI18n } from '../../../utils/app_i18n'
import GlassSheetFace from './GlassSheetFace.vue'
import { useSheetMotion } from './sheetMotion'

const props = defineProps<{ visible: boolean; title: string; origin?: HTMLElement }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const motion = useSheetMotion(() => props.origin ?? null)
</script>

<template>
  <Teleport to="body">
    <Transition v-bind="motion">
      <div v-if="visible" class="glass-detail-overlay" data-sheet-entry="detail" data-glass-skip
           @click.self="emit('close')">
        <div class="glass-sheet-shade" aria-hidden="true"></div>
        <section class="glass-detail-panel" role="dialog" aria-modal="true" :aria-label="title">
          <GlassSheetFace />
          <header>
            <h2>{{ title }}</h2>
            <button type="button" class="sheet-dismiss" data-lg-touch="round" :aria-label="t('common.close')" @click="emit('close')">
              <i class="fas fa-times" aria-hidden="true"></i>
            </button>
          </header>
          <div class="glass-detail-body"><slot /></div>
          <footer v-if="$slots.footer"><slot name="footer" /></footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.glass-detail-overlay {
  position: fixed;
  inset: 0;
  z-index: 9000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(14px, var(--app-safe-top, 0px)) 16px max(14px, var(--app-safe-bottom, 0px));
}
.glass-detail-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(100%, 364px);
  max-height: 100%;
  min-width: 0;
  overflow: hidden;
  color: var(--lg-control-ink);
}
header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 15px 12px 6px 22px;
}
h2 {
  flex: 1;
  font-size: .95rem;
  line-height: 1.4;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.glass-detail-body {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px 22px 10px;
}
footer {
  border-top: 1px solid var(--sheet-line);
  margin-inline: 16px;
  padding-block: 14px 16px;
}
@media (max-height: 360px) {
  header { padding-block: 10px 0; }
  footer { padding-block: 7px 9px; }
}
</style>
