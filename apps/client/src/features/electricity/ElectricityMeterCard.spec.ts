import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it } from 'vitest'
import { t } from '../../utils/app_i18n'
import ElectricityMeterCard from './ElectricityMeterCard.vue'

const card = (quantity: unknown, kind: 'lighting' | 'balance' | 'ac' = 'lighting') =>
  renderToString(createSSRApp({
    render: () => h(ElectricityMeterCard, { kind, reading: { quantity }, payDisabled: false, payLoading: false })
  }))

describe('meter card readings', () => {
  it.each([null, undefined, '', 'bad', '3?'])('shows no balance status or warning for %s', async value => {
    const html = await card(value)
    expect(html).toContain(t('common.unknown'))
    expect(html).not.toContain('check_circle')
    expect(html).not.toContain(t('electricity.status.low'))
    expect(html).not.toContain('¥')
  })

  it('applies one low-energy threshold across all meters', async () => {
    for (const kind of ['ac', 'lighting', 'balance'] as const) {
      const empty = await card('0.00', kind)
      expect(empty).toContain(t('electricity.status.low'))
      expect(empty).toContain('0.00')
      const full = await card(10, kind)
      expect(full).toContain(t('electricity.status.normal'))
      expect(full).toContain(t(`electricity.card.${kind}`))
    }
  })
})
