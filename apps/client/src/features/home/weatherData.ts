interface Sky {
  condition: string
  icon: string
}

interface ForecastDay extends Sky {
  day: string
  temp_high: number
  temp_low: number
}

interface ForecastHour extends Sky {
  time: string
  temp: number
}

export interface WeatherData extends Sky {
  temp: number
  humidity: number
  wind: string
  forecast: ForecastDay[]
  hourly: ForecastHour[]
}

const validSky = (v: Partial<Sky> | null | undefined) =>
  typeof v?.condition === 'string' && !!v.condition.trim() &&
  typeof v.icon === 'string' && /^fa-[a-z-]+$/.test(v.icon)

export function parseWeather(value: unknown): WeatherData | null {
  if (!value || typeof value !== 'object') return null
  const data = value as WeatherData
  if (!validSky(data) || !Number.isFinite(data.temp) || !Number.isFinite(data.humidity) ||
      data.humidity < 0 || data.humidity > 100 || typeof data.wind !== 'string' || !data.wind) return null
  const { temp, condition, icon, humidity, wind } = data
  const hourly = Array.isArray(data.hourly) ? data.hourly.filter(h =>
    validSky(h) && typeof h.time === 'string' && h.time && Number.isFinite(h.temp)).slice(0, 24) : []
  const forecast = Array.isArray(data.forecast) ? data.forecast.filter(d =>
    validSky(d) && typeof d.day === 'string' && d.day && Number.isFinite(d.temp_high) &&
    Number.isFinite(d.temp_low) && d.temp_low <= d.temp_high).slice(0, 7) : []
  return { temp, condition, icon, humidity, wind, hourly, forecast }
}

// 仅演示账号调用。独立于正式天气缓存，切换回真实账号后不能复用。
export function sampleWeather(): WeatherData {
  const sunny = { condition: '晴', icon: 'fa-sun' }
  const cloudy = { condition: '阴', icon: 'fa-cloud' }
  return {
    ...sunny, temp: 22, humidity: 61, wind: '东南风 2级',
    hourly: [22, 23, 23, 24, 25, 26, 25, 24, 23, 22].map((temp, index) => ({
      ...(index < 5 ? sunny : cloudy), temp, time: index ? (9 + index) + ':00' : '现在'
    })),
    forecast: [
      { ...sunny, day: '今天', temp_high: 26, temp_low: 15 },
      { ...cloudy, day: '明天', temp_high: 23, temp_low: 16 },
      { ...sunny, day: '后天', temp_high: 25, temp_low: 14 }
    ]
  }
}
