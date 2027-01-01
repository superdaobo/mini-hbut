<script setup>
/**
 * 周次选择器（底部弹层，Teleport 到 body）。
 * 自 ScheduleView.vue 拆分，DOM 结构/class 完全保留。
 * #788 i18n：文案经 useI18n 响应式取词；周次格子用 tf 占位符插值。
 */
import { computed } from 'vue'
import { useI18n } from '../../../utils/app_i18n'
import { useModalOverlay } from '../../../composables/useModalOverlay'
import GlassSheetFace from '../../appearance/glass/GlassSheetFace.vue'
import { useSheetMotion } from '../../appearance/glass/sheetMotion'
import { tf } from '../utils/i18n_text'

const props = defineProps({
  showWeekPicker: { type: Boolean, default: false },
  semesterWeekOptions: { type: Array, default: () => [] },
  selectedWeeks: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'toggle-week', 'select-all', 'clear-all'])

// 响应式 t：locale 是 ref，语言切换后弹层文案即时生效
const { locale, t } = useI18n()
const motion = useSheetMotion(() => document.querySelector('.arrangement-modal .week-picker-trigger'))
const glass = computed(() => !!motion.value.onEnter)
useModalOverlay(computed(() => props.showWeekPicker && glass.value), () => emit('close'), '.week-picker-sheet')
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet-up" v-bind="motion">
      <div v-if="showWeekPicker" class="week-picker-mask" :data-locale="locale"
           :data-sheet-entry="glass ? 'arrangement-weeks' : undefined" data-glass-skip @click.self="emit('close')">
        <div v-if="glass" class="glass-sheet-shade" aria-hidden="true"></div>
        <div class="week-picker-sheet" role="dialog" aria-modal="true" :aria-label="t('schedule.weekPicker.title')">
          <GlassSheetFace v-if="glass" moving />
          <div class="week-picker-header">
            <div class="week-picker-title">{{ t('schedule.weekPicker.title') }}</div>
            <div class="week-picker-ops">
              <button @click="emit('select-all')">{{ t('schedule.weekPicker.selectAll') }}</button>
              <button @click="emit('clear-all')">{{ t('schedule.weekPicker.clearAll') }}</button>
            </div>
          </div>
          <div class="week-picker-grid">
            <button
              v-for="week in semesterWeekOptions"
              :key="week"
              class="week-cell"
              :aria-pressed="selectedWeeks.includes(week)"
              :aria-label="tf('schedule.weekPicker.cell', { n: week })"
              :class="{ active: selectedWeeks.includes(week) }"
              @click="emit('toggle-week', week)"
            >
              {{ glass ? week : tf('schedule.weekPicker.cell', { n: week }) }}
            </button>
          </div>
          <button class="week-picker-confirm" data-sheet-dismiss @click="emit('close')">{{ t('schedule.weekPicker.done') }}</button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.week-picker-mask {
  position: fixed;
  inset: 0;
  z-index: 520;
  background: rgba(15, 23, 42, 0.48);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.week-picker-sheet {
  width: min(100vw, 520px);
  max-height: min(78dvh, 620px);
  background: #ffffff;
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
  padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
  box-shadow: 0 -20px 44px rgba(15, 23, 42, 0.28);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.week-picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.week-picker-title {
  font-size: 14px;
  font-weight: 700;
  color: #0f172a;
}

.week-picker-ops {
  display: flex;
  gap: 8px;
}

.week-picker-ops button {
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #334155;
  border-radius: 8px;
  padding: 4px 8px;
  font-size: 12px;
  cursor: pointer;
}

.week-picker-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  overflow-y: auto;
  padding-right: 2px;
}

.week-cell {
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #334155;
  min-height: 42px;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease, border-color 0.2s ease;
}

.week-cell.active {
  background: #2563eb;
  color: #ffffff;
  border-color: #2563eb;
}

.week-picker-confirm {
  width: 100%;
  min-height: 42px;
  border: none;
  border-radius: 12px;
  background: linear-gradient(135deg, #2563eb, #1d4ed8);
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.sheet-up-enter-active,
.sheet-up-leave-active {
  transition: opacity 0.2s ease;
}

.sheet-up-enter-active .week-picker-sheet,
.sheet-up-leave-active .week-picker-sheet {
  transition: transform 0.24s ease;
}

.sheet-up-enter-from,
.sheet-up-leave-to {
  opacity: 0;
}

.sheet-up-enter-from .week-picker-sheet,
.sheet-up-leave-to .week-picker-sheet {
  transform: translateY(100%);
}

@media (max-width: 768px) {
  .week-picker-grid {
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 6px;
  }
}

.week-picker-mask[data-sheet-entry] {
  align-items: center;
  padding: max(10px, var(--app-safe-top, 0px)) 12px max(10px, var(--app-safe-bottom, 0px));
}
[data-sheet-entry] .week-picker-sheet {
  position: relative;
  width: min(100%, 358px);
  max-height: 100%;
  overflow: hidden;
  padding: 16px 14px 12px;
}
[data-sheet-entry] .week-picker-header { gap: 6px; flex-wrap: wrap; }
[data-sheet-entry] .week-picker-title { font-size: 1rem; color: var(--lg-control-ink); }
[data-sheet-entry] .week-picker-ops { gap: 4px; }
[data-sheet-entry] .week-picker-grid {
  padding: 2px;
  gap: 5px;
  scrollbar-width: none;
  overscroll-behavior: contain;
}
[data-sheet-entry] .week-picker-sheet button {
  min-height: 44px;
  border: 0;
  border-radius: 22px;
  background: var(--sheet-fill);
  color: var(--lg-control-ink);
  font-size: .875rem;
  font-variant-numeric: tabular-nums;
}
[data-sheet-entry] .week-picker-ops button {
  background: none;
  color: var(--lg-dock-active);
}
[data-sheet-entry] .week-picker-sheet :is(.week-cell.active, .week-picker-confirm) {
  color: var(--lg-fog);
  background: var(--lg-reflection), var(--lg-dock-active);
  box-shadow: var(--lg-control-shadow);
}
[data-sheet-entry] .week-picker-sheet button:focus-visible {
  outline: 2px solid var(--lg-dock-active);
  outline-offset: 0;
}
@media (max-width: 295px) {
  [data-sheet-entry] .week-picker-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
</style>
