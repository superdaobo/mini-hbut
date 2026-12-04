<script setup lang="ts">
// 教师端一码通：水电网费面板（#1358）。
//
// 硬约束：
//   - 教师水电通常未绑定：给出明确状态与说明，绝不向教师开放未绑定水电缴费入口；
//   - 仅当 `utilities.broadbandAvailable` 为真时开放网费（`broadband`）官方入口，
//     复用既有 `prepareOneCodeAppOpen({ appCode: 'broadband', ... })` + `openExternal`。

import { computed, ref } from 'vue'
import { useI18n } from '../../../utils/app_i18n'
import { openExternal } from '../../../utils/external_link'
import { prepareOneCodeAppOpen } from '../../../utils/one_code_open.js'
import { qrToDataURL } from '../../../utils/qrcode.js'
import { showToast } from '../../../utils/toast'
import type { TeacherOneCodeUtilities } from '../utils/teacherOneCodeNormalize'

const props = defineProps<{
  utilities: TeacherOneCodeUtilities
  degraded?: boolean
}>()

const { t } = useI18n()

const launching = ref(false)
const launchError = ref('')
const showQr = ref(false)
const qrDataUrl = ref('')

const broadbandEntry = computed(() =>
  props.utilities.broadbandAvailable ? props.utilities.broadband : null
)
const broadbandTitle = computed(
  () => broadbandEntry.value?.name || t('teacher.oneCode.utilities.broadbandTitle')
)

const openBroadband = async (): Promise<void> => {
  if (!broadbandEntry.value || launching.value) return
  launching.value = true
  launchError.value = ''
  try {
    const prepared = await prepareOneCodeAppOpen({
      appCode: 'broadband',
      appName: broadbandTitle.value
    })
    await openExternal(prepared.openUrl)
  } catch (err) {
    const message = err instanceof Error && err.message
      ? err.message
      : t('teacher.oneCode.utilities.broadbandOpenFailed')
    launchError.value = message
    showToast(message)
  } finally {
    launching.value = false
  }
}

const toggleBroadbandQr = async (): Promise<void> => {
  if (!broadbandEntry.value || launching.value) return
  if (showQr.value) {
    showQr.value = false
    return
  }
  launching.value = true
  launchError.value = ''
  try {
    const prepared = await prepareOneCodeAppOpen({
      appCode: 'broadband',
      appName: broadbandTitle.value
    })
    qrDataUrl.value = await qrToDataURL(prepared.openUrl, { width: 180 })
    showQr.value = true
  } catch (err) {
    const message = err instanceof Error && err.message
      ? err.message
      : t('teacher.oneCode.utilities.broadbandQrFailed')
    launchError.value = message
    showToast(message)
  } finally {
    launching.value = false
  }
}
</script>

<template>
  <div class="space-y-3">
    <div
      v-if="degraded"
      class="tch-oc-card px-3.5 py-2.5 flex items-center gap-2 text-on-surface-variant"
    >
      <span class="material-symbols-outlined text-[16px]" aria-hidden="true">info</span>
      <span class="tch-label-caption">{{ t('teacher.oneCode.sectionDegraded') }}</span>
    </div>

    <!-- 网费入口（仅已绑定时开放） -->
    <section class="tch-oc-card p-4 space-y-3">
      <div class="flex items-start justify-between gap-2">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <span class="material-symbols-outlined text-[20px]" aria-hidden="true">wifi</span>
          </span>
          <div class="min-w-0">
            <h2 class="text-sm font-bold text-on-surface truncate">{{ broadbandTitle }}</h2>
            <p class="tch-label-caption text-on-surface-variant mt-0.5">
              {{ t('teacher.oneCode.utilities.broadbandDesc') }}
            </p>
          </div>
        </div>
        <span
          v-if="broadbandEntry"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 tch-label-micro shrink-0"
        >
          <span class="material-symbols-outlined text-[13px]" aria-hidden="true">check_circle</span>
          <span>broadband</span>
        </span>
      </div>

      <p v-if="launchError" class="text-xs text-rose-600 dark:text-rose-400">{{ launchError }}</p>

      <div v-if="broadbandEntry" class="flex items-center gap-2">
        <button
          type="button"
          class="flex-1 rounded-xl bg-primary text-white text-sm font-semibold py-2.5 px-3 flex items-center justify-center gap-1.5 disabled:opacity-50"
          :disabled="launching"
          @click="openBroadband"
        >
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">payments</span>
          <span>
            {{ launching ? t('teacher.oneCode.utilities.broadbandOpening') : t('teacher.oneCode.utilities.broadbandOpen') }}
          </span>
        </button>
        <button
          type="button"
          class="rounded-xl border border-outline/30 text-on-surface px-3 py-2.5 flex items-center justify-center disabled:opacity-50"
          :aria-label="t('teacher.oneCode.utilities.broadbandQr')"
          :aria-pressed="showQr"
          :disabled="launching"
          @click="toggleBroadbandQr"
        >
          <span class="material-symbols-outlined text-[20px]" aria-hidden="true">qr_code_2</span>
        </button>
      </div>

      <div
        v-else
        class="tch-oc-note p-3 bg-surface-canvas flex items-center gap-2 text-on-surface-variant"
      >
        <span class="material-symbols-outlined text-[18px] text-outline" aria-hidden="true">info</span>
        <span class="text-xs">{{ t('teacher.oneCode.utilities.broadbandUnavailable') }}</span>
      </div>

      <div v-if="showQr && qrDataUrl" class="pt-1 flex justify-center">
        <img
          :src="qrDataUrl"
          :alt="t('teacher.oneCode.utilities.broadbandQrAlt')"
          width="180"
          height="180"
          class="rounded-xl border border-outline/20 bg-white p-1.5"
        />
      </div>
    </section>

    <!-- 水电绑定说明卡（未绑定时明确说明，不开放缴费入口） -->
    <section class="tch-oc-card p-4 space-y-2">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="material-symbols-outlined text-[18px] text-outline" aria-hidden="true">bolt</span>
          <h2 class="text-sm font-bold text-on-surface">
            {{ t('teacher.oneCode.utilities.waterElectricTitle') }}
          </h2>
        </div>
        <span
          v-if="!utilities.waterElectricBound"
          class="tch-label-micro px-2 py-0.5 rounded-full bg-surface-canvas text-on-surface-variant"
        >
          {{ t('teacher.oneCode.utilities.waterElectricUnboundBadge') }}
        </span>
      </div>
      <p class="text-xs text-on-surface-variant leading-relaxed">
        {{
          utilities.waterElectricBound
            ? t('teacher.oneCode.utilities.waterElectricBoundNote')
            : t('teacher.oneCode.utilities.waterElectricUnboundDesc')
        }}
      </p>
    </section>
  </div>
</template>

<style src="../../../styles/views/TeacherOneCode.scoped.css" scoped></style>
