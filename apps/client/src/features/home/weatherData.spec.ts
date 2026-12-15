import { describe, expect, it } from 'vitest'
import { ensureLocaleMessages, messages } from '../../utils/app_i18n'
import { weatherLabel } from './weatherLabels'
import { sampleWeather, parseWeather } from './weatherData'
import { buildHourlyForecastEntries } from './dashboardSearchHelpers.js'

describe('首页天气数据', () => {
  it('丢弃错误对象、空值和无效缓存，保留真实的零度', () => {
    for (const bad of [{}, { success: false }, null, undefined, { ...sampleWeather(), temp: null },
      { ...sampleWeather(), humidity: 102 }, { ...sampleWeather(), icon: 'fa-sun hidden' }]) {
      expect(parseWeather(bad)).toBeNull()
    }
    expect(parseWeather({ ...sampleWeather(), temp: 0, humidity: 0 })?.temp).toBe(0)
  })
  it('不凭空生成逐时预报和空气质量数据', () => {
    const data = parseWeather({ ...sampleWeather(), aqi: 55, forecast: [null, {}], hourly: null })
    expect(data?.forecast).toEqual([])
    expect(data).not.toHaveProperty('aqi')
    expect(buildHourlyForecastEntries(data, 'Now')).toEqual([])
  })
  it('演示模式每次创建独立样本，逐时文案随界面语言更新', () => {
    const demo = sampleWeather()
    const rows = buildHourlyForecastEntries(demo, 'Now')
    expect(rows[0].time).toBe('Now')
    expect(sampleWeather().hourly[0].time).toBe('现在')
    expect(parseWeather(demo)?.forecast.length).toBeGreaterThan(0)
  })
})

describe('天气展示文案', () => {
  it.each(['zh-CN', 'en', 'ja'] as const)('翻译天气详情但保留后端原文、未知情况和时间 %s', async locale => {
    await ensureLocaleMessages(locale)
    const read = (label: string) => weatherLabel(label, key => messages[locale][key] ?? key)
    const raw = sampleWeather()
    const keys = ['晴', '多云', '阴', '雾', '毛毛雨', '冻雨', '小雨', '中雨', '大雨', '小雪', '中雪',
      '大雪', '雪粒', '小阵雨', '中阵雨', '大阵雨', '阵雪', '雷阵雨', '雷暴冰雹', '未知',
      '今天', '明天', '后天', '周一', '周日', '现在']
    for (const label of keys) {
      const translated = read(label)
      expect(translated).toBeTruthy()
      expect(translated).not.toMatch(/^(home|schedule)\./)
      if (locale === 'en') expect(translated).toMatch(/^[a-z0-9 ]+$/i)
    }
    expect(read(raw.wind)).toBe({ 'zh-CN': '东南风 2级', en: 'SE Force 2', ja: '南東の風 風力2' }[locale])
    expect(read('12:00')).toBe('12:00')
    expect(read('无持续风向')).toBe('无持续风向')
    expect(read('constructor')).toBe('constructor')
    expect(raw.condition).toBe('晴')
  })
})
