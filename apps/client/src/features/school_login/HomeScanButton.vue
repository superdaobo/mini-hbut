<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue'
import { useLocale } from '../../utils/app_i18n'
import { useCampusScan } from './useCampusScan'
import { useGlassSurface } from '../appearance/glass/useGlassKit'

const { t } = useLocale()
const vGlass = useGlassSurface()
const CampusScanModal = defineAsyncComponent(() => import('./CampusScanModal.vue'))
const { supported, mobile, busy, hint, preview, modalOpen, startLiveOrCallback, startAlbum, scanImageFile, handlePaste, usePreview, reset } = useCampusScan()
const camera = ref<HTMLInputElement>()
const albumInput = ref<HTMLInputElement>()
const clickScan = () => { if (!busy.value) startLiveOrCallback(() => camera.value?.click()) }
const clickAlbum = () => {
  const mode = startAlbum()
  if (mode === 'native-input') albumInput.value?.click()
}
const onFile = (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  void scanImageFile(file)
}
</script>

<template>
  <button v-if="supported && mobile" v-glass type="button" class="home-bell home-scan text-gray-700" data-lg-touch="round"
          :aria-label="t('identity.qr.entry.action')" :disabled="busy" @click="clickScan">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M3 12h18M8 8h8m-8 8h8"/>
    </svg>
  </button>
  <input v-if="mobile" ref="camera" hidden type="file" accept="image/*" capture="environment" aria-label="拍摄二维码" @change="onFile" />
  <input v-if="mobile" ref="albumInput" hidden type="file" accept="image/*" aria-label="从相册选择二维码" @change="onFile" />
  <CampusScanModal v-if="modalOpen" :preview="preview" :hint="hint || ''" :busy="busy" :mobile="mobile"
                   @close="reset" @open="usePreview(true)" @copy="usePreview(false)"
                   @paste="handlePaste" @rescan="clickScan" @album="clickAlbum" @file="scanImageFile" />
</template>

<style scoped>
.home-scan {
  position: relative; width: 2.625rem; height: 2.625rem; flex: none;
  display: grid; place-items: center; min-width: 44px; min-height: 44px; border-radius: 50%; font-size: 1.2rem;
}
.home-scan svg { width: 22px; height: 22px; }
</style>
