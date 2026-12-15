/**
 * 首页天气卡片状态、详情弹窗滚动锁与数据拉取组合式函数。
 * 从 Dashboard.vue 抽离，负责本地缓存读取、Rust 后端拉取、兜底展示以及 .app-shell 滚动锁同步释放。
 */
import { computed, onBeforeUnmount, onDeactivated, ref, shallowRef } from 'vue'
import { isTestAccountSession } from '../../utils/test_account.js'
import { parseWeather, sampleWeather, type WeatherData } from './weatherData'
import { useModalOverlay } from '../../composables/useModalOverlay'
import { getForecastTemperatureBounds, getWeatherIconTone } from '../../utils/weather_visuals'
import { buildHourlyForecastEntries, resolveWeatherModalTheme } from './dashboardSearchHelpers.js'

const WEATHER_CACHE_KEY = 'dashboard:weather'
const WEATHER_CACHE_TTL = 5 * 60 * 1000

export function useDashboardWeather(t: (key: string) => string) {
  const weatherData = shallowRef<WeatherData | null>(null)
  const weatherLoading = ref(true)
  const weatherDemo = ref(false)
  let sequence = 0
  const showWeatherDetail = ref(false)
  const releaseWeatherScrollLock = useModalOverlay(showWeatherDetail, undefined, '.weather-detail-panel')

  onDeactivated(() => {
    showWeatherDetail.value = false
    releaseWeatherScrollLock()
  })

  onBeforeUnmount(() => {
    sequence++
    showWeatherDetail.value = false
    releaseWeatherScrollLock()
  })

  const forecastTemperatureBounds = computed(() =>
    getForecastTemperatureBounds(weatherData.value?.forecast ?? [])
  )
  const weatherIconColor = computed(() => getWeatherIconTone(weatherData.value?.condition ?? '').color)
  const getWeatherIconColor = (condition: string) => getWeatherIconTone(condition).color

  // 天气卡片动态样式与逐时预报（纯映射规则收口于 dashboardSearchHelpers.js）
  const weatherModalTheme = computed(() => resolveWeatherModalTheme(weatherData.value?.condition ?? ''))
  const weatherGradientClass = computed(() => weatherModalTheme.value.gradient)
  const weatherTextClass = computed(() => weatherModalTheme.value.text)
  const weatherGlowClass = computed(() => weatherModalTheme.value.glow)
  const weatherTempClass = computed(() => weatherModalTheme.value.temp)
  const weatherPillTextClass = computed(() => weatherModalTheme.value.pillText)
  const hourlyForecast = computed(() =>
    buildHourlyForecastEntries(weatherData.value, t('home.weather.now'))
  )

  const loadWeatherFromCache = () => {
    try {
      const raw = localStorage.getItem(WEATHER_CACHE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      const age = Date.now() - parsed?.ts
      if (!Number.isFinite(age) || age < 0 || age >= WEATHER_CACHE_TTL) return null
      return parseWeather(parsed.data)
    } catch {
      return null
    }
  }

  const saveWeatherToCache = (data: unknown) => {
    try {
      localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({ ts: Date.now(), data }))
    } catch {
      // ignore storage quota errors
    }
  }

  const fetchWeather = async (force = false) => {
    const request = ++sequence
    weatherDemo.value = isTestAccountSession()
    if (weatherDemo.value) {
      weatherData.value = sampleWeather()
      weatherLoading.value = false
      return
    }
    const cached = !force && loadWeatherFromCache()
    if (cached) {
      weatherData.value = cached
      weatherLoading.value = false
      return
    }
    weatherLoading.value = true
    try {
      const { invokeNative } = await import('../../platform/native')
      const data = parseWeather(await invokeNative('fetch_weather'))
      if (request !== sequence || isTestAccountSession()) return
      weatherData.value = data
      if (data) saveWeatherToCache(data)
    } catch {
      if (request === sequence) weatherData.value = loadWeatherFromCache()
    } finally {
      if (request === sequence) weatherLoading.value = false
    }
  }

  return {
    weatherData,
    weatherLoading,
    weatherDemo,
    showWeatherDetail,
    releaseWeatherScrollLock,
    forecastTemperatureBounds,
    weatherIconColor,
    getWeatherIconColor,
    weatherModalTheme,
    weatherGradientClass,
    weatherTextClass,
    weatherGlowClass,
    weatherTempClass,
    weatherPillTextClass,
    hourlyForecast,
    fetchWeather
  }
}
