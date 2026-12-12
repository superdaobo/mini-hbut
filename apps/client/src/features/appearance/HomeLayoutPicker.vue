<script setup lang="ts">
import { useId } from 'vue'
import ChoiceMark from './ChoiceMark.vue'
import { HOME_LAYOUTS, type HomeLayout } from '../../config/ui_settings'
import { useLocale } from '../../utils/app_i18n'

const layout = defineModel<HomeLayout>({ required: true })
const { t } = useLocale()
const group = useId()
</script>

<template>
  <fieldset class="home-layout-picker">
    <legend>{{ t('home.layout.title') }}</legend>
    <div class="layout-samples">
      <label v-for="option in HOME_LAYOUTS" :key="option" :data-layout-option="option">
        <input v-model="layout" type="radio" :name="group" :value="option" :aria-describedby="group + '-hint'" />
        <span class="layout-tile">
          <span class="layout-screen" aria-hidden="true">
            <i></i>
            <ChoiceMark v-if="layout === option" class="layout-current" selected />
          </span>
          <span class="layout-caption">{{ t('home.layout.' + option) }}</span>
        </span>
      </label>
    </div>
    <p :id="group + '-hint'" aria-live="polite">{{ t('home.layout.' + layout + 'Hint') }}</p>
  </fieldset>
</template>

<style scoped>
.home-layout-picker {
  border: 0;
  padding: 0;
  margin: 1.1rem 0;
  min-inline-size: 0;
  color: var(--ui-text);
}
.home-layout-picker legend {
  padding: 0;
  font-size: 1rem;
  font-weight: 700;
  margin-bottom: .625rem;
}
.layout-samples {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: clamp(.325rem, 2vw, .75rem);
  max-width: 36.25rem;
}
.layout-samples label {
  display: block;
  position: relative;
  min-width: 0;
  cursor: pointer;
}
.layout-samples input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}
.layout-tile {
  pointer-events: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 3px 3px 6px;
  height: 100%;
  background: var(--ui-surface);
  border: 1px solid var(--ui-surface-border);
  border-radius: .9rem;
}
.layout-caption {
  font-size: .78rem;
  font-weight: 600;
  line-height: 1.3;
  text-align: center;
  overflow-wrap: anywhere;
}
input:focus-visible + .layout-tile { outline: 2px solid var(--choice-accent, #1857ce); outline-offset: 2px; }
input:checked + .layout-tile {
  border-color: var(--choice-accent, #1857ce);
  color: var(--choice-accent, #1857ce);
  box-shadow: inset 0 0 0 1px var(--choice-accent, #1857ce);
}
.layout-current {
  position: absolute;
  right: 5px;
  top: 5px;
}
.layout-screen {
  position: relative;
  display: block;
  border-radius: .65rem;
  overflow: hidden;
  height: clamp(4.125rem, 21vw, 5.5rem);
  background: #f3f7fd;
}
.layout-screen::before, .layout-screen::after, .layout-screen i {
  content: '';
  position: absolute;
  display: block;
  left: 12%;
  right: 12%;
  height: 3px;
  border-radius: 4px;
  background: #6786a8;
}
.layout-screen::before { top: 13%; right: 51%; }
.layout-screen::after {
  bottom: 9%;
  height: 12%;
  background: radial-gradient(circle 1.5px, #5d83a4 98%, transparent) left center / 25% 100% #fff;
  box-shadow: 0 1px 5px #34529220;
}
.layout-screen i { top: 29%; height: 33%; background: #abcdfa; box-shadow: 0 8px 0 -2px white; }
[data-layout-option="glance"] .layout-screen {
  background: #f6faff url('../home/campus-day.webp') 69% 0 / auto 41% no-repeat;
}
[data-layout-option="glance"] i {
  top: 45%; height: 9%; right: 47%; background: #2660cd;
  box-shadow: 0 9px 0 -1px #213f69;
}
[data-layout-option="timeline"] .layout-screen {
  background:
    radial-gradient(circle 2px at 15% 23%, #179783 96%, transparent),
    radial-gradient(circle 2px at 15% 46%, #ff7f5e 96%, transparent),
    radial-gradient(circle 2px at 15% 69%, #179783 96%, transparent),
    linear-gradient(#bdd3d0, #bdd3d0) 15% 45% / 1px 58% no-repeat #f7f9f7;
}
[data-layout-option="timeline"] .layout-screen::before { left: 26%; height: 4px; background: #167568; }
[data-layout-option="timeline"] i {
  left: 26%; height: 13%; top: 36%; background: #b0e5db;
  box-shadow: 0 15px 0 -2px #4f7077;
}
[data-layout-option="pocket"] .layout-screen {
  background: #ecf3ff url('../home/campus-dusk.webp') 75% 0 / auto 48% no-repeat;
}
[data-layout-option="pocket"] .layout-screen::before { background: white; }
[data-layout-option="pocket"] i {
  top: 53%; height: 8%; background: white;
  box-shadow: 0 8px 0 #316bea;
}
.home-layout-picker p {
  margin: .55rem 0 0;
  color: var(--ui-muted);
  font-size: .75rem;
  line-height: 1.6;
}
@media (max-width: 360px) {
  .layout-caption { font-size: .7rem; }
  .layout-samples { gap: .25rem; }
}
</style>
