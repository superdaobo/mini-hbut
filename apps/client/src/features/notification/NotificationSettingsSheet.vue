<script setup lang="ts">
import { computed } from 'vue'
import { useModalOverlay } from '../../composables/useModalOverlay'
import { useLocale } from '../../utils/app_i18n'
import { useLiquidGlassState } from '../../utils/ui_settings'
import { useSheetMotion } from '../appearance/glass/sheetMotion'
import GlassSheetFace from '../appearance/glass/GlassSheetFace.vue'

const props = defineProps<{ open: boolean; inactive: boolean; anchor?: HTMLElement | null }>()
const emit = defineEmits<{ close: [] }>()
const { locale, t } = useLocale()
const liquid = useLiquidGlassState()
const motion = useSheetMotion(() => props.anchor ?? null)
const visible = computed(() => props.open && liquid.controls && !props.inactive)
useModalOverlay(visible, () => emit('close'), '#notify-settings-sheet')
</script>

<template>
  <slot v-if="open && !liquid.controls" />
  <Teleport v-else-if="!inactive" to="body">
    <Transition v-bind="motion">
      <div v-if="visible" class="notify-settings-layer liquid-notifications" :lang="locale"
           data-sheet-entry="notification-settings" data-glass-skip @click.self="emit('close')">
        <div class="glass-sheet-shade" aria-hidden="true"></div>
        <aside id="notify-settings-sheet" class="glass-rim-panel" role="dialog" :aria-label="t('notify.section.settings')">
          <GlassSheetFace moving />
          <header>
            <h2>{{ t('notify.section.settings') }}</h2>
            <button class="sheet-dismiss" type="button" :aria-label="t('common.back')" @click="emit('close')">
              <i class="fas fa-times" aria-hidden="true"></i>
            </button>
          </header>
          <div class="notify-settings-scroll"><slot /></div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* Keep both the scrolling surface and its shadow outside the dock's capture area. */
.notify-settings-layer {
  position: fixed;
  inset: 0 0 calc(80px + var(--app-safe-bottom, 0px));
  z-index: 56;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  overflow: hidden;
  padding: max(10px, var(--app-safe-top, 0px)) max(8px, env(safe-area-inset-right)) 4px max(8px, env(safe-area-inset-left));
  color: var(--lg-control-ink);
}
.notify-settings-layer .glass-sheet-shade {
  mask-image: linear-gradient(black calc(100% - 36px), transparent);
}
aside {
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  width: min(100%, 452px);
  max-height: 100%;
}
header {
  display: flex;
  align-items: center;
  gap: 10px;
  justify-content: space-between;
  padding: 14px 12px 4px 20px;
}
h2 {
  font-size: 1.2rem;
  line-height: 1.25;
  font-weight: 730;
  overflow-wrap: anywhere;
}
.notify-settings-scroll {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 6px 12px 16px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  scrollbar-width: none;
  scroll-padding-block: 10px;
  mask-image: linear-gradient(transparent, black 7px, black calc(100% - 12px), transparent);
}
.notify-settings-scroll::-webkit-scrollbar { display: none; }
.notify-settings-scroll :slotted(section) { flex: none; min-width: 0; }
@media (max-height: 420px) {
  header { padding-block: 8px 0; }
}
</style>
