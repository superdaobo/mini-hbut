<script setup lang="ts">
import { computed } from 'vue'
import { LOW_METER_KWH, meterReading, meterText } from '../../domain/electricity'
import { useI18n } from '../../utils/app_i18n'

const { t } = useI18n()
const props = defineProps<{
  kind: 'lighting' | 'ac' | 'balance'
  reading: { quantity?: unknown; balance?: unknown; status?: unknown }
  payDisabled: boolean
  payLoading: boolean
}>()
defineEmits<{ pay: []; refresh: [] }>()

const icon = computed(() => props.kind === 'ac' ? 'ac_unit' : 'lightbulb')
const quantity = computed(() => meterReading(props.reading?.quantity))
const amount = computed(() => meterText(props.reading?.balance))
const low = computed(() => quantity.value !== null && quantity.value < LOW_METER_KWH)
const status = computed(() => {
  if (quantity.value === null) return t('common.unknown')
  if (low.value) return t('electricity.status.low')
  if (props.kind === 'balance' && props.reading?.status) return String(props.reading.status)
  return t('electricity.status.normal')
})
</script>

<template>
  <section
    class="rounded-2xl p-5 relative overflow-hidden"
    :class="low ? 'glass-card-warning' : 'glass-card-info'"
    :data-meter="kind"
  >
    <div class="absolute -right-4 -top-4 opacity-[0.15]" aria-hidden="true">
      <span
        class="material-symbols-outlined text-9xl"
        :class="low ? 'text-error' : kind === 'ac' ? 'text-info-sky' : 'text-primary'"
        style="font-variation-settings: 'FILL' 1;"
      >{{ icon }}</span>
    </div>
    <div class="flex flex-wrap gap-2 justify-between items-start mb-4 relative z-10">
      <div class="flex items-center gap-2">
        <div
          class="rounded-full p-2 flex items-center justify-center"
          :class="low ? 'bg-error-container text-error' : 'bg-primary-container/20 text-primary'"
        >
          <span class="material-symbols-outlined text-lg" aria-hidden="true" style="font-variation-settings: 'FILL' 1;">{{ icon }}</span>
        </div>
        <h3 class="font-headline-sm text-headline-sm text-on-surface">{{ t(`electricity.card.${kind}`) }}</h3>
      </div>
      <div
        class="font-label-sm text-label-sm px-2 py-1 rounded-md flex items-center gap-1"
        :class="quantity === null ? 'bg-surface-container text-on-surface-variant'
          : low ? 'bg-error/10 text-error' : 'bg-success-teal/10 text-success-teal'"
      >
        <span class="material-symbols-outlined text-[14px]" aria-hidden="true" style="font-variation-settings: 'FILL' 1;">
          {{ quantity === null ? 'help' : low ? 'warning' : 'check_circle' }}
        </span>
        {{ status }}
      </div>
    </div>
    <div class="grid grid-cols-2 gap-4 relative z-10">
      <div>
        <p class="font-label-md text-label-md text-on-surface-variant mb-1">{{ t('electricity.remainingKwh') }}</p>
        <p class="font-headline-lg text-headline-lg" :class="low ? 'text-error' : 'text-primary'">
          {{ meterText(reading.quantity) ?? '—' }}
        </p>
      </div>
      <div>
        <p class="font-label-md text-label-md text-on-surface-variant mb-1">{{ t('electricity.remainingYuan') }}</p>
        <p class="font-headline-md text-headline-md text-on-surface mt-1">{{ amount === null ? '—' : '¥ ' + amount }}</p>
      </div>
    </div>
    <div class="mt-5 flex gap-3 relative z-10">
      <button
        type="button"
        data-lg-touch
        class="flex-1 font-body-lg text-body-lg py-3 rounded-full flex items-center justify-center gap-2 active:scale-95 transition-transform disabled:opacity-60"
        :class="low ? 'bg-primary text-on-primary shadow-md shadow-primary/20' : 'bg-primary-container/10 text-primary'"
        :disabled="payDisabled"
        @click="$emit('pay')"
      >
        <span class="material-symbols-outlined text-[20px]" aria-hidden="true" style="font-variation-settings: 'FILL' 1;">account_balance_wallet</span>
        {{ payLoading ? t('electricity.pay.preparing') : low ? t('electricity.pay.rechargeNow') : t('electricity.pay.recharge') }}
      </button>
      <button
        type="button"
        :aria-label="t('common.refresh')"
        data-lg-touch="round"
        class="bg-surface-container-lowest text-primary border border-primary/20 rounded-full w-12 h-12 flex items-center justify-center active:scale-95 transition-transform shadow-sm"
        @click="$emit('refresh')"
      >
        <span class="material-symbols-outlined" aria-hidden="true" style="font-variation-settings: 'FILL' 0;">refresh</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
html[data-ui-liquid='on'] [data-meter] button[data-lg-touch] {
  border: 1px solid var(--lg-control-edge);
  background: var(--lg-control);
  box-shadow: var(--lg-control-shadow);
  color: var(--lg-dock-active);
}
html[data-ui-liquid='on'] [data-meter].glass-card-warning button:first-child {
  background: var(--lg-dock-active);
  color: var(--lg-fog);
}
</style>
