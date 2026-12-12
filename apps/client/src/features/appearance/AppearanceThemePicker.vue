<script setup lang="ts">
import { computed } from 'vue'
import type { AppearanceTheme } from '../../config/ui_settings'
import { useLocale } from '../../utils/app_i18n'
import { useLiquidGlassState, useUiSettings } from '../../utils/ui_settings'

const settings = useUiSettings()
const glass = useLiquidGlassState()
const { t } = useLocale()
const choices = [
  { id: 'classic', label: 'settings.theme.classic' },
  { id: 'liquid-glass', label: 'settings.theme.liquid' }
] as const satisfies readonly { id: AppearanceTheme; label: string }[]

const hint = computed(() => {
  if (settings.appearanceTheme === 'classic') return t('settings.theme.glassPreview')
  if (glass.active) return t('settings.theme.liquidHint')
  return settings.visualEffects === 'reduced' && glass.supported
    ? t('settings.theme.glassPower')
    : t('settings.theme.glassStatic')
})
</script>

<template>
  <fieldset class="appearance-picker">
    <legend>{{ t('settings.theme.appearance') }}</legend>
    <div class="theme-samples">
      <label v-for="choice in choices" :key="choice.id" class="theme-option" :data-appearance="choice.id"
             :title="t(choice.id === 'classic' ? 'settings.theme.classicHint' : 'settings.theme.glassPreview')">
        <input
          v-model="settings.appearanceTheme"
          type="radio"
          name="interface-theme"
          :value="choice.id"
          aria-describedby="appearance-theme-hint"
        >
        <span class="sample-card">
          <span class="mini-scene" aria-hidden="true">
            <span class="mini-page">
              <span class="mini-line"></span>
              <span class="mini-course"></span>
              <span class="mini-tools"></span>
            </span>
            <span class="mini-dock">
              <i v-for="n in 4" :key="n"></i>
            </span>
          </span>
          <span class="sample-name">
            {{ t(choice.label) }}
            <span class="choice-mark" aria-hidden="true"></span>
          </span>
        </span>
      </label>
    </div>
    <p id="appearance-theme-hint" aria-live="polite">{{ hint }}</p>
  </fieldset>
</template>

<style scoped>
.appearance-picker {
  min-inline-size: 0;
  padding: 0;
  border: 0;
  margin: 0;
}
.appearance-picker legend {
  padding: 0;
  margin-bottom: 10px;
  font-weight: 700;
  color: var(--ui-text);
  font-size: 16px;
}
.appearance-picker p {
  margin: 9px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.6;
}
.theme-samples {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  max-width: 580px;
}
.theme-option {
  position: relative;
  cursor: pointer;
  color: var(--ui-text);
  min-width: 0;
}
.theme-option input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}
.sample-card {
  pointer-events: none;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 4px;
  border: 1px solid var(--ui-surface-border);
  border-radius: 16px;
  background: var(--ui-surface);
}
.theme-option input:focus-visible + .sample-card {
  outline: 2px solid var(--ui-primary);
  outline-offset: 3px;
}
.theme-option input:checked + .sample-card {
  border-color: var(--ui-primary);
  box-shadow: inset 0 0 0 1px var(--ui-primary);
}
.sample-name {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 13px;
  font-weight: 650;
  padding: 8px 5px 5px;
  overflow-wrap: anywhere;
}
.choice-mark {
  width: 16px;
  height: 16px;
  flex: none;
  border: 1px solid var(--ui-muted);
  border-radius: 50%;
  display: grid;
  place-items: center;
}
.theme-option input:checked + .sample-card .choice-mark {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
}
.theme-option input:checked + .sample-card .choice-mark::before {
  content: '';
  width: 9px;
  height: 5px;
  border: solid white;
  border-width: 0 0 2px 2px;
  transform: translateY(-1px) rotate(-45deg);
}
.mini-scene {
  position: relative;
  height: clamp(88px, 25vw, 114px);
  overflow: hidden;
  border-radius: 12px;
  background: #e4edf7;
}
.mini-page {
  display: grid;
  position: absolute;
  inset: 11% 19% 18%;
  align-content: start;
  gap: 6px;
  padding: 8px 7%;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 3px 12px #2659861c;
}
.mini-line {
  height: 4px;
  border-radius: 4px;
  width: 48%;
  background: #7e94ad;
}
.mini-course {
  height: 22px;
  border-radius: 7px;
  background: linear-gradient(105deg, #2468ef, #69bdff);
}
.mini-tools {
  height: 7px;
  background: radial-gradient(circle 3px, #7596bb 96%, transparent) left center / 25% 100%;
}
.mini-dock {
  position: absolute;
  inset: auto 12% 8%;
  height: 20px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: space-around;
  background: #fff;
  box-shadow: 0 3px 9px #193c7024;
}
.mini-dock i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #7e94ad;
}
.mini-dock i:first-child {
  background: #1f6dff;
  box-shadow: 0 0 0 4px #e0edff;
}
[data-appearance='liquid-glass'] .mini-scene {
  background:
    radial-gradient(ellipse 75% 42% at 96% 127%, #61aaff 97%, transparent 100%),
    radial-gradient(ellipse 67% 44% at -18% 110%, #9fa9ff 96%, transparent 100%),
    radial-gradient(ellipse at 100% 28%, #fff1e9, transparent 55%),
    linear-gradient(142deg, #a6dcff, #e7edfa 42%, #afd4ff);
}
[data-appearance='liquid-glass'] .mini-page,
[data-appearance='liquid-glass'] .mini-dock {
  background: linear-gradient(140deg, #ffffffbf, #ffffff50 57%, #ffffffa6);
  box-shadow: inset 0 1px 1px white, inset 0 -1px 1px #ffffffa8, 0 4px 10px #21437a30;
  border: 1px solid #ffffffa6;
}
[data-appearance='liquid-glass'] .mini-dock {
  border-radius: 20px;
}
[data-appearance='liquid-glass'] .mini-page {
  inset-block: 8% 25%;
  gap: 4px;
  background: linear-gradient(140deg, #ffffffec, #f5f9ffbb);
}
[data-appearance='liquid-glass'] .mini-dock i:first-child {
  box-shadow: 0 0 0 3px #c3e8ff, 0 0 0 4px white, 0 2px 5px 3px #126af544;
}
[data-appearance='liquid-glass'] .mini-course {
  background:
    linear-gradient(#436b96, #436b96) 14% 65% / 44% 3px no-repeat,
    linear-gradient(#3578db, #3578db) 11% 30% / 28% 2px no-repeat,
    linear-gradient(132deg, #e5f4ff, #b9daff);
  box-shadow: inset 0 1px 1px #ffffffad;
}
@media (max-width: 360px) {
  .theme-samples { gap: 8px; }
  .sample-name { font-size: 12px; }
  .mini-page { inset-inline: 12%; }
}
</style>
