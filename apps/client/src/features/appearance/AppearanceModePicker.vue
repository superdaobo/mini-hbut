<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, onMounted, ref, useTemplateRef } from 'vue'
import { useLocale } from '../../utils/app_i18n'
import { restoreDefaultPalette, useUiSettings } from '../../utils/ui_settings'
import {
  getNightModePreference, isNightModeEnabled, NIGHT_MODE_CHANGED_EVENT,
  resolveNightModeDark, setNightModePreference, type NightModePreference
} from '../../utils/night_mode'
import GlassChoices from './glass/GlassChoices.vue'
import { createModeReveal } from './modeReveal'

const { t } = useLocale()
const settings = useUiSettings()
const field = useTemplateRef<HTMLElement>('field')
const modes = ['system', 'light', 'dark'] as const
const symbols = { system: 'routine', light: 'wb_sunny', dark: 'bedtime' }
const choices = computed(() => modes.map(value => ({ value, label: t(`settings.theme.${value}.label`) })))
const preference = ref(getNightModePreference())
const reveal = createModeReveal()

function select(mode: NightModePreference) {
  if (mode === preference.value) return
  const changesTone = settings.preset !== 'graphite_night' && resolveNightModeDark(mode) !== isNightModeEnabled()
  const source = field.value?.querySelectorAll<HTMLElement>('[role=radio]')[modes.indexOf(mode)]
  // 选择先跟手，切换到与系统相同的明暗时只移动选中项。
  preference.value = mode
  reveal.change(changesTone && source ? source : null, () => {
    setNightModePreference(mode)
    // 存储受限时，同步事件可能读回默认值，保留这次在页面上的选择。
    preference.value = mode
  })
}

// 系统变色和预览窗口共用这个事件。不能用当前的明暗反推用户选择的三态。
function sync() { preference.value = getNightModePreference() }
onMounted(() => window.addEventListener(NIGHT_MODE_CHANGED_EVENT, sync))
onDeactivated(reveal.finish)
onBeforeUnmount(() => {
  window.removeEventListener(NIGHT_MODE_CHANGED_EVENT, sync)
  reveal.finish()
})
</script>

<template>
  <section ref="field" class="mode-picker" :data-mode="preference">
    <h3>{{ t('settings.theme.modeLabel') }}</h3>
    <GlassChoices class="mode-track glass-segments" button-class="mode-option"
                  :model-value="preference" :label="t('settings.theme.modeLabel')"
                  :choices="choices" @update:model-value="select">
      <template #icon="{ value }">
        <span class="material-symbols-outlined mode-symbol" :data-symbol="value" :data-icon="symbols[value]" aria-hidden="true"></span>
      </template>
    </GlassChoices>
    <div v-if="settings.preset === 'graphite_night'" class="palette-override">
      <span>{{ t('settings.theme.paletteOverride') }}</span>
      <button type="button" @click="restoreDefaultPalette">{{ t('settings.theme.restorePalette') }}</button>
    </div>
  </section>
</template>

<style scoped>
.mode-picker {
  margin-top: 18px;
}
.mode-picker h3 {
  font-size: 1rem;
  line-height: 1.4;
  font-weight: 700;
  margin: 0 0 9px;
  color: var(--ui-text);
}
.mode-track {
  --choice-light: #fbfdff;
  --lg-dock-active: #124c9c;
  --lg-control-shadow: inset 0 1px 0 #ffffffdb, 0 2px 5px #20385d18;
  padding: 4px;
  border-radius: 28px;
  background: #6083b21c;
  box-shadow: inset 0 1px 2px #193e6610;
  color: var(--ui-text);
}
.mode-track :deep(.mode-option) {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 0;
  min-height: 44px;
  font-size: .875rem;
  padding: 6px 3px;
  line-height: 1.25;
}
/* 图标和文字一样留在透镜上方，避免旧色的图标被再次画进 WebGL 画布。 */
.mode-symbol {
  position: relative;
  z-index: 31;
  font-size: 19px;
  pointer-events: none;
}
.mode-symbol::before { content: attr(data-icon); }
.mode-track:not([data-glass-traveling]) :deep(.mode-option:focus-visible) {
  outline: 2px solid var(--lg-dock-active);
  outline-offset: 1px;
}
.mode-symbol[data-symbol='light'] { color: #a35600; }
.mode-symbol[data-symbol='dark'] { color: #485fb2; }
html:is(.dark, [data-theme='graphite_night']) .mode-track {
  --choice-light: #395575;
  --lg-dock-active: #e2f3ff;
  --lg-control-shadow: inset 0 1px 0 #ffffff36, 0 1px 4px #05172e1c;
  background: #02142e57;
  color: #c2d2e8;
}
html:is(.dark, [data-theme='graphite_night']) .mode-symbol[data-symbol='light'] {
  color: #ffd278;
}
html:is(.dark, [data-theme='graphite_night']) .mode-symbol[data-symbol='dark'] {
  color: #b0c5ff;
}
@media (max-width: 365px) {
  .mode-track :deep(.mode-option) { font-size: .8125rem; gap: 3px; }
  .mode-symbol { font-size: 16px; }
}
@media (forced-colors: active) {
  .mode-track :deep([aria-checked='true']) { outline: 2px solid Highlight; }
}
.palette-override {
  color: var(--ui-muted);
  font-size: .8125rem;
  margin-top: 8px;
  line-height: 1.5;
}
.palette-override button {
  min-height: 44px;
  color: var(--ui-text);
  text-decoration: underline;
  text-underline-offset: .2em;
}
</style>
