import { describe, expect, it } from 'vitest'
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
