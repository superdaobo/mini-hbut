/**
 * 首页天气卡片状态、详情弹窗滚动锁与数据拉取组合式函数。
 * 从 Dashboard.vue 抽离，负责本地缓存读取、Rust 后端拉取、兜底展示以及 .app-shell 滚动锁同步释放。
 */
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { getForecastTemperatureBounds, getWeatherIconTone } from '../../utils/weather_visuals'
import { buildHourlyForecastEntries, resolveWeatherModalTheme } from './dashboardSearchHelpers.js'

const WEATHER_CACHE_KEY = 'dashboard:weather'
const WEATHER_CACHE_TTL = 5 * 60 * 1000

export function useDashboardWeather(t: (key: string) => string) {
  const weatherData = ref<any>({
    temp: '--',
    city: t('home.weather.district'),
    condition: t('home.weather.loading'),
    icon: 'fa-cloud',
    humidity: 0,
    wind: '--',
    aqi: 0,
    forecast: []
  })
  const showWeatherDetail = ref(false)
  let weatherScrollLockShell: HTMLElement | null = null

  const acquireWeatherScrollLock = (shell: HTMLElement) => {
    const currentCount = Number(shell.dataset.weatherScrollLockCount || '0')
    if (currentCount <= 0) {
      shell.dataset.weatherScrollLockPrev = shell.style.overflowY
      shell.style.overflowY = 'hidden'
    }
    shell.dataset.weatherScrollLockCount = String(currentCount + 1)
    weatherScrollLockShell = shell
  }

  const releaseWeatherScrollLock = () => {
    if (!weatherScrollLockShell) return
    const shell = weatherScrollLockShell
    weatherScrollLockShell = null
    const nextCount = Math.max(0, Number(shell.dataset.weatherScrollLockCount || '1') - 1)
    if (nextCount <= 0) {
      shell.style.overflowY = shell.dataset.weatherScrollLockPrev || ''
      delete shell.dataset.weatherScrollLockCount
      delete shell.dataset.weatherScrollLockPrev
    } else {
      shell.dataset.weatherScrollLockCount = String(nextCount)
    }
  }

  const handleWeatherKeydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !showWeatherDetail.value) return
    event.preventDefault()
    showWeatherDetail.value = false
  }

  const handleWeatherOverlayBack = (event: Event) => {
    if (!showWeatherDetail.value) return
    event.preventDefault()
    showWeatherDetail.value = false
  }

  watch(showWeatherDetail, (isOpen, _previousValue, onCleanup) => {
    if (!isOpen) {
      releaseWeatherScrollLock()
      return
    }
    const shell = document.querySelector('.app-shell')
    if (shell instanceof HTMLElement) {
      // 弹窗外的主页保持在原来的滚动位置，关闭、停用或卸载时立即恢复滚动。
      releaseWeatherScrollLock()
      acquireWeatherScrollLock(shell)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', handleWeatherKeydown)
      window.addEventListener('hbu-overlay-back', handleWeatherOverlayBack)
    }
    onCleanup(() => {
      releaseWeatherScrollLock()
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', handleWeatherKeydown)
        window.removeEventListener('hbu-overlay-back', handleWeatherOverlayBack)
      }
    })
  })

  onDeactivated(() => {
    showWeatherDetail.value = false
    releaseWeatherScrollLock()
  })

  onBeforeUnmount(() => {
    showWeatherDetail.value = false
    releaseWeatherScrollLock()
  })

  const forecastTemperatureBounds = computed(() =>
    getForecastTemperatureBounds(weatherData.value.forecast)
  )
  const weatherIconColor = computed(() => getWeatherIconTone(weatherData.value.condition).color)
  const getWeatherIconColor = (condition: string) => getWeatherIconTone(condition).color

  // 天气卡片动态样式与逐时预报（纯映射规则收口于 dashboardSearchHelpers.js）
  const weatherModalTheme = computed(() => resolveWeatherModalTheme(weatherData.value.condition))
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
      if (Date.now() - (parsed.ts || 0) > WEATHER_CACHE_TTL) return null
      return parsed.data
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
    const cached = !force && loadWeatherFromCache()
    if (cached) {
      weatherData.value = cached
      return
    }
    try {
      const { invokeNative } = await import('../../platform/native')
      const data = await invokeNative('fetch_weather')
      if (data) {
        weatherData.value = data
        saveWeatherToCache(data)
      }
    } catch (e) {
      console.warn('[Weather] 天气获取失败:', e)
      const cachedFallback = loadWeatherFromCache()
      if (cachedFallback) {
        weatherData.value = cachedFallback
        return
      }
      // 天气兜底数据沿用后端中文 condition 词汇表（weather_visuals 的样式匹配依赖中文条件词）
      weatherData.value = {
        temp: 26,
        city: t('home.weather.district'),
        condition: '晴',
        icon: 'fa-sun',
        humidity: 65,
        wind: '东南风 3级',
        aqi: 72,
        forecast: [
          { day: '明天', temp_high: 28, temp_low: 18, condition: '多云', icon: 'fa-cloud' },
          { day: '后天', temp_high: 25, temp_low: 16, condition: '小雨', icon: 'fa-cloud-rain' }
        ]
      }
    }
  }

  return {
    weatherData,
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
