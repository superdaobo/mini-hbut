<script setup>
/**
 * 课表确认对话框。
 * #788 i18n：默认按钮文案经 useI18n 响应式取词（标题/行文由调用方传入已翻译文本）。
 */
import { computed } from 'vue'
import { useI18n } from '../../../utils/app_i18n'
import { useLiquidGlassState } from '../../../utils/ui_settings'
import { useModalOverlay } from '../../../composables/useModalOverlay'

const props = defineProps({
  showConfirmDialog: { type: Boolean, default: false },
  confirmDialogTitle: { type: String, default: '' },
  confirmDialogLines: { type: Array, default: () => [] },
  confirmDialogConfirmText: { type: String, default: '' },
  confirmDialogCancelText: { type: String, default: '' },
  confirmDialogDanger: { type: Boolean, default: false },
})
const emit = defineEmits(['confirm'])

// 响应式 t：语言切换后默认按钮文案即时生效
const { t } = useI18n()
const liquid = useLiquidGlassState()
useModalOverlay(computed(() => props.showConfirmDialog), () => emit('confirm', false), '.schedule-confirm')
</script>

<template>
  <!-- 同步、导入等确认层必须位于已移至 body 的工具面板之上。 -->
  <Teleport to="body" :disabled="!liquid.controls">
    <Transition name="fade">
      <div v-if="showConfirmDialog" class="modal-overlay confirm-overlay" data-glass-skip @click.self="emit('confirm', false)">
        <div class="modal-content confirm-modal schedule-confirm" :class="{ 'confirm-glass': liquid.controls }"
             role="dialog" aria-modal="true" :aria-label="confirmDialogTitle" @click.stop>
          <div class="confirm-title">{{ confirmDialogTitle }}</div>
          <div class="confirm-lines">
            <p v-for="(line, idx) in confirmDialogLines" :key="`confirm-${idx}`">{{ line }}</p>
          </div>
          <div class="confirm-actions">
            <button class="confirm-btn cancel" @click="emit('confirm', false)">{{ confirmDialogCancelText || t('schedule.confirm.cancel') }}</button>
            <button
              class="confirm-btn"
              :class="{ danger: confirmDialogDanger }"
              @click="emit('confirm', true)"
            >
              {{ confirmDialogConfirmText || t('schedule.confirm.confirm') }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style src="../styles/modal.css" scoped></style>
<style scoped>
.confirm-overlay {
  z-index: 360;
}

.confirm-modal {
  width: min(90vw, 360px);
  max-width: 360px;
  border-radius: 16px;
  padding: 16px;
}

.confirm-title {
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
}

.confirm-lines {
  margin-top: 10px;
  display: grid;
  gap: 6px;
}

.confirm-lines p {
  margin: 0;
  font-size: 13px;
  color: #334155;
  line-height: 1.4;
}

.confirm-actions {
  margin-top: 14px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.confirm-btn {
  min-height: 36px;
  border-radius: 10px;
  border: none;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  color: #ffffff;
  background: linear-gradient(135deg, #2563eb, #1d4ed8);
}

.confirm-btn.cancel {
  background: #e2e8f0;
  color: #334155;
}

.confirm-btn.danger {
  background: linear-gradient(135deg, #dc2626, #b91c1c);
}

.confirm-glass {
  background: var(--lg-sheet-bg);
  border-radius: 24px;
  box-shadow: var(--lg-control-shadow);
  -webkit-backdrop-filter: blur(18px);
  backdrop-filter: blur(18px);
}

.confirm-glass :is(.confirm-title, .confirm-lines p, .confirm-btn.cancel) {
  color: var(--lg-control-ink);
}

.confirm-glass .confirm-btn {
  min-height: 44px;
  border-radius: 22px;
}

.confirm-glass .confirm-btn.cancel {
  background: var(--lg-control);
  box-shadow: var(--lg-control-shadow);
}
</style>
